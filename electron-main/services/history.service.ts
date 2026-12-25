import type { DatabaseService } from './database.service';
import { currentActor } from './actor-context';

/**
 * Edit history for the optional app login. main.ts takes a snapshot of the records an IPC call can touch, runs the
 * call, and hands both here: the difference becomes one audit_logs row per changed record plus its created/edited
 * stamp. Nothing is recorded while login is off.
 */
export interface Ref { type: string; id: number; }
interface Cell { v: string; long?: boolean; }
interface Snap { label: string; status?: string; cells: Record<string, Cell>; }
/** f = field, a = before, b = after. Long text and images carry only t. */
interface Change { f: string; a?: string; b?: string; t?: string; }
export interface Watch { before: Map<string, Snap | null>; maxIds: Record<string, number>; refs: Ref[]; }

const TABLES: Record<string, { table: string; label: string; word: string }> = {
  bill: { table: 'bills', label: 'bill_no', word: 'Bill' },
  report: { table: 'reports', label: 'id', word: 'Report' },
  quick_report: { table: 'quick_reports', label: 'report_no', word: 'Report' },
  patient: { table: 'patients', label: 'name', word: 'Patient' },
  test: { table: 'tests', label: 'name', word: 'Test' },
  profile: { table: 'profiles', label: 'name', word: 'Profile' },
  department: { table: 'departments', label: 'name', word: 'Department' },
  unit: { table: 'units', label: 'name', word: 'Unit' },
  specimen: { table: 'specimen_types', label: 'name', word: 'Specimen' },
  consultant: { table: 'consultants', label: 'name', word: 'Consultant' },
  equipment: { table: 'equipment_master', label: 'equipment_name', word: 'Equipment' },
  history_chart: { table: 'test_history_chart_groups', label: 'name', word: 'Chart link' },
  commission_group: { table: 'commission_groups', label: 'name', word: 'Commission group' },
  vendor: { table: 'vendors', label: 'name', word: 'Vendor' },
  outsource_vendor: { table: 'outsource_vendors', label: 'name', word: 'Outsource lab' },
  outsource_rate: { table: 'outsource_test_rates', label: 'id', word: 'Outsource rate' },
  inventory_item: { table: 'inventory_items', label: 'item_name', word: 'Inventory item' }
};

const FOREIGN: Record<string, [string, string, string]> = {
  department_id: ['departments', 'name', 'Department'],
  unit_id: ['units', 'name', 'Unit'],
  method_id: ['test_methods', 'name', 'Method'],
  consultant_id: ['consultants', 'name', 'Consultant'],
  patient_id: ['patients', 'name', 'Patient'],
  test_id: ['tests', 'name', 'Test'],
  outsource_vendor_id: ['outsource_vendors', 'name', 'Outsource lab'],
  default_commission_profile_id: ['consultant_commission_profiles', 'profile_name', 'Default commission profile']
};
const YES_NO = /^(active|billable|active_for_|is_|highlight_|outsourced_test$|commission_allowed|interpretation_enabled|start_new|same_specimen|show_|break_page|page_break|allow_|maintain_|batch_expiry_req|no_unit$|no_reference$)/;
const NAMES: Record<string, string> = {
  equipment_name: 'Name', item_name: 'Name', normal_range: 'Reference text', gst_percent: 'GST %', dob: 'Date of birth',
  interpretation_text: 'Interpretation', method: 'Method text', priority: 'Order'
};
/** Actions without a record of their own that the Activity list shows. */
const OTHER_ACTIONS: Record<string, string> = {
  'settings.save': 'Settings changed', 'backup.restore': 'Backup restored',
  'test.reorder': 'Test order changed', 'profile.reorder': 'Profile order changed', 'department.reorder': 'Department order changed',
  'patients.drop.unused': 'Unused patients removed', 'commission.override': 'Commission amounts changed', 'commission.status': 'Commission status changed',
  'commission.statement.settle': 'Commission settled', 'commission.settlement.create': 'Commission settled', 'commission.statement.reset': 'Commission statement reset'
};
const AUTH_ACTIONS: Record<string, string> = {
  'auth.login': 'Signed in', 'auth.logout': 'Signed out', 'auth.user.create': 'User added', 'auth.user.update': 'User changed',
  'auth.role.create': 'Role added', 'auth.role.update': 'Role changed', 'auth.role.delete': 'Role deleted'
};
const MAX_TEXT = 200;
const MAX_CHANGES = 300;

