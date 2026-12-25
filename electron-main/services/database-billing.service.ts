import { DatabaseCoreService } from './database-core.service';

export abstract class DatabaseBillingService extends DatabaseCoreService {  createBill(payload: any) {
    this.ensureBillingSchema();
    const tx = this.db.transaction(() => {
      const patientId = this.savePatient(payload.patient);
      const billNo = this.nextConfiguredNo('invoice', 'bills', 'bill_no');
      const data = this.prepareBillPayload({ ...payload, paid: 0, cash_received: 0 });
      const chosenDate = this.editedBillDate(payload.bill_date, {});
      const billId = Number(this.db.prepare('INSERT INTO bills(bill_no,patient_id,consultant_id,bill_date,subtotal,discount,discount_type,discount_value,total,paid,due,payment_mode,round_mode,round_off,cash_received,cash_return,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(billNo, patientId, payload.consultant_id || null, chosenDate || this.nowIst(), data.subtotal, data.finalDiscount, data.discountType, data.discountValue, data.total, 0, data.total, data.paymentMode, data.roundMode, data.roundOff, 0, 0, data.notes).lastInsertRowid);
      this.replaceBillItems(billId, data.preparedItems);
      this.db.prepare('UPDATE bills SET doctor_id=?,commission_owner_id=? WHERE id=?')
        .run(+payload.doctor_id || null, this.commissionOwnerFor(payload.consultant_id, payload.doctor_id), billId);
      const patientRow = this.db.prepare('SELECT * FROM patients WHERE id=?').get(+patientId) as any;
      this.setBillPatientSnapshot(billId, this.buildPatientSnapshot(payload.patient || patientRow));
      // Quick Reporting must stay isolated from the normal lab workflow.
      // In quick mode billing creates only bill/bill_items; Report Typing reads those directly.
      if (!this.isQuickReportingEnabled()) {
        this.rebuildReportFromBill(billId);
        this.markBillReportQuickPending(billId);
      }
      this.audit('bill.create', billNo);
      if (chosenDate) this.audit('bill.date', `${billNo}: entered as ${chosenDate}`);
      return billId;
    });
    return this.getBill(tx());
  }

  /** The edited bill date/time as "YYYY-MM-DD HH:mm:ss" (IST), or '' when it was not changed. */
  protected editedBillDate(value: any, existing: any): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    const check = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) : null;
    if (!m || !check || +m[1] < 2000 || check.toISOString().slice(0, 16) !== `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`) {
      throw new Error('Bill date/time is not valid.');
    }
    const minute = `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
    if (minute === String(existing.bill_date || '').replace('T', ' ').slice(0, 16)) return '';
    if (String(existing.status || '').toUpperCase() === 'CANCELLED') throw new Error('The date of a cancelled bill cannot be changed.');
    if (minute > this.nowIst().slice(0, 16)) throw new Error('Bill date/time cannot be in the future.');
    return `${minute}:${m[6] || '00'}`;
  }

  updateBill(payload: any) {
    this.ensureBillingSchema();
    const billId = Number(payload.id || 0);
    if (!billId) throw new Error('Bill id is required for update.');
    const existing = this.db.prepare('SELECT bill_no,bill_date,status,consultant_id,doctor_id,commission_owner_id,patient_id,notes,payment_mode FROM bills WHERE id=?').get(billId) as any;
    if (!existing) throw new Error('Bill not found.');
    const data = this.prepareBillPayload({ ...payload, paid: 0, cash_received: 0 });
    const itemsChanging = this.billItemsChanged(billId, data.preparedItems);
    const patientChanging = this.billPatientOrConsultantChanging(billId, payload, existing);
    this.assertBillUpdateAllowed(billId, {
      itemsChanging,
      patientChanging,
      nextItems: data.preparedItems,
      nextDiscountType: data.discountType,
      nextDiscountValue: data.discountValue,
    });
    const newBillDate = this.editedBillDate(payload.bill_date, existing);
    // Who earns is fixed when the referrer is chosen, so changing a hospital's setting later leaves old bills alone.
    const sameReferrer = (+payload.consultant_id || 0) === (+existing.consultant_id || 0);
    const doctorId = payload.doctor_id === undefined && sameReferrer ? existing.doctor_id : +payload.doctor_id || null;
    const wasOwner = Number(existing.commission_owner_id ?? existing.consultant_id ?? 0);
    const owner = sameReferrer && (+doctorId || 0) === (+existing.doctor_id || 0) ? existing.commission_owner_id : this.commissionOwnerFor(payload.consultant_id, doctorId);
    const ownerChanged = Number(owner ?? payload.consultant_id ?? 0) !== wasOwner;
    if (ownerChanged && this.db.prepare("SELECT 1 FROM bill_items WHERE bill_id=? AND UPPER(COALESCE(commission_status,''))='PAID'").get(billId)) {
      throw new Error('Commission on this bill is already paid. Void that settlement before changing the referrer.');
    }
    const tx = this.db.transaction(() => {
      // Approved or held commission belonged to the earlier referrer; it is worked out again for the new one.
      if (ownerChanged) this.db.prepare("UPDATE bill_items SET commission_status='GENERATED',commission_amount=0,commission_approved_at=NULL,commission_hold_reason=NULL WHERE bill_id=? AND UPPER(COALESCE(commission_status,'')) IN ('APPROVED','HELD')").run(billId);
      this.db.prepare('UPDATE bills SET doctor_id=?,commission_owner_id=? WHERE id=?').run(doctorId, owner, billId);
      const patientId = this.savePatient(payload.patient);
      this.replaceBillItems(billId, data.preparedItems);
      this.db.prepare('UPDATE bills SET patient_id=?,consultant_id=?,subtotal=?,discount=?,discount_type=?,discount_value=?,total=?,payment_mode=?,round_mode=?,round_off=?,cash_received=?,cash_return=?,notes=? WHERE id=?')
        .run(patientId, payload.consultant_id || null, data.subtotal, data.finalDiscount, data.discountType, data.discountValue, data.total, payload.payment_mode || 'Cash', data.roundMode, data.roundOff, 0, 0, data.notes, billId);
      if (newBillDate) {
        this.db.prepare('UPDATE bills SET bill_date=? WHERE id=?').run(newBillDate, billId);
        this.audit('bill.date', `${existing.bill_no}: ${existing.bill_date || '-'} -> ${newBillDate}`);
      }
      this.recalculateBillPayment(billId);
      const patientRow = this.db.prepare('SELECT * FROM patients WHERE id=?').get(+patientId) as any;
      this.setBillPatientSnapshot(billId, this.buildPatientSnapshot(payload.patient || patientRow));
      // Quick Reporting must not rebuild/create Pending Request, Collection, or normal report rows.
      if (!this.isQuickReportingEnabled()) {
        this.rebuildReportFromBill(billId);
        this.markBillReportQuickPending(billId);
      }
      this.audit('bill.update', existing.bill_no);
      return billId;
    });
    return this.getBill(tx());
  }

  protected isBillingEditSettingEnabled(key: string): boolean {
    return String(this.getSetting(key, 'false')).toLowerCase() === 'true';
  }

  protected assertBillUpdateAllowed(billId: number, opts: {
    itemsChanging: boolean;
    patientChanging: boolean;
    nextItems: any[];
    nextDiscountType?: string;
    nextDiscountValue?: number;
  }) {
    const unsettled = this.isBillFullyUnsettled(billId);
    const billDiscountChanging = this.billDiscountChanged(billId, opts.nextDiscountType, opts.nextDiscountValue);
    const rateOnly = opts.itemsChanging && this.billItemsOnlyRateOrDiscountChanged(billId, opts.nextItems);
    const pricingOnly = (rateOnly || (!opts.itemsChanging && billDiscountChanging)) && !opts.patientChanging;

    // Once any receipt / part payment exists, rate and all discounts are locked.
    if (!unsettled) {
      if (opts.itemsChanging && this.billItemsRateOrDiscountChanged(billId, opts.nextItems)) {
        throw new Error('Rate and discount cannot be edited after a receipt or part payment is recorded for this bill.');
      }
      if (billDiscountChanging) {
        throw new Error('Bill discount cannot be edited after a receipt or part payment is recorded for this bill.');
      }
    }

    if (!this.isQuickReportingEnabled()) {
      // Unsettled bills may still change rates/discounts even after collection/report work started.
      if (!(unsettled && pricingOnly)) this.assertBillEditableForClinicalWorkflow(billId);
      return;
    }
    // Quick Reporting: default whole-bill lock when finished items exist, unless opt-in settings unlock parts.
    const allowItems = this.isBillingEditSettingEnabled('billing.edit.allowItemsAfterWorkflow');
    const allowPatient = this.isBillingEditSettingEnabled('billing.edit.allowPatientAfterWorkflow');
    if (opts.itemsChanging) {
      if (unsettled && rateOnly) {
        // Allow rate/discount edits on fully unsettled bills (no receipt yet).
        this.assertQuickBillFinishedItemsPreserved(billId, opts.nextItems, { allowRateEdit: true });
      } else if (allowItems) {
        this.assertQuickBillFinishedItemsPreserved(billId, opts.nextItems, { allowRateEdit: false });
      } else {
        this.assertQuickBillFullyPending(billId);
      }
    }
    if (opts.patientChanging && !allowPatient) {
      this.assertQuickBillFullyPending(billId);
    }
    if (!opts.itemsChanging && !opts.patientChanging && !allowItems && !allowPatient) {
      // Unsettled bill-level discount-only edits stay allowed; other fields follow quick lock.
      if (!(unsettled && billDiscountChanging)) {
        this.assertQuickBillFullyPending(billId);
      }
    }
  }

  protected billDiscountChanged(billId: number, nextDiscountType?: string, nextDiscountValue?: number): boolean {
    const row = this.db.prepare('SELECT discount_type,discount_value FROM bills WHERE id=?').get(billId) as any;
    if (!row) return false;
    if (this.normalizeBillDiscountType(nextDiscountType) !== this.normalizeBillDiscountType(row.discount_type)) return true;
    return (+(nextDiscountValue ?? 0) || 0) !== (+row.discount_value || 0);
  }

  protected billHasReceipts(billId: number): boolean {
    return +((this.db.prepare('SELECT COUNT(*) c FROM receipts WHERE bill_id=?').get(billId) as any)?.c || 0) > 0;
  }

  /** Fully unsettled = no receipts created and paid amount is still zero. */
  protected isBillFullyUnsettled(billId: number): boolean {
    if (this.billHasReceipts(billId)) return false;
    const paid = +((this.db.prepare('SELECT COALESCE(paid,0) paid FROM bills WHERE id=?').get(billId) as any)?.paid || 0);
    return paid <= 0;
  }

  /** True when item set/ids/qty are unchanged and only price or line discount fields differ. */
  protected billItemsOnlyRateOrDiscountChanged(billId: number, nextItems: any[]): boolean {
    const current = this.db.prepare('SELECT item_type,item_id,name,quantity,price,discount_type,discount_value,discount_amount,net_amount,priority FROM bill_items WHERE bill_id=? ORDER BY priority,name,id').all(billId) as any[];
    const next = Array.isArray(nextItems) ? nextItems : [];
    if (current.length !== next.length) return false;
    const keyOf = (r: any) => `${String(r.item_type || '').toUpperCase()}:${+r.item_id || 0}`;
    const currentKeys = current.map(keyOf).sort();
    const nextKeys = next.map(keyOf).sort();
    if (JSON.stringify(currentKeys) !== JSON.stringify(nextKeys)) return false;
    for (const row of current) {
      const match = next.find((n: any) => keyOf(n) === keyOf(row));
      if (!match) return false;
      if ((+match.quantity || 0) !== (+row.quantity || 0)) return false;
    }
    // Same lines/qty — any remaining difference is rate/discount (or equivalent net).
    return this.billItemsChanged(billId, next);
  }

  /** True if any line's price or discount fields differ from the saved bill. */
  protected billItemsRateOrDiscountChanged(billId: number, nextItems: any[]): boolean {
    const current = this.db.prepare('SELECT item_type,item_id,price,discount_type,discount_value FROM bill_items WHERE bill_id=?').all(billId) as any[];
    const next = Array.isArray(nextItems) ? nextItems : [];
    const keyOf = (r: any) => `${String(r.item_type || '').toUpperCase()}:${+r.item_id || 0}`;
    for (const row of current) {
      const match = next.find((n: any) => keyOf(n) === keyOf(row));
      if (!match) continue;
      if ((+match.price || 0) !== (+row.price || 0)) return true;
      if (this.normalizeBillDiscountType(match.discount_type) !== this.normalizeBillDiscountType(row.discount_type)) return true;
      if ((+match.discount_value || 0) !== (+row.discount_value || 0)) return true;
    }
    // New lines also count as rate entry after payment — block adding priced items with different rates via this check only when matching ids; structural add/remove is handled elsewhere.
    for (const row of next) {
      const match = current.find((c: any) => keyOf(c) === keyOf(row));
      if (!match) continue;
      if ((+row.price || 0) !== (+match.price || 0)) return true;
      if (this.normalizeBillDiscountType(row.discount_type) !== this.normalizeBillDiscountType(match.discount_type)) return true;
      if ((+row.discount_value || 0) !== (+match.discount_value || 0)) return true;
    }
    return false;
  }

  protected billItemsChanged(billId: number, nextItems: any[]): boolean {
    const current = this.db.prepare('SELECT item_type,item_id,name,quantity,price,discount_type,discount_value,discount_amount,net_amount,priority FROM bill_items WHERE bill_id=? ORDER BY priority,name,id').all(billId) as any[];
    const norm = (rows: any[]) => rows.map((r: any) => ({
      item_type: String(r.item_type || '').toUpperCase(),
      item_id: +r.item_id || 0,
      name: String(r.name || ''),
      quantity: +r.quantity || 0,
      price: +r.price || 0,
      discount_type: this.normalizeBillDiscountType(r.discount_type),
      discount_value: +r.discount_value || 0,
      discount_amount: +r.discount_amount || 0,
      net_amount: +r.net_amount || 0,
      priority: +r.priority || 0
    }));
    return JSON.stringify(norm(current)) !== JSON.stringify(norm(nextItems || []));
  }

  protected billPatientOrConsultantChanging(billId: number, payload: any, existing: any): boolean {
    const nextConsultant = payload.consultant_id || null;
    const prevConsultant = existing?.consultant_id || null;
    if (String(nextConsultant || '') !== String(prevConsultant || '')) return true;
    if (payload.doctor_id !== undefined && (+payload.doctor_id || 0) !== (+existing?.doctor_id || 0)) return true;
    const snap = (() => {
      try {
        const raw = (this.db.prepare('SELECT patient_snapshot_json FROM bills WHERE id=?').get(billId) as any)?.patient_snapshot_json;
        return raw ? JSON.parse(String(raw)) : {};
      } catch { return {}; }
    })();
    const p = payload.patient || {};
    const keys = ['title','name','dob','age','age_value','age_unit','gender','relation_type','guardian_name','guardian_mobile','mobile','email','address','history'];
    return keys.some((k) => String(p[k] ?? '').trim() !== String(snap[k] ?? '').trim());
  }

  protected finishedQuickTestIdsForBill(billId: number): Set<number> {
    this.ensureQuickReportingSchema();
    const rows = this.db.prepare(`SELECT DISTINCT qri.test_id
      FROM quick_reports qr
      JOIN quick_report_items qri ON qri.quick_report_id=qr.id
      WHERE qr.bill_id=?
        AND UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
        AND qri.test_id IS NOT NULL`).all(billId) as any[];
    return new Set(rows.map((r: any) => +r.test_id).filter(Boolean));
  }

  protected profileTestIds(profileId: number): number[] {
    return (this.db.prepare('SELECT test_id FROM profile_tests WHERE profile_id=?').all(profileId) as any[])
      .map((r: any) => +r.test_id).filter(Boolean);
  }

  protected billItemIsQuickFinished(item: any, finishedTestIds: Set<number>): boolean {
    const type = String(item?.item_type || 'TEST').toUpperCase();
    const id = +item?.item_id || 0;
    if (!id || !finishedTestIds.size) return false;
    if (type === 'PROFILE') return this.profileTestIds(id).some((tid) => finishedTestIds.has(tid));
    return finishedTestIds.has(id);
  }

  /** Align legacy bill discount labels with prepareBillPayload (amount → VALUE). */
  protected normalizeBillDiscountType(value: any): 'PERCENT' | 'VALUE' {
    const raw = String(value || 'VALUE').trim().toUpperCase();
    if (raw === 'PERCENT' || raw === '%') return 'PERCENT';
    return 'VALUE';
  }

  protected assertQuickBillFinishedItemsPreserved(billId: number, nextItems: any[], opts: { allowRateEdit?: boolean } = {}) {
    const finishedTestIds = this.finishedQuickTestIdsForBill(billId);
    if (!finishedTestIds.size) return;
    const allowRateEdit = !!opts.allowRateEdit;
    const current = this.db.prepare('SELECT item_type,item_id,name,quantity,price,discount_type,discount_value,net_amount FROM bill_items WHERE bill_id=?').all(billId) as any[];
    const finishedCurrent = current.filter((row) => this.billItemIsQuickFinished(row, finishedTestIds));
    for (const row of finishedCurrent) {
      const match = (nextItems || []).find((n: any) =>
        String(n.item_type || '').toUpperCase() === String(row.item_type || '').toUpperCase()
        && +n.item_id === +row.item_id
      );
      if (!match) {
        throw new Error(`Cannot remove finished Quick Reporting item: ${row.name || 'Test'}.`);
      }
      // Only block real clinical edits. Ignore legacy discount_type aliases (e.g. "amount" vs "VALUE")
      // so adding new unfinished lines is allowed when billing.edit.allowItemsAfterWorkflow is on.
      // When the bill is fully unsettled / has no receipt, rate and discount may still change.
      if (allowRateEdit) {
        if ((+match.quantity || 0) !== (+row.quantity || 0)) {
          throw new Error(`Cannot change finished Quick Reporting item: ${row.name || 'Test'}.`);
        }
        continue;
      }
      const same =
        (+match.quantity || 0) === (+row.quantity || 0)
        && (+match.price || 0) === (+row.price || 0)
        && this.normalizeBillDiscountType(match.discount_type) === this.normalizeBillDiscountType(row.discount_type)
        && (+match.discount_value || 0) === (+row.discount_value || 0);
      if (!same) {
        throw new Error(`Cannot change finished Quick Reporting item: ${row.name || 'Test'}.`);
      }
    }
  }

  protected assertQuickBillFullyPending(billId: number) {
    this.ensureQuickReportingSchema();
    const active = this.db.prepare(`SELECT COUNT(*) c
      FROM quick_reports qr
      JOIN quick_report_items qri ON qri.quick_report_id=qr.id
      WHERE qr.bill_id=?
        AND UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
        AND qri.test_id IS NOT NULL`).get(billId) as any;
    if ((+active?.c || 0) > 0) {
      throw new Error('Bill edit/delete blocked. Some billed items are already saved in Quick Reporting. Delete those finished quick reports first so all items return to Pending.');
    }
  }

  protected assertBillEditableForClinicalWorkflow(billId: number) {
    if (this.isQuickReportingEnabled()) {
      this.assertQuickBillFullyPending(billId);
      return;
    }
    const locked = this.db.prepare(`SELECT ri.test_name, COALESCE(ri.collection_status,'PENDING') collection_status, COALESCE(ri.result_status,'PENDING') result_status, COALESCE(r.status,'DRAFT') report_status
      FROM reports r JOIN report_items ri ON ri.report_id=r.id
      WHERE r.bill_id=? AND ri.test_id IS NOT NULL
        AND (COALESCE(ri.collection_status,'PENDING') <> 'PENDING' OR COALESCE(ri.result_status,'PENDING') <> 'PENDING' OR COALESCE(r.status,'DRAFT') NOT IN ('DRAFT','PENDING'))
      LIMIT 6`).all(billId) as any[];
    if (!locked.length) return;
    const names = locked.slice(0,5).map((x:any)=>x.test_name || 'Test').join(', ');
    const more = locked.length > 5 ? ` +${locked.length-5} more` : '';
    throw new Error(`Bill edit blocked. Collection/report workflow has started for: ${names}${more}. Use Cancel Test / Correction / Recollection flow instead of editing bill items directly.`);
  }

  protected replaceBillItems(billId: number, items: any[]) {
    const previous = this.db.prepare(`SELECT id, item_type, item_id, quantity, price, net_amount, running_cost, extra_deduction,
      commission_amount, profit_amount, commission_profile_name, commission_rule_source, commission_status,
      commission_approved_at, commission_paid_at, commission_hold_reason, commission_settlement_id,
      commission_formula, commission_formula_values, commission_group_id, commission_rule_version
      FROM bill_items WHERE bill_id=? ORDER BY id`).all(billId) as any[];
    const previousById = new Map<number, any>();
    const previousByKey = new Map<string, any[]>();
    const protectedQueues = new Map<string, any[]>();
    for (const row of previous) {
      previousById.set(+row.id, row);
      const key = `${String(row.item_type || '').toUpperCase()}:${Number(row.item_id || 0)}`;
      const list = previousByKey.get(key) || [];
      list.push(row);
      previousByKey.set(key, list);
      if (!this.isProtectedCommissionStatus(row.commission_status)) continue;
      const protectedList = protectedQueues.get(key) || [];
      protectedList.push(row);
      protectedQueues.set(key, protectedList);
    }

    // One protected prior → one incoming line. Never clone PAID/APPROVED/HELD onto every duplicate key.
    for (const i of items) {
      const key = `${String(i.item_type || '').toUpperCase()}:${Number(i.item_id || 0)}`;
      let prior: any = null;
      const preferredId = +i._prior_bill_item_id || 0;
      if (preferredId && previousById.has(preferredId) && this.isProtectedCommissionStatus(previousById.get(preferredId).commission_status)) {
        prior = previousById.get(preferredId);
        const queue = protectedQueues.get(key) || [];
        const idx = queue.findIndex((r: any) => +r.id === preferredId);
        if (idx >= 0) queue.splice(idx, 1);
      } else {
        prior = (protectedQueues.get(key) || []).shift() || null;
      }
      if (!prior) continue;
      i.running_cost = +prior.running_cost || 0;
      i.extra_deduction = +prior.extra_deduction || 0;
      i.commission_amount = +prior.commission_amount || 0;
      i.profit_amount = +prior.profit_amount || 0;
      i.commission_profile_name = prior.commission_profile_name || '';
      i.commission_rule_source = prior.commission_rule_source || '';
      i.commission_status = prior.commission_status || 'APPROVED';
      i.commission_approved_at = prior.commission_approved_at || null;
      i.commission_paid_at = prior.commission_paid_at || null;
      i.commission_hold_reason = prior.commission_hold_reason || null;
      i.commission_settlement_id = prior.commission_settlement_id || null;
      i.commission_formula = prior.commission_formula || '';
      i.commission_formula_values = prior.commission_formula_values || '';
      i.commission_group_id = prior.commission_group_id || null;
      i.commission_rule_version = prior.commission_rule_version || 1;
      i._commission_locked = true;
      i._prior_bill_item_id = +prior.id;
    }

    for (const [, queue] of protectedQueues) {
      for (const prior of queue) {
        const st = String(prior.commission_status || '').toUpperCase();
        throw new Error(
          `Cannot remove ${st.toLowerCase()} commission item (${String(prior.item_type)} #${prior.item_id}). ` +
          (st === 'PAID' || st === 'REVERSAL_PENDING'
            ? 'Paid commission must remain on the bill or be reversed via settlement workflow.'
            : 'Approved/held commission must remain on the bill or be cancelled via commission workflow.')
        );
      }
    }

    // Upsert by identity so commission_settlement_items / quick_report_items keep stable bill_item ids.
    const keepIds = new Set<number>();
    const claimedIds = new Set<number>();
    const update = this.db.prepare(`UPDATE bill_items SET
      name=?, department_name=?, quantity=?, price=?, total=?, priority=?, side_header=?,
      discount_type=?, discount_value=?, discount_amount=?, net_amount=?,
      running_cost=?, extra_deduction=?, commission_amount=?, profit_amount=?,
      commission_profile_name=?, commission_rule_source=?, commission_status=?,
      commission_approved_at=?, commission_paid_at=?, commission_hold_reason=?, commission_settlement_id=?,
      commission_formula=?, commission_formula_values=?, commission_group_id=?, commission_rule_version=?
      WHERE id=? AND bill_id=?`);
    const insert = this.db.prepare('INSERT INTO bill_items(bill_id,item_type,item_id,name,department_name,quantity,price,total,priority,side_header,discount_type,discount_value,discount_amount,net_amount,running_cost,extra_deduction,commission_amount,profit_amount,commission_profile_name,commission_rule_source,commission_status,commission_approved_at,commission_paid_at,commission_hold_reason,commission_settlement_id,commission_formula,commission_formula_values,commission_group_id,commission_rule_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const i of items) {
      const key = `${String(i.item_type || '').toUpperCase()}:${Number(i.item_id || 0)}`;
      const pool = previousByKey.get(key) || [];
      let prior: any = null;
      const preferredId = +i._prior_bill_item_id || 0;
      if (preferredId && !claimedIds.has(preferredId)) {
        const idx = pool.findIndex((r: any) => +r.id === preferredId);
        if (idx >= 0) prior = pool.splice(idx, 1)[0];
      }
      if (!prior) {
        while (pool.length && claimedIds.has(+pool[0].id)) pool.shift();
        prior = pool.shift() || null;
      }
      const vals = [
        i.name, i.department_name || '', i.quantity, i.price, i.net_amount, +i.priority || 0, i.side_header || '',
        i.discount_type, i.discount_value, i.discount_amount, i.net_amount,
        +i.running_cost || 0, +i.extra_deduction || 0, +i.commission_amount || 0, +i.profit_amount || 0,
        i.commission_profile_name || '', i.commission_rule_source || '', i.commission_status || 'GENERATED',
        i.commission_approved_at || null, i.commission_paid_at || null, i.commission_hold_reason || null, i.commission_settlement_id || null,
        i.commission_formula || '', i.commission_formula_values || '', i.commission_group_id || null, i.commission_rule_version || 1
      ];
      if (prior?.id) {
        update.run(...vals, prior.id, billId);
        keepIds.add(+prior.id);
        claimedIds.add(+prior.id);
      } else {
        insert.run(billId, i.item_type, i.item_id, ...vals);
      }
    }
    for (const row of previous) {
      if (keepIds.has(+row.id)) continue;
      this.db.prepare('DELETE FROM bill_items WHERE id=? AND bill_id=?').run(row.id, billId);
    }
    const lockedCount = items.filter((i:any) => i._commission_locked).length;
    if (lockedCount) this.audit('commission.recalc.skipped', JSON.stringify({ billId, lockedCount }));
  }


  protected patientAgeInYears(age: any, ageUnit: any) {
    const days = this.ageValueInDays(age, ageUnit);
    return days === null ? null : days / 365.25;
  }

  protected ageValueInDays(age: any, ageUnit: any) {
    const n = Number(age);
    if (!Number.isFinite(n)) return null;
    const unit = String(ageUnit || 'YEARS').toUpperCase();
    if (unit.startsWith('DAY')) return n;
    if (unit.startsWith('WEEK')) return n * 7;
    if (unit.startsWith('MONTH')) return n * 30.4375;
    return n * 365.25;
  }

  protected patientAgeInDays(patient: any) {
    const rawAge = patient?.age_value ?? patient?.ageValue ?? patient?.age;
    const rawUnit = patient?.age_unit ?? patient?.ageUnit ?? 'YEARS';
    // Prefer numeric age_value; fall back to leading number from free-text age.
    if (rawAge !== null && rawAge !== undefined && rawAge !== '' && Number.isFinite(Number(rawAge))) {
      return this.ageValueInDays(rawAge, rawUnit);
    }
    const match = String(rawAge || '').trim().match(/^(\d+(?:\.\d+)?)/);
    if (!match) return null;
    return this.ageValueInDays(match[1], rawUnit);
  }

  protected normalizeReferenceGender(value: any) {
    const compact = String(value || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (!compact || compact === 'ALL' || compact === 'ANY' || compact === 'GENERAL') return 'ALL';
    if (compact === 'OTHER' || compact === 'OTHERS' || compact === 'UNKNOWN' || compact === 'TRANS' || compact === 'NB' || compact === 'NONBINARY') return 'OTHER';
    if (compact === 'F' || compact.startsWith('FEMALE') || compact === 'MS' || compact === 'MRS' || compact === 'MISS' || compact.includes('WOMAN') || compact.includes('GIRL')) return 'FEMALE';
    if (compact === 'M' || compact.startsWith('MALE') || compact === 'MR' || compact === 'MASTER' || compact.includes('MAN') || compact.includes('BOY')) return 'MALE';
    if (compact.includes('FEMALE')) return 'FEMALE';
    if (compact.includes('MALE')) return 'MALE';
    return 'OTHER';
  }

  protected referenceRuleMatchesAge(rule: any, patientAgeDays: number | null) {
    const hasMin = !(rule?.age_min === null || rule?.age_min === undefined || rule?.age_min === '');
    const hasMax = !(rule?.age_max === null || rule?.age_max === undefined || rule?.age_max === '');
    if (!hasMin && !hasMax) return { matches: true, specificity: 0 };
    if (patientAgeDays === null) return { matches: false, specificity: 0 };
    const minDays = hasMin ? this.ageValueInDays(rule.age_min, rule.age_unit || 'YEARS') : null;
    const maxDays = hasMax ? this.ageValueInDays(rule.age_max, rule.age_unit || 'YEARS') : null;
    if (minDays !== null && patientAgeDays < minDays) return { matches: false, specificity: 0 };
    if (maxDays !== null && patientAgeDays > maxDays) return { matches: false, specificity: 0 };
    return { matches: true, specificity: 2 + (hasMin ? 1 : 0) + (hasMax ? 1 : 0) };
  }

  protected pickReferenceRange(testId: number, patient: any) {
    const ranges = this.db.prepare('SELECT * FROM test_reference_ranges WHERE test_id=? AND is_active=1 ORDER BY display_order,id').all(testId) as any[];
    if (!ranges.length) return null;
    const patientGender = this.normalizeReferenceGender(patient?.gender);
    const patientAgeDays = this.patientAgeInDays(patient);
    const scored = ranges.map((r: any) => {
      const ruleGender = this.normalizeReferenceGender(r.gender || 'ALL');
      const age = this.referenceRuleMatchesAge(r, patientAgeDays);
      if (!age.matches) return null;
      let genderScore = 0;
      if (ruleGender === patientGender) genderScore = 3;
      else if (ruleGender === 'ALL') genderScore = 1;
      else if (ruleGender === 'OTHER' && patientGender === 'OTHER') genderScore = 3;
      else return null;
      return { rule: r, score: (age.specificity * 10) + genderScore };
    }).filter(Boolean) as Array<{ rule: any; score: number }>;
    if (!scored.length) {
      // Fallback: gender then ALL, ignoring age (legacy rows / missing patient age).
      return ranges.find((r: any) => this.normalizeReferenceGender(r.gender || 'ALL') === patientGender)
        || ranges.find((r: any) => this.normalizeReferenceGender(r.gender || 'ALL') === 'ALL')
        || ranges[0]
        || null;
    }
    scored.sort((a, b) => b.score - a.score);
    return scored[0].rule;
  }

  protected globalReportFlagsEnabled() {
    const enabled = String(this.getSetting('report.simple.tableFlagsEnabled', 'true')).toLowerCase() !== 'false';
    const mode = String(this.getSetting('report.simple.tableFlagMode', 'critical_flag_abnormal') || '').trim().toLowerCase();
    return enabled && mode !== 'none' && mode !== 'range_only';
  }

  protected selectedReferenceTextForItem(item: any, patient: any) {
    if (!item?.test_id) return '';
    const ref = this.pickReferenceRange(+item.test_id, patient);
    return String(ref?.reference_text || item?.normal_range || '').trim();
  }

  protected selectedReferenceFlagEnabled(item: any, patient: any) {
    if (!item?.test_id) return false;
    const ref = this.pickReferenceRange(+item.test_id, patient);
    return !!ref && Number(ref.flag_enabled ?? 1) !== 0;
  }

  /** Parse plain N / <N / >N. Invalid or ambiguous forms → null mode (no Auto flag). */
  protected parseResultNumeric(value: any): { mode: 'EQ' | 'LT' | 'GT' | null; n: number | null; raw: string } {
    const raw = String(value ?? '').replace(/,/g, '').trim();
    if (!raw) return { mode: null, n: null, raw };
    const ineq = raw.match(/^([<>])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
    if (ineq) {
      const n = Number(ineq[2]);
      if (!Number.isFinite(n)) return { mode: null, n: null, raw };
      return { mode: ineq[1] === '<' ? 'LT' : 'GT', n, raw };
    }
    const eq = raw.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
    if (eq) {
      const n = Number(eq[1]);
      if (!Number.isFinite(n)) return { mode: null, n: null, raw };
      return { mode: 'EQ', n, raw };
    }
    return { mode: null, n: null, raw };
  }

  protected emptyResultFlags(source: 'AUTO' | 'MANUAL' = 'AUTO', display: 'ARROW' | 'COLOR' = 'ARROW') {
    return { flag_status: '', is_critical: 0, critical_message: '', flag_source: source, flag_display: display };
  }

  /**
   * Auto: proven-out inequality rules for N / <N / >N.
   * Manual: sticky flag_status / is_critical / flag_display from the client until Auto is chosen again.
   */
  protected applyResultFlagsToItem(item: any, patient: any) {
    const source = String(item?.flag_source || 'AUTO').trim().toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
    const display = String(item?.flag_display || 'ARROW').trim().toUpperCase() === 'COLOR' ? 'COLOR' : 'ARROW';

    if (source === 'MANUAL') {
      const status = String(item?.flag_status || '').trim().toUpperCase();
      const flag_status = status === 'LOW' || status === 'HIGH' ? status : '';
      const is_critical = flag_status && Number(item?.is_critical) ? 1 : 0;
      const critical_message = !flag_status
        ? ''
        : (String(item?.critical_message || '').trim()
          || (is_critical ? (flag_status === 'LOW' ? 'Critical low (manual)' : 'Critical high (manual)') : ''));
      return {
        flag_status,
        is_critical,
        critical_message,
        flag_source: 'MANUAL',
        flag_display: flag_status ? display : 'ARROW'
      };
    }

    if (!item?.test_id) return this.emptyResultFlags();
    if (!this.globalReportFlagsEnabled()) return this.emptyResultFlags();
    const ref = this.pickReferenceRange(+item.test_id, patient);
    if (!ref || Number(ref.flag_enabled ?? 1) === 0) return this.emptyResultFlags();

    const parsed = this.parseResultNumeric(item.result_value);
    if (!parsed.mode || parsed.n === null) return this.emptyResultFlags();
    const value = parsed.n;
    const mode = parsed.mode;

    const low = ref.lower_limit === null || ref.lower_limit === undefined || ref.lower_limit === '' ? null : Number(ref.lower_limit);
    const high = ref.upper_limit === null || ref.upper_limit === undefined || ref.upper_limit === '' ? null : Number(ref.upper_limit);
    const cLow = ref.critical_low === null || ref.critical_low === undefined || ref.critical_low === '' ? null : Number(ref.critical_low);
    const cHigh = ref.critical_high === null || ref.critical_high === undefined || ref.critical_high === '' ? null : Number(ref.critical_high);
    const lowOk = low !== null && Number.isFinite(low);
    const highOk = high !== null && Number.isFinite(high);
    if (lowOk && highOk && (low as number) > (high as number)) return this.emptyResultFlags();

    if (cLow !== null && Number.isFinite(cLow) && (mode === 'EQ' || mode === 'LT') && value <= cLow) {
      return { flag_status: 'LOW', is_critical: 1, critical_message: `Critical low: ${mode === 'LT' ? '<' : ''}${value} <= ${cLow}`, flag_source: 'AUTO', flag_display: 'ARROW' };
    }
    if (cHigh !== null && Number.isFinite(cHigh) && (mode === 'EQ' || mode === 'GT') && value >= cHigh) {
      return { flag_status: 'HIGH', is_critical: 1, critical_message: `Critical high: ${mode === 'GT' ? '>' : ''}${value} >= ${cHigh}`, flag_source: 'AUTO', flag_display: 'ARROW' };
    }

    let flag = '';
    if (lowOk) {
      if (mode === 'EQ' && value < (low as number)) flag = 'LOW';
      else if (mode === 'LT' && value <= (low as number)) flag = 'LOW';
    }
    if (highOk) {
      if (mode === 'EQ' && value > (high as number)) flag = 'HIGH';
      else if (mode === 'GT' && value >= (high as number)) flag = 'HIGH';
    }
    return { flag_status: flag, is_critical: 0, critical_message: '', flag_source: 'AUTO', flag_display: 'ARROW' };
  }

  protected formulaDependencyStatus(testId: number, reportItems: any[]) {
    const formula = this.db.prepare('SELECT * FROM test_formulas WHERE test_id=? AND is_active=1 ORDER BY id DESC LIMIT 1').get(testId) as any;
    if (!formula?.id) return '';
    const vars = this.db.prepare('SELECT * FROM test_formula_variables WHERE formula_id=?').all(formula.id) as any[];
    const missing = vars.filter(v => !reportItems.some((ri:any) => +ri.test_id === +v.source_test_id && String(ri.result_value || '').trim() !== '')).map(v => v.variable_key);
    return missing.length ? `Missing dependency: ${missing.join(', ')}` : 'Dependencies OK';
  }

  protected validateProfileItems(profileId:number, items:any[]) {
    const problems:string[] = [];
    const testSeen = new Set<number>();
    const profileSeen = new Set<number>();
    const visit = (pid:number, path:number[]) => {
      if (path.includes(pid)) { problems.push('Circular profile nesting is not allowed.'); return; }
      const rows = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(pid) as any[];
      for (const row of rows) {
        const type = String(row.item_type || 'TEST').toUpperCase();
        if (type === 'TEST' && row.test_id) {
          const tid = +row.test_id;
          if (testSeen.has(tid)) problems.push(`Duplicate test detected through nested profile: ${tid}`);
          testSeen.add(tid);
        } else if (type === 'PROFILE' && row.child_profile_id) {
          const cid = +row.child_profile_id;
          if (profileSeen.has(cid)) problems.push(`Duplicate nested profile detected: ${cid}`);
          profileSeen.add(cid); visit(cid, [...path, pid]);
        }
      }
    };
    for (const x of items || []) {
      const type = String(x.item_type || 'TEST').toUpperCase();
      if (type === 'TEST') {
        const tid = +x.test_id || 0;
        if (!tid) continue;
        if (testSeen.has(tid)) problems.push(`Duplicate test selected: ${tid}`);
        testSeen.add(tid);
        const t = this.db.prepare('SELECT code,name,active,billable,active_for_reporting FROM tests WHERE id=?').get(tid) as any;
        if (t) {
          const label = `${t.code || ''} ${t.name || ''}`.trim();
          if (Number(t.active) !== 1) problems.push(`Inactive test included: ${label}`);
          if (Number(t.billable) !== 1) problems.push(`Test inactive for billing: ${label}`);
          if (Number(t.active_for_reporting ?? 1) !== 1) problems.push(`Test inactive for reporting: ${label}`);
        }
      } else if (type === 'PROFILE') {
        const cid = +x.profile_id || +x.child_profile_id || 0;
        if (!cid) continue;
        if (cid === profileId) problems.push('Profile cannot contain itself.');
        if (profileSeen.has(cid)) problems.push(`Duplicate nested profile selected: ${cid}`);
        profileSeen.add(cid);
        const p = this.db.prepare('SELECT code,name,active,billable,active_for_reporting FROM profiles WHERE id=?').get(cid) as any;
        if (p) {
          const label = `${p.code || ''} ${p.name || ''}`.trim();
          if (Number(p.active) !== 1) problems.push(`Inactive profile included: ${label}`);
          if (Number(p.billable) !== 1) problems.push(`Profile inactive for billing: ${label}`);
          if (Number(p.active_for_reporting ?? 1) !== 1) problems.push(`Profile inactive for reporting: ${label}`);
        }
        visit(cid, [profileId]);
      }
    }
    return Array.from(new Set(problems));
  }


  protected repairCollectedReportProfileSources(reportId: number, billId: number) {
    // Do not delete collected report_items: specimen_collection_tests keeps FK references to them.
    // Instead, reconcile the current billed TEST/PROFILE tree into report_items and repair the
    // profile/card source on existing rows. Empty profile headings must never be shown.
    const sourceByTest = new Map<number, { sourceProfileId: number | null; sourceProfileName: string; order: number }>();
    let seq = 0;
    const profileDisplayName = (profile:any, fallback='Profile / group') => String(profile?.display_name || profile?.name || fallback || 'Profile / group').trim();
    const rememberTest = (testId:number, sourceProfileId:any, sourceProfileName:any, fallbackOrder:any=0) => {
      if (!testId || sourceByTest.has(+testId)) return;
      const t = this.db.prepare('SELECT id, report_order, priority FROM tests WHERE id=? AND COALESCE(active_for_reporting,1)=1').get(+testId) as any;
      if (!t?.id) return;
      seq += 1;
      const isSingle = !(+(sourceProfileId || 0)) && !String(sourceProfileName || '').trim();
      const baseOrder = isSingle
        ? (+(t.report_order || t.priority || 0) || 0)
        : (+fallbackOrder || 0);
      sourceByTest.set(+testId, { sourceProfileId: sourceProfileId ? +sourceProfileId : null, sourceProfileName: String(sourceProfileName || '').trim(), order: baseOrder + seq / 1000 });
    };
    const expandProfile = (profileId:number, seen:Set<number>, sourceProfileId:any, sourceProfileName:any, fallbackOrder:any=0) => {
      if (!profileId || seen.has(profileId)) return;
      const nextSeen = new Set(seen); nextSeen.add(profileId);
      const profile = this.db.prepare('SELECT * FROM profiles WHERE id=?').get(profileId) as any;
      if (!profile || Number(profile.active_for_reporting ?? 1) !== 1) return;
      const baseSourceId = sourceProfileId || profile.id || profileId;
      const baseSourceName = String(sourceProfileName || profileDisplayName(profile)).trim();
      const profileItems = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
      const slotBase = +fallbackOrder || 0;
      const localMin = profileItems.length ? Math.min(...profileItems.map((r:any) => +r.priority || 0)) : 0;
      const slotPri = (local:any) => slotBase + (((+local || 0) - localMin) / 1000);
      if (profileItems.length) {
        for (const pi of profileItems) {
          const type = String(pi.item_type || 'TEST').toUpperCase();
          const pri = slotPri(pi.priority);
          if (type === 'TEST') rememberTest(+pi.test_id, baseSourceId, baseSourceName, pri);
          else if (type === 'PROFILE') {
            const child = this.db.prepare('SELECT * FROM profiles WHERE id=? AND COALESCE(active_for_reporting,1)=1').get(+pi.child_profile_id) as any;
            if (!child?.id) continue;
            const childShows = pi.display_profile_name !== 0;
            const childSourceId = childShows ? (+pi.child_profile_id || +child.id || baseSourceId) : baseSourceId;
            const childSourceName = childShows ? profileDisplayName(child, baseSourceName) : baseSourceName;
            expandProfile(+pi.child_profile_id, nextSeen, childSourceId, childSourceName, pri);
          }
        }
      } else {
        const rows = this.db.prepare('SELECT pt.test_id,pt.priority FROM profile_tests pt JOIN tests t ON t.id=pt.test_id WHERE pt.profile_id=? AND COALESCE(t.active_for_reporting,1)=1 ORDER BY pt.priority,t.report_order,t.priority').all(profileId) as any[];
        const ptMin = rows.length ? Math.min(...rows.map((r:any) => +r.priority || 0)) : 0;
        for (const r of rows) rememberTest(+r.test_id, baseSourceId, baseSourceName, slotBase + (((+r.priority || 0) - ptMin) / 1000));
      }
    };
    const items = this.db.prepare('SELECT * FROM bill_items WHERE bill_id=? ORDER BY priority,name').all(billId) as any[];
    for (const item of items) {
      const type = String(item.item_type || 'TEST').toUpperCase();
      if (type === 'TEST') rememberTest(+item.item_id, null, '', item.priority);
      else if (type === 'PROFILE') {
        const profile = this.db.prepare('SELECT * FROM profiles WHERE id=? AND COALESCE(active_for_reporting,1)=1').get(+item.item_id) as any;
        if (!profile?.id) continue;
        const title = profileDisplayName(profile, item.name || 'Profile / group');
        // Top-level → Masters report_order; nested children receive layout slot via fallbackOrder.
        expandProfile(+item.item_id, new Set<number>(), +item.item_id, title, +(profile.report_order || profile.priority || 0) || 0);
      }
    }

    // Append missing billed profile children only before recheck workflow starts.
    // During selected-test recheck, the bill still contains the full profile (for example LFT),
    // but only the selected child item (for example GGT) belongs to the recheck flow.
    // Re-appending missing bill/profile children here can recreate the whole collected profile
    // as Pending Collection. Keep metadata repair, but do not add new pending staging rows
    // once any active RECHECK report exists for this bill.
    const existingTestIds = new Set((this.db.prepare('SELECT test_id FROM report_items WHERE report_id=? AND test_id IS NOT NULL').all(reportId) as any[]).map(x => +x.test_id).filter(Boolean));
    const activeRecheck = +(this.db.prepare(`SELECT COUNT(*) c FROM reports
      WHERE bill_id=?
        AND (UPPER(COALESCE(report_scope,''))='RECHECK' OR UPPER(COALESCE(report_kind,''))='RECHECK')
        AND UPPER(COALESCE(status,'')) NOT IN ('CANCELLED','RECHECK_REJECTED','RECHECK_REVERTED','REVERTED')`).get(billId) as any)?.c || 0;
    if (!activeRecheck) {
      const insertMissingTest = this.db.prepare(`INSERT INTO report_items(report_id,test_id,test_name,department_name,side_header,unit,normal_range,method,priority,highlight_parameter,heading_kind,source_profile_id,source_profile_name,result_status,collection_status,selected_for_reporting)
        SELECT ?,t.id,COALESCE(NULLIF(t.display_name,''),t.name),COALESCE(d.name,''),'',COALESCE(u.name,''),COALESCE(t.normal_range,''),COALESCE(t.method,''),?,CASE WHEN COALESCE(t.highlight_parameter,0)=1 THEN 1 ELSE 0 END,'',?,?,'PENDING','PENDING',1
        FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id
        WHERE t.id=? AND COALESCE(t.active_for_reporting,1)=1`);
      for (const [testId, src] of sourceByTest.entries()) {
        if (!existingTestIds.has(+testId)) {
          insertMissingTest.run(reportId, src.order, src.sourceProfileId, src.sourceProfileName, testId);
          existingTestIds.add(+testId);
        }
      }
    }

    const update = this.db.prepare(`UPDATE report_items SET source_profile_id=?, source_profile_name=?, heading_kind='', priority=COALESCE(report_order_override, ?) WHERE report_id=? AND test_id=?`);
    for (const [testId, src] of sourceByTest.entries()) update.run(src.sourceProfileId, src.sourceProfileName, src.order, reportId, testId);

    // Remove headings and re-add only profile cards that have at least one actual ordered test row.
    this.db.prepare('DELETE FROM report_items WHERE report_id=? AND test_id IS NULL').run(reportId);
    const cardsWithTests = this.db.prepare(`SELECT source_profile_id, source_profile_name, MIN(priority) priority, COUNT(*) c
      FROM report_items
      WHERE report_id=? AND test_id IS NOT NULL AND TRIM(COALESCE(source_profile_name,''))<>''
      GROUP BY source_profile_id, source_profile_name
      HAVING COUNT(*) > 0
      ORDER BY MIN(priority)`).all(reportId) as any[];
    const insertHeading = this.db.prepare('INSERT INTO report_items(report_id,test_id,test_name,department_name,side_header,unit,normal_range,method,priority,highlight_parameter,heading_kind,source_profile_id,source_profile_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const src of cardsWithTests) insertHeading.run(reportId, null, src.source_profile_name, '', '', '', '', '', (+src.priority || 0) - 0.0001, 0, 'PROFILE', src.source_profile_id || null, src.source_profile_name);
  }

  protected rebuildReportFromBill(billId: number, scope: 'STAGING'|'COLLECTION' = 'STAGING') {
    const reportScope = scope === 'COLLECTION' ? 'COLLECTION' : 'STAGING';
    let reportId = (this.db.prepare("SELECT id FROM reports WHERE bill_id=? AND COALESCE(report_scope,'COLLECTION')=? ORDER BY id LIMIT 1").get(billId, reportScope) as any)?.id;
    if (!reportId) { const now = this.nowIst(); reportId = Number(this.db.prepare("INSERT INTO reports(bill_id,status,created_at,updated_at,report_scope,report_title) VALUES(?,?,?,?,?,?)").run(billId, reportScope === 'STAGING' ? 'COLLECTION_STAGING' : 'DRAFT', now, now, reportScope, reportScope === 'STAGING' ? 'Collection staging' : '').lastInsertRowid); }
    const billPatient = (this.db.prepare(`SELECT p.* FROM bills b JOIN patients p ON p.id=b.patient_id WHERE b.id=?`).get(billId) as any) || {};
    const linkedCollections = (this.db.prepare(`SELECT COUNT(*) c FROM specimen_collection_tests sct JOIN report_items ri ON ri.id=sct.report_item_id WHERE ri.report_id=?`).get(reportId) as any)?.c || 0;
    if (linkedCollections > 0) { this.repairCollectedReportProfileSources(reportId, billId); return; }
    this.db.prepare('DELETE FROM report_items WHERE report_id=?').run(reportId);
    const items = this.db.prepare('SELECT * FROM bill_items WHERE bill_id=? ORDER BY priority,name').all(billId) as any[];
    const insert = this.db.prepare('INSERT INTO report_items(report_id,test_id,test_name,department_name,side_header,unit,normal_range,method,priority,highlight_parameter,heading_kind,source_profile_id,source_profile_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const insertedTestIds = new Set<number>();
    let reportRowOrder = 0;
    const nextOrder = (fallback:any) => { reportRowOrder += 1; return (+fallback || 0) + (reportRowOrder / 1000); };
    const profileDisplayName = (profile:any, fallback='Profile / group') => String(profile?.display_name || profile?.name || fallback || 'Profile / group').trim();
    const testIsReportable = (testId:number) => {
      if (!testId || insertedTestIds.has(+testId)) return false;
      const t = this.db.prepare('SELECT id FROM tests WHERE id=? AND COALESCE(active_for_reporting,1)=1').get(+testId) as any;
      return !!t?.id;
    };
    const profileHasUninsertedTest = (profileId:number, seen:Set<number>): boolean => {
      if (!profileId || seen.has(profileId)) return false;
      const profile = this.db.prepare('SELECT id FROM profiles WHERE id=? AND COALESCE(active_for_reporting,1)=1').get(profileId) as any;
      if (!profile?.id) return false;
      const nextSeen = new Set(seen); nextSeen.add(profileId);
      const profileItems = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
      if (profileItems.length) {
        return profileItems.some(pi => {
          const type = String(pi.item_type || 'TEST').toUpperCase();
          if (type === 'TEST') return testIsReportable(+pi.test_id);
          if (type === 'PROFILE') return profileHasUninsertedTest(+pi.child_profile_id, nextSeen);
          return false;
        });
      }
      const rows = this.db.prepare('SELECT pt.test_id FROM profile_tests pt JOIN tests t ON t.id=pt.test_id WHERE pt.profile_id=? AND COALESCE(t.active_for_reporting,1)=1').all(profileId) as any[];
      return rows.some(r => testIsReportable(+r.test_id));
    };
    const insertHeading = (text:string, fallbackPriority:any, kind:'PROFILE'|'INNER'='INNER', sourceProfileId:any=null, sourceProfileName:any='') => {
      const title = String(text || '').trim();
      if (title) insert.run(reportId, null, title, '', '', '', '', '', nextOrder(fallbackPriority), 0, kind, sourceProfileId || null, sourceProfileName || title);
    };
    const insertTest = (testId:number, fallbackPriority:any, sourceProfileId:any=null, sourceProfileName:any='') => {
      if (!testIsReportable(+testId)) return;
      const t = this.db.prepare('SELECT t.*,d.name department_name,u.name unit_name FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id WHERE t.id=?').get(testId) as any;
      if (t?.id) {
        insertedTestIds.add(+testId);
        const refText = this.selectedReferenceTextForItem({ test_id: t.id, normal_range: t.normal_range || '' }, billPatient) || t.normal_range || '';
        // Singles use Masters Report order; profile members keep layout/slot priority.
        const isSingle = !(+(sourceProfileId || 0)) && !String(sourceProfileName || '').trim();
        const orderBase = isSingle
          ? (t.report_order || t.priority || 0)
          : (fallbackPriority || t.report_order || t.priority || 0);
        insert.run(reportId, t.id, t.display_name || t.name, t.department_name, '', t.unit_name || '', refText, t.method || '', nextOrder(orderBase), t.highlight_parameter ? 1 : 0, '', sourceProfileId || null, sourceProfileName || '');
      }
    };
    const expandProfile = (profileId:number, showHeading:boolean, seen:Set<number>, fallbackPriority:any=0, sourceProfileId:any=null, sourceProfileName:any='', forceSource=false, nestedInParent=false) => {
      if (!profileId || seen.has(profileId) || !profileHasUninsertedTest(profileId, seen)) return;
      const nextSeen = new Set(seen); nextSeen.add(profileId);
      const profile = this.db.prepare('SELECT * FROM profiles WHERE id=?').get(profileId) as any;
      if (!profile || Number(profile.active_for_reporting ?? 1) !== 1) return;
      const ownName = profileDisplayName(profile, sourceProfileName || 'Profile / group');
      const ownSourceId = profile.id || sourceProfileId || null;
      const ownSourceName = ownName || sourceProfileName || '';
      const cardSourceId = forceSource || showHeading ? ownSourceId : (sourceProfileId || ownSourceId);
      const cardSourceName = forceSource || showHeading ? ownSourceName : (sourceProfileName || ownSourceName);
      const profileOrder = +(profile.report_order || profile.priority || 0) || 0;
      // Top-level → Masters report_order. Nested → parent layout slot.
      const slotBase = nestedInParent
        ? (+fallbackPriority || profileOrder)
        : profileOrder;
      if (showHeading) insertHeading(ownSourceName, slotBase, 'PROFILE', ownSourceId, ownSourceName);
      // Profile interpretation is rendered as rich PDF content by ReportService when Report Settings allow it.
      const profileItems = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
      // Remap local priorities into the card/layout slot for within-card test order.
      const localMin = profileItems.length ? Math.min(...profileItems.map((r:any) => +r.priority || 0)) : 0;
      const slotPri = (local:any) => slotBase + (((+local || 0) - localMin) / 1000);
      if (profileItems.length) {
        for (const pi of profileItems) {
          const type = String(pi.item_type || 'TEST').toUpperCase();
          const pri = slotPri(pi.priority);
          if (type === 'HEADER') { insertHeading(pi.side_header || pi.header_text || '', pri, 'INNER', cardSourceId, cardSourceName); continue; }
          if (type === 'PROFILE') {
            const childId = +pi.child_profile_id || 0;
            const layoutShow = pi.display_profile_name !== 0;
            let masterShow = true;
            try {
              const child = this.db.prepare('SELECT show_profile_name FROM profiles WHERE id=?').get(childId) as any;
              masterShow = Number(child?.show_profile_name ?? 1) !== 0;
            } catch { masterShow = true; }
            // Title hide (masterShow) ≠ lose own card/department (layoutShow).
            expandProfile(childId, layoutShow && masterShow, nextSeen, pri, cardSourceId, cardSourceName, layoutShow, true);
          } else insertTest(+pi.test_id, pri, cardSourceId, cardSourceName);
        }
      } else {
        const rows = this.db.prepare('SELECT pt.*,t.*,d.name department_name,u.name unit_name FROM profile_tests pt JOIN tests t ON t.id=pt.test_id LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id WHERE pt.profile_id=? AND COALESCE(t.active_for_reporting,1)=1 ORDER BY pt.priority,t.report_order,t.priority').all(profileId) as any[];
        const ptMin = rows.length ? Math.min(...rows.map((r:any) => +(r.priority || r.report_order || 0))) : 0;
        rows.forEach(r => {
          const local = +(r.priority || r.report_order || 0);
          insertTest(+r.test_id, slotBase + ((local - ptMin) / 1000), cardSourceId, cardSourceName);
        });
      }
    };
    for (const item of items) {
      const type = String(item.item_type || 'TEST').toUpperCase();
      if (type === 'TEST') insertTest(+item.item_id, item.priority);
      else if (type === 'PROFILE') expandProfile(+item.item_id, true, new Set<number>(), 0, item.item_id, item.name, true, false);
    }
    // Final cleanup: no heading/card without actual child rows.
    this.db.prepare(`DELETE FROM report_items
      WHERE report_id=? AND test_id IS NULL AND TRIM(COALESCE(source_profile_name,''))<>''
      AND NOT EXISTS (SELECT 1 FROM report_items child WHERE child.report_id=report_items.report_id AND child.test_id IS NOT NULL AND child.source_profile_name=report_items.source_profile_name AND COALESCE(child.source_profile_id,0)=COALESCE(report_items.source_profile_id,0))`).run(reportId);
  }

  getBill(id:number) {
    const bill=this.db.prepare('SELECT b.*,p.*,b.id id,b.patient_snapshot_json patient_snapshot_json,p.id patient_id,p.created_at patient_registered_at,c.name consultant_name,c.kind referrer_kind,d.name doctor_name FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id LEFT JOIN consultants d ON d.id=b.doctor_id WHERE b.id=?').get(id) as any;
    if(!bill) return null;
    const display = this.applyPatientSnapshotToRow(bill);
    const items = this.db.prepare('SELECT * FROM bill_items WHERE bill_id=? ORDER BY priority,name').all(id) as any[];
    let finishedTestIds = new Set<number>();
    let hasFinishedQuickItems = false;
    if (this.isQuickReportingEnabled()) {
      finishedTestIds = this.finishedQuickTestIdsForBill(id);
      hasFinishedQuickItems = finishedTestIds.size > 0;
    }
    const decoratedItems = items.map((item: any) => ({
      ...item,
      quick_finished: this.billItemIsQuickFinished(item, finishedTestIds) ? 1 : 0
    }));
    return {
      ...display,
      has_finished_quick_items: hasFinishedQuickItems ? 1 : 0,
      items: decoratedItems,
      receipts: this.db.prepare('SELECT * FROM receipts WHERE bill_id=? ORDER BY id').all(id)
    };
  }
  listBills(filters:any={}) {
    this.ensureBillingSchema();
    this.assertFilterDateRange(filters?.from, filters?.to);
    const from = filters.from || '1900-01-01';
    const to = filters.to || '2999-12-31';
    const q = `%${filters.q || ''}%`;
    const searchField = String(filters.searchField || filters.search_field || '').toUpperCase();
    const list = (value:any) => Array.isArray(value) ? value.map(v => String(v)).filter(Boolean) : (value && value !== 'ALL' ? [String(value)] : []);
    const statusList = list(filters.status_list || filters.status);
    const consultantIds = list(filters.consultant_ids || filters.consultant_id);
    const paymentModes = list(filters.payment_modes || filters.payment_mode);
    const paymentStatuses = list(filters.payment_statuses || filters.payment_status);
    const paymentStatusExpr = `CASE WHEN b.status='CANCELLED' THEN 'CANCELLED' WHEN COALESCE(b.paid,0)<=0 THEN 'PENDING' WHEN COALESCE(b.paid,0)>COALESCE(b.total,0) THEN 'OVERPAID' WHEN COALESCE(b.paid,0)>=COALESCE(b.total,0) THEN 'PAID' ELSE 'PARTIAL' END`;
    let searchClause = `(p.name LIKE ? OR b.bill_no LIKE ? OR p.mobile LIKE ? OR p.patient_no LIKE ?)`;
    let searchParams: any[] = [q, q, q, q];
    if (String(filters.q || '').trim()) {
      if (searchField === 'NAME') { searchClause = `p.name LIKE ?`; searchParams = [q]; }
      else if (searchField === 'BILL_NO') { searchClause = `b.bill_no LIKE ?`; searchParams = [q]; }
      else if (searchField === 'MOBILE') { searchClause = `p.mobile LIKE ?`; searchParams = [q]; }
      else if (searchField === 'PATIENT_ID') { searchClause = `p.patient_no LIKE ?`; searchParams = [q]; }
    }
    const whereParts = [`date(b.bill_date) BETWEEN date(?) AND date(?)`, searchClause];
    const params:any[] = [from, to, ...searchParams];
    if (statusList.length) { whereParts.push(`b.status IN (${statusList.map(() => '?').join(',')})`); params.push(...statusList); }
    if (consultantIds.length) {
      const realIds = consultantIds.filter(v => v !== 'NONE');
      const consultantParts:string[] = [];
      if (consultantIds.includes('NONE')) consultantParts.push('b.consultant_id IS NULL');
      if (realIds.length) { consultantParts.push(`b.consultant_id IN (${realIds.map(() => '?').join(',')})`); params.push(...realIds.map(v => Number(v))); }
      whereParts.push(`(${consultantParts.join(' OR ')})`);
    }
    if (paymentModes.length) { whereParts.push(`b.payment_mode IN (${paymentModes.map(() => '?').join(',')})`); params.push(...paymentModes); }
    if (paymentStatuses.length) { whereParts.push(`${paymentStatusExpr} IN (${paymentStatuses.map(() => '?').join(',')})`); params.push(...paymentStatuses); }
    const sql = `SELECT b.*,p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,c.name consultant_name,
      ${paymentStatusExpr} payment_status,
      MAX(COALESCE(b.paid,0)-COALESCE(b.total,0),0) excess_paid
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE ${whereParts.join(' AND ')} ORDER BY b.id DESC LIMIT 1000`;
    return (this.db.prepare(sql).all(...params) as any[]).map(row => this.applyPatientSnapshotToRow(row));
  }

  /** Bills of a date range (or the given ids) as rows for the Bills page, newest first. */
  protected billRegisterRows(filters:any={}): any[] {
    this.ensureBillingSchema();
    const ids = [...new Set((Array.isArray(filters.ids) ? filters.ids : []).map((x:any) => Math.floor(Number(x))).filter((n:number) => n > 0))].slice(0, 500) as number[];
    let where = `b.id IN (${ids.map(() => '?').join(',')})`;
    let params:any[] = ids;
    if (!ids.length) {
      this.assertFilterDateRange(filters.from, filters.to, { required: true });
      const next = new Date(`${String(filters.to).slice(0, 10)}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      where = 'b.bill_date >= ? AND b.bill_date < ?';
      params = [String(filters.from).slice(0, 10), next.toISOString().slice(0, 10)];
    }
    const group = (rows:any[]) => {
      const map = new Map<number, any[]>();
      for (const r of rows) { const list = map.get(+r.bill_id); if (list) list.push(r); else map.set(+r.bill_id, [r]); }
      return map;
    };
    const items = group(this.db.prepare(`SELECT i.bill_id,i.name,i.discount_amount FROM bill_items i JOIN bills b ON b.id=i.bill_id WHERE ${where} ORDER BY i.priority,i.name`).all(...params) as any[]);
    const receipts = group(this.db.prepare(`SELECT r.id,r.bill_id,r.receipt_no,r.amount,r.payment_mode,r.received_at FROM receipts r JOIN bills b ON b.id=r.bill_id WHERE ${where} ORDER BY r.id`).all(...params) as any[]);
    const bills = this.db.prepare(`SELECT b.id,b.bill_no,b.bill_date,b.consultant_id,b.subtotal,b.discount,b.round_off,b.total,b.paid,b.payment_mode,b.cash_received,b.cash_return,b.status,b.cancel_reason,b.refund_amount,b.refund_mode,b.patient_snapshot_json,
        p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,c.name consultant_name
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE ${where} ORDER BY b.bill_date DESC,b.id DESC`).all(...params) as any[];
    const r2 = (n:any) => Math.round((Number(n) || 0) * 100) / 100;
    return bills.map(raw => {
      const b = this.applyPatientSnapshotToRow(raw);
      const lines = items.get(+b.id) || [];
      const paidIn = receipts.get(+b.id) || [];
      const cancelled = ['CANCELLED', 'CANCELED'].includes(String(b.status || '').toUpperCase());
      const total = r2(b.total), paid = r2(b.paid);
      const due = cancelled ? 0 : r2(Math.max(0, total - paid));
      const excess = cancelled ? 0 : r2(Math.max(0, paid - total));
      const modes = [...new Set<string>((paidIn.length ? paidIn.map(x => x.payment_mode) : paid > 0 ? [b.payment_mode] : []).map((m:any) => String(m || 'Cash').trim()).filter(Boolean))];
      return {
        id: +b.id, bill_no: b.bill_no, bill_date: b.bill_date,
        patient: [b.patient_title, b.patient_name].filter(Boolean).join(' ').trim() || '-',
        patient_no: String(b.patient_no || ''), mobile: String(b.mobile || ''),
        age_sex: [b.age, b.gender].map((x:any) => String(x || '').trim()).filter(Boolean).join(' / '),
        consultant_id: +b.consultant_id || 0, referrer: b.consultant_id ? String(b.consultant_name || '') : '',
        tests: lines.map(x => String(x.name || '').trim()).filter(Boolean),
        subtotal: r2(b.subtotal), discount: r2(lines.reduce((t, x) => t + (+x.discount_amount || 0), +b.discount || 0)), round_off: r2(b.round_off),
        total, paid, due, excess, refund: r2(b.refund_amount), refund_mode: String(b.refund_mode || ''),
        cash_received: r2(b.cash_received), cash_return: r2(b.cash_return),
        modes, receipts: paidIn.map(x => ({ id: +x.id, receipt_no: x.receipt_no, amount: r2(x.amount), payment_mode: String(x.payment_mode || 'Cash'), received_at: x.received_at })),
        cancelled, cancel_reason: String(b.cancel_reason || ''),
        state: cancelled ? 'cancelled' : paid <= 0 && total > 0 ? 'none' : excess > 0 ? 'over' : due > 0 ? 'part' : 'paid'
      };
    });
  }

  /** The Bills page: search, filters and sort, one page of rows (all: every row) and the totals of everything that matches. */
  billsRegister(filters:any={}) {
    const f = filters || {};
    const everything = this.billRegisterRows(f);
    const q = String(f.q || '').trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    // Each filter takes several choices: any of them matches. "has:cbc" under tests means part of the name.
    const chosen = (v:any) => (Array.isArray(v) ? v : [v]).map(x => String(x ?? '').trim()).filter(Boolean);
    const any = (v:any, match:(x:string) => boolean) => { const list = chosen(v); return !list.length || list.some(match); };
    const isTest = (name:string, want:string) => want.startsWith('has:') ? name.toLowerCase().includes(want.slice(4).trim().toLowerCase()) : name === want;
    const fields:Record<string, (r:any) => boolean> = {
      NAME: r => r.patient.toLowerCase().includes(q),
      BILL_NO: r => String(r.bill_no).toLowerCase().includes(q),
      MOBILE: r => !!digits && r.mobile.replace(/\D/g, '').includes(digits),
      PATIENT_ID: r => r.patient_no.toLowerCase().includes(q)
    };
    const found = fields[String(f.field || '').toUpperCase()] || ((r:any) => [r.bill_no, r.patient, r.patient_no, r.mobile, r.referrer, ...r.tests].join(' ').toLowerCase().includes(q));
    const matching = everything.filter(r => (!q || found(r))
      && any(f.referrer, x => x === 'NONE' ? !r.consultant_id : r.consultant_id === Number(x))
      && any(f.pay, x => r.state === x)
      && any(f.mode, x => r.modes.includes(x))
      && any(f.status, x => (x === 'CANCELLED') === r.cancelled)
      && any(f.test, x => r.tests.some((t:string) => isTest(t, x))));
    const cards:Record<string, (r:any) => boolean> = {
      active: r => !r.cancelled, paid: r => r.state === 'paid', due: r => r.due > 0, cancelled: r => r.cancelled,
      refunded: r => r.refund > 0, discount: r => !r.cancelled && r.discount > 0
    };
    const values:Record<string, (r:any) => string | number> = {
      bill: r => r.id, date: r => r.bill_date, patient: r => r.patient.toLowerCase(), ref: r => r.referrer.toLowerCase(), tests: r => r.tests.length,
      total: r => r.total, paid: r => r.paid, due: r => r.due, status: r => r.state
    };
    const value = values[f.sort] || values['date'];
    const dir = Number(f.dir) === 1 ? 1 : -1;
    const rows = matching.filter(cards[f.card] || (() => true))
      .sort((x, y) => { const a = value(x), b = value(y); return (a < b ? -dir : a > b ? dir : 0) || (y.id - x.id); });
    const sum = (list:any[], key:string) => Math.round(list.reduce((t, r) => t + (+r[key] || 0), 0) * 100) / 100;
    const live = matching.filter(r => !r.cancelled), gone = matching.filter(r => r.cancelled), refunded = matching.filter(r => r.refund > 0);
    const shown = rows.filter(r => !r.cancelled);
    const size = [25, 50, 100].includes(Number(f.size)) ? Number(f.size) : 25;
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const page = Math.min(Math.max(0, Math.floor(Number(f.page) || 0)), pages - 1);
    // Filter choices: everything in use now, plus older names found on the bills of these dates.
    const listed = f.all ? { referrers: [], tests: [] } : {
      referrers: (this.db.prepare('SELECT id,name FROM consultants WHERE active=1').all() as any[]).map(c => ({ id: +c.id, name: String(c.name || '') })),
      tests: (this.db.prepare(`SELECT COALESCE(NULLIF(TRIM(display_name),''),name) name FROM tests WHERE active=1 AND billable=1
        UNION SELECT COALESCE(NULLIF(TRIM(display_name),''),name) FROM profiles WHERE active=1 AND billable=1`).all() as any[]).map(t => String(t.name || '').trim()).filter(Boolean)
    };
    return {
      rows: f.all ? rows : rows.slice(page * size, page * size + size), count: rows.length, page, pages,
      kpis: {
        bills: live.length, tests: live.reduce((t, r) => t + r.tests.length, 0), sales: sum(live, 'total'),
        collected: sum(live, 'paid'), paidBills: live.filter(r => r.state === 'paid').length,
        due: sum(live, 'due'), dueBills: live.filter(r => r.due > 0).length,
        discount: sum(live, 'discount'), discountBills: live.filter(r => r.discount > 0).length,
        cancelled: gone.length, cancelledValue: sum(gone, 'total'), refunded: sum(refunded, 'refund'), refundBills: refunded.length
      },
      shownTotals: { total: sum(shown, 'total'), paid: sum(shown, 'paid'), due: sum(shown, 'due') },
      options: {
        referrers: [...new Map([...listed.referrers, ...everything.filter(r => r.consultant_id).map(r => ({ id: r.consultant_id as number, name: r.referrer as string }))].map(r => [r.id, r])).values()].sort((a, b) => a.name.localeCompare(b.name)),
        modes: [...new Set(['Cash', 'UPI', 'Card', 'Bank', ...everything.flatMap(r => r.modes as string[])])],
        tests: [...new Set([...listed.tests, ...everything.flatMap(r => r.tests as string[])])].sort((a, b) => a.localeCompare(b))
      }
    };
  }

  analytics(filters:any={}) {
    this.ensureBillingSchema();
    this.assertFilterDateRange(filters?.from, filters?.to, { required: true });
    const from = String(filters.from || '').slice(0, 10);
    const to = String(filters.to || '').slice(0, 10);
    // Exclusive upper bound keeps the range sargable on idx_bills_date / idx_bills_date_status.
    const toExclusive = (() => {
      const d = new Date(to + 'T00:00:00');
      d.setDate(d.getDate() + 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();
    const phase = String(filters.phase || 'all').toLowerCase();
    const daySpan = Math.max(1, Math.round((new Date(to + 'T00:00:00').getTime() - new Date(from + 'T00:00:00').getTime()) / 86400000) + 1);
    const useMonthlyBuckets = daySpan > 62;

    const emptyDashboard = {
      billCount: 0, cancelledCount: 0, billed: 0, paid: 0, due: 0, discount: 0, subtotal: 0,
      patientCount: 0, consultantCount: 0, dueBillCount: 0, itemQty: 0, refundTotal: 0, refundCount: 0,
      previousBilled: 0, pendingReports: 0, finishedReports: 0, pendingReportItems: 0, finishedReportItems: 0,
      daily: [] as any[], payments: [] as any[], topItems: [] as any[], consultants: [] as any[],
      statuses: [] as any[], ageing: [
        { label: '0 - 30 days', value: 0 }, { label: '31 - 60 days', value: 0 },
        { label: '61 - 90 days', value: 0 }, { label: 'Over 90 days', value: 0 }
      ]
    };

    // --- phase: summary (fast KPI scalars only) ---
    if (phase === 'summary' || phase === 'all') {
      const billKpis = this.db.prepare(`SELECT
          COUNT(*) bill_count,
          SUM(CASE WHEN status IN ('CANCELLED','CANCELED') THEN 1 ELSE 0 END) cancelled_count,
          SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') THEN 1 ELSE 0 END) active_count,
          ROUND(SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') THEN COALESCE(total,0) ELSE 0 END),2) billed,
          ROUND(SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') THEN COALESCE(paid,0) ELSE 0 END),2) paid,
          ROUND(SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') THEN MAX(0,COALESCE(due,0)) ELSE 0 END),2) due,
          ROUND(SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') THEN COALESCE(discount,0) ELSE 0 END),2) discount,
          ROUND(SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') THEN COALESCE(subtotal,0) ELSE 0 END),2) subtotal,
          SUM(CASE WHEN status NOT IN ('CANCELLED','CANCELED') AND COALESCE(due,0)>0 THEN 1 ELSE 0 END) due_bill_count
        FROM bills
        WHERE bill_date >= ? AND bill_date < ?`).get(from, toExclusive) as any;

      let refundTotal = 0, refundCount = 0;
      try {
        const rf = this.db.prepare(`SELECT COUNT(*) c, ROUND(SUM(COALESCE(amount,0)),2) t
          FROM refunds WHERE refunded_at >= ? AND refunded_at < ?`).get(from, toExclusive) as any;
        refundCount = Number(rf?.c || 0);
        refundTotal = Number(rf?.t || 0);
      } catch {}

      let pendingReports = 0, finishedReports = 0;
      try {
        const reportKpis = this.db.prepare(`SELECT
            SUM(CASE WHEN UPPER(COALESCE(r.status,''))='APPROVED' THEN 1 ELSE 0 END) finished_reports,
            SUM(CASE WHEN UPPER(COALESCE(r.status,'')) NOT IN ('APPROVED','CANCELLED','APPROVED_CANCELLED','COLLECTION_STAGING') THEN 1 ELSE 0 END) pending_reports
          FROM reports r
          JOIN bills b ON b.id=r.bill_id
          WHERE b.bill_date >= ? AND b.bill_date < ?
            AND COALESCE(r.report_scope,'COLLECTION')<>'STAGING'
            AND UPPER(COALESCE(r.status,'')) NOT IN ('CANCELLED','APPROVED_CANCELLED','COLLECTION_STAGING')`).get(from, toExclusive) as any;
        pendingReports = Number(reportKpis?.pending_reports || 0);
        finishedReports = Number(reportKpis?.finished_reports || 0);
      } catch {}

      // Skip previous-period scan for long ranges (doubles work and freezes UI).
      let previousBilled = 0;
      if (daySpan <= 62) {
        try {
          const prevTo = new Date(from + 'T00:00:00');
          prevTo.setDate(prevTo.getDate() - 1);
          const prevFrom = new Date(prevTo);
          prevFrom.setDate(prevFrom.getDate() - daySpan + 1);
          const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const pf = iso(prevFrom);
          const ptExclusiveDate = new Date(iso(prevTo) + 'T00:00:00');
          ptExclusiveDate.setDate(ptExclusiveDate.getDate() + 1);
          const ptEx = `${ptExclusiveDate.getFullYear()}-${String(ptExclusiveDate.getMonth() + 1).padStart(2, '0')}-${String(ptExclusiveDate.getDate()).padStart(2, '0')}`;
          previousBilled = Number((this.db.prepare(`SELECT ROUND(SUM(COALESCE(total,0)),2) t FROM bills
            WHERE bill_date >= ? AND bill_date < ? AND status NOT IN ('CANCELLED','CANCELED')`).get(pf, ptEx) as any)?.t || 0);
        } catch {}
      }

      Object.assign(emptyDashboard, {
        billCount: Number(billKpis?.active_count || 0),
        cancelledCount: Number(billKpis?.cancelled_count || 0),
        billed: Number(billKpis?.billed || 0),
        paid: Number(billKpis?.paid || 0),
        due: Number(billKpis?.due || 0),
        discount: Number(billKpis?.discount || 0),
        subtotal: Number(billKpis?.subtotal || 0),
        dueBillCount: Number(billKpis?.due_bill_count || 0),
        refundTotal,
        refundCount,
        previousBilled,
        pendingReports,
        finishedReports,
        pendingReportItems: pendingReports,
        finishedReportItems: finishedReports
      });

      if (phase === 'summary') {
        return { bills: [], items: [], refunds: [], reports: [], previousBilled, dashboard: emptyDashboard };
      }
    }

    // --- phase: charts (one pass over bill rows; no bill_items) ---
    if (phase === 'charts' || phase === 'all') {
      const daily = new Map<string, { billed: number; paid: number }>();
      const payments = new Map<string, number>();
      const consultants = new Map<number, { count: number; billed: number; paid: number; due: number }>();
      const statuses = new Map<string, number>();
      const patients = new Set<number>();
      const consultantIds = new Set<number>();
      const ageing = { d0: 0, d31: 0, d61: 0, d90: 0 };
      const now = Date.now();
      const stmt = this.db.prepare(`SELECT status, payment_mode, total, paid, due, bill_date, patient_id, consultant_id
        FROM bills WHERE bill_date >= ? AND bill_date < ?`);
      for (const b of stmt.iterate(from, toExclusive) as IterableIterator<any>) {
        const status = String(b.status || '').toUpperCase();
        if (status === 'CANCELLED' || status === 'CANCELED') continue;
        const t = Number(b.total || 0);
        const p = Number(b.paid || 0);
        const d = Math.max(0, Number(b.due || 0));
        if (b.patient_id) patients.add(Number(b.patient_id));
        if (b.consultant_id) consultantIds.add(Number(b.consultant_id));
        const rawDay = String(b.bill_date || '').slice(0, 10);
        const bucket = useMonthlyBuckets ? rawDay.slice(0, 7) : rawDay;
        const dr = daily.get(bucket) || { billed: 0, paid: 0 };
        dr.billed += t; dr.paid += p; daily.set(bucket, dr);
        const mode = String(b.payment_mode || '').trim() || 'Unspecified';
        payments.set(mode, (payments.get(mode) || 0) + p);
        const cid = Number(b.consultant_id || 0);
        const cr = consultants.get(cid) || { count: 0, billed: 0, paid: 0, due: 0 };
        cr.count++; cr.billed += t; cr.paid += p; cr.due += d; consultants.set(cid, cr);
        const payStatus = d <= 0 ? 'PAID' : (p > 0 ? 'PARTIAL' : (status || 'DUE'));
        statuses.set(payStatus, (statuses.get(payStatus) || 0) + 1);
        if (d > 0 && rawDay) {
          const age = Math.max(0, Math.floor((now - new Date(rawDay + 'T00:00:00').getTime()) / 86400000));
          if (age <= 30) ageing.d0 += d;
          else if (age <= 60) ageing.d31 += d;
          else if (age <= 90) ageing.d61 += d;
          else ageing.d90 += d;
        }
      }

      const nameById = new Map<number, string>();
      try {
        const ids = [...consultantIds];
        if (ids.length) {
          const rows = this.db.prepare(`SELECT id, name FROM consultants WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as any[];
          for (const r of rows) nameById.set(Number(r.id), String(r.name || ''));
        }
      } catch {}

      emptyDashboard.patientCount = patients.size;
      emptyDashboard.consultantCount = consultantIds.size;
      emptyDashboard.daily = [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, v]) => ({ date, billed: +v.billed.toFixed(2), paid: +v.paid.toFixed(2) }));
      emptyDashboard.payments = [...payments.entries()].map(([label, value]) => ({ label, value: +value.toFixed(2) }))
        .sort((a, b) => b.value - a.value);
      emptyDashboard.consultants = [...consultants.entries()]
        .map(([id, v]) => ({
          name: id ? (nameById.get(id) || `Consultant #${id}`) : 'Walk-in / Direct',
          count: v.count,
          billed: +v.billed.toFixed(2),
          paid: +v.paid.toFixed(2),
          due: +v.due.toFixed(2)
        }))
        .sort((a, b) => b.billed - a.billed)
        .slice(0, 100);
      emptyDashboard.statuses = [...statuses.entries()].map(([label, value]) => ({ label: label.replaceAll('_', ' '), value }))
        .sort((a, b) => b.value - a.value);
      emptyDashboard.ageing = [
        { label: '0 - 30 days', value: +ageing.d0.toFixed(2) },
        { label: '31 - 60 days', value: +ageing.d31.toFixed(2) },
        { label: '61 - 90 days', value: +ageing.d61.toFixed(2) },
        { label: 'Over 90 days', value: +ageing.d90.toFixed(2) }
      ];

      if (phase === 'charts') {
        return {
          bills: [], items: [], refunds: [], reports: [],
          dashboard: {
            patientCount: patients.size,
            consultantCount: consultantIds.size,
            daily: emptyDashboard.daily,
            payments: emptyDashboard.payments,
            consultants: emptyDashboard.consultants,
            statuses: emptyDashboard.statuses,
            ageing: emptyDashboard.ageing
          }
        };
      }
    }

    // --- phase: items (optional bill_items scan) ---
    if (phase === 'items' || phase === 'all') {
      try {
        const itemKpis = this.db.prepare(`SELECT ROUND(SUM(COALESCE(bi.quantity,1)),2) item_qty
          FROM bill_items bi
          JOIN bills b ON b.id=bi.bill_id
          WHERE b.bill_date >= ? AND b.bill_date < ? AND b.status NOT IN ('CANCELLED','CANCELED')`).get(from, toExclusive) as any;
        emptyDashboard.itemQty = Number(itemKpis?.item_qty || 0);
        emptyDashboard.topItems = this.db.prepare(`SELECT bi.name name,
            ROUND(SUM(COALESCE(bi.quantity,1)),2) count,
            ROUND(SUM(COALESCE(bi.net_amount, bi.price * COALESCE(bi.quantity,1))),2) value
          FROM bill_items bi
          JOIN bills b ON b.id=bi.bill_id
          WHERE b.bill_date >= ? AND b.bill_date < ? AND b.status NOT IN ('CANCELLED','CANCELED')
          GROUP BY bi.name
          ORDER BY count DESC, value DESC
          LIMIT 50`).all(from, toExclusive) as any[];
      } catch {
        emptyDashboard.itemQty = 0;
        emptyDashboard.topItems = [];
      }
      if (phase === 'items') {
        return {
          bills: [],
          items: emptyDashboard.topItems.map((x: any) => ({ name: x.name, quantity: x.count, net_amount: x.value })),
          refunds: [],
          reports: [],
          dashboard: {
            itemQty: emptyDashboard.itemQty,
            topItems: emptyDashboard.topItems
          }
        };
      }
    }

    return {
      bills: [],
      items: emptyDashboard.topItems.map((x: any) => ({ name: x.name, quantity: x.count, net_amount: x.value })),
      refunds: [],
      reports: [],
      previousBilled: emptyDashboard.previousBilled,
      dashboard: emptyDashboard
    };
  }

  /** Paged drill-down rows for analytics modals — never returns unbounded year dumps. */
  analyticsDetails(filters: any = {}) {
    this.ensureBillingSchema();
    this.assertFilterDateRange(filters?.from, filters?.to, { required: true });
    const from = String(filters.from || '').slice(0, 10);
    const to = String(filters.to || '').slice(0, 10);
    const toExclusive = (() => {
      const d = new Date(to + 'T00:00:00');
      d.setDate(d.getDate() + 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();
    const kind = String(filters.kind || 'bills').trim().toLowerCase();
    const pageSize = Math.min(5000, Math.max(1, Number(filters.pageSize || filters.limit || 100) || 100));
    const page = Math.max(1, Math.floor(+filters.page || 1));
    const offset = (page - 1) * pageSize;

    if (kind === 'daily' || kind === 'dailysummary') {
      const where: string[] = [`b.bill_date >= ?`, `b.bill_date < ?`];
      const params: any[] = [from, toExclusive];
      if (filters.outstandingOnly || String(filters.scope || '').toLowerCase() === 'outstanding') {
        where.push(`COALESCE(b.due,0) > 0`);
        where.push(`b.status NOT IN ('CANCELLED','CANCELED')`);
      } else if (String(filters.scope || '').toLowerCase() === 'cancelled') {
        where.push(`b.status IN ('CANCELLED','CANCELED')`);
      } else {
        where.push(`b.status NOT IN ('CANCELLED','CANCELED')`);
      }
      const mode = String(filters.paymentMode || filters.payment_mode || '').trim().toLowerCase();
      if (mode) {
        where.push(`LOWER(COALESCE(b.payment_mode,'')) LIKE ?`);
        params.push(`%${mode}%`);
      }
      const whereSql = where.join(' AND ');
      const total = Number((this.db.prepare(`SELECT COUNT(DISTINCT substr(b.bill_date,1,10)) c FROM bills b WHERE ${whereSql}`).get(...params) as any)?.c || 0);
      const rows = this.db.prepare(`SELECT substr(b.bill_date,1,10) date,
          COUNT(*) bill_count,
          ROUND(SUM(COALESCE(b.total,0)),2) billed,
          ROUND(SUM(COALESCE(b.paid,0)),2) paid,
          ROUND(SUM(MAX(0, COALESCE(b.due,0))),2) due
        FROM bills b
        WHERE ${whereSql}
        GROUP BY substr(b.bill_date,1,10)
        ORDER BY date ASC
        LIMIT ? OFFSET ?`).all(...params, pageSize, offset) as any[];
      return { rows, total, page, pageSize, aggregate: 'daily' };
    }

    if (kind === 'refunds') {
      try {
        const total = Number((this.db.prepare(`SELECT COUNT(*) c FROM refunds WHERE refunded_at >= ? AND refunded_at < ?`).get(from, toExclusive) as any)?.c || 0);
        const rows = this.db.prepare(`SELECT r.*, b.bill_no, p.name patient_name
          FROM refunds r JOIN bills b ON b.id=r.bill_id JOIN patients p ON p.id=b.patient_id
          WHERE r.refunded_at >= ? AND r.refunded_at < ?
          ORDER BY r.refunded_at DESC LIMIT ? OFFSET ?`).all(from, toExclusive, pageSize, offset) as any[];
        return { rows, total, page, pageSize };
      } catch {
        return { rows: [], total: 0, page, pageSize };
      }
    }

    if (kind === 'reports' || kind === 'pendingreports' || kind === 'finishedreports') {
      try {
        const statusFilter = kind === 'pendingreports'
          ? `AND UPPER(COALESCE(r.status,'')) NOT IN ('APPROVED','CANCELLED','APPROVED_CANCELLED','COLLECTION_STAGING')`
          : kind === 'finishedreports'
            ? `AND UPPER(COALESCE(r.status,''))='APPROVED'`
            : `AND UPPER(COALESCE(r.status,'')) NOT IN ('CANCELLED','APPROVED_CANCELLED','COLLECTION_STAGING')`;
        const total = Number((this.db.prepare(`SELECT COUNT(*) c FROM reports r
          JOIN bills b ON b.id=r.bill_id
          WHERE b.bill_date >= ? AND b.bill_date < ?
            AND COALESCE(r.report_scope,'COLLECTION')<>'STAGING'
            ${statusFilter}`).get(from, toExclusive) as any)?.c || 0);
        const rows = this.db.prepare(`SELECT r.id, r.status, r.created_at, r.updated_at, r.approved_at,
            b.bill_no, b.bill_date, p.patient_no, p.name patient_name,
            COALESCE(c.name,'Walk-in / Direct') consultant_name,
            0 item_count, 0 finished_item_count, 0 pending_item_count,
            CASE WHEN UPPER(COALESCE(r.status,''))='APPROVED' THEN 'FINISHED' ELSE 'PENDING' END queue_status
          FROM reports r
          JOIN bills b ON b.id=r.bill_id
          JOIN patients p ON p.id=b.patient_id
          LEFT JOIN consultants c ON c.id=b.consultant_id
          WHERE b.bill_date >= ? AND b.bill_date < ?
            AND COALESCE(r.report_scope,'COLLECTION')<>'STAGING'
            ${statusFilter}
          ORDER BY b.bill_date DESC, r.id DESC
          LIMIT ? OFFSET ?`).all(from, toExclusive, pageSize, offset) as any[];
        return { rows, total, page, pageSize };
      } catch {
        return { rows: [], total: 0, page, pageSize };
      }
    }

    const where: string[] = [`b.bill_date >= ?`, `b.bill_date < ?`];
    const params: any[] = [from, toExclusive];
    if (kind === 'cancelled' || kind === 'cancelledbills') {
      where.push(`b.status IN ('CANCELLED','CANCELED')`);
    } else {
      where.push(`b.status NOT IN ('CANCELLED','CANCELED')`);
    }
    if (kind === 'outstanding' || filters.outstandingOnly) {
      where.push(`COALESCE(b.due,0) > 0`);
    }
    const mode = String(filters.paymentMode || filters.payment_mode || '').trim().toLowerCase();
    if (mode) {
      where.push(`LOWER(COALESCE(b.payment_mode,'')) LIKE ?`);
      params.push(`%${mode}%`);
    }
    const whereSql = where.join(' AND ');
    const total = Number((this.db.prepare(`SELECT COUNT(*) c FROM bills b WHERE ${whereSql}`).get(...params) as any)?.c || 0);
    const rows = this.db.prepare(`SELECT b.id, b.bill_no, b.bill_date, b.total, b.paid, b.due, b.discount, b.subtotal,
        b.status, b.payment_mode, b.patient_id, b.consultant_id,
        CASE WHEN COALESCE(b.due,0)<=0 THEN 'PAID' WHEN COALESCE(b.paid,0)>0 THEN 'PARTIAL' ELSE 'DUE' END payment_status,
        p.patient_no, p.name patient_name, p.created_at patient_registered_at,
        COALESCE(c.name,'Walk-in / Direct') consultant_name
      FROM bills b
      JOIN patients p ON p.id=b.patient_id
      LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE ${whereSql}
      ORDER BY b.bill_date DESC, b.id DESC
      LIMIT ? OFFSET ?`).all(...params, pageSize, offset) as any[];
    return { rows, total, page, pageSize };
  }

  cancelBill(billId:number, payload:any={}) {
    this.ensureBillingSchema();
    this.ensureCollectionSchema();
    this.ensureOperationsSchema();
    const bill = this.db.prepare('SELECT * FROM bills WHERE id=?').get(billId) as any;
    if (!bill) throw new Error('Bill not found.');
    if (bill.status === 'CANCELLED') return this.getBill(billId);
    const paid = +bill.paid || 0;
    const refundAmount = +payload.refund_amount || 0;
    const refundMode = String(payload.refund_mode || 'Cash');
    const reason = String(payload.reason || 'Bill cancelled').trim() || 'Bill cancelled';
    const cancelledAt = this.nowIst();
    if (paid > 0 && refundAmount <= 0) throw new Error('Refund is mandatory because payment has already been collected.');
    if (refundAmount > paid) throw new Error('Refund amount cannot be greater than paid amount.');
    const tx = this.db.transaction(() => {
      if (refundAmount > 0) this.db.prepare('INSERT INTO refunds(bill_id,amount,mode,reason,refunded_at) VALUES(?,?,?,?,?)').run(billId, refundAmount, refundMode, reason, cancelledAt);

      const activeCollections = (this.db.prepare("SELECT COUNT(*) c FROM specimen_collections WHERE bill_id=? AND COALESCE(status,'') <> 'CANCELLED'").get(billId) as any)?.c || 0;
      const activeReportItems = (this.db.prepare(`SELECT COUNT(*) c FROM reports r JOIN report_items ri ON ri.report_id=r.id
        WHERE r.bill_id=? AND ri.test_id IS NOT NULL AND COALESCE(ri.collection_status,'PENDING') <> 'CANCELLED'`).get(billId) as any)?.c || 0;

      const nextPaid = Math.max(0, paid - refundAmount);
      this.db.prepare("UPDATE bills SET status='CANCELLED', cancelled_at=?, cancel_reason=?, refund_amount=?, refund_mode=?, paid=?, due=0 WHERE id=?")
        .run(cancelledAt, reason, refundAmount, refundMode, nextPaid, billId);

      // Unpaid commission → CANCELLED; paid commission → REVERSAL_PENDING (no silent wipe)
      const unpaid = this.db.prepare(`UPDATE bill_items SET commission_status='CANCELLED'
        WHERE bill_id=? AND COALESCE(commission_amount,0)>0
          AND UPPER(COALESCE(commission_status,'GENERATED')) IN ('GENERATED','APPROVED','HELD')`).run(billId);
      this.takeBackPaidCommission(bill, reason);
      const paidLines = this.db.prepare(`UPDATE bill_items SET commission_status='REVERSAL_PENDING'
        WHERE bill_id=? AND COALESCE(commission_amount,0)>0
          AND UPPER(COALESCE(commission_status,''))='PAID'`).run(billId);
      this.audit('commission.bill.cancel', JSON.stringify({
        billId,
        billNo: bill.bill_no,
        unpaidCancelled: unpaid.changes || 0,
        paidReversalPending: paidLines.changes || 0
      }));

      this.db.prepare(`UPDATE reports SET status=CASE WHEN COALESCE(status,'')='APPROVED' THEN 'APPROVED_CANCELLED' ELSE 'CANCELLED' END, remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE bill_id=?`)
        .run('Cancelled due to bill cancellation: ' + reason, cancelledAt, billId);

      this.db.prepare(`UPDATE report_items SET collection_status='CANCELLED', sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE report_id IN (SELECT id FROM reports WHERE bill_id=?) AND test_id IS NOT NULL`)
        .run('Bill cancelled: ' + reason, billId);

      // Quick Reporting: mark finished/pending quick reports cancelled so they leave the Finished queue.
      try {
        this.ensureQuickReportingSchema();
        const quickIds = (this.db.prepare(`SELECT id FROM quick_reports WHERE bill_id=? AND UPPER(COALESCE(status,'')) NOT IN ('CANCELLED')`).all(billId) as any[])
          .map((x: any) => +x.id).filter(Boolean);
        this.db.prepare(`UPDATE quick_reports SET status='CANCELLED', updated_at=?, remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
          WHERE bill_id=? AND UPPER(COALESCE(status,'')) NOT IN ('CANCELLED')`)
          .run(cancelledAt, 'Cancelled due to bill cancellation: ' + reason, billId);
        for (const qid of quickIds) {
          try {
            if (typeof (this as any).releaseQuickBarcodeForCancelledReport === 'function') {
              (this as any).releaseQuickBarcodeForCancelledReport(qid, billId, cancelledAt);
            }
          } catch { /* optional on billing base class */ }
        }
      } catch { /* quick schema optional */ }

      this.db.prepare(`UPDATE specimen_collections SET status='CANCELLED', remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=?
        WHERE bill_id=? AND COALESCE(status,'') <> 'CANCELLED'`)
        .run('Cancelled due to bill cancellation: ' + reason, cancelledAt, billId);

      this.db.prepare(`UPDATE outsource_cases SET status='CANCELLED', notes=TRIM(COALESCE(notes,'') || CASE WHEN COALESCE(notes,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE bill_id=? AND COALESCE(status,'') NOT IN ('RECEIVED','CANCELLED')`)
        .run('Cancelled due to bill cancellation: ' + reason, billId);

      this.audit('bill.cancel', `${bill.bill_no} refund ${refundAmount}; paid ${paid}->${nextPaid}; collections cancelled ${activeCollections}; report items cancelled ${activeReportItems}; reason: ${reason}`);
      this.audit('collection.bill.cancel', `${bill.bill_no}: active collections ${activeCollections}, active tests ${activeReportItems}`);
      const cancelledReports = this.db.prepare('SELECT id,status FROM reports WHERE bill_id=?').all(billId) as any[];
      cancelledReports.forEach((rr:any) => this.audit('report.bill.cancel', `${rr.id}:${String(rr.status||'CANCELLED')}:${reason}`));
      return billId;
    });
    return this.getBill(tx());
  }

  deleteBill(billId:number) {
    this.ensureBillingSchema();
    if (!billId) throw new Error('Bill id is required.');
    this.assertBillEditableForClinicalWorkflow(billId);
    const tx = this.db.transaction(() => {
      const bill = this.db.prepare('SELECT bill_no FROM bills WHERE id=?').get(billId) as any;
      if (!bill) throw new Error('Bill not found.');
      if (this.isQuickReportingEnabled()) {
        // Quick mode delete is allowed only when every billed item is still pending in Quick Reporting.
        // Remove only quick-report rows for this bill plus the bill itself.
        const quickIds = (this.db.prepare('SELECT id FROM quick_reports WHERE bill_id=?').all(billId) as any[]).map((x:any)=>+x.id).filter(Boolean);
        for (const id of quickIds) this.db.prepare('DELETE FROM quick_report_items WHERE quick_report_id=?').run(id);
        this.db.prepare('DELETE FROM quick_reports WHERE bill_id=?').run(billId);
        try {
          this.db.prepare('DELETE FROM quick_reporting_barcode_items WHERE bill_id=?').run(billId);
        } catch { /* optional table */ }
        // Cleanup stale normal workflow rows for this bill only if older quick-mode builds created them.
        const staleReportIds = (this.db.prepare("SELECT id FROM reports WHERE bill_id=? AND COALESCE(report_scope,'COLLECTION') IN ('STAGING','COLLECTION')").all(billId) as any[]).map((x:any)=>+x.id).filter(Boolean);
        for (const id of staleReportIds) this.db.prepare('DELETE FROM report_items WHERE report_id=?').run(id);
        this.db.prepare("DELETE FROM reports WHERE bill_id=? AND COALESCE(report_scope,'COLLECTION') IN ('STAGING','COLLECTION')").run(billId);
      } else {
        // Fully-pending normal workflow bill delete removes normal report pending rows too.
        const reportIds = (this.db.prepare('SELECT id FROM reports WHERE bill_id=?').all(billId) as any[]).map((x:any)=>+x.id).filter(Boolean);
        for (const id of reportIds) this.db.prepare('DELETE FROM report_items WHERE report_id=?').run(id);
        this.db.prepare('DELETE FROM reports WHERE bill_id=?').run(billId);
      }
      try {
        const collectionIds = (this.db.prepare('SELECT id FROM specimen_collections WHERE bill_id=?').all(billId) as any[]).map((x:any)=>+x.id).filter(Boolean);
        for (const cid of collectionIds) this.db.prepare('DELETE FROM specimen_collection_tests WHERE collection_id=?').run(cid);
        this.db.prepare('DELETE FROM specimen_collections WHERE bill_id=?').run(billId);
      } catch { /* collection schema optional */ }
      try { this.db.prepare('DELETE FROM outsource_cases WHERE bill_id=?').run(billId); } catch { /* optional */ }
      try { this.db.prepare('DELETE FROM refunds WHERE bill_id=?').run(billId); } catch { /* optional */ }
      this.db.prepare('DELETE FROM bill_items WHERE bill_id=?').run(billId);
      this.db.prepare('DELETE FROM receipts WHERE bill_id=?').run(billId);
      this.db.prepare('DELETE FROM bills WHERE id=?').run(billId);
      this.audit('bill.delete', bill.bill_no || String(billId));
      return { deleted:true, id:billId };
    });
    return tx();
  }


  addReceipt(billId:number, amount:number, mode:string) {
    const tx = this.db.transaction(() => {
      const bill = this.db.prepare('SELECT total,paid,due,status FROM bills WHERE id=?').get(billId) as any;
      if (!bill) throw new Error('Bill not found.');
      if (bill.status === 'CANCELLED') throw new Error('Cannot collect payment for a cancelled bill.');
      const remaining = Math.max(0, (+bill.total || 0) - (+bill.paid || 0));
      const receiptAmount = Math.min(Math.max(0, +amount || 0), remaining);
      if (receiptAmount <= 0) throw new Error('No due amount available for receipt.');
      const receiptNo=this.nextConfiguredNo('receipt','receipts','receipt_no');
      this.db.prepare('INSERT INTO receipts(receipt_no,bill_id,amount,payment_mode,received_at) VALUES(?,?,?,?,?)').run(receiptNo,billId,receiptAmount,mode || 'Cash', this.nowIst());
      this.recalculateBillPayment(billId);
      this.audit('receipt.add', `${receiptNo} / Bill ${billId}`);
      return receiptNo;
    });
    return tx();
  }

  deleteReceipt(billId:number, receiptId:number) {
    const receipt = this.db.prepare('SELECT * FROM receipts WHERE id=? AND bill_id=?').get(receiptId, billId) as any;
    if (!receipt) throw new Error('Receipt not found for this bill.');
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM receipts WHERE id=? AND bill_id=?').run(receiptId, billId);
      this.recalculateBillPayment(billId);
      this.audit('receipt.delete', `${receipt.receipt_no} / Bill ${billId}`);
      return billId;
    });
    return this.getBill(tx());
  }

  protected recalculateBillPayment(billId:number) {
    const paid = (this.db.prepare('SELECT COALESCE(SUM(amount),0) paid FROM receipts WHERE bill_id=?').get(billId) as any).paid || 0;
    const bill = this.db.prepare('SELECT total FROM bills WHERE id=?').get(billId) as any;
    const total = +bill?.total || 0;
    this.db.prepare('UPDATE bills SET paid=?,due=MAX(total-?,0) WHERE id=?').run(paid, paid, billId);
    // Commission is calculated only when a statement is generated for the period — not on receipt.
  }

  protected reportReadyCollectionStatusesSql(alias='ri') {
    return `(COALESCE(${alias}.collection_status,'PENDING')='COLLECTED' OR (COALESCE(${alias}.collection_mode,'')='OUTSOURCE' AND COALESCE(${alias}.collection_status,'PENDING')='OUTSOURCE_RESULT_RECEIVED'))`;
  }

  protected markBillReportQuickPending(billId:number) {
    // Quick Reporting is isolated in quick_reports / quick_report_items.
    // Do not modify normal Lab Workflow reports/report_items here.
    return;
  }

  protected refreshReportMetadataFromMaster(reportId:number) {
    const patient = (this.db.prepare(`SELECT p.* FROM reports r JOIN bills b ON b.id=r.bill_id JOIN patients p ON p.id=b.patient_id WHERE r.id=?`).get(reportId) as any) || {};
    const rows = this.db.prepare(`SELECT ri.id,ri.test_id,t.display_name,t.name,t.report_order,t.priority test_priority,t.highlight_parameter,
        d.name department_name,u.name unit_name,t.normal_range,t.method,t.active_for_reporting
      FROM report_items ri LEFT JOIN tests t ON t.id=ri.test_id LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id
      WHERE ri.report_id=? AND ri.test_id IS NOT NULL`).all(reportId) as any[];
    const upd = this.db.prepare(`UPDATE report_items SET test_name=?,department_name=?,unit=?,normal_range=?,method=?,highlight_parameter=?,selected_for_reporting=?,priority=COALESCE(report_order_override,?) WHERE id=?`);
    for (const r of rows) {
      if (!r.test_id) continue;
      if (Number(r.active_for_reporting ?? 1) !== 1) {
        this.db.prepare('UPDATE report_items SET selected_for_reporting=0 WHERE id=?').run(r.id);
        continue;
      }
      const order = +(r.report_order || r.test_priority || 0);
      const refText = this.selectedReferenceTextForItem({ test_id: r.test_id, normal_range: r.normal_range || '' }, patient) || r.normal_range || '';
      upd.run(r.display_name || r.name || 'Test', r.department_name || '', r.unit_name || '', refText, r.method || '', r.highlight_parameter ? 1 : 0, 1, order, r.id);
    }
  }

  protected ensureReportReady(reportId:number) {
    const r = this.db.prepare('SELECT id,bill_id,status,report_scope FROM reports WHERE id=?').get(reportId) as any;
    if (!r?.id) return;
    const stat = String(r.status || 'DRAFT').toUpperCase();
    const row = this.db.prepare(`SELECT
        COUNT(*) c,
        SUM(CASE WHEN test_id IS NOT NULL AND TRIM(COALESCE(result_value,'')) <> '' THEN 1 ELSE 0 END) entered
      FROM report_items WHERE report_id=?`).get(reportId) as any;
    const count = +(row?.c || 0);
    const entered = +(row?.entered || 0);
    // Pending/untyped reports must always reflect the latest billed profile tree.
    // This also repairs old drafts where multiple billed profiles were collapsed under an inner heading
    // like Proteins/Liver Function. Once values are entered/approved, preserve the report rows.
    const scope = String((r as any).report_scope || '').toUpperCase();

    // COLLECTION reports represent already-collected workflow rows. RECHECK reports are
    // child reports created from selected report items only. Neither should ever rebuild
    // the hidden STAGING collection report from the full bill, because that can re-create
    // all billed/profile tests as Pending Collection.
    if (scope === 'COLLECTION' || scope === 'RECHECK') {
      this.refreshReportMetadataFromMaster(reportId);
      return;
    }

    if (!count || ((stat === 'DRAFT' || stat === 'PENDING' || stat === 'COLLECTION_STAGING') && entered === 0)) this.rebuildReportFromBill(+r.bill_id, 'STAGING');
    this.refreshReportMetadataFromMaster(reportId);
  }


}
