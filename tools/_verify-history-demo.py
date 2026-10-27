import sqlite3

c = sqlite3.connect(r"D:\lims_db\lims.sqlite3")
c.row_factory = sqlite3.Row
p = c.execute(
    "SELECT id,patient_no,name,mobile FROM patients WHERE patient_no=?",
    ("HIST-DEMO-001",),
).fetchone()
print("patient", dict(p))
pid = p["id"]
print(
    "bills",
    c.execute("SELECT COUNT(*) c FROM bills WHERE patient_id=?", (pid,)).fetchone()["c"],
)
for r in c.execute(
    """
  SELECT r.id,r.status,b.bill_no,substr(b.bill_date,1,10) d,
    (SELECT COUNT(*) FROM report_items ri WHERE ri.report_id=r.id AND ri.test_id IS NOT NULL) tests,
    (SELECT COUNT(*) FROM report_items ri WHERE ri.report_id=r.id AND ri.heading_kind='PROFILE') profiles
  FROM reports r JOIN bills b ON b.id=r.bill_id
  WHERE b.patient_id=? ORDER BY b.bill_date
""",
    (pid,),
):
    print(dict(r))
print("Hb trend:")
for r in c.execute(
    """
  SELECT substr(b.bill_date,1,10) d, ri.result_value, ri.result_status
  FROM report_items ri
  JOIN reports r ON r.id=ri.report_id
  JOIN bills b ON b.id=r.bill_id
  WHERE b.patient_id=? AND ri.test_name LIKE '%Hemoglobin%'
  ORDER BY b.bill_date
""",
    (pid,),
):
    print(" ", dict(r))
c.close()