const keyOf = (ref: Ref) => `${ref.type}:${ref.id}`;
const labelOf = (column: string) => NAMES[column] || (column.charAt(0).toUpperCase() + column.slice(1)).replace(/_json$/, '').replace(/_/g, ' ');
const isLong = (text: string) => text.length > MAX_TEXT || /<[a-z/][^>]*>/i.test(text) || /^data:/i.test(text);
const money = (value: any) => String(Math.round((Number(value) || 0) * 100) / 100);

export class HistoryService {
  constructor(private db: DatabaseService) {}

  // ---- Recording ---------------------------------------------------------------------------------------------

  /** refs = records that may change; billIds = also every report of these bills; creates = types that may get new rows. */
  begin(refs: Ref[], billIds: number[], creates: string[]): Watch {
    const all = [...refs.filter(r => r.id > 0), ...this.billReports(billIds)];
    const maxIds: Record<string, number> = {};
    for (const type of creates) maxIds[type] = Number(this.get(`SELECT MAX(id) m FROM ${TABLES[type].table}`)?.m || 0);
    return { refs: all, maxIds, before: new Map(all.map(ref => [keyOf(ref), this.snapshot(ref)])) };
  }

  /** Returns the records that were changed, so open screens can refresh their "edited by" line. */
  finish(watch: Watch, verb: string, note = ''): Ref[] {
    const changed: Ref[] = [];
    if (!currentActor()) return changed;
    this.db.db.transaction(() => {
      for (const ref of watch.refs) {
        const before = watch.before.get(keyOf(ref)) || null;
        if (!before) continue;
        const after = this.snapshot(ref);
        if (!after) { this.write(ref, 'Deleted', before.label, [], note); continue; }
        const changes = this.diff(before, after);
        if (!changes.length) continue;
        changed.push(ref);
        this.write(ref, this.verbFor(ref, verb, before, after), after.label, changes, note);
        this.stamp(ref, 'updated');
      }
      for (const [type, max] of Object.entries(watch.maxIds)) {
        const rows = this.db.db.prepare(`SELECT id FROM ${TABLES[type].table} WHERE id>? ORDER BY id LIMIT 500`).all(max) as any[];
        for (const row of rows) {
          const ref = { type, id: +row.id };
          const after = this.snapshot(ref);
          if (!after) continue;
          // What was billed or first typed is worth keeping; a new master is fully described by itself.
          const detailed = type === 'bill' || type === 'quick_report';
          changed.push(ref);
          this.write(ref, type === 'quick_report' ? 'Typed and finished' : 'Created', after.label, detailed ? this.diff({ label: '', cells: {} }, after) : [], note);
          this.stamp(ref, 'created');
        }
      }
    })();
    return changed;
  }

  private verbFor(ref: Ref, verb: string, before: Snap, after: Snap): string {
    const clinical = ['bill', 'report', 'quick_report'].includes(ref.type);
    if (clinical && after.status !== before.status && /CANCELLED/.test(after.status || '')) return 'Cancelled';
    if (verb === 'save-report') {
      if (ref.type === 'quick_report') return 'Edited';
      if (after.status === 'APPROVED' && before.status !== 'APPROVED') return 'Approved';
      if (before.status === 'APPROVED' && after.status !== 'APPROVED') return 'Reopened';
      if (after.cells['Approved tests']?.v !== before.cells['Approved tests']?.v) return 'Approved some tests';
      if (after.status === 'TYPED' && before.status !== 'TYPED') return 'Submitted for approval';
      return 'Results edited';
    }
    if (ref.type === 'patient') return 'Edited';
    return verb || 'Edited';
  }

