from pathlib import Path
import re
text = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.ts').read_text(encoding='utf-8')
# find styles
idx = text.find('styles: [`')
if idx < 0:
    idx = text.find('styles:[`')
start = text.find('`', idx) + 1
# find closing `] roughly - styles end before ]
end = text.find('`]', start)
styles = text[start:end]
Path(r'D:\lims-billing-reporting\tools\_rt-styles-snip.css').write_text(styles, encoding='utf-8')
print('styles len', len(styles))
for pat in ['result-entry','result-wrap','rt-field','icon-mini','small-field','value-row','entry-grid','history-modal','approved-action-modal','rich-output-modal','output-modal','result-box','param-main','item-row']:
    print('\n====', pat)
    i = 0
    count = 0
    while True:
        j = styles.find(pat, i)
        if j < 0: break
        # walk back to start of rule (previous } or start)
        a = styles.rfind('}', 0, j) + 1
        b = styles.find('}', j)
        chunk = styles[a:b+1].strip()
        if pat in chunk and count < 5:
            print(chunk[:500])
            count += 1
        i = j + len(pat)
