"""Extract Quick Barcode modal from report-typing-page into quick-barcode-modal.component."""
from pathlib import Path
import re

rt_path = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.ts')
out_path = Path(r'D:\lims-billing-reporting\src\app\features\reports\quick-barcode-modal.component.ts')
text = rt_path.read_text(encoding='utf-8')
lines = text.splitlines(True)

# --- Extract modal template (lines 828-954 in original numbering; re-find by markers) ---
tmpl_start = None
tmpl_end = None
for i, line in enumerate(lines):
    if 'quick-barcode-backdrop' in line and '*ngIf="quickBarcodeState()' in line:
        tmpl_start = i
    if tmpl_start is not None and tmpl_end is None and i > tmpl_start and 'pdf-backdrop' in line:
        # previous blank + pdf starts; modal ends at line before blank before pdf
        # find the closing of quick barcode block: line with `      </div>` after reset buttons
        tmpl_end = i  # exclusive; pdf line
        break
# Walk back to include only barcode modal - tmpl_end should be the blank line after barcode modal
# Structure ends with:
#       </div>  (history-modal)
#     </div>    (backdrop)
# blank
# pdf
while tmpl_end > tmpl_start and lines[tmpl_end - 1].strip() == '':
    tmpl_end -= 1
modal_tmpl = ''.join(lines[tmpl_start:tmpl_end])
# Dedent 2 spaces (was nested in parent template) -> keep as-is for child root
# Replace parent-only bindings:
modal_tmpl = modal_tmpl.replace('quickBarcodeState()', 'state()')
modal_tmpl = modal_tmpl.replace('quickBarcodeState.set(null)', 'close()')
modal_tmpl = modal_tmpl.replace('(click)="qb.selectedCollectionKey=c.key"', '(click)="selectResetCollection(c)"')
# busy() stays - will be @Input busy from parent via signal or method
modal_tmpl = modal_tmpl.replace('busy()', 'busy')

print(f'Template lines {tmpl_start+1}-{tmpl_end}: {tmpl_end-tmpl_start} lines')

# --- Extract type ---
type_line = None
for i, line in enumerate(lines):
    if line.startswith('type QuickBarcodeModalState'):
        type_line = line
        break
assert type_line

# --- Extract methods: from `private quickNowParts` through `confirmQuickBarcodeReset` ---
# Keep on parent: quickBarcodeStatus/Label/HasGenerated and print* methods
meth_start = None
meth_end = None
for i, line in enumerate(lines):
    if line.startswith('  private quickNowParts()'):
        meth_start = i
    if meth_start is not None and line.startswith('  async reload()'):
        meth_end = i
        break
assert meth_start and meth_end
methods_block = ''.join(lines[meth_start:meth_end])
print(f'Methods lines {meth_start+1}-{meth_end}: {meth_end-meth_start} lines')

# --- Extract form controls ---
fc_start = None
fc_end = None
for i, line in enumerate(lines):
    if line.startswith('  quickSpecimenControl('):
        fc_start = i
    if fc_start is not None and line.startswith('  approvedReportControl('):
        fc_end = i
        break
assert fc_start and fc_end
form_controls = ''.join(lines[fc_start:fc_end])
print(f'Form controls lines {fc_start+1}-{fc_end}')

# Build reactiveControl helpers needed by form controls (minimal copy)
reactive_helpers = r'''
  private readonly reactiveGroups = new WeakMap<object, FormGroup>();
  private reactiveControl(owner: any, key: string, onChange?: (value: any) => void): FormControl<any> {
    let group = this.reactiveGroups.get(owner);
    if (!group) { group = new FormGroup({}); this.reactiveGroups.set(owner, group); }
    let control = group.get(key) as FormControl<any> | null;
    if (!control) {
      control = new FormControl(owner?.[key] ?? null);
      group.addControl(key, control);
      control.valueChanges.subscribe(value => {
        if (owner) owner[key] = value;
        onChange?.(value);
      });
    } else if (control.value !== owner?.[key]) {
      control.setValue(owner?.[key] ?? null, { emitEvent: false });
    }
    return control;
  }
'''

