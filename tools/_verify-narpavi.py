import sqlite3
db = sqlite3.connect(r'C:\Users\HEMS\Downloads\lims (2).sqlite3')
db.row_factory = sqlite3.Row
print('UNITS:')
for r in db.execute("SELECT id, name, hex(name) h FROM units WHERE lower(name) LIKE '%ng%' OR lower(name) LIKE '%iu%' OR lower(name) LIKE '%mmol%' ORDER BY name"):
    print(dict(r))
print('TESTS:')
for r in db.execute("""
SELECT t.code,u.name unit,t.normal_range,
 (SELECT COUNT(*) FROM test_reference_ranges r WHERE r.test_id=t.id AND COALESCE(r.is_active,1)=1) rc
FROM tests t LEFT JOIN units u ON u.id=t.unit_id
WHERE t.code IN ('T3','T4','TSH','FT3','FT4','NA','K','CL','GLU_R','UREA','CREA','CRP','TBIL','DBIL','IBIL','TPROT','ALB','GLOB','AGRATIO','ALP','TC','TG','HDL','LDL','VLDL','TC_HDL','LDLHDLRATIO')
ORDER BY t.code"""):
    print(f"{r['code']}\tunit={r['unit']}\trefs={r['rc']}\t{(r['normal_range'] or '')[:80]}")
