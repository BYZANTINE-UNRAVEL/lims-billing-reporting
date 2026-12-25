import { CommonModule } from '@angular/common';
import { Component, EventEmitter, HostListener, OnDestroy, OnInit, Output, QueryList, ViewChild, ViewChildren, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule, MatAutocompleteTrigger } from '@angular/material/autocomplete';
import { DragDropModule, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { DateTimeSettingsService } from '../../shared/date-time-settings.service';
import { WhatsAppContactPromptComponent } from '../../shared/whatsapp-contact-prompt.component';
import { RecordStampComponent } from '../../shared/record-stamp.component';
import { IconComponent } from '../../shared/icon.component';
import { LoginService, NeedDirective, plainError } from '../../shared/login.service';

type PayMode = 'Cash' | 'UPI' | 'Card' | 'Bank';
/** typed: the amount was entered by hand, so the cash received does not change it. */
type PayRow = { mode: PayMode | ''; amount: string; typed: boolean };

@Component({
  selector: 'app-billing-stepper',
  standalone: true,
  imports: [CommonModule, RecordStampComponent, FormsModule, MatAutocompleteModule, DragDropModule, WhatsAppContactPromptComponent, IconComponent, NeedDirective],
  templateUrl: './billing-stepper.component.html',
  styleUrl: './billing-stepper.component.scss'
})
export class BillingStepperComponent implements OnInit, OnDestroy {
  @ViewChildren(MatAutocompleteTrigger) private searchLists?: QueryList<MatAutocompleteTrigger>;
  @ViewChild(WhatsAppContactPromptComponent) private whatsAppPrompt?: WhatsAppContactPromptComponent;
  tests: any[] = [];
  profiles: any[] = [];
  consultants: any[] = [];
  /** consultantId → Map of "TEST:id" / "PROFILE:id" → { selling_rate, cpt } */
  private consultantRatesCache = new Map<number, Map<string, { selling_rate: number | null; cpt: string }>>();
  private consultantRatesLoading = new Map<number, Promise<void>>();
  private lastConsultantIdForRates: number | null = null;
  @Output() billCreated = new EventEmitter<any>();
  @Output() billCleared = new EventEmitter<void>();
  @Output() newBill = new EventEmitter<void>();
  @Output() backToList = new EventEmitter<void>();
  @Output() errorOccurred = new EventEmitter<string>();

  readonly login = inject(LoginService);
  /** 1 = patient and referrer, 2 = tests and payment. */
  step = signal<1 | 2>(1);
  patientModalOpen = signal(false);
  patientError = signal('');
  private patientBefore: any = null;
  private ageTyped = false;
  keysOpen = signal(false);
  todayPatients = signal<any[]>([]);
  removedLine = signal<{ item: any; index: number } | null>(null);
  savedNotice = signal<{ id: number; title: string; text: string } | null>(null);
  private lastSavedId = 0;
  private savedSnapshot = '';
  private patientSearchTimer: any = null;
  private patientSearchSeq = 0;
  private patientSearchedFor = '';
  private consultantSearchSeq = 0;
  /** Text the item list was read for, and an Enter pressed before that list arrived. */
  private resultsFor = '';
  private enterWaiting = false;
  readonly payModes: PayMode[] = ['Cash', 'UPI', 'Card', 'Bank'];
  payRows: PayRow[] = [{ mode: '', amount: '', typed: false }];
  cashGiven = '';
  readonly genderOptions = ['Male', 'Female', 'Other', 'Transgender', 'Non-binary', 'Not disclosed'];
  readonly billKeys: [string, string][] = [
    ['F1', 'Show these keys'], ['F2', 'Patient search'], ['Alt+N', 'New patient'], ['F3', 'Test search'], ['F7', 'Bill discount'], ['F8', 'New bill'],
    ['F9', 'Next, then save the bill and take the payment'], ['F10', 'Payment amount'], ['Alt+1', 'Pay by cash'], ['Alt+2', 'Pay by UPI'], ['Alt+3', 'Pay by card'],
    ['Alt+4', 'Pay later'], ['Alt+S', 'Split payment'], ['Ctrl+P', 'Print this bill, or the last one saved'], ['Ctrl+Z', 'Bring back the test just removed'], ['Esc', 'Close the pop-up or list']
  ];
  creating = signal(false);
  billingPatientResults = signal<any[]>([]);
  consultantResults = signal<any[]>([]);
  lastBill = signal<any>(null);
  snack = signal('');
  snackTone = signal<'success' | 'error' | 'info'>('success');
  billPrintChoice = signal<{ open: boolean; billId: number | null; receiptCount: number }>({ open: false, billId: null, receiptCount: 0 });
  deleteReceiptChoice = signal<{ open: boolean; receipt: any | null }>({ open: false, receipt: null });
  receiptReviewPrompt = signal<{ open: boolean; message: string }>({ open: false, message: '' });
  duplicateMobileModal = signal<{ open: boolean; mobile: string; patients: any[] }>({ open: false, mobile: '', patients: [] });
  duplicateMobileBypass = '';
  duplicateMobileCheckToken = 0;
  patientBillQuery = '';
  billSearch = '';
  billItemResultsCache: any[] = [];
  suggestedBillItemCardsCache: any[] = [];
  private commissionPreviewTimer: any = null;
  private commissionPreviewSeq = 0;
  private billItemSearchTimer: any = null;
  private billItemSearchSeq = 0;
  private catalogByKey = new Map<string, any>();
  private lastPointerBillItemToggleKey = '';
  private lastPointerBillItemToggleAt = 0;
  searchOpen = false;
  billItemActiveIndex = 0;
  private lastBillItemTapAt = 0;
  bill: any = this.emptyBill();
  editingBillId: number | null = null;
  editingBillNo = '';
  /** Bill date/time boxes. Sent only when the user changes them; a new bill otherwise gets the time it is saved. */
  billDateEdit = { date: '', hour: 12, minute: '00', meridiem: 'AM' };
  billDateChanged = false;
  private billClockTimer: ReturnType<typeof setInterval> | null = null;
  readonly billHourOptions = Array.from({ length: 12 }, (_, i) => i + 1);
  readonly billMinuteOptions = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
  settings: Record<string, string> = {};
  honorificOptions: string[] = ['Mr.', 'Mrs.', 'Ms.', 'Miss', 'Mx.', 'Baby', 'Baby Boy', 'Baby Girl', 'Master', 'Kumari', 'Child', 'Dr.', 'Prof.', 'Rev.', 'Sr.', 'Br.', 'Elder', 'Baby of'];
  readonly registrationTypeOptions: string[] = ['Walk-in', 'Doctor', 'Institution', 'Laboratory'];
  relationOptions: string[] = ['Father of', 'Mother of', 'Daughter of', 'Son of', 'Baby of', 'Child of', 'Parent', 'Guardian', 'Spouse', 'Self', 'Other'];
  patientRequiredFields: string[] = ['name'];
  billingRequiredFields: string[] = ['items'];
  customOptionModal: { open: boolean; kind: 'honorific' | 'relation'; value: string } = { open: false, kind: 'honorific', value: '' };
  consultantQuery = '';
  consultantSearchOpen = false;
  registrationTypeOpen = false;
  consultantModal: { open: boolean; id?: number; name: string; phone: string; landline: string; clinic: string; hospital_id: number; kind: string } = this.emptyReferrer();
  institutionModal = { open: false, name: '', phone: '', landline: '' };
  institutions: any[] = [];
  savingReferrer = false;
  private editedReferrer: any = null;
  private referrersSearchedFor = '';
  /** Doctors linked to the hospital chosen as referrer. */
  hospitalDoctors: any[] = [];

  displayConsultantOption = (value: any) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    return String(value.name || '');
  };

  referenceSearchText() {
    return typeof this.consultantQuery === 'string' ? this.consultantQuery : this.displayConsultantOption(this.consultantQuery);
  }

  private escapeHtml(value: any) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  highlightReferenceMatch(value: any) {
    const raw = String(value ?? '');
    const escaped = this.escapeHtml(raw);
    const query = String(this.referenceSearchText() || '').trim();
    if (!query || query.toLowerCase() === 'self') return escaped;
    const terms = Array.from(new Set(query.split(/\s+/).map(t => t.trim()).filter(t => t.length >= 1)));
    if (!terms.length) return escaped;
    const re = new RegExp(`(${terms.map(t => this.escapeRegExp(this.escapeHtml(t))).join('|')})`, 'ig');
    return escaped.replace(re, '<mark class="reference-match-highlight">$1</mark>');
  }

  highlightPatientMatch(value: any) {
    const raw = String(value ?? '');
    const escaped = this.escapeHtml(raw);
    const query = String(this.patientBillQuery || '').trim();
    if (!query || query.length < 2) return escaped;
    const terms = Array.from(new Set(query.split(/\s+/).map(t => t.trim()).filter(t => t.length >= 2)));
    if (!terms.length) return escaped;
    const re = new RegExp(`(${terms.map(t => this.escapeRegExp(this.escapeHtml(t))).join('|')})`, 'ig');
    return escaped.replace(re, '<mark class="reference-match-highlight">$1</mark>');
  }

  displayBillItemOption = (value: any) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    return String(value.name || value.display_name || '');
  };

  billItemAutocompleteSuggestions() {
    if (!this.hasBillSearch()) return [];
    return this.smartSuggestions(true);
  }

  billItemSearchResults() {
    if (!this.hasBillSearch()) return [];
    return this.smartSuggestions(true).slice(0, 20);
  }

  selectedBillItemCount() {
    return this.bill.items.length;
  }

  allVisibleBillItemsSelected() {
    const rows = this.billItemResultsCache;
    return !!rows.length && rows.every((row: any) => this.isBillItemAlreadyAdded(row));
  }

  toggleVisibleBillItems(event?: Event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (!this.canAddBillItems()) return;
    const query = String(this.billSearch || '').trim();
    const rows = this.billItemResultsCache;
    if (!rows.length) return;
    const allSelected = rows.every((row: any) => this.isBillItemAlreadyAdded(row));
    if (allSelected) {
      const visibleKeys = new Set(rows.map((row: any) => this.billItemKey(row)));
      this.bill.items = this.bill.items.filter((item: any) => {
        if (this.isBillItemLineLocked(item)) return true;
        return !visibleKeys.has(`${item.item_type}:${item.item_id}`);
      });
      this.scheduleCommissionPreview();
      this.billSearch = query;
      this.searchOpen = this.hasBillSearch();
      this.rebuildBillItemCaches();
      return;
    }
    for (const row of rows) {
      if (!this.isBillItemAlreadyAdded(row)) {
        const key = this.billItemKey(row);
        this.addItem(row.itemType, row, false);
        this.rememberRecent(key);
      }
    }
    this.billSearch = query;
    this.searchOpen = this.hasBillSearch();
    this.scheduleCommissionPreview();
    this.rebuildBillItemCaches();
  }

  onBillItemResultRowClick(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    if (!this.billItemTapAllowed()) return;
    this.toggleBillItemSelection(value);
  }

  trackBillItemSuggestion = (_index: number, value: any) => this.billItemKey(value);

  onBillItemResultActionClick(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    if (!this.billItemTapAllowed()) return;
    this.toggleBillItemSelection(value);
  }

  setBillItemSearch(value: any) {
    this.billSearch = String(value || '').trim();
    this.searchOpen = this.hasBillSearch();
    this.billItemActiveIndex = 0;
    this.scheduleBillItemCatalogRefresh();
  }

  toggleBillItemFromResult(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    this.toggleBillItemSelection(value);
  }

  addBillItemFromResult(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    if (!value || !this.canAddBillItems()) return;
    if (!this.isBillItemAlreadyAdded(value)) {
      this.addSuggestedBillItem(value);
    }
  }

  dropSelectedBillItem(event: CdkDragDrop<any[]>) {
    if (this.isCancelledBill() || event.previousIndex === event.currentIndex) return;
    const moving = this.bill.items[event.previousIndex];
    if (this.isBillItemLineLocked(moving)) return;
    const next = [...this.bill.items];
    moveItemInArray(next, event.previousIndex, event.currentIndex);
    this.bill.items = next;
  }

  trackSelectedBillItem = (_index: number, item: any): string => {
    const type = String(item?.item_type || item?.type || 'ITEM');
    const id = String(item?.item_id ?? item?.id ?? item?.name ?? _index);
    return `${type}:${id}`;
  };

  sortBillItemsAlphabetically() {
    this.bill.items = [...(this.bill.items || [])].sort((a: any, b: any) =>
      String(a?.name || '').localeCompare(String(b?.name || ''), undefined, { sensitivity: 'base' })
    );
  }

  allowOnlyNumberKey(event: KeyboardEvent, allowDecimal = false): void {
    const allowed = ['Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (allowed.includes(event.key) || event.ctrlKey || event.metaKey) return;
    if (allowDecimal && (event.key === '.' || event.key === ',')) {
      const target = event.target as HTMLInputElement | null;
      const cur = String(target?.value || '');
      if (cur.includes('.') || cur.includes(',')) event.preventDefault();
      return;
    }
    if (!/^\d$/.test(event.key)) event.preventDefault();
  }

  onSelectedItemRateChange(item: any, value: string | number): void {
    if (!this.canEditBillItemRate(item)) return;
    const cleaned = String(value ?? '').replace(/,/g, '.').replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    const normalized = parts.length <= 1 ? cleaned : (parts[0] + '.' + parts.slice(1).join(''));
    item.price = Math.max(0, Number(normalized) || 0) / (+item.quantity || 1);
    item.base_rate = item.price;
    item.mrp = item.price;
    // Do not call refreshCommissionPreview() while typing. It replaces bill.items
    // from the async backend response, which recreates the row and drops input focus.
  }

  onSelectedItemDiscountChange(item: any, value: string | number): void {
    if (!this.canEditBillItemRate(item)) return;
    const cleaned = String(value ?? '').replace(/,/g, '.').replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    const normalized = parts.length <= 1 ? cleaned : (parts[0] + '.' + parts.slice(1).join(''));
    item.discount_value = normalized === '' || normalized === '.' ? 0 : Math.max(0, Number(normalized) || 0);
    // Keep focus stable; totals recalculate from the local item immediately.
  }

  toggleSelectedItemDiscountType(item: any): void {
    if (!item || !this.canEditBillItemRate(item)) return;
    item.discount_type = item.discount_type === 'VALUE' ? 'PERCENT' : 'VALUE';
  }

  onBillItemSearchChanged() {
    this.onBillItemSearchInput();
  }

  openBillItemSuggestions() {
    this.billSearch = '';
    this.searchOpen = false;
    this.billItemActiveIndex = 0;
    this.scheduleBillItemCatalogRefresh(true);
  }

  private billItemTapAllowed() {
    if (!this.canAddBillItems()) return false;
    const now = Date.now();
    if (now - this.lastBillItemTapAt < 120) return false;
    this.lastBillItemTapAt = now;
    return true;
  }

  onBillItemSelected(value: any) {
    if (!value) return;
    this.togglePendingBillItem(value);
  }

  onBillItemAutocompleteSelection(event: any, value: any) {
    if (!event?.isUserInput || !value) return;
    this.onBillItemAutocompleteConfirmed(value);
  }

  onBillItemAutocompleteConfirmed(value: any) {
    if (!value || this.isCancelledBill()) return;
    this.toggleBillItemSelection(value);
    this.billSearch = '';
    this.searchOpen = false;
  }

  onBillItemAutocompletePanelClosed() {
    if (typeof this.billSearch !== 'string') this.billSearch = '';
  }

  billItemOptionDescription(value: any) {
    if (!value) return '';
    if (value.itemType === 'PROFILE') {
      const tests = Array.isArray(value.tests) ? value.tests : [];
      const names = tests.map((test: any) => test.display_name || test.name).filter(Boolean).slice(0, 4);
      return names.length ? names.join(', ') : 'Profile tests';
    }
    return value.display_name || value.name || value.code || 'Single test';
  }

  markBillItemPointer(event: Event, value: any) {
    event.preventDefault();
    const key = this.billItemKey(value);
    this.lastPointerBillItemToggleKey = key;
    this.lastPointerBillItemToggleAt = Date.now();
  }

  toggleBillItemFromAutocompleteClick(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    const key = this.billItemKey(value);
    this.lastPointerBillItemToggleKey = key;
    this.lastPointerBillItemToggleAt = Date.now();
    this.toggleBillItemSelection(value);
    this.billSearch = '';
    this.searchOpen = false;
  }

  billItemKey(value: any) {
    if (!value) return '';
    return value.key || `${value.itemType}:${value.id}`;
  }

  isPendingBillItemSelected(value: any) {
    return this.isBillItemAlreadyAdded(value);
  }

  isBillItemAlreadyAdded(value: any) {
    if (!value) return false;
    return this.bill.items.some((i: any) => i.item_type === value.itemType && i.item_id === value.id);
  }

  togglePendingBillItem(value: any) {
    this.toggleBillItemSelection(value);
  }

  onSuggestedBillItemAddClick(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    this.addSuggestedBillItem(value);
  }

  onSearchResultActionClick(event: Event, value: any) {
    event.preventDefault();
    event.stopPropagation();
    if (!value || !this.canAddBillItems() || this.isBillItemAlreadyAdded(value)) return;
    const key = this.billItemKey(value);
    this.addItem(value.itemType, value, false);
    this.rememberRecent(key);
    this.scheduleCommissionPreview();
    this.rebuildBillItemCaches();
    this.searchOpen = true;
  }

  addFirstMatchFromSearch(event: Event) {
    event.preventDefault();
    if (!this.hasBillSearch() || !this.canAddBillItems()) return;
    const first = this.billItemResultsCache[0];
    if (first) this.toggleBillItemSelection(first);
  }

  addSuggestedBillItem(value: any) {
    if (!value || !this.canAddBillItems() || this.isBillItemAlreadyAdded(value)) return;
    const key = this.billItemKey(value);
    this.addItem(value.itemType, value, false);
    this.rememberRecent(key);
    this.scheduleCommissionPreview();
    this.billSearch = '';
    this.searchOpen = false;
  }

  togglePendingBillItemFromPointer(event: Event, value: any) {
    this.swallowPickerEvent(event);
    const key = this.billItemKey(value);
    const now = Date.now();
    if (key && key === this.lastPointerBillItemToggleKey && now - this.lastPointerBillItemToggleAt < 300) return;
    this.lastPointerBillItemToggleKey = key;
    this.lastPointerBillItemToggleAt = now;
    this.toggleBillItemSelection(value);
  }

  removePendingBillItem(value: any) {
    const key = this.billItemKey(value);
  }

  addPendingBillItems() {
    if (this.isCancelledBill()) return;
    this.billSearch = '';
    this.searchOpen = false;
  }

  highlightBillItemMatch(value: any) {
    const raw = String(value ?? '');
    const escaped = this.escapeHtml(raw);
    const query = String(this.billSearch || '').trim();
    if (!query || query.length < 2) return escaped;
    const terms = Array.from(new Set(query.split(/\s+/).map(t => t.trim()).filter(t => t.length >= 2)));
    if (!terms.length) return escaped;
    const re = new RegExp(`(${terms.map(t => this.escapeRegExp(this.escapeHtml(t))).join('|')})`, 'ig');
    return escaped.replace(re, '<mark class="reference-match-highlight">$1</mark>');
  }

  billableTests() { return this.tests.filter(t => Number(t.active ?? 1) === 1 && Number(t.billable ?? 1) === 1); }
  billableProfiles() { return this.profiles.filter(p => Number(p.active ?? 1) === 1 && Number(p.billable ?? 1) === 1); }
  hasBillSearch() { return String(this.billSearch || '').trim().length >= 2; }

  allBillableOptions() {
    return [
      ...this.billableProfiles().map(p => this.toSuggestion('PROFILE', p)),
      ...this.billableTests().map(t => this.toSuggestion('TEST', t))
    ];
  }

  allBillableSuggestions() {
    return this.allBillableOptions().filter(s => !this.bill.items.some((i: any) => i.item_type === s.itemType && i.item_id === s.id));
  }

  smartSuggestions(includeSelected = false) {
    const q = String(this.billSearch || '').trim().toLowerCase();
    const recentKeys = this.loadRecentKeys();
    const all = includeSelected ? this.allBillableOptions() : this.allBillableSuggestions();
    if (q.length < 2) {
      return all
        .map(s => ({ ...s, _score: this.recentScore(s.key, recentKeys) + this.defaultPopularityScore(s), reason: s.reason || (this.recentScore(s.key, recentKeys) ? 'Recent' : 'Suggested') }))
        .sort((a, b) => b._score - a._score || String(a.name).localeCompare(String(b.name)))
        .slice(0, 12);
    }
    return all
      .map(s => ({ ...s, _score: this.searchScore(s, q, recentKeys), reason: this.reasonForSuggestion(s, q, recentKeys) }))
      .filter(s => s._score > 0)
      .sort((a, b) => b._score - a._score || String(a.name).localeCompare(String(b.name)))
      .slice(0, 20);
  }

  suggestedItems() { return this.smartSuggestions(); }

  openSmartSuggestions() { this.searchOpen = true; }

  recentItems() { return this.smartSuggestions(); }

  private rememberCatalogRows(rows: any[]) {
    for (const row of rows || []) {
      const type = String(row?.itemType || row?.item_type || '').toUpperCase();
      const id = Number(row?.id || 0);
      if (!type || !id) continue;
      const key = `${type}:${id}`;
      this.catalogByKey.set(key, row);
      if (type === 'TEST') {
        const idx = this.tests.findIndex((t: any) => +t.id === id);
        if (idx >= 0) this.tests[idx] = { ...this.tests[idx], ...row };
        else this.tests = [...this.tests, row];
      } else if (type === 'PROFILE') {
        const idx = this.profiles.findIndex((p: any) => +p.id === id);
        if (idx >= 0) this.profiles[idx] = { ...this.profiles[idx], ...row };
        else this.profiles = [...this.profiles, row];
      }
    }
  }

  private scheduleBillItemCatalogRefresh(immediate = false) {
    if (this.billItemSearchTimer) clearTimeout(this.billItemSearchTimer);
    const delay = immediate ? 0 : (this.hasBillSearch() ? 160 : 40);
    this.billItemSearchTimer = setTimeout(() => { void this.refreshBillItemCatalog(); }, delay);
  }

  private async refreshBillItemCatalog() {
    const seq = ++this.billItemSearchSeq;
    const q = String(this.billSearch || '').trim();
    try {
      const api: any = window.limsApi;
      const rows = api.searchBillingCatalog
        ? await api.searchBillingCatalog({ q, limit: this.hasBillSearch() ? 40 : 20, recentKeys: this.loadRecentKeys() })
        : [];
      if (seq !== this.billItemSearchSeq) return;
      const list = Array.isArray(rows) ? rows : [];
      this.rememberCatalogRows(list);
      this.rebuildBillItemCachesFromCatalog(list);
      this.resultsFor = q;
      if (this.enterWaiting) this.addActiveItem();
    } catch {
      if (seq !== this.billItemSearchSeq) return;
      this.enterWaiting = false;
      this.rebuildBillItemCachesFromCatalog([]);
    }
  }

  rebuildBillItemCaches() {
    this.scheduleBillItemCatalogRefresh();
  }

  private rebuildBillItemCachesFromCatalog(rows: any[]) {
    const q = String(this.billSearch || '').trim().toLowerCase();
    const terms = q.split(/\s+/).filter((t) => t.length >= 2);
    const matchesQuery = (row: any) => {
      if (!terms.length) return true;
      const hay = [
        row?.name, row?.display_name, row?.code, row?.search_keywords, row?.department_name, row?.meta, row?.typeLabel
      ].map((x: any) => String(x || '').toLowerCase()).join(' ');
      return terms.every((term) => hay.includes(term));
    };
    const mapped = (rows || [])
      .map((row: any) => {
        const type = (String(row.itemType || row.item_type || 'TEST').toUpperCase() === 'PROFILE' ? 'PROFILE' : 'TEST') as 'TEST' | 'PROFILE';
        return this.toSuggestion(type, row);
      })
      .filter((s) => !this.hasBillSearch() || matchesQuery(s));
    const available = mapped.filter(s => !this.bill.items.some((i: any) => i.item_type === s.itemType && +i.item_id === +s.id));
    if (this.hasBillSearch()) {
      this.billItemResultsCache = mapped.slice(0, 20);
      this.suggestedBillItemCardsCache = [];
    } else {
      this.billItemResultsCache = [];
      const tests = available.filter(s => s.itemType === 'TEST').slice(0, 5);
      const profiles = available.filter(s => s.itemType === 'PROFILE').slice(0, 4);
      this.suggestedBillItemCardsCache = [...tests, ...profiles];
    }
    if (this.billItemActiveIndex >= this.billItemResultsCache.length) {
      this.billItemActiveIndex = Math.max(this.billItemResultsCache.length - 1, 0);
    }
  }

  popularBillItemSuggestions() {
    return this.suggestedBillItemCardsCache.slice(0, 5);
  }

  buildSuggestedBillItemCards() {
    return this.suggestedBillItemCardsCache;
  }

  suggestedBillItemCards() { return this.suggestedBillItemCardsCache; }

  async ngOnInit() {
    this.showCurrentBillTime();
    this.billClockTimer = setInterval(() => this.showCurrentBillTime(), 10000);
    void this.loadTodayPatients();
    await this.loadBillingMasters();
    if (!this.editingBillId) this.focusOn('[data-testid=bill-patient-search]');
  }

  ngOnDestroy() {
    if (this.billClockTimer) clearInterval(this.billClockTimer);
    this.billClockTimer = null;
    if (this.commissionPreviewTimer) clearTimeout(this.commissionPreviewTimer);
    if (this.consultantSearchTimer) clearTimeout(this.consultantSearchTimer);
    if (this.billItemSearchTimer) clearTimeout(this.billItemSearchTimer);
    clearTimeout(this.patientSearchTimer);
    this.commissionPreviewTimer = null;
    this.consultantSearchTimer = null;
    this.billItemSearchTimer = null;
  }

  async loadBillingMasters() {
    const api = window.limsApi;
    this.settings = await api.getSettings();
    this.honorificOptions = this.parseSettingList(this.settings['patient.honorifics'], this.honorificOptions);
    this.relationOptions = this.parseSettingList(this.settings['patient.relationTypes'], this.relationOptions);
    this.patientRequiredFields = this.parseSettingList(this.settings['patient.requiredFields'], ['name']);
    this.billingRequiredFields = this.parseSettingList(this.settings['billing.requiredFields'], ['items']);
    // Never load full masters into Billing — search DB with LIMIT instead.
    this.tests = [];
    this.profiles = [];
    this.catalogByKey.clear();
    this.consultants = [];
    this.applyRegistrationDefaults();
    this.consultantQuery = this.selectedConsultantName() || this.consultantQuery;
    await this.refreshBillItemCatalog();
  }

  parseSettingList(value: any, fallback: string[]) { const items = String(value || '').split(',').map(x => x.trim()).filter(Boolean); return items.length ? Array.from(new Set(items)) : fallback; }

  patientFieldsCapsEnabled() {
    const mode = String(this.settings?.['patient.fieldsCaps'] || 'off').trim().toLowerCase();
    return mode === 'upper' || mode === 'uppercase' || mode === 'caps' || mode === 'true' || mode === '1' || mode === 'on';
  }

  applyPatientFieldsCapsUi() {
    if (!this.bill?.patient) return;
    const p = this.bill.patient;
    // Select-bound fields must keep option casing (Mrs. / Male / Daughter of).
    // Uppercasing them blanks the <select> because option values no longer match.
    p.title = this.matchSelectOption(p.title, this.honorificOptions);
    p.gender = this.matchSelectOption(p.gender, this.genderOptions);
    p.relation_type = this.matchSelectOption(p.relation_type, this.relationOptions);
    if (!this.patientFieldsCapsEnabled()) return;
    const up = (v: any) => {
      const s = String(v ?? '').trim();
      return s ? s.toUpperCase() : String(v ?? '');
    };
    p.name = up(p.name);
    p.guardian_name = up(p.guardian_name);
    p.address = up(p.address);
    p.history = up(p.history);
  }

  /** Keep dropdown value aligned with an option (case-insensitive). */
  matchSelectOption(value: any, options: string[]) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const hit = (options || []).find((o) => String(o).trim().toLowerCase() === raw.toLowerCase());
    return hit || raw;
  }

  consultantSearchScore(c: any, q: string) {
    const name = String(c.name || '').toLowerCase();
    const phone = String(c.phone || '').toLowerCase();
    const clinic = String(c.clinic || '').toLowerCase();
    const hay = [name, phone, clinic].filter(Boolean).join(' ');
    if (!q) return 5;
    const terms = q.split(/\s+/).filter(Boolean);
    let score = 0;
    if (name === q) score += 120;
    if (name.startsWith(q)) score += 80;
    if (phone.startsWith(q)) score += 70;
    if (clinic.startsWith(q)) score += 45;
    for (const term of terms) {
      if (name.startsWith(term)) score += 35;
      else if (name.includes(term)) score += 20;
      if (phone.includes(term)) score += 18;
      if (clinic.includes(term)) score += 12;
    }
    if (terms.every(t => hay.includes(t))) score += 25;
    return score;
  }
  filteredConsultants(q = this.consultantQuery) {
    // Kept for legacy callers; live results come from searchConsultantsForBilling / runConsultantAutocompleteSearch.
    const query = String(q || '').trim().toLowerCase();
    const active = (this.consultants || []).filter((c: any) => Number(c.active ?? 1) === 1);
    return active
      .map((c: any) => ({ ...c, _score: this.consultantSearchScore(c, query) }))
      .filter((c: any) => query ? c._score > 0 : c._score > 0)
      .sort((a: any, b: any) => b._score - a._score || String(a.name).localeCompare(String(b.name)))
      .slice(0, query ? 8 : 5);
  }
  consultantAutocompleteOptions() { return this.consultantResults(); }
  shouldShowConsultantEmpty() {
    return this.consultantSearchOpen && !this.bill.consultant_id && this.consultantResults().length === 0;
  }
  private consultantSearchTimer: any = null;
  private runConsultantAutocompleteSearch() {
    const q = String(this.consultantQuery || '').trim();
    if (q.length < 1 && this.referenceKind() === 'CONSULTANT') {
      this.clearConsultantResults();
      return;
    }
    if (this.consultantSearchTimer) clearTimeout(this.consultantSearchTimer);
    this.consultantSearchTimer = setTimeout(() => void this.fetchConsultantResults(q), 180);
  }
  private async fetchConsultantResults(q: string) {
    const api: any = window.limsApi, seq = ++this.consultantSearchSeq, kind = this.referenceKind();
    try {
      if (api.searchConsultants) {
        const result = await api.searchConsultants({ q, kind, status: 'ACTIVE', page: 1, pageSize: 12 });
        if (seq !== this.consultantSearchSeq) return;
        const rows = Array.isArray(result?.rows) ? result.rows : [];
        this.consultantResults.set(rows.map((c: any) => ({ ...c, _score: this.consultantSearchScore(c, q.toLowerCase()) }))
          .sort((a: any, b: any) => b._score - a._score || String(a.name).localeCompare(String(b.name))));
      } else {
        this.consultantResults.set(this.filteredConsultants(q));
      }
      this.referrersSearchedFor = `${kind}:${q}`;
      this.consultantSearchOpen = true;
    } catch {
      this.consultantResults.set(this.filteredConsultants(q));
      this.consultantSearchOpen = true;
    }
  }
  openRegistrationReferenceSearch() {
    this.registrationTypeOpen = false;
    if (!this.requiresReference() || !this.patientEditable()) return;
    this.runConsultantAutocompleteSearch();
  }
  searchPatientConsultantsForBilling() {
    const q = String(this.consultantQuery || '').trim();
    this.bill.consultant_id = null;
    if (!q) {
      this.bill.referrer_type = 'Walk-in';
    }
    this.runConsultantAutocompleteSearch();
  }
  searchConsultantsForBilling() {
    this.searchPatientConsultantsForBilling();
  }
  clearConsultantResults() {
    this.consultantSearchSeq++;
    clearTimeout(this.consultantSearchTimer);
    this.consultantResults.set([]);
    this.consultantSearchOpen = false;
  }
  toggleRegistrationTypeMenu(ev?: Event) {
    ev?.preventDefault();
    ev?.stopPropagation();
    if (!this.patientEditable()) return;
    this.registrationTypeOpen = !this.registrationTypeOpen;
  }
  selectRegistrationType(value: string) {
    this.bill.referrer_type = value;
    this.registrationTypeOpen = false;
    this.onRegistrationTypeChanged();
  }
  /** Any wording saved earlier becomes one of the four choices. */
  referralType(raw: any): string {
    const t = String(raw || '').trim().toLowerCase();
    if (!t || t === 'walk-in' || t === 'walkin' || t === 'self') return 'Walk-in';
    return t.includes('institution') || t.includes('hospital') ? 'Institution' : t.includes('lab') ? 'Laboratory' : 'Doctor';
  }
  kindLabel(kind: any): string { return kind === 'INSTITUTION' ? 'Institution' : kind === 'LABORATORY' ? 'Laboratory' : 'Doctor'; }
  referenceKind(): string { const t = this.normalizedRegistrationType(); return t === 'Institution' ? 'INSTITUTION' : t === 'Laboratory' ? 'LABORATORY' : 'CONSULTANT'; }
  referenceLabel(): string { return this.kindLabel(this.referenceKind()); }
  normalizedRegistrationType() { return this.referralType(this.bill?.referrer_type); }
  isWalkInRegistration() { return this.normalizedRegistrationType().toLowerCase() === 'walk-in'; }
  requiresReference() { return !this.isWalkInRegistration(); }
  canGoRegistration() { return !!this.normalizedRegistrationType() && (!this.requiresReference() || !!this.bill.consultant_id); }
  applyRegistrationDefaults() {
    if (!this.bill) return;
    const savedType = String(this.settings?.['billing.defaultRegistrationType'] || '').trim(), configuredType = savedType ? this.referralType(savedType) : '';
    if (!this.editingBillId && configuredType) this.bill.referrer_type = configuredType;
    if (!this.bill.referrer_type) this.bill.referrer_type = configuredType || 'Walk-in';
    const configuredReferenceId = +(this.settings?.['billing.defaultReferenceId'] || 0);
    if (!this.editingBillId && this.requiresReference() && configuredReferenceId && !this.bill.consultant_id) {
      void this.applyDefaultReference(configuredReferenceId);
    } else if (this.bill.consultant_id) {
      void this.ensureConsultantRates(+this.bill.consultant_id, true);
      this.lastConsultantIdForRates = +this.bill.consultant_id;
    }
    this.syncRegistrationToPatientFields();
  }

  private async applyDefaultReference(configuredReferenceId: number) {
    const api: any = window.limsApi, bill = this.bill;
    let found = (this.consultants || []).find((c: any) => +c.id === configuredReferenceId);
    if (!found && api.getConsultant) {
      found = await api.getConsultant(configuredReferenceId);
      if (found) this.rememberConsultant(found);
    }
    // Nothing is filled in when the user has already changed the bill, or the default was archived.
    if (!found || +(found.active ?? 1) === 0 || this.bill !== bill || bill.consultant_id || this.isWalkInRegistration()) return;
    this.bill.referrer_type = this.kindLabel(found.kind);
    this.bill.consultant_id = +found.id;
    void this.loadHospitalDoctors(found.kind === 'INSTITUTION' ? +found.id : null);
    this.consultantQuery = found.name || '';
    if (this.bill.patient) {
      this.bill.patient.referrer_type = this.bill.referrer_type;
      this.bill.patient.consultant_id = this.bill.consultant_id;
    }
    void this.ensureConsultantRates(+found.id, true);
    this.lastConsultantIdForRates = +found.id;
  }

  private rememberConsultant(c: any) {
    if (!c?.id) return;
    const rest = (this.consultants || []).filter((x: any) => +x.id !== +c.id);
    this.consultants = [c, ...rest].slice(0, 40);
  }

  private syncRegistrationToPatientFields() {
    if (!this.bill) return;
    if (this.isWalkInRegistration()) {
      this.bill.consultant_id = null;
      this.consultantQuery = 'Self';
      this.clearConsultantResults();
      return;
    }
    if (!this.consultantQuery || String(this.consultantQuery).trim().toLowerCase() === 'self') {
      this.consultantQuery = this.selectedConsultantName();
    }
  }

  onRegistrationTypeChanged() {
    this.registrationTypeOpen = false;
    this.syncRegistrationToPatientFields();
    this.scheduleCommissionPreview();
  }
  openReferenceSearch() {
    this.openRegistrationReferenceSearch();
  }
  referrerNote(c: any): string {
    return c?.kind === 'INSTITUTION' || c?.kind === 'LABORATORY' ? [this.kindLabel(c.kind), c.code].filter(Boolean).join(' · ') : c?.clinic || 'Doctor';
  }
  /** Lists the hospital's doctors. Any other referrer has none, and a doctor of another hospital is cleared. */
  private async loadHospitalDoctors(id: number | null, keep: any = null) {
    this.hospitalDoctors = [];
    const bill = this.bill;
    if (id) {
      const found = (await window.limsApi.searchConsultants?.({ hospital_id: id, status: 'ACTIVE', page: 1, pageSize: 100 }))?.rows || [];
      if (this.bill !== bill || +(bill.consultant_id || 0) !== id) return;
      this.hospitalDoctors = keep && !found.some((d: any) => +d.id === +keep.id) ? [keep, ...found] : found;
    }
  }
  selectConsultantForBill(c: any) {
    this.bill.doctor_id = null;
    if (c?.id) this.bill.referrer_type = this.kindLabel(c.kind);
    const prevId = this.lastConsultantIdForRates;
    this.bill.consultant_id = c?.id ?? null;
    this.consultantQuery = c?.name || '';
    void this.loadHospitalDoctors(c?.kind === 'INSTITUTION' ? +c.id : null);
    this.rememberConsultant(c);
    this.clearConsultantResults();
    void this.onBillConsultantChanged(prevId, Number(this.bill.consultant_id || 0) || null);
    this.scheduleCommissionPreview();
  }

  onConsultantAutocompleteSelection(event: any, c: any) {
    if (!event?.isUserInput || !c) return;
    this.selectConsultantForBill(c);
    this.focusOn(this.hasPatient() ? '[data-testid=bill-next]' : '[data-testid=bill-patient-search]');
  }
  selectNoConsultantForBill() {
    this.bill.referrer_type = 'Walk-in';
    this.bill.doctor_id = null; void this.loadHospitalDoctors(null);
    const prevId = this.lastConsultantIdForRates;
    this.bill.consultant_id = null;
    this.consultantQuery = 'Self';
    this.clearConsultantResults();
    void this.onBillConsultantChanged(prevId, null);
    this.scheduleCommissionPreview();
  }
  private emptyReferrer(kind = 'CONSULTANT') { return { open: false, name: '', phone: '', landline: '', clinic: '', hospital_id: 0, kind }; }
  /** "+ Add …" at the end of the list, once the list for what is typed is in, so Enter never adds by mistake. */
  showAddReferrerOption() {
    return this.requiresReference() && this.patientEditable() && !this.bill.consultant_id && this.login.can('consultants:create')
      && this.consultantSearchOpen && this.referrersSearchedFor === `${this.referenceKind()}:${String(this.consultantQuery || '').trim()}`;
  }
  addReferrerLabel() {
    const q = String(this.consultantQuery || '').trim(), what = this.referenceLabel().toLowerCase();
    return q ? `Add ${what} “${q}”` : `Add a new ${what}`;
  }
  onAddReferrerOption(event: any) { if (event?.isUserInput) setTimeout(() => this.openConsultantModal()); }
  openConsultantModal() {
    const typed = String(this.consultantQuery || '').trim();
    this.editedReferrer = null;
    this.consultantModal = { ...this.emptyReferrer(this.referenceKind()), open: true, name: this.bill.consultant_id || ['No consultant', 'Self'].includes(typed) ? '' : typed };
    void this.loadInstitutions();
  }
  async editSelectedReferrer() {
    if (!this.patientEditable() || !this.bill.consultant_id) return;
    const rec = await window.limsApi.getConsultant?.(+this.bill.consultant_id);
    if (!rec?.id) { this.notify('Could not open this referrer.', 'error'); return; }
    this.editedReferrer = rec;
    await this.loadInstitutions();
    if (+rec.hospital_id && !this.institutions.some((h: any) => +h.id === +rec.hospital_id)) this.institutions = [{ id: +rec.hospital_id, name: rec.clinic }, ...this.institutions];
    this.consultantModal = { open: true, id: +rec.id, name: rec.name || '', phone: rec.phone || '', landline: rec.landline || '', clinic: rec.clinic || '', hospital_id: +rec.hospital_id || 0, kind: rec.kind || 'CONSULTANT' };
  }
  closeConsultantModal() { this.editedReferrer = null; this.institutionModal.open = false; this.consultantModal = this.emptyReferrer(); }
  private async loadInstitutions() {
    this.institutions = (await window.limsApi.searchConsultants?.({ kind: 'INSTITUTION', status: 'ACTIVE', page: 1, pageSize: 100 }))?.rows || [];
  }
  /** Saves and returns the stored record. Among equal names the newest of that type is the one just added. */
  private async storeReferrer(payload: any): Promise<any> {
    const same = (c: any) => String(c.name || '').trim().toLowerCase() === payload.name.toLowerCase() && String(c.kind || 'CONSULTANT') === payload.kind;
    const rows = await window.limsApi.saveConsultant(payload);
    if (payload.id) return { ...payload };
    let found = (Array.isArray(rows) ? rows : []).filter(same);
    if (!found.length) found = ((await window.limsApi.searchConsultants?.({ q: payload.name, kind: payload.kind, status: 'ACTIVE', page: 1, pageSize: 100 }))?.rows || []).filter(same);
    return found.sort((a: any, b: any) => +b.id - +a.id)[0];
  }
  async saveQuickConsultant() {
    const m = this.consultantModal, name = String(m.name || '').trim(), label = this.kindLabel(m.kind);
    if (!name) { this.notify(`${label} name is required.`, 'error'); return; }
    if (this.savingReferrer) return;
    this.savingReferrer = true;
    try {
      const doctor = m.kind === 'CONSULTANT', old = this.editedReferrer;
      const saved = await this.storeReferrer({
        id: m.id, name, kind: m.kind, phone: m.phone || '', landline: m.landline || '', hospital_id: doctor ? m.hospital_id || 0 : 0,
        clinic: !doctor ? '' : m.hospital_id ? this.institutions.find((h: any) => +h.id === +m.hospital_id)?.name || '' : m.clinic || '',
        email: old?.email || '', address: old?.address || '', active: 1, commission_model: old?.commission_model || 'HOSPITAL',
        default_commission_type: old?.default_commission_type || 'PERCENT', default_commission_value: +old?.default_commission_value || 0, default_commission_profile_id: old?.default_commission_profile_id || null
      });
      if (m.id) {
        if (+this.bill.consultant_id === +m.id) { this.consultantQuery = name; this.bill.consultant_name = name; }
        this.rememberConsultant(saved);
      } else if (saved) this.selectConsultantForBill(saved);
      this.closeConsultantModal();
      this.notify(m.id ? `${name} updated.` : `${name} added.`);
    } catch (e: any) { this.notify(plainError(e), 'error'); }
    finally { this.savingReferrer = false; }
  }
  async saveQuickInstitution() {
    const name = String(this.institutionModal.name || '').trim();
    if (!name) { this.notify('Institution name is required.', 'error'); return; }
    if (this.savingReferrer) return;
    this.savingReferrer = true;
    try {
      const saved = await this.storeReferrer({ name, kind: 'INSTITUTION', phone: this.institutionModal.phone || '', landline: this.institutionModal.landline || '', active: 1 });
      await this.loadInstitutions();
      if (saved) {
        if (!this.institutions.some((h: any) => +h.id === +saved.id)) this.institutions = [saved, ...this.institutions];
        this.consultantModal.hospital_id = +saved.id;
      }
      this.institutionModal.open = false;
    } catch (e: any) { this.notify(plainError(e), 'error'); }
    finally { this.savingReferrer = false; }
  }
  isPatientFieldRequired(key: string) { return this.patientRequiredFields.includes(key); }
  isBillingFieldRequired(key: string) { return this.billingRequiredFields.includes(key); }
  openCustomOption(kind: 'honorific' | 'relation') { this.customOptionModal = { open: true, kind, value: '' }; }
  closeCustomOption() { this.customOptionModal = { ...this.customOptionModal, open: false, value: '' }; }
  async saveCustomOption() {
    const value = this.customOptionModal.value.trim();
    if (!value) return;
    const kind = this.customOptionModal.kind;
    const key = kind === 'honorific' ? 'patient.honorifics' : 'patient.relationTypes';
    const fallback = kind === 'honorific' ? this.honorificOptions : this.relationOptions;
    const current = this.parseSettingList(this.settings[key], fallback);
    const next = Array.from(new Set([...current, value]));
    this.settings[key] = next.join(',');
    const saved = await window.limsApi.saveSettings(this.settings);
    this.settings = saved;
    if (kind === 'honorific') { this.honorificOptions = next; this.bill.patient.title = value; this.onHonorificChanged(); }
    else { this.relationOptions = next; this.bill.patient.relation_type = value; }
    this.closeCustomOption();
    this.notify(`${value} added to ${kind === 'honorific' ? 'honorifics' : 'relations'}.`);
  }
  customOptionTitle() { return this.customOptionModal.kind === 'honorific' ? 'Add honorific' : 'Add relation label'; }
  customOptionPlaceholder() { return this.customOptionModal.kind === 'honorific' ? 'Example: Baby of' : 'Example: Daughter of'; }
  billingValidationMessage(stepOnly = false) {
    const p = this.bill.patient || {};
    const missing: string[] = [];
    const checks: Record<string, [string, any]> = {
      title: ['Honorific', p.title], name: ['Patient name', p.name], dob: ['Date of birth', p.dob], age: ['Age', this.hasAgeEntered(p) ? 'ok' : ''],
      gender: ['Gender', p.gender], mobile: ['Mobile', p.mobile], email: ['Email', p.email], relation: ['Relation / guardian', p.relation_type],
      guardian: ['Parent / guardian name', p.guardian_name], address: ['Address', p.address], history: ['Clinical notes', p.history]
    };
    for (const key of this.patientRequiredFields) if (!String(checks[key]?.[1] ?? '').trim()) missing.push(checks[key]?.[0] || key);
    if (!stepOnly) {
      if (this.isBillingFieldRequired('consultant') && this.requiresReference() && !this.bill.consultant_id) missing.push('Consultant');
      if (this.isBillingFieldRequired('items') && !(this.bill.items || []).length) missing.push('At least one test/profile');
      if (this.isBillingFieldRequired('payment_mode') && !String(this.bill.payment_mode || '').trim()) missing.push('Payment mode');
      if (this.isBillingFieldRequired('notes') && !String(this.bill.notes || '').trim()) missing.push('Bill notes');
    }
    return missing.length ? `Required: ${missing.join(', ')}` : '';
  }

  /** Age 0 years (infants) is valid; do not treat falsy 0 as missing. */
  private hasAgeEntered(p: any): boolean {
    if (String(p?.age || '').trim()) return true;
    if (p?.age_value !== null && p?.age_value !== undefined && String(p.age_value).trim() !== '') return true;
    if (p?.age_years !== null && p?.age_years !== undefined && String(p.age_years).trim() !== '') return true;
    if (p?.age_split && (Number(p.age_months || 0) > 0 || Number(p.age_days || 0) > 0)) return true;
    return false;
  }

  emptyBill() {
    return { patient: { age_unit: 'YEARS', age_split: false }, referrer_type: 'Walk-in', consultant_id: null, doctor_id: null, items: [], receipts: [], discount_type: 'VALUE', discount_value: 0, round_mode: 'NONE', paid: 0, cash_received: 0, payment_mode: 'Cash', status: 'BILLED' };
  }
  matchesSearch(text: string, q: string) {
    if (!q) return true;
    const target = (text || '').toLowerCase();
    return q.split(/\s+/).filter(Boolean).every(part => target.includes(part));
  }
  suggestionText(s: any) {
    return `${s.name || ''} ${s.display_name || ''} ${s.code || ''} ${s.search_keywords || ''} ${s.side_header || ''} ${s.department_name || ''} ${s.unit_name || ''} ${s.meta || ''} ${(s.tests || []).map((x: any) => x.test_name || '').join(' ')}`.toLowerCase();
  }
  acronym(text: string) {
    return String(text || '').split(/[^a-zA-Z0-9]+/).filter(Boolean).map(x => x[0]).join('').toLowerCase();
  }
  recentScore(key: string, recentKeys: string[]) {
    const idx = recentKeys.indexOf(key);
    return idx >= 0 ? 120 - idx * 8 : 0;
  }
  defaultPopularityScore(s: any) {
    const name = String(s.display_name || s.name || '').toLowerCase();
    const order = +s.billing_order || +s.report_order || +s.priority || 999999;
    let score = 80 - Math.min(70, Math.floor(order / 100));
    if (s.itemType === 'PROFILE') score += 20;
    if (s.department_name && String(s.department_name).toLowerCase() !== 'mixed') score += 8;
    if (/complete blood|cbc|renal|rft|liver|lft|thyroid|lipid|sugar|glucose/.test(name)) score += 25;
    return score;
  }
  searchScore(s: any, q: string, recentKeys: string[]) {
    const text = this.suggestionText(s);
    const name = String(s.display_name || s.name || '').toLowerCase();
    const code = String(s.code || '').toLowerCase();
    const acro = this.acronym(s.display_name || s.name);
    const parts = q.split(/\s+/).filter(Boolean);
    let score = this.recentScore(s.key, recentKeys) + this.defaultPopularityScore(s);
    const keyword = String(s.search_keywords || '').toLowerCase();
    if (code === q) score += 420;
    if (name === q || acro === q) score += 340;
    if (code.startsWith(q)) score += 260;
    if (name.startsWith(q)) score += 220;
    if (keyword.split(/[,;\s]+/).includes(q)) score += 190;
    if (name.includes(q) || code.includes(q) || acro.includes(q) || keyword.includes(q)) score += 120;
    const allPartsMatch = parts.every(part => text.includes(part) || acro.includes(part));
    if (!allPartsMatch) return 0;
    score += parts.reduce((sum, part) => sum + (code === part ? 160 : code.startsWith(part) ? 110 : name.startsWith(part) ? 80 : keyword.includes(part) ? 70 : acro.includes(part) ? 60 : text.includes(part) ? 35 : 0), 0);
    return score;
  }
  reasonForSuggestion(s: any, q: string, recentKeys: string[]) {
    if (this.recentScore(s.key, recentKeys)) return 'Recent';
    if (String(s.code || '').toLowerCase().includes(q) || this.acronym(s.name).includes(q)) return 'Code match';
    if (String(s.display_name || s.name || '').toLowerCase().includes(q)) return 'Name match';
    return 'Smart match';
  }

  onPatientAutocompleteSelection(event: any, p: any) {
    if (event?.isUserInput && p) this.selectPatientForBill(p);
  }

  normalizeMobile(value: any) { return String(value || '').replace(/\D+/g, ''); }

  toSuggestion(type: 'TEST' | 'PROFILE', x: any) {
    const meta = type === 'PROFILE'
      ? `${x.tests?.length || 0} tests · ${x.code || x.side_header || 'Profile'}`
      : `${x.code || 'Test'} · ${x.department_name || 'General'}${x.unit_name ? ' · ' + x.unit_name : ''}`;
    return {
      ...x,
      key: `${type}:${x.id}`,
      itemType: type,
      typeLabel: type === 'PROFILE' ? 'Profile' : 'Test',
      shortName: this.shortName(x.display_name || x.name),
      meta
    };
  }

  shortName(name: string) {
    const text = String(name || '').trim();
    return text.length > 18 ? text.slice(0, 17) + '…' : text;
  }

  addFirstMatch() {
    if (!this.hasBillSearch()) return;
    const first = this.billItemAutocompleteSuggestions()[0];
    if (first) {
      this.addSuggestedBillItem(first);
    }
  }

  addFirstMatchFromPointer(event: Event) {
    this.swallowPickerEvent(event);
    this.addPendingBillItems();
  }

  selectSuggestedItem(event: Event, s: any) {
    this.swallowPickerEvent(event);
    this.addSuggestedItem(s);
  }

  private swallowPickerEvent(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    const anyEvent = event as any;
    if (typeof anyEvent.stopImmediatePropagation === 'function') anyEvent.stopImmediatePropagation();
  }

  scheduleCommissionPreview() {
    if (this.commissionPreviewTimer) clearTimeout(this.commissionPreviewTimer);
    this.commissionPreviewTimer = setTimeout(() => this.refreshCommissionPreview(), 180);
  }

  async refreshCommissionPreview() {
    if (!window.limsApi.calculateCommission || !(this.bill.items || []).length) return;
    const seq = ++this.commissionPreviewSeq;
    const itemsSnapshot = [...this.bill.items];
    try {
      const result = await window.limsApi.calculateCommission({ consultant_id: this.bill.consultant_id, items: itemsSnapshot });
      if (seq !== this.commissionPreviewSeq) return;
      if (result?.items?.length === itemsSnapshot.length && this.bill.items.length === itemsSnapshot.length) {
        const resultByKey = new Map(result.items.map((item: any, idx: number) => [this.trackSelectedBillItem(idx, itemsSnapshot[idx]), item]));
        this.bill.items = this.bill.items.map((item: any, idx: number) => {
          const r: any = resultByKey.get(this.trackSelectedBillItem(idx, item));
          if (!r) return item;
          const { running_cost, extra_deduction, commission_amount, profit_amount, commission_profile_name, commission_rule_source } = r;
          return { ...item, running_cost, extra_deduction, commission_amount, profit_amount, commission_profile_name, commission_rule_source };
        });
      }
    } catch { /* commission preview is best-effort; backend recalculates on save */ }
  }

  addSuggestedItem(s: any) {
    if (!s) return;
    this.addItem(s.itemType, s, false);
    this.rememberRecent(s.key);
    this.scheduleCommissionPreview();
    this.billSearch = '';
    this.searchOpen = false;
    this.rebuildBillItemCaches();
  }

  addItem(type: string, x: any, refreshPreview = true) {
    void this.addItemAsync(type, x, refreshPreview);
  }

  private async addItemAsync(type: string, x: any, refreshPreview = true) {
    if (this.bill.items.some((i: any) => i.item_type === type && +i.item_id === +x.id)) return;
    const bill = this.bill;
    const masterPrice = +x.price || 0;
    const cid = Number(this.bill?.consultant_id || 0);
    if (cid) await this.ensureConsultantRates(cid);
    if (this.bill !== bill) return;
    if (this.bill.items.some((i: any) => i.item_type === type && +i.item_id === +x.id)) return;
    const resolved = this.resolveItemPrice(type, x.id, masterPrice);
    const item = {
      item_type: type,
      item_id: x.id,
      name: x.display_name || x.name,
      price: resolved.price,
      base_rate: resolved.price,
      mrp: resolved.price,
      cpt: resolved.cpt || '',
      _master_price: masterPrice,
      quantity: 1,
      discount_type: 'VALUE',
      discount_value: 0,
      priority: +(x.billing_order || x.report_order || x.priority) || 0,
      side_header: x.side_header || '',
      department_name: x.department_name || '',
      running_cost: +x.running_cost || 0,
      extra_deduction: 0,
      commission_amount: 0,
      profit_amount: 0,
      commission_profile_name: '',
      commission_rule_source: ''
    };
    this.bill.items = [...this.bill.items, item];
    this.sortBillItemsAlphabetically();
    this.rebuildBillItemCaches();
    if (refreshPreview) this.scheduleCommissionPreview();
  }

  private rateKey(type: string, id: number) {
    return `${String(type || '').toUpperCase()}:${Number(id || 0)}`;
  }

  private ensureConsultantRates(consultantId: number, force = false): Promise<void> {
    const id = Number(consultantId || 0);
    if (!id) return Promise.resolve();
    if (!force && this.consultantRatesCache.has(id)) return Promise.resolve();
    if (!force) {
      const inflight = this.consultantRatesLoading.get(id);
      if (inflight) return inflight;
    }
    const load = (async () => {
      try {
        const rows = await window.limsApi.listConsultantItemRates?.(id) || [];
        const map = new Map<string, { selling_rate: number | null; cpt: string }>();
        for (const r of rows) {
          map.set(this.rateKey(r.item_type, r.item_id), {
            selling_rate: r.selling_rate === null || r.selling_rate === undefined ? null : +r.selling_rate,
            cpt: String(r.cpt || '')
          });
        }
        this.consultantRatesCache.set(id, map);
      } catch {
        this.consultantRatesCache.set(id, new Map());
      } finally {
        this.consultantRatesLoading.delete(id);
      }
    })();
    this.consultantRatesLoading.set(id, load);
    return load;
  }

  resolveItemPrice(type: string, itemId: number, masterPrice: number): { price: number; cpt: string } {
    return this.resolveItemPriceForConsultant(Number(this.bill?.consultant_id || 0), type, itemId, masterPrice);
  }

  private resolveItemPriceForConsultant(consultantId: number, type: string, itemId: number, masterPrice: number): { price: number; cpt: string } {
    const cid = Number(consultantId || 0);
    if (!cid) return { price: masterPrice, cpt: '' };
    const map = this.consultantRatesCache.get(cid);
    if (!map?.size) return { price: masterPrice, cpt: '' };
    const exact = map.get(this.rateKey(type, itemId));
    if (exact && exact.selling_rate !== null && exact.selling_rate !== undefined) {
      return { price: Math.max(0, +exact.selling_rate || 0), cpt: exact.cpt || '' };
    }
    // Same display name, different catalog id (duplicate masters).
    const targetName = this.catalogItemName(type, itemId);
    if (!targetName) {
      if (exact) return { price: masterPrice, cpt: exact.cpt || '' };
      return { price: masterPrice, cpt: '' };
    }
    const siblingRates: number[] = [];
    let siblingCpt = '';
    for (const [key, row] of map.entries()) {
      if (!key.startsWith(`${String(type || '').toUpperCase()}:`)) continue;
      if (row.selling_rate === null || row.selling_rate === undefined) continue;
      const otherId = Number(key.split(':')[1] || 0);
      if (!otherId || +otherId === +itemId) continue;
      if (this.catalogItemName(type, otherId) !== targetName) continue;
      siblingRates.push(Math.max(0, +row.selling_rate || 0));
      if (!siblingCpt && row.cpt) siblingCpt = row.cpt;
    }
    if (siblingRates.length) {
      const first = siblingRates[0];
      if (siblingRates.every(r => Math.abs(r - first) < 0.009)) {
        return { price: first, cpt: siblingCpt || exact?.cpt || '' };
      }
    }
    return { price: masterPrice, cpt: exact?.cpt || '' };
  }

  private catalogItemName(type: string, itemId: number): string {
    const norm = (s: any) => String(s || '').trim().toLowerCase();
    const key = `${String(type).toUpperCase()}:${Number(itemId || 0)}`;
    const cached = this.catalogByKey.get(key);
    if (cached) return norm(cached?.display_name || cached?.name);
    if (String(type).toUpperCase() === 'PROFILE') {
      const p = this.profiles.find((x: any) => +x.id === +itemId);
      return norm(p?.display_name || p?.name);
    }
    const t = this.tests.find((x: any) => +x.id === +itemId);
    return norm(t?.display_name || t?.name);
  }

  private masterPriceForItem(type: string, itemId: number): number {
    const key = `${String(type).toUpperCase()}:${Number(itemId || 0)}`;
    const cached = this.catalogByKey.get(key);
    if (cached) return +(cached?.price || 0);
    if (String(type).toUpperCase() === 'PROFILE') {
      const p = this.profiles.find((x: any) => +x.id === +itemId);
      return +(p?.price || 0);
    }
    const t = this.tests.find((x: any) => +x.id === +itemId);
    return +(t?.price || 0);
  }

  private async onBillConsultantChanged(prevId: number | null, nextId: number | null) {
    if (nextId) await this.ensureConsultantRates(nextId, true);
    if (!this.bill?.items?.length) {
      this.lastConsultantIdForRates = nextId;
      return;
    }
    // Refresh prices only when line still matches previous default (master or prior consultant rate).
    this.bill.items = this.bill.items.map((i: any) => {
      if (this.editingBillId && !this.canEditBillItemRate?.(i)) return i;
      const master = i._master_price !== undefined ? +i._master_price : this.masterPriceForItem(i.item_type, i.item_id);
      const prevResolved = prevId
        ? this.resolveItemPriceForConsultant(prevId, i.item_type, i.item_id, master).price
        : master;
      const current = +i.price || 0;
      if (Math.abs(current - prevResolved) > 0.009) return i; // user-edited — keep
      const next = this.resolveItemPriceForConsultant(Number(nextId || 0), i.item_type, i.item_id, master);
      return {
        ...i,
        price: next.price,
        base_rate: next.price,
        mrp: next.price,
        cpt: next.cpt || i.cpt || '',
        _master_price: master
      };
    });
    this.lastConsultantIdForRates = nextId;
    this.rebuildBillItemCaches();
  }
  clearBillItems() { this.bill.items = []; this.rebuildBillItemCaches(); this.scheduleCommissionPreview(); }

  private loadRecentKeys() {
    try { return JSON.parse(localStorage.getItem('lims-recent-bill-items') || '[]') as string[]; }
    catch { return []; }
  }
  private rememberRecent(key: string) {
    const next = [key, ...this.loadRecentKeys().filter(x => x !== key)].slice(0, 12);
    localStorage.setItem('lims-recent-bill-items', JSON.stringify(next));
  }

  itemGross(i: any) { return (+i.price || 0) * (+i.quantity || 1); }
  itemDiscount(i: any) {
    const gross = this.itemGross(i);
    const v = Math.max(0, +i.discount_value || 0);
    const raw = Math.min(gross, i.discount_type === 'PERCENT' ? gross * v / 100 : v);
    return +raw.toFixed(2);
  }
  lineTotal(i: any) { return +(Math.max(0, this.itemGross(i) - this.itemDiscount(i))).toFixed(2); }
  itemRunningCost(i:any) { return +(+i.running_cost || +i.runningCost || 0).toFixed(2); }
  itemExtraDeduction(i:any) { return +(+i.extra_deduction || 0).toFixed(2); }
  itemCommission(i:any) { return +(+i.commission_amount || 0).toFixed(2); }
  itemProfit(i:any) { return +((+i.profit_amount || (this.lineTotal(i) - this.itemRunningCost(i) - this.itemExtraDeduction(i) - this.itemCommission(i)))).toFixed(2); }
  runningCostTotal() { return +this.bill.items.reduce((s:number,i:any)=>s+this.itemRunningCost(i),0).toFixed(2); }
  extraDeductionTotal() { return +this.bill.items.reduce((s:number,i:any)=>s+this.itemExtraDeduction(i),0).toFixed(2); }
  commissionTotal() { return +this.bill.items.reduce((s:number,i:any)=>s+this.itemCommission(i),0).toFixed(2); }
  profitTotal() { return +this.bill.items.reduce((s:number,i:any)=>s+this.itemProfit(i),0).toFixed(2); }
  billSubTotal() { return +this.bill.items.reduce((s: number, i: any) => s + this.itemGross(i), 0).toFixed(2); }
  itemDiscountTotal() { return +this.bill.items.reduce((s: number, i: any) => s + this.itemDiscount(i), 0).toFixed(2); }
  itemNetTotal() { return +this.bill.items.reduce((s: number, i: any) => s + this.lineTotal(i), 0).toFixed(2); }
  finalDiscountAmount() { const base = this.itemNetTotal(); const v = Math.max(0, +this.bill.discount_value || 0); return +Math.min(base, this.bill.discount_type === 'PERCENT' ? base * v / 100 : v).toFixed(2); }
  totalBeforeRound() { return +Math.max(0, this.itemNetTotal() - this.finalDiscountAmount()).toFixed(2); }
  billTotal() { const before = this.totalBeforeRound(); const mode = this.bill.round_mode; const total = mode === 'NEAREST' ? Math.round(before) : mode === 'UP' ? Math.ceil(before) : mode === 'DOWN' ? Math.floor(before) : before; return +total.toFixed(2); }
  roundOff() { return +(this.billTotal() - this.totalBeforeRound()).toFixed(2); }
  existingReceiptTotal() { return +(this.bill.receipts || []).reduce((sum: number, r: any) => sum + (+r.amount || 0), 0).toFixed(2); }
  receiptDueOnly() { return +Math.max(0, this.billTotal() - this.existingReceiptTotal()).toFixed(2); }
  receiptExcess() { return +Math.max(0, this.existingReceiptTotal() - this.billTotal()).toFixed(2); }
  remainingBeforeCurrentPayment() { return this.receiptDueOnly(); }
  paidAmount() {
    const remaining = this.remainingBeforeCurrentPayment();
    const raw = this.bill.payment_mode === 'Cash' && (+this.bill.cash_received || 0) > 0 ? +this.bill.cash_received || 0 : +this.bill.paid || 0;
    return +Math.min(Math.max(0, raw), remaining).toFixed(2);
  }
  totalPaidPreview() { return +Math.min(this.billTotal(), this.existingReceiptTotal() + this.paidAmount()).toFixed(2); }
  billDue() { return +Math.max(0, this.billTotal() - this.totalPaidPreview()).toFixed(2); }
  cashReturn() { return this.bill.payment_mode === 'Cash' ? +Math.max(0, (+this.bill.cash_received || 0) - this.paidAmount()).toFixed(2) : 0; }
  paymentStatus() { const paid = this.totalPaidPreview(); const total = this.billTotal(); return paid <= 0 ? 'Pending' : paid < total ? 'Partial paid' : 'Paid'; }
  paymentStatusNow() { if (this.isCancelledBill()) return 'Cancelled'; const paid = this.existingReceiptTotal(); const total = this.billTotal(); return paid <= 0 ? 'Pending' : paid < total ? 'Partial paid' : paid > total ? 'Excess paid' : 'Paid'; }
  billNoPaymentClass() {
    const status = this.paymentStatusNow().toLowerCase();
    if (status.includes('cancel')) return 'pay-cancelled';
    if (status.includes('excess')) return 'pay-excess';
    if (status.includes('partial')) return 'pay-partial';
    if (status === 'paid') return 'pay-paid';
    return 'pay-pending';
  }

  displayPatientName(p: any) {
    const name = [p?.title, p?.name].filter(Boolean).join(' ').trim();
    if (!this.patientFieldsCapsEnabled() || !name) return name;
    return name.toUpperCase();
  }

  patientSearchLabel(p: any) {
    if (!p) return '';
    if (typeof p === 'string') return p;
    const name = this.displayPatientName(p) || String(p.name || p.patient_name || '').trim();
    const no = String(p.patient_no || '').trim();
    const mobile = String(p.mobile || '').trim();
    const parts = [no, name].filter(Boolean).join(' - ');
    return mobile ? `${parts}${parts ? ' · ' : ''}${mobile}` : parts;
  }

  displayPatientSearchOption = (value: any) => this.patientSearchLabel(value);

  normalizePatient(p: any) {
    const age_split = p?.age_split === undefined ? false : !!p.age_split;
    const unit = String(p?.age_unit || this.parseAgeUnit(p?.age)).toUpperCase(), count = Math.floor(+(p?.age_value ?? this.parseAgeValue(p?.age)) || 0);
    if (!age_split && unit !== 'YEARS' && count) {
      // Ages kept as "6 months" or "10 days" show as years, months and days, never as that many years.
      const days = unit === 'WEEKS' ? count * 7 : unit === 'DAYS' ? count : 0, months = unit === 'MONTHS' ? count : days > 31 ? Math.floor(days / 30) : 0;
      return { ...p, age_split: true, age_unit: 'YEARS', age_value: Math.floor(months / 12), age_years: Math.floor(months / 12), age_months: months % 12, age_days: days > 31 ? days % 30 : days };
    }
    const base = {
      ...p,
      age_unit: p?.age_unit || this.parseAgeUnit(p?.age) || 'YEARS',
      age_value: p?.age_value ?? this.parseAgeValue(p?.age),
      age_split
    };
    const parts = p?.dob
      ? this.agePartsFromDob(p.dob)
      : this.parseSplitAgeParts(p?.age);
    base.age_years = p?.age_years ?? parts.years ?? (base.age_unit === 'YEARS' ? base.age_value : 0) ?? 0;
    base.age_months = p?.age_months ?? parts.months ?? 0;
    base.age_days = p?.age_days ?? parts.days ?? 0;
    if (age_split) {
      base.age_value = Number(base.age_years || 0);
      base.age_unit = 'YEARS';
    }
    return base;
  }
  parseAgeValue(age: any) { const m = String(age || '').match(/\d+/); return m ? Number(m[0]) : ''; }
  parseAgeUnit(age: any) {
    const text = String(age || '').toLowerCase();
    if (text.includes('week') || text.includes('wk')) return 'WEEKS';
    if (text.includes('day') || text.endsWith('d')) return 'DAYS';
    if (text.includes('month') || text.includes('mts') || text.endsWith('m')) return 'MONTHS';
    return 'YEARS';
  }
  parseSplitAgeParts(age: any) {
    const text = String(age || '').toLowerCase();
    const years = Number((text.match(/(\d+)\s*y/) || [])[1] || 0);
    const months = Number((text.match(/(\d+)\s*m/) || [])[1] || 0);
    const days = Number((text.match(/(\d+)\s*d/) || [])[1] || 0);
    if (years || months || days) return { years, months, days };
    const only = Number((text.match(/\d+/) || [])[0] || 0);
    return { years: only, months: 0, days: 0 };
  }
  ageUnitLabel(unit: string, value: number) {
    const u = unit === 'DAYS' ? 'day' : unit === 'WEEKS' ? 'week' : unit === 'MONTHS' ? 'month' : 'year';
    return `${u}${Number(value) === 1 ? '' : 's'}`;
  }
  agePartsFromDob(dobValue?: string) {
    if (!dobValue) return { years: 0, months: 0, weeks: 0, days: 0, totalDays: 0 };
    const dob = new Date(dobValue + 'T00:00:00');
    const today = new Date();
    if (Number.isNaN(dob.getTime()) || dob > today) return { years: 0, months: 0, weeks: 0, days: 0, totalDays: 0 };
    let years = today.getFullYear() - dob.getFullYear();
    let months = today.getMonth() - dob.getMonth();
    let days = today.getDate() - dob.getDate();
    if (days < 0) { months--; const prevMonthDays = new Date(today.getFullYear(), today.getMonth(), 0).getDate(); days += prevMonthDays; }
    if (months < 0) { years--; months += 12; }
    const totalDays = Math.max(0, Math.floor((today.getTime() - dob.getTime()) / 86400000));
    return { years: Math.max(0, years), months: Math.max(0, months), weeks: Math.floor(totalDays / 7), days: Math.max(0, days), totalDays };
  }
  /** Numeric-only age fields: digits only (no letters / signs / decimals). */
  blockNonNumericAge(event: KeyboardEvent) {
    const allow = ['Backspace', 'Delete', 'Tab', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (allow.includes(event.key)) return;
    if (event.ctrlKey || event.metaKey) return;
    if (!/^\d$/.test(event.key)) event.preventDefault();
  }
  /** Strip non-digits while typing; keep empty string so the field stays editable. */
  private digitsOnlyWhileTyping(value: any): string {
    return String(value ?? '').replace(/\D/g, '');
  }
  private clampInt(value: any, min: number, max: number): number {
    const digits = String(value ?? '').replace(/\D/g, '');
    if (digits === '') return 0;
    return Math.min(max, Math.max(min, parseInt(digits, 10) || 0));
  }
  currentAgeParts() {
    if (this.bill.patient?.age_split) {
      return {
        years: this.clampInt(this.bill.patient.age_years ?? this.bill.patient.age_value, 0, 150),
        months: this.clampInt(this.bill.patient.age_months, 0, 11),
        days: this.clampInt(this.bill.patient.age_days, 0, 31),
        weeks: 0,
        totalDays: 0
      };
    }
    const years = this.clampInt(this.bill.patient?.age_value, 0, 150);
    return { years, months: 0, days: 0, weeks: 0, totalDays: 0 };
  }
  formatAgeFromParts(parts: any, split = !!this.bill.patient?.age_split) {
    const years = Math.max(0, Number(parts?.years || 0) || 0);
    const months = Math.max(0, Number(parts?.months || 0) || 0);
    const days = Math.max(0, Number(parts?.days || 0) || 0);
    if (!split) {
      return `${years} ${this.ageUnitLabel('YEARS', years)}`;
    }
    const bits: string[] = [];
    if (years > 0) bits.push(`${years} ${this.ageUnitLabel('YEARS', years)}`);
    if (months > 0) bits.push(`${months} ${this.ageUnitLabel('MONTHS', months)}`);
    if (days > 0) bits.push(`${days} ${this.ageUnitLabel('DAYS', days)}`);
    if (!bits.length) return years === 0 && months === 0 && days === 0 ? `0 ${this.ageUnitLabel('YEARS', 0)}` : '';
    return bits.join(' ');
  }
  formattedAgeDisplay() {
    if (this.bill.patient?.age_split) {
      if (this.bill.patient?.dob) return this.formatAgeFromParts(this.agePartsFromDob(this.bill.patient.dob), true);
      return this.formatAgeFromParts(this.currentAgeParts(), true);
    }
    if (this.bill.patient?.dob) {
      const parts = this.agePartsFromDob(this.bill.patient.dob);
      return this.formatAgeFromParts({ years: parts.years, months: 0, days: 0 }, false);
    }
    const years = this.clampInt(this.bill.patient?.age_value, 0, 150);
    return years || years === 0 ? this.formatAgeFromParts({ years, months: 0, days: 0 }, false) : '';
  }
  /** No age typed. Blank stays blank; it is not 0 years. */
  private ageBlank(p: any) {
    return (p?.age_split ? [p.age_years, p.age_months, p.age_days] : [p?.age_value]).every(v => String(v ?? '').trim() === '');
  }
  syncAgeText() {
    const p = this.bill.patient || {};
    if (this.ageBlank(p)) return;
    if (p.age_split) {
      const parts = this.currentAgeParts();
      p.age_years = parts.years;
      p.age_months = parts.months;
      p.age_days = parts.days;
      p.age_value = parts.years;
      p.age_unit = 'YEARS';
    } else {
      p.age_value = this.clampInt(p.age_value, 0, 150);
      p.age_unit = 'YEARS';
      p.age_years = p.age_value;
      p.age_months = 0;
      p.age_days = 0;
    }
    p.age = this.formattedAgeDisplay();
  }
  patientAgeLabel(p: any): string {
    if (!p) return '';
    const stored = String(p.age || '').trim();
    const split = p.age_split === undefined ? false : !!p.age_split;
    if (stored && /month|day|week/i.test(stored)) return stored;
    if (split && p.dob) return this.formatAgeFromParts(this.agePartsFromDob(p.dob), true);
    if (stored && !/^0\s*years?$/i.test(stored)) return stored;
    if (split) {
      return this.formatAgeFromParts({
        years: Number(p.age_years ?? p.age_value ?? 0) || 0,
        months: Number(p.age_months || 0) || 0,
        days: Number(p.age_days || 0) || 0
      }, true);
    }
    const value = p.age_value;
    if (value !== '' && value !== undefined && value !== null && Number.isFinite(+value)) {
      return `${+value} ${this.ageUnitLabel('YEARS', +value)}`;
    }
    return stored;
  }
  updateAgeFromDob() {
    const dobValue = this.bill.patient?.dob;
    if (!dobValue) return;
    const parts = this.agePartsFromDob(dobValue);
    this.bill.patient.age_years = parts.years;
    this.bill.patient.age_months = parts.months;
    this.bill.patient.age_days = parts.days;
    this.bill.patient.age_value = parts.years;
    this.bill.patient.age_unit = 'YEARS';
    this.syncAgeText();
  }
  updateDobFromAge() {
    const split = !!this.bill.patient?.age_split;
    const parts = split ? this.currentAgeParts() : { years: this.clampInt(this.bill.patient?.age_value, 0, 150), months: 0, days: 0 };
    if (!parts.years && !parts.months && !parts.days) {
      this.syncAgeText();
      return;
    }
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setFullYear(d.getFullYear() - parts.years);
    d.setMonth(d.getMonth() - parts.months);
    d.setDate(d.getDate() - parts.days);
    // A date of birth that already gives this age is the real one: keep it.
    const known = this.bill.patient.dob ? this.agePartsFromDob(this.bill.patient.dob) : null;
    if (known && known.years === parts.years && (!split || (known.months === parts.months && known.days === parts.days))) { this.syncAgeText(); return; }
    this.bill.patient.dob = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // Re-normalize parts from the computed DOB so months/days stay calendar-accurate.
    const normalized = this.agePartsFromDob(this.bill.patient.dob);
    this.bill.patient.age_years = normalized.years;
    this.bill.patient.age_months = normalized.months;
    this.bill.patient.age_days = normalized.days;
    this.bill.patient.age_value = split ? normalized.years : parts.years;
    this.bill.patient.age_unit = 'YEARS';
    this.syncAgeText();
  }
  onSplitAgeInput(field: 'age_years' | 'age_months' | 'age_days') {
    this.ageTyped = true;
    if (field === 'age_years') this.bill.patient.age_years = this.digitsOnlyWhileTyping(this.bill.patient.age_years);
    if (field === 'age_months') this.bill.patient.age_months = this.digitsOnlyWhileTyping(this.bill.patient.age_months);
    if (field === 'age_days') this.bill.patient.age_days = this.digitsOnlyWhileTyping(this.bill.patient.age_days);
    this.bill.patient.age_value = this.digitsOnlyWhileTyping(this.bill.patient.age_years);
    this.bill.patient.age_unit = 'YEARS';
    // Do not clamp/rewrite fields while typing — keep empty editable until blur.
    this.bill.patient.age = this.ageBlank(this.bill.patient) ? '' : this.formatAgeFromParts({
      years: this.clampInt(this.bill.patient.age_years, 0, 150),
      months: this.clampInt(this.bill.patient.age_months, 0, 11),
      days: this.clampInt(this.bill.patient.age_days, 0, 31)
    }, true);
  }
  onYearsOnlyAgeInput() {
    this.ageTyped = true;
    this.bill.patient.age_value = this.digitsOnlyWhileTyping(this.bill.patient.age_value);
    this.bill.patient.age_years = this.bill.patient.age_value;
    this.bill.patient.age_months = 0;
    this.bill.patient.age_days = 0;
    this.bill.patient.age_unit = 'YEARS';
    this.bill.patient.age = this.ageBlank(this.bill.patient) ? '' : this.formatAgeFromParts({
      years: this.clampInt(this.bill.patient.age_value, 0, 150),
      months: 0,
      days: 0
    }, false);
  }
  /** Clamp + sync DOB after the user typed an age. Only passing through the box changes nothing. */
  commitAgeFromFields() {
    if (!this.ageTyped) return;
    this.ageTyped = false;
    if (this.ageBlank(this.bill.patient)) return;
    if (this.bill.patient?.age_split) {
      this.bill.patient.age_years = this.clampInt(this.bill.patient.age_years, 0, 150);
      this.bill.patient.age_months = this.clampInt(this.bill.patient.age_months, 0, 11);
      this.bill.patient.age_days = this.clampInt(this.bill.patient.age_days, 0, 31);
      this.bill.patient.age_value = this.bill.patient.age_years;
    } else {
      this.bill.patient.age_value = this.clampInt(this.bill.patient.age_value, 0, 150);
      this.bill.patient.age_years = this.bill.patient.age_value;
      this.bill.patient.age_months = 0;
      this.bill.patient.age_days = 0;
    }
    this.bill.patient.age_unit = 'YEARS';
    this.updateDobFromAge();
  }
  onAgeSplitToggle() {
    if (this.bill.patient.age_split) {
      if (this.bill.patient.dob) this.updateAgeFromDob();
      else {
        this.bill.patient.age_years = this.clampInt(this.bill.patient.age_value ?? this.bill.patient.age_years, 0, 150);
        this.bill.patient.age_months = this.clampInt(this.bill.patient.age_months, 0, 11);
        this.bill.patient.age_days = this.clampInt(this.bill.patient.age_days, 0, 31);
        this.updateDobFromAge();
      }
    } else {
      if (this.bill.patient.dob) {
        const parts = this.agePartsFromDob(this.bill.patient.dob);
        this.bill.patient.age_value = parts.years;
      } else {
        this.bill.patient.age_value = this.clampInt(this.bill.patient.age_years ?? this.bill.patient.age_value, 0, 150);
      }
      this.bill.patient.age_unit = 'YEARS';
      this.bill.patient.age_months = 0;
      this.bill.patient.age_days = 0;
      this.bill.patient.age_years = this.bill.patient.age_value;
      this.updateDobFromAge();
    }
    this.syncAgeText();
  }
  inferGenderFromHonorific(title: string) {
    const h = String(title || '').toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
    if (!h) return '';
    // Exact tokens only — never use short includes like "mr" inside "mrs".
    const exact: Record<string, string> = {
      mr: 'Male', master: 'Male', sir: 'Male', 'baby boy': 'Male', boy: 'Male', son: 'Male',
      mrs: 'Female', ms: 'Female', miss: 'Female', kumari: 'Female', 'baby girl': 'Female',
      girl: 'Female', daughter: 'Female', madam: 'Female',
      mx: 'Other'
    };
    if (exact[h]) return exact[h];
    if (/\bbaby\s*girl\b|\bgirl\b|\bdaughter\b|\bwoman\b|\bfemale\b/.test(h)) return 'Female';
    if (/\bbaby\s*boy\b|\bboy\b|\bson\b|\bmale\b|\bman\b/.test(h)) return 'Male';
    return '';
  }
  onHonorificChanged() {
    // Keep selected option casing so the control does not go blank under fields-caps.
    this.bill.patient.title = this.matchSelectOption(this.bill.patient?.title, this.honorificOptions);
    const h = String(this.bill.patient?.title || '').toLowerCase().replace(/\./g, '').trim();
    const gender = this.inferGenderFromHonorific(this.bill.patient?.title);
    if (gender) this.bill.patient.gender = gender;
    if (h.includes('baby') || h.includes('child') || h === 'master' || h === 'kumari') {
      if (!this.bill.patient.relation_type) this.bill.patient.relation_type = h.includes('girl') ? 'Daughter of' : h.includes('boy') ? 'Son of' : 'Baby of';
      this.bill.patient.age_split = true;
      this.bill.patient.age_unit = 'YEARS';
      this.syncAgeText();
    }
    this.applyPatientFieldsCapsUi();
  }
  patientInitials() { const name = String(this.bill.patient?.name || '').trim(); return name ? name.split(/\s+/).slice(0,2).map(x => x[0]).join('').toUpperCase() : 'P'; }
  patientRelationLine() { return [this.bill.patient?.relation_type, this.bill.patient?.guardian_name].filter(Boolean).join(' '); }
  displayDob() { const v = this.bill.patient?.dob; if (!v) return ''; const [y,m,d] = String(v).split('-'); return d && m && y ? `${d}-${m}-${y}` : v; }

  formatIstDateTime(value: any) {
    if (!value) return 'Not available';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true
    }).format(d).replace(',', '');
  }
  selectedConsultantName() {
    const id = Number(this.bill?.consultant_id || 0);
    if (!id) return '';
    const cached = this.consultants.find((c: any) => Number(c.id) === id)
      || this.consultantResults().find((c: any) => Number(c.id) === id);
    return cached?.name || this.bill?.consultant_name || '';
  }

  absValue(value: any) { return Math.abs(Number(value || 0)); }

  referenceSummary() {
    if (this.isWalkInRegistration()) return 'Self';
    return this.selectedConsultantName() || String(this.consultantQuery || '').trim() || '-';
  }

  referralNameSummary() {
    return this.referenceSummary();
  }

  referralIdSummary() {
    if (this.isWalkInRegistration()) return '-';
    return this.bill?.consultant_id ? `REF${this.bill.consultant_id}` : '-';
  }
  isCancelledBill() { return String((this.lastBill()?.status || this.bill?.status || '')).toUpperCase() === 'CANCELLED'; }
  cancelledDetails() { const b:any = this.lastBill() || this.bill || {}; const parts = []; if (b.cancelled_at) parts.push(`Cancelled: ${DateTimeSettingsService.dateTime(b.cancelled_at)}`); if (b.cancel_reason) parts.push(`Reason: ${b.cancel_reason}`); if (+b.refund_amount > 0) parts.push(`Refund: ₹${b.refund_amount} ${b.refund_mode || ''}`); return parts.join(' · '); }

  isQuickReportingEnabled() {
    return String(this.settings['quickReporting.enabled'] || 'false').toLowerCase() === 'true';
  }
  private billingEditSettingOn(key: string) {
    return String(this.settings[key] || 'false').toLowerCase() === 'true';
  }
  allowItemsAfterWorkflow() { return this.billingEditSettingOn('billing.edit.allowItemsAfterWorkflow'); }
  allowPatientAfterWorkflow() { return this.billingEditSettingOn('billing.edit.allowPatientAfterWorkflow'); }
  hasFinishedQuickItems() {
    const meta: any = this.lastBill() || {};
    if (+meta.has_finished_quick_items === 1) return true;
    return (this.bill?.items || []).some((i: any) => this.isBillItemFinished(i));
  }
  isBillItemFinished(item: any) {
    return +item?.quick_finished === 1 || item?.quick_finished === true;
  }
  /** Patient/registration/consultant fields (Quick Reporting unlock settings). */
  patientEditable() {
    if (this.isCancelledBill()) return false;
    if (!this.editingBillId) return true;
    if (!this.isQuickReportingEnabled()) return true;
    if (!this.hasFinishedQuickItems()) return true;
    return this.allowPatientAfterWorkflow();
  }
  /** Add / search / select new bill items. */
  canAddBillItems() {
    if (this.isCancelledBill()) return false;
    if (!this.editingBillId) return true;
    if (!this.isQuickReportingEnabled()) return true;
    if (!this.hasFinishedQuickItems()) return true;
    return this.allowItemsAfterWorkflow();
  }
  /** Per-line lock: finished quick items stay locked when unlock is enabled; otherwise all lines lock under default quick lock. */
  isBillItemLineLocked(item: any) {
    if (this.isCancelledBill()) return true;
    if (!this.editingBillId) return false;
    if (!this.isQuickReportingEnabled()) return false;
    if (!this.hasFinishedQuickItems()) return false;
    if (this.allowItemsAfterWorkflow()) return this.isBillItemFinished(item);
    return true;
  }
  /** Rate/discount can still be edited when the bill is fully unsettled (no receipts yet). */
  isBillFullyUnsettled() {
    if (this.isCancelledBill()) return false;
    const receipts = this.bill?.receipts || [];
    if (receipts.length > 0) return false;
    return this.existingReceiptTotal() <= 0;
  }
  /** Any receipt / part payment locks rate, line discount, and bill discount. */
  canEditBillPricing() {
    if (this.isCancelledBill()) return false;
    if (!this.editingBillId) return true;
    return this.isBillFullyUnsettled();
  }
  canEditBillItemRate(item: any) {
    if (!item) return false;
    return this.canEditBillPricing();
  }
  patientLockedBanner() {
    if (this.isCancelledBill() || this.patientEditable() || !this.editingBillId) return '';
    return 'Patient and consultant fields are locked because finished Quick Reporting items exist. Enable “Allow patient / consultant edits…” in Settings → Billing Config to unlock.';
  }

  private setBillDateEdit(value: any) {
    const m = DateTimeSettingsService.toInputDateTime(value).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    const hour24 = Number(m?.[2] || 0) % 24;
    this.billDateEdit = { date: m?.[1] || '', hour: hour24 % 12 || 12, minute: m?.[3] || '00', meridiem: hour24 >= 12 ? 'PM' : 'AM' };
    this.billDateChanged = false;
  }

  /** A new bill shows the running time until the user picks another one. */
  private showCurrentBillTime() {
    if (this.editingBillId || this.billDateChanged) return;
    const now = DateTimeSettingsService.nowInputValue();
    if (now.slice(0, 16) !== this.billDateValue().replace(' ', 'T')) this.setBillDateEdit(now);
  }

  useCurrentBillTime() {
    this.billDateChanged = false;
    this.showCurrentBillTime();
  }

  /** "YYYY-MM-DD HH:mm" for saving, or '' when no date is chosen. */
  private billDateValue(): string {
    const d = this.billDateEdit;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return '';
    const hour24 = (Number(d.hour) % 12) + (d.meridiem === 'PM' ? 12 : 0);
    return `${d.date} ${String(hour24).padStart(2, '0')}:${d.minute}`;
  }

  loadExistingBill(existing: any) {
    if (!existing) return;
    this.editingBillId = Number(existing.id || 0) || null;
    this.editingBillNo = existing.bill_no || '';
    this.setBillDateEdit(existing.bill_date);
    this.closePatientModal();
    this.bill = {
      id: this.editingBillId,
      patient: this.normalizePatient({
        id: existing.patient_id,
        patient_no: existing.patient_no,
        title: existing.title || '',
        name: existing.name || existing.patient_name || '',
        dob: existing.dob || '',
        age: existing.age || '',
        age_value: existing.age_value ?? this.parseAgeValue(existing.age),
        age_unit: existing.age_unit || this.parseAgeUnit(existing.age),
        age_split: existing.age_split === undefined ? false : !!existing.age_split,
        age_years: existing.age_years,
        age_months: existing.age_months,
        age_days: existing.age_days,
        gender: existing.gender || '',
        relation_type: existing.relation_type || '',
        guardian_name: existing.guardian_name || '',
        guardian_mobile: existing.guardian_mobile || '',
        mobile: existing.mobile || '',
        email: existing.email || '',
        address: existing.address || '',
        history: existing.history || ''
      }),
      consultant_id: existing.consultant_id || null,
      consultant_name: existing.consultant_name || '',
      doctor_id: existing.doctor_id || null,
      referrer_type: existing.consultant_id ? this.kindLabel(existing.referrer_kind) : 'Walk-in',
      receipts: existing.receipts || [],
      items: (existing.items || []).map((i: any) => ({
        item_type: i.item_type,
        item_id: i.item_id,
        name: i.name,
        department_name: i.department_name || '',
        quantity: +i.quantity || 1,
        price: +i.price || 0,
        priority: +i.priority || 0,
        side_header: i.side_header || '',
        discount_type: String(i.discount_type || '').toUpperCase() === 'PERCENT' ? 'PERCENT' : 'VALUE',
        discount_value: +i.discount_value || 0,
        running_cost:+i.running_cost || 0,
        extra_deduction:+i.extra_deduction || 0,
        commission_amount:+i.commission_amount || 0,
        profit_amount:+i.profit_amount || 0,
        commission_profile_name:i.commission_profile_name || '',
        commission_rule_source:i.commission_rule_source || '',
        quick_finished: +i.quick_finished === 1 || i.quick_finished === true
      })),
      discount_type: existing.discount_type || 'VALUE',
      discount_value: existing.discount_value !== undefined && existing.discount_value !== null && existing.discount_value !== '' ? Number(existing.discount_value) || 0 : Number(existing.discount) || 0,
      round_mode: existing.round_mode || 'NONE',
      paid: 0,
      cash_received: 0,
      payment_mode: existing.payment_mode || 'Cash',
      notes: existing.notes || '',
      status: existing.status || 'BILLED',
      cancelled_at: existing.cancelled_at || '',
      cancel_reason: existing.cancel_reason || '',
      refund_amount: +existing.refund_amount || 0,
      refund_mode: existing.refund_mode || '',
      has_finished_quick_items: +existing.has_finished_quick_items === 1
    };
    this.clearPatientSearch();
    this.lastConsultantIdForRates = Number(this.bill.consultant_id || 0) || null;
    this.consultantQuery = existing.consultant_name || this.selectedConsultantName();
    void this.loadHospitalDoctors(existing.referrer_kind === 'INSTITUTION' ? +existing.consultant_id : null, existing.doctor_id ? { id: existing.doctor_id, name: existing.doctor_name } : null);
    this.applyRegistrationDefaults();
    // Bill rows store title/gender in the saved case (often MR. / MALE when fields caps is on).
    // Selects only show a match when the model equals an option value (Mr. / Male).
    this.applyPatientFieldsCapsUi();
    this.searchOpen = false;
    this.lastBill.set(existing);
    this.startSession();
    this.savedSnapshot = this.snapshot();
    this.step.set(2);
  }

  /** The due is always in view; only an overpaid bill needs a pop-up. */
  private promptReceiptReviewIfNeeded(b: any) {
    const excess = +Math.max(0, (+b?.paid || 0) - (+b?.total || 0)).toFixed(2);
    if (excess > 0) this.receiptReviewPrompt.set({ open: true, message: `The new bill total is lower than what was paid. ₹${excess} is extra: return it to the patient, then correct the receipts.` });
  }

  askDeleteReceipt(r: any) {
    if (this.isCancelledBill()) { this.notify('Receipt deletion is disabled for cancelled bills.', 'error'); return; }
    this.deleteReceiptChoice.set({ open: true, receipt: r });
  }

  async confirmDeleteReceipt() {
    const receipt = this.deleteReceiptChoice().receipt;
    this.deleteReceiptChoice.set({ open: false, receipt: null });
    if (!this.editingBillId || !receipt?.id) return;
    try {
      const b = await window.limsApi.deleteReceipt!(this.editingBillId, receipt.id);
      this.bill.receipts = b.receipts || [];
      this.lastBill.set(b);
      this.billCreated.emit(b);
      this.notify(`Receipt ${receipt.receipt_no} deleted. Payment status recalculated.`);
    } catch (error: any) {
      this.notify(String(error?.message || error || 'Unable to delete receipt.'), 'error');
    }
  }

  async billPdf(id: number, includeReceipts?: boolean) {
    const bill = this.lastBill()?.id === id ? this.lastBill() : (this.editingBillId === id ? { receipts: this.bill.receipts } : null);
    const receiptCount = (bill?.receipts || []).length;
    if (includeReceipts === undefined && receiptCount > 0) {
      this.billPrintChoice.set({ open: true, billId: id, receiptCount });
      return;
    }
    window.limsApi.openPath(await window.limsApi.billPdf(id, !!includeReceipts));
  }

  async openPatientWhatsApp(source?: any) {
    const bill = source || this.lastBill() || (this.editingBillId ? this.bill : null);
    const billId = +(bill?.id || this.editingBillId || this.lastBill()?.id || 0);
    const patient = bill?.patient || this.bill?.patient || {};
    const patientName = patient?.name || bill?.patient_name;
    const billNo = bill?.bill_no || this.lastBill()?.bill_no;
    const mobileHint = patient?.mobile || bill?.mobile || bill?.patient_mobile;

    if (billId && (window.limsApi as any).billWhatsApp) {
      const prompted = await this.whatsAppPrompt?.promptMobile({
        mobile: mobileHint,
        patientName,
        billNo
      });
      if (!prompted || prompted.cancelled || !prompted.mobile) return;
      try {
        const result = await (window.limsApi as any).billWhatsApp(billId, {
          mobile: prompted.mobile,
          includeReceipts: true
        });
        this.notify(
          result?.clipboardCopied && result?.clipboardMode === 'file'
            ? 'Clipboard: copied. WhatsApp opened — press Ctrl+V in the chat to attach the bill PDF.'
            : result?.clipboardCopied
              ? 'Clipboard: path copied. WhatsApp opened — attach the bill PDF manually if paste fails.'
              : `WhatsApp opened for ${result?.mobile || prompted.mobile}. Clipboard: not copied — attach the bill PDF manually.`
        );
      } catch (e: any) {
        this.notify(e?.message || 'Unable to open WhatsApp with bill PDF.', 'error');
      }
      return;
    }

    const result = await this.whatsAppPrompt?.openContact({
      mobile: mobileHint,
      patientName,
      billNo
    });
    if (!result || result.cancelled) return;
    if (!result.ok) this.notify(result.error || 'Unable to open WhatsApp.', 'error');
    else this.notify(`Opened WhatsApp for ${result.mobile}.`);
  }

  async confirmBillPrint(includeReceipts: boolean) {
    const id = this.billPrintChoice().billId;
    this.billPrintChoice.set({ open: false, billId: null, receiptCount: 0 });
    if (id) await this.billPdf(id, includeReceipts);
  }
  async receipt(id: number, receiptId?: number) { window.limsApi.openPath(await window.limsApi.receiptPdf(id, receiptId)); }
  notify(message: string, tone: 'success' | 'error' | 'info' = 'success') { this.snack.set(message); this.snackTone.set(tone); window.setTimeout(() => { if (this.snack() === message) this.snack.set(''); }, 3200); }
  /** Nothing of the last bill stays behind: payment boxes, removed test, notice. */
  private startSession() {
    this.resetPay();
    this.removedLine.set(null);
    this.savedNotice.set(null);
    this.billSearch = '';
    this.searchOpen = false;
    this.enterWaiting = false;
  }
  resetBill() {
    this.closePatientModal();
    this.closeDuplicateMobileModal();
    this.bill = this.emptyBill();
    this.editingBillId = null;
    this.editingBillNo = '';
    this.lastConsultantIdForRates = null;
    this.useCurrentBillTime();
    this.lastBill.set(null);
    this.clearPatientSearch();
    this.consultantQuery = '';
    this.clearConsultantResults();
    this.startSession();
    this.applyRegistrationDefaults();
    this.rebuildBillItemCaches();
    this.step.set(1);
    void this.loadTodayPatients();
    this.focusOn('[data-testid=bill-patient-search]');
    this.billCleared.emit();
  }

  // ---- Steps -------------------------------------------------------------------------------------------
  hasPatient() { return !!(this.bill?.patient?.id || String(this.bill?.patient?.name || '').trim()); }
  /** What step 1 still needs ('' when complete). */
  step1Problem(): string {
    if (!this.canGoRegistration()) return `Choose the ${this.referenceLabel().toLowerCase()}.`;
    if (!this.hasPatient()) return 'Choose the patient, or add a new one.';
    return this.billingValidationMessage(true);
  }

  goStep(n: 1 | 2) {
    if (n === this.step()) return;
    const problem = n === 2 && !this.editingBillId ? this.step1Problem() : '';
    if (problem) { this.notify(problem, 'error'); return; }
    this.step.set(n);
    if (n === 2) this.focusOn('[data-testid=bill-item-search]');
    else this.focusOn('[data-testid=bill-patient-search]');
  }

  focusOn(selector: string, select = false) {
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(selector);
      el?.focus();
      if (select && el instanceof HTMLInputElement) el.select();
    });
  }

  /** What an update would send, as text. An open bill whose text has not changed has nothing to save. */
  private snapshot(): string {
    const b = this.bill, p = b.patient || {}, n = (v: any) => +v || 0, s = (v: any) => String(v ?? '').trim();
    return JSON.stringify([
      n(p.id), ...['title', 'name', 'dob', 'age', 'gender', 'relation_type', 'guardian_name', 'guardian_mobile', 'mobile', 'email', 'address', 'history'].map(k => s(p[k])),
      s(b.referrer_type), n(b.consultant_id), n(b.doctor_id), n(b.discount_value), n(b.discount_value) ? s(b.discount_type) : '', s(b.round_mode), s(b.notes),
      ...(b.items || []).map((i: any) => [i.item_type, n(i.item_id), n(i.price), n(i.quantity), n(i.discount_value), n(i.discount_value) ? i.discount_type : ''])
    ]);
  }
  billChanged() { return !this.editingBillId || this.billDateChanged || this.snapshot() !== this.savedSnapshot; }

  hasUnsavedWork() {
    if (this.isCancelledBill()) return false;
    if (this.patientModalOpen() || this.payRows.some(r => +r.amount > 0)) return true;
    return this.editingBillId ? this.billChanged() : this.hasPatient() || this.bill.items.length > 0;
  }

  // ---- Patient -----------------------------------------------------------------------------------------
  patientMeta() {
    const p = this.bill.patient || {};
    return [this.patientAgeLabel(p) || 'Age not given', p.gender || 'Gender not given', p.mobile || 'No mobile'].join(' · ');
  }
  patientDetails(): [string, string][] {
    const p = this.bill.patient || {};
    return [['Date of birth', this.displayDob()], ['Parent / guardian', this.patientRelationLine()], ['Guardian mobile', p.guardian_mobile], ['Email', p.email], ['Address', p.address], ['Notes', p.history]];
  }
  timeOf(value: any) { return DateTimeSettingsService.time(value); }

  /** Patients billed today, newest first, one row each. */
  private async loadTodayPatients() {
    const today = DateTimeSettingsService.nowInputValue().slice(0, 10);
    try {
      const seen = new Set<number>();
      const bills: any[] = await window.limsApi.listBills({ from: today, to: today }) || [];
      this.todayPatients.set(bills.filter(b => String(b.status || '').toUpperCase() !== 'CANCELLED' && !seen.has(+b.patient_id) && !!seen.add(+b.patient_id)).slice(0, 40));
    } catch { this.todayPatients.set([]); }
  }
  /** The full patient record is read again, so saving the bill never blanks an address or note the list does not carry. */
  async pickTodayPatient(row: any) {
    const bill = this.bill;
    try {
      const found = await window.limsApi.searchPatients!({ q: row.patient_no, searchField: 'PATIENT_ID', page: 1, pageSize: 100 });
      const patient = (found?.rows || []).find((p: any) => +p.id === +row.patient_id);
      if (this.bill !== bill) return;
      if (patient) this.selectPatientForBill(patient);
      else this.notify('Could not open this patient. Search by name instead.', 'error');
    } catch (error) { this.notify(plainError(error, 'Could not open this patient.'), 'error'); }
  }

  onPatientLookupQueryChange(value: any) {
    if (typeof value !== 'string') return;
    this.patientBillQuery = value;
    // Old results go at once: Enter must never pick a patient found for an earlier text.
    this.billingPatientResults.set([]);
    this.patientSearchedFor = '';
    this.patientSearchSeq++;
    clearTimeout(this.patientSearchTimer);
    this.patientSearchTimer = setTimeout(() => void this.searchPatientsForBilling(), 120);
  }
  async searchPatientsForBilling() {
    clearTimeout(this.patientSearchTimer);
    const q = this.patientBillQuery.trim(), seq = ++this.patientSearchSeq;
    if (q.length < 2) { this.billingPatientResults.set([]); return; }
    try {
      const result = await window.limsApi.searchPatients!({ q, page: 1, pageSize: 25 });
      if (seq !== this.patientSearchSeq) return;
      this.billingPatientResults.set(result?.rows || []);
      this.patientSearchedFor = q;
    } catch (error) { if (seq === this.patientSearchSeq) this.notify(plainError(error, 'Could not search patients.'), 'error'); }
  }
  patientNotFound() { return !!this.patientSearchedFor && this.patientSearchedFor === this.patientBillQuery.trim() && !this.billingPatientResults().length; }
  /** Enter with no list row taken: search now and take the only match; with an empty box, go on when step 1 is complete. */
  async onPatientEnter(event: Event) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!this.patientBillQuery.trim()) { if (!this.step1Problem()) this.goStep(2); return; }
    if (!this.billingPatientResults().length) await this.searchPatientsForBilling();
    if (this.billingPatientResults().length === 1) this.selectPatientForBill(this.billingPatientResults()[0]);
  }

  selectPatientForBill(p: any) {
    this.bill.patient = this.normalizePatient(p);
    this.applyPatientFieldsCapsUi();
    this.clearPatientSearch();
    this.closeDuplicateMobileModal();
    this.focusAfterPatient();
  }
  private clearPatientSearch() {
    clearTimeout(this.patientSearchTimer);
    this.patientSearchSeq++;
    this.patientBillQuery = '';
    this.patientSearchedFor = '';
    this.billingPatientResults.set([]);
  }
  private focusAfterPatient() {
    if (this.step() !== 1) return;
    this.focusOn(!this.canGoRegistration() ? '[data-testid=bill-referrer]' : this.step1Problem() ? '[data-testid=bill-patient-edit]' : '[data-testid=bill-next]');
  }
  removePatient() {
    if (!this.patientEditable()) return;
    this.bill.patient = this.emptyBill().patient;
    this.focusOn('[data-testid=bill-patient-search]');
  }

  /** The pop-up edits a copy; Cancel brings back whoever was chosen before. */
  openNewPatient() {
    if (!this.patientEditable()) return;
    const typed = this.patientBillQuery.trim(), digits = this.normalizeMobile(typed);
    const start = digits.length >= 6 && /^[\d\s+()-]+$/.test(typed) ? { mobile: digits } : /^[^\d]{2,}$/.test(typed) ? { name: typed } : {};
    this.openPatientModal({ ...this.emptyBill().patient, ...start });
  }
  editPatient() {
    if (!this.patientEditable()) return;
    this.openPatientModal({ ...this.bill.patient });
  }
  /** A search list left open would lie over the pop-up. */
  private closeSearchLists() { this.searchLists?.forEach(list => list.closePanel()); }
  private openPatientModal(patient: any) {
    this.closeSearchLists();
    this.patientBefore = this.bill.patient;
    this.bill.patient = { ...patient, title: patient.title || '', gender: patient.gender || '', relation_type: patient.relation_type || '' };
    this.ageTyped = false;
    this.duplicateMobileBypass = '';
    this.patientError.set('');
    this.patientModalOpen.set(true);
    this.focusOn('[data-testid=pat-name]');
  }
  cancelPatientModal() {
    if (this.patientBefore) this.bill.patient = this.patientBefore;
    this.closePatientModal();
  }
  private closePatientModal() {
    this.duplicateMobileCheckToken++;
    this.patientBefore = null;
    this.patientModalOpen.set(false);
  }
  async savePatientModal() {
    this.commitAgeFromFields();
    this.applyPatientFieldsCapsUi();
    const problem = !String(this.bill.patient.name || '').trim() ? 'Enter the patient name.' : this.billingValidationMessage(true);
    this.patientError.set(problem);
    if (problem || await this.checkMobileDuplicate() || !this.patientModalOpen()) return;
    this.closePatientModal();
    this.clearPatientSearch();
    this.focusAfterPatient();
  }
  /** Enter goes to the next box, and from the last one to Save. */
  nextField(event: Event) {
    const target = event.target as HTMLElement;
    if (!target.matches('input,select')) return;
    event.preventDefault();
    const boxes = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input:not([type=checkbox]),select,textarea,[data-testid=pat-save]'));
    boxes[boxes.indexOf(target) + 1]?.focus();
  }

  /** Opens the "already used" pop-up when another patient has this mobile number. */
  private async checkMobileDuplicate() {
    const p = this.bill.patient, mobile = this.normalizeMobile(p?.mobile);
    if (mobile.length < 6 || this.duplicateMobileBypass === mobile) return false;
    if (p.id && this.normalizeMobile(this.patientBefore?.mobile) === mobile) return false;
    const token = ++this.duplicateMobileCheckToken;
    let rows: any[] = [];
    try { rows = (await window.limsApi.searchPatients!({ q: mobile, searchField: 'MOBILE', page: 1, pageSize: 25 }))?.rows || []; }
    catch (error) { this.patientError.set(plainError(error, 'Could not check the mobile number.')); return true; }
    if (token !== this.duplicateMobileCheckToken) return true;
    const matches = rows.filter(x => this.normalizeMobile(x.mobile) === mobile && +x.id !== +(p.id || 0));
    if (!matches.length) return false;
    this.duplicateMobileModal.set({ open: true, mobile: p.mobile, patients: matches.slice(0, 8) });
    return true;
  }
  useDuplicatePatient(p: any) {
    this.closePatientModal();
    this.selectPatientForBill(p);
  }
  closeDuplicateMobileModal() { this.duplicateMobileModal.set({ open: false, mobile: '', patients: [] }); }
  proceedWithNewPatientDespiteDuplicate() {
    this.duplicateMobileBypass = this.normalizeMobile(this.bill.patient?.mobile);
    this.closeDuplicateMobileModal();
    void this.savePatientModal();
  }

  // ---- Referrer ----------------------------------------------------------------------------------------
  setReferrerType(type: string) {
    if (!this.patientEditable() || this.bill.referrer_type === type) return;
    // Each type has its own list, so the one picked before does not carry over.
    if (this.bill.consultant_id) this.selectNoConsultantForBill();
    this.consultantQuery = '';
    this.clearConsultantResults();
    this.bill.referrer_type = type;
    if (this.isWalkInRegistration()) { this.selectNoConsultantForBill(); this.bill.referrer_type = type; return; }
    this.onRegistrationTypeChanged();
    if (!this.bill.consultant_id) this.focusOn('[data-testid=bill-referrer]');
  }
  onReferrerTyped(value: any) {
    if (typeof value !== 'string') return;
    this.consultantQuery = value;
    this.bill.consultant_id = null;
    this.bill.doctor_id = null; void this.loadHospitalDoctors(null);
    this.clearConsultantResults();
    this.runConsultantAutocompleteSearch();
  }
  onReferrerEnter(event: Event) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (this.bill.consultant_id) this.focusOn(this.hasPatient() ? '[data-testid=bill-next]' : '[data-testid=bill-patient-search]');
    else void this.fetchConsultantResults(this.consultantQuery.trim());
  }

  // ---- Tests -------------------------------------------------------------------------------------------
  /** Rows of the open search list: matches while searching, else suggestions. */
  panelRows(): any[] {
    if (this.hasBillSearch()) return this.billItemResultsCache;
    return String(this.billSearch || '').trim() ? [] : this.suggestedBillItemCardsCache;
  }
  openItemPanel() {
    if (!this.canAddBillItems()) return;
    this.billItemActiveIndex = 0;
    this.searchOpen = true;
    if (!this.panelRows().length) this.scheduleBillItemCatalogRefresh(true);
  }
  onBillItemSearchInput() {
    this.searchOpen = true;
    this.billItemActiveIndex = 0;
    this.enterWaiting = false;
    this.scheduleBillItemCatalogRefresh();
  }
  clearBillItemSearch() {
    this.billSearch = '';
    this.onBillItemSearchInput();
    this.focusOn('[data-testid=bill-item-search]');
  }
  onBillItemSearchKeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape' && this.searchOpen) { event.preventDefault(); this.searchOpen = false; return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.searchOpen) { this.openItemPanel(); return; }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.billItemActiveIndex = Math.max(0, Math.min(this.panelRows().length - 1, this.billItemActiveIndex + step));
      setTimeout(() => document.querySelector('.bf-opt.active')?.scrollIntoView({ block: 'nearest' }));
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!this.searchOpen) return;
    // Typed faster than the list: Enter waits for the list of this text instead of taking a row of the last one.
    if (this.hasBillSearch() && this.resultsFor !== this.billSearch.trim()) { this.enterWaiting = true; return; }
    this.addActiveItem();
  }
  private addActiveItem() {
    this.enterWaiting = false;
    const row = this.panelRows()[this.billItemActiveIndex];
    if (!row) return;
    if (this.isBillItemAlreadyAdded(row)) { this.notify(`${row.display_name || row.name} is already on this bill.`, 'info'); return; }
    this.toggleBillItemSelection(row);
    this.billSearch = '';
    this.searchOpen = false;
    this.billItemActiveIndex = 0;
  }
  toggleBillItemSelection(value: any) {
    if (!value || !this.canAddBillItems()) return;
    const index = this.bill.items.findIndex((i: any) => i.item_type === value.itemType && +i.item_id === +value.id);
    if (index >= 0) { this.removeLine(index, false); return; }
    this.addItem(value.itemType, value, false);
    this.rememberRecent(this.billItemKey(value));
    this.scheduleCommissionPreview();
    this.rebuildBillItemCaches();
  }

  removeLine(index: number, focus = true) {
    const item = this.bill.items[index];
    if (!item) return;
    if (this.isBillItemLineLocked(item)) { this.notify('This test is locked and cannot be removed.', 'error'); return; }
    this.bill.items = this.bill.items.filter((_: any, i: number) => i !== index);
    this.removedLine.set({ item, index });
    this.scheduleCommissionPreview();
    this.rebuildBillItemCaches();
    if (focus) this.focusOn(this.bill.items.length ? `[data-line="${Math.min(index, this.bill.items.length - 1)}"]` : '[data-testid=bill-item-search]');
  }
  undoRemove() {
    const removed = this.removedLine();
    this.removedLine.set(null);
    if (!removed || this.bill.items.some((i: any) => i.item_type === removed.item.item_type && +i.item_id === +removed.item.item_id)) return;
    const items = [...this.bill.items];
    items.splice(removed.index, 0, removed.item);
    this.bill.items = items;
    this.rebuildBillItemCaches();
    this.focusOn(`[data-line="${removed.index}"]`);
  }
  /** On a bill line: up and down select, Alt+up and down move, Enter edits the rate, Delete removes. */
  onLineKey(event: KeyboardEvent, index: number) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const to = index + (event.key === 'ArrowDown' ? 1 : -1);
      if (to < 0 && !event.altKey) { this.focusOn('[data-testid=bill-item-search]'); return; }
      if (to < 0 || to >= this.bill.items.length) return;
      if (event.altKey) this.dropSelectedBillItem({ previousIndex: index, currentIndex: to } as CdkDragDrop<any[]>);
      this.focusOn(`[data-line="${to}"]`);
    } else if (event.key === 'Enter') { event.preventDefault(); this.focusOn(`[data-line="${index}"] [data-rate]`, true); }
    else if (event.key === 'Delete') { event.preventDefault(); this.removeLine(index); }
  }
  onLineInputKey(event: KeyboardEvent, index: number) {
    if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.focusOn(`[data-line="${index}"]`); }
  }

  // ---- Payment -----------------------------------------------------------------------------------------
  /** Digits and one decimal point. */
  cleanAmount(value: any): string {
    const [whole, ...rest] = String(value ?? '').replace(/,/g, '.').replace(/[^\d.]/g, '').split('.');
    return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
  }
  toggleBillDiscountType() {
    if (this.canEditBillPricing()) this.bill.discount_type = this.bill.discount_type === 'PERCENT' ? 'VALUE' : 'PERCENT';
  }
  resetPay() { this.payRows = [{ mode: '', amount: '', typed: false }]; this.cashGiven = ''; }
  canCollect() { return !this.isCancelledBill() && this.bill.items.length > 0 && this.receiptDueOnly() > 0 && this.login.can('payments:create'); }
  private payParts() { return this.canCollect() ? this.payRows.filter(r => +r.amount > 0) : []; }
  private sumOf(rows: PayRow[]) { return +rows.reduce((t, r) => t + (+r.amount || 0), 0).toFixed(2); }
  /** What is left of the due for one payment, with the others taken out. */
  partLeft(index: number) { return +Math.max(0, this.receiptDueOnly() - this.sumOf(this.payRows.filter((_, i) => i !== index))).toFixed(2); }
  dueAfterPay() { return +Math.max(0, this.receiptDueOnly() - this.sumOf(this.payParts())).toFixed(2); }
  hasCashRow() { return this.payRows.some(r => r.mode === 'Cash'); }
  private cashPart() { return this.sumOf(this.payParts().filter(r => r.mode === 'Cash')); }
  cashChange() { return +Math.max(0, (this.hasCashRow() ? +this.cashGiven || 0 : 0) - this.cashPart()).toFixed(2); }
  /** Exact, then the next round notes. */
  cashSuggestions(): number[] {
    const need = this.payRows.length === 1 && !this.payRows[0].typed ? this.receiptDueOnly() : this.cashPart();
    if (!need) return [];
    return [...new Set([need, ...[10, 50, 100, 500, 2000].map(n => Math.ceil(need / n) * n)])].sort((a, b) => a - b).slice(0, 4);
  }

  pickMode(index: number, mode: PayMode) {
    const row = this.payRows[index];
    if (!row) return;
    row.mode = mode;
    if (!this.hasCashRow()) this.cashGiven = '';
    this.focusOn(`[data-testid=pay-amount-${index}]`, true);
  }
  onPayAmount(row: PayRow, value: any) { row.amount = this.cleanAmount(value); row.typed = !!row.amount; }
  /** Enter in an empty amount fills what is left; then on to the cash received, or the bill button. */
  onPayEnter(event: Event, index: number) {
    event.preventDefault();
    const row = this.payRows[index];
    if (!row.amount) this.onPayAmount(row, String(this.partLeft(index) || ''));
    this.focusOn(row.mode === 'Cash' && !this.cashGiven ? '[data-testid=pay-cash-given]' : '[data-testid=bill-save]');
  }
  /** With one cash payment and no amount typed, the cash received sets the amount (up to the due); the rest is change. */
  onCashGiven(value: any) {
    this.cashGiven = this.cleanAmount(value);
    const row = this.payRows[0];
    if (this.payRows.length === 1 && row.mode === 'Cash' && !row.typed) row.amount = +this.cashGiven > 0 ? String(Math.min(+this.cashGiven, this.receiptDueOnly())) : '';
  }
  addPayRow() {
    if (!this.canCollect() || this.payRows.length >= this.payModes.length) return;
    this.payRows = [...this.payRows, { mode: '', amount: '', typed: false }];
    this.focusOn(`[data-testid=pay-row-${this.payRows.length - 1}] .modes button`);
  }
  removePayRow(index: number) {
    this.payRows = this.payRows.filter((_, i) => i !== index);
    if (!this.hasCashRow()) this.cashGiven = '';
  }
  payLater() { this.resetPay(); this.focusOn('[data-testid=bill-save]'); }

  /** What stops the payment ('' when it can be taken). */
  private payProblem(): string {
    if (!this.canCollect()) return '';
    const parts = this.payParts(), due = this.receiptDueOnly(), sum = this.sumOf(parts);
    if (parts.some(r => !r.mode)) return 'Pick the payment mode: Cash, UPI, Card or Bank.';
    const empty = this.payRows.find(r => r.mode && !(+r.amount > 0));
    if (empty) return `Enter the amount paid by ${empty.mode}, or choose Pay later.`;
    if (sum > due + 0.004) return `The payment is ₹${+(sum - due).toFixed(2)} more than the due ₹${due}.`;
    if (this.hasCashRow() && +this.cashGiven > 0 && +this.cashGiven < this.cashPart()) return `Cash received is ₹${+(this.cashPart() - +this.cashGiven).toFixed(2)} short.`;
    return '';
  }
  /** What stops the bill button ('' when it can be pressed). */
  saveProblem(): string {
    if (this.isCancelledBill()) return 'A cancelled bill cannot be changed.';
    if (this.creating()) return '';
    if (this.billChanged()) {
      if (!this.login.can(this.editingBillId ? 'bills:edit' : 'bills:create')) return this.editingBillId ? 'Your role cannot change saved bills.' : 'Your role cannot create bills.';
      if (!this.bill.items.length) return 'Add at least one test or profile.';
      const problem = this.step1Problem() || this.billingValidationMessage() || (this.billDateChanged && !this.billDateValue() ? 'Choose the bill date.' : '');
      if (problem) return problem;
    } else if (!this.payRows.some(r => r.mode || +r.amount > 0)) return this.receiptDueOnly() > 0 ? 'Saved. Enter a payment to collect the due.' : 'Saved. No changes to save.';
    return this.payProblem();
  }
  saveLabel(): string {
    if (this.creating()) return 'Saving…';
    const take = this.sumOf(this.payParts()), changed = this.billChanged();
    if (take > 0) return `${!this.editingBillId ? 'Bill & collect' : changed ? 'Save & collect' : 'Collect'} ₹${take}`;
    return this.editingBillId ? 'Update bill' : 'Create bill';
  }

  /** One press: save the bill when it changed, then take each payment as its own receipt. */
  async billAndCollect() {
    if (this.creating()) return;
    const problem = this.saveProblem();
    if (problem) { this.notify(problem, this.billChanged() || this.payProblem() ? 'error' : 'info'); return; }
    const parts = this.payParts(), change = this.cashChange(), wasEditing = !!this.editingBillId, changed = this.billChanged();
    this.creating.set(true);
    this.savedNotice.set(null);
    let bill: any = null, taken = 0, failed = '';
    try {
      if (changed) bill = await this.saveBill(parts[0]?.mode);
      const id = this.editingBillId!;
      for (const part of parts) {
        try {
          await window.limsApi.addReceipt(id, +part.amount, part.mode);
          taken = +(taken + +part.amount).toFixed(2);
          this.payRows = this.payRows.filter(r => r !== part);
        } catch (error) { failed = plainError(error, 'Unable to save the payment.'); break; }
      }
      if (parts.length) bill = await window.limsApi.getBill(id) || bill;
      this.applySaved(bill);
      if (failed) {
        // The payments not taken stay in their boxes, so pressing the button again takes only those.
        const message = `Bill ${bill.bill_no} is saved${taken ? ` and ₹${taken} was collected` : ''}, but the rest of the payment was not: ${failed}`;
        this.errorOccurred.emit(message);
      } else {
        this.resetPay();
        const due = +bill.due || 0;
        this.savedNotice.set({ id, title: changed ? `Bill ${bill.bill_no} ${wasEditing ? 'updated' : 'created'}` : `Payment taken on bill ${bill.bill_no}`,
          text: [taken ? `₹${taken} collected` : '', change ? `return ₹${change} in cash` : '', due > 0 ? `₹${due} due` : ''].filter(Boolean).join(' · ') || 'Paid in full' });
      }
      if (wasEditing && changed) this.promptReceiptReviewIfNeeded(bill);
    } catch (error: any) {
      const message = plainError(error, 'Unable to save bill.');
      if (bill) this.applySaved(bill);
      this.errorOccurred.emit(message);
    } finally {
      this.creating.set(false);
    }
  }
  private async saveBill(mode?: string) {
    this.applyPatientFieldsCapsUi();
    const payload: any = { ...this.bill, id: this.editingBillId, discount_value: +this.bill.discount_value || 0, paid: 0, cash_received: 0 };
    if (!this.editingBillId && mode) payload.payment_mode = mode;
    if (this.billDateChanged) payload.bill_date = this.billDateValue();
    const b = this.editingBillId ? await window.limsApi.updateBill(payload) : await window.limsApi.createBill(payload);
    // From here the bill exists: a failed payment must lead to an update, never to a second bill.
    this.editingBillId = Number(b.id);
    this.editingBillNo = b.bill_no || '';
    this.bill.id = this.editingBillId;
    this.bill.patient = { ...this.bill.patient, id: b.patient_id, patient_no: b.patient_no || this.bill.patient.patient_no };
    this.setBillDateEdit(b.bill_date);
    this.savedSnapshot = this.snapshot();
    this.lastSavedId = this.editingBillId;
    return b;
  }
  private applySaved(b: any) {
    this.bill.receipts = b.receipts || [];
    this.bill.has_finished_quick_items = +b.has_finished_quick_items === 1;
    if (Array.isArray(b.items)) {
      const finished = new Set((b.items as any[]).filter(i => +i.quick_finished === 1).map(i => `${String(i.item_type || '').toUpperCase()}:${+i.item_id || 0}`));
      this.bill.items = this.bill.items.map((i: any) => ({ ...i, quick_finished: finished.has(`${String(i.item_type || '').toUpperCase()}:${+i.item_id || 0}`) }));
    }
    this.removedLine.set(null);
    this.lastBill.set(b);
    this.billCreated.emit(b);
    void this.loadTodayPatients();
  }

  // ---- Keys --------------------------------------------------------------------------------------------
  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent) {
    const key = `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
    if (key === 'Escape') { if (!event.defaultPrevented && this.closeTopPopup()) event.preventDefault(); return; }
    if (key === 'F1' && this.keysOpen()) { event.preventDefault(); this.keysOpen.set(false); return; }
    const popups = document.querySelectorAll('dialog[open], .modal-backdrop, div.dialog-backdrop, .pro-modal-backdrop, .report-process-overlay').length;
    if (popups) {
      if (key === 'F9' && !event.repeat && popups === 1 && this.patientModalOpen()) { event.preventDefault(); void this.savePatientModal(); }
      return;
    }
    if (!this.runKey(key, event.repeat)) return;
    this.closeSearchLists();
    event.preventDefault();
  }
  private runKey(key: string, repeat: boolean): boolean {
    const two = this.step() === 2;
    if (repeat) return this.billKeys.some(k => k[0] === key);
    switch (key) {
      case 'F1': this.keysOpen.set(true); return true;
      case 'F2': this.step.set(1); this.focusOn('[data-testid=bill-patient-search]', true); return true;
      case 'Alt+N': this.openNewPatient(); return true;
      case 'F3': if (two) { this.focusOn('[data-testid=bill-item-search]', true); this.openItemPanel(); } else this.goStep(2); return true;
      case 'F7': if (two) this.focusOn('[data-testid=bill-discount]', true); return true;
      case 'F8': if (this.login.can('bills:create')) this.newBill.emit(); return true;
      case 'F9': if (two) void this.billAndCollect(); else this.goStep(2); return true;
      case 'F10': if (two) this.focusOn('[data-testid=pay-amount-0]', true); return true;
      case 'Alt+1': case 'Alt+2': case 'Alt+3':
        if (two && this.canCollect()) this.pickMode(0, this.payModes[+key.slice(4) - 1]);
        return true;
      case 'Alt+4': if (two && this.canCollect()) this.payLater(); return true;
      case 'Alt+S': if (two) this.addPayRow(); return true;
      case 'Ctrl+P': {
        const id = this.editingBillId || this.lastSavedId;
        if (id) void this.billPdf(id); else this.notify('No saved bill to print yet.', 'info');
        return true;
      }
      case 'Ctrl+Z':
        // Text boxes keep their own undo.
        if (!two || !this.removedLine() || document.activeElement?.matches('input,textarea,select')) return false;
        this.undoRemove();
        return true;
      default: return false;
    }
  }
  /** Esc closes the pop-up on top, as its Cancel button does. */
  private closeTopPopup(): boolean {
    if (this.customOptionModal.open) this.closeCustomOption();
    else if (this.institutionModal.open) this.institutionModal.open = false;
    else if (this.consultantModal.open) this.closeConsultantModal();
    else if (this.duplicateMobileModal().open) this.closeDuplicateMobileModal();
    else if (this.deleteReceiptChoice().open) this.deleteReceiptChoice.set({ open: false, receipt: null });
    else if (this.billPrintChoice().open) this.billPrintChoice.set({ open: false, billId: null, receiptCount: 0 });
    else if (this.receiptReviewPrompt().open) this.receiptReviewPrompt.set({ open: false, message: '' });
    else if (this.keysOpen()) this.keysOpen.set(false);
    else if (this.patientModalOpen()) this.cancelPatientModal();
    else return false;
    return true;
  }
  @HostListener('document:mousedown', ['$event'])
  closeItemPanelOnOutsideClick(event: MouseEvent) {
    if (this.searchOpen && !(event.target as HTMLElement | null)?.closest?.('.bf-itemsearch')) this.searchOpen = false;
  }

  // ---- Names the app shell calls -----------------------------------------------------------------------
  footerSecondaryLabel() { return this.step() === 1 ? 'Cancel' : 'Back'; }
  footerPrimaryLabel() { return this.step() === 1 ? 'Tests and payment' : this.saveLabel(); }
  footerSecondaryDisabled() { return this.step() === 1 && this.isCancelledBill(); }
  footerPrimaryDisabled() { return this.step() === 1 ? !!this.step1Problem() : this.creating() || !!this.saveProblem(); }
  onFooterSecondary() { if (this.step() === 1) this.resetBill(); else this.goStep(1); }
  onFooterPrimary() { if (this.step() === 1) this.goStep(2); else void this.billAndCollect(); }
}