  private write(ref: Ref, verb: string, label: string, changes: Change[], note: string) {
    this.db.audit(`history.${ref.type}`, (note ? `${verb}: ${note}` : verb).slice(0, 500), {
      entityType: ref.type, entityId: ref.id, entityLabel: label, changes: changes.slice(0, MAX_CHANGES)
    });
  }

  private stamp(ref: Ref, kind: 'created' | 'updated') {
    const actor = currentActor();
    this.db.db.prepare(`INSERT INTO record_stamps(entity_type,entity_id,${kind}_by_id,${kind}_by_name,${kind}_at) VALUES(?,?,?,?,?)
      ON CONFLICT(entity_type,entity_id) DO UPDATE SET ${kind}_by_id=excluded.${kind}_by_id,${kind}_by_name=excluded.${kind}_by_name,${kind}_at=excluded.${kind}_at`)
      .run(ref.type, ref.id, actor?.id ?? null, actor?.name ?? null, this.db.realIstTimestamp());
  }

  private diff(before: Snap, after: Snap): Change[] {
    const out: Change[] = [];
    for (const field of new Set([...Object.keys(before.cells), ...Object.keys(after.cells)])) {
      const a = before.cells[field], b = after.cells[field];
      const from = a?.v ?? '', to = b?.v ?? '';
      if (from === to) continue;
      // A first save fills empty number columns with 0: not an edit anyone made.
      if (a && b && ((from === '' && to === '0') || (from === '0' && to === ''))) continue;
      if (a?.long || b?.long || isLong(from) || isLong(to)) out.push({ f: field, t: !from ? 'added' : !to ? 'removed' : 'changed' });
      else out.push({ f: field, a: from, b: to });
    }
    return out;
  }

  // ---- Which records a call touches --------------------------------------------------------------------------

  /** A report id from the screens can be a normal report, a quick report, or minus the bill id (pending quick report). */
  billsOfReport(id: number): number[] {
    if (!id) return [];
    if (id < 0) return [-id];
    return [this.get('SELECT bill_id FROM reports WHERE id=?', id), this.get('SELECT bill_id FROM quick_reports WHERE id=?', id)]
      .map(r => Number(r?.bill_id || 0)).filter(Boolean);
  }
  billsOfCollection(id: number): number[] {
    return [Number(this.get('SELECT bill_id FROM specimen_collections WHERE id=?', id)?.bill_id || 0)].filter(Boolean);
  }
  billsOfSample(sampleId: string): number[] {
    if (!sampleId) return [];
    return this.all(`SELECT r.bill_id FROM report_items ri JOIN reports r ON r.id=ri.report_id WHERE TRIM(COALESCE(ri.specimen_id,''))=?
      UNION SELECT bill_id FROM quick_report_items WHERE TRIM(COALESCE(sample_id,''))=?`, sampleId, sampleId).map(r => +r.bill_id).filter(Boolean);
  }
  outsourceRateId(x: any): number {
    return Number(this.get('SELECT id FROM outsource_test_rates WHERE test_id=? AND outsource_vendor_id=?', +x?.test_id || 0, +x?.outsource_vendor_id || 0)?.id || 0);
  }
  /** Report items among these that are already approved: changing them needs more than typing rights. */
  hasApprovedItems(reportId: number, itemIds: number[]): boolean {
    const report = this.get('SELECT status FROM reports WHERE id=?', reportId);
    if (String(report?.status || '').toUpperCase() === 'APPROVED') return true;
    const wanted = new Set(itemIds);
    return this.all("SELECT id FROM report_items WHERE report_id=? AND UPPER(COALESCE(result_status,''))='APPROVED'", reportId).some(r => wanted.has(+r.id));
  }

  private billReports(billIds: number[]): Ref[] {
    const out: Ref[] = [];
    for (const billId of new Set(billIds.filter(x => x > 0))) {
      this.all('SELECT id FROM reports WHERE bill_id=?', billId).forEach(r => out.push({ type: 'report', id: +r.id }));
      this.all('SELECT id FROM quick_reports WHERE bill_id=?', billId).forEach(r => out.push({ type: 'quick_report', id: +r.id }));
    }
    return out;
  }

