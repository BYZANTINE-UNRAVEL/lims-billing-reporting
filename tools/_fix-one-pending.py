"""Ensure only one pending (DRAFT) report remains; everything else is finished/approved."""
import sqlite3
from pathlib import Path

DB = Path(r"D:\lims_db\lims.sqlite3")
KEEP_PENDING_BILL_PREFIX = "HIST-"  # prefer history-demo current draft
KEEP_PATIENT_NO = "HIST-DEMO-001"


def now():
    from datetime import datetime
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def main():
    con = sqlite3.connect(str(DB))
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    try:
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except sqlite3.Error:
        pass

    print("Before:")
    for r in con.execute(
        "SELECT UPPER(COALESCE(status,'')) s, COUNT(*) c FROM reports GROUP BY 1 ORDER BY c DESC"
    ):
        print("  reports", dict(r))

    # Find preferred pending report: today's HIST demo draft
    keep = con.execute(
        """
        SELECT r.id, b.bill_no, b.bill_date, p.patient_no
        FROM reports r
        JOIN bills b ON b.id=r.bill_id
        JOIN patients p ON p.id=b.patient_id
        WHERE UPPER(COALESCE(r.status,''))='DRAFT'
          AND p.patient_no=?
        ORDER BY r.id DESC
        LIMIT 1
        """,
        (KEEP_PATIENT_NO,),
    ).fetchone()

    if not keep:
        keep = con.execute(
            """
            SELECT r.id, b.bill_no, b.bill_date, p.patient_no
            FROM reports r
            JOIN bills b ON b.id=r.bill_id
            JOIN patients p ON p.id=b.patient_id
            WHERE UPPER(COALESCE(r.status,''))='DRAFT'
            ORDER BY r.id DESC
            LIMIT 1
            """
        ).fetchone()

    if not keep:
        print("No DRAFT report found to keep as pending.")
    else:
        print("Keeping pending report:", dict(keep))

    keep_id = int(keep["id"]) if keep else None

    # Approve all other non-cancelled reports
    others = con.execute(
        """
        SELECT r.id FROM reports r
        WHERE UPPER(COALESCE(r.status,'')) NOT IN ('APPROVED','CANCELLED')
          AND (? IS NULL OR r.id <> ?)
        """,
        (keep_id, keep_id),
    ).fetchall()

    for row in others:
        rid = int(row["id"])
        # Fill empty results so queue treats them as finished
        items = con.execute(
            """
            SELECT id, result_value, result_status FROM report_items
            WHERE report_id=? AND test_id IS NOT NULL
            """,
            (rid,),
        ).fetchall()
        for it in items:
            val = str(it["result_value"] or "").strip()
            if not val:
                val = "—"
            con.execute(
                """
                UPDATE report_items
                SET result_value=?,
                    result_status='APPROVED',
                    collection_status=CASE
                      WHEN COALESCE(collection_status,'') IN ('','PENDING') THEN 'COLLECTED'
                      ELSE collection_status END
                WHERE id=?
                """,
                (val, it["id"]),
            )
        con.execute(
            """
            UPDATE reports
            SET status='APPROVED',
                typed_by=COALESCE(NULLIF(TRIM(typed_by),''),'Demo Typer'),
                approved_by=COALESCE(NULLIF(TRIM(approved_by),''),'Demo Approver'),
                updated_at=?
            WHERE id=?
            """,
            (now(), rid),
        )
        print("  finished report", rid)

    # Ensure kept pending stays DRAFT with empty/pending items
    if keep_id:
        con.execute(
            """
            UPDATE reports
            SET status='DRAFT', typed_by='', approved_by='', updated_at=?
            WHERE id=?
            """,
            (now(), keep_id),
        )
        con.execute(
            """
            UPDATE report_items
            SET result_value='',
                result_status='PENDING',
                collection_status='COLLECTED'
            WHERE report_id=? AND test_id IS NOT NULL
            """,
            (keep_id,),
        )
        # headings stay pending-ish
        con.execute(
            """
            UPDATE report_items
            SET result_status='PENDING'
            WHERE report_id=? AND test_id IS NULL
            """,
            (keep_id,),
        )

    # Quick reporting: leave at most one non-finished if any pending; finish the rest
    try:
        q_keep = con.execute(
            """
            SELECT id FROM quick_reports
            WHERE UPPER(COALESCE(status,'')) NOT IN ('FINISHED','APPROVED','CANCELLED','DONE')
            ORDER BY id DESC LIMIT 1
            """
        ).fetchone()
        q_keep_id = int(q_keep["id"]) if q_keep else None
        q_others = con.execute(
            """
            SELECT id FROM quick_reports
            WHERE UPPER(COALESCE(status,'')) NOT IN ('FINISHED','APPROVED','CANCELLED','DONE')
              AND (? IS NULL OR id <> ?)
            """,
            (q_keep_id, q_keep_id),
        ).fetchall()
        for row in q_others:
            con.execute(
                "UPDATE quick_reports SET status='FINISHED', updated_at=? WHERE id=?",
                (now(), int(row["id"])),
            )
            print("  finished quick_report", row["id"])
        # Prefer zero quick pending for clarity unless user needs one — finish keep too
        if q_keep_id:
            con.execute(
                "UPDATE quick_reports SET status='FINISHED', updated_at=? WHERE id=?",
                (now(), q_keep_id),
            )
            print("  finished leftover quick pending", q_keep_id)
    except sqlite3.Error as e:
        print("quick skip", e)

    con.commit()

    print("\nAfter:")
    for r in con.execute(
        "SELECT UPPER(COALESCE(status,'')) s, COUNT(*) c FROM reports GROUP BY 1 ORDER BY c DESC"
    ):
        print("  reports", dict(r))
    drafts = con.execute(
        """
        SELECT r.id, b.bill_no, p.name, p.patient_no
        FROM reports r
        JOIN bills b ON b.id=r.bill_id
        JOIN patients p ON p.id=b.patient_id
        WHERE UPPER(COALESCE(r.status,''))='DRAFT'
        """
    ).fetchall()
    print("pending drafts:", [dict(x) for x in drafts])
    print(
        "approved:",
        con.execute(
            "SELECT COUNT(*) c FROM reports WHERE UPPER(COALESCE(status,''))='APPROVED'"
        ).fetchone()["c"],
    )
    con.close()


if __name__ == "__main__":
    main()
