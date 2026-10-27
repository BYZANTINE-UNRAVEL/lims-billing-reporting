import sqlite3
from pathlib import Path

con = sqlite3.connect(r"D:\lims_db\lims.sqlite3")
con.row_factory = sqlite3.Row
print("quick_reports cols:")
print([r[1] for r in con.execute("PRAGMA table_info(quick_reports)")])
print("quick_report_items cols:")
print([r[1] for r in con.execute("PRAGMA table_info(quick_report_items)")])
print("settings:")
for r in con.execute("SELECT key,value FROM settings WHERE key LIKE '%quick%' OR key LIKE '%Quick%'"):
    print(dict(r))
print("quick status counts:")
for r in con.execute("SELECT status, COUNT(*) c FROM quick_reports GROUP BY status"):
    print(dict(r))
# sample finished item
row = con.execute(
    "SELECT * FROM quick_report_items WHERE test_id IS NOT NULL ORDER BY id DESC LIMIT 1"
).fetchone()
if row:
    d = dict(row)
    for k in list(d)[:40]:
        print(f"  {k}={d[k]!r}")
con.close()
