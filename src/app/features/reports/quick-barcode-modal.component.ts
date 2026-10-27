import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { DateTimeSettingsService } from '../../shared/date-time-settings.service';

type QuickBarcodeModalState = { mode:'GENERATE'|'RESET'; row:any; state:any; selectedSpecimenKey:string; selectedCollectionKey:string; collectionDate:string; collectionTime:string; collectionType:string; manualCollectionType:string; selectedItemKeys:string[]; selectedItemSpecimenKeys:Record<string,string>; itemCollectionEvents?:Record<string,{collection_date:string; collection_time:string}>; error:string; loading?:boolean; step?:1|2|3; itemGroups?:any[]; collectionEventItems?:any[]; selectedCount?:number; pendingCount?:number; validationMessage?:string } | null;

export type QuickBarcodeHost = {
  runGenerate: (billId: number, payload: any) => Promise<any>;
  runReset: (billId: number, payload: any) => Promise<any>;
  askConfirm: (options: { title: string; message: string; details: string; confirmText: string; cancelText: string }) => Promise<boolean>;
  showError: (message: string) => void;
};

@Component({
  selector: 'app-quick-barcode-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  template: `
      <div class="modal-backdrop quick-barcode-backdrop" *ngIf="state() as qb" (click)="close()">
        <div class="history-modal quick-barcode-modal collection-look-modal" (click)="$event.stopPropagation()">
          <div class="section-title form-head"><div><h3>{{qb.mode==='GENERATE' ? 'Generate Barcode' : 'Reset Barcode'}}</h3><p>{{qb.row?.bill_no}} · {{qb.row?.patient_name}}</p></div><button class="icon" type="button" (click)="close()">✕</button></div>

          <div class="flow-status quick-flow-status"><b>{{qb.mode==='GENERATE' ? 'Quick collection barcode' : 'Reset barcode collection'}}</b><span>{{qb.mode==='GENERATE' ? 'Select active pending tests. Choose one specimen for each multi-specimen item. Different pre-configured collection groups are blocked.' : 'Select one generated collection, or reset all collections explicitly.'}}</span></div>
          <div class="inline-error quick-inline-error" *ngIf="qb.loading">Loading barcode details... If this stays here, backend did not return, but the modal is still alive.</div>
          <div class="inline-error quick-inline-error" *ngIf="!qb.loading && (qb.error || qb.validationMessage)">{{qb.error || qb.validationMessage}}</div>

          <ng-container *ngIf="qb.mode==='GENERATE'">
            <div class="quick-stepper-strip">
              <button type="button" [class.active]="(qb.step || 1)===1" (click)="setQuickBarcodeStep(1)">1 Selection</button>
              <button type="button" [class.active]="(qb.step || 1)===2" (click)="setQuickBarcodeStep(2)" [disabled]="!!qb.selectionValidationMessage">2 Specimen</button>
              <button type="button" [class.active]="(qb.step || 1)===3" (click)="setQuickBarcodeStep(3)" [disabled]="!!qb.selectionValidationMessage || !!qb.specimenValidationMessage">3 Collection & Generate</button>
            </div>

            <ng-container *ngIf="(qb.step || 1)===1">
              <div class="profile-collect-card quick-tests-card quick-normal-card">
                <div class="profile-head quick-profile-head">
                  <div class="profile-title"><span class="profile-icon">☑</span><div><b>Select active items</b><small>{{qb.selectedCount || 0}} / {{qb.pendingCount || 0}} pending selected</small></div></div>
                  <div class="quick-master-actions">
                    <label class="plain-check"><input type="checkbox" [checked]="!!qb.pendingCount && qb.selectedCount===qb.pendingCount" [indeterminate]="(qb.selectedCount || 0) > 0 && (qb.selectedCount || 0) < (qb.pendingCount || 0)" (change)="toggleQuickBarcodeAllItems($any($event.target).checked)"><span>Select all pending</span></label>
                    <button class="mini-action" type="button" (click)="toggleQuickBarcodeAllItems(true)" [disabled]="!qb.pendingCount">Select all</button>
                    <button class="mini-action ghost" type="button" (click)="toggleQuickBarcodeAllItems(false)" [disabled]="!qb.selectedCount">Deselect all</button>
                  </div>
                </div>
                <div class="profile-table quick-profile-table quick-group-table quick-selection-table">
                  <div class="profile-table-head quick-table-head"><span></span><span>Profile / Group / Test</span><span>Collection type</span><span>Status</span></div>
                  <ng-container *ngFor="let group of (qb.itemGroups || []); let gi=index; trackBy: trackQuickBarcodeGroup">
                    <div class="quick-group-row" [class.not-selected]="!group.anySelected">
                      <label class="row-test-check quick-group-check">
                        <input type="checkbox" [checked]="group.allSelected" [indeterminate]="group.someSelected" [disabled]="!group.pendingCount" (change)="toggleQuickBarcodeGroup(group, $any($event.target).checked)">
                        <span class="profile-row-index">{{gi+1}}</span>
                      </label>
                      <div class="test-name-cell quick-group-title-cell">
                        <b>{{group.name}}</b>
                        <small>{{group.selectedCount}} / {{group.pendingCount}} pending selected · {{group.items.length}} item{{group.items.length===1 ? '' : 's'}}</small>
                        <button class="mini-action ghost quick-only-group" type="button" (click)="quickBarcodeSelectOnlyGroup(group)" [disabled]="!group.pendingCount">Only this group</button>
                      </div>
                      <div class="quick-chip-line"><span>{{group.collectionSummary}}</span></div>
                      <span class="status-pill" [class.approved]="group.generatedCount===group.items.length" [class.warning]="group.blocked">{{group.status}}</span>
                    </div>
                    <div class="profile-test-row quick-test-row quick-child-row" *ngFor="let item of group.items; let i=index; trackBy: trackQuickBarcodeItem" [class.not-selected]="!item._quickSelected" [class.generated-row]="item._quickGenerated">
                      <label class="row-test-check"><input type="checkbox" [checked]="item._quickSelected" [disabled]="item._quickGenerated" (change)="toggleQuickBarcodeItem(item, $any($event.target).checked)"><span class="profile-row-index">{{i+1}}</span></label>
                      <div class="test-name-cell"><b>{{item.test_name}}</b><small>{{quickBarcodeItemParentName(item)}}</small></div>
                      <div class="quick-chip-line"><span>{{item.collection_type || 'Random'}}</span><span>{{item.collect_timing || 'NOW'}}</span></div>
                      <span class="status-pill" [class.approved]="item._quickGenerated" [class.warning]="item._quickBlocked">{{item._quickGenerated ? 'Generated' : (item._quickSelected ? 'Selected' : 'Not selected')}}</span>
                    </div>
                  </ng-container>
                </div>
                <div class="button-row quick-action-row">
                  <button class="btn ghost" type="button" (click)="close()">Cancel</button>
                  <button class="btn primary" type="button" (click)="setQuickBarcodeStep(2)" [disabled]="busy || qb.loading || !!qb.selectionValidationMessage">Next: Specimen</button>
                </div>
              </div>
            </ng-container>

            <ng-container *ngIf="(qb.step || 1)===2">
              <div class="profile-collect-card quick-tests-card quick-normal-card">
                <div class="profile-head quick-profile-head">
                  <div class="profile-title"><span class="profile-icon">🧪</span><div><b>Choose specimen</b><small>Only selected pending items are shown. Different specimens are allowed.</small></div></div>
                </div>
                <div class="profile-table quick-profile-table quick-group-table quick-specimen-table">
                  <div class="profile-table-head quick-table-head"><span>Profile / Group</span><span>Test</span><span>Specimen</span><span>Status</span></div>
                  <ng-container *ngFor="let group of (qb.selectedItemGroups || []); trackBy: trackQuickBarcodeGroup">
                    <div class="quick-group-row quick-step-group-row">
                      <div class="test-name-cell quick-group-title-cell"><b>{{group.name}}</b><small>{{group.selectedCount}} selected item{{group.selectedCount===1 ? '' : 's'}}</small></div>
                      <div></div><div></div><span class="status-pill" [class.warning]="group.blocked">{{group.blocked ? 'Needs specimen' : 'Ready'}}</span>
                    </div>
                    <div class="profile-test-row quick-test-row quick-child-row" *ngFor="let item of group.items; trackBy: trackQuickBarcodeItem">
                      <div class="test-name-cell"><small>{{quickBarcodeItemParentName(item)}}</small></div>
                      <div class="test-name-cell"><b>{{item.test_name}}</b></div>
                      <div class="quick-specimen-cell">
                        <ng-container *ngIf="(item._quickSpecimens || []).length > 1; else singleQuickSpecimenStep">
                          <select class="quick-specimen-select" [formControl]="quickSpecimenControl(item)">
                            <option [ngValue]="0">Select specimen</option>
                            <option *ngFor="let s of (item._quickSpecimens || [])" [ngValue]="quickSpecimenOptionValue(s)">{{s.name}}</option>
                          </select>
                        </ng-container>
                        <ng-template #singleQuickSpecimenStep>
                          <div class="quick-chip-line"><span>{{(item._quickSpecimens && item._quickSpecimens[0] && item._quickSpecimens[0].name) || '-'}}</span></div>
                        </ng-template>
                      </div>
                      <span class="status-pill" [class.warning]="item._quickBlocked">{{item._quickStatus}}</span>
                    </div>
                  </ng-container>
                </div>
                <div class="button-row quick-action-row">
                  <button class="btn ghost" type="button" (click)="setQuickBarcodeStep(1)">Back</button>
                  <button class="btn primary" type="button" (click)="setQuickBarcodeStep(3)" [disabled]="busy || qb.loading || !!qb.specimenValidationMessage">Next: Collection event</button>
                </div>
              </div>
            </ng-container>

            <ng-container *ngIf="(qb.step || 1)===3">
              <div class="collection-defaults-card quick-defaults-card">
                <div class="quick-event-head"><b>Collection event & generate</b><small>Same specimen + collection type + same date/time shares one sample ID. Different time creates a different sample ID.</small></div>
                <div class="defaults-grid quick-defaults-grid">
                  <label>Default collection date<input type="date" [formControl]="quickFieldControl(qb,'collectionDate','dateTime')"></label>
                  <label>Default collection time<input type="time" [formControl]="quickFieldControl(qb,'collectionTime','dateTime')"></label>
                  <label>Collection type<select [formControl]="quickFieldControl(qb,'collectionType','collectionType')"><option>Random</option><option>Fasting</option><option>Post-prandial</option><option>Timed</option><option>Other</option></select></label>
                  <label *ngIf="qb.collectionType==='Other'">Manual type<input [formControl]="quickFieldControl(qb,'manualCollectionType')" placeholder="Example: 2 Hour PP"></label>
                </div>
                <div class="quick-event-editor">
                  <div class="quick-event-row" *ngFor="let ev of (qb.collectionEventItems || []); trackBy: trackQuickBarcodeEventItem">
                    <div class="quick-event-test"><b>{{ev.test_name}}</b><small>{{ev.group_name}}</small></div>
                    <div class="quick-chip-line"><span>{{ev.specimen_name}}</span><span>{{ev.collection_type}}</span><span>{{ev.collect_timing}}</span></div>
                    <label>Date<input type="date" [formControl]="quickEventControl(ev,'collection_date')"></label>
                    <label>Time<input type="time" [formControl]="quickEventControl(ev,'collection_time')"></label>
                  </div>
                </div>
                <div class="button-row quick-action-row">
                  <button class="btn ghost" type="button" (click)="setQuickBarcodeStep(2)">Back</button>
                  <button class="btn primary" type="button" (click)="confirmQuickBarcodeGenerate()" [disabled]="busy || qb.loading || !!qb.validationMessage">Generate Barcode</button>
                </div>
              </div>
            </ng-container>
          </ng-container>

          <ng-container *ngIf="qb.mode==='RESET'">
            <div class="quick-pick-grid collection-pick-grid">
              <button type="button" class="quick-pick-card collection-pick-card" *ngFor="let c of qb.state?.generated_collections || []" [class.active]="qb.selectedCollectionKey===c.key" (click)="selectResetCollection(c)">
                <b>{{c.specimen_name}} · {{c.collection_type || 'Collection'}}</b><small>{{c.collection_datetime || ((c.collection_date || '') + ' ' + (c.collection_time || ''))}}</small><small>Sample: {{c.sample_id || '-'}} · {{quickCollectionTests(c)}}</small>
              </button>
            </div>
            <div class="button-row quick-action-row"><button class="btn ghost" type="button" (click)="close()">Cancel</button><button class="btn danger-soft" type="button" (click)="confirmQuickBarcodeReset(false)" [disabled]="busy">Reset Selected Collection</button><button class="btn danger-soft" type="button" (click)="confirmQuickBarcodeReset(true)" [disabled]="busy">Reset All Collections</button></div>
          </ng-container>
        </div>
      </div>
  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`:host { display: contents; }`]
})
export class QuickBarcodeModalComponent {
  @Input() busy = false;
  @Output() completed = new EventEmitter<string>();