  // ---- Snapshots ---------------------------------------------------------------------------------------------

  /** Some tables and columns only exist once their screen was used: a missing one reads as empty. */
  private get(sql: string, ...args: any[]): any { try { return this.db.db.prepare(sql).get(...args); } catch { return null; } }
  private all(sql: string, ...args: any[]): any[] { try { return this.db.db.prepare(sql).all(...args) as any[]; } catch { return []; } }

  private snapshot(ref: Ref): Snap | null {
    const def = TABLES[ref.type];
    const row = def && this.get(`SELECT * FROM ${def.table} WHERE id=?`, ref.id);
    if (!row) return null;
    if (ref.type === 'bill') return this.billSnap(row);
    if (ref.type === 'report' || ref.type === 'quick_report') return this.reportSnap(ref.type, row);
    const cells = this.rowCells(row, ref.type);
    this.childCells(ref, cells);
    let label = String(row[def.label] ?? '');
    if (ref.type === 'outsource_rate') label = [cells['Test']?.v, cells['Outsource lab']?.v].filter(Boolean).join(' / ');
    return { label, cells };
  }

  /** Every column of a master row, with linked names instead of ids. */
  private rowCells(row: any, type: string): Record<string, Cell> {
    const cells: Record<string, Cell> = {};
    for (const [column, raw] of Object.entries(row)) {
      if (['id', 'created_at', 'updated_at'].includes(column)) continue;
      // Stock figures move with every purchase; they are not edits of the item.
      if (type === 'inventory_item' && ['current_stock', 'average_cost'].includes(column)) continue;
      const foreign = FOREIGN[column];
      if (foreign) {
        const name = raw ? this.get(`SELECT ${foreign[1]} n FROM ${foreign[0]} WHERE id=?`, raw)?.n : '';
        cells[foreign[2]] = { v: String(name ?? '') };
      } else if (YES_NO.test(column)) {
        cells[labelOf(column)] = { v: raw === null ? '' : Number(raw) ? 'Yes' : 'No' };
      } else {
        cells[labelOf(column)] = { v: raw === null || raw === undefined ? '' : String(raw), ...(/_json$/.test(column) ? { long: true } : {}) };
      }
    }
    return cells;
  }

