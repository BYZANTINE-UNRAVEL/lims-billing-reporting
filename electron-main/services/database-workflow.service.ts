import { DatabaseRecheckService } from './database-recheck.service';

export abstract class DatabaseWorkflowService extends DatabaseRecheckService {  getReport(id:number) {
    if (this.isQuickReportingEnabled()) {
      if (+id < 0) return this.getQuickPendingReport(Math.abs(+id));
      return this.getQuickFinishedReport(+id);
    }
    // Prefer report id. Only fall back to bill id for staging/collection scopes (deterministic).
    let r=this.db.prepare('SELECT r.*,b.bill_no,b.bill_date,b.patient_snapshot_json,p.id patient_id,p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,p.mobile patient_mobile,p.email patient_email,p.history,c.name consultant_name,c.email consultant_email,c.clinic institution_name FROM reports r JOIN bills b ON b.id=r.bill_id JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE r.id=?').get(id) as any;
    if (!r) {
      r=this.db.prepare(`SELECT r.*,b.bill_no,b.bill_date,b.patient_snapshot_json,p.id patient_id,p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,p.mobile patient_mobile,p.email patient_email,p.history,c.name consultant_name,c.email consultant_email,c.clinic institution_name FROM reports r JOIN bills b ON b.id=r.bill_id JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
        WHERE b.id=? AND UPPER(COALESCE(r.report_scope,'COLLECTION')) IN ('STAGING','COLLECTION')
        ORDER BY CASE UPPER(COALESCE(r.report_scope,'COLLECTION')) WHEN 'STAGING' THEN 0 WHEN 'COLLECTION' THEN 1 ELSE 2 END, r.id DESC
        LIMIT 1`).get(id) as any;
    }
    if(!r) return null;
    this.ensureReportReady(+r.id);
    r=this.db.prepare('SELECT r.*,b.bill_no,b.bill_date,b.patient_snapshot_json,p.id patient_id,p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,p.mobile patient_mobile,p.email patient_email,p.history,c.name consultant_name,c.email consultant_email,c.clinic institution_name FROM reports r JOIN bills b ON b.id=r.bill_id JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE r.id=?').get(r.id) as any;
    r = this.applyPatientSnapshotToRow(r);
    const isRecheckReport = String((r as any).report_kind || '').toUpperCase() === 'RECHECK' || String((r as any).report_scope || '').toUpperCase() === 'RECHECK';
    const items = this.db.prepare(`SELECT ri.*,
      COALESCE(sc.id,0) collection_id,
      CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN COALESCE(sc.outsource_vendor_id,0) ELSE 0 END outsource_vendor_id,
      CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN ov.name ELSE NULL END outsource_vendor_name,
      COALESCE(sc.status, ri.collection_status) sample_collection_status,
      COALESCE(sc.dispatch_status,'') dispatch_status,
      t.result_mode, t.result_data_type, t.input_control_type, t.decimal_places, t.rounding_mode, t.number_format, t.interpretation_enabled, t.interpretation_text,
      (SELECT p.interpretation_enabled FROM profiles p WHERE p.id=ri.source_profile_id) profile_interpretation_enabled,
      (SELECT p.interpretation_text FROM profiles p WHERE p.id=ri.source_profile_id) profile_interpretation_text,
      tf.formula_expression, tf.predefined_formula_key, tf.rounding_decimals, tf.allow_manual_override, CASE WHEN tf.id IS NULL THEN 0 ELSE 1 END has_formula,
      (SELECT GROUP_CONCAT(tro.option_value || '::' || COALESCE(tro.option_label, tro.option_value), '||') FROM test_result_options tro WHERE tro.test_id=ri.test_id AND tro.is_active=1) result_options,
      (SELECT GROUP_CONCAT(tfv.variable_key || '::' || tfv.source_test_id, '||') FROM test_formula_variables tfv WHERE tfv.formula_id=tf.id) formula_variables
      FROM report_items ri
      LEFT JOIN specimen_collection_tests sct ON sct.report_item_id=ri.id
      LEFT JOIN specimen_collections sc ON sc.id=sct.collection_id
      LEFT JOIN outsource_vendors ov ON ov.id=sc.outsource_vendor_id
      LEFT JOIN tests t ON t.id=ri.test_id
      LEFT JOIN test_formulas tf ON tf.test_id=ri.test_id AND tf.is_active=1
      WHERE ri.report_id=? AND COALESCE(ri.selected_for_reporting,1)=1
        AND NOT (COALESCE(ri.excluded_from_approval,0)=1 OR COALESCE(ri.moved_to_recheck_report_id,0)>0)
        AND (
          ri.test_id IS NULL
          OR (
            ${isRecheckReport ? 1 : 0}=1
            AND (
              COALESCE(ri.is_recheck_item,0)=1
              OR COALESCE(ri.original_report_item_id,0)>0
              OR COALESCE(ri.source_report_item_id,0)>0
              OR UPPER(COALESCE(ri.recheck_mode,'NONE')) IN ('INHOUSE','OUTSOURCE','BOTH')
            )
            AND UPPER(COALESCE(ri.result_status,'PENDING')) NOT IN ('CANCELLED','APPROVED','FINALIZED')
            AND UPPER(COALESCE(ri.recheck_status,'PENDING')) NOT IN ('REVERTED','RECHECK_REVERTED','RECHECK_REJECTED','CANCELLED','APPROVED','FINALIZED')
          )
          OR 1=1
        )
      GROUP BY ri.id
      ORDER BY COALESCE(ri.group_order_override, ri.priority, 0), COALESCE(ri.report_order_override, ri.priority, 0), ri.id`).all(r.id) as any[];
    this.attachResultOptions(items);
    this.quickBarcodeSvc().decorateItems(items);
    this.attachSelectedReferenceMeta(items, r);
    return this.attachProfileRemarks({...r, items});
  }
  /** Always date-filter report lists in SQL (bill_date). Never rely on LIMIT + in-memory date filtering. */
  protected normalizeReportListDateRange(filters: { from?: string; to?: string } = {}) {
    const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
    let from = String(filters?.from || '').trim().slice(0, 10);
    let to = String(filters?.to || '').trim().slice(0, 10);
    if (!ok(from) || !ok(to)) {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      from = `${y}-${m}-01`;
      to = `${y}-${m}-${day}`;
    }
    if (from > to) [from, to] = [to, from];
    this.assertFilterDateRange(from, to);
    return { from, to };
  }

  /** Index-friendly bill_date predicate (avoids substr() which blocks idx_bills_date). */
  protected billDateRangeSql(alias = 'b') {
    return `${alias}.bill_date >= ? AND ${alias}.bill_date < date(?, '+1 day')`;
  }

  protected normalizeReportListPaging(filters: { page?: number; pageSize?: number; all?: boolean } = {}) {
    const rawPageSize = Number(filters?.pageSize ?? NaN);
    const rawPage = Number(filters?.page ?? NaN);
    const all = !!filters?.all || rawPageSize === 0;
    const pageSize = all ? 0 : ([10, 25, 50, 100].includes(rawPageSize) ? rawPageSize : 25);
    const page = Math.max(1, Math.floor(Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1));
    return { page, pageSize, all, offset: all ? 0 : (page - 1) * pageSize };
  }

  protected reportListSearchSql(filters: { search?: string; searchField?: string; searchExact?: boolean } = {}) {
    const search = String(filters?.search || '').trim();
    if (!search) return { sql: '', args: [] as string[] };
    const field = String(filters?.searchField || 'NAME').toUpperCase();
    const exact = !!filters?.searchExact;
    if (exact) {
      if (field === 'BILL_NO') return { sql: ' AND TRIM(b.bill_no) = ?', args: [search] };
      if (field === 'MOBILE') return { sql: ' AND TRIM(COALESCE(p.mobile,\'\')) = ?', args: [search] };
      if (field === 'PATIENT_ID') return { sql: ' AND TRIM(COALESCE(p.patient_no,\'\')) = ?', args: [search] };
      if (field === 'CONSULTANT') return { sql: ' AND LOWER(TRIM(COALESCE(c.name,\'Self\'))) = LOWER(?)', args: [search] };
      return { sql: ' AND LOWER(TRIM(COALESCE(p.name,\'\'))) = LOWER(?)', args: [search] };
    }
    const like = `%${search}%`;
    if (field === 'BILL_NO') return { sql: ' AND b.bill_no LIKE ?', args: [like] };
    if (field === 'MOBILE') return { sql: ' AND COALESCE(p.mobile,\'\') LIKE ?', args: [like] };
    if (field === 'PATIENT_ID') return { sql: ' AND COALESCE(p.patient_no,\'\') LIKE ?', args: [like] };
    if (field === 'CONSULTANT') return { sql: ' AND COALESCE(c.name,\'Self\') LIKE ?', args: [like] };
    return { sql: ' AND COALESCE(p.name,\'\') LIKE ?', args: [like] };
  }

  /**
   * Fast pending predicate (index-backed). Walks billed profiles and all nested child
   * profiles (PROFILE → PROFILE → …) so queue membership matches quickBuildBillItems.
   */
  protected quickPendingBillExistsSql(billAlias = 'b') {
    const finishedTest = (testExpr: string) => `
      EXISTS (
        SELECT 1 FROM quick_report_items qri
        JOIN quick_reports qr ON qr.id=qri.quick_report_id
        WHERE qri.bill_id=${billAlias}.id
          AND qri.test_id=${testExpr}
          AND UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
      )`;
    // Recursive membership: root billed profiles + every nested child profile.
    const nestedProfilesCte = `nested_profiles(pid) AS (
        SELECT bi.item_id
        FROM bill_items bi
        JOIN profiles rp ON rp.id=bi.item_id
          AND COALESCE(rp.active,1)=1 AND COALESCE(rp.active_for_reporting,1)=1
        WHERE bi.bill_id=${billAlias}.id AND UPPER(COALESCE(bi.item_type,''))='PROFILE'
        UNION
        SELECT pi.child_profile_id
        FROM profile_items pi
        JOIN nested_profiles np ON np.pid=pi.profile_id
        JOIN profiles cp ON cp.id=pi.child_profile_id
          AND COALESCE(cp.active,1)=1 AND COALESCE(cp.active_for_reporting,1)=1
        WHERE UPPER(COALESCE(pi.item_type,''))='PROFILE' AND COALESCE(pi.child_profile_id,0)>0
      )`;
    return `(
      EXISTS (
        SELECT 1 FROM bill_items bi
        WHERE bi.bill_id=${billAlias}.id AND UPPER(COALESCE(bi.item_type,''))='TEST'
          AND NOT ${finishedTest('bi.item_id')}
      )
      OR EXISTS (
        WITH RECURSIVE ${nestedProfilesCte}
        SELECT 1
        FROM nested_profiles np
        JOIN profile_items pi ON pi.profile_id=np.pid
          AND UPPER(COALESCE(pi.item_type,'TEST'))='TEST' AND pi.test_id IS NOT NULL
        JOIN tests t ON t.id=pi.test_id
          AND COALESCE(t.active,1)=1 AND COALESCE(t.active_for_reporting,1)=1
        WHERE NOT ${finishedTest('pi.test_id')}
      )
      OR EXISTS (
        WITH RECURSIVE ${nestedProfilesCte}
        SELECT 1
        FROM nested_profiles np
        JOIN profile_tests pt ON pt.profile_id=np.pid
        JOIN tests t ON t.id=pt.test_id
          AND COALESCE(t.active,1)=1 AND COALESCE(t.active_for_reporting,1)=1
        WHERE NOT ${finishedTest('pt.test_id')}
      )
    )`;
  }

  protected countQuickPendingBills(from: string, to: string, searchSql: string, searchArgs: string[]) {
    // Cap exact counting — full month EXISTS over stress volume can still be slow.
    // Return at least page-nav friendly totals; badge uses this when under the cap.
    const cap = 5000;
    const rows = this.db.prepare(`SELECT b.id
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE COALESCE(b.status,'BILLED') NOT IN ('CANCELLED','DELETED')
        AND ${this.billDateRangeSql('b')}${searchSql}
        AND ${this.quickPendingBillExistsSql('b')}
      LIMIT ?`).all(from, to, ...searchArgs, cap + 1) as any[];
    const n = rows.length;
    return n > cap ? cap + 1 : n;
  }

  protected listQuickPendingBillPage(from: string, to: string, searchSql: string, searchArgs: string[], all: boolean, pageSize: number, offset: number) {
    const limitSql = all ? '' : ' LIMIT ? OFFSET ?';
    const args = all ? [from, to, ...searchArgs] : [from, to, ...searchArgs, pageSize, offset];
    return this.db.prepare(`SELECT b.id bill_id,b.bill_no,b.bill_date,b.patient_snapshot_json,p.title patient_title,p.name patient_name,p.mobile patient_mobile,p.patient_no,p.age,p.age_value,p.age_unit,p.gender,c.name consultant_name
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE COALESCE(b.status,'BILLED') NOT IN ('CANCELLED','DELETED')
        AND ${this.billDateRangeSql('b')}${searchSql}
        AND ${this.quickPendingBillExistsSql('b')}
      ORDER BY b.id DESC${limitSql}`).all(...args) as any[];
  }

  protected listQuickReports(filters: {
    status?: string; from?: string; to?: string; page?: number; pageSize?: number; all?: boolean;
    search?: string; searchField?: string; searchExact?: boolean; view?: string;
  } = {}) {
    this.ensureQuickReportingSchema();
    const { from, to } = this.normalizeReportListDateRange(filters);
    const { page, pageSize, all, offset } = this.normalizeReportListPaging(filters);
    const search = this.reportListSearchSql(filters);
    const dateSearchArgs = [from, to, ...search.args];
    const wantedRaw = String(filters?.status || '').toUpperCase();
    const wanted = wantedRaw === 'FINISHED' ? 'APPROVED' : wantedRaw;
    const groupByBill = String(filters?.view || 'REPORT').toUpperCase() === 'BILL';

    // Only count the active tab. Pending EXISTS over a year-wide stress DB is too heavy
    // to run on every Finished-tab load; the UI keeps the other badge until that tab loads.
    const finishedCount = (wanted === 'APPROVED' || !wanted)
      ? +((this.db.prepare(`SELECT COUNT(*) c FROM (
        SELECT qr.id FROM quick_reports qr
        JOIN bills b ON b.id=qr.bill_id JOIN patients p ON p.id=qr.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
        WHERE UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
          AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')
          AND ${this.billDateRangeSql('b')}${search.sql}
        GROUP BY qr.id
      )`).get(...dateSearchArgs) as any)?.c || 0)
      : null;

    const finishedBillCount = (wanted === 'APPROVED' && groupByBill)
      ? +((this.db.prepare(`SELECT COUNT(*) c FROM (
        SELECT b.id FROM quick_reports qr
        JOIN bills b ON b.id=qr.bill_id JOIN patients p ON p.id=qr.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
        WHERE UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
          AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')
          AND ${this.billDateRangeSql('b')}${search.sql}
        GROUP BY b.id
      )`).get(...dateSearchArgs) as any)?.c || 0)
      : finishedCount;

    // Defer pending count to DRAFT branch (page first).
    let pendingCount: number | null = null;
    const counts: any = {};
    if (finishedCount != null) counts.APPROVED = groupByBill ? finishedBillCount : finishedCount;

    const mapFinished = (r: any) => {
      const patient = this.applyPatientSnapshotToRow(r);
      return {
        ...patient, status: 'APPROVED', queue_status: 'APPROVED', report_scope: 'QUICK',
        report_title: r.report_no || 'Quick Report', pending_count: 0, entered_count: 0,
        approved_count: +r.item_count || 0, ready_for_entry_count: +r.item_count || 0, entry_locked: 0
      };
    };

    const buildPendingRows = (bills: any[]) => {
      const out: any[] = [];
      for (const b of bills) {
        // Lightweight queue row: count unfinished tests without expanding full typing payload.
        const items = this.quickPendingQueueSummary(+b.bill_id);
        if (!items.item_count) continue;
        const patient = this.applyPatientSnapshotToRow(b);
        out.push({
          id: -Number(b.bill_id), bill_id: +b.bill_id, status: 'DRAFT', queue_status: 'DRAFT', report_scope: 'QUICK',
          report_title: 'Quick Report Pending', item_count: items.item_count, pending_count: items.item_count, approved_count: 0,
          entered_count: 0, ready_for_entry_count: items.item_count, entry_locked: 0,
          quick_barcode_status: items.quick_barcode_status,
          quick_barcode_generated_count: items.quick_barcode_generated_count,
          quick_barcode_pending_count: items.quick_barcode_pending_count,
          ...patient
        });
      }
      return out;
    };

    const finishedSelectSql = `SELECT qr.id,qr.bill_id,qr.report_no,qr.created_at,qr.updated_at,qr.status raw_quick_status,b.bill_no,b.bill_date,b.patient_snapshot_json,p.title patient_title,p.name patient_name,p.mobile patient_mobile,p.patient_no,p.age,p.age_value,p.age_unit,p.gender,c.name consultant_name,COUNT(qri.id) item_count
      FROM quick_reports qr JOIN bills b ON b.id=qr.bill_id JOIN patients p ON p.id=qr.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id LEFT JOIN quick_report_items qri ON qri.quick_report_id=qr.id AND qri.test_id IS NOT NULL
      WHERE UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
        AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')
        AND ${this.billDateRangeSql('b')}${search.sql}`;

    if (wanted === 'DRAFT') {
      // Page first — never block the UI on a full-range pending COUNT.
      const fetchSize = all ? 0 : pageSize + 10;
      const bills = this.listQuickPendingBillPage(from, to, search.sql, search.args, all, fetchSize || pageSize, offset);
      const built = buildPendingRows(bills);
      const rows = all ? built : built.slice(0, pageSize);
      const hasMore = !all && (bills.length > pageSize || built.length > pageSize);
      const total = all
        ? rows.length
        : (hasMore ? offset + pageSize + 1 : offset + rows.length);
      counts.DRAFT = total;
      return { rows, total, page, pageSize: all ? total : pageSize, counts };
    }

    if (wanted === 'APPROVED') {
      if (groupByBill) {
        const billIdsSql = `SELECT b.id bill_id FROM quick_reports qr
          JOIN bills b ON b.id=qr.bill_id JOIN patients p ON p.id=qr.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
          WHERE UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'
            AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')
            AND ${this.billDateRangeSql('b')}${search.sql}
          GROUP BY b.id ORDER BY MAX(qr.id) DESC` + (all ? '' : ' LIMIT ? OFFSET ?');
        const billIdArgs = all ? dateSearchArgs : [...dateSearchArgs, pageSize, offset];
        const billIds = (this.db.prepare(billIdsSql).all(...billIdArgs) as any[]).map((r) => +r.bill_id).filter(Boolean);
        let rows: any[] = [];
        if (billIds.length) {
          const placeholders = billIds.map(() => '?').join(',');
          const finished = this.db.prepare(`${finishedSelectSql} AND qr.bill_id IN (${placeholders}) GROUP BY qr.id ORDER BY qr.id DESC`)
            .all(...dateSearchArgs, ...billIds) as any[];
          rows = finished.map(mapFinished);
        }
        const total = finishedBillCount ?? rows.length;
        return { rows, total, page, pageSize: all ? total : pageSize, counts };
      }
      const finishedSql = `${finishedSelectSql} GROUP BY qr.id ORDER BY qr.id DESC` + (all ? '' : ' LIMIT ? OFFSET ?');
      const finishedArgs = all ? dateSearchArgs : [...dateSearchArgs, pageSize, offset];
      const finished = this.db.prepare(finishedSql).all(...finishedArgs) as any[];
      const total = finishedCount ?? finished.length;
      return { rows: finished.map(mapFinished), total, page, pageSize: all ? total : pageSize, counts };
    }

    // No status filter (analytics): page-scoped or full range.
    pendingCount = this.countQuickPendingBills(from, to, search.sql, search.args);
    counts.DRAFT = pendingCount;
    const pendingBills = this.listQuickPendingBillPage(from, to, search.sql, search.args, true, 0, 0);
    const pendingRows = buildPendingRows(pendingBills);
    const finished = this.db.prepare(`${finishedSelectSql} GROUP BY qr.id ORDER BY qr.id DESC`).all(...dateSearchArgs) as any[];
    const rows = [...pendingRows, ...finished.map(mapFinished)];
    const total = rows.length;
    const pageRows = all ? rows : rows.slice(offset, offset + pageSize);
    return { rows: pageRows, total, page, pageSize: all ? total : pageSize, counts };
  }

