import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, EventEmitter, HostListener, OnInit, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { debounceTime, merge } from 'rxjs';
import { DATE_RANGE_FILTER_STYLES, dateRangeFilterError, dateRangePresets, matchesDateRange, openNativeDatePicker } from '../../shared/date-range-filters';
import { DateTimeSettingsService } from '../../shared/date-time-settings.service';
import { IconComponent } from '../../shared/icon.component';
import { LoginService, NeedDirective, plainError } from '../../shared/login.service';
import { loadPageListState, savePageListState } from '../../shared/page-list-memory';
import { RecordStampComponent } from '../../shared/record-stamp.component';
import { UiDialogService } from '../../shared/ui-dialog.service';
import { WhatsAppContactPromptComponent } from '../../shared/whatsapp-contact-prompt.component';

type Receipt = { id: number; receipt_no: string; amount: number; payment_mode: string; received_at: string };
export interface BillRow {
  id: number; bill_no: string; bill_date: string; patient: string; patient_no: string; mobile: string; age_sex: string;
  referrer: string; tests: string[]; subtotal: number; discount: number; round_off: number; total: number; paid: number; due: number; excess: number;
  refund: number; refund_mode: string; cash_received: number; cash_return: number; modes: string[]; receipts: Receipt[];
  cancelled: boolean; cancel_reason: string; state: 'paid' | 'part' | 'none' | 'over' | 'cancelled';
}
type RangeId = keyof ReturnType<typeof dateRangePresets>;
type FilterKey = 'referrer' | 'pay' | 'mode' | 'status' | 'test';
/** Several choices per filter; a bill matches when it has any of them. */
type Filters = Record<FilterKey, string[]>;
const NO_FILTERS: Filters = { referrer: [], pay: [], mode: [], status: [], test: [] };
const FILTER_KEYS = Object.keys(NO_FILTERS) as FilterKey[];
const STATE_KEY = 'bills-list';
const MAX_TICKS = 100;

