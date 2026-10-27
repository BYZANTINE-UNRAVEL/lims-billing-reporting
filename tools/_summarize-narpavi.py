import json
from pathlib import Path

data = json.loads(Path(r'D:\lims-billing-reporting\tools\_compare-narpavi-out.json').read_text(encoding='utf-8-sig'))
want = '''esr bleed clot blood rh t3 t4 tsh ft3 ft4 sodium potassium chloride bicarb hco3 glucose urea creatinin crp hiv hcv hbsag vdrl bilirubin protein albumin globulin a/g sgot sgpt ast alt alkaline alp cholesterol triglycer hdl ldl vldl non'''.split()

def hit(t):
    hay = ' '.join([str(t.get('code') or ''), str(t.get('name') or ''), str(t.get('display_name') or '')]).lower()
    return any(w in hay for w in want)

rows = [t for t in data['tests'] if hit(t)]
for t in rows:
    refs = t.get('refs') or []
    bits = []
    for r in refs:
        txt = (r.get('reference_text') or '').strip()
        if not txt:
            txt = f"{r.get('lower_limit')}-{r.get('upper_limit')} ({r.get('gender')})"
        bits.append(txt)
    ref_txt = ' || '.join(bits)[:200]
    print(f"{t['id']}\t{t.get('code')}\t{t.get('name')}\tunit={t.get('unit')}\tnormal={t.get('normal_range')}\trefs={len(refs)}\t{ref_txt}")

print('---UNITS---')
print(', '.join(u['name'] for u in data['units']))
print('total_matched_tests', len(rows))
