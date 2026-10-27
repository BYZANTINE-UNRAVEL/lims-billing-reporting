import { DatabaseBillingService } from './database-billing.service';

export abstract class DatabaseCollectionService extends DatabaseBillingService {
  protected ensureCollectionSchema() {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS specimen_collections(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id INTEGER NOT NULL,
  specimen_id TEXT NOT NULL UNIQUE,
  specimen_type_id INTEGER,
  specimen_name TEXT NOT NULL,
  sample_type TEXT,
  collection_mode TEXT NOT NULL DEFAULT 'INHOUSE',
  outsource_vendor_id INTEGER,
  sample_priority TEXT NOT NULL DEFAULT 'ROUTINE',
  dispatch_status TEXT NOT NULL DEFAULT 'READY',
  status TEXT NOT NULL DEFAULT 'COLLECTED',
  collect_timing TEXT NOT NULL DEFAULT 'NOW',
  expected_collect_at TEXT,
  remarks TEXT,
  collected_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  rejected_at TEXT,
  reject_reason TEXT,
  parent_collection_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  FOREIGN KEY(bill_id) REFERENCES bills(id) ON DELETE CASCADE,
  FOREIGN KEY(specimen_type_id) REFERENCES specimen_types(id),
  FOREIGN KEY(parent_collection_id) REFERENCES specimen_collections(id)
);
CREATE TABLE IF NOT EXISTS specimen_collection_tests(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL,
  report_item_id INTEGER,
  test_id INTEGER,
  test_name TEXT,
  FOREIGN KEY(collection_id) REFERENCES specimen_collections(id) ON DELETE CASCADE,
  FOREIGN KEY(report_item_id) REFERENCES report_items(id),
  FOREIGN KEY(test_id) REFERENCES tests(id)
);
CREATE INDEX IF NOT EXISTS idx_specimen_collection_bill ON specimen_collections(bill_id,status,collection_mode);
CREATE INDEX IF NOT EXISTS idx_specimen_collection_date ON specimen_collections(collected_at);
CREATE INDEX IF NOT EXISTS idx_specimen_collection_tests_report ON specimen_collection_tests(report_item_id);
`);
    this.ensureColumn('report_items', 'source_report_item_id', 'INTEGER');
    this.ensureColumn('specimen_collection_tests', 'source_report_item_id', 'INTEGER');
    this.ensureColumn('specimen_collection_tests', 'collection_mode', 'TEXT');
    this.ensureColumn('specimen_collection_tests', 'internal_check_required', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('specimen_collection_tests', 'outsource_vendor_id', 'INTEGER');
    this.ensureColumn('report_items', 'collection_status', "TEXT NOT NULL DEFAULT 'PENDING'");
    this.ensureColumn('report_items', 'collection_request_status', "TEXT NOT NULL DEFAULT 'REQUEST_PENDING'");
    this.ensureColumn('report_items', 'specimen_id', 'TEXT');
    this.ensureColumn('report_items', 'specimen_type_id', 'INTEGER');
    this.ensureColumn('report_items', 'specimen_name', 'TEXT');
    this.ensureColumn('report_items', 'sample_type', 'TEXT');
    this.ensureColumn('report_items', 'sample_remarks', 'TEXT');
    this.ensureColumn('report_items', 'collection_datetime', 'TEXT');
    this.ensureColumn('report_items', 'collection_type', 'TEXT');
    this.ensureColumn('report_items', 'collect_timing', "TEXT NOT NULL DEFAULT 'NOW'");
    this.ensureColumn('report_items', 'expected_collect_at', 'TEXT');
    this.ensureColumn('report_items', 'barcode_generated_at', 'TEXT');
    this.ensureColumn('report_items', 'collection_mode', 'TEXT');
    this.ensureColumn('report_items', 'outsource_result_value', 'TEXT');
    this.ensureColumn('report_items', 'internal_check_required', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('report_items', 'internal_check_value', 'TEXT');
    this.ensureColumn('report_items', 'internal_check_remarks', 'TEXT');
    this.ensureColumn('report_items', 'internal_check_status', "TEXT NOT NULL DEFAULT 'NOT_REQUIRED'");
    this.ensureColumn('report_items', 'final_result_source', "TEXT NOT NULL DEFAULT 'MANUAL'");
    this.ensureColumn('report_items', 'vendor_result_method', "TEXT NOT NULL DEFAULT 'ENTER_VALUES'");
    this.ensureColumn('report_items', 'vendor_report_file', 'TEXT');
    this.ensureColumn('report_items', 'vendor_report_status', "TEXT NOT NULL DEFAULT 'PENDING'");
    this.ensureColumn('report_items', 'recheck_vendor_id', 'INTEGER');
    this.ensureColumn('report_items', 'recheck_reverted_at', 'TEXT');
    this.ensureColumn('report_items', 'recheck_prev_collection_status', 'TEXT');
    this.ensureColumn('report_items', 'recheck_prev_collection_mode', 'TEXT');
    this.ensureColumn('report_items', 'recheck_prev_final_result_source', 'TEXT');
    this.ensureColumn('report_items', 'original_report_item_id', 'INTEGER');
    this.ensureColumn('report_items', 'moved_to_recheck_report_id', 'INTEGER');
    this.ensureColumn('report_items', 'recheck_child_report_item_id', 'INTEGER');
    this.ensureColumn('report_items', 'is_recheck_item', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('report_items', 'excluded_from_approval', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('report_items', 'original_result_value', 'TEXT');
    this.ensureColumn('specimen_collections', 'internal_check_required', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('specimen_collections', 'internal_check_value', 'TEXT');
    this.ensureColumn('specimen_collections', 'internal_check_remarks', 'TEXT');
    this.ensureColumn('specimen_collections', 'internal_check_status', "TEXT NOT NULL DEFAULT 'NOT_REQUIRED'");
    this.ensureColumn('specimen_collections', 'internal_checked_at', 'TEXT');
    this.ensureColumn('specimen_collections', 'outsource_vendor_id', 'INTEGER');
    this.ensureColumn('specimen_collections', 'sample_priority', "TEXT NOT NULL DEFAULT 'ROUTINE'");
    this.ensureColumn('specimen_collections', 'dispatch_status', "TEXT NOT NULL DEFAULT 'READY'");
    this.ensureColumn('specimen_collections', 'source_type', "TEXT NOT NULL DEFAULT 'NORMAL'");
    this.ensureColumn('specimen_collections', 'sample_identification', "TEXT NOT NULL DEFAULT 'NORMAL'");
    this.ensureColumn('specimen_collections', 'recheck_report_id', 'INTEGER');
    this.ensureColumn('report_items', 'sample_priority', "TEXT NOT NULL DEFAULT 'ROUTINE'");
    this.ensureColumn('report_items', 'result_status', "TEXT NOT NULL DEFAULT 'PENDING'");
    this.ensureColumn('report_items', 'selected_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('report_items', 'report_order_override', 'REAL');
    this.ensureColumn('report_items', 'group_order_override', 'REAL');
    const specimenCount = (this.db.prepare('SELECT COUNT(*) c FROM specimen_types').get() as any)?.c || 0;
    if (!specimenCount) ['Blood','Serum','Plasma','Urine','Stool','Swab'].forEach((name, i) => {
      this.db.prepare('INSERT OR IGNORE INTO specimen_types(name,code,is_active) VALUES(?,?,?)').run(name, name.slice(0,3).toUpperCase(), 1);
    });
  }

  protected collectionDatePrefix(dateValue?: any) {
    const raw = String(dateValue || this.nowIst()).slice(0, 10);
    const [y, m, d] = raw.split('-');
    return `${d || '01'}${m || '01'}${y || '1970'}`;
  }

  protected specimenCode(specimenName: string) {
    const clean = String(specimenName || 'SP').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (clean.slice(0, 3) || 'SPM').padEnd(3, 'X');
  }

  protected nextSpecimenId(specimenName: string, dateValue?: any) {
    const prefix = this.collectionDatePrefix(dateValue) + this.specimenCode(specimenName);
    const rows = this.db.prepare('SELECT specimen_id FROM specimen_collections WHERE specimen_id LIKE ?').all(`${prefix}%`) as any[];
    let maxSeq = 0;
    for (const row of rows) {
      const raw = String(row?.specimen_id || '');
      if (!raw.startsWith(prefix)) continue;
      const suffix = raw.slice(prefix.length);
      const n = Number(suffix);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }

  protected ensureReportForBill(billId: number) {
    if (this.isQuickReportingEnabled()) return 0;
    this.ensureMultiReportSchema();
    const existing = this.db.prepare("SELECT id FROM reports WHERE bill_id=? AND COALESCE(report_scope,'COLLECTION')='STAGING' ORDER BY id LIMIT 1").get(billId) as any;
    if (existing?.id) {
      this.repairCollectedReportProfileSources(+existing.id, billId);
      return existing.id;
    }
    this.rebuildReportFromBill(billId, 'STAGING');
    return (this.db.prepare("SELECT id FROM reports WHERE bill_id=? AND COALESCE(report_scope,'COLLECTION')='STAGING' ORDER BY id LIMIT 1").get(billId) as any)?.id || 0;
  }


  getBarcodeBill(billId: number) {
    this.ensureCollectionSchema();
    this.ensureReportForBill(billId);
    this.pruneDeletedBillPendingRequestItems(billId);
    const bill = this.db.prepare(`SELECT b.id,b.bill_no,b.bill_date,p.title patient_title,p.name patient_name,p.mobile,c.name consultant_name
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE b.id=?`).get(billId) as any;
    if (!bill) return null;
    const rows = this.db.prepare(`SELECT ri.id report_item_id, ri.test_id, ri.test_name, ri.department_name, ri.source_profile_id, ri.source_profile_name,
        COALESCE(ri.specimen_id,'') specimen_id, COALESCE(ri.specimen_type_id,0) specimen_type_id, COALESCE(ri.specimen_name,'') specimen_name,
        COALESCE(ri.sample_type,'') sample_type, COALESCE(ri.collection_type,'') collection_type, COALESCE(ri.collection_datetime,'') collection_datetime,
        COALESCE(ri.collect_timing,'NOW') collect_timing, COALESCE(ri.expected_collect_at,'') expected_collect_at,
        COALESCE(t.collection_rule,'NORMAL') collection_rule, COALESCE(t.fasting_hours,8) fasting_hours,
        COALESCE(t.collection_gap_minutes,120) collection_gap_minutes, COALESCE(t.collection_dependency,'NONE') collection_dependency,
        COALESCE(t.same_specimen_allowed,1) same_specimen_allowed, COALESCE(t.collection_instruction,'') collection_instruction
      FROM reports r JOIN report_items ri ON ri.report_id=r.id LEFT JOIN tests t ON t.id=ri.test_id
      WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.test_id IS NOT NULL
        AND COALESCE(ri.selected_for_reporting,1)=1
        AND UPPER(COALESCE(ri.collection_status,'PENDING')) NOT IN ('CANCELLED')
      ORDER BY ri.priority, ri.test_name`).all(billId) as any[];
    const options = this.db.prepare(`SELECT m.test_id,s.id,s.name,s.code,m.is_default,m.display_order
      FROM test_specimen_mappings m JOIN specimen_types s ON s.id=m.specimen_type_id
      WHERE s.is_active=1 ORDER BY m.display_order,s.name`).all() as any[];
    const fallback = this.db.prepare(`SELECT id,name,code,0 is_default,1000 display_order FROM specimen_types WHERE is_active=1 ORDER BY name LIMIT 1`).get() as any;
    const tests = rows.map(r => {
      let opts = options.filter(o => +o.test_id === +r.test_id);
      if (!opts.length && fallback?.id) opts = [fallback];
      const def = opts.find(o => +o.is_default === 1) || opts[0] || null;
      return { ...r, specimen_options: opts, default_specimen_type_id:def?.id || 0, default_specimen_name:def?.name || '' };
    });
    return { bill, tests };
  }

  generateBarcodeForBill(payload: any) {
    this.ensureCollectionSchema();
    const billId = +payload?.bill_id || 0;
    const ids = Array.from(new Set((payload?.report_item_ids || []).map((x:any)=>+x || 0).filter(Boolean))) as number[];
    if (!billId) throw new Error('Bill is required for barcode generation.');
    if (!ids.length) throw new Error('Select one specimen/collection group to generate barcode.');
    this.assertCollectionUnlockedForReportItems(ids, 'Barcode generation');
    const specimenTypeId = +payload?.specimen_type_id || 0;
    const specimenName = String(payload?.specimen_name || '').trim();
    const collectionType = String(payload?.collection_type || payload?.sample_type || 'Random').trim() || 'Random';
    const collectionDateTime = String(payload?.collection_datetime || this.nowIst()).replace('T',' ').slice(0,16);
    const collectTiming = String(payload?.collect_timing || 'NOW').toUpperCase() === 'LATER' ? 'LATER' : 'NOW';
    const expectedCollectAt = String(payload?.expected_collect_at || '').trim();
    const now = this.nowIst();
    const placeholders = ids.map(()=>'?').join(',');
    const rows = this.db.prepare(`SELECT ri.id,ri.test_name,COALESCE(ri.specimen_id,'') specimen_id,COALESCE(ri.specimen_type_id,0) specimen_type_id,COALESCE(ri.specimen_name,'') specimen_name
      FROM reports r JOIN report_items ri ON ri.report_id=r.id
      WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.id IN (${placeholders}) AND ri.test_id IS NOT NULL AND COALESCE(ri.selected_for_reporting,1)=1`).all(billId, ...ids) as any[];
    if (rows.length !== ids.length) throw new Error('Some selected barcode items are no longer active. Refresh and try again.');
    const already = rows.filter(r=>String(r.specimen_id || '').trim());
    if (already.length) throw new Error('Selected item already has a sample ID. Use Reset Barcode before regenerating it.');
    const existingFromItems = this.db.prepare(`SELECT ri.specimen_id FROM reports r JOIN report_items ri ON ri.report_id=r.id
      WHERE r.bill_id=? AND ri.test_id IS NOT NULL AND TRIM(COALESCE(ri.specimen_id,''))<>''
        AND (COALESCE(ri.specimen_type_id,0)=? OR lower(COALESCE(ri.specimen_name,''))=lower(?))
        AND lower(TRIM(COALESCE(ri.collection_type,ri.sample_type,'')))=lower(?)
        AND UPPER(COALESCE(ri.collect_timing,'NOW'))=?
      ORDER BY ri.id LIMIT 1`).get(billId, specimenTypeId, specimenName, collectionType, collectTiming) as any;
    const existingFromCollection = this.db.prepare(`SELECT specimen_id FROM specimen_collections
      WHERE bill_id=? AND TRIM(COALESCE(specimen_id,''))<>'' AND COALESCE(status,'') NOT IN ('CANCELLED','REJECTED')
        AND (COALESCE(specimen_type_id,0)=? OR lower(COALESCE(specimen_name,''))=lower(?))
        AND lower(TRIM(COALESCE(sample_type,'')))=lower(?)
        AND UPPER(COALESCE(collect_timing,'NOW'))=?
      ORDER BY id LIMIT 1`).get(billId, specimenTypeId, specimenName, collectionType, collectTiming) as any;
    const specimenId = String(existingFromItems?.specimen_id || existingFromCollection?.specimen_id || this.nextSpecimenId(specimenName, collectionDateTime));
    const tx = this.db.transaction(() => {
      this.db.prepare(`UPDATE report_items SET
          collection_status='COLLECTED',
          specimen_id=?, specimen_type_id=?, specimen_name=?, sample_type=?, collection_type=?, collection_datetime=?, collect_timing=?, expected_collect_at=?, barcode_generated_at=?,
          sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE id IN (${placeholders})`).run(specimenId, specimenTypeId || null, specimenName, specimenName, collectionType, collectionDateTime, collectTiming, expectedCollectAt, now, `Barcode generated: ${specimenId} / ${collectionType} / ${collectionDateTime}`, ...ids);
      this.audit('barcode.generate', `Bill ${billId}: ${specimenId}: ${ids.length} item(s): ${collectionType} ${collectionDateTime}`);
      return { specimen_id: specimenId, updated: ids.length };
    });
    return tx();
  }

  resetBarcodeForBill(payload: any) {
    this.ensureCollectionSchema();
    const billId = +payload?.bill_id || 0;
    const ids = Array.from(new Set((payload?.report_item_ids || []).map((x:any)=>+x || 0).filter(Boolean))) as number[];
    if (!billId) throw new Error('Bill is required for barcode reset.');
    let targetIds = ids;
    if (!targetIds.length) {
      targetIds = (this.db.prepare(`SELECT ri.id FROM reports r JOIN report_items ri ON ri.report_id=r.id
        WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.test_id IS NOT NULL AND TRIM(COALESCE(ri.specimen_id,''))<>''`).all(billId) as any[]).map(x=>+x.id).filter(Boolean);
    }
    if (!targetIds.length) throw new Error('No barcode generated to reset.');
    this.assertCollectionUnlockedForReportItems(targetIds, 'Barcode reset');
    const placeholders = targetIds.map(()=>'?').join(',');
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      this.db.prepare(`UPDATE report_items SET
          collection_status='PENDING', specimen_id=NULL, specimen_type_id=NULL, specimen_name=NULL, sample_type=NULL, collection_type=NULL, collection_datetime=NULL, collect_timing='NOW', expected_collect_at=NULL, barcode_generated_at=NULL,
          collection_mode=NULL, internal_check_required=0, internal_check_status='NOT_REQUIRED', final_result_source='MANUAL', sample_priority='ROUTINE',
          sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE id IN (${placeholders})`).run(`Barcode reset ${now}`, ...targetIds);
      this.audit('barcode.reset', `Bill ${billId}: ${targetIds.length} item(s)`);
      return { reset: targetIds.length };
    });
    return tx();
  }

  listCollectionPending(accepted = false) {
    if (this.isQuickReportingEnabled()) return [];
    this.ensureCollectionSchema();
    const requestStatus = accepted ? 'ACCEPTED' : 'REQUEST_PENDING';
    const bills = this.db.prepare(`SELECT b.id,b.bill_no,b.bill_date,p.title patient_title,p.name patient_name,p.mobile,p.patient_no,p.age,p.gender,c.name consultant_name
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id
      WHERE b.status <> 'CANCELLED' ORDER BY b.id DESC LIMIT 500`).all() as any[];
    const out:any[] = [];
    for (const b of bills) {
      this.ensureReportForBill(+b.id);
      this.pruneDeletedBillPendingRequestItems(+b.id);
      const row = this.db.prepare(`SELECT COUNT(*) c, SUM(CASE WHEN COALESCE(ri.sample_remarks,'') LIKE '%Report rejected for recollection%' THEN 1 ELSE 0 END) recollection_count FROM reports r JOIN report_items ri ON ri.report_id=r.id
        WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.test_id IS NOT NULL AND COALESCE(ri.collection_status,'PENDING')='PENDING'
          AND COALESCE(ri.collection_request_status,'REQUEST_PENDING')=?
          AND NOT EXISTS (
            SELECT 1 FROM specimen_collection_tests dsct
            JOIN specimen_collections dsc ON dsc.id=dsct.collection_id
            LEFT JOIN report_items dri ON dri.id=dsct.report_item_id
            WHERE dsc.bill_id=r.bill_id
              AND COALESCE(dsc.status,'') NOT IN ('CANCELLED','REJECTED','RECOLLECT_REQUESTED','RECHECK_REJECTED','RECHECK_REVERTED','RECHECK_CANCELLED')
              AND COALESCE(dri.test_id, dsct.test_id)=ri.test_id
          )`).get(b.id, requestStatus) as any;
      if ((+row?.c || 0) > 0) {
        const total = this.db.prepare(`SELECT COUNT(*) c FROM reports r JOIN report_items ri ON ri.report_id=r.id
          WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.test_id IS NOT NULL AND COALESCE(ri.selected_for_reporting,1)=1 AND COALESCE(ri.collection_request_status,'REQUEST_PENDING')=?`).get(b.id, requestStatus) as any;
        const pendingRows = this.db.prepare(`SELECT ri.id report_item_id, ri.test_name, COALESCE(ri.sample_type,'') sample_type, COALESCE(ri.sample_remarks,'') sample_remarks,
            COALESCE(t.collection_rule,'NORMAL') collection_rule, COALESCE(t.collection_gap_minutes,120) collection_gap_minutes,
            COALESCE(t.collection_dependency,'NONE') collection_dependency, COALESCE(t.collection_instruction,'') collection_instruction
          FROM reports r JOIN report_items ri ON ri.report_id=r.id LEFT JOIN tests t ON t.id=ri.test_id
          WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.test_id IS NOT NULL AND COALESCE(ri.collection_status,'PENDING')='PENDING'
          AND COALESCE(ri.collection_request_status,'REQUEST_PENDING')=?
          AND NOT EXISTS (
            SELECT 1 FROM specimen_collection_tests dsct
            JOIN specimen_collections dsc ON dsc.id=dsct.collection_id
            LEFT JOIN report_items dri ON dri.id=dsct.report_item_id
            WHERE dsc.bill_id=r.bill_id
              AND COALESCE(dsc.status,'') NOT IN ('CANCELLED','REJECTED','RECOLLECT_REQUESTED','RECHECK_REJECTED','RECHECK_REVERTED','RECHECK_CANCELLED')
              AND COALESCE(dri.test_id, dsct.test_id)=ri.test_id
          )
          ORDER BY CASE WHEN COALESCE(t.collection_rule,'NORMAL')<>'NORMAL' THEN 0 ELSE 1 END, ri.priority, ri.test_name`).all(b.id, requestStatus) as any[];
        const picked = pendingRows[0] || {};
        const previous = this.db.prepare(`SELECT sc.id, sc.specimen_id, sc.specimen_name, COALESCE(sc.sample_type,'') sample_type,
            COALESCE(sc.collect_timing,'NOW') collect_timing, COALESCE(sc.expected_collect_at,'') expected_collect_at, sc.collected_at,
            GROUP_CONCAT(COALESCE(sct.test_name,''), ', ') test_names
          FROM specimen_collections sc LEFT JOIN specimen_collection_tests sct ON sct.collection_id=sc.id
          WHERE sc.bill_id=? AND COALESCE(sc.status,'') NOT IN ('CANCELLED','REJECTED')
          GROUP BY sc.id ORDER BY datetime(sc.collected_at) DESC LIMIT 1`).get(b.id) as any;
        const previousSame = picked?.sample_type ? this.db.prepare(`SELECT COUNT(*) c FROM specimen_collections sc
          WHERE sc.bill_id=? AND COALESCE(sc.status,'') NOT IN ('CANCELLED','REJECTED') AND lower(COALESCE(sc.sample_type,''))=lower(?)`).get(b.id, picked.sample_type) as any : { c:0 };
        out.push({
          ...b,
          pending_count:+row.c,
          recollection_count:+row.recollection_count || 0,
          total_parameter_count:+total?.c || +row.c || 0,
          pending_test_name:picked?.test_name || '',
          pending_sample_type:picked?.sample_type || '',
          pending_collection_rule:picked?.collection_rule || 'NORMAL',
          pending_collection_gap_minutes:+picked?.collection_gap_minutes || 0,
          pending_collection_dependency:picked?.collection_dependency || 'NONE',
          pending_collection_instruction:picked?.collection_instruction || picked?.sample_remarks || '',
          previous_collected_at:previous?.collected_at || '',
          previous_sample_type:previous?.sample_type || '',
          previous_specimen_name:previous?.specimen_name || '',
          previous_specimen_id:previous?.specimen_id || '',
          previous_test_names:previous?.test_names || '',
          previous_same_sample_collected_count:+previousSame?.c || 0
        });
      }
    }
    return out;
  }



  listAcceptedCollectionPending() {
    return this.listCollectionPending(true);
  }

  acceptCollectionRequest(billId: number) {
    if (this.isQuickReportingEnabled()) throw new Error('Collection workflow is disabled while Quick Reporting is enabled.');
    this.ensureCollectionSchema();
    this.ensureReportForBill(billId);
    this.pruneDeletedBillPendingRequestItems(billId);
    const result = this.db.prepare(`UPDATE report_items
      SET collection_request_status='ACCEPTED'
      WHERE id IN (
        SELECT ri.id
        FROM reports r JOIN report_items ri ON ri.report_id=r.id
        WHERE r.bill_id=?
          AND COALESCE(r.report_scope,'COLLECTION')='STAGING'
          AND ri.test_id IS NOT NULL
          AND COALESCE(ri.collection_status,'PENDING')='PENDING'
          AND COALESCE(ri.collection_request_status,'REQUEST_PENDING')='REQUEST_PENDING'
          AND NOT EXISTS (
            SELECT 1 FROM specimen_collection_tests sct
            JOIN specimen_collections sc ON sc.id=sct.collection_id
            LEFT JOIN report_items cri ON cri.id=sct.report_item_id
            WHERE sc.bill_id=r.bill_id
              AND COALESCE(sc.status,'') NOT IN ('CANCELLED','REJECTED','RECOLLECT_REQUESTED','RECHECK_REJECTED','RECHECK_REVERTED','RECHECK_CANCELLED')
              AND COALESCE(cri.test_id, sct.test_id)=ri.test_id
          )
      )`).run(billId);
    this.audit('collection.request.accepted', `Bill ${billId}: accepted ${result.changes || 0} test request(s) for collection.`);
    return { accepted: result.changes || 0 };
  }

  cancelAcceptedCollectionRequest(billId: number) {
    if (this.isQuickReportingEnabled()) throw new Error('Collection workflow is disabled while Quick Reporting is enabled.');
    this.ensureCollectionSchema();
    this.ensureReportForBill(billId);
    this.pruneDeletedBillPendingRequestItems(billId);

    const activeCollection = this.db.prepare(`SELECT COUNT(*) c
      FROM specimen_collections sc
      WHERE sc.bill_id=?
        AND COALESCE(sc.status,'') NOT IN ('CANCELLED','REJECTED','RECOLLECT_REQUESTED','RECHECK_REJECTED','RECHECK_REVERTED','RECHECK_CANCELLED')`).get(billId) as any;
    if ((+activeCollection?.c || 0) > 0) {
      throw new Error('Cannot cancel collection because at least one item/specimen is already collected.');
    }

    const result = this.db.prepare(`UPDATE report_items
      SET collection_request_status='REQUEST_PENDING'
      WHERE id IN (
        SELECT ri.id
        FROM reports r JOIN report_items ri ON ri.report_id=r.id
        WHERE r.bill_id=?
          AND COALESCE(r.report_scope,'COLLECTION')='STAGING'
          AND ri.test_id IS NOT NULL
          AND COALESCE(ri.collection_status,'PENDING')='PENDING'
          AND COALESCE(ri.collection_request_status,'REQUEST_PENDING')='ACCEPTED'
          AND NOT EXISTS (SELECT 1 FROM specimen_collection_tests sct WHERE sct.report_item_id=ri.id)
      )`).run(billId);
    this.audit('collection.request.cancelled', `Bill ${billId}: moved ${result.changes || 0} accepted collection request item(s) back to pending requests.`);
    return { cancelled: result.changes || 0 };
  }

  protected pruneDeletedBillPendingRequestItems(billId: number) {
    this.ensureCollectionSchema();
    const report = this.db.prepare("SELECT id FROM reports WHERE bill_id=? AND COALESCE(report_scope,'COLLECTION')='STAGING' ORDER BY id LIMIT 1").get(billId) as any;
    const reportId = +report?.id || 0;
    if (!reportId) return;
    this.db.prepare(`DELETE FROM report_items
      WHERE report_id=?
        AND test_id IS NOT NULL
        AND COALESCE(collection_status,'PENDING')='PENDING'
        AND NOT EXISTS (SELECT 1 FROM specimen_collection_tests sct WHERE sct.report_item_id=report_items.id)
        AND NOT EXISTS (
          SELECT 1 FROM bill_items bi
          WHERE bi.bill_id=?
            AND (
              (UPPER(COALESCE(bi.item_type,''))='TEST' AND bi.item_id=report_items.test_id)
              OR (UPPER(COALESCE(bi.item_type,''))='PROFILE' AND bi.item_id=COALESCE(report_items.source_profile_id,0))
            )
        )`).run(reportId, billId);
  }
  getCollectionBill(billId: number) {
    this.ensureCollectionSchema();
    this.ensureReportForBill(billId);
    this.pruneDeletedBillPendingRequestItems(billId);
    const bill = this.db.prepare(`SELECT b.id,b.bill_no,b.bill_date,p.title patient_title,p.name patient_name,p.mobile,c.name consultant_name
      FROM bills b JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE b.id=?`).get(billId) as any;
    if (!bill) return null;
    const rows = this.db.prepare(`SELECT ri.id report_item_id, ri.test_id, ri.test_name, ri.department_name, ri.source_profile_id, ri.source_profile_name,
        COALESCE(t.collection_rule,'NORMAL') collection_rule, COALESCE(t.fasting_hours,8) fasting_hours,
        COALESCE(t.collection_gap_minutes,120) collection_gap_minutes, COALESCE(t.collection_dependency,'NONE') collection_dependency,
        COALESCE(t.same_specimen_allowed,1) same_specimen_allowed, COALESCE(t.collection_instruction,'') collection_instruction
      FROM reports r JOIN report_items ri ON ri.report_id=r.id LEFT JOIN tests t ON t.id=ri.test_id
      WHERE r.bill_id=? AND COALESCE(r.report_scope,'COLLECTION')='STAGING' AND ri.test_id IS NOT NULL AND COALESCE(ri.collection_status,'PENDING')='PENDING'
          AND COALESCE(ri.collection_request_status,'REQUEST_PENDING')='ACCEPTED'
          AND NOT EXISTS (
            SELECT 1 FROM specimen_collection_tests dsct
            JOIN specimen_collections dsc ON dsc.id=dsct.collection_id
            LEFT JOIN report_items dri ON dri.id=dsct.report_item_id
            WHERE dsc.bill_id=r.bill_id
              AND COALESCE(dsc.status,'') NOT IN ('CANCELLED','REJECTED','RECOLLECT_REQUESTED','RECHECK_REJECTED','RECHECK_REVERTED','RECHECK_CANCELLED')
              AND COALESCE(dri.test_id, dsct.test_id)=ri.test_id
          )
      ORDER BY ri.priority, ri.test_name`).all(billId) as any[];
    const options = this.db.prepare(`SELECT m.test_id,s.id,s.name,s.code,m.is_default,m.display_order
      FROM test_specimen_mappings m JOIN specimen_types s ON s.id=m.specimen_type_id
      WHERE s.is_active=1 ORDER BY m.display_order,s.name`).all() as any[];
    const fallback = this.db.prepare(`SELECT id,name,code,0 is_default,1000 display_order FROM specimen_types WHERE is_active=1 ORDER BY name LIMIT 1`).get() as any;
    const tests = rows.map(r => {
      let opts = options.filter(o => +o.test_id === +r.test_id);
      if (!opts.length && fallback?.id) opts = [fallback];
      const def = opts.find(o => +o.is_default === 1) || opts[0] || null;
      return { ...r, specimen_options: opts, default_specimen_type_id:def?.id || 0, default_specimen_name:def?.name || '' };
    });
    return { bill, tests };
  }


  protected collectionLockedRowsForReportItems(reportItemIds: number[]) {
    const ids = Array.from(new Set((reportItemIds || []).map(x => +x || 0).filter(Boolean)));
    if (!ids.length) return [] as any[];
    const placeholders = ids.map(() => '?').join(',');

    // Collection/rejection must be locked only after real report entry starts.
    // Outsource logistics like vendor pending, dispatched, received or PDF uploaded
    // are not final lab results by themselves and must remain rejectable.
    return this.db.prepare(`SELECT ri.id report_item_id, ri.test_name, COALESCE(ri.result_status,'PENDING') result_status,
        COALESCE(ri.final_result_source,'MANUAL') final_result_source,
        COALESCE(ri.vendor_report_status,'') vendor_report_status,
        COALESCE(ri.collection_status,'PENDING') collection_status,
        COALESCE(ri.result_value,'') result_value,
        COALESCE(ri.outsource_result_value,'') outsource_result_value,
        COALESCE(ri.internal_check_value,'') internal_check_value,
        COALESCE(r.status,'DRAFT') report_status, b.bill_no
      FROM report_items ri
      JOIN reports r ON r.id=ri.report_id
      JOIN bills b ON b.id=r.bill_id
      WHERE ri.id IN (${placeholders})
        AND (
          TRIM(COALESCE(ri.result_value,'')) NOT IN ('','See attached vendor report')
          OR TRIM(COALESCE(ri.outsource_result_value,''))<>''
          OR TRIM(COALESCE(ri.internal_check_value,''))<>''
        )
        AND (
          COALESCE(ri.result_status,'PENDING') IN ('ENTERED','APPROVED')
          OR COALESCE(r.status,'DRAFT') IN ('TYPED','WAITING_APPROVAL','PENDING_APPROVAL','APPROVED')
        )`).all(...ids) as any[];
  }

  protected assertCollectionUnlockedForReportItems(reportItemIds: number[], actionLabel: string) {
    const locked = this.collectionLockedRowsForReportItems(reportItemIds);
    if (!locked.length) return;
    const names = locked.slice(0, 5).map((x:any) => x.test_name || ('Item ' + x.report_item_id)).join(', ');
    const more = locked.length > 5 ? ` +${locked.length - 5} more` : '';
    throw new Error(`${actionLabel} blocked. Result already entered/approved for: ${names}${more}. Reopen/correct the report workflow first; Collection cannot be changed for entered or approved tests.`);
  }

  protected reportItemIdsForCollection(collectionId: number) {
    return (this.db.prepare('SELECT report_item_id FROM specimen_collection_tests WHERE collection_id=?').all(collectionId) as any[])
      .map(x => +x.report_item_id).filter(Boolean);
  }

  protected collectionRowModeSql() {
    // For Collection tabs, classify rows by each collected test/workflow, not by the physical specimen row.
    // sct.collection_mode survives pending-report removal, while ri can be deleted/unlinked.
    return "COALESCE(NULLIF(TRIM(sct.collection_mode),''), NULLIF(TRIM(ri.collection_mode),''), NULLIF(TRIM(sc.collection_mode),''), 'INHOUSE')";
  }


  protected createPendingReportForCollectionSegment(billId:number, collectionId:number, workflowKey:string, vendorId:number|null, sourceReportItemIds:number[], title:string) {
    this.ensureMultiReportSchema();
    const ids = Array.from(new Set((sourceReportItemIds || []).map(x=>+x).filter(Boolean)));
    if (!billId || !collectionId || !ids.length) return 0;
    const now = this.nowIst();
    const reportId = Number(this.db.prepare(`INSERT INTO reports(bill_id,status,created_at,updated_at,report_scope,source_collection_id,workflow_key,queue_vendor_id,report_title)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(billId, 'DRAFT', now, now, 'COLLECTION', collectionId, workflowKey, vendorId || null, title || workflowKey).lastInsertRowid);
    const sourceRows = this.db.prepare(`SELECT * FROM report_items WHERE id IN (${ids.map(()=>'?').join(',')}) ORDER BY COALESCE(group_order_override, priority, 0), COALESCE(report_order_override, priority, 0), id`).all(...ids) as any[];
    const insertHeading = this.db.prepare(`INSERT INTO report_items(report_id,test_id,test_name,department_name,side_header,unit,normal_range,method,priority,highlight_parameter,heading_kind,source_profile_id,source_profile_name,selected_for_reporting,collection_status,result_status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insertItem = this.db.prepare(`INSERT INTO report_items(report_id,test_id,test_name,department_name,side_header,result_value,unit,normal_range,method,priority,highlight_parameter,heading_kind,source_profile_id,source_profile_name,flag_status,is_critical,critical_message,formula_status,result_status,selected_for_reporting,report_order_override,group_order_override,recheck_mode,recheck_status,sample_priority,source_report_item_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const newIds = new Map<number, number>();
    const insertedHeadings = new Set<string>();
    for (const src of sourceRows) {
      const profileName = String(src.source_profile_name || '').trim();
      const profileId = +(src.source_profile_id || 0) || null;
      const headingKey = profileName ? `${profileId || 0}|${profileName}` : '';
      if (headingKey && !insertedHeadings.has(headingKey)) {
        insertedHeadings.add(headingKey);
        insertHeading.run(reportId, null, profileName, '', '', '', '', '', +(src.group_order_override || src.priority || 0) - 0.01, 0, 'PROFILE', profileId, profileName, 1, 'PENDING', 'PENDING');
      }
      const info = insertItem.run(reportId, src.test_id || null, src.test_name || '', src.department_name || '', src.side_header || '', '', src.unit || '', src.normal_range || '', src.method || '', +(src.priority || 0), +(src.highlight_parameter || 0), '', src.source_profile_id || null, src.source_profile_name || '', '', 0, '', '', 'PENDING', 1, src.report_order_override ?? null, src.group_order_override ?? null, 'NONE', 'NONE', src.sample_priority || 'ROUTINE', +src.id || null);
      newIds.set(+src.id, Number(info.lastInsertRowid));
    }
    return { reportId, newIds } as any;
  }

  protected resetSourceReportItemsForCollection(collectionId:number, reason:string) {
    const id = +collectionId || 0;
    if (!id) return 0;
    const rows = this.db.prepare(`SELECT sct.id sct_id, sct.test_id, sct.source_report_item_id sct_source_id,
        ri.source_report_item_id ri_source_id, ri.id workflow_report_item_id,
        sc.bill_id, sc.specimen_id, sc.specimen_name, sc.sample_type
      FROM specimen_collection_tests sct
      JOIN specimen_collections sc ON sc.id=sct.collection_id
      LEFT JOIN report_items ri ON ri.id=sct.report_item_id
      WHERE sct.collection_id=?`).all(id) as any[];
    const sourceIds = new Set<number>();
    for (const row of rows) {
      const direct = +(row.sct_source_id || row.ri_source_id || 0);
      if (direct) { sourceIds.add(direct); continue; }
      // Fallback for older rows created before source_report_item_id existed.
      const fallback = this.db.prepare(`SELECT ri.id FROM reports r JOIN report_items ri ON ri.report_id=r.id
        WHERE r.bill_id=? AND ri.test_id=? AND COALESCE(r.report_scope,'')<>'COLLECTION'
          AND (COALESCE(ri.specimen_id,'')='' OR COALESCE(ri.specimen_id,'')=?)
        ORDER BY ri.id LIMIT 1`).get(row.bill_id, row.test_id, row.specimen_id || '') as any;
      if (+fallback?.id) sourceIds.add(+fallback.id);
    }
    const ids = Array.from(sourceIds).filter(Boolean);
    if (!ids.length) return 0;
    const placeholders = ids.map(()=>'?').join(',');
    this.db.prepare(`UPDATE report_items SET
        collection_status='PENDING',
        result_status=CASE WHEN COALESCE(result_status,'PENDING') IN ('PENDING','') THEN 'PENDING' ELSE result_status END,
        specimen_id=NULL,
        specimen_type_id=NULL,
        specimen_name=NULL,
        sample_type=NULL,
        sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?),
        collection_mode=NULL,
        internal_check_required=0,
        internal_check_status='NOT_REQUIRED',
        outsource_result_value=NULL,
        internal_check_value=NULL,
        internal_check_remarks=NULL,
        final_result_source='MANUAL',
        sample_priority='ROUTINE'
      WHERE id IN (${placeholders})`).run(reason || 'Collection reversed to pending', ...ids);
    this.audit('collection.source_items.pending', `${collectionId}:${ids.length}:${reason || ''}`);
    return ids.length;
  }

  protected deletePendingReportsForCollection(collectionId:number, reason:string) {
    const id = +collectionId || 0;
    if (!id) return;
    const linked = this.db.prepare(`SELECT DISTINCT ri.report_id, ri.id report_item_id
      FROM specimen_collection_tests sct
      JOIN report_items ri ON ri.id=sct.report_item_id
      JOIN reports r ON r.id=ri.report_id
      WHERE sct.collection_id=? AND COALESCE(r.report_scope,'COLLECTION')='COLLECTION'`).all(id) as any[];
    const byReport = new Map<number, number[]>();
    for (const x of linked) {
      const rid = +x.report_id || 0;
      const iid = +x.report_item_id || 0;
      if (!rid || !iid) continue;
      if (!byReport.has(rid)) byReport.set(rid, []);
      byReport.get(rid)!.push(iid);
    }
    for (const [reportId, itemIds] of byReport.entries()) {
      const stat = this.db.prepare(`SELECT r.id,r.status,
          SUM(CASE WHEN ri.test_id IS NOT NULL THEN 1 ELSE 0 END) item_count,
          SUM(CASE WHEN ri.test_id IS NOT NULL AND (COALESCE(ri.result_status,'PENDING')<>'PENDING' OR TRIM(COALESCE(ri.result_value,''))<>'') THEN 1 ELSE 0 END) touched_count
        FROM reports r LEFT JOIN report_items ri ON ri.report_id=r.id
        WHERE r.id=? GROUP BY r.id`).get(reportId) as any;
      if (!stat) continue;
      const status = String(stat.status || 'DRAFT').toUpperCase();
      const untouched = (+stat.touched_count || 0) === 0 && ['DRAFT','PENDING'].includes(status);
      if (!untouched) continue;
      const placeholders = itemIds.map(()=>'?').join(',');
      // Important: specimen_collection_tests has an FK to report_items.
      // Unlink the collection rows first, then delete the untouched pending report items.
      this.db.prepare(`UPDATE specimen_collection_tests SET report_item_id=NULL WHERE collection_id=? AND report_item_id IN (${placeholders})`).run(collectionId, ...itemIds);
      this.db.prepare(`DELETE FROM report_items WHERE id IN (${placeholders})`).run(...itemIds);
      // Remove profile headings that no longer have any real test item below them in this report.
      this.db.prepare(`DELETE FROM report_items
        WHERE report_id=? AND COALESCE(heading_kind,'')='PROFILE'
          AND NOT EXISTS (
            SELECT 1 FROM report_items child
            WHERE child.report_id=report_items.report_id
              AND child.test_id IS NOT NULL
              AND COALESCE(child.source_profile_id,0)=COALESCE(report_items.source_profile_id,0)
              AND COALESCE(child.source_profile_name,'')=COALESCE(report_items.source_profile_name,'')
          )`).run(reportId);
      const remaining = this.db.prepare(`SELECT COUNT(*) cnt FROM report_items WHERE report_id=? AND test_id IS NOT NULL`).get(reportId) as any;
      if ((+remaining?.cnt || 0) === 0) {
        this.db.prepare('DELETE FROM report_items WHERE report_id=?').run(reportId);
        this.db.prepare('DELETE FROM reports WHERE id=?').run(reportId);
        this.audit('report.pending.delete.collection', `${reportId}:${collectionId}:${reason}`);
      } else {
        this.db.prepare('UPDATE reports SET updated_at=? WHERE id=?').run(this.nowIst(), reportId);
        this.audit('report.pending.items.delete.collection', `${reportId}:${collectionId}:${itemIds.length}:${reason}`);
      }
    }
  }

  saveCollection(payload: any) {
    this.ensureCollectionSchema();
    this.ensureMultiReportSchema();
    const billId = +payload.bill_id || 0;
    if (!billId) throw new Error('Bill is required for collection.');
    const groups = Array.isArray(payload.groups) ? payload.groups : [];
    if (!groups.length) throw new Error('No specimen groups selected.');
    const selectedIds = groups.flatMap((g:any) => Array.isArray(g.tests) ? g.tests.map((t:any) => +t.report_item_id || 0) : []).filter(Boolean);
    this.assertCollectionUnlockedForReportItems(selectedIds, 'Collection save');
    const tx = this.db.transaction(() => {
      const created:any[] = [];
      const reportSegments = new Map<string, any>();
      const now = this.nowIst();
      const insertTest = this.db.prepare('INSERT INTO specimen_collection_tests(collection_id,report_item_id,test_id,test_name,source_report_item_id,collection_mode,internal_check_required,outsource_vendor_id) VALUES(?,?,?,?,?,?,?,?)');
      const updateRi = this.db.prepare(`UPDATE report_items SET collection_status=?, specimen_id=?, specimen_type_id=?, specimen_name=?, sample_type=?, sample_remarks=?, collection_mode=?, internal_check_required=?, internal_check_status=?, final_result_source=?, sample_priority=? WHERE id=?`);

      const testMode = (t:any) => String(t?.collection_mode || t?.mode || 'INHOUSE').toUpperCase();
      const isTestOutsource = (t:any) => testMode(t) === 'OUTSOURCE' || testMode(t) === 'BOTH';
      const isTestInternal = (t:any) => testMode(t) === 'BOTH' || t?.internal_check_required === true || +(t?.internal_check_required || 0) === 1;

      // First create the physical specimen/barcode collection rows exactly as Collection UI grouped them.
      // Then create reports from report workflow groups across the whole save session, not per specimen.
      // Example: Serum + Urine, both FASTING + INHOUSE in the same collection save => one pending report.
      for (const g of groups) {
        const specimenName = String(g.specimen_name || 'Specimen');
        const tests = Array.isArray(g.tests) ? g.tests : [];
        const hasOutsource = tests.some(isTestOutsource);
        const internalCheckRequired = tests.some(isTestInternal);
        const physicalMode = hasOutsource ? 'OUTSOURCE' : 'INHOUSE';
        const status = physicalMode === 'OUTSOURCE' ? 'OUTSOURCE_READY' : 'COLLECTED';
        const internalCheckStatus = internalCheckRequired ? 'PENDING' : 'NOT_REQUIRED';
        const outsourceVendorId = physicalMode === 'OUTSOURCE' ? (+(tests.find(isTestOutsource)?.outsource_vendor_id || g.outsource_vendor_id) || 0) : null;
        const missingVendor = tests.find((t:any) => isTestOutsource(t) && !(+t.outsource_vendor_id || +g.outsource_vendor_id));
        if (missingVendor) throw new Error(`Outsource vendor is required for ${missingVendor.test_name || 'outsourced test'}.`);
        const samplePriority = String(g.sample_priority || 'ROUTINE').toUpperCase();
        const dispatchStatus = physicalMode === 'OUTSOURCE' ? 'READY' : 'NOT_REQUIRED';
        const specimenId = this.nextSpecimenId(specimenName, now);
        const info = this.db.prepare(`INSERT INTO specimen_collections(bill_id,specimen_id,specimen_type_id,specimen_name,sample_type,collection_mode,outsource_vendor_id,sample_priority,dispatch_status,status,collect_timing,expected_collect_at,remarks,internal_check_required,internal_check_status,collected_at,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(billId, specimenId, +g.specimen_type_id || null, specimenName, g.sample_type || 'Random', physicalMode, outsourceVendorId, samplePriority, dispatchStatus, status, g.collect_timing || 'NOW', g.expected_collect_at || '', g.remarks || '', internalCheckRequired ? 1 : 0, internalCheckStatus, now, now, now);
        const collectionId = Number(info.lastInsertRowid);
        created.push({ id: collectionId, specimen_id: specimenId });

        for (const t of tests) {
          const perTestMode = isTestOutsource(t) ? 'OUTSOURCE' : 'INHOUSE';
          const vendorId = perTestMode === 'OUTSOURCE' ? (+(t.outsource_vendor_id || g.outsource_vendor_id) || 0) : 0;
          // Report grouping intentionally ignores specimen/container. The physical collection can have
          // many specimen rows, but reporting is one work item per workflow/vendor/timing for the save.
          const timingKey = String(g.collect_timing || 'NOW').toUpperCase();
          const expectedKey = timingKey === 'LATER' ? String(g.expected_collect_at || '') : '';
          // Report grouping must NOT include specimen/sample type. Different physical specimens
          // collected in the same save/session and same workflow must share one report header.
          // Specimen id/type stays on each report item for barcode/integration traceability.
          const key = `${perTestMode}|${vendorId}|${timingKey}|${expectedKey}`;
          if (!reportSegments.has(key)) {
            reportSegments.set(key, {
              workflow: perTestMode,
              vendorId,
              timingKey,
              expectedKey,
              sampleType: g.sample_type || 'Random',
              collectionIds: [],
              tests: []
            });
          }
          const seg = reportSegments.get(key);
          if (!seg.collectionIds.includes(collectionId)) seg.collectionIds.push(collectionId);
          seg.tests.push({
            ...t,
            collectionId,
            specimenId,
            specimenName,
            specimenTypeId: +g.specimen_type_id || null,
            sampleType: g.sample_type || 'Random',
            remarks: g.remarks || '',
            samplePriority: String(t.sample_priority || samplePriority || 'ROUTINE').toUpperCase(),
            internalRequired: isTestInternal(t)
          });
        }
      }

      // Create one pending report per report segment across the entire collection save session.
      for (const seg of reportSegments.values()) {
        const specimenCount = new Set(seg.tests.map((t:any)=>t.collectionId)).size;
        const sampleTypes = Array.from(new Set(seg.tests.map((t:any)=>String(t.sampleType || '').trim()).filter(Boolean)));
        const titleSample = sampleTypes.length === 1 ? sampleTypes[0] : 'Multiple specimens';
        const title = `${titleSample || 'Sample'} · ${seg.workflow === 'OUTSOURCE' ? 'Outsource' : 'In-house'}${specimenCount > 1 ? ` · ${specimenCount} specimens` : ''}`;
        const sourceIds = seg.tests.map((t:any)=>+t.report_item_id);
        const primaryCollectionId = +seg.collectionIds[0] || +created[0]?.id || 0;
        const made:any = this.createPendingReportForCollectionSegment(billId, primaryCollectionId, seg.workflow, seg.vendorId || null, sourceIds, title);
        for (const t of seg.tests) {
          const newReportItemId = made?.newIds?.get(+t.report_item_id) || 0;
          insertTest.run(+t.collectionId, newReportItemId || null, +t.test_id || null, t.test_name || '', +t.report_item_id || null, seg.workflow, t.internalRequired ? 1 : 0, seg.vendorId || null);
          const perTestStatus = seg.workflow === 'OUTSOURCE' ? 'OUTSOURCE_READY' : 'COLLECTED';
          const perTestInternalStatus = t.internalRequired ? 'PENDING' : 'NOT_REQUIRED';
          if (newReportItemId) {
            updateRi.run(perTestStatus, t.specimenId, t.specimenTypeId, t.specimenName, t.sampleType, t.remarks, seg.workflow, t.internalRequired ? 1 : 0, perTestInternalStatus, seg.workflow === 'OUTSOURCE' ? 'OUTSOURCE' : 'MANUAL', t.samplePriority, newReportItemId);
          }
          if (+t.report_item_id) {
            updateRi.run('COLLECTED', t.specimenId, t.specimenTypeId, t.specimenName, t.sampleType, t.remarks, seg.workflow, t.internalRequired ? 1 : 0, perTestInternalStatus, seg.workflow === 'OUTSOURCE' ? 'OUTSOURCE' : 'MANUAL', t.samplePriority, +t.report_item_id);
          }
        }
      }

      this.audit('collection.save', JSON.stringify(created.map(c => c.specimen_id)));
      created.forEach(c => this.audit('collection.dispatch.ready', `${c.specimen_id}: grouped pending report(s) created; outsource result entry locked until received`));
      return created;
    });
    return tx();
  }

  listCollections(filters: any = {}) {
    this.ensureCollectionSchema();
    this.assertFilterDateRange(filters?.from, filters?.to);
    const from = filters.from || '1900-01-01';
    const to = filters.to || '2999-12-31';
    return this.db.prepare(`SELECT sc.*,b.bill_no,p.title patient_title,p.name patient_name,p.patient_no,p.age,p.gender,p.mobile,ov.name outsource_vendor_name,
      (SELECT GROUP_CONCAT(id, '||') FROM (SELECT DISTINCT r2.id FROM specimen_collection_tests xsct JOIN report_items xri ON xri.id=xsct.report_item_id JOIN reports r2 ON r2.id=xri.report_id WHERE xsct.collection_id=sc.id AND COALESCE(r2.report_scope,'COLLECTION')='COLLECTION')) report_ids,
      (SELECT r2.id FROM specimen_collection_tests xsct JOIN report_items xri ON xri.id=xsct.report_item_id JOIN reports r2 ON r2.id=xri.report_id WHERE xsct.collection_id=sc.id AND COALESCE(r2.report_scope,'COLLECTION')='COLLECTION' ORDER BY r2.id DESC LIMIT 1) report_id,
      (SELECT CASE
          WHEN COUNT(DISTINCT r2.id)=0 THEN 'DRAFT'
          WHEN SUM(CASE WHEN COALESCE(r2.status,'DRAFT')='APPROVED' THEN 1 ELSE 0 END)=COUNT(DISTINCT r2.id) THEN 'APPROVED'
          WHEN SUM(CASE WHEN COALESCE(r2.status,'DRAFT') IN ('WAITING_APPROVAL','PENDING_APPROVAL') THEN 1 ELSE 0 END)>0 THEN 'WAITING_APPROVAL'
          WHEN SUM(CASE WHEN COALESCE(r2.status,'DRAFT') IN ('TYPED','ENTERED') THEN 1 ELSE 0 END)>0 THEN 'TYPED'
          ELSE 'DRAFT' END
        FROM (SELECT DISTINCT r2.id, r2.status FROM specimen_collection_tests xsct JOIN report_items xri ON xri.id=xsct.report_item_id JOIN reports r2 ON r2.id=xri.report_id WHERE xsct.collection_id=sc.id AND COALESCE(r2.report_scope,'COLLECTION')='COLLECTION') r2) report_status,
      GROUP_CONCAT(COALESCE(sct.test_name,''), '||') test_names,
      COUNT(sct.id) test_count,
      GROUP_CONCAT(CASE WHEN ${this.collectionRowModeSql()}='INHOUSE' THEN COALESCE(sct.test_name,'') END, '||') inhouse_test_names,
      SUM(CASE WHEN ${this.collectionRowModeSql()}='INHOUSE' THEN 1 ELSE 0 END) inhouse_test_count,
      GROUP_CONCAT(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN COALESCE(sct.test_name,'') END, '||') outsource_test_names,
      SUM(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' THEN 1 ELSE 0 END) outsource_test_count,
      GROUP_CONCAT(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' AND COALESCE(ri.internal_check_required,sct.internal_check_required,0)=1 THEN COALESCE(sct.test_name,'') END, '||') internal_check_test_names,
      SUM(CASE WHEN ${this.collectionRowModeSql()}='OUTSOURCE' AND COALESCE(ri.internal_check_required,sct.internal_check_required,0)=1 THEN 1 ELSE 0 END) internal_check_test_count,
      (SELECT COUNT(*) FROM bill_items bi WHERE bi.bill_id=b.id AND bi.item_type IN ('TEST','PROFILE')) billed_test_count,
      COUNT(sct.id) requested_test_count,
      SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='APPROVED' THEN 1 ELSE 0 END) approved_test_count,
      SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='ENTERED' THEN 1 ELSE 0 END) entered_test_count,
      SUM(CASE WHEN COALESCE(ri.result_status,'PENDING')='PENDING' THEN 1 ELSE 0 END) report_pending_test_count
      FROM specimen_collections sc
      JOIN bills b ON b.id=sc.bill_id JOIN patients p ON p.id=b.patient_id
      LEFT JOIN outsource_vendors ov ON ov.id=sc.outsource_vendor_id
      LEFT JOIN specimen_collection_tests sct ON sct.collection_id=sc.id
      LEFT JOIN report_items ri ON ri.id=sct.report_item_id
      WHERE date(sc.collected_at) BETWEEN date(?) AND date(?)
      GROUP BY sc.id ORDER BY sc.id DESC LIMIT 1000`).all(from, to);
  }


  getCollectionReportReference(collectionId: number) {
    this.ensureCollectionSchema();
    const id = +collectionId || 0;
    if (!id) return null;
    return this.db.prepare(`SELECT sc.id collection_id, r.id report_id, r.status report_status
      FROM specimen_collections sc
      JOIN specimen_collection_tests sct ON sct.collection_id=sc.id
      JOIN report_items ri ON ri.id=sct.report_item_id
      JOIN reports r ON r.id=ri.report_id AND COALESCE(r.report_scope,'COLLECTION')='COLLECTION'
      WHERE sc.id=?
      ORDER BY r.id DESC LIMIT 1`).get(id) as any;
  }

  protected recheckCollectionRows(collectionId: number) {
    const rows = this.db.prepare(`SELECT
        sc.id collection_id,
        sc.source_type,
        sc.sample_identification,
        sc.status collection_status,
        sc.dispatch_status,
        sc.remarks collection_remarks,
        sc.parent_collection_id,
        sct.report_item_id child_report_item_id,
        sct.source_report_item_id sct_source_report_item_id,
        ri.report_id child_report_id,
        ri.original_report_item_id,
        ri.source_report_item_id,
        ri.recheck_mode,
        ri.recheck_status,
        ri.result_status,
        ri.is_recheck_item,
        r.parent_report_id,
        r.report_kind,
        r.report_scope
      FROM specimen_collections sc
      LEFT JOIN specimen_collection_tests sct ON sct.collection_id=sc.id
      LEFT JOIN report_items ri ON ri.id=sct.report_item_id
      LEFT JOIN reports r ON r.id=ri.report_id
      WHERE sc.id=?`).all(collectionId) as any[];
    const isRecheck = rows.some((x:any) => {
      const recheckMode = String(x.recheck_mode || '').toUpperCase();
      const recheckStatus = String(x.recheck_status || '').toUpperCase();
      return String(x.source_type || '').toUpperCase() === 'RECHECK' ||
        String(x.sample_identification || '').toUpperCase() === 'RECHECK' ||
        (+x.is_recheck_item || 0) === 1 ||
        String(x.report_kind || '').toUpperCase() === 'RECHECK' ||
        String(x.report_scope || '').toUpperCase() === 'RECHECK' ||
        (!!recheckMode && recheckMode !== 'NONE') ||
        (!!recheckStatus && recheckStatus !== 'NONE');
    });
    return isRecheck ? rows.filter((x:any)=>+x.child_report_item_id) : [];
  }

  protected recomputeReportStatusForActiveItems(reportId: number) {
    const id = +reportId || 0;
    if (!id) return;
    const remaining = this.db.prepare(`SELECT
        SUM(CASE WHEN COALESCE(result_status,'PENDING')='PENDING' OR TRIM(COALESCE(result_value,''))='' THEN 1 ELSE 0 END) pending_count,
        SUM(CASE WHEN COALESCE(result_status,'PENDING')='ENTERED' AND TRIM(COALESCE(result_value,''))<>'' THEN 1 ELSE 0 END) entered_count,
        SUM(CASE WHEN COALESCE(result_status,'PENDING')='APPROVED' AND TRIM(COALESCE(result_value,''))<>'' THEN 1 ELSE 0 END) approved_count,
        COUNT(*) item_count
      FROM report_items
      WHERE report_id=?
        AND test_id IS NOT NULL
        AND COALESCE(selected_for_reporting,1)=1
        AND NOT (COALESCE(excluded_from_approval,0)=1 OR COALESCE(moved_to_recheck_report_id,0)>0)`).get(id) as any;
    const pendingCount = +remaining?.pending_count || 0;
    const enteredCount = +remaining?.entered_count || 0;
    const approvedCount = +remaining?.approved_count || 0;
    const itemCount = +remaining?.item_count || 0;
    const nextStatus = itemCount === 0 ? 'DRAFT' : (pendingCount > 0 ? 'DRAFT' : (enteredCount > 0 ? 'TYPED' : (approvedCount > 0 ? 'APPROVED' : 'DRAFT')));
    this.db.prepare('UPDATE reports SET status=?, updated_at=? WHERE id=?').run(nextStatus, this.nowIst(), id);
  }

  protected rejectRecheckCollectionAndRestoreToReportPending(collectionId: number, reason: string) {
    const rows = this.recheckCollectionRows(collectionId);
    if (!rows.length) return false;
    const locked = rows.find((x:any)=>['APPROVED','FINALIZED'].includes(String(x.result_status || '').toUpperCase()) || ['DONE','APPROVED','FINALIZED'].includes(String(x.recheck_status || '').toUpperCase()));
    if (locked) throw new Error('Completed/approved recheck cannot be rejected from Collection. Use correction/admin flow.');
    const now = this.nowIst();
    const childReportIds = Array.from(new Set(rows.map((x:any)=>+x.child_report_id || 0).filter(Boolean)));
    const parentReportIds = Array.from(new Set(rows.map((x:any)=>+x.parent_report_id || 0).filter(Boolean)));
    const childItemIds = Array.from(new Set(rows.map((x:any)=>+x.child_report_item_id || 0).filter(Boolean)));
    const parentItemIds = Array.from(new Set(rows.map((x:any)=>+x.original_report_item_id || +x.source_report_item_id || +x.sct_source_report_item_id || 0).filter(Boolean)));
    const parentCollectionIds = Array.from(new Set(rows.map((x:any)=>+x.parent_collection_id || 0).filter(Boolean)));
    const tx = this.db.transaction(() => {
      this.db.prepare(`UPDATE specimen_collections SET
          status='REJECTED',
          dispatch_status='REJECTED',
          sample_identification='RECHECK',
          source_type='RECHECK',
          reject_reason=?,
          rejected_at=?,
          updated_at=?,
          remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE id=?`).run(reason || 'Recheck rejected', now, now, 'Recheck outsource rejected - restored to report pending: ' + (reason || 'Rejected'), collectionId);
      if (parentCollectionIds.length) {
        const phc = parentCollectionIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE specimen_collections SET source_type='NORMAL', sample_identification='NORMAL', updated_at=? WHERE id IN (${phc})`).run(now, ...parentCollectionIds);
      }
      if (parentItemIds.length) {
        const ph = parentItemIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE report_items SET
            selected_for_reporting=1,
            excluded_from_approval=0,
            moved_to_recheck_report_id=NULL,
            recheck_child_report_item_id=NULL,
            recheck_mode='NONE',
            recheck_status='NONE',
            recheck_vendor_id=NULL,
            recheck_requested_at=NULL,
            recheck_remarks='',
            result_status='PENDING',
            collection_status=CASE WHEN COALESCE(collection_status,'') IN ('','PENDING','REJECTED') THEN 'COLLECTED' ELSE collection_status END,
            collection_mode=CASE WHEN COALESCE(collection_mode,'')='OUTSOURCE' THEN collection_mode ELSE collection_mode END,
            final_result_source=CASE WHEN COALESCE(final_result_source,'')='' THEN 'MANUAL' ELSE final_result_source END,
            sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
          WHERE id IN (${ph})`).run('Recheck rejected - restored as normal report pending: ' + (reason || 'Rejected'), ...parentItemIds);
      }
      if (childItemIds.length) {
        const ph = childItemIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE report_items SET
            selected_for_reporting=0,
            result_status='CANCELLED',
            collection_status='REJECTED',
            recheck_status='REVERTED',
            recheck_reverted_at=?,
            sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?),
            recheck_remarks=TRIM(COALESCE(recheck_remarks,'') || CASE WHEN COALESCE(recheck_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
          WHERE id IN (${ph})`).run(now, 'Child recheck collection rejected: ' + (reason || 'Rejected'), reason || 'Rejected', ...childItemIds);
      }
      for (const childReportId of childReportIds) {
        const active = this.db.prepare(`SELECT COUNT(*) c FROM report_items WHERE report_id=? AND test_id IS NOT NULL AND COALESCE(selected_for_reporting,1)=1`).get(childReportId) as any;
        if ((+active?.c || 0) === 0) {
          this.db.prepare(`UPDATE reports SET status='RECHECK_CANCELLED', remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE id=?`).run('Recheck rejected from outsource collection: ' + (reason || 'Rejected'), now, childReportId);
        }
      }
      parentReportIds.forEach((rid:number)=>this.recomputeReportStatusForActiveItems(rid));
      this.audit('collection.recheck.reject.restore', JSON.stringify({ collectionId, childReportIds, parentReportIds, childItemIds, parentItemIds, reason }));
      return true;
    });
    return tx();
  }