  state = signal<QuickBarcodeModalState>(null);
  private host: QuickBarcodeHost | null = null;

  private readonly reactiveGroups = new WeakMap<object, FormGroup>();
  private readonly controlCallbacks = new WeakMap<FormControl<any>, (value: any) => void>();
  private reactiveControl(owner: any, key: string, onChange?: (value: any) => void): FormControl<any> {
    if (!owner || (typeof owner !== 'object' && typeof owner !== 'function')) return new FormControl('');
    let group = this.reactiveGroups.get(owner);
    if (!group) { group = new FormGroup({}); this.reactiveGroups.set(owner, group); }
    let control = group.get(key) as FormControl<any> | null;
    if (!control) {
      control = new FormControl(owner[key] ?? '');
      group.addControl(key, control);
      if (onChange) {
        this.controlCallbacks.set(control, onChange);
        control.valueChanges.subscribe(value => {
          owner[key] = value;
          this.controlCallbacks.get(control!)?.(value);
        });
      } else control.valueChanges.subscribe(value => { owner[key] = value; });
    }
    const external = owner[key] ?? '';
    if (!Object.is(control.value, external)) control.setValue(external, { emitEvent: false });
    return control;
  }

  open(row: any, mode: 'GENERATE' | 'RESET', host: QuickBarcodeHost) {
    this.host = host;
    void this.openQuickBarcode(row, mode);
  }

