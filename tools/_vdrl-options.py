import sqlite3, json
db = sqlite3.connect(r'C:\Users\HEMS\Downloads\lims (2).sqlite3')
db.row_factory = sqlite3.Row
# find option tables
tabs = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%option%' OR name LIKE '%choice%' OR name LIKE '%predef%' OR name LIKE '%result%')")]
print('tabs', tabs)
for t in tabs:
    cols = [c[1] for c in db.execute(f'PRAGMA table_info({t})')]
    print(t, cols)
    try:
        rows = list(db.execute(f'SELECT * FROM {t} WHERE test_id IN (77,78,79) LIMIT 20'))
        for r in rows: print(' ', dict(r))
    except Exception as e:
        print(' ', e)
# methods
print('method 28', dict(db.execute('SELECT * FROM methods WHERE id=28').fetchone() or {}))
