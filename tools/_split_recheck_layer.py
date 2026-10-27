from pathlib import Path

workflow_path = Path(r'D:\lims-billing-reporting\electron-main\services\database-workflow.service.ts')
recheck_path = Path(r'D:\lims-billing-reporting\electron-main\services\database-recheck.service.ts')

lines = workflow_path.read_text(encoding='utf-8').splitlines(True)
# requestReportRecheck @ 1775 through line before reopenApprovedReportForCorrection @ 2118
# 1-indexed: 1775-2117 inclusive -> indices 1774:2117
start, end = 1774, 2117
block = lines[start:end]

header = """import { DatabaseCollectionService } from './database-collection.service';

export abstract class DatabaseRecheckService extends DatabaseCollectionService {
"""
body = ''.join(block)
while body.startswith('\n'):
    body = body[1:]
if not body.endswith('\n'):
    body += '\n'
footer = "}\n"
recheck_path.write_text(header + body + footer, encoding='utf-8')
print(f'Wrote {recheck_path} ({len(header + body + footer)} chars)')

before = ''.join(lines[:start])
after = ''.join(lines[end:])
before = before.replace(
    "import { DatabaseCollectionService } from './database-collection.service';",
    "import { DatabaseRecheckService } from './database-recheck.service';",
)
before = before.replace(
    "export abstract class DatabaseWorkflowService extends DatabaseCollectionService {",
    "export abstract class DatabaseWorkflowService extends DatabaseRecheckService {",
)
workflow_path.write_text(before + after, encoding='utf-8')
new_lines = (before + after).splitlines()
print(f'Workflow now {len(new_lines)} lines')
print('Head:', new_lines[0])
print('Class:', new_lines[2][:100])
print('requestReportRecheck defs:', sum(1 for l in new_lines if l.startswith('  requestReportRecheck')))
print('has reopen:', any('reopenApprovedReportForCorrection' in l for l in new_lines))