  listReports(statusOrFilters: any = '', filters: any = {}) {
    const opts = (statusOrFilters && typeof statusOrFilters === 'object' && !Array.isArray(statusOrFilters))
      ? { ...statusOrFilters }
      : { ...(filters || {}), status: statusOrFilters };
    if (this.isQuickReportingEnabled()) return this.listQuickReports(opts);

    const { from, to } = this.normalizeReportListDateRange(opts);
    const { page, pageSize, all, offset } = this.normalizeReportListPaging(opts);
    const search = this.reportListSearchSql(opts);
    const dateSearchArgs = [from, to, ...search.args];
    const status = String(opts?.status || '').toUpperCase();

    const baseSelect = `SELECT r.id,
        SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='PENDING' OR TRIM(COALESCE(ri.result_value,''))='' THEN 1 ELSE 0 END) pending_count,
        SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='ENTERED' AND TRIM(COALESCE(ri.result_value,''))<>'' THEN 1 ELSE 0 END) entered_count,
        SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='APPROVED' AND TRIM(COALESCE(ri.result_value,''))<>'' THEN 1 ELSE 0 END) approved_count,
        SUM(CASE WHEN UPPER(COALESCE(ri.recheck_mode,'NONE')) <> 'NONE'
          AND COALESCE(ri.selected_for_reporting,1)=1
          AND COALESCE(ri.excluded_from_approval,0)=0
          AND COALESCE(ri.moved_to_recheck_report_id,0)=0
          AND UPPER(COALESCE(ri.result_status,'PENDING')) NOT IN ('CANCELLED','APPROVED','FINALIZED')
          AND UPPER(COALESCE(ri.recheck_status,'REQUESTED')) NOT IN ('DONE','REVERTED','RECHECK_REVERTED','RECHECK_REJECTED','CANCELLED','RECHECK_CANCELLED','APPROVED','FINALIZED')
          THEN 1 ELSE 0 END) recheck_count,
        COUNT(ri.id) item_count,
        UPPER(COALESCE(r.status,'')) raw_status,
        UPPER(COALESCE(r.report_scope,'COLLECTION')) scope,
        UPPER(COALESCE(r.report_kind,'')) kind
      FROM reports r
      JOIN bills b ON b.id=r.bill_id
      JOIN patients p ON p.id=b.patient_id
      LEFT JOIN report_items ri ON ri.report_id=r.id AND ri.test_id IS NOT NULL AND COALESCE(ri.selected_for_reporting,1)=1 AND NOT (COALESCE(ri.excluded_from_approval,0)=1 OR COALESCE(ri.moved_to_recheck_report_id,0)>0)
      WHERE COALESCE(r.report_scope,'COLLECTION')<>'STAGING' AND COALESCE(r.status,'')<>'COLLECTION_STAGING'
        AND substr(COALESCE(b.bill_date,''),1,10) BETWEEN ? AND ?${search.sql}
      GROUP BY r.id
      HAVING COUNT(ri.id) > 0`;

    const stats = this.db.prepare(`${baseSelect} ORDER BY r.id DESC`).all(...dateSearchArgs) as any[];
    const withQueue = stats.map((row: any) => {
      const pending = +row.pending_count || 0;
      const totalItems = +row.item_count || 0;
      const isRecheckReport = String(row.scope || '') === 'RECHECK' || String(row.kind || '') === 'RECHECK';
      const activeRecheckCount = +row.recheck_count || 0;
      if (isRecheckReport && activeRecheckCount <= 0) return null;
      let queue_status = 'DRAFT';
      if (String(row.raw_status || '').includes('CANCEL')) queue_status = 'CANCELLED';
      else if ((+row.approved_count || 0) > 0 && pending === 0 && (+row.entered_count || 0) === 0) queue_status = 'APPROVED';
      else queue_status = pending > 0 || totalItems === 0 ? 'DRAFT' : 'TYPED';
      return { ...row, queue_status, is_recheck_report: isRecheckReport ? 1 : 0 };
    }).filter(Boolean) as any[];

    const counts = {
      DRAFT: withQueue.filter(r => r.queue_status === 'DRAFT' && !(+r.recheck_count || 0)).length,
      APPROVED: withQueue.filter(r => r.queue_status === 'APPROVED').length,
      TYPED: withQueue.filter(r => r.queue_status === 'TYPED').length,
      CANCELLED: withQueue.filter(r => r.queue_status === 'CANCELLED').length,
      RECHECK: withQueue.filter(r => (+r.recheck_count || 0) > 0).length
    };

    let filtered = status === 'RECHECK'
      ? withQueue.filter(r => (+r.recheck_count || 0) > 0)
      : status
        ? withQueue.filter(r => r.queue_status === status && !(+r.recheck_count || 0))
        : withQueue;
    const total = filtered.length;
    if (!all) filtered = filtered.slice(offset, offset + pageSize);

    for (const row of filtered) {
      try { this.ensureReportReady(+row.id); } catch (err) { console.error('Unable to prepare report', row.id, err); }
    }

    const idList = filtered.map(r => +r.id).filter(Boolean);
    if (!idList.length) return { rows: [], total, page, pageSize: all ? total : pageSize, counts };

    const placeholders = idList.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT r.*,b.bill_no,b.bill_date,b.patient_snapshot_json,p.title patient_title,p.name patient_name,p.mobile patient_mobile,p.patient_no,p.age,p.age_value,p.age_unit,p.gender,c.name consultant_name,
        MIN(sc.collected_at) collected_at,
        CASE WHEN COUNT(DISTINCT COALESCE(sc.id,0)) > 1 THEN 'MULTI_SAMPLE' ELSE COALESCE(NULLIF(TRIM(MAX(ri.specimen_id)),''), NULLIF(TRIM(MAX(ri.specimen_name)),''), 'NO_SAMPLE') END specimen_group_key,
        CASE WHEN COUNT(DISTINCT COALESCE(sc.id,0)) > 1 THEN 'Multiple specimens' ELSE COALESCE(NULLIF(TRIM(MAX(ri.specimen_name)),''),'Specimen') END specimen_label,
        CASE WHEN COUNT(DISTINCT COALESCE(NULLIF(TRIM(ri.sample_type),''),'Unspecified')) > 1 THEN 'Multiple collection types' ELSE COALESCE(NULLIF(TRIM(MAX(ri.sample_type)),''),'Unspecified') END collection_type_label,
        0 collection_id,
        COALESCE(NULLIF(TRIM(MAX(ri.collection_mode)),''),'INHOUSE') collection_mode,
        MAX(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN COALESCE(sc.outsource_vendor_id,0) ELSE 0 END) queue_vendor_id,
        CASE WHEN MAX(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN 1 ELSE 0 END)=1 THEN 'OUTSOURCE' ELSE 'INHOUSE' END workflow_key,
        CASE WHEN MAX(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN 1 ELSE 0 END)=1 THEN 'Outsource' ELSE 'In-house' END workflow_label,
        '' queue_group_key,
        COUNT(ri.id) item_count,
        SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='PENDING' OR TRIM(COALESCE(ri.result_value,''))='' THEN 1 ELSE 0 END) pending_count,
        SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='ENTERED' AND TRIM(COALESCE(ri.result_value,''))<>'' THEN 1 ELSE 0 END) entered_count,
        SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='APPROVED' AND TRIM(COALESCE(ri.result_value,''))<>'' THEN 1 ELSE 0 END) approved_count,
        SUM(CASE WHEN UPPER(COALESCE(ri.recheck_mode,'NONE')) <> 'NONE'
          AND COALESCE(ri.selected_for_reporting,1)=1
          AND COALESCE(ri.excluded_from_approval,0)=0
          AND COALESCE(ri.moved_to_recheck_report_id,0)=0
          AND UPPER(COALESCE(ri.result_status,'PENDING')) NOT IN ('CANCELLED','APPROVED','FINALIZED')
          AND UPPER(COALESCE(ri.recheck_status,'REQUESTED')) NOT IN ('DONE','REVERTED','RECHECK_REVERTED','RECHECK_REJECTED','CANCELLED','RECHECK_CANCELLED','APPROVED','FINALIZED')
          THEN 1 ELSE 0 END) recheck_count,
        SUM(CASE WHEN ${this.reportReadyCollectionStatusesSql('ri')} THEN 1 ELSE 0 END) ready_for_entry_count
      FROM reports r
      JOIN bills b ON b.id=r.bill_id
      JOIN patients p ON p.id=b.patient_id
      LEFT JOIN consultants c ON c.id=b.consultant_id
      LEFT JOIN report_items ri ON ri.report_id=r.id AND ri.test_id IS NOT NULL AND COALESCE(ri.selected_for_reporting,1)=1 AND NOT (COALESCE(ri.excluded_from_approval,0)=1 OR COALESCE(ri.moved_to_recheck_report_id,0)>0)
      LEFT JOIN specimen_collection_tests sct ON sct.report_item_id=ri.id
      LEFT JOIN specimen_collections sc ON sc.id=sct.collection_id
      WHERE r.id IN (${placeholders})
      GROUP BY r.id
      ORDER BY r.id DESC`).all(...idList) as any[];

    const queueById = new Map(filtered.map(r => [+r.id, r]));
    const visibleRows: any[] = [];
    for (const row of rows) {
      const meta = queueById.get(+row.id);
      row.queue_status = meta?.queue_status || 'DRAFT';
      row.ready_for_entry_count = +row.ready_for_entry_count || 0;
      row.entry_locked = row.ready_for_entry_count <= 0;
      row.is_recheck_report = meta?.is_recheck_report || 0;
      row.status = row.queue_status;
      delete row.interpretation_overrides_json; // can hold images; lists do not need it
      visibleRows.push(this.applyPatientSnapshotToRow(row));
    }
    return { rows: visibleRows, total, page, pageSize: all ? total : pageSize, counts };
  }

  protected calculateReportFormulaValue(testId: number, reportItems: any[]) {
    const formula = this.db.prepare('SELECT * FROM test_formulas WHERE test_id=? AND is_active=1 ORDER BY id DESC LIMIT 1').get(testId) as any;
    if (!formula?.id) return null;
    const vars = this.db.prepare('SELECT * FROM test_formula_variables WHERE formula_id=?').all(formula.id) as any[];
    let expr = String(formula.formula_expression || '').trim().replace(/\^/g, '**');
    const missing:string[] = [];
    for (const v of vars) {
      const source = reportItems.find((ri:any) => +ri.test_id === +v.source_test_id);
      const value = Number(String(source?.result_value ?? '').replace(/,/g, '').trim());
      if (!Number.isFinite(value)) { missing.push(String(v.variable_key)); continue; }
      expr = expr.replace(new RegExp(`\\b${String(v.variable_key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), String(value));
    }
    if (missing.length) return { value: null, status: `Missing dependency: ${missing.join(', ')}`, allow_manual_override: +formula.allow_manual_override || 0 };
    if (!/^[0-9+\-*/().\s]*$/.test(expr)) return { value: null, status: 'Formula error', allow_manual_override: +formula.allow_manual_override || 0 };
    try {
      const raw = Function(`"use strict"; return (${expr})`)();
      if (!Number.isFinite(Number(raw))) return { value: null, status: 'Formula error', allow_manual_override: +formula.allow_manual_override || 0 };
      const decimals = Number.isFinite(+formula.rounding_decimals) ? Math.max(0,+formula.rounding_decimals) : 2;
      const factor = Math.pow(10, decimals);
      const mode = String(formula.rounding_mode || 'NEAREST').toUpperCase().replace(/[\s-]+/g, '_');
      let n = Number(raw);
      if (mode === 'NO_TRANSFORM' || mode === 'NOTRANSFORM') {
        return { value: String(n), status: 'Calculated', allow_manual_override: +formula.allow_manual_override || 0 };
      }
      if (mode.includes('CEIL') || mode === 'UP') n = Math.ceil(n * factor) / factor;
      else if (mode.includes('FLOOR') || mode === 'DOWN') n = Math.floor(n * factor) / factor;
      else n = Math.round(n * factor) / factor;
      return { value: n.toFixed(decimals), status: 'Calculated', allow_manual_override: +formula.allow_manual_override || 0 };
    } catch { return { value: null, status: 'Formula error', allow_manual_override: +formula.allow_manual_override || 0 }; }
  }

  protected normalizeReportValueForTest(item:any, value:any) {
    const test = item?.test_id ? this.db.prepare('SELECT result_data_type,decimal_places,rounding_mode,number_format,output_operator,output_constant FROM tests WHERE id=?').get(+item.test_id) as any : null;
    const type = String(test?.result_data_type || item?.result_data_type || '').toUpperCase();
    if (type !== 'NUMBER' && type !== 'CALCULATED') return String(value ?? '').trim();
    const mode = String(test?.rounding_mode || item?.rounding_mode || 'NEAREST').toUpperCase().replace(/[\s-]+/g, '_');
    // Preserve exactly what was typed — no rounding, padding, or output constant rewrite.
    if (mode === 'NO_TRANSFORM' || mode === 'NOTRANSFORM') {
      return String(value ?? '').trim();
    }
    const trimmed = String(value ?? '').replace(/,/g, '').trim();
    // Keep inequality results (<N / >N) as typed; Auto flag logic parses them separately.
    if (/^[<>]/.test(trimmed)) return trimmed;
    let raw = Number(trimmed);
    if (!Number.isFinite(raw)) return String(value ?? '').trim();
    const op = String(test?.output_operator || item?.output_operator || '+');
    const constant = Number(test?.output_constant ?? item?.output_constant ?? 0);
    if (Number.isFinite(constant)) {
      if (op === '+') raw += constant;
      else if (op === '-') raw -= constant;
      else if (op === '*') raw *= constant;
      else if (op === '/' && constant !== 0) raw /= constant;
    }
    const places = Number.isFinite(+test?.decimal_places) ? Math.max(0,+test.decimal_places) : (Number.isFinite(+item?.decimal_places) ? Math.max(0,+item.decimal_places) : 2);
    const f = Math.pow(10, places);
    let n = raw;
    if (mode.includes('CEIL') || mode === 'UP') n = Math.ceil(n*f)/f;
    else if (mode.includes('FLOOR') || mode === 'DOWN') n = Math.floor(n*f)/f;
    else n = Math.round(n*f)/f;
    return n.toFixed(places);
  }

  /** True if any selected test row has a non-empty reportable value (mirrors UI hasRealResultValue). */
  protected selectionHasRealResultValue(selected:any[]): boolean {
    return (selected || []).some((item:any) => {
      if (!item?.test_id) return false;
      const source = String(item?.final_result_source || '').toUpperCase();
      const method = String(item?.vendor_result_method || '').toUpperCase();
      const resultValue = String(item?.result_value || '').trim();
      const outsourceValue = String(item?.outsource_result_value || '').trim();
      const internalValue = String(item?.internal_check_value || '').trim();
      const vendorFile = String(item?.vendor_report_file || '').trim();
      if (method === 'ATTACH_REPORT_ONLY' || source === 'VENDOR_REPORT') return !!vendorFile || resultValue === 'See attached vendor report';
      if (source === 'OUTSOURCE') return !!outsourceValue || !!resultValue;
      if (source === 'INTERNAL_CHECK') return !!internalValue || !!resultValue;
      return !!resultValue;
    });
  }

  protected quickItemKey(billItemId:any, testId:any) { return `${Number(billItemId) || 0}:${Number(testId) || 0}`; }
  protected quickSyntheticItemId(billItemId:any, testId:any) { return (Number(billItemId) || 0) * 100000 + (Number(testId) || 0); }

  /**
   * Keep report option controls independent from SQLite GROUP_CONCAT formatting.
   * Electron can safely clone this plain array, and the renderer gets the same
   * option shape for pending, finished and normal reports.
   */
  protected attachResultOptions(items:any[]) {
    const testIds = Array.from(new Set((items || []).map(item => +item?.test_id || 0).filter(Boolean)));
    if (!testIds.length) return items || [];
    const placeholders = testIds.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT test_id,option_value,COALESCE(option_label,option_value) option_label,display_order
      FROM test_result_options
      WHERE COALESCE(is_active,1)=1 AND test_id IN (${placeholders})
      ORDER BY test_id,display_order,id`).all(...testIds) as any[];
    const byTest = new Map<number, any[]>();
    for (const row of rows) {
      const options = byTest.get(+row.test_id) || [];
      options.push({ value:String(row.option_value || '').trim(), label:String(row.option_label || row.option_value || '').trim() });
      byTest.set(+row.test_id, options);
    }
    for (const item of items || []) {
      if (!item?.test_id) continue;
      const options = byTest.get(+item.test_id) || [];
      item.options = options;
      if (options.length) item.result_options = options.map(option => `${option.value}::${option.label}`).join('||');
    }
    return items || [];
  }

  protected quickBaseBillRow(billId:number) {
    const row = this.db.prepare(`SELECT b.id bill_id,b.bill_no,b.bill_date,b.patient_snapshot_json,p.id patient_id,p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,p.mobile patient_mobile,p.email patient_email,p.history,c.name consultant_name
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE b.id=?`).get(billId) as any;
    return this.applyPatientSnapshotToRow(row);
  }

  protected quickActiveItemKeys(billId?: number) {
    // Bill-scoped only — never load every finished item_key in the DB (crashes at stress volume).
    const id = Number(billId || 0);
    if (!id) return new Set<string>();
    const rows = this.db.prepare(`SELECT qri.item_key
      FROM quick_report_items qri
      JOIN quick_reports qr ON qr.id=qri.quick_report_id
      WHERE qr.bill_id=?
        AND UPPER(COALESCE(qr.status,'FINISHED'))='FINISHED'`).all(id) as any[];
    return new Set(rows.map(r => String(r.item_key || '')).filter(Boolean));
  }

  /**
   * Collect reportable test ids for a profile, including nested PROFILE children at every level.
   * Mirrors quickBuildBillItems expandProfile membership (active + active_for_reporting).
   * ID walk only — not a full item expand.
   */
  protected collectReportableTestIdsFromProfile(
    profileId: number,
    seen: Set<number> = new Set<number>(),
    out: Set<number> = new Set<number>()
  ): Set<number> {
    const pid = +profileId || 0;
    if (!pid || seen.has(pid)) return out;
    seen.add(pid);
    const profile = this.db.prepare(`
      SELECT id FROM profiles
      WHERE id=? AND COALESCE(active,1)=1 AND COALESCE(active_for_reporting,1)=1
    `).get(pid) as any;
    if (!profile?.id) return out;

    let usedLayout = false;
    try {
      const rows = this.db.prepare(`
        SELECT item_type, test_id, child_profile_id
        FROM profile_items WHERE profile_id=? ORDER BY priority, id
      `).all(pid) as any[];
      if (rows.length) {
        usedLayout = true;
        for (const row of rows) {
          const type = String(row.item_type || 'TEST').toUpperCase();
          if (type === 'TEST' && +row.test_id) {
            const t = this.db.prepare(`
              SELECT id FROM tests
              WHERE id=? AND COALESCE(active,1)=1 AND COALESCE(active_for_reporting,1)=1
            `).get(+row.test_id) as any;
            if (t?.id) out.add(+t.id);
          } else if (type === 'PROFILE' && +row.child_profile_id) {
            this.collectReportableTestIdsFromProfile(+row.child_profile_id, seen, out);
          }
        }
      }
    } catch { /* profile_items may be absent on older DBs */ }

    if (!usedLayout) {
      const pts = this.db.prepare(`
        SELECT pt.test_id FROM profile_tests pt
        JOIN tests t ON t.id=pt.test_id
          AND COALESCE(t.active,1)=1 AND COALESCE(t.active_for_reporting,1)=1
        WHERE pt.profile_id=?
      `).all(pid) as any[];
      for (const pt of pts) if (+pt.test_id) out.add(+pt.test_id);
    }
    return out;
  }

  /** Lightweight pending queue row stats — nested profiles included; still ID-only (not full expand). */
  protected quickPendingQueueSummary(billId: number) {
    const finished = this.finishedQuickTestIdsForBill(billId);
    const pendingIds = new Set<number>();
    const add = (id: number) => { if (id && !finished.has(id)) pendingIds.add(id); };

    const tests = this.db.prepare(`SELECT item_id FROM bill_items WHERE bill_id=? AND UPPER(COALESCE(item_type,''))='TEST'`).all(billId) as any[];
    for (const t of tests) {
      const tid = +t.item_id || 0;
      if (!tid) continue;
      const ok = this.db.prepare(`
        SELECT id FROM tests WHERE id=? AND COALESCE(active,1)=1 AND COALESCE(active_for_reporting,1)=1
      `).get(tid) as any;
      if (ok?.id) add(tid);
    }

    const profiles = this.db.prepare(`SELECT item_id FROM bill_items WHERE bill_id=? AND UPPER(COALESCE(item_type,''))='PROFILE'`).all(billId) as any[];
    for (const p of profiles) {
      const pid = +p.item_id || 0;
      if (!pid) continue;
      for (const tid of this.collectReportableTestIdsFromProfile(pid)) add(tid);
    }

    const item_count = pendingIds.size;
    let generated = 0;
    try {
      const rows = this.db.prepare(`SELECT DISTINCT test_id FROM quick_reporting_barcode_items
        WHERE bill_id=? AND COALESCE(barcode_generated,0)=1 AND test_id IS NOT NULL`).all(billId) as any[];
      for (const r of rows) if (pendingIds.has(+r.test_id)) generated += 1;
    } catch { generated = 0; }
    const pendingBc = Math.max(0, item_count - generated);
    const quick_barcode_status = item_count > 0 && generated >= item_count
      ? 'GENERATED'
      : generated > 0 ? 'PARTIAL' : 'PENDING';
    return {
      item_count,
      quick_barcode_status,
      quick_barcode_generated_count: generated,
      quick_barcode_pending_count: pendingBc
    };
  }

  /**
   * Profile members: attach Masters profile_items / profile_tests priority so
   * typing ↑↓ can exchange layout-scale ranks (same idea as singles + report_order).
   */
  protected attachMasterProfileOrders(items:any[]) {
    if (!Array.isArray(items) || !items.length) return items;
    const cache = new Map<string, number>();
    const lookup = (profileId:number, testId:number) => {
      const key = `${profileId}:${testId}`;
      if (cache.has(key)) return cache.get(key)!;
      let master = 0;
      try {
        const pi = this.db.prepare(`
          SELECT priority FROM profile_items
          WHERE profile_id=? AND UPPER(COALESCE(item_type,'TEST'))='TEST' AND test_id=?
          ORDER BY priority,id LIMIT 1`).get(profileId, testId) as any;
        master = +(pi?.priority || 0) || 0;
        if (!master) {
          const pt = this.db.prepare(`
            SELECT priority FROM profile_tests
            WHERE profile_id=? AND test_id=?
            ORDER BY priority,id LIMIT 1`).get(profileId, testId) as any;
          master = +(pt?.priority || 0) || 0;
        }
      } catch { master = 0; }
      cache.set(key, master);
      return master;
    };
    for (const item of items) {
      if (!item?.test_id) continue;
      const profileId = +(item.source_profile_id || 0);
      if (!profileId) continue;
      if (+(item.master_profile_order || 0) > 0) continue;
      const master = lookup(profileId, +item.test_id);
      if (master > 0) item.master_profile_order = master;
    }
    return items;
  }

  /**
   * Singles: fill Masters report_order only when override is missing.
   * Never overwrite a saved typing/PDF order value.
   * Also collapse legacy Masters-encoded fractional group_order so PDF/typing
   * sort by report_order_override within the department.
   */
  protected applyMasterReportOrderToSinglesUnlessTypingOverride(items:any[]) {
    if (!Array.isArray(items) || !items.length) return items;
    for (const item of items) {
      if (!item?.test_id) continue;
      const isSingle = !(+(item.source_profile_id || 0)) && !String(item.source_profile_name || '').trim();
      if (!isSingle) continue;
      let master = +(item.master_report_order ?? 0) || 0;
      if (!master) {
        try {
          const t = this.db.prepare('SELECT report_order, priority FROM tests WHERE id=?').get(+item.test_id) as any;
          master = +(t?.report_order || t?.priority || 0) || 0;
        } catch { master = 0; }
      }
      if (master) item.master_report_order = master;
      const hasSaved = item.report_order_override !== null
        && item.report_order_override !== undefined
        && item.report_order_override !== '';
      if (!hasSaved && master) {
        item.report_order_override = master;
        item.priority = master;
      }
      // Only collapse legacy Masters fractions (e.g. 3000.07). Do NOT rewrite
      // dept*10000 card orders or other shared group values down to raw dept priority —
      // that made Biochemistry singles (3000) sort before Hematology profiles (10001000).
      const go = +(item.group_order_override ?? Number.NaN);
      if (Number.isFinite(go) && go !== Math.floor(go) && Math.abs(go) < 10000) {
        const dp = +(item.department_priority ?? Number.NaN);
        item.group_order_override = Number.isFinite(dp) ? dp : Math.floor(go);
      }
    }
    return items;
  }

  protected quickBuildBillItems(billId:number, includeFinished=false, quickReportId=0) {
    // item_key is bill_item_id:test_id. Updating a bill replaces bill_items (new ids), so
    // finished keys alone would miss and re-show finished tests in Pending. Also block by
    // finished test_id for this bill so only newly added unfinished work remains pending.
    const blocked = includeFinished ? new Set<string>() : this.quickActiveItemKeys(billId);
    const finishedTestIds = includeFinished ? new Set<number>() : this.finishedQuickTestIdsForBill(billId);
    const isBlockedTest = (billItemId:any, testId:any) => {
      const tid = +testId || 0;
      if (!tid) return true;
      if (finishedTestIds.has(tid)) return true;
      return blocked.has(this.quickItemKey(billItemId, tid));
    };
    const billPatient = this.quickBaseBillRow(billId) || {};
    const out:any[] = [];
    const insertedKeys = new Set<string>();
    let seq = 0;
    const nextOrder = (fallback:any) => { seq += 1; return (+fallback || 0) + seq / 1000; };
    const profileName = (p:any, fallback='Profile / group') => String(p?.display_name || p?.name || fallback || 'Profile / group').trim();
    const pushHeading = (billItemId:number, title:string, priority:any, kind='PROFILE', sourceProfileId:any=null, sourceProfileName:any='', departmentOverride:any=null, cardGroup:any=null) => {
      const text = String(title || '').trim();
      if (!text) return;
      // Only apply profile department when it has a real Masters name; otherwise leave blank.
      const deptName = String(departmentOverride?.name || '').trim();
      const deptPriority = deptName
        ? (departmentOverride?.priority == null || departmentOverride?.priority === '' ? 9999 : +departmentOverride.priority)
        : 9999;
      const reportOrder = +(priority || 0) || 0;
      // Unique key per heading text/kind so multiple INNER side-headers under one profile are kept.
      const itemKey = `H:${billItemId}:${String(kind || 'PROFILE').toUpperCase()}:${sourceProfileId || 0}:${text}:${reportOrder}`;
      // Card order within department only — department sort uses department_priority.
      const groupOrder = cardGroup != null && cardGroup !== ''
        ? +cardGroup
        : reportOrder;
      out.push({
        id: -(1000000000 + (++seq)), report_id: quickReportId || -billId, quick_report_id: quickReportId || 0,
        bill_id: billId, bill_item_id: billItemId, item_key: itemKey,
        test_id: null, test_name: text, department_name: deptName, side_header: kind === 'INNER' ? text : '', result_value: '', unit: '', normal_range: '', method: '',
        priority: nextOrder(priority), highlight_parameter: 0, heading_kind: kind, source_profile_id: sourceProfileId || null, source_profile_name: String(sourceProfileName || '').trim(),
        result_status: 'PENDING', selected_for_reporting: 1,
        department_id: deptName ? (departmentOverride?.id || null) : null,
        department_priority: deptPriority,
        group_order_override: groupOrder,
        report_order_override: reportOrder
      });
    };
    const pushTest = (billItemId:number, testId:number, priority:any, sourceProfileId:any=null, sourceProfileName:any='', departmentOverride:any=null, layoutMasterPriority:any=null, cardGroup:any=null) => {
      if (!testId) return;
      const key = this.quickItemKey(billItemId, testId);
      if (isBlockedTest(billItemId, testId) || insertedKeys.has(key)) return;
      const t = this.db.prepare(`SELECT t.*,d.name department_name,d.priority department_priority,u.name unit_name,
          tf.formula_expression, tf.predefined_formula_key, tf.rounding_decimals, tf.allow_manual_override, CASE WHEN tf.id IS NULL THEN 0 ELSE 1 END has_formula,
          (SELECT GROUP_CONCAT(tro.option_value || '::' || COALESCE(tro.option_label, tro.option_value), '||') FROM test_result_options tro WHERE tro.test_id=t.id AND tro.is_active=1) result_options,
          (SELECT GROUP_CONCAT(tfv.variable_key || '::' || tfv.source_test_id, '||') FROM test_formula_variables tfv WHERE tfv.formula_id=tf.id) formula_variables
        FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN test_formulas tf ON tf.test_id=t.id AND tf.is_active=1
        WHERE t.id=? AND COALESCE(t.active,1)=1 AND COALESCE(t.active_for_reporting,1)=1`).get(testId) as any;
      if (!t?.id) return;
      insertedKeys.add(key);
      // Profile department wins only when Masters assigned a real department name.
      // Mixed / blank profile dept → each test keeps its own department + priority.
      const overrideName = String(departmentOverride?.name || '').trim();
      const deptName = overrideName || String(t.department_name || '').trim();
      const deptPriority = overrideName
        ? (departmentOverride?.priority == null || departmentOverride?.priority === '' ? 9999 : +departmentOverride.priority)
        : (t.department_priority == null || t.department_priority === '' ? 9999 : +t.department_priority);
      // Singles: Masters Report order only (not bill priority / billing_order).
      // Profile members: remapped layout slot for within-card test order (card group comes from profile Masters order).
      const isSingle = !(+(sourceProfileId || 0)) && !String(sourceProfileName || '').trim();
      const reportOrder = isSingle
        ? (+(t.report_order || t.priority || 0) || 0)
        : (+(priority || t.report_order || t.priority || 0) || 0);
      // group_order = card-within-department only. Department order is department_priority.
      // Singles default within=5000 (after profiles). Profiles share one cardGroup from Masters profile order.
      const groupOrder = isSingle
        ? 5000
        : (cardGroup != null && cardGroup !== '' ? +cardGroup : (+(priority || 0) || 0));
      const layoutMaster = !isSingle
        ? (+(layoutMasterPriority ?? 0) || +(priority || 0) || 0)
        : 0;
      out.push({
        id: this.quickSyntheticItemId(billItemId, testId), report_id: quickReportId || -billId, quick_report_id: quickReportId || 0,
        bill_id: billId, bill_item_id: billItemId, item_key: key, test_id: t.id, test_name: t.display_name || t.name, department_name: deptName, side_header: '',
        result_value: '', unit: t.unit_name || '', normal_range: this.selectedReferenceTextForItem({ test_id: t.id, normal_range: t.normal_range || '' }, billPatient) || t.normal_range || '', method: t.method || '', priority: nextOrder(reportOrder),
        highlight_parameter: t.highlight_parameter ? 1 : 0, heading_kind: '', source_profile_id: sourceProfileId || null, source_profile_name: sourceProfileName || '',
        result_status: 'PENDING', selected_for_reporting: 1, result_mode: t.result_mode, result_data_type: t.result_data_type, input_control_type: t.input_control_type,
        decimal_places: t.decimal_places, rounding_mode: t.rounding_mode, number_format: t.number_format, interpretation_enabled: t.interpretation_enabled,
        interpretation_text: t.interpretation_text, result_options: t.result_options || '', formula_expression: t.formula_expression, predefined_formula_key: t.predefined_formula_key || '', formula_variables: t.formula_variables || '', has_formula: t.has_formula || 0,
        department_id: overrideName ? (departmentOverride?.id || null) : (t.department_id || null),
        department_priority: deptPriority,
        group_order_override: groupOrder,
        report_order_override: reportOrder,
        master_report_order: +(t.report_order || t.priority || 0) || 0,
        master_profile_order: layoutMaster || null
      });
    };
    const profileHasAvailable = (billItemId:number, profileId:number, seen:Set<number>): boolean => {
      if (!profileId || seen.has(profileId)) return false;
      const p = this.db.prepare('SELECT id FROM profiles WHERE id=? AND COALESCE(active,1)=1 AND COALESCE(active_for_reporting,1)=1').get(profileId) as any;
      if (!p?.id) return false;
      const next = new Set(seen); next.add(profileId);
      const rows = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
      if (rows.length) return rows.some(pi => String(pi.item_type || 'TEST').toUpperCase()==='TEST' ? !isBlockedTest(billItemId, +pi.test_id) : String(pi.item_type || '').toUpperCase()==='PROFILE' ? profileHasAvailable(billItemId, +pi.child_profile_id, next) : false);
      const pt = this.db.prepare('SELECT test_id FROM profile_tests WHERE profile_id=? ORDER BY priority').all(profileId) as any[];
      return pt.some(x => !isBlockedTest(billItemId, +x.test_id));
    };
    const expandProfile = (billItemId:number, profileId:number, showHeading:boolean, seen:Set<number>, fallbackPriority:any=0, sourceProfileId:any=null, sourceProfileName:any='', forceSource=false, departmentOverride:any=null, nestedInParent=false) => {
      if (!profileId || seen.has(profileId) || !profileHasAvailable(billItemId, profileId, seen)) return;
      const p = this.db.prepare('SELECT p.*, d.name department_name, d.priority department_priority FROM profiles p LEFT JOIN departments d ON d.id=p.department_id WHERE p.id=? AND COALESCE(p.active,1)=1 AND COALESCE(p.active_for_reporting,1)=1').get(profileId) as any;
      if (!p?.id) return;
      const ownName = profileName(p, sourceProfileName || 'Profile / group');
      const ownSourceId = +p.id || sourceProfileId || null;
      const ownSourceName = ownName || sourceProfileName || '';
      const cardSourceId = forceSource || showHeading ? ownSourceId : (sourceProfileId || ownSourceId);
      const cardSourceName = forceSource || showHeading ? ownSourceName : (sourceProfileName || ownSourceName);
      const ownDepartment = {
        id: +p.department_id || null,
        name: String(p.department_name || '').trim(),
        priority: p.department_priority == null || p.department_priority === '' ? 9999 : +p.department_priority
      };
      // Nested profile that prints as its own card → that profile's Masters department.
      // Flattened nested content (no display name) → stay under parent department.
      // Own card with no Masters department (Mixed) → null so tests keep their own dept.
      const cardDepartment = (forceSource || showHeading)
        ? (ownDepartment.name ? ownDepartment : null)
        : (departmentOverride || (ownDepartment.name ? ownDepartment : null));
      const profileOrder = +(p.report_order || p.priority || 0) || 0;
      // Top-level billed profiles → Masters report_order.
      // Nested profiles (own card or flattened) → parent layout slot (not child Masters order).
      const cardGroup = nestedInParent
        ? (+fallbackPriority || profileOrder)
        : profileOrder;
      const slotBase = nestedInParent
        ? (+fallbackPriority || profileOrder)
        : profileOrder;
      if (showHeading) pushHeading(billItemId, ownSourceName, cardGroup, 'PROFILE', ownSourceId, ownSourceName, cardDepartment, cardGroup);
      const next = new Set(seen); next.add(profileId);
      const rows = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
      // Remap this profile's local priorities into the card/layout slot for within-card test order.
      const localMin = rows.length ? Math.min(...rows.map((r:any) => +r.priority || 0)) : 0;
      const slotPri = (local:any) => slotBase + (((+local || 0) - localMin) / 1000);
      if (rows.length) {
        for (const pi of rows) {
          const type = String(pi.item_type || 'TEST').toUpperCase();
          const pri = slotPri(pi.priority);
          if (type === 'HEADER') pushHeading(billItemId, pi.side_header || pi.header_text || '', pri, 'INNER', cardSourceId, cardSourceName, cardDepartment, cardGroup);
          else if (type === 'PROFILE') {
            const childId = +pi.child_profile_id || 0;
            const layoutShow = pi.display_profile_name !== 0;
            // Masters show_profile_name hides the title only — keep own card / department when layout says show.
            let masterShow = true;
            try {
              const child = this.db.prepare('SELECT show_profile_name FROM profiles WHERE id=?').get(childId) as any;
              masterShow = Number(child?.show_profile_name ?? 1) !== 0;
            } catch { masterShow = true; }
            expandProfile(billItemId, childId, layoutShow && masterShow, next, pri, cardSourceId, cardSourceName, layoutShow, cardDepartment, true);
          }
          else pushTest(billItemId, +pi.test_id, pri, cardSourceId, cardSourceName, cardDepartment, +pi.priority || 0, cardGroup);
        }
      } else {
        const pt = this.db.prepare('SELECT pt.*,t.report_order,t.priority test_priority FROM profile_tests pt JOIN tests t ON t.id=pt.test_id WHERE pt.profile_id=? AND COALESCE(t.active_for_reporting,1)=1 ORDER BY pt.priority,t.report_order,t.priority').all(profileId) as any[];
        const ptMin = pt.length ? Math.min(...pt.map((r:any) => +(r.priority || r.report_order || r.test_priority || 0))) : 0;
        for (const r of pt) {
          const local = +(r.priority || r.report_order || r.test_priority || 0);
          pushTest(billItemId, +r.test_id, slotBase + ((local - ptMin) / 1000), cardSourceId, cardSourceName, cardDepartment, local, cardGroup);
        }
      }
    };
    const billItems = this.db.prepare('SELECT * FROM bill_items WHERE bill_id=? ORDER BY priority,id').all(billId) as any[];
    for (const bi of billItems) {
      const type = String(bi.item_type || 'TEST').toUpperCase();
      if (type === 'TEST') pushTest(+bi.id, +bi.item_id, bi.priority);
      // Top-level profile cards: Masters report_order — do not pass bill priority.
      else if (type === 'PROFILE') expandProfile(+bi.id, +bi.item_id, true, new Set<number>(), 0, bi.item_id, bi.name, true, null, false);
    }
    // remove headings without following tests in the same source profile
    const filtered = out.filter((row, idx) => row.test_id || out.slice(idx + 1).some(n => n.test_id && String(n.source_profile_name || '') === String(row.source_profile_name || '')));
    this.attachResultOptions(filtered);
    this.attachSelectedReferenceMeta(filtered, billPatient);
    return this.quickBarcodeSvc().decorateItems(filtered);
  }

  /** Attach gender-selected ref limits + flag_enabled so live Auto flags work while typing (pending + finished). */
  protected attachSelectedReferenceMeta(items:any[], patient:any) {
    if (!Array.isArray(items) || !items.length) return items;
    for (const item of items) {
      if (!item?.test_id) continue;
      const selectedRef = this.pickReferenceRange(+item.test_id, patient);
      const selectedReferenceText = String(selectedRef?.reference_text || item.normal_range || '').trim();
      if (selectedReferenceText) {
        item.selected_reference_text = selectedReferenceText;
        item.normal_range = selectedReferenceText;
      }
      item.selected_reference_gender = selectedRef?.gender || '';
      item.selected_reference_low = selectedRef?.lower_limit ?? null;
      item.selected_reference_high = selectedRef?.upper_limit ?? null;
      item.selected_reference_critical_low = selectedRef?.critical_low ?? null;
      item.selected_reference_critical_high = selectedRef?.critical_high ?? null;
      item.flag_enabled = selectedRef && Number(selectedRef.flag_enabled ?? 1) !== 0 ? 1 : 0;
      item.flag_source = String(item.flag_source || 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
      item.flag_display = String(item.flag_display || 'ARROW').toUpperCase() === 'COLOR' ? 'COLOR' : 'ARROW';
      // Analyzer decorate / seed / older saves can leave result_value set with empty flag_status.
      // Recompute AUTO flags after refs attach so first open matches the Auto hint (and second open).
      if (item.flag_source !== 'MANUAL') {
        const flags = this.applyResultFlagsToItem(item, patient);
        item.flag_status = flags.flag_status || '';
        item.is_critical = flags.is_critical ? 1 : 0;
        item.critical_message = flags.critical_message || '';
        item.flag_source = flags.flag_source || 'AUTO';
        item.flag_display = flags.flag_display || 'ARROW';
      }
    }
    return items;
  }

  /**
   * Finished reports previously saved INNER side-headers with nextOrder() priority,
   * which could place them below later tests. Re-seat each INNER just before the
   * first following test according to the profile layout master order.
   * Also re-seat PROFILE card headers before their first test when report_order ties
   * (create path inserts headings after tests, so id-order alone puts tests first).
   */
  protected repairQuickFinishedInnerHeaderOrder(items:any[]) {
    if (!Array.isArray(items) || !items.length) return items;
    const byProfile = new Map<number, any[]>();
    for (const item of items) {
      const pid = +(item?.source_profile_id || 0);
      if (!pid) continue;
      if (!byProfile.has(pid)) byProfile.set(pid, []);
      byProfile.get(pid)!.push(item);
    }
    for (const [profileId, rows] of byProfile) {
      const layout = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
      const masterTestPri = new Map<number, number>();
      const masterHeaderPri = new Map<string, number>();
      for (const pi of layout) {
        const type = String(pi.item_type || 'TEST').toUpperCase();
        const pri = +pi.priority || 0;
        if (type === 'TEST' && +pi.test_id) masterTestPri.set(+pi.test_id, pri);
        if (type === 'HEADER') {
          const text = String(pi.side_header || pi.header_text || '').trim().toLowerCase();
          if (text) masterHeaderPri.set(text, pri);
        }
      }
      const testOrders = rows.filter((r:any) => r?.test_id).map((r:any) => +(r.report_order_override ?? r.priority ?? 0));
      const minTestOrder = testOrders.length ? Math.min(...testOrders) : 0;

      for (const row of rows) {
        const kind = String(row?.heading_kind || '').toUpperCase();
        if (!row?.test_id && (kind === 'PROFILE' || !kind)) {
          // PROFILE card title must sort before its tests (create inserts headers last).
          row.report_order_override = minTestOrder - 0.0001;
          row.priority = row.report_order_override;
          continue;
        }
        if (kind !== 'INNER') continue;
        if (!layout.length) continue;
        const text = String(row.test_name || row.side_header || '').trim().toLowerCase();
        const headerPri = masterHeaderPri.get(text);
        if (headerPri == null) continue;
        const following = rows
          .filter((r:any) => r?.test_id && masterTestPri.has(+r.test_id) && (masterTestPri.get(+r.test_id) as number) > headerPri)
          .map((r:any) => ({ order: +(r.report_order_override ?? r.priority ?? 0) }));
        if (following.length) {
          const minFollow = Math.min(...following.map((x:any) => x.order));
          row.report_order_override = minFollow - 0.0001;
        } else {
          row.report_order_override = minTestOrder - 0.0001;
        }
        row.priority = row.report_order_override;
      }
    }
    items.sort((a:any, b:any) =>
      (+a.group_order_override || +a.priority || 0) - (+b.group_order_override || +b.priority || 0) ||
      (+(a.report_order_override ?? a.priority ?? 0)) - (+(b.report_order_override ?? b.priority ?? 0)) ||
      // Prefer headers before tests when numeric order ties.
      ((a.test_id ? 1 : 0) - (b.test_id ? 1 : 0)) ||
      (+a.id || 0) - (+b.id || 0)
    );
    return items;
  }

  /**
   * Department order = department_order_override when typing swapped depts, else Masters.
   * Card order = group_order_override within department only (never encodes dept).
   */
  protected repairQuickFinishedDepartmentOrder(items:any[]) {
    if (!Array.isArray(items) || !items.length) return items;
    let deptByName = new Map<string, number>();
    try {
      const depts = this.db.prepare(`SELECT name, priority FROM departments`).all() as any[];
      deptByName = new Map((depts || []).map((d:any) => [String(d?.name || '').trim().toLowerCase(), +(d?.priority ?? 9999)]));
    } catch { /* ignore */ }
    for (const item of items) {
      const name = String(item?.department_name || '').trim();
      const fromMasters = name ? deptByName.get(name.toLowerCase()) : undefined;
      const fromJoin = item?.department_priority != null && item?.department_priority !== '' ? +item.department_priority : NaN;
      const mastersPriority = fromMasters != null
        ? fromMasters
        : (Number.isFinite(fromJoin) ? fromJoin : 9999);
      const hasDeptOverride = item?.department_order_override !== null
        && item?.department_order_override !== undefined
        && item?.department_order_override !== ''
        && Number.isFinite(+item.department_order_override);
      const deptOverridden = !!(+item?.department_order_overridden === 1 || item?._departmentOrderOverridden || hasDeptOverride);
      if (deptOverridden && hasDeptOverride) {
        item.department_priority = +item.department_order_override;
        item._departmentOrderOverridden = true;
        item.department_order_overridden = 1;
      } else {
        item.department_priority = mastersPriority;
      }
      const hasTypedGroup = item?.group_order_override !== null && item?.group_order_override !== undefined && item?.group_order_override !== '';
      if (!hasTypedGroup) {
        const isSingle = !(+(item?.source_profile_id || 0)) && !String(item?.source_profile_name || '').trim();
        const ro = +(item?.report_order_override ?? item?.priority ?? 0) || 0;
        item.group_order_override = isSingle ? 5000 : ro;
      }
    }
    items.sort((a:any, b:any) =>
      (+(a.department_priority ?? 9999) || 9999) - (+(b.department_priority ?? 9999) || 9999) ||
      (+a.group_order_override || +a.priority || 0) - (+b.group_order_override || +b.priority || 0) ||
      (+(a.report_order_override ?? a.priority ?? 0)) - (+(b.report_order_override ?? b.priority ?? 0)) ||
      ((a.test_id ? 1 : 0) - (b.test_id ? 1 : 0)) ||
      (+a.id || 0) - (+b.id || 0)
    );
    return items;
  }

  protected attachQuickReportDateTimes(row: any) {
    if (!row) return row;
    const baseline = row.bill_date || row.created_at || this.nowIst();
    const collectedOverride = String(row.collected_at_override || '').trim();
    if (collectedOverride) {
      row.collected_at = collectedOverride;
      row.collected_at_overridden = 1;
      row.collected_time_source = 'CURRENT';
    } else {
      row.collected_at = baseline;
      row.collected_at_overridden = 0;
      row.collected_time_source = 'COLLECTED';
    }
    row.collected_at_baseline = baseline;
    const reportedOverride = String(row.reported_at_override || '').trim();
    const reportedSourceRaw = String(row.reported_time_source || 'CREATED').toUpperCase();
    if (reportedOverride) {
      row.reported_at = reportedOverride;
      row.reported_at_overridden = 1;
      row.reported_time_source = 'CURRENT';
    } else {
      row.reported_at_overridden = 0;
      row.reported_time_source = reportedSourceRaw === 'PRINTED' ? 'PRINTED' : 'CREATED';
      row.reported_at = row.reported_time_source === 'PRINTED' ? null : (row.created_at || null);
    }
    return row;
  }

  protected persistQuickReportDateTimes(quickId: number, payload: any) {
    if (!quickId || !payload) return;
    this.ensureColumn('quick_reports', 'collected_at_override', 'TEXT');
    this.ensureColumn('quick_reports', 'collected_time_source', "TEXT NOT NULL DEFAULT 'COLLECTED'");
    this.ensureColumn('quick_reports', 'reported_at_override', 'TEXT');
    this.ensureColumn('quick_reports', 'reported_time_source', "TEXT NOT NULL DEFAULT 'CREATED'");
    const truthy = (value: any) => value === true || value === 1 || value === '1' || String(value).toLowerCase() === 'true';
    const hasCollected = payload.collected_at_overridden !== undefined || payload.collectedAtOverridden !== undefined || payload.collected_time_source != null || payload.collectedTimeSource != null;
    const hasReported = payload.reported_at_overridden !== undefined || payload.reportedAtOverridden !== undefined || payload.reported_time_source != null || payload.reportedTimeSource != null;
    if (hasCollected) {
      const sourceRaw = String(payload.collected_time_source || payload.collectedTimeSource || '').toUpperCase();
      if (truthy(payload.collected_at_overridden ?? payload.collectedAtOverridden) || sourceRaw === 'CURRENT') {
        this.db.prepare(`UPDATE quick_reports SET collected_at_override=?, collected_time_source='CURRENT' WHERE id=?`)
          .run(this.normalizeQuickDateStamp(payload.collected_at ?? payload.collectedAt), quickId);
      } else {
        this.db.prepare(`UPDATE quick_reports SET collected_at_override=NULL, collected_time_source='COLLECTED' WHERE id=?`).run(quickId);
      }
    }
    if (hasReported) {
      const sourceRaw = String(payload.reported_time_source || payload.reportedTimeSource || '').toUpperCase();
      const source = sourceRaw === 'PRINTED' ? 'PRINTED' : (sourceRaw === 'CURRENT' ? 'CURRENT' : 'CREATED');
      if (truthy(payload.reported_at_overridden ?? payload.reportedAtOverridden) || source === 'CURRENT') {
        this.db.prepare(`UPDATE quick_reports SET reported_at_override=?, reported_time_source='CURRENT' WHERE id=?`)
          .run(this.normalizeQuickDateStamp(payload.reported_at ?? payload.reportedAt), quickId);
      } else {
        this.db.prepare(`UPDATE quick_reports SET reported_at_override=NULL, reported_time_source=? WHERE id=?`)
          .run(source === 'PRINTED' ? 'PRINTED' : 'CREATED', quickId);
      }
    }
  }

  protected normalizeQuickDateStamp(value: any): string | null {
    const match = String(value || '').trim().match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})/);
    return match ? `${match[1]} ${match[2]}:${match[3]}:00` : null;
  }

  protected getQuickPendingReport(billId:number) {
    const base = this.quickBaseBillRow(billId);
    if (!base?.bill_id) return null;
    const items = this.quickBuildBillItems(billId, false, 0);
    this.applyMasterReportOrderToSinglesUnlessTypingOverride(items);
    const profileInterpretation = this.db.prepare('SELECT interpretation_enabled, interpretation_text FROM profiles WHERE id=?');
    const interpretationByProfile = new Map<number, any>();
    for (const item of items as any[]) {
      const profileId = +item.source_profile_id || 0;
      if (!profileId) continue;
      if (!interpretationByProfile.has(profileId)) interpretationByProfile.set(profileId, profileInterpretation.get(profileId) || {});
      item.profile_interpretation_enabled = interpretationByProfile.get(profileId).interpretation_enabled;
      item.profile_interpretation_text = interpretationByProfile.get(profileId).interpretation_text;
    }
    return this.attachQuickReportDateTimes({ id: -billId, report_id: -billId, bill_id: billId, status: 'DRAFT', report_scope: 'QUICK', report_title: 'Quick Report Pending', history_pages_on_report: 1, history_chart_links_json: '[]', item_count: items.filter((x:any)=>x.test_id).length, pending_count: items.filter((x:any)=>x.test_id).length, approved_count: 0, entered_count: 0, ready_for_entry_count: items.filter((x:any)=>x.test_id).length, entry_locked: 0, ...base, items });
  }

  protected getQuickFinishedReport(reportId:number) {
    const qr = this.db.prepare(`SELECT qr.*,b.bill_no,b.bill_date,b.patient_snapshot_json,p.id patient_id,p.patient_no,p.title patient_title,p.name patient_name,p.age,p.age_value,p.age_unit,p.gender,p.mobile,p.mobile patient_mobile,p.email patient_email,p.history,c.name consultant_name,c.email consultant_email,c.clinic institution_name
      FROM quick_reports qr JOIN bills b ON b.id=qr.bill_id JOIN patients p ON p.id=qr.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE qr.id=?`).get(reportId) as any;
    if (!qr?.id) return null;
    const base = this.applyPatientSnapshotToRow(qr);
    const items = this.db.prepare(`SELECT qri.*,qri.quick_report_id report_id,qri.quick_report_id, 'APPROVED' result_status,
        COALESCE(
          CASE WHEN COALESCE(qri.source_profile_id,0)>0 AND TRIM(COALESCE(pd.name,'')) != '' THEN pd.name ELSE NULL END,
          NULLIF(TRIM(qri.department_name),''),
          td.name, pd.name, ''
        ) department_name,
        COALESCE(
          qri.department_order_override,
          CASE WHEN COALESCE(qri.source_profile_id,0)>0 AND pd.priority IS NOT NULL THEN pd.priority ELSE NULL END,
          td.priority, pd.priority, 9999
        ) department_priority,
        qri.department_order_override,
        qri.department_order_overridden,
        t.result_mode,t.result_data_type,t.input_control_type,t.decimal_places,t.rounding_mode,t.number_format,t.interpretation_enabled,t.interpretation_text,
        t.report_order master_report_order,
        1 flag_enabled,
        (SELECT p.interpretation_enabled FROM profiles p WHERE p.id=qri.source_profile_id) profile_interpretation_enabled,
        (SELECT p.interpretation_text FROM profiles p WHERE p.id=qri.source_profile_id) profile_interpretation_text,
        tf.formula_expression, tf.predefined_formula_key, tf.rounding_decimals, tf.allow_manual_override, CASE WHEN tf.id IS NULL THEN 0 ELSE 1 END has_formula,
        (SELECT GROUP_CONCAT(tro.option_value || '::' || COALESCE(tro.option_label, tro.option_value), '||') FROM test_result_options tro WHERE tro.test_id=qri.test_id AND tro.is_active=1) result_options,
        (SELECT GROUP_CONCAT(tfv.variable_key || '::' || tfv.source_test_id, '||') FROM test_formula_variables tfv WHERE tfv.formula_id=tf.id) formula_variables
      FROM quick_report_items qri
      LEFT JOIN tests t ON t.id=qri.test_id
      LEFT JOIN departments td ON td.id=t.department_id
      LEFT JOIN profiles sp ON sp.id=qri.source_profile_id
      LEFT JOIN departments pd ON pd.id=sp.department_id
      LEFT JOIN test_formulas tf ON tf.test_id=qri.test_id AND tf.is_active=1
      WHERE qri.quick_report_id=?
      ORDER BY COALESCE(qri.department_order_override, qri.group_order_override, CASE WHEN COALESCE(qri.source_profile_id,0)>0 THEN pd.priority ELSE td.priority END, qri.priority, 0),
               COALESCE(qri.group_order_override, 0),
               COALESCE(qri.report_order_override,qri.priority,0), qri.id`).all(reportId) as any[];
    this.repairQuickFinishedInnerHeaderOrder(items);
    this.repairQuickFinishedDepartmentOrder(items);
    this.applyMasterReportOrderToSinglesUnlessTypingOverride(items);
    this.attachMasterProfileOrders(items);
    this.attachResultOptions(items);
    this.quickBarcodeSvc().decorateItems(items);
    this.attachSelectedReferenceMeta(items, base);
    return this.attachQuickReportDateTimes(this.attachProfileRemarks({ ...base, id: qr.id, report_id: qr.id, status: 'APPROVED', report_scope: 'QUICK', report_title: qr.report_no || 'Quick Report', item_count: items.filter((x:any)=>x.test_id).length, pending_count: 0, approved_count: items.filter((x:any)=>x.test_id).length, entered_count: 0, ready_for_entry_count: items.filter((x:any)=>x.test_id).length, entry_locked: 0, items }));
  }


  quickReportingBarcodeState(reportOrBillId:number) {
    try {
      if (!this.isQuickReportingEnabled()) throw new Error('Quick Reporting barcode is available only in Quick Reporting mode.');
      const billId = +reportOrBillId < 0 ? Math.abs(+reportOrBillId) : +(this.db.prepare('SELECT bill_id FROM quick_reports WHERE id=?').get(+reportOrBillId) as any)?.bill_id || +reportOrBillId;
      const includeFinished = +reportOrBillId > 0;
      this.quickBarcodeSvc().repairBlankReleasedRows(billId);
      const items = this.quickBuildBillItems(billId, includeFinished, 0).filter((x:any)=>x.test_id);
      return this.quickBarcodeSvc().buildState(billId, items);
    } catch (err:any) {
      console.error('[quick-reporting-barcode-state]', err?.message || err);
      return { ok:false, success:false, error:String(err?.message || err || 'Unable to load barcode details.'), total:0, generated_count:0, pending_count:0, status:'ERROR', specimens:[], flat_items:[], generated_collections:[] };
    }
  }

  quickReportingBarcodeGenerate(reportOrBillId:number, payload:any={}) {
    if (!this.isQuickReportingEnabled()) throw new Error('Quick Reporting barcode is available only in Quick Reporting mode.');
    const billId = +reportOrBillId < 0 ? Math.abs(+reportOrBillId) : +(this.db.prepare('SELECT bill_id FROM quick_reports WHERE id=?').get(+reportOrBillId) as any)?.bill_id || +reportOrBillId;
    const includeFinished = +reportOrBillId > 0;
    const items = this.quickBuildBillItems(billId, includeFinished, 0).filter((x:any)=>x.test_id);
    const result = this.quickBarcodeSvc().generate(billId, items, payload || {});
    this.audit('quick_barcode.generate', `bill:${billId}:sample:${result.sample_id}:items:${result.affected_count}`);
    return result;
  }

  quickReportingBarcodeReset(reportOrBillId:number, payload:any={}) {
    if (!this.isQuickReportingEnabled()) throw new Error('Quick Reporting barcode is available only in Quick Reporting mode.');
    const billId = +reportOrBillId < 0 ? Math.abs(+reportOrBillId) : +(this.db.prepare('SELECT bill_id FROM quick_reports WHERE id=?').get(+reportOrBillId) as any)?.bill_id || +reportOrBillId;
    const includeFinished = +reportOrBillId > 0;
    const items = this.quickBuildBillItems(billId, includeFinished, 0).filter((x:any)=>x.test_id);
    const result = this.quickBarcodeSvc().reset(billId, items, payload || {});
    this.audit('quick_barcode.reset', `bill:${billId}:items:${result.affected_count}`);
    return result;
  }

  protected updateQuickFinishedReportItems(payload:any, current:any, selected:any[]) {
    const quickId = +payload.id || +current?.id || +current?.quick_report_id || 0;
    if (!quickId) throw new Error('Quick finished report id is required.');
    if (!selected.length) throw new Error('Select at least one test to update.');
    if (!this.selectionHasRealResultValue(selected)) {
      throw new Error('Enter at least one result value before saving the finished report. Empty-only reports are not allowed.');
    }
    const existingItems = (current?.items || []).filter((x:any)=>x?.test_id);
    const allowedIds = new Set(existingItems.map((x:any)=>+x.id).filter(Boolean));
    const selectedRows = selected.filter((x:any)=>+x.test_id);
    const missing = selectedRows.filter((x:any)=>!allowedIds.has(+x.id));
    if (missing.length) throw new Error('Selected finished report items were not found. Refresh the finished report and try again.');
    const selectedIds = new Set(selectedRows.map((x:any)=>+x.id).filter(Boolean));
    const returnUncheckedToPending = payload?.return_unchecked_to_pending === true || payload?.returnUncheckedToPending === true;
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      this.ensureColumn('quick_report_items', 'selected_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
      this.ensureColumn('quick_report_items', 'report_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureColumn('quick_report_items', 'group_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureColumn('quick_report_items', 'department_order_override', 'REAL');
      this.ensureColumn('quick_report_items', 'department_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
      this.ensureColumn('quick_report_items', 'flag_source', "TEXT NOT NULL DEFAULT 'AUTO'");
      this.ensureColumn('quick_report_items', 'flag_display', "TEXT NOT NULL DEFAULT 'ARROW'");
      this.ensureColumn('quick_report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");
      const upd = this.db.prepare(`UPDATE quick_report_items SET
          result_value=?,
          unit=?,
          normal_range=?,
          method=?,
          side_header=?,
          priority=?,
          report_order_override=?,
          group_order_override=?,
          report_order_overridden=?,
          group_order_overridden=?,
          department_order_override=?,
          department_order_overridden=?,
          flag_status=?,
          is_critical=?,
          critical_message=?,
          flag_source=?,
          flag_display=?,
          formula_status=?,
          final_result_source=?,
          recheck_remarks=?,
          selected_for_reporting=?,
          history_on_report_json=?
        WHERE id=? AND quick_report_id=?`);
      for (const incoming of selectedRows) {
        const match = existingItems.find((x:any)=>+x.id === +incoming.id) || incoming;
        const source = incoming.final_result_source || match.final_result_source || 'MANUAL';
        let finalValue = source === 'OUTSOURCE'
          ? (incoming.outsource_result_value || incoming.result_value || match.result_value || '')
          : (incoming.result_value ?? match.result_value ?? '');
        finalValue = this.normalizeReportValueForTest({...match, ...incoming}, finalValue);
        const itemForRules = {...match, ...incoming, result_value: finalValue};
        const selectedReferenceText = this.selectedReferenceTextForItem(itemForRules, current || {});
        if (selectedReferenceText) itemForRules.normal_range = selectedReferenceText;
        const flags = this.applyResultFlagsToItem(itemForRules, current || {});
        const formulaStatus = itemForRules.test_id ? (String(itemForRules.formula_status || '').trim() || this.formulaDependencyStatus(+itemForRules.test_id, selected)) : '';
        // Trust UI order as saved (Masters default or typing ↑↓). Do not rewrite here.
        const reportOrder = itemForRules.report_order_override !== null && itemForRules.report_order_override !== undefined && itemForRules.report_order_override !== ''
          ? +itemForRules.report_order_override
          : (+itemForRules.priority || 0);
        const overridden = !!(itemForRules._reportOrderOverridden || +itemForRules.report_order_overridden === 1);
        const groupOverridden = !!(itemForRules._groupOrderOverridden || +itemForRules.group_order_overridden === 1);
        const deptOverridden = !!(itemForRules._departmentOrderOverridden || +itemForRules.department_order_overridden === 1
          || (itemForRules.department_order_override !== null && itemForRules.department_order_override !== undefined && itemForRules.department_order_override !== ''));
        const isSingle = !(+(itemForRules.source_profile_id || 0)) && !String(itemForRules.source_profile_name || '').trim();
        let groupOrder = itemForRules.group_order_override !== null && itemForRules.group_order_override !== undefined && itemForRules.group_order_override !== ''
          ? +itemForRules.group_order_override
          : null;
        if (isSingle) {
          // Keep UI card-within value (e.g. 5000). Do not collapse to department_priority.
          if (groupOrder == null || !Number.isFinite(+groupOrder)) groupOrder = 5000;
        }
        const deptOrder = deptOverridden
          ? +(itemForRules.department_order_override ?? itemForRules.department_priority ?? 9999)
          : null;
        upd.run(
          finalValue,
          itemForRules.unit || '',
          itemForRules.normal_range || '',
          itemForRules.method || '',
          itemForRules.side_header || '',
          reportOrder,
          reportOrder,
          groupOrder,
          overridden ? 1 : 0,
          groupOverridden ? 1 : 0,
          deptOrder,
          deptOverridden ? 1 : 0,
          flags.flag_status || '',
          flags.is_critical ? 1 : 0,
          flags.critical_message || '',
          flags.flag_source || 'AUTO',
          flags.flag_display || 'ARROW',
          formulaStatus,
          source,
          itemForRules.recheck_remarks || incoming.recheck_remarks || match.recheck_remarks || '',
          1,
          this.normalizeHistoryOnReportJson(incoming.history_on_report_json ?? incoming.historyOnReport ?? match.history_on_report_json),
          +incoming.id,
          quickId
        );
        // Keep barcode/instrument store in sync so decorateItems cannot resurrect old analyzer values.
        const billIdForSync = +match.bill_id || +current?.bill_id || 0;
        const itemKey = String(match.item_key || incoming.item_key || '').trim();
        if (billIdForSync && itemKey) {
          try {
            this.db.prepare(`UPDATE quick_reporting_barcode_items
              SET result_value=?, result_source=?, updated_at=?
              WHERE bill_id=? AND TRIM(COALESCE(item_key,''))=?`)
              .run(finalValue, String(source || 'MANUAL').toUpperCase() === 'ANALYZER' ? 'ANALYZER' : 'MANUAL', now, billIdForSync, itemKey);
          } catch { /* schema optional on older DBs */ }
        }
      }
      const existingIds = existingItems.map((x:any)=>+x.id).filter(Boolean);
      const uncheckedIds = existingIds.filter((id:number) => !selectedIds.has(id));
      if (uncheckedIds.length) {
        if (returnUncheckedToPending) {
          // Explicit option only: remove from finished so tests return to Pending.
          this.db.prepare(`DELETE FROM quick_report_items WHERE quick_report_id=? AND test_id IS NOT NULL AND id IN (${uncheckedIds.map(()=>'?').join(',')})`)
            .run(quickId, ...uncheckedIds);
          const remaining = this.db.prepare(`
            SELECT DISTINCT TRIM(COALESCE(source_profile_name,'')) profile_name,
                   COALESCE(source_profile_id,0) profile_id
            FROM quick_report_items
            WHERE quick_report_id=? AND test_id IS NOT NULL`).all(quickId) as any[];
          const keepNames = new Set(remaining.map((r:any) => String(r.profile_name || '').trim()).filter(Boolean));
          const keepIds = new Set(remaining.map((r:any) => +r.profile_id || 0).filter((n:number) => n > 0));
          const headings = this.db.prepare(`
            SELECT id, source_profile_id, source_profile_name
            FROM quick_report_items
            WHERE quick_report_id=? AND test_id IS NULL`).all(quickId) as any[];
          for (const h of headings) {
            const pid = +h.source_profile_id || 0;
            const name = String(h.source_profile_name || '').trim();
            const keep = (pid > 0 && keepIds.has(pid)) || (!!name && keepNames.has(name));
            if (!keep) this.db.prepare('DELETE FROM quick_report_items WHERE id=? AND quick_report_id=?').run(+h.id, quickId);
          }
        } else {
          // Default: preserve values; hide from finished PDF only.
          this.db.prepare(`UPDATE quick_report_items SET selected_for_reporting=0
            WHERE quick_report_id=? AND test_id IS NOT NULL AND id IN (${uncheckedIds.map(()=>'?').join(',')})`)
            .run(quickId, ...uncheckedIds);
        }
      }
      // Headings follow printable tests for each profile.
      const printable = this.db.prepare(`
        SELECT DISTINCT TRIM(COALESCE(source_profile_name,'')) profile_name,
               COALESCE(source_profile_id,0) profile_id
        FROM quick_report_items
        WHERE quick_report_id=? AND test_id IS NOT NULL AND COALESCE(selected_for_reporting,1)=1`).all(quickId) as any[];
      const printNames = new Set(printable.map((r:any) => String(r.profile_name || '').trim()).filter(Boolean));
      const printIds = new Set(printable.map((r:any) => +r.profile_id || 0).filter((n:number) => n > 0));
      const allHeadings = this.db.prepare(`
        SELECT id, source_profile_id, source_profile_name
        FROM quick_report_items WHERE quick_report_id=? AND test_id IS NULL`).all(quickId) as any[];
      const setHeading = this.db.prepare(`UPDATE quick_report_items SET selected_for_reporting=? WHERE id=? AND quick_report_id=?`);
      for (const h of allHeadings) {
        const pid = +h.source_profile_id || 0;
        const name = String(h.source_profile_name || '').trim();
        const include = (pid > 0 && printIds.has(pid)) || (!!name && printNames.has(name));
        setHeading.run(include ? 1 : 0, +h.id, quickId);
      }
      this.ensureColumn('quick_reports', 'profile_remarks_json', "TEXT NOT NULL DEFAULT '{}'");
      this.ensureColumn('quick_reports', 'history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');
      this.ensureColumn('quick_reports', 'history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");
      this.db.prepare(`UPDATE quick_reports SET
          typed_by=?,
          approved_by=?,
          remarks=?,
          profile_remarks_json=?,
          show_profile_name_on_report=?,
          show_sub_header_on_report=?,
          history_pages_on_report=?,
          history_chart_links_json=?,
          updated_at=?
        WHERE id=?`).run(
        payload.typed_by || '',
        payload.approved_by || '',
        payload.remarks || '',
        this.serializeProfileRemarksJson(payload),
        payload.show_profile_name === false ? 0 : 1,
        payload.show_sub_header === false ? 0 : 1,
        this.normalizeHistoryPagesOnReport(payload.history_pages_on_report ?? payload.historyPagesOnReport ?? current?.history_pages_on_report),
        this.normalizeHistoryChartLinksJson(payload.history_chart_links_json ?? payload.historyChartLinksJson ?? current?.history_chart_links_json),
        now,
        quickId
      );
      this.persistQuickReportDateTimes(quickId, payload);
      this.persistInterpretationOverrides('quick_reports', quickId, payload);
      this.audit('quick_report.finished.update', `${quickId}:${selectedRows.length}:unchecked:${uncheckedIds.length}:returnPending:${returnUncheckedToPending ? 1 : 0}`);
      return quickId;
    });
    return tx();
  }

  protected createQuickFinishedReportFromSelection(payload:any, current:any, selected:any[]) {
    if (!selected.length) throw new Error('Select at least one test to finish.');
    if (!this.selectionHasRealResultValue(selected)) {
      throw new Error('Enter at least one result value before saving the finished report. Empty-only reports are not allowed.');
    }
    const billId = Math.abs(Number(current?.bill_id || payload.bill_id || payload.id || 0));
    const base = this.quickBaseBillRow(billId);
    if (!base?.bill_id) throw new Error('Bill not found for quick report.');
    const now = this.nowIst();
    this.ensureColumn('quick_report_items', 'report_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'group_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'department_order_override', 'REAL');
    this.ensureColumn('quick_report_items', 'department_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'flag_source', "TEXT NOT NULL DEFAULT 'AUTO'");
    this.ensureColumn('quick_report_items', 'flag_display', "TEXT NOT NULL DEFAULT 'ARROW'");
    this.ensureColumn('quick_report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");
    const tx = this.db.transaction(() => {
      const reportNo = this.nextConfiguredNo ? this.nextConfiguredNo('report', 'quick_reports', 'report_no') : `QR-${Date.now()}`;
      this.ensureColumn('quick_reports', 'profile_remarks_json', "TEXT NOT NULL DEFAULT '{}'");
      this.ensureColumn('quick_reports', 'history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');
      this.ensureColumn('quick_reports', 'history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");
      const historyPages = this.normalizeHistoryPagesOnReport(payload.history_pages_on_report ?? payload.historyPagesOnReport);
      const chartLinksJson = this.normalizeHistoryChartLinksJson(payload.history_chart_links_json ?? payload.historyChartLinksJson);
      const quickId = Number(this.db.prepare(`INSERT INTO quick_reports(report_no,bill_id,patient_id,status,typed_by,approved_by,remarks,profile_remarks_json,show_profile_name_on_report,show_sub_header_on_report,history_pages_on_report,history_chart_links_json,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(reportNo, billId, +base.patient_id, 'FINISHED', payload.typed_by || '', payload.approved_by || '', payload.remarks || '', this.serializeProfileRemarksJson(payload), payload.show_profile_name === false ? 0 : 1, payload.show_sub_header === false ? 0 : 1, historyPages, chartLinksJson, now, now).lastInsertRowid);
      this.persistInterpretationOverrides('quick_reports', quickId, payload);
      const allPending = this.quickBuildBillItems(billId, false, quickId);
      const selectedKeys = new Set<string>();
      const missingLabels: string[] = [];
      for (const incoming of selected) {
        const match = allPending.find((x:any)=>+x.id === +incoming.id && x.test_id)
          || allPending.find((x:any)=>String(x.item_key||'') && String(x.item_key)===String(incoming.item_key||'') && x.test_id);
        if (!match) {
          missingLabels.push(String(incoming.test_name || incoming.name || incoming.id || 'test').trim() || 'test');
          continue;
        }
        selectedKeys.add(String(match.item_key));
        const finalValue = this.normalizeReportValueForTest({...match, ...incoming}, incoming.result_value ?? match.result_value ?? '');
        const itemForRules = {...match, ...incoming, result_value: finalValue};
        const selectedReferenceText = this.selectedReferenceTextForItem(itemForRules, base);
        if (selectedReferenceText) itemForRules.normal_range = selectedReferenceText;
        const flags = this.applyResultFlagsToItem(itemForRules, base);
        const historyJson = this.normalizeHistoryOnReportJson(incoming.history_on_report_json ?? incoming.historyOnReport);
        // Singles: trust UI order (Masters default or typing ↑↓). Never rewrite from Masters here.
        const reportOrder = incoming.report_order_override !== null && incoming.report_order_override !== undefined && incoming.report_order_override !== ''
          ? +incoming.report_order_override
          : (match.report_order_override !== null && match.report_order_override !== undefined && match.report_order_override !== '' ? +match.report_order_override : (+match.priority || 0));
        const isSingle = !(+(match.source_profile_id || incoming.source_profile_id || 0))
          && !String(match.source_profile_name || incoming.source_profile_name || '').trim();
        let groupOrder = incoming.group_order_override !== null && incoming.group_order_override !== undefined && incoming.group_order_override !== ''
          ? +incoming.group_order_override
          : (match.group_order_override !== null && match.group_order_override !== undefined && match.group_order_override !== '' ? +match.group_order_override : (+match.priority || 0));
        if (isSingle) {
          // Keep UI card-within value. Do not collapse to department_priority.
          if (!Number.isFinite(+groupOrder)) groupOrder = 5000;
        }
        const overridden = !!(incoming._reportOrderOverridden || +incoming.report_order_overridden === 1);
        const groupOverridden = !!(incoming._groupOrderOverridden || +incoming.group_order_overridden === 1);
        const deptOverridden = !!(incoming._departmentOrderOverridden || +incoming.department_order_overridden === 1
          || (incoming.department_order_override !== null && incoming.department_order_override !== undefined && incoming.department_order_override !== ''));
        const deptOrder = deptOverridden
          ? +(incoming.department_order_override ?? incoming.department_priority ?? match.department_priority ?? 9999)
          : null;
        const departmentName = String(incoming.department_name || match.department_name || '').trim();
        this.db.prepare(`INSERT INTO quick_report_items(quick_report_id,bill_id,bill_item_id,item_key,test_id,test_name,department_name,side_header,result_value,unit,normal_range,method,priority,report_order_override,report_order_overridden,group_order_override,group_order_overridden,department_order_override,department_order_overridden,highlight_parameter,heading_kind,source_profile_id,source_profile_name,flag_status,is_critical,critical_message,flag_source,flag_display,formula_status,final_result_source,specimen_type_id,specimen_name,sample_id,barcode,collection_type,collect_timing,expected_collect_at,collection_date,collection_time,collection_datetime,barcode_generated,barcode_generated_at,recheck_remarks,created_at,history_on_report_json)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(quickId,billId,+match.bill_item_id,String(match.item_key),+match.test_id,match.test_name,departmentName,incoming.side_header||match.side_header||'',finalValue,incoming.unit||match.unit||'',itemForRules.normal_range||incoming.normal_range||match.normal_range||'',incoming.method||match.method||'',reportOrder,reportOrder,overridden?1:0,groupOrder,groupOverridden?1:0,deptOrder,deptOverridden?1:0,match.highlight_parameter?1:0,'',match.source_profile_id||null,match.source_profile_name||'',flags.flag_status||'',flags.is_critical?1:0,flags.critical_message||'',flags.flag_source||'AUTO',flags.flag_display||'ARROW',incoming.formula_status||match.formula_status||'',incoming.final_result_source||match.final_result_source||'MANUAL',+match.specimen_type_id||0,match.specimen_name||'',match.sample_id||'',match.barcode||match.sample_id||'',match.collection_type||match.sample_type||'',match.collect_timing||'NOW',match.expected_collect_at||'',match.collection_date||'',match.collection_time||'',match.collection_datetime||'',match.barcode_generated?1:0,match.barcode_generated_at||'',incoming.recheck_remarks||match.recheck_remarks||'',now,historyJson);
        const itemKey = String(match.item_key || '').trim();
        if (itemKey) {
          try {
            const src = String(incoming.final_result_source || match.final_result_source || 'MANUAL').toUpperCase();
            this.db.prepare(`UPDATE quick_reporting_barcode_items
              SET result_value=?, result_source=?, updated_at=?
              WHERE bill_id=? AND TRIM(COALESCE(item_key,''))=?`)
              .run(finalValue, src === 'ANALYZER' ? 'ANALYZER' : 'MANUAL', now, billId, itemKey);
          } catch { /* optional */ }
        }
      }
      if (missingLabels.length) {
        throw new Error(`Selected tests were not found in Quick Reporting Pending (${missingLabels.slice(0, 5).join(', ')}${missingLabels.length > 5 ? '…' : ''}). Refresh and try again.`);
      }
      if (!selectedKeys.size) throw new Error('Selected tests were not found in Quick Reporting Pending. Refresh and try again.');
      // Copy only headings that belong to selected profile rows.
      const selectedProfileNames = new Set((allPending.filter((x:any)=>x.test_id && selectedKeys.has(String(x.item_key))).map((x:any)=>String(x.source_profile_name||'').trim()).filter(Boolean)));
      for (const h of allPending.filter((x:any)=>!x.test_id && selectedProfileNames.has(String(x.source_profile_name||'').trim()))) {
        const profileRows = selected.filter((x:any)=>String(x.source_profile_name || '').trim() === String(h.source_profile_name || '').trim());
        const headingGroupOrder = profileRows.reduce((best:number|null, x:any) => {
          const value = x.group_order_override !== null && x.group_order_override !== undefined && x.group_order_override !== '' ? +x.group_order_override : null;
          return value === null ? best : (best === null ? value : Math.min(best, value));
        }, null);
        // Use the pending layout order (report_order_override), not nextOrder() priority —
        // otherwise INNER side-headers can sort below later tests (e.g. under pH).
        // PROFILE card titles share the first test's order; seat them just before that test
        // so ORDER BY report_order, id does not put Total Cholesterol above the profile header.
        let headingReportOrder = h.report_order_override !== null && h.report_order_override !== undefined && h.report_order_override !== ''
          ? +h.report_order_override
          : (+h.priority || 0);
        const kind = String(h.heading_kind || 'PROFILE').toUpperCase();
        if (kind === 'PROFILE' || !kind) {
          const testOrders = profileRows
            .map((x:any) => x.report_order_override !== null && x.report_order_override !== undefined && x.report_order_override !== '' ? +x.report_order_override : null)
            .filter((n:number|null): n is number => n !== null && Number.isFinite(n));
          if (testOrders.length) headingReportOrder = Math.min(...testOrders) - 0.0001;
        }
        const headingGroup = headingGroupOrder ?? (h.group_order_override !== null && h.group_order_override !== undefined && h.group_order_override !== '' ? +h.group_order_override : headingReportOrder);
        const headingDeptOrder = profileRows.reduce((best:number|null, x:any) => {
          if (!(x._departmentOrderOverridden || +x.department_order_overridden === 1
            || (x.department_order_override !== null && x.department_order_override !== undefined && x.department_order_override !== ''))) {
            return best;
          }
          const value = +(x.department_order_override ?? x.department_priority ?? Number.NaN);
          return Number.isFinite(value) ? (best === null ? value : Math.min(best, value)) : best;
        }, null);
        this.db.prepare(`INSERT INTO quick_report_items(quick_report_id,bill_id,bill_item_id,item_key,test_id,test_name,department_name,side_header,result_value,unit,normal_range,method,priority,report_order_override,group_order_override,department_order_override,department_order_overridden,highlight_parameter,heading_kind,source_profile_id,source_profile_name,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(quickId,billId,+h.bill_item_id,String(h.item_key),null,h.test_name,h.department_name||'',h.side_header||'','','','','',headingReportOrder,headingReportOrder,headingGroup,headingDeptOrder,headingDeptOrder!=null?1:0,0,h.heading_kind||'PROFILE',h.source_profile_id||null,h.source_profile_name||'',now);
      }
      this.persistQuickReportDateTimes(quickId, payload);
      this.audit('quick_report.create', `${quickId}:${reportNo}:bill:${billId}`);
      return quickId;
    });
    return tx();
  }

  cancelQuickFinishedReport(reportId:number, reason='Cancelled from Finished Reports') {
    const qr = this.db.prepare('SELECT * FROM quick_reports WHERE id=?').get(reportId) as any;
    if (!qr?.id) throw new Error('Quick report not found.');
    const now = this.nowIst();
    this.db.prepare("UPDATE quick_reports SET status='CANCELLED', cancel_reason=?, cancelled_at=?, updated_at=? WHERE id=?").run(reason, now, now, reportId);
    this.releaseQuickBarcodeForCancelledReport(+reportId, +qr.bill_id, now);
    this.audit('quick_report.cancel', `${reportId}:${reason}`);
    return { cancelled:true, id:reportId, bill_id:+qr.bill_id };
  }

  deleteQuickFinishedReport(reportId:number, reason='Deleted from Finished Reports') { return this.cancelQuickFinishedReport(reportId, reason); }

  protected releaseQuickBarcodeForCancelledReport(reportId:number, billId:number, now:string) {
    if (!reportId || !billId) return;
    try {
      const reportRows = this.db.prepare(`
        SELECT DISTINCT item_key, sample_id
        FROM quick_report_items
        WHERE quick_report_id=?
          AND test_id IS NOT NULL
          AND TRIM(COALESCE(item_key,''))<>''
      `).all(reportId) as any[];
      const itemKeys = Array.from(new Set(reportRows.map((x:any)=>String(x.item_key || '').trim()).filter(Boolean)));
      const sampleIds = new Set<string>();
      for (const row of reportRows) {
        const sid = String(row?.sample_id || '').trim();
        if (sid) sampleIds.add(sid);
      }
      if (itemKeys.length) {
        const qbiRows = this.db.prepare(`
          SELECT sample_id FROM quick_reporting_barcode_items
          WHERE bill_id=?
            AND item_key=?
            AND TRIM(COALESCE(sample_id,''))<>''
        `);
        for (const key of itemKeys) {
          const row = qbiRows.get(billId, key) as any;
          const sid = String(row?.sample_id || '').trim();
          if (sid) sampleIds.add(sid);
        }
        const clearQuick = this.db.prepare(`
          DELETE FROM quick_reporting_barcode_items
          WHERE bill_id=? AND item_key=?
        `);
        for (const key of itemKeys) clearQuick.run(billId, key);
      }
      this.db.prepare(`
        UPDATE quick_report_items
        SET sample_id=NULL, barcode=NULL, collection_type=NULL, collection_date=NULL, collection_time=NULL, collection_datetime=NULL,
            barcode_generated=0, barcode_generated_at=NULL
        WHERE quick_report_id=? AND test_id IS NOT NULL
      `).run(reportId);
      try {
        const delHist = this.db.prepare(`DELETE FROM quick_reporting_barcode_used_sample_ids WHERE sample_id=?`);
        for (const sid of sampleIds) delHist.run(sid);
      } catch {}
    } catch (err:any) {
      console.error('[quick-barcode-release-cancelled-report]', err?.message || err);
    }
  }

  protected serializeProfileRemarksJson(payload:any): string {
    const raw = payload?.profile_remarks ?? payload?.profile_remarks_json;
    if (!raw) return '{}';
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '{}';
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const key = String(k || '').trim();
          const text = String(v ?? '').trim();
          if (key && text) out[key] = text;
        }
        return JSON.stringify(out);
      } catch {
        return '{}';
      }
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        const key = String(k || '').trim();
        const text = String(v ?? '').trim();
        if (key && text) out[key] = text;
      }
      return JSON.stringify(out);
    }
    return '{}';
  }

  /**
   * Interpretation choices made in report typing, for one report only. Masters are never changed.
   * Key: "test:<profileId>:<testId>" or "profile:<profileId>". `text` is present only when it was edited.
   */
  protected serializeInterpretationOverrides(raw:any): string {
    let map = raw;
    if (typeof raw === 'string') { try { map = JSON.parse(raw || '{}'); } catch { map = {}; } }
    const out: Record<string, { enabled: boolean; text?: string }> = {};
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      for (const [key, value] of Object.entries(map) as Array<[string, any]>) {
        if (!/^(test:\d+:\d+|profile:\d+)$/.test(key) || !value || typeof value !== 'object') continue;
        out[key] = { enabled: value.enabled !== false, ...(typeof value.text === 'string' ? { text: value.text } : {}) };
      }
    }
    return JSON.stringify(out);
  }

  /** Saves the overrides when the payload carries them; other callers leave the stored ones alone. */
  protected persistInterpretationOverrides(table: 'reports' | 'quick_reports', id: number, payload: any) {
    if (!id || payload?.interpretation_overrides === undefined) return;
    this.db.prepare(`UPDATE ${table} SET interpretation_overrides_json=? WHERE id=?`)
      .run(this.serializeInterpretationOverrides(payload.interpretation_overrides), id);
  }

  protected attachProfileRemarks(row:any) {
    if (!row || typeof row !== 'object') return row;
    try {
      const raw = row.profile_remarks ?? row.profile_remarks_json;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        row.profile_remarks = raw;
        return row;
      }
      row.profile_remarks = JSON.parse(String(raw || '{}') || '{}');
      if (!row.profile_remarks || typeof row.profile_remarks !== 'object' || Array.isArray(row.profile_remarks)) {
        row.profile_remarks = {};
      }
    } catch {
      row.profile_remarks = {};
    }
    return row;
  }

  saveReport(payload:any) {
    const current = this.getReport(+payload.id);
    const patient = current || {};
    const incoming = payload.items || [];
    const tx=this.db.transaction(()=>{
      const now = this.nowIst();
      const selected = incoming.filter((i:any) => i.selected_for_entry === true && i.selected_for_reporting !== false);
      if (this.isQuickReportingEnabled() && String(current?.report_scope || '').toUpperCase() === 'QUICK' && +payload.id > 0) {
        const quickId = this.updateQuickFinishedReportItems(payload, current, selected);
        return quickId;
      }
      if (this.isQuickReportingEnabled() && String(payload.status || '').toUpperCase() === 'APPROVED') {
        const quickId = this.createQuickFinishedReportFromSelection(payload, current || { bill_id: Math.abs(+payload.id || +payload.bill_id || 0) }, selected);
        return quickId;
      }
      const allowedIds = new Set((current?.items || []).map((x:any) => +x.id));
      const blocked = selected.filter((i:any) => !allowedIds.has(+i.id));
      if (blocked.length) throw new Error('Result entry is allowed only after Collection. Please collect the sample first.');
      this.ensureColumn('report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");
      this.ensureColumn('report_items', 'flag_source', "TEXT NOT NULL DEFAULT 'AUTO'");
      this.ensureColumn('report_items', 'flag_display', "TEXT NOT NULL DEFAULT 'ARROW'");
      const upd=this.db.prepare(`UPDATE report_items SET result_value=?,outsource_result_value=?,internal_check_value=?,internal_check_remarks=?,internal_check_status=?,final_result_source=?,vendor_result_method=?,vendor_report_file=?,vendor_report_status=?,unit=?,normal_range=?,method=?,side_header=?,priority=?,report_order_override=?,group_order_override=?,flag_status=?,is_critical=?,critical_message=?,flag_source=?,flag_display=?,formula_status=?,result_status=?,recheck_mode=?,recheck_status=?,recheck_requested_at=?,recheck_remarks=?,history_on_report_json=? WHERE id=?`);
      for (const i of selected) {
        const recheckModeForLock = String(i.recheck_mode || 'NONE').toUpperCase();
        const recheckStatusForLock = String(i.recheck_status || '').toUpperCase();
        if ((recheckModeForLock === 'OUTSOURCE' || recheckModeForLock === 'BOTH') && recheckStatusForLock && !['OUTSOURCE_RESULT_RECEIVED','WAITING_RECHECK_ENTRY','DONE','NONE'].includes(recheckStatusForLock)) {
          throw new Error('Outsource recheck result entry is locked until Collection dispatch is completed and vendor result is received.');
        }
        const internalStatus = +i.internal_check_required === 1 ? (String(i.internal_check_value || '').trim() ? 'DONE' : 'PENDING') : 'NOT_REQUIRED';
        const source = i.final_result_source || (i.collection_mode === 'OUTSOURCE' ? 'OUTSOURCE' : 'MANUAL');
        let finalValue = source === 'VENDOR_REPORT' || String(i.vendor_result_method || '').toUpperCase() === 'ATTACH_REPORT_ONLY' ? (String(i.vendor_report_file || '').trim() ? 'See attached vendor report' : '') : source === 'OUTSOURCE' ? (i.outsource_result_value || i.result_value || '') : source === 'INTERNAL_CHECK' ? (i.internal_check_value || i.result_value || '') : (i.result_value || '');
        // Do not calculate formulas automatically here. Reporting calculates only when the user clicks the calculate icon.
        let formulaStatus = i.test_id ? (String(i.formula_status || '').trim() || this.formulaDependencyStatus(+i.test_id, incoming)) : '';
        finalValue = this.normalizeReportValueForTest(i, finalValue);
        i.result_value = finalValue;
        const selectedReferenceText = this.selectedReferenceTextForItem(i, patient);
        if (selectedReferenceText) i.normal_range = selectedReferenceText;
        const flags = this.applyResultFlagsToItem(i, patient);
        const orderOverride = i.report_order_override !== null && i.report_order_override !== undefined && i.report_order_override !== '' ? +i.report_order_override : null;
        const groupOverride = i.group_order_override !== null && i.group_order_override !== undefined && i.group_order_override !== '' ? +i.group_order_override : null;
        const priority = orderOverride !== null ? orderOverride : (+i.priority || 0);
        const requestedStatus = String(payload.status || 'DRAFT').toUpperCase();
        const hasFinalValue = String(finalValue || '').trim() !== '';
        // Save Draft must never push a row into Waiting Approval.
        // Only Submit for Approval moves selected rows to ENTERED, and only if a real result exists.
        const nextStatus = requestedStatus === 'APPROVED'
          ? (hasFinalValue ? 'APPROVED' : 'PENDING')
          : (requestedStatus === 'TYPED' || requestedStatus === 'ENTERED' || requestedStatus === 'WAITING_APPROVAL')
            ? (hasFinalValue ? 'ENTERED' : 'PENDING')
            : 'PENDING';
        const recheckMode = String(i.recheck_mode || 'NONE').toUpperCase();
        const wasPendingRecheck = recheckMode !== 'NONE' && String(i.recheck_status || 'REQUESTED').toUpperCase() !== 'DONE';
        const recheckStatus = recheckMode === 'NONE' ? 'NONE' : (payload.recheck_entry_mode && String(finalValue || '').trim() ? 'DONE' : (String(i.recheck_status || 'REQUESTED').toUpperCase()));
        const recheckAt = recheckMode === 'NONE' ? null : (i.recheck_requested_at || now);
        const historyJson = this.normalizeHistoryOnReportJson(i.history_on_report_json ?? i.historyOnReport);
        upd.run(finalValue,i.outsource_result_value||'',i.internal_check_value||'',i.internal_check_remarks||'',internalStatus,source,i.vendor_result_method||'ENTER_VALUES',i.vendor_report_file||'',i.vendor_report_status || (String(i.vendor_report_file||'').trim() ? 'RECEIVED' : 'PENDING'),i.unit||'',i.normal_range||'',i.method||'',i.side_header||'',priority,orderOverride,groupOverride,flags.flag_status,flags.is_critical,flags.critical_message,flags.flag_source||'AUTO',flags.flag_display||'ARROW',formulaStatus,nextStatus,recheckMode,recheckStatus,recheckAt,i.recheck_remarks||'',historyJson,i.id);
      }
      const statusCounts = this.db.prepare(`SELECT
          SUM(CASE WHEN COALESCE(result_status,'PENDING')='PENDING' OR TRIM(COALESCE(result_value,''))='' THEN 1 ELSE 0 END) pending_count,
          SUM(CASE WHEN COALESCE(result_status,'PENDING')='ENTERED' AND TRIM(COALESCE(result_value,''))<>'' THEN 1 ELSE 0 END) entered_count,
          SUM(CASE WHEN COALESCE(result_status,'PENDING')='APPROVED' AND TRIM(COALESCE(result_value,''))<>'' THEN 1 ELSE 0 END) approved_count
        FROM report_items ri
        WHERE report_id=? AND test_id IS NOT NULL AND COALESCE(selected_for_reporting,1)=1 AND ${this.reportReadyCollectionStatusesSql('ri')}`).get(payload.id) as any;
      const remaining = +statusCounts?.pending_count || 0;
      const enteredCount = +statusCounts?.entered_count || 0;
      const approvedCount = +statusCounts?.approved_count || 0;
      // Report row status is only a queue summary. Do not mark the whole report/sample
      // APPROVED while any other item in the same sample/report is still pending or
      // waiting approval. Item-level result_status is the source of truth.
      const finalStatus = remaining > 0 ? 'DRAFT' : (enteredCount > 0 ? 'TYPED' : (approvedCount > 0 ? 'APPROVED' : 'DRAFT'));
      this.ensureColumn('reports', 'profile_remarks_json', "TEXT NOT NULL DEFAULT '{}'");
      this.ensureColumn('reports', 'history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');
      this.ensureColumn('reports', 'history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");
      this.db.prepare('UPDATE reports SET status=?,remarks=?,profile_remarks_json=?,typed_by=?,approved_by=?,show_profile_name_on_report=?,show_sub_header_on_report=?,history_pages_on_report=?,history_chart_links_json=?,updated_at=? WHERE id=?').run(
        finalStatus,
        payload.remarks || '',
        this.serializeProfileRemarksJson(payload),
        payload.typed_by || '',
        payload.approved_by || '',
        payload.show_profile_name === false ? 0 : 1,
        payload.show_sub_header === false ? 0 : 1,
        this.normalizeHistoryPagesOnReport(payload.history_pages_on_report ?? payload.historyPagesOnReport ?? current?.history_pages_on_report),
        this.normalizeHistoryChartLinksJson(payload.history_chart_links_json ?? payload.historyChartLinksJson ?? current?.history_chart_links_json),
        now,
        payload.id
      );
      this.persistInterpretationOverrides('reports', +payload.id, payload);
      this.db.prepare(`UPDATE specimen_collections
        SET internal_check_status = CASE WHEN (SELECT COUNT(*) FROM specimen_collection_tests sct JOIN report_items ri ON ri.id=sct.report_item_id WHERE sct.collection_id=specimen_collections.id AND ri.internal_check_required=1 AND COALESCE(ri.internal_check_status,'PENDING')<>'DONE')=0 THEN 'DONE' ELSE 'PENDING' END,
            internal_checked_at = CASE WHEN (SELECT COUNT(*) FROM specimen_collection_tests sct JOIN report_items ri ON ri.id=sct.report_item_id WHERE sct.collection_id=specimen_collections.id AND ri.internal_check_required=1 AND COALESCE(ri.internal_check_status,'PENDING')<>'DONE')=0 THEN COALESCE(internal_checked_at, ?) ELSE internal_checked_at END,
            updated_at=?
        WHERE internal_check_required=1`).run(now, now);
      const correctionReason = String(payload.correction_reason || payload.correction_remarks || '').trim();
      const isCorrectionReopen = +current?.id === +payload.id && String(current?.status || '').toUpperCase() === 'APPROVED' && payload.status === 'TYPED' && correctionReason;
      if (isCorrectionReopen) {
        this.audit('report.correction.reopen', `${payload.id}:${correctionReason}`);
      } else if (payload.recheck_entry_mode) {
        this.audit('report.recheck.done', String(payload.id));
      } else {
        const auditAction = finalStatus === 'APPROVED' ? 'report.approve' : (finalStatus === 'TYPED' ? 'report.submit.approval' : 'report.draft.save');
        this.audit(auditAction, String(payload.id));
      }
    });
    const changedReportId = tx() as number | undefined;
    return this.getReport(Number(changedReportId ?? payload.id));
  }


  protected ensureReportDeliverySchema() {
    const cols = this.db.prepare("PRAGMA table_info(reports)").all() as any[];
    const has = (name:string) => cols.some(c => c.name === name);
    const add = (name:string, type:string) => { if (!has(name)) this.db.exec(`ALTER TABLE reports ADD COLUMN ${name} ${type}`); };
    add('pdf_exported_at', 'TEXT');
    add('printed_at', 'TEXT');
    add('emailed_at', 'TEXT');
    add('smsed_at', 'TEXT');
    add('delivery_status', 'TEXT');
    add('show_profile_name_on_report', 'INTEGER NOT NULL DEFAULT 1');
    add('show_sub_header_on_report', 'INTEGER NOT NULL DEFAULT 1');
    add('history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');
    add('history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");
  }

  markReportDelivery(reportId:number, channel:string, details:string='') {
    const now = this.nowIst();
    const normalized = String(channel || '').toUpperCase();
    const col = normalized === 'PDF_EXPORT' ? 'pdf_exported_at' : normalized === 'PRINT' ? 'printed_at' : normalized === 'EMAIL' ? 'emailed_at' : normalized === 'SMS' ? 'smsed_at' : '';
    if (!col) throw new Error('Unknown report delivery channel.');
    const label = normalized === 'PDF_EXPORT' ? 'PDF_EXPORTED' : normalized === 'PRINT' ? 'PRINTED' : normalized === 'EMAIL' ? 'EMAILED' : 'SMS_SENT';
    if (this.isQuickReportingEnabled()) {
      const qr = this.db.prepare('SELECT id,status FROM quick_reports WHERE id=?').get(reportId) as any;
      if (qr?.id) {
        this.db.prepare('UPDATE quick_reports SET updated_at=? WHERE id=?').run(now, reportId);
        this.audit(`quick_report.delivery.${normalized.toLowerCase()}`, `${reportId}:${details || label}`);
        return this.getReport(reportId);
      }
    }
    const r = this.db.prepare('SELECT id,status FROM reports WHERE id=?').get(reportId) as any;
    if (!r?.id) throw new Error('Report not found');
    if (String(r.status || '').toUpperCase() !== 'APPROVED') throw new Error('Delivery actions are allowed only for approved reports.');
    this.db.prepare(`UPDATE reports SET ${col}=?, delivery_status=?, updated_at=? WHERE id=?`).run(now, label, now, reportId);
    this.audit(`report.delivery.${normalized.toLowerCase()}`, `${reportId}:${details || label}`);
    return this.getReport(reportId);
  }



  removePendingReport(reportId: number, payload: any = {}) {
    const id = +reportId || 0;
    if (!id) throw new Error('Report id is required.');
    const reason = String(payload?.reason || 'Pending report removed').trim() || 'Pending report removed';
    const report = this.db.prepare('SELECT r.*, b.bill_no FROM reports r JOIN bills b ON b.id=r.bill_id WHERE r.id=?').get(id) as any;
    if (!report?.id) throw new Error('Report not found.');
    const status = String(report.status || 'DRAFT').toUpperCase();
    if (!['DRAFT','PENDING'].includes(status)) throw new Error('Only untouched pending reports can be removed from Pending Results.');
    const touched = this.db.prepare(`SELECT COUNT(*) c FROM report_items
      WHERE report_id=? AND test_id IS NOT NULL AND (
        COALESCE(result_status,'PENDING')<>'PENDING'
        OR TRIM(COALESCE(result_value,''))<>''
        OR TRIM(COALESCE(outsource_result_value,''))<>''
        OR TRIM(COALESCE(internal_check_value,''))<>''
      )`).get(id) as any;
    if ((+touched?.c || 0) > 0) throw new Error('This report already has result work. Use the report rejection/correction flow instead.');
    const tx = this.db.transaction(() => {
      const itemRows = this.db.prepare('SELECT id FROM report_items WHERE report_id=?').all(id) as any[];
      const itemIds = itemRows.map((x:any)=>+x.id || 0).filter(Boolean);
      if (itemIds.length) {
        const placeholders = itemIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE specimen_collection_tests SET report_item_id=NULL WHERE report_item_id IN (${placeholders})`).run(...itemIds);
      }
      this.db.prepare('DELETE FROM report_items WHERE report_id=?').run(id);
      this.db.prepare('DELETE FROM reports WHERE id=?').run(id);
      this.audit('report.pending.remove', `${id}:${report.bill_no || ''}:${reason}`);
      return { ok: true, report_id: id };
    });
    return tx();
  }

  reopenApprovedReportForCorrection(reportId: number, payload: any = {}) {
    const id = +reportId || 0;
    if (!id) throw new Error('Report id is required.');
    const reason = String(payload?.reason || '').trim();
    if (!reason) throw new Error('Correction reason is required.');
    const report = this.db.prepare('SELECT r.*, b.bill_no FROM reports r JOIN bills b ON b.id=r.bill_id WHERE r.id=?').get(id) as any;
    if (!report?.id) throw new Error('Report not found.');
    const status = String(report.status || 'DRAFT').toUpperCase();
    if (status !== 'APPROVED') throw new Error('Only approved reports can be reopened with this correction flow.');
    if (String(report.report_kind || '').toUpperCase() === 'RECHECK' || String(report.report_scope || '').toUpperCase() === 'RECHECK') {
      throw new Error('Approved recheck reports need the correction/admin flow, not normal report reject.');
    }
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      const itemRows = this.db.prepare(`SELECT id FROM report_items
        WHERE report_id=?
          AND test_id IS NOT NULL
          AND COALESCE(selected_for_reporting,1)=1
          AND NOT (COALESCE(excluded_from_approval,0)=1 OR COALESCE(moved_to_recheck_report_id,0)>0)
          AND COALESCE(result_status,'PENDING')='APPROVED'`).all(id) as any[];
      if (!itemRows.length) throw new Error('No approved result items found to reopen.');
      this.db.prepare(`UPDATE report_items SET
          result_status='ENTERED',
          sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE report_id=?
          AND test_id IS NOT NULL
          AND COALESCE(selected_for_reporting,1)=1
          AND NOT (COALESCE(excluded_from_approval,0)=1 OR COALESCE(moved_to_recheck_report_id,0)>0)
          AND COALESCE(result_status,'PENDING')='APPROVED'`).run('Approved report reopened for correction: ' + reason, id);
      this.db.prepare(`UPDATE reports SET
          status='TYPED',
          approved_by='',
          remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?),
          updated_at=?
        WHERE id=?`).run('Approved report reopened for correction: ' + reason, now, id);
      this.audit('report.correction.reopen', `${id}:${reason}`);
    });
    tx();
    return this.getReport(id);
  }


  rejectReport(reportId: number, payload: any = {}) {
    const id = +reportId || 0;
    if (!id) throw new Error('Report id is required.');
    const report = this.db.prepare('SELECT r.*, b.bill_no FROM reports r JOIN bills b ON b.id=r.bill_id WHERE r.id=?').get(id) as any;
    if (!report?.id) throw new Error('Report not found.');
    const status = String(report.status || 'DRAFT').toUpperCase();
    if (status === 'APPROVED') throw new Error('Approved reports cannot be rejected directly. Use Correction/Reopen flow.');
    if (status.includes('CANCEL')) throw new Error('Cancelled reports cannot be rejected.');
    const mode = String(payload.mode || 'ENTRY').toUpperCase();
    const reason = String(payload.reason || '').trim();
    if (!reason) throw new Error('Reject reason is required.');
    if (!['ENTRY','RECHECK','RECOLLECTION'].includes(mode)) throw new Error('Invalid report reject action.');
    // Only the ticked tests go back; without a list, every waiting test does.
    const picked = Array.isArray(payload.report_item_ids) ? [...new Set((payload.report_item_ids as any[]).map(Number))] : null;
    if (picked && (!picked.length || picked.some(x => !Number.isInteger(x) || x <= 0))) throw new Error('Tick at least one test to send back.');
    const only = picked ? ` AND id IN (${picked.join(',')})` : '';
    this.ensureColumn('report_items', 'sent_back_reason', "TEXT NOT NULL DEFAULT ''");
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      if (mode === 'ENTRY') {
        const rejectedItems = this.db.prepare(`SELECT id,test_name,result_value,outsource_result_value,internal_check_value,final_result_source,vendor_result_method,vendor_report_file,vendor_report_status
          FROM report_items
          WHERE report_id=? AND test_id IS NOT NULL
            AND COALESCE(result_status,'PENDING') IN ('ENTERED','TYPED','WAITING_APPROVAL')${only}
            AND (TRIM(COALESCE(result_value,''))<>'' OR TRIM(COALESCE(outsource_result_value,''))<>'' OR TRIM(COALESCE(internal_check_value,''))<>'')`).all(id) as any[];
        const changed = this.db.prepare(`UPDATE report_items SET
            result_value='',
            outsource_result_value=NULL,
            internal_check_value=NULL,
            internal_check_remarks=TRIM(COALESCE(internal_check_remarks,'')),
            final_result_source='MANUAL',
            vendor_result_method='ENTER_VALUES',
            vendor_report_status='PENDING',
            vendor_report_file='',
            result_status='PENDING',
            sent_back_reason=?,
            recheck_mode='NONE',
            recheck_status='NONE',
            recheck_requested_at=NULL,
            recheck_remarks='',
            flag_status='',
            is_critical=0,
            critical_message='',
            formula_status='',
            sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
          WHERE report_id=? AND test_id IS NOT NULL
            AND COALESCE(result_status,'PENDING') IN ('ENTERED','TYPED','WAITING_APPROVAL')${only}
            AND (TRIM(COALESCE(result_value,''))<>'' OR TRIM(COALESCE(outsource_result_value,''))<>'' OR TRIM(COALESCE(internal_check_value,''))<>'')`).run(reason, 'Report rejected to result entry: ' + reason, id);
        if (!changed.changes) throw new Error('No waiting-approval result items found to reject. Refresh Reporting and try again.');
        this.audit('report.reject.entry.previous_values', JSON.stringify({ reportId:id, reason, items: rejectedItems.slice(0, 100) }));
        this.db.prepare(`UPDATE reports SET status='DRAFT', remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE id=?`).run('Report rejected to result entry: ' + reason, now, id);
      } else if (mode === 'RECHECK') {
        throw new Error('Use Recheck Selected from the report entry screen. Report-level recheck is disabled to avoid moving the full report by accident.');
      } else {
        const itemRows = this.db.prepare(`SELECT id,specimen_id FROM report_items WHERE report_id=? AND test_id IS NOT NULL AND COALESCE(result_status,'PENDING') IN ('ENTERED','TYPED','WAITING_APPROVAL')${only} AND TRIM(COALESCE(result_value,''))<>''`).all(id) as any[];
        const changed = this.db.prepare(`UPDATE report_items SET result_value='', sent_back_reason=?, result_status='PENDING', collection_status='PENDING', specimen_id=NULL, specimen_type_id=NULL, specimen_name=NULL, sample_type=NULL, collection_mode=NULL, internal_check_required=0, internal_check_status='NOT_REQUIRED', outsource_result_value=NULL, internal_check_value=NULL, internal_check_remarks=NULL, final_result_source='MANUAL', sample_priority='ROUTINE', recheck_mode='NONE', recheck_status='NONE', sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?) WHERE report_id=? AND test_id IS NOT NULL AND COALESCE(result_status,'PENDING') IN ('ENTERED','TYPED','WAITING_APPROVAL')${only} AND TRIM(COALESCE(result_value,''))<>''`).run(reason, 'Report rejected for recollection: ' + reason, id);
        if (!changed.changes) throw new Error('No waiting-approval result items found to recollect. Refresh Reporting and try again.');
        const specimenIds = Array.from(new Set(itemRows.map((x:any)=>String(x.specimen_id||'')).filter(Boolean)));
        if (specimenIds.length) {
          const placeholders = specimenIds.map(()=>'?').join(',');
          this.db.prepare(`UPDATE specimen_collections SET status='RECOLLECT_REQUESTED', reject_reason=COALESCE(NULLIF(reject_reason,''), ?), remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE bill_id=? AND specimen_id IN (${placeholders})`).run(reason, 'Report rejected for recollection: ' + reason, now, report.bill_id, ...specimenIds);
        }
        this.db.prepare(`UPDATE reports SET status='DRAFT', remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE id=?`).run('Report rejected for recollection: ' + reason, now, id);
      }
      this.audit('report.reject.' + mode.toLowerCase(), `${id}:${mode}:${reason}${picked ? ` (${picked.length} test(s))` : ''}`);
      return id;
    });
    tx();
    return this.getReport(id);
  }

  listReportLogs(filters: any = {}) {
    this.assertFilterDateRange(filters?.from, filters?.to);
    const from = filters.from || '1900-01-01';
    const to = filters.to || '2999-12-31';
    return this.db.prepare(`SELECT a.id,a.action,a.details,a.created_at,r.id report_id,r.status,b.bill_no,p.title patient_title,p.name patient_name,p.mobile patient_mobile,
        CASE
          WHEN a.action='report.draft.save' THEN 'Draft saved'
          WHEN a.action='report.submit.approval' THEN 'Submitted for approval'
          WHEN a.action='report.approve' THEN 'Verified and approved'
          WHEN a.action='report.correction.reopen' THEN 'Reopened for correction'
          WHEN a.action='report.reject.entry' THEN 'Report rejected to result entry'
          WHEN a.action='report.reject.recheck' THEN 'Report rejected for recheck'
          WHEN a.action='report.reject.recollection' THEN 'Report rejected to collection'
          WHEN a.action='report.bill.cancel' THEN 'Bill cancelled report'
          WHEN a.action='report.recheck.done' THEN 'Recheck completed'
          WHEN a.action='report.delivery.pdf_export' THEN 'PDF exported'
          WHEN a.action='report.delivery.print' THEN 'Printed'
          WHEN a.action='report.delivery.email' THEN 'Email sent/opened'
          WHEN a.action='report.delivery.sms' THEN 'SMS sent/opened'
          ELSE REPLACE(REPLACE(a.action,'report.',''),'_',' ')
        END AS action_label,
        CASE
          WHEN a.action='report.correction.reopen' AND instr(a.details, ':') > 0 THEN 'Reason: ' || substr(a.details, instr(a.details, ':') + 1)
          WHEN a.action LIKE 'report.reject.%' AND instr(a.details, ':') > 0 THEN 'Reason: ' || substr(a.details, instr(a.details, ':') + 1 + instr(substr(a.details, instr(a.details, ':') + 1), ':'))
          WHEN a.action='report.bill.cancel' AND instr(a.details, ':') > 0 THEN 'Bill cancellation: ' || substr(a.details, instr(a.details, ':') + 1)
          WHEN a.action='report.approve' THEN 'Final approval completed'
          WHEN a.action='report.submit.approval' THEN 'Waiting approval'
          WHEN a.action='report.draft.save' THEN 'Draft saved, still editable'
          WHEN a.action='report.recheck.done' THEN 'Recheck result submitted back to approval'
          WHEN a.action LIKE 'report.delivery.%' AND instr(a.details, ':') > 0 THEN 'Delivery: ' || substr(a.details, instr(a.details, ':') + 1)
          ELSE a.details
        END AS details_label
      FROM audit_logs a
      LEFT JOIN reports r ON CAST(a.details AS INTEGER)=r.id
      LEFT JOIN bills b ON b.id=r.bill_id
      LEFT JOIN patients p ON p.id=b.patient_id
      WHERE a.action LIKE 'report.%'
        AND date(a.created_at) BETWEEN date(?) AND date(?)
      ORDER BY a.id DESC LIMIT 1000`).all(from, to);
  }

  reportItemHistory(patientId:number, testId:number, currentReportId:number=0, limit:number=25, reportSource:string='') {
    if (!patientId || !testId) return [];
    const rowLimit = [25, 50, 100].includes(+limit) ? +limit : 25;
    const source = String(reportSource || '').toUpperCase();
    const reportId = +currentReportId || 0;
    // Pending Quick reports use synthetic negative ids (-billId). Never treat abs(id) as quick_reports.id.
    const excludeRegularId = reportId > 0 && source !== 'QUICK' ? reportId : 0;
    const excludeQuickId = reportId > 0 && source === 'QUICK' ? reportId : 0;
    return this.db.prepare(`
      SELECT * FROM (
        SELECT b.bill_no,b.bill_date,r.id report_id,ri.test_id,ri.test_name,
          COALESCE(NULLIF(TRIM(COALESCE(ri.result_value,'')),''), NULLIF(TRIM(COALESCE(ri.outsource_result_value,'')),''), NULLIF(TRIM(COALESCE(ri.internal_check_value,'')),'')) AS result_value,
          ri.unit,ri.normal_range,ri.flag_status,ri.is_critical,COALESCE(r.updated_at,r.created_at,b.bill_date) AS created_at,'REGULAR' AS report_source
        FROM report_items ri
        JOIN reports r ON r.id=ri.report_id
        JOIN bills b ON b.id=r.bill_id
        WHERE b.patient_id=?
          AND ri.test_id=?
          AND COALESCE(NULLIF(TRIM(COALESCE(ri.result_value,'')),''), NULLIF(TRIM(COALESCE(ri.outsource_result_value,'')),''), NULLIF(TRIM(COALESCE(ri.internal_check_value,'')),'')) IS NOT NULL
          AND (?=0 OR r.id<>?)
        UNION ALL
        SELECT b.bill_no,b.bill_date,-qr.id AS report_id,qri.test_id,qri.test_name,
          NULLIF(TRIM(COALESCE(qri.result_value,'')),'') AS result_value,
          qri.unit,qri.normal_range,qri.flag_status,qri.is_critical,COALESCE(qr.updated_at,qr.created_at,b.bill_date) AS created_at,'QUICK' AS report_source
        FROM quick_report_items qri
        JOIN quick_reports qr ON qr.id=qri.quick_report_id
        JOIN bills b ON b.id=qr.bill_id
        WHERE qr.patient_id=?
          AND qri.test_id=?
          AND NULLIF(TRIM(COALESCE(qri.result_value,'')),'') IS NOT NULL
          AND UPPER(COALESCE(qr.status,'FINISHED')) NOT IN ('CANCELLED')
          AND (?=0 OR qr.id<>?)
      ) h
      ORDER BY date(COALESCE(h.bill_date,h.created_at)) DESC, h.created_at DESC, h.report_id DESC
      LIMIT ?`).all(
        patientId, testId, excludeRegularId, excludeRegularId,
        patientId, testId, excludeQuickId, excludeQuickId,
        rowLimit
      );
  }

  /** One latest prior result per test_id (excludes current). Uses window fn — one row per test. */
  reportItemsLastPrevious(patientId:number, testIds:number[]=[], currentReportId:number=0, reportSource:string='') {
    const ids = [...new Set((Array.isArray(testIds) ? testIds : []).map((x:any) => +x || 0).filter((x:number) => x > 0))];
    if (!patientId || !ids.length) return [] as any[];
    const placeholders = ids.map(() => '?').join(',');
    const source = String(reportSource || '').toUpperCase();
    const reportId = +currentReportId || 0;
    // Pending Quick reports use synthetic negative ids (-billId). Never treat abs(id) as quick_reports.id.
    const excludeRegularId = reportId > 0 && source !== 'QUICK' ? reportId : 0;
    const excludeQuickId = reportId > 0 && source === 'QUICK' ? reportId : 0;
    return this.db.prepare(`
      SELECT bill_no,bill_date,report_id,test_id,test_name,result_value,unit,normal_range,flag_status,is_critical,created_at,report_source
      FROM (
        SELECT h.*, ROW_NUMBER() OVER (
          PARTITION BY h.test_id
          ORDER BY date(COALESCE(h.bill_date,h.created_at)) DESC, h.created_at DESC, h.report_id DESC
        ) AS rn
        FROM (
          SELECT b.bill_no,b.bill_date,r.id report_id,ri.test_id,ri.test_name,
            COALESCE(NULLIF(TRIM(COALESCE(ri.result_value,'')),''), NULLIF(TRIM(COALESCE(ri.outsource_result_value,'')),''), NULLIF(TRIM(COALESCE(ri.internal_check_value,'')),'')) AS result_value,
            ri.unit,ri.normal_range,ri.flag_status,ri.is_critical,COALESCE(r.updated_at,r.created_at,b.bill_date) AS created_at,'REGULAR' AS report_source
          FROM report_items ri
          JOIN reports r ON r.id=ri.report_id
          JOIN bills b ON b.id=r.bill_id
          WHERE b.patient_id=?
            AND ri.test_id IN (${placeholders})
            AND COALESCE(NULLIF(TRIM(COALESCE(ri.result_value,'')),''), NULLIF(TRIM(COALESCE(ri.outsource_result_value,'')),''), NULLIF(TRIM(COALESCE(ri.internal_check_value,'')),'')) IS NOT NULL
            AND (?=0 OR r.id<>?)
          UNION ALL
          SELECT b.bill_no,b.bill_date,-qr.id AS report_id,qri.test_id,qri.test_name,
            NULLIF(TRIM(COALESCE(qri.result_value,'')),'') AS result_value,
            qri.unit,qri.normal_range,qri.flag_status,qri.is_critical,COALESCE(qr.updated_at,qr.created_at,b.bill_date) AS created_at,'QUICK' AS report_source
          FROM quick_report_items qri
          JOIN quick_reports qr ON qr.id=qri.quick_report_id
          JOIN bills b ON b.id=qr.bill_id
          WHERE qr.patient_id=?
            AND qri.test_id IN (${placeholders})
            AND NULLIF(TRIM(COALESCE(qri.result_value,'')),'') IS NOT NULL
            AND UPPER(COALESCE(qr.status,'FINISHED')) NOT IN ('CANCELLED')
            AND (?=0 OR qr.id<>?)
        ) h
      ) ranked
      WHERE rn = 1`).all(
      patientId, ...ids, excludeRegularId, excludeRegularId,
      patientId, ...ids, excludeQuickId, excludeQuickId
    ) as any[];
  }

  /** Normalize history-on-report JSON for persistence (empty string when disabled). */
  normalizeHistoryOnReportJson(raw: any): string {
    try {
      const { parseHistoryOnReportJson, serializeHistoryOnReportJson } = require('./report-history-chart.service');
      if (raw == null || raw === '' || raw === false) return '';
      if (typeof raw === 'object' && raw.enabled === false) return '';
      const parsed = parseHistoryOnReportJson(raw);
      return serializeHistoryOnReportJson(parsed);
    } catch {
      return '';
    }
  }

  /** 1 = print history pages for configured tests; 0 = suppress for whole report. */
  normalizeHistoryPagesOnReport(raw: any): 0 | 1 {
    if (raw === false || raw === 0 || raw === '0') return 0;
    if (typeof raw === 'string' && raw.trim().toLowerCase() === 'false') return 0;
    return 1;
  }

  /** Enabled Masters Chart Link selections for this report PDF (empty = none print). */
  parseHistoryChartLinkSelections(raw: any): Array<{ id: number; visitScope: 'HISTORY' | 'CURRENT' }> {
    const { parseHistoryChartLinkSelections } = require('../shared/history-on-report');
    return parseHistoryChartLinkSelections(raw);
  }

  parseHistoryChartLinkIds(raw: any): number[] {
    const { parseHistoryChartLinkIds } = require('../shared/history-on-report');
    return parseHistoryChartLinkIds(raw);
  }

  normalizeHistoryChartLinksJson(raw: any): string {
    const { normalizeHistoryChartLinksJson } = require('../shared/history-on-report');
    return normalizeHistoryChartLinksJson(raw);
  }

  /**
   * Report-level master switch for history-on-PDF pages (does not clear per-test configs).
   */
  setReportHistoryPagesOnReport(payload: any = {}) {
    const reportId = +payload.reportId || +payload.report_id || +payload.id || 0;
    if (!reportId) throw new Error('Report id is required.');
    const enabled = this.normalizeHistoryPagesOnReport(
      payload.enabled ?? payload.history_pages_on_report ?? payload.historyPagesOnReport
    );
    const now = this.nowIst();
    this.ensureColumn('quick_reports', 'history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('reports', 'history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');

    if (this.isQuickReportingEnabled()) {
      const qr = this.db.prepare('SELECT id FROM quick_reports WHERE id=?').get(Math.abs(reportId)) as any;
      if (qr?.id) {
        this.db.prepare('UPDATE quick_reports SET history_pages_on_report=?, updated_at=? WHERE id=?')
          .run(enabled, now, +qr.id);
        this.audit('quick_report.history_pages', `${qr.id}:${enabled}`);
        return { ok: true, reportId: +qr.id, history_pages_on_report: enabled, scope: 'QUICK' };
      }
    }
    const r = this.db.prepare('SELECT id FROM reports WHERE id=?').get(reportId) as any;
    if (!r?.id) throw new Error('Report not found.');
    this.db.prepare('UPDATE reports SET history_pages_on_report=?, updated_at=? WHERE id=?')
      .run(enabled, now, +r.id);
    this.audit('report.history_pages', `${r.id}:${enabled}`);
    return { ok: true, reportId: +r.id, history_pages_on_report: enabled, scope: 'REGULAR' };
  }

  /**
   * Persist which Masters Chart Link groups print on this report's PDF.
   * Creating a Chart Link in Masters alone never enables it here.
   */
  setReportHistoryChartLinks(payload: any = {}) {
    const reportId = +payload.reportId || +payload.report_id || +payload.id || 0;
    if (!reportId) throw new Error('Report id is required.');
    const json = this.normalizeHistoryChartLinksJson(
      payload.history_chart_links_json ?? payload.historyChartLinksJson ?? payload.enabledGroupIds ?? payload.groupIds ?? []
    );
    const now = this.nowIst();
    this.ensureColumn('quick_reports', 'history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('reports', 'history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");

    if (this.isQuickReportingEnabled()) {
      const qr = this.db.prepare('SELECT id FROM quick_reports WHERE id=?').get(Math.abs(reportId)) as any;
      if (qr?.id) {
        this.db.prepare('UPDATE quick_reports SET history_chart_links_json=?, updated_at=? WHERE id=?')
          .run(json, now, +qr.id);
        this.audit('quick_report.history_chart_links', `${qr.id}:${json}`);
        return { ok: true, reportId: +qr.id, history_chart_links_json: json, scope: 'QUICK' };
      }
    }
    const r = this.db.prepare('SELECT id FROM reports WHERE id=?').get(reportId) as any;
    if (!r?.id) throw new Error('Report not found.');
    this.db.prepare('UPDATE reports SET history_chart_links_json=?, updated_at=? WHERE id=?')
      .run(json, now, +r.id);
    this.audit('report.history_chart_links', `${r.id}:${json}`);
    return { ok: true, reportId: +r.id, history_chart_links_json: json, scope: 'REGULAR' };
  }

  /**
   * Persist history-on-report settings for one report item without a full saveReport.
   * Supports regular report_items and quick_report_items (positive / negative report ids).
   */
  setReportItemHistoryOnReport(payload: any = {}) {
    const reportId = +payload.reportId || +payload.report_id || 0;
    const itemId = +payload.itemId || +payload.item_id || +payload.id || 0;
    if (!itemId) throw new Error('Report item id is required.');
    const json = this.normalizeHistoryOnReportJson(payload.config ?? payload.history_on_report_json ?? payload);
    this.ensureColumn('report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('quick_report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");

    // Prefer regular report_items when the row exists there.
    const regular = this.db.prepare('SELECT id, report_id FROM report_items WHERE id=?').get(itemId) as any;
    if (regular?.id) {
      if (reportId && +regular.report_id !== reportId) {
        throw new Error('Report item does not belong to this report.');
      }
      this.db.prepare('UPDATE report_items SET history_on_report_json=? WHERE id=?').run(json, itemId);
      return { ok: true, itemId, reportId: +regular.report_id, history_on_report_json: json, scope: 'REGULAR' };
    }

    const quick = this.db.prepare('SELECT id, quick_report_id FROM quick_report_items WHERE id=?').get(itemId) as any;
    if (quick?.id) {
      const qid = +quick.quick_report_id || 0;
      if (reportId && Math.abs(reportId) !== qid) {
        throw new Error('Quick report item does not belong to this report.');
      }
      this.db.prepare('UPDATE quick_report_items SET history_on_report_json=? WHERE id=?').run(json, itemId);
      return { ok: true, itemId, reportId: qid, history_on_report_json: json, scope: 'QUICK' };
    }
    throw new Error('Report item not found.');
  }

  patientHistory(patientId:number) {
    this.ensureQuickReportingSchema();
    const patient = this.db.prepare('SELECT * FROM patients WHERE id=?').get(patientId) as any;
    const bills = this.db.prepare(`SELECT b.*,c.name consultant_name,
        (SELECT COUNT(*) FROM bill_items bi WHERE bi.bill_id=b.id) item_count,
        (SELECT COALESCE(SUM(amount),0) FROM receipts r WHERE r.bill_id=b.id) receipt_total
      FROM bills b LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE b.patient_id=? ORDER BY b.id DESC`).all(patientId) as any[];
    const receipts = this.db.prepare(`SELECT r.*,b.bill_no FROM receipts r JOIN bills b ON b.id=r.bill_id WHERE b.patient_id=? ORDER BY r.id DESC`).all(patientId) as any[];
    const reports = this.db.prepare(`SELECT r.*,b.bill_no,b.bill_date,COUNT(ri.id) item_count
      FROM reports r JOIN bills b ON b.id=r.bill_id LEFT JOIN report_items ri ON ri.report_id=r.id AND ri.test_id IS NOT NULL
      WHERE b.patient_id=? GROUP BY r.id ORDER BY r.id DESC`).all(patientId) as any[];
    const quickReports = this.db.prepare(`SELECT qr.*,b.bill_no,b.bill_date,COUNT(qri.id) item_count
      FROM quick_reports qr JOIN bills b ON b.id=qr.bill_id LEFT JOIN quick_report_items qri ON qri.quick_report_id=qr.id AND qri.test_id IS NOT NULL
      WHERE qr.patient_id=? GROUP BY qr.id ORDER BY qr.id DESC`).all(patientId) as any[];
    for (const row of [...reports, ...quickReports]) delete row.interpretation_overrides_json; // can hold images
    return { patient, bills, receipts, reports, quickReports };
  }
  dashboard() { return { billsToday:(this.db.prepare("SELECT COUNT(*) c, COALESCE(SUM(total),0) total, COALESCE(SUM(paid),0) paid, COALESCE(SUM(due),0) due FROM bills WHERE date(bill_date)=date('now','+330 minutes')").get() as any), pendingReports:(this.db.prepare("SELECT COUNT(*) c FROM reports WHERE status!='APPROVED'").get() as any).c, patients:(this.db.prepare('SELECT COUNT(*) c FROM patients').get() as any).c }; }

}
