import { CommonModule } from '@angular/common';
import { Component, EventEmitter, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { UiDialogService } from '../../shared/ui-dialog.service';
import { RecordStampComponent } from '../../shared/record-stamp.component';
import { NeedDirective } from '../../shared/login.service';

type ChartLinkStep = 0 | 1 | 2;

@Component({
  selector: 'app-history-chart-links-master',
  standalone: true,
  imports: [CommonModule, RecordStampComponent, NeedDirective, FormsModule],
  template: `
    <section class="chart-links-shell">
      <div class="panel-heading">
        <div class="panel-heading-left">
          <div class="panel-icon">⛓</div>
          <div>
            <h2>Chart Links</h2>
            <p>Named multi-test history chart groups (e.g. FBS + PPBS, GTT). Enable each link in Report Typing to print on that report’s PDF — creating a link here alone does not print.</p>
          </div>
        </div>
        <span class="info-pill">{{ groups().length }} group{{ groups().length === 1 ? '' : 's' }}</span>
      </div>

      <ng-container *ngIf="view === 'list'; else formTpl">
        <div class="list-toolbar">
          <label class="search-field"><span>Search</span><input [(ngModel)]="listSearch" placeholder="Name or code"></label>
          <div class="status-toggle">
            <button type="button" [class.active]="listMode==='ALL'" (click)="listMode='ALL'">All</button>
            <button type="button" [class.active]="listMode==='ACTIVE'" (click)="listMode='ACTIVE'">Active</button>
            <button type="button" [class.active]="listMode==='INACTIVE'" (click)="listMode='INACTIVE'">Inactive</button>
          </div>
          <button class="action-btn primary" type="button" (click)="openCreate()">+ New chart link</button>
        </div>

        <div class="table-card">
          <table class="masters-table">
            <thead>
              <tr><th>Group</th><th>Code</th><th>Linked tests</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let g of filteredGroups()">
                <td><strong class="entity-name">{{ g.name }}</strong><app-record-stamp type="history_chart" [recordId]="g.id" [name]="'Chart link · ' + g.name"></app-record-stamp></td>
                <td><span class="order-chip">{{ g.code }}</span></td>
                <td>
                  <div class="member-chips">
                    <span class="member-chip" *ngFor="let it of g.items" [class.primary]="it.is_primary">
                      {{ it.series_label || it.test_name || it.test_code }}{{ it.is_primary ? ' · primary' : '' }}
                    </span>
                  </div>
                </td>
                <td><span class="status-badge" [class.inactive]="!g.active"><i></i>{{ g.active ? 'Active' : 'Inactive' }}</span></td>
                <td class="row-actions">
                  <button class="edit-btn" type="button" (click)="openEdit(g)">Edit</button>
                  <button class="mini-status-action" *ngIf="g.active" type="button" (click)="setActive(g, false)">Deactivate</button>
                  <button class="mini-status-action activate" *ngIf="!g.active" type="button" (click)="setActive(g, true)">Activate</button>
                  <button class="icon-action delete" type="button" appNeed="tests:delete" title="Delete group" (click)="deleteGroup(g)">×</button>
                </td>
              </tr>
            </tbody>
          </table>
          <div class="empty-inline" *ngIf="!filteredGroups().length">No chart link groups yet. Create FBS+PPBS or GTT groups here.</div>
        </div>
      </ng-container>

      <ng-template #formTpl>
        <div class="form-toolbar">
          <button class="action-btn ghost" type="button" (click)="backToList()">← Back to list</button>
          <strong>{{ form.id ? 'Edit chart link' : 'Create chart link' }}</strong>
        </div>

        <div class="advanced-test-entry test-stepper-card">
          <div class="test-stepper-head span-all">
            <button type="button" *ngFor="let step of steps; let i = index" class="test-stepper-step"
              [class.active]="stepIndex === i" [class.done]="i < stepIndex" (click)="goStep(i)">
              <span>{{ i + 1 }}</span>
              <strong>{{ step.title }}</strong>
              <small>{{ step.caption }}</small>
            </button>
          </div>

          <div class="test-step-panel span-all" *ngIf="stepIndex === 0">
            <div class="form-section-title">Basic</div>
            <div class="test-step-grid">
              <label class="master-field wide"><span>Group name <b class="req">*</b></span>
                <input [(ngModel)]="form.name" (ngModelChange)="onNameChange()" placeholder="e.g. FBS + PPBS">
              </label>
              <label class="master-field"><span>Code</span>
                <input [(ngModel)]="form.code" (ngModelChange)="codeTouched = true" placeholder="Auto from name">
              </label>
              <label class="switch-field">
                <span>Active</span>
                <span class="switch-line">
                  <input type="checkbox" [(ngModel)]="form.active">
                  <span class="switch-visual"></span>
                  <b>{{ form.active ? 'Yes' : 'No' }}</b>
                </span>
              </label>
            </div>
            <p class="editor-help">This name appears on the PDF history page title when the link is enabled in Report Typing.</p>
          </div>

          <div class="test-step-panel span-all" *ngIf="stepIndex === 1">
            <div class="form-section-title">Linked tests <b class="req">*</b></div>
            <label class="master-field wide"><span>Search tests</span>
              <input [(ngModel)]="testSearch" (ngModelChange)="onTestSearch()" placeholder="Code or name">
            </label>
            <div class="picker-results" *ngIf="testSearch.trim()">
              <button type="button" class="picker-row" *ngFor="let t of testResults()" (click)="addTest(t)" [disabled]="isSelected(+t.id)">
                <b>{{ t.display_name || t.name }}</b>
                <small>{{ t.code }} · {{ t.unit_name || 'no unit' }}</small>
                <em>{{ isSelected(+t.id) ? 'Added' : 'Add' }}</em>
              </button>
              <div class="empty-inline" *ngIf="!testResults().length">No matching active tests.</div>
            </div>

            <div class="selected-list" *ngIf="form.items.length">
              <div class="selected-row" *ngFor="let it of form.items; let i = index">
                <div class="selected-main">
                  <strong>{{ it.test_name }}</strong>
                  <small>{{ it.test_code }}{{ it.unit_name ? ' · ' + it.unit_name : '' }}</small>
                </div>
                <label class="series-label"><span>Series label</span>
                  <input [(ngModel)]="it.series_label" [placeholder]="it.test_name">
                </label>
                <label class="check-pill"><input type="radio" name="primaryTest" [checked]="it.is_primary" (change)="setPrimary(i)"> Primary</label>
                <div class="row-move">
                  <button type="button" class="mini-btn" (click)="moveItem(i, -1)" [disabled]="i===0">↑</button>
                  <button type="button" class="mini-btn" (click)="moveItem(i, 1)" [disabled]="i===form.items.length-1">↓</button>
                  <button type="button" class="mini-btn danger" (click)="removeItem(i)">Remove</button>
                </div>
              </div>
            </div>
            <div class="required-hint" *ngIf="form.items.length < 2">Select at least two tests.</div>
            <div class="required-hint" *ngIf="form.items.length >= 2 && !hasPrimary()">Mark one test as primary (owns the history page).</div>
          </div>

          <div class="test-step-panel span-all" *ngIf="stepIndex === 2">
            <div class="form-section-title">Review & save</div>
            <div class="test-save-summary">
              <strong>{{ form.name || 'Untitled group' }}</strong>
              <span>{{ form.code || 'No code' }} · {{ form.items.length }} tests · {{ form.active ? 'Active' : 'Inactive' }}</span>
            </div>
            <div class="member-chips review-chips">
              <span class="member-chip" *ngFor="let it of form.items" [class.primary]="it.is_primary">
                {{ it.series_label || it.test_name }}{{ it.is_primary ? ' · primary' : '' }}
              </span>
            </div>
            <div class="validation-summary" *ngIf="validationErrors().length">
              <strong>Required before saving</strong>
              <button type="button" *ngFor="let issue of validationErrors()" (click)="goStep(issue.step)">{{ issue.label }}</button>
            </div>
            <div class="note err" *ngIf="saveError">{{ saveError }}</div>
          </div>

          <div class="stepper-actions span-all">
            <button class="action-btn ghost" type="button" (click)="prevStep()" [disabled]="stepIndex === 0">Back</button>
            <button class="action-btn ghost" type="button" *ngIf="stepIndex < 2" (click)="nextStep()">Continue</button>
            <button class="action-btn primary" type="button" *ngIf="stepIndex === 2" [disabled]="saving || validationErrors().length > 0" (click)="save()">
              {{ saving ? 'Saving…' : (form.id ? 'Save changes' : 'Save group') }}
            </button>
          </div>
        </div>
      </ng-template>
    </section>
  `,
  styles: [`
    .chart-links-shell{display:grid;gap:14px}
    .panel-heading{display:flex;justify-content:space-between;gap:12px;align-items:center}
    .panel-heading-left{display:flex;gap:12px;align-items:center}
    .panel-icon{width:42px;height:42px;border-radius:14px;display:grid;place-items:center;background:var(--surface-2);border:1px solid var(--border);font-size:18px}
    .panel-heading h2{margin:0;font-size:20px}.panel-heading p{margin:4px 0 0;color:var(--muted);font-size:13px}
    .info-pill{border:1px solid var(--border);border-radius:999px;padding:6px 10px;font-size:12px;font-weight:850;color:var(--muted);background:var(--surface)}
    .list-toolbar,.form-toolbar{display:flex;gap:10px;align-items:end;flex-wrap:wrap}
    .search-field{display:grid;gap:4px;min-width:220px;flex:1}.search-field span{font-size:11px;font-weight:900;color:var(--muted)}
    .search-field input,.master-field input,.series-label input{height:40px;border:1px solid var(--border);border-radius:11px;background:var(--input,var(--surface-2));color:var(--text);padding:0 11px;font-weight:750}
    .status-toggle{display:flex;gap:6px}.status-toggle button{height:36px;padding:0 12px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);color:var(--muted);font-weight:850}
    .status-toggle button.active{background:linear-gradient(135deg,#2563eb,#6d4aff);color:#fff;border-color:transparent}
    .action-btn{height:40px;padding:0 14px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2);color:var(--text);font-weight:850;cursor:pointer}
    .action-btn.primary{background:linear-gradient(135deg,#2563eb,#6d4aff);color:#fff;border-color:transparent}
    .action-btn.ghost{background:transparent}
    .table-card{border:1px solid var(--border);border-radius:18px;overflow:hidden;background:var(--surface)}
    .masters-table{width:100%;border-collapse:collapse}.masters-table th,.masters-table td{padding:11px 12px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
    .masters-table th{color:var(--muted);font-size:11px;text-transform:uppercase;background:var(--surface-2)}
    .entity-name{font-size:14px}.order-chip{display:inline-flex;padding:4px 8px;border-radius:999px;background:var(--surface-2);border:1px solid var(--border);font-size:11px;font-weight:850}
    .member-chips{display:flex;flex-wrap:wrap;gap:6px}.member-chip{display:inline-flex;padding:4px 8px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);font-size:11px;font-weight:800}
    .member-chip.primary{border-color:color-mix(in srgb,#2563eb 45%,var(--border));background:color-mix(in srgb,#2563eb 12%,var(--surface));color:#1d4ed8}
    .status-badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:850}.status-badge i{width:8px;height:8px;border-radius:50%;background:#22c55e}.status-badge.inactive i{background:#94a3b8}
    .row-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
    .edit-btn,.mini-status-action,.mini-btn{height:32px;padding:0 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);color:var(--text);font-weight:800;cursor:pointer}
    .mini-status-action.activate{color:#15803d}.icon-action.delete{width:32px;height:32px;border-radius:9px;border:1px solid rgba(239,68,68,.35);background:transparent;color:#ef4444;font-size:18px}
    .empty-inline{padding:16px;color:var(--muted);font-weight:750}
    .test-stepper-card{border:1px solid var(--border);border-radius:18px;padding:16px;background:var(--surface);display:grid;gap:14px}
    .test-stepper-head{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .test-stepper-step{display:grid;grid-template-columns:28px 1fr;gap:4px 10px;align-items:center;text-align:left;padding:10px;border:1px solid var(--border);border-radius:14px;background:var(--surface-2);color:var(--text);cursor:pointer}
    .test-stepper-step span{width:28px;height:28px;border-radius:999px;display:grid;place-items:center;background:var(--surface);border:1px solid var(--border);font-weight:900;grid-row:span 2}
    .test-stepper-step strong{font-size:13px}.test-stepper-step small{color:var(--muted);font-size:11px}
    .test-stepper-step.active{border-color:#2563eb;box-shadow:inset 0 0 0 1px #2563eb}.test-stepper-step.done span{background:#2563eb;color:#fff;border-color:#2563eb}
    .form-section-title{font-size:14px;font-weight:900;margin-bottom:10px}.req{color:#ef4444}
    .test-step-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.master-field{display:grid;gap:5px}.master-field span{font-size:11px;font-weight:900;color:var(--muted)}.master-field.wide{grid-column:1/-1}
    .switch-field{display:grid;gap:6px;align-content:start}.switch-line{display:flex;align-items:center;gap:8px}
    .editor-help,.required-hint{color:var(--muted);font-size:12px;font-weight:750}.required-hint{color:#b45309}
    .picker-results{border:1px solid var(--border);border-radius:14px;max-height:220px;overflow:auto;background:var(--surface-2)}
    .picker-row{width:100%;display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:10px 12px;border:0;border-bottom:1px solid var(--border);background:transparent;color:var(--text);text-align:left;cursor:pointer}
    .picker-row small{grid-column:1;color:var(--muted)}.picker-row em{grid-row:span 2;align-self:center;font-style:normal;font-size:11px;font-weight:850;color:#2563eb}
    .picker-row:disabled{opacity:.55;cursor:default}
    .selected-list{display:grid;gap:8px;margin-top:12px}
    .selected-row{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) auto auto;gap:10px;align-items:center;padding:10px;border:1px solid var(--border);border-radius:14px;background:var(--surface-2)}
    .selected-main{display:grid;gap:2px}.selected-main small{color:var(--muted)}
    .series-label{display:grid;gap:4px;font-size:11px;font-weight:850;color:var(--muted)}
    .check-pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:850}
    .row-move{display:flex;gap:4px}.mini-btn.danger{color:#ef4444}
    .test-save-summary{display:grid;gap:4px;padding:12px;border-radius:14px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:10px}
    .review-chips{margin-bottom:12px}
    .validation-summary{display:grid;gap:6px;padding:12px;border:1px solid rgba(245,158,11,.4);border-radius:14px;background:rgba(245,158,11,.08)}
    .validation-summary button{text-align:left;border:0;background:transparent;color:#b45309;font-weight:800;cursor:pointer}
    .note.err{color:#b91c1c;font-weight:800}
    .stepper-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}
    @media(max-width:900px){.test-stepper-head,.test-step-grid,.selected-row{grid-template-columns:1fr}}
  `]
})
export class HistoryChartLinksMasterComponent implements OnInit {
  private readonly uiDialog = inject(UiDialogService);
  @Output() changed = new EventEmitter<void>();
  view: 'list' | 'form' = 'list';
  listSearch = '';
  listMode: 'ALL' | 'ACTIVE' | 'INACTIVE' = 'ALL';
  groups = signal<any[]>([]);
  stepIndex: ChartLinkStep = 0;
  steps = [
    { title: 'Basic', caption: 'Name and code' },
    { title: 'Tests', caption: 'Pick linked tests' },
    { title: 'Save', caption: 'Review and finish' }
  ];
  form: any = this.emptyForm();
  codeTouched = false;
  testSearch = '';
  testResults = signal<any[]>([]);
  private testSearchTimer: any = null;
  saving = false;
  saveError = '';

  async ngOnInit() { await this.reload(); }

  emptyForm() {
    return { id: 0, name: '', code: '', active: true, items: [] as any[] };
  }

  filteredGroups() {
    const q = this.listSearch.trim().toLowerCase();
    return this.groups().filter((g: any) => {
      if (this.listMode === 'ACTIVE' && !g.active) return false;
      if (this.listMode === 'INACTIVE' && g.active) return false;
      if (!q) return true;
      const hay = `${g.name || ''} ${g.code || ''} ${(g.items || []).map((x: any) => x.test_name || x.test_code).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }

  async reload() {
    const rows = await window.limsApi.listHistoryChartGroups?.(false) || [];
    this.groups.set(Array.isArray(rows) ? rows : []);
  }

  openCreate() {
    this.form = this.emptyForm();
    this.codeTouched = false;
    this.stepIndex = 0;
    this.saveError = '';
    this.testSearch = '';
    this.testResults.set([]);
    this.view = 'form';
  }

  openEdit(g: any) {
    this.form = {
      id: +g.id || 0,
      name: g.name || '',
      code: g.code || '',
      active: !!g.active,
      items: (g.items || []).map((it: any) => ({
        test_id: +it.test_id,
        test_code: it.test_code || '',
        test_name: it.test_name || '',
        unit_name: it.unit_name || '',
        series_label: it.series_label || '',
        is_primary: !!it.is_primary,
        display_order: +it.display_order || 0
      }))
    };
    this.codeTouched = true;
    this.stepIndex = 0;
    this.saveError = '';
    this.view = 'form';
  }

  backToList() {
    this.view = 'list';
    this.form = this.emptyForm();
    this.saveError = '';
  }

  onNameChange() {
    if (this.codeTouched) return;
    const raw = String(this.form.name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    this.form.code = raw.slice(0, 24);
  }

  goStep(i: number) {
    this.stepIndex = Math.max(0, Math.min(2, Math.floor(i))) as ChartLinkStep;
  }
  nextStep() { if (this.stepIndex < 2) this.stepIndex = (this.stepIndex + 1) as ChartLinkStep; }
  prevStep() { if (this.stepIndex > 0) this.stepIndex = (this.stepIndex - 1) as ChartLinkStep; }

  onTestSearch() {
    if (this.testSearchTimer) clearTimeout(this.testSearchTimer);
    this.testSearchTimer = setTimeout(() => void this.fetchTests(), 180);
  }

  private async fetchTests() {
    const q = this.testSearch.trim();
    if (!q) { this.testResults.set([]); return; }
    const api: any = window.limsApi;
    if (api.searchMastersTests) {
      const res = await api.searchMastersTests({ q, state: 'ACTIVE', status: 'ALL', page: 1, pageSize: 40 });
      this.testResults.set(Array.isArray(res?.rows) ? res.rows : []);
      return;
    }
    const all = await window.limsApi.listTests(true);
    const qq = q.toLowerCase();
    this.testResults.set((all || []).filter((t: any) =>
      `${t.code || ''} ${t.name || ''} ${t.display_name || ''}`.toLowerCase().includes(qq)
    ).slice(0, 40));
  }

  isSelected(testId: number) {
    return this.form.items.some((x: any) => +x.test_id === +testId);
  }

  addTest(t: any) {
    const id = +t.id || 0;
    if (!id || this.isSelected(id)) return;
    this.form.items.push({
      test_id: id,
      test_code: t.code || '',
      test_name: t.display_name || t.name || '',
      unit_name: t.unit_name || '',
      series_label: '',
      is_primary: this.form.items.length === 0,
      display_order: (this.form.items.length + 1) * 1000
    });
  }

  removeItem(index: number) {
    const wasPrimary = !!this.form.items[index]?.is_primary;
    this.form.items.splice(index, 1);
    if (wasPrimary && this.form.items.length) this.form.items[0].is_primary = true;
  }

  moveItem(index: number, delta: number) {
    const next = index + delta;
    if (next < 0 || next >= this.form.items.length) return;
    const copy = this.form.items.slice();
    const [row] = copy.splice(index, 1);
    copy.splice(next, 0, row);
    copy.forEach((it: any, i: number) => { it.display_order = (i + 1) * 1000; });
    this.form.items = copy;
  }

  setPrimary(index: number) {
    this.form.items.forEach((it: any, i: number) => { it.is_primary = i === index; });
  }

  hasPrimary() { return this.form.items.some((x: any) => x.is_primary); }

  validationErrors(): { step: number; label: string }[] {
    const out: { step: number; label: string }[] = [];
    if (!String(this.form.name || '').trim()) out.push({ step: 0, label: 'Group name is required' });
    if (this.form.items.length < 2) out.push({ step: 1, label: 'Select at least two tests' });
    if (this.form.items.length >= 2 && !this.hasPrimary()) out.push({ step: 1, label: 'Mark one primary test' });
    return out;
  }

  async save() {
    if (this.validationErrors().length) return;
    this.saving = true;
    this.saveError = '';
    try {
      await window.limsApi.saveHistoryChartGroup?.({
        id: this.form.id || undefined,
        name: this.form.name,
        code: this.form.code,
        active: !!this.form.active,
        items: this.form.items.map((it: any, i: number) => ({
          test_id: it.test_id,
          display_order: it.display_order || (i + 1) * 1000,
          is_primary: !!it.is_primary,
          series_label: it.series_label || ''
        }))
      });
      await this.reload();
      this.changed.emit();
      this.backToList();
    } catch (e: any) {
      this.saveError = String(e?.message || e || 'Unable to save chart link group.').replace(/^Error:\s*/i, '');
    } finally {
      this.saving = false;
    }
  }

  async setActive(g: any, active: boolean) {
    try {
      await window.limsApi.setHistoryChartGroupActive?.(+g.id, active);
      await this.reload();
      this.changed.emit();
    } catch (e: any) {
      await this.uiDialog.alert({
        title: 'Unable to update status',
        message: String(e?.message || e || 'Unable to update status.').replace(/^Error:\s*/i, ''),
        tone: 'danger'
      });
    }
  }

  async deleteGroup(g: any) {
    const ok = await this.uiDialog.confirm({
      title: 'Delete chart link?',
      message: `Delete chart link “${g.name}”? This cannot be undone.`,
      tone: 'danger',
      confirmText: 'Delete',
      cancelText: 'Cancel'
    });
    if (!ok) return;
    try {
      await window.limsApi.deleteHistoryChartGroup?.(+g.id);
      await this.reload();
      this.changed.emit();
    } catch (e: any) {
      await this.uiDialog.alert({
        title: 'Unable to delete',
        message: String(e?.message || e || 'Unable to delete group.').replace(/^Error:\s*/i, ''),
        tone: 'danger'
      });
    }
  }
}