# Adapt methods: quickBarcodeState -> state, showError -> emit/host, etc.
adapted = methods_block
adapted = adapted.replace('this.quickBarcodeState', 'this.state')
# openQuickBarcode becomes open, and uses host callbacks for API ownership of generate/reset only
# confirm methods will call host.runGenerate / host.runReset

component = f'''import {{ CommonModule }} from '@angular/common';
import {{ Component, EventEmitter, Input, Output, signal }} from '@angular/core';
import {{ FormControl, FormGroup, FormsModule, ReactiveFormsModule }} from '@angular/forms';
import {{ DateTimeSettingsService }} from '../../shared/date-time-settings.service';

{type_line}

export type QuickBarcodeHost = {{
  runGenerate: (billId: number, payload: any) => Promise<any>;
  runReset: (billId: number, payload: any) => Promise<any>;
  askConfirm: (options: {{ title: string; message: string; details: string; confirmText: string; cancelText: string }}) => Promise<boolean>;
  showError: (message: string) => void;
}};

@Component({{
  selector: 'app-quick-barcode-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  template: `
{modal_tmpl}  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`:host {{ display: contents; }}`]
}})
export class QuickBarcodeModalComponent {{
  @Input() parentBusy: () => boolean = () => false;
  @Output() completed = new EventEmitter<string>();

  state = signal<QuickBarcodeModalState>(null);
  private host: QuickBarcodeHost | null = null;

{reactive_helpers}

  open(row: any, mode: 'GENERATE' | 'RESET', host: QuickBarcodeHost) {{
    this.host = host;
    void this.openQuickBarcode(row, mode);
  }}

  close() {{
    this.state.set(null);
  }}

  selectResetCollection(c: any) {{
    const qb = this.state();
    if (!qb) return;
    qb.selectedCollectionKey = c?.key || '';
    this.state.set({{ ...qb }});
  }}

{adapted}
{form_controls}
  private async openQuickBarcode(row: any, mode: 'GENERATE' | 'RESET') {{
'''

# The adapted block already contains openQuickBarcode and confirm* - we duplicated open declaration.
# Better approach: rewrite confirm methods in adapted block via string replace.

# Fix: remove the duplicate wrapper - don't add private async openQuickBarcode stub
# Instead rename openQuickBarcode body to be called from open()

# Re-do component more carefully
# Strip `async openQuickBarcode` and replace confirm methods

adapted2 = methods_block.replace('this.quickBarcodeState', 'this.state')

# Replace confirmQuickBarcodeGenerate API call section
adapted2 = re.sub(
    r"async confirmQuickBarcodeGenerate\(\) \{.*?this\.showSuccess\(`Barcode generated\. Sample \$\{result\.sample_id \|\| result\.sample_ids \|\| ''\} assigned to \$\{result\.affected_count \|\| 0\} item\(s\)\.`\);\n  \}",
    '''async confirmQuickBarcodeGenerate() {
    const qb = this.state(); if (!qb) return;
    qb.error = '';
    const collectionType = qb.collectionType === 'Other' ? String(qb.manualCollectionType || '').trim() : qb.collectionType;
    const ctx = this.quickSelectionContext();
    if (!ctx.ok) { qb.error = ctx.error; this.state.set(this.recomputeQuickBarcodeState(qb)); return; }
    if (!collectionType) { qb.error = 'Collection type is required.'; this.state.set(this.recomputeQuickBarcodeState(qb)); return; }
    qb.selectedSpecimenKey = ctx.specimenKey || '';
    qb.selectedCollectionKey = ctx.collectionKey || '';
    this.state.set(this.recomputeQuickBarcodeState(qb));
    if (!this.host) return;
    const result = await this.host.runGenerate(+qb.row.id, { collection_key:ctx.collectionKey, item_keys:qb.selectedItemKeys, item_specimens:ctx.itemSpecimens || [], item_collection_events:ctx.itemCollectionEvents || [], collection_date:qb.collectionDate, collection_time:qb.collectionTime, collection_type:collectionType });
    if (!result) return;
    this.state.set(null);
    this.completed.emit(`Barcode generated. Sample ${result.sample_id || result.sample_ids || ''} assigned to ${result.affected_count || 0} item(s).`);
  }''',
    adapted2,
    count=1,
    flags=re.S,
)