/** Bills page (same as LIMS Web 2.0): bills of a date range with totals, filters, exports and what can be done with each bill. */
@Component({
  selector: 'app-bills-list',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, MatMenuModule, IconComponent, NeedDirective, RecordStampComponent, WhatsAppContactPromptComponent],
  templateUrl: './bills-list.component.html',
  styleUrls: ['./bills-list.component.scss'],
  styles: [DATE_RANGE_FILTER_STYLES]
})
export class BillsListComponent implements OnInit {
  @Output() editBill = new EventEmitter<number>();
  @Output() newBill = new EventEmitter<void>();
  /** A bill was cancelled or deleted here. */
  @Output() changed = new EventEmitter<void>();
  @ViewChild('searchBox') searchBox?: ElementRef<HTMLInputElement>;
  @ViewChild(WhatsAppContactPromptComponent) whatsAppPrompt?: WhatsAppContactPromptComponent;
  private readonly login = inject(LoginService);
  private readonly ui = inject(UiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  readonly ranges: Array<{ id: RangeId; label: string }> = [
    { id: 'today', label: 'Today' }, { id: 'previousDay', label: 'Yesterday' }, { id: 'currentMonth', label: 'This month' }, { id: 'lastMonth', label: 'Last month' },
    { id: 'thirtyDays', label: '30 days' }, { id: 'currentYear', label: 'This year' }, { id: 'lastYear', label: 'Last year' }
  ];
  readonly searchFields = [{ value: 'ALL', label: 'All' }, { value: 'NAME', label: 'Name' }, { value: 'MOBILE', label: 'Mobile' }, { value: 'PATIENT_ID', label: 'Patient ID' }, { value: 'BILL_NO', label: 'Bill no' }];
  readonly payStates = [{ value: 'paid', label: 'Fully paid' }, { value: 'part', label: 'Part paid' }, { value: 'none', label: 'Not paid' }, { value: 'over', label: 'Over-collected' }];
  readonly refundModes = ['Cash', 'UPI', 'Card', 'Bank Transfer'];
  readonly columns = [
    { id: 'bill', label: 'Bill' }, { id: 'date', label: 'Date' }, { id: 'patient', label: 'Patient' }, { id: 'ref', label: 'Referred by' }, { id: 'tests', label: 'Tests', number: true },
    { id: 'total', label: 'Total', number: true }, { id: 'paid', label: 'Collected', number: true }, { id: 'due', label: 'Due', number: true }, { id: 'status', label: 'Status' }
  ] as Array<{ id: string; label: string; number?: boolean }>;

  readonly form = new FormGroup({
    from: new FormControl(dateRangePresets().today.from, { nonNullable: true }), to: new FormControl(dateRangePresets().today.to, { nonNullable: true }),
    field: new FormControl('ALL', { nonNullable: true }), q: new FormControl('', { nonNullable: true }), size: new FormControl(25, { nonNullable: true })
  });
  readonly cancelForm = new FormGroup({
    reason: new FormControl('', { nonNullable: true }), refund_amount: new FormControl(0, { nonNullable: true }), refund_mode: new FormControl('', { nonNullable: true })
  });

  rows = signal<BillRow[]>([]);
  count = signal(0);
  page = signal(0);
  pages = signal(1);
  kpis = signal<Record<string, number>>({});
  totals = signal({ total: 0, paid: 0, due: 0 });
  options = signal<{ referrers: Array<{ id: number; name: string }>; modes: string[]; tests: string[] }>({ referrers: [], modes: [], tests: [] });
  busy = signal(false);
  error = signal('');
  /** What is being made (PDF, Excel…), shown while it runs. */
  working = signal('');
  filters = signal<Filters>({ ...NO_FILTERS });
  card = signal('');
  sort = signal<{ key: string; dir: 1 | -1 }>({ key: 'date', dir: -1 });
  selectedId = signal(0);
  openId = signal(0);
  ticked = signal<Set<number>>(new Set());
  filtersOpen = signal(false);
  /** Choices in the open filter window, used only after Apply. */
  draft = signal<Filters>({ ...NO_FILTERS });
  filterText = signal<Partial<Record<FilterKey, string>>>({});
  draftCount = computed(() => FILTER_KEYS.reduce((n, k) => n + this.draft()[k].length, 0));
  filterGroups = computed(() => {
    const o = this.options(), draft = this.draft(), text = this.filterText();
    const group = (key: FilterKey, label: string, values: string[], search = '') => {
      const all = [...draft[key].filter(v => !values.includes(v)), ...values].map(value => ({ value, label: this.choiceLabel(key, value) }));
      const q = (text[key] || '').trim().toLowerCase();
      const items = q ? all.filter(x => x.label.toLowerCase().includes(q)) : all;
      if (key === 'test' && q && !values.some(v => v.toLowerCase() === q) && !items.some(x => x.value === `has:${q}`)) items.unshift({ value: `has:${q}`, label: this.choiceLabel(key, `has:${q}`) });
      return { key, label, search, items, picked: draft[key].length };
    };
    return [
      group('pay', 'Payment', this.payStates.map(p => p.value)),
      group('mode', 'Paid by', o.modes),
      group('status', 'Bill status', ['ACTIVE', 'CANCELLED']),
      group('referrer', 'Referred by', ['NONE', ...o.referrers.map(r => String(r.id))], 'Find a referrer'),
      group('test', 'Has a test or profile', o.tests || [], 'Find a test, or type part of a name')
    ];
  });
  printRow = signal<BillRow | null>(null);
  cancelRow = signal<BillRow | null>(null);
  cancelling = signal(false);
  cancelError = signal('');
  private loadSeq = 0;

  cards = computed(() => {
    const k = this.kpis(), n = (key: string) => k[key] || 0, rupees = (key: string) => `₹${this.money(n(key))}`;
    const bills = (key: string) => `${n(key)} bill${n(key) === 1 ? '' : 's'}`;
    return [
      { id: 'active', tone: '', label: 'Bills', value: String(n('bills')), note: `${n('tests')} test${n('tests') === 1 ? '' : 's'}` },
      { id: 'active', tone: 'sales', label: 'Total sales', value: rupees('sales'), note: 'Not cancelled' },
      { id: 'paid', tone: 'paid', label: 'Collected', value: rupees('collected'), note: `${n('paidBills')} fully paid` },
      { id: 'due', tone: 'due', label: 'Due', value: rupees('due'), note: bills('dueBills') },
      { id: 'discount', tone: 'disc', label: 'Discounts', value: rupees('discount'), note: bills('discountBills') },
      { id: 'cancelled', tone: 'cancel', label: 'Cancelled', value: String(n('cancelled')), note: rupees('cancelledValue') },
      { id: 'refunded', tone: 'refund', label: 'Refunded', value: rupees('refunded'), note: bills('refundBills') }
    ];
  });
  chips = computed(() => {
    const f = this.filters(), out: Array<{ key: 'card' | FilterKey; value: string; label: string }> = [];
    const card = ({ active: 'Not cancelled', paid: 'Fully paid', due: 'With due', discount: 'With discount', cancelled: 'Cancelled', refunded: 'Refunded' } as Record<string, string>)[this.card()];
    if (card) out.push({ key: 'card', value: '', label: card });
    const before: Partial<Record<FilterKey, string>> = { referrer: 'By: ', mode: 'Paid by ', test: 'Has: ' };
    for (const key of ['referrer', 'pay', 'mode', 'status', 'test'] as FilterKey[]) for (const value of f[key])
      out.push({ key, value, label: value === 'NONE' ? 'Walk-in' : `${before[key] || ''}${this.choiceLabel(key, value)}` });
    return out;
  });
  filterCount = computed(() => FILTER_KEYS.reduce((n, k) => n + this.filters()[k].length, 0));
  pageTicked = computed(() => this.rows().length > 0 && this.rows().every(r => this.ticked().has(r.id)));

  ngOnInit() {
    const saved = loadPageListState<any>(STATE_KEY);
    if (saved) {
      this.form.patchValue(saved['form'] || {}, { emitEvent: false });
      const was = saved['filters'] || {};
      this.filters.set(Object.fromEntries(FILTER_KEYS.map(k => [k, Array.isArray(was[k]) ? was[k].map(String) : []])) as Filters);
      this.card.set(saved['card'] || '');
      if (saved['sort']) this.sort.set(saved['sort']);
      this.page.set(saved.page || 0);
    }
    const c = this.form.controls;
    merge(c.from.valueChanges, c.to.valueChanges, c.field.valueChanges, c.q.valueChanges, c.size.valueChanges)
      .pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reload());
    void this.load();
  }