  close() {
    this.state.set(null);
  }

  selectResetCollection(c: any) {
    const qb = this.state();
    if (!qb) return;
    qb.selectedCollectionKey = c?.key || '';
    this.state.set({ ...qb });
  }

  private quickNowParts() { const v = DateTimeSettingsService.nowInputValue(); return { date:v.slice(0,10), time:v.slice(11,16) }; }

  setQuickBarcodeStep(step:1|2|3) {
    const qb = this.state();
    if (!qb) return;
    qb.error = '';
    if (qb.mode === 'GENERATE' && step > 1) {
      const collectionCtx = this.quickCollectionTypeContextForState(qb);
      if (!collectionCtx.ok) {
        qb.step = 1;
        qb.error = collectionCtx.error;
        this.state.set(this.recomputeQuickBarcodeState(qb));
        return;
      }
    }
    if (qb.mode === 'GENERATE' && step > 2) {
      const specimenCtx = this.quickSelectionContextForState(qb);
      if (!specimenCtx.ok) {
        qb.step = 2;
        qb.error = specimenCtx.error;
        this.state.set(this.recomputeQuickBarcodeState(qb));
        return;
      }
    }
    qb.step = step;
    this.state.set(this.recomputeQuickBarcodeState(qb));
  }
  trackQuickBarcodeGroup(_i:number, group:any) { return group?.key || _i; }
  trackQuickBarcodeItem(_i:number, item:any) { return item?.item_key || item?.id || item?.test_id || _i; }
  private recomputeQuickBarcodeState(qb:any): any {
    if (!qb) return qb;
    const items = ((qb.state?.flat_items || qb.state?.items || []) as any[]);
    const pending = items.filter((x:any)=>!this.quickItemGenerated(x));
    const selectedSet = new Set((qb.selectedItemKeys || []).map((x:any)=>String(x)));
    const map = new Map<string, any>();
    for (const item of items) {
      const itemKey = this.quickItemKey(item);
      const generated = this.quickItemGenerated(item);
      const specimens = this.quickBarcodeItemSpecimens(item);
      const selected = !generated && selectedSet.has(itemKey);
      const selectedSpecimenKey = this.quickSelectedSpecimenKeyForItem(item);
      const selectedSpecimen = specimens.find((s:any)=>this.quickSpecimenKey(s) === selectedSpecimenKey) || null;
      item._quickSpecimens = specimens;
      item._quickGenerated = generated;
      item._quickSelected = selected;
      item._quickBlocked = !generated && selected && specimens.length > 1 && !selectedSpecimenKey;
      item._quickStatus = generated ? 'Generated' : (item._quickBlocked ? 'Select specimen' : 'Pending');
      item._quickSpecimenModel = specimens.length <= 1 ? (specimens[0] ? this.quickSpecimenOptionValue(specimens[0]) : 0) : (selectedSpecimen ? this.quickSpecimenOptionValue(selectedSpecimen) : 0);
      const groupKey = this.quickBarcodeItemGroupKey(item);
      if (!map.has(groupKey)) map.set(groupKey, { key:groupKey, name:this.quickBarcodeItemParentName(item), items:[] });
      map.get(groupKey).items.push(item);
    }
    const groups = Array.from(map.values()).map((group:any)=>{
      const groupPending = (group.items || []).filter((x:any)=>!x._quickGenerated);
      const selectedCount = groupPending.filter((x:any)=>x._quickSelected).length;
      const generatedCount = (group.items || []).filter((x:any)=>x._quickGenerated).length;
      const specimenNames = Array.from(new Set((group.items || []).map((item:any)=>{
        const sp = this.quickResolvedItemSpecimen(item) || (item._quickSpecimens || [])[0];
        return String(sp?.name || sp?.specimen_name || item?.specimen_name || '').trim();
      }).filter(Boolean)));
      const collectionLabels = Array.from(new Set((group.items || []).map((item:any)=>`${item?.collection_type || 'Random'} · ${item?.collect_timing || 'NOW'}`)));
      const dateLabels = Array.from(new Set((group.items || []).map((item:any)=>this.quickBarcodeItemDateTime(item)).filter((x:string)=>x && x !== '-')));
      const blocked = groupPending.some((x:any)=>x._quickBlocked);
      group.pendingCount = groupPending.length;
      group.selectedCount = selectedCount;
      group.generatedCount = generatedCount;
      group.allSelected = !!groupPending.length && selectedCount === groupPending.length;
      group.someSelected = selectedCount > 0 && selectedCount < groupPending.length;
      group.anySelected = selectedCount > 0 || generatedCount > 0;
      group.blocked = blocked;
      group.specimenSummary = specimenNames.length ? (specimenNames.length === 1 ? String(specimenNames[0]) : `${specimenNames.length} specimens`) : '-';
      group.collectionSummary = collectionLabels.length ? (collectionLabels.length === 1 ? String(collectionLabels[0]) : `${collectionLabels.length} collection types`) : '-';
      group.dateSummary = dateLabels.length ? (dateLabels.length === 1 ? String(dateLabels[0]) : `${dateLabels.length} timings`) : '-';
      group.status = blocked ? 'Select specimen' : (!groupPending.length && generatedCount ? 'Generated' : `${selectedCount}/${groupPending.length} selected`);
      return group;
    });
    qb.itemGroups = groups;
    qb.selectedItemGroups = groups
      .map((group:any)=>({ ...group, items:(group.items || []).filter((item:any)=>item._quickSelected) }))
      .filter((group:any)=>(group.items || []).length);
    qb.collectionEventItems = this.quickBuildCollectionEventItemsForState(qb);
    qb.pendingCount = pending.length;
    qb.selectedCount = (qb.selectedItemKeys || []).filter((k:string)=>pending.some((x:any)=>this.quickItemKey(x) === k)).length;
    if (!qb.loading && qb.mode === 'GENERATE') {
      const selectionCtx = this.quickCollectionTypeContextForState(qb);
      const specimenCtx = selectionCtx.ok ? this.quickSpecimenContextForState(qb) : { ok:true, error:'' };
      const generateCtx = selectionCtx.ok ? this.quickSelectionContextForState(qb) : selectionCtx;
      qb.selectionValidationMessage = selectionCtx.ok ? '' : selectionCtx.error;
      qb.specimenValidationMessage = specimenCtx.ok ? '' : specimenCtx.error;
      const step = +(qb.step || 1);
      qb.validationMessage = step <= 1 ? qb.selectionValidationMessage : (step === 2 ? qb.specimenValidationMessage : (generateCtx.ok ? '' : generateCtx.error));
    } else {
      qb.selectionValidationMessage = '';
      qb.specimenValidationMessage = '';
      qb.validationMessage = '';
    }
    return { ...qb };
  }
  private quickCollectionTypeContextForState(qb:any): any {
    const items = ((qb.state?.flat_items || qb.state?.items || []) as any[]).filter((x:any)=>!this.quickItemGenerated(x));
    const selectedKeys = new Set((qb.selectedItemKeys || []).map((x:any)=>String(x)));
    const selectedItems = items.filter((x:any)=>selectedKeys.has(this.quickItemKey(x)));
    if (!selectedItems.length) return { ok:false, error:'Select at least one pending item.' };
    const configuredItems = selectedItems
      .map((item:any)=>({ item, key:this.quickConfiguredCollectionKey(item), label:this.quickConfiguredCollectionLabel(item) }))
      .filter((x:any)=>!!x.key);
    const collectionKeys = Array.from(new Set(configuredItems.map((x:any)=>x.key)));
    if (collectionKeys.length > 1) {
      return { ok:false, error:this.quickPrettyCollectionConflictMessage(configuredItems) };
    }
    return { ok:true, collectionKey:String(collectionKeys[0] || '') };
  }