adapted2 = re.sub(
    r"async confirmQuickBarcodeReset\(all:boolean\) \{.*?this\.showSuccess\(`Barcode reset for \$\{result\.affected_count \|\| 0\} item\(s\)\.`\);\n  \}",
    '''async confirmQuickBarcodeReset(all: boolean) {
    const qb = this.state(); if (!qb) return;
    qb.error = '';
    if (!all && !qb.selectedCollectionKey) { qb.error = 'Please select which collection to revert.'; this.state.set({...qb}); return; }
    if (!this.host) return;
    const ok = await this.host.askConfirm({ title: all ? 'Reset all barcode collections?' : 'Reset selected collection?', message: all ? 'This will revert all Quick Reporting barcode/sample details for this bill.' : 'This will revert only the selected Quick Reporting collection.', details:'Result values and report typing data will not be cleared.', confirmText: all ? 'Reset all' : 'Reset selected', cancelText:'Cancel' });
    if (!ok) return;
    const result = await this.host.runReset(+qb.row.id, all ? { mode:'ALL' } : { collection_key:qb.selectedCollectionKey });
    if (!result) return;
    this.state.set(null);
    this.completed.emit(`Barcode reset for ${result.affected_count || 0} item(s).`);
  }''',
    adapted2,
    count=1,
    flags=re.S,
)

# openQuickBarcode: replace showError with host.showError; remove quickReporting check (parent gates)
adapted2 = adapted2.replace(
    "async openQuickBarcode(row:any, mode:'GENERATE'|'RESET') {\n    if (!this.quickReporting) return;\n    const api:any = window.limsApi as any;\n    if (!api.quickBarcodeState) { this.showError('Quick Reporting barcode service is not available in this build.'); return; }",
    "async openQuickBarcode(row:any, mode:'GENERATE'|'RESET') {\n    const api:any = window.limsApi as any;\n    if (!api.quickBarcodeState) { this.host?.showError('Quick Reporting barcode service is not available in this build.'); return; }",
)

component = f'''import {{ CommonModule }} from '@angular/common';
import {{ Component, EventEmitter, Input, Output, signal }} from '@angular/core';
import {{ FormControl, FormGroup, FormsModule, ReactiveFormsModule }} from '@angular/forms';
import {{ DateTimeSettingsService }} from '../../shared/date-time-settings.service';

{type_line}
export type QuickBarcodeHost = {{
  runGenerate: (billId: number, payload: any) => Promise<any>;
  runReset: (billId: number, payload: any) => Promise<any>;
  askConfirm: (options: {{ title: string; message: string; details: string; confirmText: string; cancelText: string }}) => Promise<boolean>;
  showError: (message: string) => void;
}};

@Component({{
  selector: 'app-quick-barcode-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  template: `
{modal_tmpl}  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`:host {{ display: contents; }}`]
}})
export class QuickBarcodeModalComponent {{
  @Input() busy = false;
  @Output() completed = new EventEmitter<string>();

  state = signal<QuickBarcodeModalState>(null);
  private host: QuickBarcodeHost | null = null;
{reactive_helpers}
  open(row: any, mode: 'GENERATE' | 'RESET', host: QuickBarcodeHost) {{
    this.host = host;
    void this.openQuickBarcode(row, mode);
  }}

  close() {{
    this.state.set(null);
  }}

  selectResetCollection(c: any) {{
    const qb = this.state();
    if (!qb) return;
    qb.selectedCollectionKey = c?.key || '';
    this.state.set({{ ...qb }});
  }}

{adapted2}
{form_controls}}}
'''

out_path.write_text(component, encoding='utf-8')
print(f'Wrote {out_path} ({len(component)} chars)')

# --- Patch parent ---
# 1. Remove type QuickBarcodeModalState
# 2. Remove modal template
# 3. Remove methods meth_start:meth_end
# 4. Remove form controls
# 5. Remove quickBarcodeState signal
# 6. Add import + ViewChild + thin openQuickBarcode + completed handler
# 7. Add component to imports and template

new_lines = list(lines)

# Remove form controls first (higher line numbers)
del new_lines[fc_start:fc_end]
# Remove methods
del new_lines[meth_start:meth_end]
# Remove template - adjust indices after deletions above that were after template (template is before methods)
# template was before methods, indices unchanged by form/method deletion... wait form and method are after template
# so only form/method deletion doesn't affect template indices. Good - tmpl_start/end still valid.
del new_lines[tmpl_start:tmpl_end]

