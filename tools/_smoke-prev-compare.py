"""Smoke-check previous-result helpers without running Electron."""
from pathlib import Path

root = Path(r'D:\lims-billing-reporting')
checks = {
  'batch method': 'reportItemsLastPrevious' in (root/'electron-main/services/database-workflow.service.ts').read_text(encoding='utf-8'),
  'ipc': "reports:items-last-previous" in (root/'electron-main/main.ts').read_text(encoding='utf-8'),
  'preload': 'reportItemsLastPrevious' in (root/'electron-main/preload.ts').read_text(encoding='utf-8'),
  'api type': 'reportItemsLastPrevious' in (root/'src/app/lims-api.ts').read_text(encoding='utf-8'),
  'prefetch': 'prefetchPreviousResults' in (root/'src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8'),
  'chip': 'prev-result-chip' in (root/'src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8'),
  'compare hero': 'compare-hero' in (root/'src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8'),
  'openCompare': 'openCompare' in (root/'src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8'),
  'delta helpers': 'compareDeltaLabel' in (root/'src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8'),
}
for k,v in checks.items():
  print(('OK' if v else 'FAIL'), k)
assert all(checks.values()), 'missing pieces'

# Unit-like delta logic mirror
def parse(raw):
  import re
  raw = str(raw or '').replace(',','').strip()
  m = re.match(r'^([<>])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$', raw)
  if m:
    return m.group(1), float(m.group(2))
  m = re.match(r'^([+-]?(?:\d+(?:\.\d*)?|\.\d+))$', raw)
  if m:
    return 'EQ', float(m.group(1))
  return None, None

def tone(prev, curr):
  pm, pn = parse(prev); cm, cn = parse(curr)
  if not pm or pn is None or not cm or cn is None:
    a=str(prev or '').strip(); b=str(curr or '').strip()
    if not a or not b: return 'na'
    return 'same' if a==b else 'changed'
  if cn==pn: return 'same'
  return 'up' if cn>pn else 'down'

assert tone('10','12')=='up'
assert tone('12','10')=='down'
assert tone('10','10')=='same'
assert tone('Negative','Negative')=='same'
assert tone('Negative','Positive')=='changed'
assert tone('10','')=='na'
print('OK delta cases')
