import sqlite3
from pathlib import Path

db_path = Path(r"D:\lims_db\lims.sqlite3")
con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
con.row_factory = sqlite3.Row
print("DB", db_path)
print("patients", con.execute("SELECT COUNT(*) c FROM patients").fetchone()["c"])
print("tests cols", [r[1] for r in con.execute("PRAGMA table_info(tests)").fetchall()])
print("profiles cols", [r[1] for r in con.execute("PRAGMA table_info(profiles)").fetchall()])
print("tests count", con.execute("SELECT COUNT(*) c FROM tests").fetchone()["c"])
print("profiles count", con.execute("SELECT COUNT(*) c FROM profiles").fetchone()["c"])
rows = con.execute("""
  SELECT p.id, COALESCE(NULLIF(TRIM(p.display_name),''), p.name) name, COUNT(pi.id) items
  FROM profiles p
  LEFT JOIN profile_items pi ON pi.profile_id=p.id
    AND UPPER(COALESCE(pi.item_type,'TEST'))='TEST' AND pi.test_id IS NOT NULL
  WHERE COALESCE(p.active_for_reporting,1)=1
  GROUP BY p.id
  HAVING items >= 3
  ORDER BY items DESC, p.id
  LIMIT 15
""").fetchall()
print("profiles with >=3 tests:")
for r in rows:
    print(dict(r))
print("sample tests:")
for r in con.execute("""
  SELECT id,name,COALESCE(unit_name,unit,'') unit, COALESCE(department_id,0) department_id
  FROM tests
  ORDER BY COALESCE(report_order,priority,0), name
  LIMIT 25
""").fetchall():
    print(dict(r))
# departments
try:
    print("depts", [dict(r) for r in con.execute("SELECT id,name FROM departments ORDER BY COALESCE(priority,0),name LIMIT 15").fetchall()])
except Exception as e:
    print("depts err", e)
con.close()
