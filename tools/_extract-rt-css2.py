from pathlib import Path
styles = Path(r'D:\lims-billing-reporting\tools\_rt-styles-snip.css').read_text(encoding='utf-8')
for pat in ['rt-chevron', 'result-editor', 'compact-result-row', 'small-field', 'rt-control{', 'result-input-label', 'flag-select', 'rt-result-label']:
    print('\n====', pat)
    i = 0
    count = 0
    while True:
        j = styles.find(pat, i)
        if j < 0:
            break
        a = styles.rfind('}', 0, j) + 1
        b = styles.find('}', j)
        if b < 0:
            break
        chunk = styles[a:b+1].strip()
        if pat in chunk and count < 6:
            print(chunk[:600])
            count += 1
        i = j + max(1, len(pat))
