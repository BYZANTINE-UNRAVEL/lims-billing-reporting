import sqlite3
from pathlib import Path
con = sqlite3.connect(r"D:\lims_db\lims.sqlite3")
con.row_factory = sqlite3.Row
print("bills", con.execute("SELECT COUNT(*) c FROM bills").fetchone()["c"])
print("reports", con.execute("SELECT COUNT(*) c FROM reports").fetchone()["c"])
print("consultants", [dict(r) for r in con.execute("SELECT id,name FROM consultants LIMIT 5")])
# profile prices
for pid in (1, 3, 4):
    p = con.execute("SELECT id,name,price FROM profiles WHERE id=?", (pid,)).fetchone()
    print("profile", dict(p) if p else pid)
    n = con.execute("""
      SELECT COUNT(*) c FROM profile_items
      WHERE profile_id=? AND UPPER(COALESCE(item_type,'TEST'))='TEST' AND test_id IS NOT NULL
    """, (pid,)).fetchone()["c"]
    print("  tests", n)
# check report_items collection_status default usage
print("ri cols has collection", "collection_status" in [r[1] for r in con.execute("PRAGMA table_info(report_items)")])
print("specimen_collections?", con.execute("SELECT name FROM sqlite_master WHERE name='specimen_collections'").fetchone())
con.close()
