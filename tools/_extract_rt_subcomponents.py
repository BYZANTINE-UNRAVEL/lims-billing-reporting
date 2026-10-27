"""Extract RT queue / entry / approve templates into host-injected subcomponents."""
from pathlib import Path
import re

rt_path = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.ts')
text = rt_path.read_text(encoding='utf-8')
lines = text.splitlines(True)

# Find template boundaries by markers
def find_line(pred, start=0):
    for i in range(start, len(lines)):
        if pred(lines[i]):
            return i
    raise SystemExit(f'not found from {start}')

# Line indices 0-based matching earlier read
# Queue: inside ng-container !selectedReport — content from report-fixed-head through closing ng-container
# Template starts at line with `  template: \``
tmpl_start = find_line(lambda l: l.strip().startswith('template:'))
# Find queue ng-container
q_open = find_line(lambda l: '*ngIf="!selectedReport(); else reportWorkspace"' in l)
# Content starts next line after q_open
q_content_start = q_open + 1
# Closing </ng-container> for queue — first </ng-container> after q_open at indent of 6 spaces that closes it
# Looking at structure: `      </ng-container>` before reportWorkspace
q_end = find_line(lambda l: l.startswith('      </ng-container>\n') or l == '      </ng-container>\r\n', q_content_start)
# Actually the closing tag line
assert '</ng-container>' in lines[q_end]

ws_start = find_line(lambda l: '#reportWorkspace' in l, q_end)
entry_start = find_line(lambda l: "*ngSwitchCase=\"'ENTRY'\"" in l, ws_start)
entry_open_line = entry_start  # ng-container line
# ENTRY content is inside ng-container; ends at next ngSwitchCase APPROVE
approve_start = find_line(lambda l: "*ngSwitchCase=\"'APPROVE'\"" in l, entry_start + 1)
approved_start = find_line(lambda l: '*ngSwitchDefault' in l, approve_start + 1)
# End of switch content before closing ng-container of switch
switch_close = find_line(lambda l: l.startswith('            </ng-container>\n') or l.startswith('            </ng-container>\r\n'), approved_start)
# Find the switch's closing — the one after APPROVED case. Looking at structure:
# 675:            </ng-container>  closes ngSwitch
# Actually approved case ends, then </ng-container> for switch

# ENTRY body: lines after entry ng-container open until approve ng-container (exclusive)
# Include the inner content only (not the wrapping ng-container tags)
entry_body_start = entry_start + 1
entry_body_end = approve_start  # exclusive — approve's ng-container line

approve_body_start = approve_start + 1
# approve case ends at approved_start
approve_case_end = approved_start

approved_body_start = approved_start + 1
# Find closing of approved ng-container — next `              </ng-container>` after approved_start
approved_body_end = None
for i in range(approved_start + 1, len(lines)):
    if lines[i].startswith('              </ng-container>'):
        approved_body_end = i
        break
assert approved_body_end

queue_html = ''.join(lines[q_content_start:q_end])
entry_html = ''.join(lines[entry_body_start:entry_body_end])
entry_html = re.sub(r'\n\s*</ng-container>\s*$', '\n', entry_html)
# Parent exposes selected report as `r`; child receives it as @Input() report
entry_html = re.sub(r'\br\b', 'report', entry_html)

approve_html = ''.join(lines[approve_body_start:approve_case_end])
approve_html = re.sub(r'\n\s*</ng-container>\s*$', '\n', approve_html)
approve_html = re.sub(r'\br\b', 'report', approve_html)

approved_html = ''.join(lines[approved_body_start:approved_body_end])
approved_html = re.sub(r'\br\b', 'report', approved_html)

print('Queue lines', q_content_start + 1, '-', q_end)
print('Entry lines', entry_body_start + 1, '-', entry_body_end)
print('Approve lines', approve_body_start + 1, '-', approve_case_end)
print('Approved lines', approved_body_start + 1, '-', approved_body_end)

# Transform: wrap with page inject alias via *ngIf="page as p" — use `page` property on component
# Prefix component member accesses. Strategy: leave template mostly as-is by making child
# inherit via a public `page` field and rewriting root-level references.