  private query() {
    const v = this.form.getRawValue();
    return { ...v, ...this.filters(), card: this.card(), sort: this.sort().key, dir: this.sort().dir, page: this.page() };
  }
  /** Something that changes which bills are listed: back to the first page. */
  private reload() { this.page.set(0); void this.load(); }

  async load() {
    const v = this.form.getRawValue();
    const seq = ++this.loadSeq;
    const problem = dateRangeFilterError(v.from, v.to);
    this.error.set(problem);
    if (problem) { this.busy.set(false); return; }
    this.busy.set(true);
    try {
      const res = await window.limsApi.billsRegister(this.query());
      if (seq !== this.loadSeq) return;
      this.rows.set(res?.rows || []);
      this.count.set(res?.count || 0);
      this.page.set(res?.page || 0);
      this.pages.set(res?.pages || 1);
      this.kpis.set(res?.kpis || {});
      this.totals.set(res?.shownTotals || { total: 0, paid: 0, due: 0 });
      this.options.set(res?.options || { referrers: [], modes: [], tests: [] });
      if (!this.rows().some(r => r.id === this.selectedId())) { this.selectedId.set(0); this.openId.set(0); }
      savePageListState(STATE_KEY, { form: v, filters: this.filters(), card: this.card(), sort: this.sort(), page: this.page() });
    } catch (e) {
      if (seq === this.loadSeq) this.error.set(plainError(e, 'Could not load the bills.'));
    } finally {
      if (seq === this.loadSeq) this.busy.set(false);
    }
  }

