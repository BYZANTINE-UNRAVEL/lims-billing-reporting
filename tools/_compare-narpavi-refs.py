import sqlite3, json, re

db = sqlite3.connect(r"C:\Users\HEMS\Downloads\lims (2).sqlite3")
db.row_factory = sqlite3.Row

patterns = [
  'ESR', 'Bleeding', 'Clotting', 'Blood Group', 'Rh', 'T3', 'T4', 'TSH', 'FT3', 'FT4',
  'Sodium', 'Potassium', 'Chloride', 'Bicarbonate', 'HCO3', 'Glucose', 'Urea', 'Creatinine', 'CRP',
  'HIV', 'HCV', 'HBsAg', 'VDRL', 'Bilirubin', 'Protein', 'Albumin', 'Globulin', 'A/G', 'SGOT', 'SGPT',
  'AST', 'ALT', 'Alkaline', 'ALP', 'cholesterol', 'Triglyceride', 'HDL', 'LDL', 'VLDL', 'NON HDL', 'NON-HDL'
]

where = ' OR '.join(['(t.name LIKE ? OR IFNULL(t.display_name,"") LIKE ? OR IFNULL(t.code,"") LIKE ?)'] * len(patterns))
args = []
for n in patterns:
    args.extend([f'%{n}%', f'%{n}%', f'%{n}%'])

sql = f'''
SELECT t.id, t.code, t.name, t.display_name, t.normal_range, u.name AS unit
FROM tests t
LEFT JOIN units u ON u.id=t.unit_id
WHERE COALESCE(t.active,1)=1 AND ({where})
ORDER BY t.name
'''
tests = [dict(r) for r in db.execute(sql, args)]
ref_sql = '''
SELECT gender, age_min, age_max, age_unit, lower_limit, upper_limit, reference_text, display_order
FROM test_reference_ranges
WHERE test_id=? AND COALESCE(is_active,1)=1
ORDER BY display_order, id
'''
for t in tests:
    t['refs'] = [dict(r) for r in db.execute(ref_sql, (t['id'],))]

# Also list all units for context
units = [dict(r) for r in db.execute('SELECT id, name FROM units WHERE COALESCE(active,1)=1 ORDER BY name')]
out = {'tests': tests, 'units': units}
Path = __import__('pathlib').Path
Path(r'D:\lims-billing-reporting\tools\_compare-narpavi-out.json').write_text(
    json.dumps(out, indent=2, default=str), encoding='utf-8'
)
print(f'wrote {len(tests)} tests, {len(units)} units')
db.close()