# Collect class method/property names from export class body
class_idx = find_line(lambda l: 'export class ReportTypingPageComponent' in l)
class_body = ''.join(lines[class_idx:])
members = set(re.findall(
    r'^\s+(?:readonly |private |public |protected |async )?(?:get )?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|\(|\{|:)',
    class_body,
    re.M,
))
# Also signals assigned
members.update(re.findall(r'^\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*signal', class_body, re.M))
# Common fields
members.update({
    'reportStatus', 'quickReporting', 'busy', 'fromDate', 'toDate', 'queuePage', 'queuePageSize',
    'reportSearchField', 'queueSearchFieldOptions', 'returnUncheckedToPending', 'workspaceMode',
    'maxHistoryOnReportTests', 'historyPagesNamesOpen', 'reportQueueView',
})
# Never prefix these (JS/Angular/local)
skip = {
    'let', 'as', 'of', 'trackBy', 'index', 'true', 'false', 'null', 'undefined', 'event',
    'console', 'window', 'Math', 'Date', 'String', 'Number', 'Array', 'Object', 'JSON',
    'ngIf', 'ngFor', 'ngSwitch', 'ngSwitchCase', 'ngSwitchDefault', 'ngModel', 'ngClass',
    'ngValue', 'formControl', 'matMenuTriggerFor', 'matMenuItem', 'class', 'type', 'role',
    'title', 'aria', 'disabled', 'checked', 'indeterminate', 'placeholder', 'attr',
    'click', 'change', 'ngModelChange', 'stopPropagation', 'preventDefault',
    'page', 'host', 'report', 'r', 'x', 'h', 'c', 'i', 'gi', 'group', 'item', 'section',
    'block', 'link', 'opt', 's', 'ev', 'or', 'w', 'p', 'qb', 'row', 'dept', 'peer',
}