# Remove type line
new_text = ''.join(new_lines)
new_text = re.sub(r'^type QuickBarcodeModalState = .*?\n', '', new_text, count=1, flags=re.M)

# Remove quickBarcodeState signal line
new_text = re.sub(r'^  quickBarcodeState = signal<QuickBarcodeModalState>\(null\);\n', '', new_text, count=1, flags=re.M)

# Add import
if 'quick-barcode-modal.component' not in new_text:
    new_text = new_text.replace(
        "import { UiDialogService } from '../../shared/ui-dialog.service';\n",
        "import { UiDialogService } from '../../shared/ui-dialog.service';\n"
        "import { QuickBarcodeModalComponent } from './quick-barcode-modal.component';\n",
    )

# Add to imports array
new_text = new_text.replace(
    'imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, MatSnackBarModule, OverlayModule],',
    'imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, MatSnackBarModule, OverlayModule, QuickBarcodeModalComponent],',
)

# Add ViewChild import
new_text = new_text.replace(
    'Component, ElementRef, EventEmitter, HostListener, OnDestroy, OnInit, Output, ViewChild, inject, signal',
    'Component, ElementRef, EventEmitter, HostListener, OnDestroy, OnInit, Output, ViewChild, inject, signal',
)

# Insert modal tag before pdf-backdrop (or after history modal area)
marker = '      <div class="modal-backdrop pdf-backdrop"'
if marker not in new_text:
    raise SystemExit('pdf-backdrop marker missing')
modal_tag = '''      <app-quick-barcode-modal
        [busy]="busy()"
        (completed)="onQuickBarcodeCompleted($event)"
      ></app-quick-barcode-modal>

'''
new_text = new_text.replace(marker, modal_tag + marker, 1)

# Add ViewChild + methods after class start - find a good spot after fields
# Add after `private readonly uiDialog = inject(UiDialogService);`
anchor = '  private readonly uiDialog = inject(UiDialogService);\n'
if anchor not in new_text:
    raise SystemExit('uiDialog anchor missing')
injection = '''  private readonly uiDialog = inject(UiDialogService);
  @ViewChild(QuickBarcodeModalComponent) private quickBarcodeModal?: QuickBarcodeModalComponent;

'''
new_text = new_text.replace(anchor, injection, 1)

# Add openQuickBarcode + completed handler near print methods - after quickBarcodeHasGenerated
handler = '''
  openQuickBarcode(row: any, mode: 'GENERATE' | 'RESET') {
    if (!this.quickReporting) return;
    const api: any = window.limsApi as any;
    if (!api.quickBarcodeState) { this.showError('Quick Reporting barcode service is not available in this build.'); return; }
    this.quickBarcodeModal?.open(row, mode, {
      runGenerate: (billId, payload) => this.runAction(async () => api.quickBarcodeGenerate(billId, payload), 'Unable to generate barcode.'),
      runReset: (billId, payload) => this.runAction(async () => api.quickBarcodeReset(billId, payload), 'Unable to reset barcode.'),
      askConfirm: (options) => this.askInlineConfirm(options),
      showError: (message) => this.showError(message),
    });
  }

  async onQuickBarcodeCompleted(message: string) {
    await this.loadReports();
    this.showSuccess(message);
  }

'''
# Insert after quickBarcodeHasGenerated method
m = re.search(r"  quickBarcodeHasGenerated\(r:any\): boolean \{ return .*?\}\n", new_text)
if not m:
    raise SystemExit('quickBarcodeHasGenerated not found')
new_text = new_text[: m.end()] + handler + new_text[m.end() :]

rt_path.write_text(new_text, encoding='utf-8')
print('Patched parent component')
print('Parent size', len(new_text))

remaining = [i + 1 for i, l in enumerate(new_text.splitlines()) if 'quickBarcodeState' in l]
print('Remaining quickBarcodeState lines:', remaining)
remaining_open = [i + 1 for i, l in enumerate(new_text.splitlines()) if 'confirmQuickBarcode' in l]
print('Remaining confirm in parent:', remaining_open)
