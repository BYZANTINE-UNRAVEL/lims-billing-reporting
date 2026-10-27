import sqlite3
db = sqlite3.connect(r'C:\Users\HEMS\Downloads\lims (2).sqlite3')
db.row_factory = sqlite3.Row
sql = '''SELECT t.id,t.code,t.name,u.name unit,t.normal_range
FROM tests t LEFT JOIN units u ON u.id=t.unit_id
WHERE t.name LIKE ? OR IFNULL(t.code,'') LIKE ? OR IFNULL(t.display_name,'') LIKE ?'''
for pat in ['Bleed', 'Clot', 'BT', 'CT', 'HCO', 'Bicarb', 'Random', 'VDRL', 'GLU_R', 'Glucose']:
    print('==', pat)
    for r in db.execute(sql, (f'%{pat}%',)*3):
        print(dict(r))
print('== BT/CT names')
for r in db.execute("SELECT id,code,name,normal_range FROM tests WHERE name LIKE '%Bleeding%' OR name LIKE '%Clotting%' OR upper(code) IN ('BT','CT')"):
    print(dict(r))
