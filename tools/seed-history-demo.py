#!/usr/bin/env python3
"""
Quick Reporting stress seed (history / compare / PDF charts).

Creates patient HIST-DEMO-001 with:
  - 6 large profiles (~43 tests/visit)
  - Many FINISHED quick_reports (prior visits with drifting values)
  - Exactly ONE pending bill today (no finished quick report yet)

Does NOT create regular Lab Workflow reports.
Enables quickReporting.enabled=true.

Usage:
  python tools/seed-history-demo.py
  python tools/seed-history-demo.py D:\\lims_db\\lims.sqlite3
"""
from __future__ import annotations

import random
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path

DB_DEFAULT = Path(r"D:\lims_db\lims.sqlite3")
PATIENT_NO = "HIST-DEMO-001"
PREFERRED_PROFILE_IDS = (1, 3, 4, 2, 8, 19, 5)
HISTORY_VISITS = 18
MAX_PROFILES = 6
RNG = random.Random(42)


def now_ist(dt: datetime | None = None) -> str:
    return (dt or datetime.now()).strftime("%Y-%m-%d %H:%M:%S")


def date_only(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d")


def cleanup_patient(con: sqlite3.Connection, patient_id: int) -> None:
    bill_ids = [r[0] for r in con.execute("SELECT id FROM bills WHERE patient_id=?", (patient_id,))]
    if not bill_ids:
        con.execute("DELETE FROM patients WHERE id=?", (patient_id,))
        return
    ph = ",".join("?" * len(bill_ids))

    # Quick reporting
    qids = [r[0] for r in con.execute(f"SELECT id FROM quick_reports WHERE bill_id IN ({ph})", bill_ids)]
    if qids:
        qph = ",".join("?" * len(qids))
        con.execute(f"DELETE FROM quick_report_items WHERE quick_report_id IN ({qph})", qids)
        con.execute(f"DELETE FROM quick_reports WHERE id IN ({qph})", qids)
    try:
        con.execute(f"DELETE FROM quick_reporting_barcode_items WHERE bill_id IN ({ph})", bill_ids)
    except sqlite3.Error:
        pass

    # Regular reporting leftover from older seeds
    report_ids = [r[0] for r in con.execute(f"SELECT id FROM reports WHERE bill_id IN ({ph})", bill_ids)]
    if report_ids:
        rph = ",".join("?" * len(report_ids))
        item_ids = [r[0] for r in con.execute(f"SELECT id FROM report_items WHERE report_id IN ({rph})", report_ids)]
        if item_ids:
            iph = ",".join("?" * len(item_ids))
            try:
                con.execute(f"DELETE FROM specimen_collection_tests WHERE report_item_id IN ({iph})", item_ids)
            except sqlite3.Error:
                pass
        try:
            con.execute(f"DELETE FROM specimen_collections WHERE bill_id IN ({ph})", bill_ids)
        except sqlite3.Error:
            pass
        con.execute(f"DELETE FROM report_items WHERE report_id IN ({rph})", report_ids)
        con.execute(f"DELETE FROM reports WHERE id IN ({rph})", report_ids)

    try:
        con.execute(f"DELETE FROM receipts WHERE bill_id IN ({ph})", bill_ids)
    except sqlite3.Error:
        pass
    con.execute(f"DELETE FROM bill_items WHERE bill_id IN ({ph})", bill_ids)
    con.execute(f"DELETE FROM bills WHERE id IN ({ph})", bill_ids)
    con.execute("DELETE FROM patients WHERE id=?", (patient_id,))


def pick_profile_ids(con: sqlite3.Connection) -> list[int]:
    ranked = con.execute(
        """
        SELECT p.id, COUNT(pi.id) AS items
        FROM profiles p
        JOIN profile_items pi ON pi.profile_id=p.id
          AND UPPER(COALESCE(pi.item_type,'TEST'))='TEST'
          AND pi.test_id IS NOT NULL
        WHERE COALESCE(p.active_for_reporting,1)=1
          AND COALESCE(p.active,1)=1
        GROUP BY p.id
        HAVING items >= 3
        ORDER BY items DESC, p.id
        """
    ).fetchall()
    available = {int(r["id"]): int(r["items"]) for r in ranked}
    chosen: list[int] = []
    for pid in PREFERRED_PROFILE_IDS:
        if pid in available and pid not in chosen:
            chosen.append(pid)
        if len(chosen) >= MAX_PROFILES:
            break
    for pid, _items in sorted(available.items(), key=lambda x: (-x[1], x[0])):
        if len(chosen) >= MAX_PROFILES:
            break
        if pid not in chosen:
            chosen.append(pid)
    if not chosen:
        raise SystemExit("No suitable profiles found")
    return chosen


def load_profile_bundle(con: sqlite3.Connection, profile_id: int) -> dict:
    p = con.execute(
        """
        SELECT id, name, COALESCE(NULLIF(TRIM(display_name),''), name) display_name,
               COALESCE(price,0) price, COALESCE(department_id,0) department_id
        FROM profiles WHERE id=?
        """,
        (profile_id,),
    ).fetchone()
    if not p:
        raise SystemExit(f"Profile id {profile_id} not found")
    dept = con.execute("SELECT name FROM departments WHERE id=?", (p["department_id"],)).fetchone()
    dept_name = dept["name"] if dept else ""
    tests = con.execute(
        """
        SELECT t.id test_id, t.name test_name, COALESCE(u.name,'') unit, COALESCE(t.normal_range,'') normal_range,
               COALESCE(t.method,'') method, COALESCE(t.priority,0) priority, COALESCE(t.report_order,0) report_order,
               COALESCE(t.highlight_parameter,0) highlight_parameter, COALESCE(d.name,'') department_name
        FROM profile_items pi
        JOIN tests t ON t.id=pi.test_id
        LEFT JOIN units u ON u.id=t.unit_id
        LEFT JOIN departments d ON d.id=t.department_id
        WHERE pi.profile_id=?
          AND UPPER(COALESCE(pi.item_type,'TEST'))='TEST'
          AND pi.test_id IS NOT NULL
        ORDER BY COALESCE(pi.priority, t.report_order, t.priority, 0), t.name
        """,
        (profile_id,),
    ).fetchall()
    if not tests:
        raise SystemExit(f"Profile {p['name']} has no tests")
    return {
        "id": p["id"],
        "name": p["display_name"] or p["name"],
        "price": float(p["price"] or 0),
        "department_name": dept_name,
        "tests": [dict(t) for t in tests],
    }


def parse_mid(normal: str, fallback: float) -> float:
    text = (normal or "").replace(",", " ")
    nums: list[float] = []
    cur = ""
    for ch in text:
        if ch.isdigit() or ch in ".-":
            cur += ch
        elif cur:
            try:
                nums.append(float(cur))
            except ValueError:
                pass
            cur = ""
    if cur:
        try:
            nums.append(float(cur))
        except ValueError:
            pass
    nums = [n for n in nums if abs(n) < 1e6]
    if len(nums) >= 2:
        return (nums[0] + nums[1]) / 2
    if len(nums) == 1:
        return nums[0]
    return fallback


def parse_range_limits(normal: str) -> tuple[float | None, float | None]:
    text = (normal or "").replace(",", " ")
    nums: list[float] = []
    cur = ""
    for ch in text:
        if ch.isdigit() or ch in ".-":
            cur += ch
        elif cur:
            try:
                nums.append(float(cur))
            except ValueError:
                pass
            cur = ""
    if cur:
        try:
            nums.append(float(cur))
        except ValueError:
            pass
    nums = [n for n in nums if abs(n) < 1e6]
    if len(nums) >= 2:
        return nums[0], nums[1]
    if len(nums) == 1:
        return nums[0], nums[0]
    return None, None


def flag_for_value(value_text: str, normal: str) -> tuple[str, int]:
    try:
        value = float(str(value_text).strip())
    except ValueError:
        return "", 0
    low, high = parse_range_limits(normal)
    if low is not None and value < low:
        return "LOW", 0
    if high is not None and value > high:
        return "HIGH", 0
    return "", 0


def synth_value(test_name: str, normal: str, visit_idx: int, total_visits: int) -> str:
    name = (test_name or "").lower()
    base_map = {
        "hemoglobin": 13.2, "rbc": 4.6, "wbc": 7.2, "platelet": 220.0, "pcv": 40.0, "hct": 40.0,
        "mcv": 88.0, "mch": 29.0, "mchc": 33.5, "rdw": 13.0, "neutrophil": 58.0, "lymphocyte": 32.0,
        "monocyte": 6.0, "bilirubin": 0.8, "sgot": 28.0, "sgpt": 26.0, "ast": 28.0, "alt": 26.0,
        "alp": 85.0, "protein": 7.0, "albumin": 4.2, "globulin": 2.8, "cholesterol": 185.0,
        "triglyceride": 140.0, "hdl": 48.0, "ldl": 110.0, "vldl": 28.0, "creatinine": 0.95,
        "urea": 28.0, "uric": 5.2, "sodium": 138.0, "potassium": 4.2, "chloride": 102.0,
        "t3": 1.2, "t4": 8.5, "tsh": 2.4, "glucose": 98.0, "hba1c": 5.8, "fbs": 95.0, "ppbs": 128.0,
    }
    base = None
    for key, val in base_map.items():
        if key in name:
            base = val
            break
    if base is None:
        base = parse_mid(normal, 10.0 + (abs(hash(test_name)) % 40) / 2)
    t = visit_idx / max(1, total_visits - 1)
    drift = (t - 0.5) * base * 0.28
    wave = (0.08 * base) * (1 if (visit_idx % 3) else -1)
    noise = RNG.uniform(-0.05, 0.05) * base
    value = max(0.05, base + drift + wave + noise)
    if value >= 100:
        return f"{value:.0f}"
    if value >= 10:
        return f"{value:.1f}"
    if value >= 1:
        return f"{value:.2f}"
    return f"{value:.3f}"


def insert_bill(
    con: sqlite3.Connection,
    *,
    patient_id: int,
    consultant_id: int | None,
    bundles: list[dict],
    bill_dt: datetime,
    visit_idx: int,
    paid: bool,
) -> tuple[int, dict[int, int]]:
    """Returns bill_id and map profile_id -> bill_item_id."""
    bill_no = f"QHIST-{date_only(bill_dt).replace('-', '')}-{visit_idx + 1:02d}"
    while con.execute("SELECT 1 FROM bills WHERE bill_no=?", (bill_no,)).fetchone():
        bill_no += "A"
    subtotal = sum(b["price"] for b in bundles)
    cur = con.execute(
        """
        INSERT INTO bills(bill_no,patient_id,consultant_id,bill_date,subtotal,discount,discount_type,discount_value,
          total,paid,due,payment_mode,round_mode,round_off,cash_received,cash_return,status,notes)
        VALUES(?,?,?,?,?,0,'VALUE',0,?,?,?,'Cash','NONE',0,?,0,'BILLED',?)
        """,
        (
            bill_no, patient_id, consultant_id, now_ist(bill_dt), subtotal, subtotal,
            subtotal if paid else 0, 0 if paid else subtotal, subtotal if paid else 0,
            "Quick history stress-demo seed",
        ),
    )
    bill_id = int(cur.lastrowid)
    profile_bill_items: dict[int, int] = {}
    for b in bundles:
        bi = con.execute(
            """
            INSERT INTO bill_items(bill_id,item_type,item_id,name,department_name,quantity,price,total,priority,net_amount)
            VALUES(?,?,?,?,?,1,?,?,?,?)
            """,
            (bill_id, "PROFILE", b["id"], b["name"], b["department_name"], b["price"], b["price"], b["id"] * 10, b["price"]),
        )
        profile_bill_items[b["id"]] = int(bi.lastrowid)
    if paid and subtotal > 0:
        try:
            con.execute(
                "INSERT INTO receipts(receipt_no,bill_id,amount,payment_mode,received_at) VALUES(?,?,?,?,?)",
                (f"RCP-{bill_no}", bill_id, subtotal, "Cash", now_ist(bill_dt)),
            )
        except sqlite3.Error:
            pass
    return bill_id, profile_bill_items


def insert_finished_quick_report(
    con: sqlite3.Connection,
    *,
    bill_id: int,
    patient_id: int,
    bundles: list[dict],
    profile_bill_items: dict[int, int],
    visit_idx: int,
    total_history: int,
    bill_dt: datetime,
) -> int:
    report_no = f"QR-HIST-{date_only(bill_dt).replace('-', '')}-{visit_idx + 1:02d}"
    while con.execute("SELECT 1 FROM quick_reports WHERE report_no=?", (report_no,)).fetchone():
        report_no += "A"
    created = now_ist(bill_dt + timedelta(hours=3))
    cur = con.execute(
        """
        INSERT INTO quick_reports(
          report_no,bill_id,patient_id,status,typed_by,approved_by,remarks,
          show_profile_name_on_report,show_sub_header_on_report,created_at,updated_at,profile_remarks_json
        ) VALUES(?,?,?,'FINISHED','Demo Typer','Demo Approver','Quick stress history demo',1,1,?,?, '{}')
        """,
        (report_no, bill_id, patient_id, created, created),
    )
    quick_id = int(cur.lastrowid)

    order = 10.0
    for b in bundles:
        bill_item_id = profile_bill_items[b["id"]]
        # Profile heading
        heading_key = f"H:{bill_item_id}:PROFILE:{b['id']}:{b['name']}:{order}"
        con.execute(
            """
            INSERT INTO quick_report_items(
              quick_report_id,bill_id,bill_item_id,item_key,test_id,test_name,department_name,side_header,
              result_value,unit,normal_range,method,priority,report_order_override,group_order_override,
              highlight_parameter,heading_kind,source_profile_id,source_profile_name,created_at,
              selected_for_reporting,flag_source,flag_display
            ) VALUES(?,?,?,?,NULL,?,?,?,'','','','',?,?,?,0,'PROFILE',?,?,?,1,'AUTO','ARROW')
            """,
            (
                quick_id, bill_id, bill_item_id, heading_key, b["name"], b["department_name"], "",
                order, order, order, b["id"], b["name"], created,
            ),
        )
        order += 10
        for t in b["tests"]:
            value = synth_value(t["test_name"], t["normal_range"], visit_idx, total_history)
            flag_status, is_critical = flag_for_value(value, t["normal_range"])
            item_key = f"{bill_item_id}:{t['test_id']}"
            con.execute(
                """
                INSERT INTO quick_report_items(
                  quick_report_id,bill_id,bill_item_id,item_key,test_id,test_name,department_name,side_header,
                  result_value,unit,normal_range,method,priority,report_order_override,group_order_override,
                  highlight_parameter,heading_kind,source_profile_id,source_profile_name,
                  flag_status,is_critical,critical_message,formula_status,final_result_source,created_at,
                  specimen_name,collection_type,selected_for_reporting,flag_source,flag_display
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    quick_id, bill_id, bill_item_id, item_key, t["test_id"], t["test_name"],
                    t["department_name"] or b["department_name"], "",
                    value, t["unit"], t["normal_range"], t["method"],
                    order, order, order,
                    int(t["highlight_parameter"] or 0),
                    "", b["id"], b["name"],
                    flag_status, is_critical, "", "", "MANUAL", created,
                    "Blood", "Blood", 1, "AUTO", "ARROW",
                ),
            )
            order += 10
    return quick_id


def main() -> None:
    db_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DB_DEFAULT
    if not db_path.exists():
        raise SystemExit(f"DB not found: {db_path}")

    con = sqlite3.connect(str(db_path))
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    try:
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except sqlite3.Error:
        pass

    # Ensure Quick Reporting on
    con.execute(
        "INSERT INTO settings(key,value) VALUES('quickReporting.enabled','true') "
        "ON CONFLICT(key) DO UPDATE SET value='true'"
    )
    try:
        con.execute("ALTER TABLE quick_report_items ADD COLUMN history_on_report_json TEXT NOT NULL DEFAULT ''")
    except sqlite3.Error:
        pass

    profile_ids = pick_profile_ids(con)
    bundles = [load_profile_bundle(con, pid) for pid in profile_ids]
    test_count = sum(len(b["tests"]) for b in bundles)
    print("Quick Reporting stress seed")
    print("Profiles:")
    for b in bundles:
        print(f"  - {b['name']} ({len(b['tests'])} tests)")
    print(f"Tests/visit: {test_count} | Finished visits: {HISTORY_VISITS} | Pending bills: 1")

    existing = con.execute("SELECT id FROM patients WHERE patient_no=?", (PATIENT_NO,)).fetchone()
    if existing:
        print(f"Replacing demo patient id={existing['id']}")
        cleanup_patient(con, int(existing["id"]))

    consultant = con.execute("SELECT id FROM consultants ORDER BY id LIMIT 1").fetchone()
    consultant_id = int(consultant["id"]) if consultant else None

    cur = con.execute(
        """
        INSERT INTO patients(patient_no,title,name,age,age_value,age_unit,gender,mobile,email,address,history,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            PATIENT_NO, "Mr", "History Demo Patient", "42 Years", 42, "YEARS", "Male",
            "9876500123", "history.demo@example.com", "Demo Lab Street, Chennai",
            "Quick Reporting stress-seed for history / compare / PDF charts",
            now_ist(), now_ist(),
        ),
    )
    patient_id = int(cur.lastrowid)

    today = datetime.now().replace(hour=10, minute=0, second=0, microsecond=0)
    day_offsets = [700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200, 160, 120, 90, 60, 40, 21, 10][:HISTORY_VISITS]
    history_dates = [today - timedelta(days=d) for d in day_offsets]

    created = []
    for i, dt in enumerate(history_dates):
        bill_id, profile_bill_items = insert_bill(
            con, patient_id=patient_id, consultant_id=consultant_id, bundles=bundles,
            bill_dt=dt, visit_idx=i, paid=True,
        )
        quick_id = insert_finished_quick_report(
            con, bill_id=bill_id, patient_id=patient_id, bundles=bundles,
            profile_bill_items=profile_bill_items, visit_idx=i, total_history=HISTORY_VISITS, bill_dt=dt,
        )
        created.append((date_only(dt), bill_id, quick_id, "FINISHED"))

    # Pending bill only — billed profiles, no quick_report yet
    pending_bill_id, _ = insert_bill(
        con, patient_id=patient_id, consultant_id=consultant_id, bundles=bundles,
        bill_dt=today, visit_idx=HISTORY_VISITS, paid=True,
    )
    created.append((date_only(today), pending_bill_id, None, "PENDING"))

    con.commit()

    finished = con.execute(
        "SELECT COUNT(*) c FROM quick_reports WHERE patient_id=? AND UPPER(status)='FINISHED'",
        (patient_id,),
    ).fetchone()["c"]
    items = con.execute(
        """
        SELECT COUNT(*) c FROM quick_report_items qri
        JOIN quick_reports qr ON qr.id=qri.quick_report_id
        WHERE qr.patient_id=? AND qri.test_id IS NOT NULL
        """,
        (patient_id,),
    ).fetchone()["c"]
    # Pending check: bill has unfinished tests
    pending_ok = con.execute(
        """
        SELECT COUNT(*) c FROM bill_items bi
        WHERE bi.bill_id=? AND UPPER(COALESCE(bi.item_type,''))='PROFILE'
        """,
        (pending_bill_id,),
    ).fetchone()["c"]
    con.close()

    print("\nSeeded OK (Quick Reporting only)")
    print(f"  Patient : {PATIENT_NO} / History Demo Patient / 9876500123")
    print(f"  Finished quick reports: {finished}")
    print(f"  Finished quick test rows: {items}")
    print(f"  Pending bill today: {pending_bill_id} ({pending_ok} profiles)")
    print(f"  quickReporting.enabled = true")
    print(f"  DB: {db_path}")
    print("\nHow to test:")
    print("  1. Confirm Quick Reporting mode is on")
    print("  2. Reporting > Pending Results (today) > History Demo / 9876500123")
    print("  3. Open pending bill - Prev chips / history from prior finished quick reports")
    print("  4. Include on PDF > Chart > Finish/Print")
    print("\nVisits:")
    for d, b, q, st in created:
        print(f"  {d}  bill={b} quick={q} {st}")


if __name__ == "__main__":
    main()