  rejectCollection(collectionId: number, reason: string) {
    this.ensureCollectionSchema();
    if (!collectionId) throw new Error('Collection id is required.');
    const row = this.db.prepare('SELECT * FROM specimen_collections WHERE id=?').get(collectionId) as any;
    if (!row) throw new Error('Specimen not found.');
    const isRecheckCollection =
      String(row.source_type || '').toUpperCase() === 'RECHECK' ||
      String(row.sample_identification || '').toUpperCase() === 'RECHECK' ||
      (+row.recheck_report_id || 0) > 0 ||
      this.recheckCollectionRows(collectionId).length > 0;
    if (isRecheckCollection) {
      throw new Error('Recheck samples cannot be rejected from Collection. Use Reporting > Pending Rechecks > Reject Recheck.');
    }
    this.assertCollectionUnlockedForReportItems(this.reportItemIdsForCollection(collectionId), 'Reject specimen');
    const tx = this.db.transaction(() => {
      this.resetSourceReportItemsForCollection(collectionId, 'Rejected: ' + (reason || 'Rejected'));
      this.db.prepare("UPDATE specimen_collections SET status='REJECTED', rejected_at=?, reject_reason=?, updated_at=? WHERE id=?").run(this.nowIst(), reason || 'Rejected', this.nowIst(), collectionId);
      this.deletePendingReportsForCollection(collectionId, 'Rejected: ' + (reason || 'Rejected'));
      const tests = this.db.prepare('SELECT report_item_id FROM specimen_collection_tests WHERE collection_id=?').all(collectionId) as any[];
      const upd = this.db.prepare("UPDATE report_items SET collection_status='REJECTED', sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?) WHERE id=?");
      tests.forEach(t => { if (+t.report_item_id) upd.run('Rejected: ' + (reason || 'Rejected'), +t.report_item_id); });
      this.audit('collection.reject', `${row.specimen_id}: ${reason}`);
      return true;
    });
    return tx();
  }

