import sqlite3
db = sqlite3.connect(r'C:\Users\HEMS\Downloads\lims (2).sqlite3')
for t in ['profile_tests','profile_items','profiles']:
    rows = list(db.execute(f"SELECT name FROM sqlite_master WHERE type='table' AND name=?", (t,)))
    if not rows:
        print(t, 'MISSING')
        continue
    cols = [c[1] for c in db.execute(f'PRAGMA table_info({t})')]
    print(t, cols)
print('--- sample profile join ---')
for r in db.execute("""
SELECT p.code profile, t.code test, u.name unit, t.normal_range
FROM profiles p
JOIN profile_tests pt ON pt.profile_id=p.id
JOIN tests t ON t.id=pt.test_id
LEFT JOIN units u ON u.id=t.unit_id
WHERE t.code IN ('T3','T4','TSH','NA','K','GLU_R','TC')
LIMIT 15
"""):
    print(r)