  private quickPrettyCollectionConflictMessage(configuredItems:any[]): string {
    const grouped = new Map<string, Map<string, string[]>>();
    for (const x of configuredItems || []) {
      const label = String(x?.label || 'Configured collection').trim() || 'Configured collection';
      const groupName = this.quickBarcodeItemParentName(x?.item);
      const testName = String(x?.item?.test_name || 'Selected test').trim() || 'Selected test';
      if (!grouped.has(label)) grouped.set(label, new Map<string, string[]>());
      const profileMap = grouped.get(label)!;
      if (!profileMap.has(groupName)) profileMap.set(groupName, []);
      profileMap.get(groupName)!.push(testName);
    }
    const parts:string[] = [
      'Collection type conflict',
      '',
      'You selected items from different predefined collection timings.',
      'Choose only one timing group, deselect conflicting items, or use "Only this group".',
      ''
    ];
    for (const [label, profileMap] of grouped.entries()) {
      parts.push(label);
      for (const [profileName, tests] of profileMap.entries()) {
        parts.push(`  ${profileName}`);
        for (const testName of tests) parts.push(`    - ${testName}`);
      }
      parts.push('');
    }
    return parts.join('\n').trim();
  }

  private quickSpecimenContextForState(qb:any): any {
    const items = ((qb.state?.flat_items || qb.state?.items || []) as any[]).filter((x:any)=>!this.quickItemGenerated(x));
    const selectedKeys = new Set((qb.selectedItemKeys || []).map((x:any)=>String(x)));
    const selectedItems = items.filter((x:any)=>selectedKeys.has(this.quickItemKey(x)));
    if (!selectedItems.length) return { ok:false, error:'Select at least one pending item.' };
    const missing:string[] = [];
    for (const item of selectedItems) {
      const specimens = this.quickBarcodeItemSpecimens(item);
      const resolved = this.quickResolvedItemSpecimen(item);
      if (specimens.length > 1 && !resolved) missing.push(`${this.quickBarcodeItemParentName(item)} / ${item?.test_name || 'Selected test'}`);
    }
    if (missing.length) return { ok:false, error:'Select specimen for:\n' + missing.map(x=>`  - ${x}`).join('\n') };
    return { ok:true };
  }
  private quickSelectionContextForState(qb:any): any {
    const items = ((qb.state?.flat_items || qb.state?.items || []) as any[]).filter((x:any)=>!this.quickItemGenerated(x));
    const selectedKeys = new Set((qb.selectedItemKeys || []).map((x:any)=>String(x)));
    const selectedItems = items.filter((x:any)=>selectedKeys.has(this.quickItemKey(x)));
    if (!selectedItems.length) return { ok:false, error:'Select at least one pending item.' };
    const itemSpecimens:any[] = [];
    const itemCollectionEvents:any[] = [];
    for (const item of selectedItems) {
      const specimens = this.quickBarcodeItemSpecimens(item);
      const resolved = this.quickResolvedItemSpecimen(item);
      if (specimens.length > 1 && !resolved) return { ok:false, error:`${item?.test_name || 'Selected test'} has multiple specimens. Select exactly one specimen for this item.` };
      const finalSpecimen = resolved || specimens[0] || item;
      const itemKey = this.quickItemKey(item);
      itemSpecimens.push({ item_key:itemKey, specimen_key:this.quickSpecimenKey(finalSpecimen), specimen_type_id:+finalSpecimen?.id || +finalSpecimen?.specimen_type_id || +item?.specimen_type_id || 0, specimen_name:String(finalSpecimen?.name || finalSpecimen?.specimen_name || item?.specimen_name || 'Specimen') });
      const ev: any = qb.itemCollectionEvents?.[itemKey] || {};
      itemCollectionEvents.push({ item_key:itemKey, collection_date:String(ev.collection_date || qb.collectionDate || '').trim(), collection_time:String(ev.collection_time || qb.collectionTime || '').trim() });
    }
    const configuredItems = selectedItems
      .map((item:any)=>({ item, key:this.quickConfiguredCollectionKey(item), label:this.quickConfiguredCollectionLabel(item) }))
      .filter((x:any)=>!!x.key);
    const collectionKeys = Array.from(new Set(configuredItems.map((x:any)=>x.key)));
    if (collectionKeys.length > 1) {
      return { ok:false, error:this.quickPrettyCollectionConflictMessage(configuredItems) };
    }
    return { ok:true, specimenKey:'', collectionKey:String(collectionKeys[0] || ''), collection:null, itemSpecimens, itemCollectionEvents };
  }
  private quickBuildCollectionEventItemsForState(qb:any): any[] {
    if (!qb || qb.mode !== 'GENERATE') return [];
    const items = ((qb.state?.flat_items || qb.state?.items || []) as any[]).filter((x:any)=>!this.quickItemGenerated(x));
    const selectedKeys = new Set((qb.selectedItemKeys || []).map((x:any)=>String(x)));
    const events = qb.itemCollectionEvents || {};
    return items
      .filter((item:any)=>selectedKeys.has(this.quickItemKey(item)))
      .map((item:any)=>{
        const key = this.quickItemKey(item);
        const sp = this.quickResolvedItemSpecimen(item) || this.quickBarcodeItemSpecimens(item)[0] || item;
        const override = events[key] || {};
        const collectionDate = String(override.collection_date || qb.collectionDate || '').trim();
        const collectionTime = String(override.collection_time || qb.collectionTime || '').trim();
        return {
          item,
          item_key:key,
          test_name:item?.test_name || 'Selected test',
          group_name:this.quickBarcodeItemParentName(item),
          specimen_name:String(sp?.name || sp?.specimen_name || item?.specimen_name || 'Specimen'),
          collection_type:String(item?.collection_type || item?.sample_type || qb.collectionType || 'Random'),
          collect_timing:String(item?.collect_timing || 'NOW'),
          collection_date:collectionDate,
          collection_time:collectionTime
        };
      });
  }
  trackQuickBarcodeEventItem(_i:number, ev:any) { return ev?.item_key || _i; }
  private quickSetItemCollectionEvent(item:any, patch:any) {
    const qb = this.state();
    if (!qb) return;
    const key = this.quickItemKey(item);
    if (!key) return;
    qb.itemCollectionEvents = { ...(qb.itemCollectionEvents || {}) };
    const current = qb.itemCollectionEvents[key] || { collection_date: qb.collectionDate || '', collection_time: qb.collectionTime || '' };
    qb.itemCollectionEvents[key] = { ...current, ...patch };
    qb.error = '';
    this.state.set(this.recomputeQuickBarcodeState(qb));
  }
  onQuickBarcodeItemCollectionDateChange(item:any, value:string) { this.quickSetItemCollectionEvent(item, { collection_date:String(value || '').trim() }); }
  onQuickBarcodeItemCollectionTimeChange(item:any, value:string) { this.quickSetItemCollectionEvent(item, { collection_time:String(value || '').trim() }); }
  onQuickBarcodeDefaultDateTimeChange() {
    const qb = this.state();
    if (!qb) return;
    qb.error = '';
    this.state.set(this.recomputeQuickBarcodeState(qb));
  }