  deleteRejectedCollection(collectionId: number) {
    this.ensureCollectionSchema();
    if (!collectionId) throw new Error('Collection id is required.');
    const row = this.db.prepare('SELECT * FROM specimen_collections WHERE id=?').get(collectionId) as any;
    if (!row) throw new Error('Specimen not found.');
    if (String(row.status || '') !== 'REJECTED') throw new Error('Only rejected specimens can be deleted here.');
    const recheckRows = this.recheckCollectionRows(collectionId);
    if (recheckRows.length) {
      const txRecheckDelete = this.db.transaction(() => {
        this.db.prepare('DELETE FROM specimen_collection_tests WHERE collection_id=?').run(collectionId);
        this.db.prepare('DELETE FROM specimen_collections WHERE id=?').run(collectionId);
        this.audit('collection.recheck.rejected.delete', `${row.specimen_id || collectionId}: ${row.reject_reason || 'Rejected recheck specimen deleted'}`);
        return true;
      });
      return txRecheckDelete();
    }
    this.assertCollectionUnlockedForReportItems(this.reportItemIdsForCollection(collectionId), 'Delete/reopen rejected specimen');
    const tests = this.db.prepare('SELECT report_item_id, source_report_item_id FROM specimen_collection_tests WHERE collection_id=?').all(collectionId) as any[];
    const tx = this.db.transaction(() => {
      this.resetSourceReportItemsForCollection(collectionId, 'Rejected specimen deleted - returned to Pending Collection');
      const sourceIds = Array.from(new Set(tests.map((t:any)=>+t.source_report_item_id || 0).filter(Boolean)));
      if (sourceIds.length) {
        const ph = sourceIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE report_items SET collection_status='PENDING', collection_request_status='REQUEST_PENDING', result_status=CASE WHEN COALESCE(result_status,'PENDING') IN ('PENDING','') THEN 'PENDING' ELSE result_status END, specimen_id=NULL, specimen_type_id=NULL, specimen_name=NULL, sample_type=NULL, sample_remarks=TRIM(COALESCE(sample_remarks,'')), collection_mode=NULL, internal_check_required=0, internal_check_status='NOT_REQUIRED', outsource_result_value=NULL, internal_check_value=NULL, internal_check_remarks=NULL, final_result_source='MANUAL', sample_priority='ROUTINE' WHERE id IN (${ph})`).run(...sourceIds);
      }
      const resetRi = this.db.prepare(`UPDATE report_items SET collection_status='PENDING', collection_request_status='REQUEST_PENDING', specimen_id=NULL, specimen_type_id=NULL, specimen_name=NULL, sample_type=NULL, sample_remarks=TRIM(COALESCE(sample_remarks,'')), collection_mode=NULL, internal_check_required=0, internal_check_status='NOT_REQUIRED', outsource_result_value=NULL, internal_check_value=NULL, internal_check_remarks=NULL, final_result_source='MANUAL', sample_priority='ROUTINE' WHERE id=?`);
      tests.forEach((t:any) => { if (+t.report_item_id) resetRi.run(+t.report_item_id); });
      this.deletePendingReportsForCollection(collectionId, 'Rejected specimen deleted');
      this.db.prepare('DELETE FROM specimen_collections WHERE id=?').run(collectionId);
      this.audit('collection.rejected.delete', `${row.specimen_id || collectionId}: ${row.reject_reason || 'Rejected specimen deleted'}`);
      return true;
    });
    return tx();
  }

  recollectCollection(collectionId: number) {
    this.ensureCollectionSchema();
    const row = this.db.prepare(`SELECT sc.*,b.id bill_id,b.bill_no,b.bill_date,p.title patient_title,p.name patient_name,p.mobile,c.name consultant_name
      FROM specimen_collections sc JOIN bills b ON b.id=sc.bill_id JOIN patients p ON p.id=b.patient_id LEFT JOIN consultants c ON c.id=b.consultant_id WHERE sc.id=?`).get(collectionId) as any;
    if (!row) return null;

    const linkedRows = this.db.prepare('SELECT report_item_id FROM specimen_collection_tests WHERE collection_id=?').all(collectionId) as any[];
    const linkedIds = linkedRows.map(x => +x.report_item_id).filter(Boolean);

    // Safety fallback: older/partially migrated rows can lose one or more rows in
    // specimen_collection_tests. A rejected specimen is still tied to every report item
    // that carries the same specimen_id and REJECTED collection_status, so include those
    // too. This prevents Recollect from adding only the first test back to Pending.
    const specimenIds = row.specimen_id ? (this.db.prepare(`SELECT ri.id FROM reports r JOIN report_items ri ON ri.report_id=r.id
      WHERE r.bill_id=? AND ri.test_id IS NOT NULL AND ri.specimen_id=? AND COALESCE(ri.collection_status,'PENDING')='REJECTED'`).all(row.bill_id, row.specimen_id) as any[]).map(x => +x.id).filter(Boolean) : [];
    const reportItemIds = Array.from(new Set([...linkedIds, ...specimenIds]));
    this.assertCollectionUnlockedForReportItems(reportItemIds, 'Recollect specimen');

    const tx = this.db.transaction(() => {
      this.resetSourceReportItemsForCollection(collectionId, 'Recollect requested - returned to Pending Collection');
      this.db.prepare("UPDATE specimen_collections SET status='RECOLLECT_REQUESTED', updated_at=? WHERE id=?").run(this.nowIst(), collectionId);
      this.deletePendingReportsForCollection(collectionId, 'Recollect requested');
      const upd = this.db.prepare("UPDATE report_items SET collection_status='PENDING', collection_request_status='REQUEST_PENDING', specimen_id=NULL, specimen_type_id=NULL, specimen_name=NULL, sample_type=NULL, collection_mode=NULL, internal_check_required=0, internal_check_status='NOT_REQUIRED', outsource_result_value=NULL, internal_check_value=NULL, internal_check_remarks=NULL, final_result_source='MANUAL', sample_priority='ROUTINE' WHERE id=?");
      reportItemIds.forEach(id => upd.run(id));
      this.audit('collection.recollect.request', `${row.specimen_id || collectionId}: ${reportItemIds.length} test(s) moved to pending`);
    });
    tx();
    return { bill: { id: row.bill_id, bill_no: row.bill_no, bill_date: row.bill_date, patient_name: row.patient_name, mobile: row.mobile, consultant_name: row.consultant_name }, report_item_ids: reportItemIds };
  }



  updateCollectionDispatchStatus(collectionId: number, status: string) {
    this.ensureCollectionSchema();
    const id = +collectionId || 0;
    const next = String(status || 'READY').toUpperCase();
    if (!id) throw new Error('Collection id is required.');
    if (!['READY','DISPATCHED','RESULT_RECEIVED'].includes(next)) throw new Error('Invalid dispatch status.');
    const row = this.db.prepare('SELECT * FROM specimen_collections WHERE id=?').get(id) as any;
    if (!row) throw new Error('Specimen not found.');
    const linked = this.db.prepare(`SELECT ri.id report_item_id FROM specimen_collection_tests sct JOIN report_items ri ON ri.id=sct.report_item_id JOIN specimen_collections sc ON sc.id=sct.collection_id WHERE sct.collection_id=? AND ${this.collectionRowModeSql()}='OUTSOURCE'`).all(id) as any[];
    if (!linked.length) throw new Error('No outsourced tests found for this sample.');
    this.assertCollectionUnlockedForReportItems(linked.map(x => +x.report_item_id).filter(Boolean), 'Outsource status change');
    const now = this.nowIst();
    const itemStatus = next === 'RESULT_RECEIVED' ? 'OUTSOURCE_RESULT_RECEIVED' : (next === 'DISPATCHED' ? 'OUTSOURCE_DISPATCHED' : 'OUTSOURCE_READY');
    const tx = this.db.transaction(() => {
      // Dispatch is workflow scoped. A mixed specimen may have in-house and outsource tests under the same barcode,
      // so do not require specimen_collections.collection_mode='OUTSOURCE' and do not overwrite the whole specimen status.
      this.db.prepare('UPDATE specimen_collections SET dispatch_status=?, updated_at=? WHERE id=?').run(next, now, id);
      const recheckStatus = next === 'RESULT_RECEIVED' ? 'OUTSOURCE_RESULT_RECEIVED' : (next === 'DISPATCHED' ? 'OUTSOURCE_DISPATCHED' : 'OUTSOURCE_PENDING_DISPATCH');
      const upd = this.db.prepare("UPDATE report_items SET collection_status=?, collection_mode='OUTSOURCE', final_result_source='OUTSOURCE', recheck_status=CASE WHEN COALESCE(recheck_mode,'NONE') IN ('OUTSOURCE','BOTH') THEN ? ELSE recheck_status END WHERE id=?");
      linked.forEach(x => { if (+x.report_item_id) upd.run(itemStatus, recheckStatus, +x.report_item_id); });
      this.audit('collection.dispatch.' + next.toLowerCase(), `${row.specimen_id || id}: ${next}`);
    });
    tx();
    return true;
  }


  receiveOutsourceVendorResult(collectionId: number, payload: any = {}) {
    this.ensureCollectionSchema();
    const id = +collectionId || 0;
    if (!id) throw new Error('Collection id is required.');
    const row = this.db.prepare('SELECT * FROM specimen_collections WHERE id=?').get(id) as any;
    if (!row) throw new Error('Specimen not found.');
    const method = String(payload.method || 'ENTER_VALUES').toUpperCase() === 'ATTACH_REPORT_ONLY' ? 'ATTACH_REPORT_ONLY' : 'ENTER_VALUES';
    const vendorReportFile = String(payload.vendor_report_file || '').trim();
    const remarks = String(payload.remarks || '').trim();
    if (method === 'ATTACH_REPORT_ONLY' && !vendorReportFile) throw new Error('Vendor report file/reference is required.');
    const now = this.nowIst();
    const linked = this.db.prepare(`SELECT ri.id, COALESCE(ri.internal_check_required,0) internal_check_required
      FROM specimen_collection_tests sct JOIN report_items ri ON ri.id=sct.report_item_id
      JOIN specimen_collections sc ON sc.id=sct.collection_id
      WHERE sct.collection_id=? AND ${this.collectionRowModeSql()}='OUTSOURCE'`).all(id) as any[];
    if (!linked.length) throw new Error('No outsourced tests found for this sample.');
    this.assertCollectionUnlockedForReportItems(linked.map(x=>+x.id), 'Receive vendor result');
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE specimen_collections SET dispatch_status=?, status=?, updated_at=? WHERE id=?').run('RESULT_RECEIVED', 'OUTSOURCE_RESULT_RECEIVED', now, id);
      const updEnter = this.db.prepare(`UPDATE report_items SET collection_status='OUTSOURCE_RESULT_RECEIVED', vendor_result_method='ENTER_VALUES', vendor_report_status='PENDING', final_result_source='OUTSOURCE', recheck_status=CASE WHEN COALESCE(recheck_mode,'NONE') IN ('OUTSOURCE','BOTH') THEN 'OUTSOURCE_RESULT_RECEIVED' ELSE recheck_status END, internal_check_status=CASE WHEN COALESCE(internal_check_required,0)=1 THEN 'PENDING' ELSE 'NOT_REQUIRED' END WHERE id=?`);
      const updAttach = this.db.prepare(`UPDATE report_items SET collection_status='OUTSOURCE_RESULT_RECEIVED', vendor_result_method='ATTACH_REPORT_ONLY', vendor_report_file=?, vendor_report_status='RECEIVED', final_result_source='VENDOR_REPORT', result_status='PENDING', recheck_status=CASE WHEN COALESCE(recheck_mode,'NONE') IN ('OUTSOURCE','BOTH') THEN 'OUTSOURCE_RESULT_RECEIVED' ELSE recheck_status END, internal_check_status=CASE WHEN COALESCE(internal_check_required,0)=1 THEN 'PENDING' ELSE 'NOT_REQUIRED' END, internal_check_remarks=TRIM(COALESCE(internal_check_remarks,'') || CASE WHEN COALESCE(internal_check_remarks,'')<>'' AND ?<>'' THEN ' | ' ELSE '' END || ?) WHERE id=?`);
      for (const x of linked) {
        if (method === 'ATTACH_REPORT_ONLY') updAttach.run(vendorReportFile, remarks, remarks, +x.id);
        else updEnter.run(+x.id);
      }
      this.audit('collection.vendor_result.' + method.toLowerCase(), `${row.specimen_id || id}: ${linked.length} outsourced test(s) received${vendorReportFile ? ' / ' + vendorReportFile : ''}`);
    });
    tx();
    return { ok: true, method, count: linked.length };
  }

  listCollectionLogs(filters: any = {}) {
    this.assertFilterDateRange(filters?.from, filters?.to);
    const from = filters.from || '1900-01-01';
    const to = filters.to || '2999-12-31';
    return this.db.prepare(`SELECT a.*, sc.specimen_id, sc.specimen_name, b.bill_no, p.title patient_title,p.name patient_name
      FROM audit_logs a
      LEFT JOIN specimen_collections sc ON a.details LIKE '%' || sc.specimen_id || '%'
      LEFT JOIN bills b ON b.id=sc.bill_id
      LEFT JOIN patients p ON p.id=b.patient_id
      WHERE (a.action LIKE 'collection.%' OR a.action='bill.cancel')
        AND date(a.created_at) BETWEEN date(?) AND date(?)
      GROUP BY a.id
      ORDER BY a.id DESC LIMIT 1000`).all(from, to);
  }

}
