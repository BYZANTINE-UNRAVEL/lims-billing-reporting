from pathlib import Path
styles = Path(r'D:\lims-billing-reporting\tools\_rt-styles-snip.css').read_text(encoding='utf-8')
for pat in ['result-row{', 'result-row ', '.result-row', 'small-field{', 'compact-result']:
    print('\n====', pat)
    i = 0
    count = 0
    while True:
        j = styles.find(pat, i)
        if j < 0: break
        a = styles.rfind('}', 0, j) + 1
        b = styles.find('}', j)
        if b < 0: break
        chunk = styles[a:b+1].strip()
        if count < 8:
            print(chunk[:700])
            count += 1
        i = j + max(1, len(pat))
