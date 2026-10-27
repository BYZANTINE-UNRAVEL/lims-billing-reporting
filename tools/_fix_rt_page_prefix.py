from pathlib import Path
import re

parent = Path('src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8')
idx = parent.find('export class ReportTypingPageComponent')
body = parent[idx:]
members = set(re.findall(
    r'^\s+(?:readonly |private |public |protected |async )?(?:get )?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|\(|\{|:)',
    body,
    re.M,
))
members.update(re.findall(r'^\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*signal', body, re.M))
members.update({
    'reportStatus', 'quickReporting', 'busy', 'fromDate', 'toDate', 'queuePage', 'queuePageSize',
    'reportSearchField', 'queueSearchFieldOptions', 'returnUncheckedToPending', 'workspaceMode',
    'maxHistoryOnReportTests', 'historyPagesNamesOpen', 'reportQueueView',
})
noise = {
    'constructor', 'ngOnInit', 'ngOnDestroy', 'if', 'for', 'switch', 'return', 'const', 'let', 'var',
    'new', 'throw', 'try', 'catch', 'finally', 'export', 'class', 'import', 'from', 'typeof', 'await',
    'async', 'private', 'public', 'protected', 'readonly', 'get', 'set', 'true', 'false', 'null',
}
members -= noise

skip = {
    'page', 'report', 'event', 'true', 'false', 'null', 'undefined', 'opt', 'r', 'x', 'h', 'c', 'i',
    'gi', 'group', 'item', 'section', 'block', 'link', 's', 'ev', 'or', 'w', 'p', 'qb', 'row',
    'dept', 'peer', 'key', 'name', 'label', 'value', 'order', 'id', 'items', 'sections', 'length',
    'target', 'checked', 'status', 'index', 'String', 'Number', 'Math', 'Date', 'Array', 'Object',
}


def fix_expr(expr: str) -> str:
    def word(m: re.Match) -> str:
        name = m.group(1)
        if name in skip or name.startswith('$'):
            return name
        if name in members:
            return 'page.' + name
        return name

    parts = re.split(r"('(?:\\'|[^'])*'|\"(?:\\\"|[^\"])*\")", expr)
    out = []
    for i, part in enumerate(parts):
        if i % 2 == 1:
            out.append(part)
        else:
            out.append(re.sub(r'(?<![.\w])([a-zA-Z_][a-zA-Z0-9_]*)', word, part))
    return ''.join(out)


def fix_template(html: str) -> str:
    html = re.sub(r'\{\{([^}]+)\}\}', lambda m: '{{' + fix_expr(m.group(1)) + '}}', html)
    html = re.sub(
        r'(\*|\[|\()([a-zA-Z*\[\]().-]+)(\)|\]|)="([^"]*)"',
        lambda m: f'{m.group(1)}{m.group(2)}{m.group(3)}="{fix_expr(m.group(4))}"',
        html,
    )
    while 'page.page.' in html:
        html = html.replace('page.page.', 'page.')
    return html


for name in [
    'report-typing-queue.component.ts',
    'report-typing-entry.component.ts',
    'report-typing-approve.component.ts',
]:
    p = Path('src/app/features/reports') / name
    t = p.read_text(encoding='utf-8')
    m = re.search(r'template: `(.*)`,\s*\n\s*styleUrls', t, re.S)
    if not m:
        print('no template', name)
        continue
    fixed = fix_template(m.group(1))
    t = t[: m.start(1)] + fixed + t[m.end(1) :]
    p.write_text(t, encoding='utf-8')
    print('reprefixed', name)
    hits = [l.strip() for l in fixed.splitlines() if 'reportCountByStatus' in l or 'activeQueueTitle' in l or 'isQuickFinishedEdit' in l]
    print(' ', hits[:4])
