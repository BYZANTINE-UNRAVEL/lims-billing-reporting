#!/usr/bin/env python3
"""Compare PDF text order vs DB/typing order for a quick report."""
from __future__ import annotations

import re
import sqlite3
import sys
from pathlib import Path

DB = Path(r"D:\lims_db\lims.sqlite3")
PDF = Path(r"C:\Users\HEMS\AppData\Local\Temp\lims-report-pdf-temp\report-temp-QHIST-20260918-18-1790541564744.pdf")


def extract_pdf_text(path: Path) -> str:
    try:
        import fitz  # pymupdf
        doc = fitz.open(str(path))
        return "\n".join(page.get_text("text") for page in doc)
    except Exception as e1:
        print("pymupdf:", e1)
    try:
        from pdfminer.high_level import extract_text
        return extract_text(str(path)) or ""
    except Exception as e2:
        print("pdfminer:", e2)
    # Fallback: pdftotext
    import subprocess
    try:
        out = subprocess.check_output(["pdftotext", "-layout", str(path), "-"], text=True, errors="replace")
        return out
    except Exception as e3:
        print("pdftotext:", e3)
    raise SystemExit("No PDF text extractor available")


def main() -> None:
    con = sqlite3.connect(str(DB))
    con.row_factory = sqlite3.Row
    qr = con.execute(
        """
        SELECT id, report_no, bill_id FROM quick_reports
        WHERE report_no LIKE '%QHIST-20260918%' OR report_no LIKE '%20260918-18%'
        ORDER BY id DESC LIMIT 3
        """
    ).fetchall()
    if not qr:
        qr = con.execute(
            "SELECT id, report_no, bill_id FROM quick_reports WHERE report_no LIKE '%HIST%' ORDER BY id DESC LIMIT 3"
        ).fetchall()
    print("REPORTS:", [dict(r) for r in qr])
    qid = int(qr[0]["id"])
    print("USING", qid, qr[0]["report_no"])

    # Same ORDER BY used in getQuickFinishedReport (approx)
    rows = con.execute(
        """
        SELECT qri.id, qri.test_id, qri.test_name, qri.heading_kind, qri.source_profile_name,
               qri.priority, qri.report_order_override, qri.group_order_override,
               qri.department_order_override, qri.department_name,
               td.priority AS test_dept_pri, pd.priority AS profile_dept_pri
        FROM quick_report_items qri
        LEFT JOIN tests t ON t.id=qri.test_id
        LEFT JOIN departments td ON td.id=t.department_id
        LEFT JOIN profiles sp ON sp.id=qri.source_profile_id
        LEFT JOIN departments pd ON pd.id=sp.department_id
        WHERE qri.quick_report_id=?
        ORDER BY COALESCE(qri.department_order_override, qri.group_order_override,
                          CASE WHEN COALESCE(qri.source_profile_id,0)>0 THEN pd.priority ELSE td.priority END,
                          qri.priority, 0),
                 COALESCE(qri.group_order_override, 0),
                 COALESCE(qri.report_order_override, qri.priority, 0), qri.id
        """,
        (qid,),
    ).fetchall()

    print("\n=== DB / typing-ish order (%d rows) ===" % len(rows))
    db_names = []
    for i, r in enumerate(rows, 1):
        kind = "HEAD" if not r["test_id"] else "TEST"
        name = r["test_name"] or ""
        db_names.append(name)
        print(
            f"{i:3} {kind:4} ro={r['report_order_override']} go={r['group_order_override']} "
            f"do={r['department_order_override']} | {(r['heading_kind'] or '-'):8} | "
            f"{(r['source_profile_name'] or '')[:24]:24} | {name}"
        )

    pdf_path = Path(sys.argv[1]) if len(sys.argv) > 1 else PDF
    print("\nPDF:", pdf_path, "exists=", pdf_path.exists())
    text = extract_pdf_text(pdf_path)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    print("\n=== PDF raw lines (first 200 non-empty) ===")
    for i, ln in enumerate(lines[:200], 1):
        print(f"{i:3}| {ln}")

    # Match DB test/heading names in PDF order (first occurrence)
    print("\n=== Name appearance order in PDF (matched against DB names) ===")
    remaining = list(dict.fromkeys(db_names))  # unique preserve order
    found = []
    blob = "\n".join(lines)
    # Scan line by line for better order
    used = set()
    for ln in lines:
        for name in remaining:
            if name in used:
                continue
            if name and name in ln:
                # avoid matching short fragments inside longer names incorrectly when equal
                found.append(name)
                used.add(name)
                break

    for i, name in enumerate(found, 1):
        db_idx = db_names.index(name) + 1 if name in db_names else -1
        print(f"{i:3} PDF  (db#{db_idx:3}) {name}")

    missing = [n for n in remaining if n not in used]
    if missing:
        print("\nNot found in PDF text extract:")
        for n in missing[:40]:
            print("  -", n)

    # Diff sequence of profile headings + tests
    print("\n=== Sequence diff (DB index vs PDF index for same names) ===")
    pdf_pos = {n: i for i, n in enumerate(found)}
    mismatches = 0
    for db_i, name in enumerate(db_names):
        if name not in pdf_pos:
            continue
        pdf_i = pdf_pos[name]
        # compare relative order among found names only
        mark = ""
        # if previous found name in DB appears after this in PDF -> disorder
        prev_found = None
        for j in range(db_i - 1, -1, -1):
            if db_names[j] in pdf_pos:
                prev_found = db_names[j]
                break
        if prev_found is not None and pdf_pos[prev_found] > pdf_i:
            mark = "  << OUT OF ORDER vs prior"
            mismatches += 1
        if mark:
            print(f"db#{db_i+1:3} pdf#{pdf_i+1:3} {name}{mark}")
    print("out-of-order pairs:", mismatches)


if __name__ == "__main__":
    main()
