from pathlib import Path
import re

comp = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.ts')
scss = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.scss')
text = comp.read_text(encoding='utf-8')
m = re.search(r"styles:\s*\[\s*`", text)
if not m:
    raise SystemExit('styles not found')
i = m.end()
end = text.find('`]', i)
css = text[i:end]
# Trim leading newline if present for cleaner scss
if css.startswith('\n'):
    css = css[1:]
# Also trim trailing whitespace before closing
css = css.rstrip() + '\n'
scss.write_text(css, encoding='utf-8')
print(f'Wrote scss ({len(css)} chars, {css.count(chr(10))} lines)')

# Replace styles block with styleUrls
replacement = "styleUrls: ['./report-typing-page.component.scss']"
new_text = text[: m.start()] + replacement + text[end + 2 :]  # skip `]
comp.write_text(new_text, encoding='utf-8')
print('Updated component decorator')
# verify
nt = comp.read_text(encoding='utf-8')
assert "styleUrls: ['./report-typing-page.component.scss']" in nt
assert 'styles: [`' not in nt
print('OK')
