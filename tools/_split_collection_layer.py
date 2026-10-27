from pathlib import Path

workflow_path = Path(r'D:\lims-billing-reporting\electron-main\services\database-workflow.service.ts')
collection_path = Path(r'D:\lims-billing-reporting\electron-main\services\database-collection.service.ts')

lines = workflow_path.read_text(encoding='utf-8').splitlines(True)
# Lines 1735-2805 inclusive (1-indexed) = indices 1734:2805
start, end = 1734, 2805
block = lines[start:end]

header = """import { DatabaseBillingService } from './database-billing.service';

export abstract class DatabaseCollectionService extends DatabaseBillingService {
"""
body = ''.join(block)
while body.startswith('\n'):
    body = body[1:]
if not body.endswith('\n'):
    body += '\n'
footer = "}\n"

collection_path.write_text(header + body + footer, encoding='utf-8')
print(f'Wrote {collection_path} ({len(header + body + footer)} chars)')

before = lines[:start]
after = lines[end:]

text_before = ''.join(before)
text_before = text_before.replace(
    "import { DatabaseBillingService } from './database-billing.service';",
    "import { DatabaseCollectionService } from './database-collection.service';",
)
text_before = text_before.replace(
    "export abstract class DatabaseWorkflowService extends DatabaseBillingService {",
    "export abstract class DatabaseWorkflowService extends DatabaseCollectionService {",
)

new_workflow = text_before + ''.join(after)
workflow_path.write_text(new_workflow, encoding='utf-8')

new_lines = new_workflow.splitlines()
print(f'Workflow now {len(new_lines)} lines (was {len(lines)})')
print('Head:', new_lines[0])
print('Class:', new_lines[2][:120])
for i, l in enumerate(new_lines):
    if 'statement(filters' in l:
        print(f'statement at line {i + 1}')
        break
defs = [
    i + 1
    for i, l in enumerate(new_lines)
    if l.startswith('  protected ensureCollectionSchema') or l.startswith('  ensureCollectionSchema')
]
print('ensureCollectionSchema defs in workflow:', defs)
print('ensureCollectionSchema calls in workflow:', sum(1 for l in new_lines if 'ensureCollectionSchema' in l))
print('collection file methods sample:', sum(1 for l in (header + body).splitlines() if l.startswith('  ') and '(' in l and '{' in l))
