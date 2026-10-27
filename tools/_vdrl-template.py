import sqlite3, json
db = sqlite3.connect(r'C:\Users\HEMS\Downloads\lims (2).sqlite3')
db.row_factory = sqlite3.Row
cols = [c[1] for c in db.execute('PRAGMA table_info(tests)')]
print('COLS', cols)
sql = f"SELECT t.*, u.name unit_name, d.name dept_name FROM tests t LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN departments d ON d.id=t.department_id WHERE t.name LIKE '%HIV%' OR t.name LIKE '%HCV%' OR t.name LIKE '%HBsAg%' OR t.name LIKE '%HBSAG%' OR upper(t.code) IN ('HIV','HCV','HBSAG','VDRL')"
rows = [dict(r) for r in db.execute(sql)]
print(json.dumps(rows, indent=2, default=str))
print('--- refs ---')
for r in rows:
    refs = [dict(x) for x in db.execute('SELECT * FROM test_reference_ranges WHERE test_id=?', (r['id'],))]
    print(r.get('code'), r.get('name'), refs)
print('--- units for qualitative ---')
for r in db.execute("SELECT id,name FROM units WHERE lower(name) LIKE '%qual%' OR lower(name)='' OR name IN ('-','NA','N/A','Ratio')"):
    print(dict(r))
print('--- depts serology ---')
for r in db.execute("SELECT id,name FROM departments WHERE name LIKE '%sero%' OR name LIKE '%immuno%' OR name LIKE '%micro%' OR name LIKE '%path%'"):
    print(dict(r))