  // Dates, cards, filters, sort, pages
  openPicker(event: Event) { openNativeDatePicker(event); }
  setRange(id: RangeId) { this.form.patchValue(dateRangePresets()[id], { emitEvent: false }); this.reload(); }
  rangeOn(id: RangeId) { return matchesDateRange(this.form.controls.from.value, this.form.controls.to.value, dateRangePresets()[id]); }
  rangeLabel() { const from = this.dateOf(this.form.controls.from.value), to = this.dateOf(this.form.controls.to.value); return from === to ? from : `${from} – ${to}`; }
  pickCard(id: string) { this.card.set(this.card() === id ? '' : id); this.reload(); }
  openFilters() { this.draft.set({ ...this.filters() }); this.filterText.set({}); this.filtersOpen.set(true); }
  applyFilters() { this.filters.set({ ...this.draft() }); this.filtersOpen.set(false); this.reload(); }
  clearDraft(key?: FilterKey) { this.draft.update(d => key ? { ...d, [key]: [] } : { ...NO_FILTERS }); }
  findChoice(key: FilterKey, text: string) { this.filterText.update(t => ({ ...t, [key]: text })); }
  toggleChoice(key: FilterKey, value: string) { this.draft.update(d => ({ ...d, [key]: d[key].includes(value) ? d[key].filter(v => v !== value) : [...d[key], value] })); }
  /** Enter in a find box ticks the first match; in an empty box it applies the filters. */
  pickFirst(event: Event, group: { key: FilterKey; items: Array<{ value: string }> }) {
    if (!(this.filterText()[group.key] || '').trim()) return;
    event.preventDefault();
    const first = group.items[0];
    if (first && !this.draft()[group.key].includes(first.value)) this.toggleChoice(group.key, first.value);
    this.findChoice(group.key, '');
  }
  private choiceLabel(key: FilterKey, value: string): string {
    if (key === 'referrer') return value === 'NONE' ? 'Walk-in (no referrer)' : this.options().referrers.find(c => String(c.id) === value)?.name || 'Chosen referrer';
    if (key === 'pay') return this.payStates.find(p => p.value === value)?.label || value;
    if (key === 'status') return value === 'CANCELLED' ? 'Cancelled' : 'Not cancelled';
    return value.startsWith('has:') ? `Any with “${value.slice(4)}”` : value;
  }
    dropChip(chip: { key: 'card' | FilterKey; value: string }) {
    const key = chip.key;
    if (key === 'card') this.card.set(''); else this.filters.update(f => ({ ...f, [key]: f[key].filter(v => v !== chip.value) }));
    this.reload();
  }
  narrowed() { return !!this.chips().length || !!this.form.controls.q.value.trim(); }
  clearAll() { this.filters.set({ ...NO_FILTERS }); this.card.set(''); this.form.controls.q.setValue('', { emitEvent: false }); this.reload(); }
  sortBy(key: string) {
    const now = this.sort();
    this.sort.set({ key, dir: now.key === key ? (now.dir === 1 ? -1 : 1) : key === 'patient' || key === 'ref' ? 1 : -1 });
    this.reload();
  }
  sortMark(key: string) { return this.sort().key === key ? (this.sort().dir === 1 ? '▲' : '▼') : ''; }
  goPage(page: number) { if (page < 0 || page >= this.pages()) return; this.page.set(page); void this.load(); }

