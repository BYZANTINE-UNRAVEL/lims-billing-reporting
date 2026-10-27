import sqlite3
from pathlib import Path

db = Path(r"D:\lims_db\lims.sqlite3")
con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
con.row_factory = sqlite3.Row
print("report cols", [r[1] for r in con.execute("PRAGMA table_info(reports)").fetchall()])
print("report_item cols sample", [r[1] for r in con.execute("PRAGMA table_info(report_items)").fetchall()][:40])
print("recent reports:")
for r in con.execute("""
  SELECT r.id,r.status,r.report_scope,b.bill_no,b.bill_date,p.name,
    (SELECT COUNT(*) FROM report_items ri WHERE ri.report_id=r.id AND ri.test_id IS NOT NULL) items
  FROM reports r JOIN bills b ON b.id=r.bill_id JOIN patients p ON p.id=b.patient_id
  ORDER BY r.id DESC LIMIT 8
"""):
    print(dict(r))
print("sample report_item:")
row = con.execute("""
  SELECT * FROM report_items WHERE test_id IS NOT NULL AND TRIM(COALESCE(result_value,''))<>'' ORDER BY id DESC LIMIT 1
""").fetchone()
if row:
    d = dict(row)
    for k in list(d)[:35]:
        print(f"  {k}={d[k]!r}")
# units join
print("units", con.execute("SELECT id,name FROM units LIMIT 5").fetchall())
# profile 1 items
print("CBC items:")
for r in con.execute("""
  SELECT pi.test_id,t.name,u.name unit,t.normal_range,t.method,t.department_id,d.name dept
  FROM profile_items pi
  JOIN tests t ON t.id=pi.test_id
  LEFT JOIN units u ON u.id=t.unit_id
  LEFT JOIN departments d ON d.id=t.department_id
  WHERE pi.profile_id=1 AND UPPER(COALESCE(pi.item_type,'TEST'))='TEST'
  ORDER BY COALESCE(pi.priority,0), t.name
"""):
    print(dict(r))
con.close()