  private childCells(ref: Ref, cells: Record<string, Cell>) {
    const list = (field: string, sql: string, line: (r: any) => string) => { cells[field] = { v: this.all(sql, ref.id).map(line).join('; ') }; };
    // Rows that only make sense on their own screen: the history says that they changed, not how.
    const marked = (field: string, sql: string) => {
      const rows = this.all(sql, ref.id).map(({ id, created_at, updated_at, ...rest }: any) => rest);
      cells[field] = { v: rows.length ? JSON.stringify(rows) : '', long: true };
    };
    switch (ref.type) {
      case 'test':
        list('Reference ranges', 'SELECT * FROM test_reference_ranges WHERE test_id=? ORDER BY display_order,id', r => [
          r.gender,
          r.age_min != null || r.age_max != null ? `${r.age_min ?? ''}-${r.age_max ?? ''} ${r.age_unit || ''}`.trim() : '',
          r.reference_text || `${r.lower_limit ?? ''} - ${r.upper_limit ?? ''}`,
          r.critical_low != null || r.critical_high != null ? `critical ${r.critical_low ?? ''}/${r.critical_high ?? ''}` : ''
        ].filter(Boolean).join(' '));
        list('Result options', 'SELECT * FROM test_result_options WHERE test_id=? ORDER BY display_order,id', r => String(r.option_label || r.option_value));
        list('Specimens', 'SELECT s.name FROM test_specimen_mappings m JOIN specimen_types s ON s.id=m.specimen_type_id WHERE m.test_id=? ORDER BY m.display_order,m.id', r => r.name);
        list('Formula', 'SELECT formula_expression FROM test_formulas WHERE test_id=? AND is_active=1', r => String(r.formula_expression || ''));
        list('Formula tests', `SELECT v.variable_key, t.name FROM test_formula_variables v JOIN test_formulas f ON f.id=v.formula_id
          LEFT JOIN tests t ON t.id=v.source_test_id WHERE f.test_id=? AND f.is_active=1 ORDER BY v.variable_key`, r => `${r.variable_key} = ${r.name || ''}`);
        break;
      case 'profile':
        for (const r of this.all(`SELECT i.item_type, i.header_text, i.side_header, t.name test_name, p.name profile_name FROM profile_items i
          LEFT JOIN tests t ON t.id=i.test_id LEFT JOIN profiles p ON p.id=i.child_profile_id WHERE i.profile_id=? ORDER BY i.priority,i.id`, ref.id)) {
          const type = String(r.item_type || 'TEST').toUpperCase();
          const name = r.test_name || r.profile_name || r.header_text || r.side_header;
          if (name) cells[this.freeKey(cells, `${type === 'PROFILE' ? 'Profile' : type === 'TEST' ? 'Test' : 'Heading'} "${name}"`)] = { v: 'included' };
        }
        marked('Order and headings', 'SELECT item_type,test_id,child_profile_id,header_text,side_header,display_profile_name FROM profile_items WHERE profile_id=? ORDER BY priority,id');
        break;
      case 'consultant':
        marked('Commission profiles', 'SELECT * FROM consultant_commission_profiles WHERE consultant_id=? ORDER BY id');
        marked('Commission rules', 'SELECT item_type,item_id,action,commission_profile_id,custom_type,custom_value FROM consultant_commission_rules WHERE consultant_id=? ORDER BY item_type,item_id');
        marked('Commission item values', 'SELECT item_type,item_id,commission_type,commission_value FROM consultant_commissions WHERE consultant_id=? ORDER BY item_type,item_id');
        marked('Item rates', 'SELECT item_type,item_id,selling_rate,cpt FROM consultant_item_rates WHERE consultant_id=? ORDER BY item_type,item_id');
        list('Commission groups', `SELECT g.name FROM consultant_commission_group_assignments a JOIN commission_groups g ON g.id=a.group_id
          WHERE a.consultant_id=? AND a.active=1 ORDER BY a.priority,g.name`, r => r.name);
        break;
      case 'equipment':
        for (const r of this.all('SELECT m.*, t.name FROM equipment_test_mappings m LEFT JOIN tests t ON t.id=m.test_id WHERE m.equipment_id=? ORDER BY m.sort_order,m.id', ref.id)) {
          cells[this.freeKey(cells, `Code for ${r.name || r.test_name || 'test'}`)] = {
            v: [r.analyzer_code, r.lis_code, r.transform_operator && `${r.transform_operator} ${r.transform_value ?? ''}`, r.is_active ? '' : 'inactive'].filter(Boolean).join(' / ')
          };
        }
        break;
      case 'history_chart':
        list('Tests', 'SELECT t.name, i.is_primary FROM test_history_chart_group_items i LEFT JOIN tests t ON t.id=i.test_id WHERE i.group_id=? ORDER BY i.display_order,i.id', r => `${r.name}${r.is_primary ? ' (main)' : ''}`);
        break;
      case 'commission_group':
        marked('Tests and profiles in group', 'SELECT item_type,item_id FROM commission_group_items WHERE group_id=? ORDER BY item_type,item_id');
        list('Consultants', `SELECT c.name FROM consultant_commission_group_assignments a JOIN consultants c ON c.id=a.consultant_id
          WHERE a.group_id=? AND a.active=1 ORDER BY c.name`, r => r.name);
        break;
    }
  }

  private freeKey(cells: Record<string, Cell>, wanted: string) {
    let key = wanted;
    for (let n = 2; cells[key]; n++) key = `${wanted} (${n})`;
    return key;
  }