  // Rows
  byId = (_: number, r: BillRow) => r.id;
  byKey = (_: number, g: { key: string }) => g.key;
  byValue = (_: number, o: { value: string }) => o.value;
  money(v: number) { return (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  dateOf(v: string) { return DateTimeSettingsService.date(v); }
  timeOf(v: string) { return DateTimeSettingsService.time(v); }
  rowMeta(r: BillRow) { return [r.patient_no, r.age_sex, r.mobile].filter(Boolean).join(' · '); }
  stateLabel(r: BillRow) { return r.cancelled ? (r.refund > 0 ? 'Cancelled · refunded' : 'Cancelled') : { paid: 'Paid', part: 'Part paid', none: 'Not paid', over: 'Over-collected', cancelled: 'Cancelled' }[r.state]; }
  clickRow(r: BillRow) { this.selectedId.set(r.id); this.openId.set(this.openId() === r.id ? 0 : r.id); }
  toggleTick(r: BillRow) { this.setTicks([r], !this.ticked().has(r.id)); }
  togglePage() { this.setTicks(this.rows(), !this.pageTicked()); }
  clearTicks() { this.ticked.set(new Set()); }
  private setTicks(rows: BillRow[], on: boolean) {
    const next = new Set(this.ticked());
    for (const r of rows) { if (on) next.add(r.id); else next.delete(r.id); }
    if (next.size > MAX_TICKS) { void this.fail('Too many bills', `Tick ${MAX_TICKS} bills or fewer at a time.`); this.ticked.set(new Set(this.ticked())); return; }
    this.ticked.set(next);
  }

  // Files
  private async make(what: string, file: () => Promise<string>) {
    if (this.working()) return;
    this.working.set(`Making ${what}…`);
    try {
      const problem: any = await window.limsApi.openPath(await file());
      if (problem) await this.fail('Could not open the file', String(problem));
    } catch (e) { await this.fail(`Could not make ${what}`, plainError(e)); }
    finally { this.working.set(''); }
  }
  private fail(title: string, message: string) { return this.ui.alert({ title, message, tone: 'danger' }); }
  exportList(format: 'pdf' | 'excel' | 'csv' | 'consolidated', tickedOnly = false) {
    const filters = tickedOnly ? { ids: [...this.ticked()] } : { ...this.query(), filters_line: [this.form.controls.q.value.trim() && `Search: ${this.form.controls.q.value.trim()}`, ...this.chips().map(c => c.label)].filter(Boolean).join(', ') };
    return this.make(format === 'consolidated' ? 'the consolidated statement' : format === 'pdf' ? 'the PDF' : format === 'excel' ? 'the Excel file' : 'the CSV file', () => window.limsApi.billsRegisterExport(filters, format));
  }
  printTicked(withReceipts: boolean) { return this.make('the bills PDF', () => window.limsApi.billsPdf([...this.ticked()], withReceipts)); }
  askPrint(r: BillRow) { this.printRow.set(r); }
  print(r: BillRow, withReceipts: boolean) { this.printRow.set(null); return this.make('the bill PDF', () => window.limsApi.billPdf(r.id, withReceipts)); }
  openReceipt(r: BillRow, receiptId: number) { return this.make('the receipt', () => window.limsApi.receiptPdf(r.id, receiptId)); }

  // One bill
  openBill(r: BillRow) { this.editBill.emit(r.id); }
  async whatsapp(r: BillRow) {
    const picked = await this.whatsAppPrompt?.promptMobile({ mobile: r.mobile, patientName: r.patient, billNo: r.bill_no });
    if (!picked || picked.cancelled || !picked.mobile) return;
    try {
      const sent = await window.limsApi.billWhatsApp?.(r.id, { mobile: picked.mobile, includeReceipts: true });
      const pasted = sent?.clipboardCopied && sent?.clipboardMode === 'file';
      await this.ui.alert({ title: 'WhatsApp opened', message: pasted ? 'The bill PDF is copied. Press Ctrl+V in the chat to attach it.' : 'The bill PDF could not be copied. Attach it in the chat yourself.', tone: pasted ? 'success' : 'info' });
    } catch (e) { await this.fail('WhatsApp failed', plainError(e)); }
  }
  askCancel(r: BillRow) {
    this.cancelForm.reset({ reason: '', refund_amount: r.paid, refund_mode: '' });
    this.cancelError.set('');
    this.cancelRow.set(r);
  }
  async confirmCancel() {
    const r = this.cancelRow();
    if (!r || this.cancelling()) return;
    const v = this.cancelForm.getRawValue(), refund = Number(v.refund_amount) || 0;
    const problem = !v.reason.trim() ? 'Give a reason for cancelling.'
      : r.paid > 0 && refund <= 0 ? 'Enter the refund. Money was collected on this bill.'
      : refund > r.paid ? `The refund cannot be more than the ₹${this.money(r.paid)} collected.`
      : r.paid > 0 && !v.refund_mode ? 'Choose how the money is refunded.' : '';
    this.cancelError.set(problem);
    if (problem) return;
    this.cancelling.set(true);
    try {
      await window.limsApi.cancelBill?.(r.id, { reason: v.reason.trim(), refund_amount: refund, refund_mode: v.refund_mode || 'Cash' });
      this.cancelRow.set(null);
      this.changed.emit();
      await this.load();
    } catch (e) { this.cancelError.set(plainError(e, 'Could not cancel the bill.')); }
    finally { this.cancelling.set(false); }
  }
  async remove(r: BillRow) {
    const ok = await this.ui.confirm({ title: `Delete bill ${r.bill_no}?`, message: `${r.patient} · ₹${this.money(r.total)}`, details: 'This cannot be undone.', tone: 'danger', confirmText: 'Delete bill', cancelText: 'Keep it' });
    if (!ok) return;
    try {
      await window.limsApi.deleteBill?.(r.id);
      if (this.ticked().has(r.id)) this.toggleTick(r);
      this.changed.emit();
      await this.load();
    } catch (e) { await this.fail('Could not delete the bill', plainError(e)); }
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (document.querySelector('dialog[open], .modal-backdrop, .mat-mdc-menu-panel')) {
      if (e.key === 'Escape') { this.filtersOpen.set(false); this.printRow.set(null); if (!this.cancelling()) this.cancelRow.set(null); }
      return;
    }
    const at = e.target as HTMLElement;
    const inBox = !!at?.closest?.('input, textarea, select, [contenteditable="true"]');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey, key = e.key.toLowerCase();
    const act = (run: () => unknown) => { e.preventDefault(); void run(); };
    if (key === 'f3') return act(() => this.searchBox?.nativeElement.select());
    if ((key === 'f8' || (key === 'n' && !inBox && plain)) && this.login.can('bills:create')) return act(() => this.newBill.emit());
    if (inBox || !plain) return;
    if (key === 'arrowdown' || key === 'arrowup') return act(() => this.move(key === 'arrowdown' ? 1 : -1));
    const r = this.rows().find(x => x.id === this.selectedId());
    // Enter and Space on a focused button press that button.
    if (!r || (at?.closest?.('button') && (key === 'enter' || key === ' '))) return;
    if (key === 'enter') act(() => this.openId() === r.id ? this.openBill(r) : this.openId.set(r.id));
    else if (key === 'escape') this.openId.set(0);
    else if (key === ' ') act(() => this.toggleTick(r));
    else if (key === 'e' || (key === 'c' && r.due > 0 && this.login.can('payments:create'))) act(() => this.openBill(r));
    else if (key === 'p') act(() => this.askPrint(r));
    else if (key === 'w') act(() => this.whatsapp(r));
  }
  private move(step: number) {
    const list = this.rows();
    if (!list.length) return;
    const i = list.findIndex(r => r.id === this.selectedId());
    const next = list[i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + step))];
    this.selectedId.set(next.id);
    if (this.openId()) this.openId.set(next.id);
    setTimeout(() => document.querySelector(`[data-bill-row="${next.id}"]`)?.scrollIntoView({ block: 'nearest' }));
  }
}