def prefix_template(html: str, alias: str = 'page') -> str:
    """Prefix likely parent member references with alias. Conservative on local lets."""
    local_vars = set(skip)
    for m in re.finditer(r'\blet\s+([a-zA-Z_][a-zA-Z0-9_]*)\b', html):
        local_vars.add(m.group(1))
    for m in re.finditer(r'\bas\s+([a-zA-Z_][a-zA-Z0-9_]*)\b', html):
        local_vars.add(m.group(1))

    def repl_expr(expr: str) -> str:
        # Replace bare member names not already prefixed and not local
        def word(m):
            name = m.group(1)
            if name in local_vars or name == alias:
                return name
            if name in members or name.endswith('Change'):
                # Avoid double-prefix
                return f'{alias}.{name}'
            # Heuristic: camelCase starting lowercase often parent members if ending with common suffixes
            if name in members:
                return f'{alias}.{name}'
            return name

        # Don't touch string literals
        parts = re.split(r"('(?:\\'|[^'])*'|\"(?:\\\"|[^\"])*\")", expr)
        out = []
        for i, part in enumerate(parts):
            if i % 2 == 1:  # string
                out.append(part)
            else:
                out.append(re.sub(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', word, part))
        return ''.join(out)

    # {{ ... }}
    html = re.sub(r'\{\{([^}]+)\}\}', lambda m: '{{' + repl_expr(m.group(1)) + '}}', html)
    # [attr]="..." (click)="..." *dir="..."
    html = re.sub(
        r'(\*|\[|\()([a-zA-Z*\[\]().-]+)(\)|\]|)="([^"]*)"',
        lambda m: f'{m.group(1)}{m.group(2)}{m.group(3)}="{repl_expr(m.group(4))}"',
        html,
    )
    return html


queue_prefixed = prefix_template(queue_html)
entry_prefixed = prefix_template(entry_html)
# For approve component: combine both modes with *ngIf on page.workspaceMode()
approve_combined = f'''
              <ng-container *ngIf="page.workspaceMode()==='APPROVE'">
{prefix_template(approve_html)}              </ng-container>
              <ng-container *ngIf="page.workspaceMode()!=='APPROVE' && page.workspaceMode()!=='ENTRY'">
{prefix_template(approved_html)}              </ng-container>
'''

def write_input_component(filename: str, selector: str, class_name: str, template_body: str, with_report: bool = False):
    path = Path(rf'D:\lims-billing-reporting\src\app\features\reports\{filename}')
    report_input = "\n  @Input({{ required: true }}) report!: any;" if with_report else ""
    content = f'''import {{ CommonModule }} from '@angular/common';
import {{ Component, Input }} from '@angular/core';
import {{ FormsModule, ReactiveFormsModule }} from '@angular/forms';
import {{ MatMenuModule }} from '@angular/material/menu';
import {{ OverlayModule }} from '@angular/cdk/overlay';

@Component({{
  selector: '{selector}',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, OverlayModule],
  template: `
{template_body}  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`:host {{ display: contents; }}`]
}})
export class {class_name} {{
  /** Parent Report Typing page (methods + signals). */
  @Input({{ required: true }}) page!: any;{report_input}
}}
'''
    path.write_text(content, encoding='utf-8')
    print(f'Wrote {filename} ({len(content)} chars)')

write_input_component(
    'report-typing-queue.component.ts',
    'app-report-typing-queue',
    'ReportTypingQueueComponent',
    queue_prefixed,
)
write_input_component(
    'report-typing-entry.component.ts',
    'app-report-typing-entry',
    'ReportTypingEntryComponent',
    entry_prefixed,
    with_report=True,
)
write_input_component(
    'report-typing-approve.component.ts',
    'app-report-typing-approve',
    'ReportTypingApproveComponent',
    approve_combined,
    with_report=True,
)

# Patch parent template: replace queue block, entry/approve switch cases
new_lines = list(lines)

# Replace from q_open through q_end (inclusive of open ng-container through close)
# with: <app-report-typing-queue *ngIf="!selectedReport()" [page]="this"></app-report-typing-queue>
queue_replacement = '      <app-report-typing-queue *ngIf="!selectedReport()" [page]="this"></app-report-typing-queue>\n'
# Keep else reportWorkspace — original was ng-container with else. Need workspace still.
# Structure change:
#   <app-report-typing-queue *ngIf="!selectedReport()" [page]="this" />
#   <ng-template #reportWorkspace> ... stays but we need *ngIf selectedReport for workspace
# Original uses ng-container *ngIf="!selectedReport(); else reportWorkspace"
# New:
#   <app-report-typing-queue *ngIf="!selectedReport()" [page]="this"></app-report-typing-queue>
#   <ng-container *ngIf="selectedReport()" [ngTemplateOutlet]="reportWorkspace"></ng-container>
# Or keep ng-template and:
#   <ng-container *ngIf="selectedReport(); else queueEmpty">
#   ...
# Simpler: replace open ng-container line + content + close with queue component AND keep else working:
#   <ng-container *ngIf="!selectedReport(); else reportWorkspace">
#     <app-report-typing-queue [page]="this"></app-report-typing-queue>
#   </ng-container>

queue_replacement = (
    '      <ng-container *ngIf="!selectedReport(); else reportWorkspace">\n'
    '        <app-report-typing-queue [page]="this"></app-report-typing-queue>\n'
    '      </ng-container>\n'
)
new_lines[q_open:q_end + 1] = [queue_replacement]

# Re-find markers after queue replacement shifted lines
text2 = ''.join(new_lines)
lines2 = text2.splitlines(True)

def find2(pred, start=0):
    for i in range(start, len(lines2)):
        if pred(lines2[i]):
            return i
    raise SystemExit('marker missing after queue patch')

entry_start2 = find2(lambda l: "*ngSwitchCase=\"'ENTRY'\"" in l)
approve_start2 = find2(lambda l: "*ngSwitchCase=\"'APPROVE'\"" in l, entry_start2 + 1)
approved_start2 = find2(lambda l: '*ngSwitchDefault' in l, approve_start2 + 1)
approved_end2 = None
for i in range(approved_start2 + 1, len(lines2)):
    if lines2[i].startswith('              </ng-container>'):
        approved_end2 = i
        break
# Replace from entry_start2 through approved_end2 inclusive with:
switch_replacement = '''              <app-report-typing-entry *ngSwitchCase="'ENTRY'" [page]="this" [report]="r"></app-report-typing-entry>
              <app-report-typing-approve *ngSwitchCase="'APPROVE'" [page]="this" [report]="r"></app-report-typing-approve>
              <app-report-typing-approve *ngSwitchDefault [page]="this" [report]="r"></app-report-typing-approve>
'''
lines2[entry_start2:approved_end2 + 1] = [switch_replacement]

new_text = ''.join(lines2)

# Add imports
if 'ReportTypingQueueComponent' not in new_text:
    new_text = new_text.replace(
        "import { QuickBarcodeModalComponent } from './quick-barcode-modal.component';\n",
        "import { QuickBarcodeModalComponent } from './quick-barcode-modal.component';\n"
        "import { ReportTypingQueueComponent } from './report-typing-queue.component';\n"
        "import { ReportTypingEntryComponent } from './report-typing-entry.component';\n"
        "import { ReportTypingApproveComponent } from './report-typing-approve.component';\n",
    )
new_text = new_text.replace(
    'imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, MatSnackBarModule, OverlayModule, QuickBarcodeModalComponent],',
    'imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, MatSnackBarModule, OverlayModule, QuickBarcodeModalComponent, ReportTypingQueueComponent, ReportTypingEntryComponent, ReportTypingApproveComponent],',
)

rt_path.write_text(new_text, encoding='utf-8')
print('Patched parent')
print('Parent lines', new_text.count('\n') + 1)
print('has queue tag', 'app-report-typing-queue' in new_text)
print('has entry tag', 'app-report-typing-entry' in new_text)
print('has approve tag', 'app-report-typing-approve' in new_text)
# Sanity: ENTRY case body should be gone
print('ENTRY tool-row leftover', 'Select all tests for result entry' in new_text)