  private billSnap(bill: any): Snap {
    const patient = this.get('SELECT * FROM patients WHERE id=?', bill.patient_id) || {};
    const consultant = bill.consultant_id ? this.get('SELECT name FROM consultants WHERE id=?', bill.consultant_id)?.name : '';
    const cells: Record<string, Cell> = {
      'Bill date': { v: String(bill.bill_date || '').slice(0, 16) },
      'Patient': { v: [patient.title, patient.name].filter(Boolean).join(' ') + (patient.patient_no ? ` (${patient.patient_no})` : '') },
      'Age / gender': { v: [patient.age_value ?? patient.age, patient.age_value != null ? String(patient.age_unit || '').toLowerCase() : '', patient.gender].filter(Boolean).join(' ') },
      'Mobile': { v: String(patient.mobile || '') },
      'Consultant': { v: String(consultant || '') },
      'Discount': { v: money(bill.discount) },
      'Total': { v: money(bill.total) },
      'Paid': { v: money(bill.paid) },
      'Payment mode': { v: String(bill.payment_mode || '') },
      'Status': { v: String(bill.status || '') },
      'Cancel reason': { v: String(bill.cancel_reason || '') },
      'Refund': { v: Number(bill.refund_amount || 0) ? money(bill.refund_amount) : '' },
      'Notes': { v: String(bill.notes || '') }
    };
    for (const item of this.all('SELECT * FROM bill_items WHERE bill_id=? ORDER BY priority,id', bill.id)) {
      const word = String(item.item_type || '').toUpperCase() === 'PROFILE' ? 'Profile' : 'Test';
      const discount = Number(item.discount_amount || 0);
      cells[this.freeKey(cells, `${word} "${item.name}"`)] = {
        v: `${money(item.price)}${Number(item.quantity || 1) !== 1 ? ` x ${item.quantity}` : ''}${discount ? `, discount ${money(discount)}` : ''}`
      };
    }
    for (const r of this.all('SELECT * FROM receipts WHERE bill_id=? ORDER BY id', bill.id)) cells[`Receipt ${r.receipt_no}`] = { v: `${money(r.amount)} ${r.payment_mode || ''}`.trim() };
    return { label: String(bill.bill_no || bill.id), status: String(bill.status || '').toUpperCase(), cells };
  }

  private reportSnap(type: string, report: any): Snap {
    const quick = type === 'quick_report';
    const bill = this.get('SELECT b.bill_no, p.name FROM bills b LEFT JOIN patients p ON p.id=b.patient_id WHERE b.id=?', report.bill_id) || {};
    const json = (value: any): Cell => { const text = String(value ?? ''); return { v: text === '{}' || text === '[]' ? '' : text, long: true }; };
    const yes = (value: any): Cell => ({ v: Number(value ?? 1) ? 'Yes' : 'No' });
    const cells: Record<string, Cell> = {
      'Status': { v: String(report.status || '') },
      'Remarks': { v: String(report.remarks || '') },
      'Typed by': { v: String(report.typed_by || '') },
      'Approved by': { v: String(report.approved_by || '') },
      'Cancel reason': { v: String(report.cancel_reason || '') },
      'Profile remarks': json(report.profile_remarks_json),
      'Interpretation': json(report.interpretation_overrides_json),
      'History charts on report': json(report.history_chart_links_json),
      'History pages on report': yes(report.history_pages_on_report),
      'Profile name on report': yes(report.show_profile_name_on_report),
      'Sub heading on report': yes(report.show_sub_header_on_report)
    };
    for (const [column, label] of [['collected_at_override', 'Collected time'], ['reported_at_override', 'Reported time']]) cells[label] = { v: String(report[column] ?? '') };
    const approved: string[] = [];
    const items = this.all(`SELECT * FROM ${quick ? 'quick_report_items' : 'report_items'} WHERE ${quick ? 'quick_report_id' : 'report_id'}=? AND test_id IS NOT NULL ORDER BY id`, report.id);
    for (const item of items) {
      const name = this.freeKey(cells, String(item.test_name || 'Test'));
      const value = String(item.result_value ?? '');
      cells[name] = { v: value && item.unit ? `${value} ${item.unit}` : value };
      cells[`${name}: reference`] = { v: String(item.normal_range || '') };
      if (String(item.result_status || '').toUpperCase() === 'APPROVED') approved.push(String(item.test_name));
    }
    if (!quick) cells['Approved tests'] = { v: approved.join(', ') };
    const label = [quick ? report.report_no : '', bill.bill_no ? `Bill ${bill.bill_no}` : '', bill.name].filter(Boolean).join(' · ');
    return { label: label || String(report.id), status: String(report.status || '').toUpperCase(), cells };
  }