  quickBarcodeSelectOnlyGroup(group:any) {
    const qb = this.state();
    if (!qb || !group) return;
    qb.selectedItemKeys = (group.items || []).filter((x:any)=>!this.quickItemGenerated(x)).map((x:any)=>this.quickItemKey(x)).filter(Boolean);
    qb.error = '';
    this.state.set(this.recomputeQuickBarcodeState(qb));
  }
  selectedQuickBarcodeSpecimen(): any {
    const qb = this.state();
    if (!qb) return null;
    return (qb.state?.specimens || []).find((x:any)=>x.key === qb.selectedSpecimenKey) || null;
  }
  quickCollectionTests(c:any): string { return (c?.items || []).map((x:any)=>x.test_name).filter(Boolean).slice(0,4).join(', ') + ((c?.items || []).length > 4 ? '…' : ''); }
  quickFlatItems(): any[] { const qb = this.state(); return qb?.state?.flat_items || qb?.state?.items || []; }
  quickBarcodeItemParentName(item:any): string {
    const sourceName = String(item?.source_profile_name || '').trim();
    if (sourceName) return sourceName;
    const profileName = String(item?.profile_name || item?.master_name || item?.group_name || item?.panel_name || item?.package_name || '').trim();
    if (profileName) return profileName;
    return 'Individual tests';
  }
  private quickBarcodeItemGroupKey(item:any): string {
    const sourceId = item?.source_profile_id || item?.profile_id || item?.master_id || item?.group_id || item?.panel_id || item?.package_id || '';
    const sourceName = this.quickBarcodeItemParentName(item);
    if (sourceId) return `P|${String(sourceId)}`;
    return `I|${sourceName.toUpperCase()}`;
  }
  quickBarcodeItemGroups(): any[] {
    const map = new Map<string, any>();
    for (const item of this.quickFlatItems()) {
      const key = this.quickBarcodeItemGroupKey(item);
      if (!map.has(key)) map.set(key, { key, name:this.quickBarcodeItemParentName(item), items:[] });
      map.get(key).items.push(item);
    }
    return Array.from(map.values());
  }
  private quickBarcodeGroupPendingItems(group:any): any[] { return (group?.items || []).filter((x:any)=>!this.quickItemGenerated(x)); }
  quickBarcodeGroupPendingCount(group:any): number { return this.quickBarcodeGroupPendingItems(group).length; }
  quickBarcodeGroupGeneratedCount(group:any): number { return (group?.items || []).filter((x:any)=>this.quickItemGenerated(x)).length; }
  quickBarcodeGroupSelectedCount(group:any): number { return this.quickBarcodeGroupPendingItems(group).filter((x:any)=>this.quickItemSelected(x)).length; }
  quickBarcodeGroupAllSelected(group:any): boolean { const pending = this.quickBarcodeGroupPendingItems(group); return !!pending.length && pending.every((x:any)=>this.quickItemSelected(x)); }
  quickBarcodeGroupSomeSelected(group:any): boolean { const n = this.quickBarcodeGroupSelectedCount(group); const t = this.quickBarcodeGroupPendingCount(group); return n > 0 && n < t; }
  quickBarcodeGroupAnySelected(group:any): boolean { return this.quickBarcodeGroupSelectedCount(group) > 0 || this.quickBarcodeGroupGeneratedCount(group) > 0; }
  toggleQuickBarcodeGroup(group:any, checked:boolean) {
    const qb = this.state();
    if (!qb) return;
    const set = new Set(qb.selectedItemKeys || []);
    for (const item of this.quickBarcodeGroupPendingItems(group)) {
      const key = this.quickItemKey(item);
      if (!key) continue;
      checked ? set.add(key) : set.delete(key);
    }
    qb.selectedItemKeys = Array.from(set);
    qb.error = '';
    this.state.set(this.recomputeQuickBarcodeState(qb));
  }
  quickBarcodeGroupSpecimenSummary(group:any): string {
    const names = Array.from(new Set((group?.items || []).map((item:any)=>{
      const sp = this.quickResolvedItemSpecimen(item) || this.quickBarcodeItemSpecimens(item)[0];
      return String(sp?.name || sp?.specimen_name || item?.specimen_name || '').trim();
    }).filter(Boolean)));
    if (!names.length) return '-';
    if (names.length === 1) return String(names[0]);
    return `${names.length} specimens`;
  }
  quickBarcodeGroupCollectionSummary(group:any): string {
    const labels = Array.from(new Set((group?.items || []).map((item:any)=>`${item?.collection_type || 'Random'} · ${item?.collect_timing || 'NOW'}`)));
    if (!labels.length) return '-';
    if (labels.length === 1) return String(labels[0]);
    return `${labels.length} collection types`;
  }
  quickBarcodeGroupDateSummary(group:any): string {
    const labels = Array.from(new Set((group?.items || []).map((item:any)=>this.quickBarcodeItemDateTime(item)).filter((x:string)=>x && x !== '-')));
    if (!labels.length) return '-';
    if (labels.length === 1) return String(labels[0]);
    return `${labels.length} timings`;
  }
  quickBarcodeGroupBlocked(group:any): boolean { return this.quickBarcodeGroupPendingItems(group).some((item:any)=>this.quickBarcodeItemBlocked(item)); }
  quickBarcodeGroupStatus(group:any): string {
    if (this.quickBarcodeGroupBlocked(group)) return 'Select specimen';
    const pending = this.quickBarcodeGroupPendingCount(group);
    const selected = this.quickBarcodeGroupSelectedCount(group);
    const generated = this.quickBarcodeGroupGeneratedCount(group);
    if (!pending && generated) return 'Generated';
    return `${selected}/${pending} selected`;
  }
  quickItemKey(item:any): string { return String(item?.item_key || item?.id || item?.test_id || ''); }
  quickSpecimenKey(s:any): string { const rawKey = String(s?.key || '').trim(); if (rawKey) return rawKey; const id = +s?.id || +s?.specimen_type_id || 0; return id ? `ID:${id}` : `NAME:${String(s?.name || s?.specimen_name || 'Specimen').trim().toUpperCase()}`; }
  quickSpecimenOptionValue(s:any): any { const id = +s?.id || +s?.specimen_type_id || 0; return id || this.quickSpecimenKey(s); }
  quickItemGenerated(item:any): boolean { return !!String(item?.sample_id || item?.barcode || '').trim(); }
  quickPendingItems(): any[] { return this.quickFlatItems().filter(x => !this.quickItemGenerated(x)); }
  quickPendingItemCount(): number { return this.quickPendingItems().length; }
  quickItemSelected(item:any): boolean { const qb = this.state(); return !!qb && (qb.selectedItemKeys || []).includes(this.quickItemKey(item)); }
  quickSelectedItemCount(): number { const qb = this.state(); if (!qb) return 0; const pending = new Set(this.quickPendingItems().map(x => this.quickItemKey(x))); return (qb.selectedItemKeys || []).filter((k:string)=>pending.has(k)).length; }
  quickAllItemsSelected(): boolean { const items = this.quickPendingItems(); return !!items.length && this.quickSelectedItemCount() === items.length; }
  quickSomeItemsSelected(): boolean { const n = this.quickSelectedItemCount(); const total = this.quickPendingItems().length; return n > 0 && n < total; }
  toggleQuickBarcodeAllItems(checked:boolean) { const qb = this.state(); if (!qb) return; qb.selectedItemKeys = checked ? this.quickPendingItems().map((x:any)=>this.quickItemKey(x)).filter(Boolean) : []; qb.error = ''; this.state.set(this.recomputeQuickBarcodeState(qb)); }
  toggleQuickBarcodeItem(item:any, checked:boolean) { const qb = this.state(); if (!qb || this.quickItemGenerated(item)) return; const key = this.quickItemKey(item); const set = new Set(qb.selectedItemKeys || []); checked ? set.add(key) : set.delete(key); qb.selectedItemKeys = Array.from(set); qb.error = ''; this.state.set(this.recomputeQuickBarcodeState(qb)); }
  quickBarcodeItemSpecimens(item:any): any[] {
    const opts = Array.isArray(item?.specimen_options) ? item.specimen_options : [];
    const list = opts.length ? opts : [{ id:+item?.specimen_type_id || 0, name:item?.specimen_name || 'Specimen' }];
    const seen = new Set<string>();
    return list.map((s:any)=>({ key:String(s?.key || '').trim(), id:+s?.id || +s?.specimen_type_id || 0, name:String(s?.name || s?.specimen_name || item?.specimen_name || 'Specimen').trim() || 'Specimen' }))
      .filter((s:any)=>{ const key = this.quickSpecimenKey(s); if (seen.has(key)) return false; seen.add(key); return true; });
  }
  quickSelectedSpecimenKeyForItem(item:any): string {
    const qb = this.state();
    const key = this.quickItemKey(item);
    const specimens = this.quickBarcodeItemSpecimens(item);
    if (!qb || !key) return specimens.length === 1 ? this.quickSpecimenKey(specimens[0]) : '';
    const selected = qb.selectedItemSpecimenKeys?.[key] || '';
    if (selected) return selected;
    return specimens.length === 1 ? this.quickSpecimenKey(specimens[0]) : '';
  }
  quickSpecimenModelValue(item:any): any {
    const specimens = this.quickBarcodeItemSpecimens(item);
    if (specimens.length <= 1) return specimens[0] ? this.quickSpecimenOptionValue(specimens[0]) : 0;
    const selectedKey = this.quickSelectedSpecimenKeyForItem(item);
    if (!selectedKey) return 0;
    const selected = specimens.find((s:any)=>this.quickSpecimenKey(s) === selectedKey);
    return selected ? this.quickSpecimenOptionValue(selected) : 0;
  }
  onQuickBarcodeItemSpecimenChange(item:any, specimenValue:any) {
    const qb = this.state();
    if (!qb || this.quickItemGenerated(item)) return;
    const itemKey = this.quickItemKey(item);
    const specimens = this.quickBarcodeItemSpecimens(item);
    const found = specimens.find((s:any)=>String(this.quickSpecimenOptionValue(s)) === String(specimenValue));
    qb.selectedItemSpecimenKeys = { ...(qb.selectedItemSpecimenKeys || {}) };
    if (found) {
      item.specimen_type_id = this.quickSpecimenOptionValue(found);
      item.specimen_name = found.name;
      qb.selectedItemSpecimenKeys[itemKey] = this.quickSpecimenKey(found);
    } else {
      item.specimen_type_id = 0;
      item.specimen_name = '';
      delete qb.selectedItemSpecimenKeys[itemKey];
    }
    qb.error = '';
    this.state.set(this.recomputeQuickBarcodeState(qb));
  }
  private quickResolvedItemSpecimen(item:any): any {
    const specimens = this.quickBarcodeItemSpecimens(item);
    if (specimens.length === 1) return specimens[0];
    const selectedKey = this.quickSelectedSpecimenKeyForItem(item);
    return specimens.find((s:any)=>this.quickSpecimenKey(s) === selectedKey) || null;
  }
  quickBarcodeItemBlocked(item:any): boolean { return !this.quickItemGenerated(item) && this.quickItemSelected(item) && this.quickBarcodeItemSpecimens(item).length > 1 && !this.quickSelectedSpecimenKeyForItem(item); }
  quickBarcodeItemStatus(item:any): string { if (this.quickItemGenerated(item)) return 'Generated'; if (this.quickBarcodeItemBlocked(item)) return 'Select specimen'; return 'Pending'; }
  quickBarcodeItemDateTime(item:any): string { return String(item?.collection_datetime || [item?.collection_date, item?.collection_time].filter(Boolean).join(' ') || item?.expected_collect_at || '-'); }
  private quickSelectedPendingItems(): any[] { const qb = this.state(); if (!qb) return []; const keys = new Set(qb.selectedItemKeys || []); return this.quickPendingItems().filter(x => keys.has(this.quickItemKey(x))); }
  private quickCollectionForItem(item:any, specimenKey:string): any {
    const qb = this.state();
    const sp = (qb?.state?.specimens || []).find((x:any)=>x.key === specimenKey);
    const key = this.quickItemKey(item);
    return (sp?.collections || []).find((c:any)=>(c.items || []).some((it:any)=>this.quickItemKey(it) === key)) || null;
  }

