from pathlib import Path
import re

path = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.ts')
text = path.read_text(encoding='utf-8')
m = re.search(r"styles:\s*\[\s*`", text)
print('styles start at', m.start() if m else None)
if not m:
    raise SystemExit(1)
i = m.end()
end = text.find('`]', i)
print('styles end at', end)
print('styles length chars', end - i)
print('around end:', repr(text[end:end + 40]))
# line numbers
print('start line', text[: m.start()].count('\n') + 1)
print('end line', text[:end].count('\n') + 1)