  // ---- Reading -----------------------------------------------------------------------------------------------

  /** Created-by / edited-by for many records at once (lists). */
  stamps(type: string, ids: any[]) {
    const out: Record<number, any> = {};
    const clean = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(x => x > 0))].slice(0, 5000);
    for (let i = 0; i < clean.length; i += 500) {
      const part = clean.slice(i, i + 500);
      const rows = this.all(`SELECT * FROM record_stamps WHERE entity_type=? AND entity_id IN (${part.map(() => '?').join(',')})`, type, ...part);
      for (const row of rows) out[row.entity_id] = row;
    }
    return out;
  }

  list(type: string, id: number) {
    return this.all('SELECT * FROM audit_logs WHERE entity_type=? AND entity_id=? ORDER BY id DESC LIMIT 500', type, Number(id)).map(row => this.rowOut(row));
  }

  /** Everything users did, newest first (admins). Work done while login was off has no user and is left out. */
  activity(filters: any = {}) {
    const where = [
      `(a.entity_type IS NOT NULL OR a.action LIKE 'auth.%' OR a.action IN (${Object.keys(OTHER_ACTIONS).map(k => `'${k}'`).join(',')}))`,
      'a.user_name IS NOT NULL'
    ];
    const args: any[] = [];
    const isDate = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
    if (isDate(filters.from)) { where.push('a.created_at >= ?'); args.push(filters.from); }
    if (isDate(filters.to)) { where.push('a.created_at <= ?'); args.push(`${filters.to} 23:59:59`); }
    if (Number(filters.user_id)) { where.push('a.user_id = ?'); args.push(Number(filters.user_id)); }
    if (filters.type === 'report') where.push("a.entity_type IN ('report','quick_report')");
    else if (TABLES[filters.type]) { where.push('a.entity_type = ?'); args.push(filters.type); }
    const q = String(filters.q || '').trim();
    if (q) { where.push('(a.entity_label LIKE ? OR a.details LIKE ? OR a.user_name LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const pageSize = 50, page = Math.max(1, Math.floor(Number(filters.page || 1)));
    const sql = `FROM audit_logs a WHERE ${where.join(' AND ')}`;
    const total = Number(this.get(`SELECT COUNT(*) c ${sql}`, ...args)?.c || 0);
    const rows = this.all(`SELECT a.* ${sql} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...args, pageSize, (page - 1) * pageSize).map(r => this.rowOut(r));
    return { rows, total, page, pageSize };
  }

  private rowOut(row: any) {
    let changes: Change[] = [];
    try { changes = JSON.parse(row.changes_json || '[]'); } catch { /* unreadable row: show it without details */ }
    let what = row.details || '', text = '';
    if (!row.entity_type) {
      const auth = String(row.action).startsWith('auth.');
      what = OTHER_ACTIONS[row.action] || AUTH_ACTIONS[row.action] || (auth ? 'App login' : row.action);
      if (auth) text = row.details || '';
      if (row.action === 'settings.save') { try { text = (JSON.parse(row.details).changed || []).join(', '); } catch { /* older row */ } }
    }
    return {
      id: row.id, at: row.created_at, user: row.user_name || '', what, text: text.slice(0, 1000),
      type: row.entity_type || '', type_label: TABLES[row.entity_type]?.word || '', entity_id: row.entity_id || 0, label: row.entity_label || '', changes
    };
  }
}