  private quickConfiguredCollectionKey(item:any): string {
    if (!this.quickHasConfiguredCollectionType(item)) return '';
    return [String(item?.collection_type || item?.sample_type || 'Random').trim().toUpperCase(), String(item?.collect_timing || 'NOW').trim().toUpperCase(), String(item?.expected_collect_at || '').trim(), String(item?.collection_datetime || '').trim()].join('|');
  }
  private quickConfiguredCollectionLabel(item:any): string {
    const type = String(item?.collection_type || item?.sample_type || 'Random').trim() || 'Random';
    const timing = String(item?.collect_timing || 'NOW').trim() || 'NOW';
    const expected = String(item?.expected_collect_at || item?.collection_datetime || '').trim();
    return [type, timing, expected].filter(Boolean).join(' · ');
  }
  private quickHasConfiguredCollectionType(item:any): boolean {
    if (item?.collection_type_preconfigured === true || item?.collection_type_preconfigured === 1) return true;
    const rule = String(item?.collection_rule || '').trim().toUpperCase();
    if (rule && rule !== 'NORMAL' && rule !== 'RANDOM' && rule !== 'NONE') return true;
    const timing = String(item?.collect_timing || '').trim().toUpperCase();
    if (timing && timing !== 'NOW') return true;
    if (String(item?.expected_collect_at || '').trim()) return true;
    return false;
  }
  private quickSelectionContext(): any {
    const qb = this.state();
    const items = this.quickSelectedPendingItems();
    if (!items.length) return { ok:false, error:'Select at least one pending item.' };
    const itemSpecimens:any[] = [];
    const itemCollectionEvents:any[] = [];
    for (const item of items) {
      const specimens = this.quickBarcodeItemSpecimens(item);
      const resolved = this.quickResolvedItemSpecimen(item);
      if (specimens.length > 1 && !resolved) return { ok:false, error:`${item?.test_name || 'Selected test'} has multiple specimens. Select exactly one specimen for this item.` };
      const finalSpecimen = resolved || specimens[0] || item;
      const itemKey = this.quickItemKey(item);
      itemSpecimens.push({ item_key:itemKey, specimen_key:this.quickSpecimenKey(finalSpecimen), specimen_type_id:+finalSpecimen?.id || +finalSpecimen?.specimen_type_id || +item?.specimen_type_id || 0, specimen_name:String(finalSpecimen?.name || finalSpecimen?.specimen_name || item?.specimen_name || 'Specimen') });
      const ev: any = qb?.itemCollectionEvents?.[itemKey] || {};
      itemCollectionEvents.push({ item_key:itemKey, collection_date:String(ev.collection_date || qb?.collectionDate || '').trim(), collection_time:String(ev.collection_time || qb?.collectionTime || '').trim() });
    }
    const configuredItems = items
      .map((item:any)=>({ item, key:this.quickConfiguredCollectionKey(item), label:this.quickConfiguredCollectionLabel(item) }))
      .filter((x:any)=>!!x.key);
    const collectionKeys = Array.from(new Set(configuredItems.map((x:any)=>x.key)));
    if (collectionKeys.length > 1) {
      return { ok:false, error:this.quickPrettyCollectionConflictMessage(configuredItems) };
    }
    return { ok:true, specimenKey:'', collectionKey:String(collectionKeys[0] || ''), collection:null, itemSpecimens, itemCollectionEvents };
  }
  quickBarcodeValidationMessage(): string { const qb = this.state(); return qb?.validationMessage || ''; }
  quickSelectedCollectionLabel(): string { const qb = this.state(); const sp = this.selectedQuickBarcodeSpecimen(); const col = (sp?.collections || []).find((c:any)=>c.key === qb?.selectedCollectionKey); return col ? `${col.collection_type || 'Random'} · ${col.collect_timing || 'NOW'}` : 'Select one'; }
  selectQuickBarcodeSpecimen(key:string) {
    const qb = this.state(); if (!qb) return;
    qb.selectedSpecimenKey = key;
    const sp = (qb.state?.specimens || []).find((x:any)=>x.key === key);
    const first = (sp?.collections || [])[0];
    qb.selectedCollectionKey = first?.key || '';
    if (first?.collection_type) qb.collectionType = ['Random','Fasting','Post-prandial','Timed'].includes(first.collection_type) ? first.collection_type : 'Other';
    qb.manualCollectionType = qb.collectionType === 'Other' ? (first?.collection_type || '') : '';
    this.state.set({...qb});
  }
  selectQuickBarcodeCollection(c:any) {
    const qb = this.state(); if (!qb) return;
    qb.selectedCollectionKey = c?.key || '';
    const ct = String(c?.collection_type || 'Random');
    qb.collectionType = ['Random','Fasting','Post-prandial','Timed'].includes(ct) ? ct : 'Other';
    qb.manualCollectionType = qb.collectionType === 'Other' ? ct : '';
    this.state.set({...qb});
  }
  async openQuickBarcode(row:any, mode:'GENERATE'|'RESET') {
    const api:any = window.limsApi as any;
    if (!api.quickBarcodeState) { this.host?.showError('Quick Reporting barcode service is not available in this build.'); return; }
    const parts = this.quickNowParts();
    const emptyState = { total:0, generated_count:0, pending_count:0, specimens:[], flat_items:[], items:[], generated_collections:[] };
    this.state.set(this.recomputeQuickBarcodeState({ mode, row, state:emptyState, selectedSpecimenKey:'', selectedCollectionKey:'', collectionDate:parts.date, collectionTime:parts.time, collectionType:'Random', manualCollectionType:'', selectedItemKeys:[], selectedItemSpecimenKeys:{}, itemCollectionEvents:{}, error:'', loading:true, step:1 } as any));
    let state:any = null;
    try {
      state = await Promise.race([
        api.quickBarcodeState(row.id),
        new Promise((_, reject)=>setTimeout(()=>reject(new Error('Barcode details did not load. Backend did not respond within 8 seconds.')), 8000))
      ]);
    } catch (err:any) {
      const current = this.state();
      if (current) this.state.set({...current, loading:false, error:err?.message || String(err || 'Unable to load barcode details.')});
      return;
    }
    if (!state) {
      const current = this.state();
      if (current) this.state.set({...current, loading:false, error:'Unable to load barcode details. Empty response from backend.'});
      return;
    }
    const specimens = state.specimens || [];
    const generated = state.generated_collections || [];
    if (mode === 'GENERATE' && state.total > 0 && state.generated_count >= state.total) {
      const current = this.state();
      if (current) this.state.set({...current, state, loading:false, error:'Barcode already generated for all samples in this bill. Please use Reset Barcode if you want to regenerate.'});
      return;
    }
    if (mode === 'RESET' && !generated.length) {
      const current = this.state();
      if (current) this.state.set({...current, state, loading:false, error:'No barcode generated to reset.'});
      return;
    }
    const sp = specimens[0] || null;
    const firstPending = ((state.flat_items || state.items || []) as any[]).find((x:any)=>!(x.sample_id || x.barcode)) || null;
    const col = mode === 'RESET' ? (generated[0] || null) : null;
    const defaultCollectionType = mode === 'RESET' ? (col?.collection_type || 'Random') : (firstPending?.collection_type || firstPending?.sample_type || 'Random');
    this.state.set(this.recomputeQuickBarcodeState({ mode, row, state, selectedSpecimenKey: mode === 'RESET' ? (sp?.key || '') : '', selectedCollectionKey: mode === 'RESET' ? (col?.key || '') : '', collectionDate: parts.date, collectionTime: parts.time, collectionType: defaultCollectionType && ['Random','Fasting','Post-prandial','Timed'].includes(defaultCollectionType) ? defaultCollectionType : (defaultCollectionType ? 'Other' : 'Random'), manualCollectionType: defaultCollectionType && !['Random','Fasting','Post-prandial','Timed'].includes(defaultCollectionType) ? defaultCollectionType : '', selectedItemKeys:(state.flat_items || state.items || []).filter((x:any)=>!(x.sample_id || x.barcode)).map((x:any)=>String(x.item_key || x.id || x.test_id || '')).filter(Boolean), selectedItemSpecimenKeys:{}, itemCollectionEvents:{}, error:'', loading:false, step:1 } as any));
  }
  async confirmQuickBarcodeGenerate() {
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
  }
  async confirmQuickBarcodeReset(all: boolean) {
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
  }


  quickSpecimenControl(item:any): FormControl<any> {
    return this.reactiveControl(item,'_quickSpecimenModel',value=>this.onQuickBarcodeItemSpecimenChange(item,value));
  }
  quickFieldControl(qb:any,key:string,behavior=''): FormControl<any> {
    return this.reactiveControl(qb,key,value=>{
      if (behavior==='dateTime') this.onQuickBarcodeDefaultDateTimeChange();
      if (behavior==='collectionType') {
        qb.manualCollectionType=value==='Other' ? qb.manualCollectionType : '';
        const manual=this.reactiveGroups.get(qb)?.get('manualCollectionType');
        if (manual && value!=='Other') manual.setValue('',{emitEvent:false});
      }
    });
  }
  quickEventControl(event:any,key:'collection_date'|'collection_time'): FormControl<any> {
    return this.reactiveControl(event,key,value=>key==='collection_date'
      ? this.onQuickBarcodeItemCollectionDateChange(event.item,value)
      : this.onQuickBarcodeItemCollectionTimeChange(event.item,value));
  }
}
