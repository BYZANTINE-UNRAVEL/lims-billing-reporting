import sqlite3
from pathlib import Path

db = Path(r"D:\lims_db\lims.sqlite3")
con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
con.row_factory = sqlite3.Row

print("DB", db)
print("reports by status:")
for r in con.execute(
    "SELECT UPPER(COALESCE(status,'')) AS s, COUNT(*) AS c FROM reports GROUP BY 1 ORDER BY c DESC"
):
    print(" ", dict(r))

approved = con.execute(
    "SELECT COUNT(*) AS c FROM reports WHERE UPPER(COALESCE(status,''))='APPROVED'"
).fetchone()["c"]

queue_approved = con.execute(
    """
  SELECT COUNT(*) AS c FROM (
    SELECT r.id
    FROM reports r
    LEFT JOIN report_items ri ON ri.report_id=r.id
      AND ri.test_id IS NOT NULL
      AND COALESCE(ri.selected_for_reporting,1)=1
    WHERE COALESCE(r.report_scope,'COLLECTION')<>'STAGING'
      AND COALESCE(r.status,'')<>'COLLECTION_STAGING'
    GROUP BY r.id
    HAVING COUNT(ri.id)>0
      AND SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='APPROVED'
        AND TRIM(COALESCE(ri.result_value,''))<>'' THEN 1 ELSE 0 END)>0
      AND SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='PENDING'
        OR TRIM(COALESCE(ri.result_value,''))='' THEN 1 ELSE 0 END)=0
      AND SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='ENTERED'
        AND TRIM(COALESCE(ri.result_value,''))<>'' THEN 1 ELSE 0 END)=0
  )
"""
).fetchone()["c"]

print("status=APPROVED:", approved)
print("queue APPROVED (all items approved):", queue_approved)
print("total reports:", con.execute("SELECT COUNT(*) AS c FROM reports").fetchone()["c"])

try:
    print("quick_reports by status:")
    for r in con.execute(
        "SELECT UPPER(COALESCE(status,'')) AS s, COUNT(*) AS c FROM quick_reports GROUP BY 1 ORDER BY c DESC"
    ):
        print(" ", dict(r))
except Exception as e:
    print("quick:", e)

con.close()
