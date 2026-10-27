import { DatabaseCollectionService } from './database-collection.service';

export abstract class DatabaseRecheckService extends DatabaseCollectionService {
  requestReportRecheck(payload: any = {}) {
    this.ensureCollectionSchema();
    this.ensureMultiReportSchema();
    const reportId = +payload.report_id || 0;
    const ids = Array.from(new Set((payload.report_item_ids || []).map((x:any)=>+x).filter(Boolean)));
    if (!reportId) throw new Error('Report id is required.');
    if (!ids.length) throw new Error('Select at least one test for recheck.');
    const mode = String(payload.recheck_mode || 'INHOUSE').toUpperCase();
    if (!['INHOUSE','OUTSOURCE','BOTH'].includes(mode)) throw new Error('Invalid recheck mode.');
    const vendorId = +payload.recheck_vendor_id || 0;
    if ((mode === 'OUTSOURCE' || mode === 'BOTH') && !vendorId) throw new Error('Vendor is required for outsource recheck.');
    const reason = String(payload.recheck_remarks || '').trim();
    if (!reason) throw new Error('Recheck remarks are required.');
    const placeholders = ids.map(()=>'?').join(',');
    const parentReport = this.db.prepare(`SELECT r.*, b.bill_no FROM reports r JOIN bills b ON b.id=r.bill_id WHERE r.id=?`).get(reportId) as any;
    if (!parentReport?.id) throw new Error('Report not found.');
    if (String(parentReport.status || '').toUpperCase().includes('CANCEL')) throw new Error('Cancelled reports cannot be sent for recheck.');
    const rows = this.db.prepare(`SELECT ri.*, sct.collection_id, sc.id source_collection_id,
        sc.specimen_id source_specimen_id, sc.specimen_name source_specimen_name, sc.specimen_type_id source_specimen_type_id,
        sc.sample_type source_sample_type, sc.collect_timing source_collect_timing, sc.expected_collect_at source_expected_collect_at,
        sc.sample_priority source_sample_priority, sc.remarks source_collection_remarks
      FROM report_items ri
      LEFT JOIN specimen_collection_tests sct ON sct.report_item_id=ri.id
      LEFT JOIN specimen_collections sc ON sc.id=sct.collection_id
      WHERE ri.report_id=? AND ri.id IN (${placeholders}) AND ri.test_id IS NOT NULL AND COALESCE(ri.selected_for_reporting,1)=1`).all(reportId, ...ids) as any[];
    if (rows.length !== ids.length) throw new Error('Some selected tests were not found in this report. Refresh and try again.');
    const alreadyMoved = rows.find((x:any)=>+x.moved_to_recheck_report_id || +x.is_recheck_item || String(x.recheck_mode || 'NONE').toUpperCase() !== 'NONE');
    if (alreadyMoved) throw new Error('One selected test is already under recheck. Refresh and use the existing recheck report.');
    const invalid = rows.find((x:any)=>!['ENTERED','TYPED','WAITING_APPROVAL','PENDING'].includes(String(x.result_status || 'PENDING').toUpperCase()));
    if (invalid) throw new Error('Only pending/waiting approval report items can be sent for recheck.');
    const remarksById = new Map<number,string>((payload.item_remarks || []).map((x:any)=>[+x.report_item_id, String(x.remarks || '').trim()]));
    const now = this.nowIst();
    let childReportId = 0;
    const childItemIds:number[] = [];
    const tx = this.db.transaction(() => {
      const seqRow = this.db.prepare(`SELECT COALESCE(MAX(recheck_sequence),0) n FROM reports WHERE parent_report_id=? AND COALESCE(report_kind,'NORMAL')='RECHECK'`).get(reportId) as any;
      const seq = (+seqRow?.n || 0) + 1;
      const reportTitle = `${parentReport.report_title || parentReport.bill_no || 'Report'} - Recheck ${seq}`;
      childReportId = Number(this.db.prepare(`INSERT INTO reports(bill_id,status,typed_by,approved_by,remarks,created_at,updated_at,show_profile_name_on_report,show_sub_header_on_report,report_scope,source_collection_id,workflow_key,queue_vendor_id,report_title,parent_report_id,report_kind,recheck_sequence,recheck_mode)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          +parentReport.bill_id,
          'DRAFT',
          '',
          '',
          `Recheck ${seq} from report ${reportId}: ${reason}`,
          now,
          now,
          parentReport.show_profile_name_on_report === 0 ? 0 : 1,
          parentReport.show_sub_header_on_report === 0 ? 0 : 1,
          'RECHECK',
          null,
          `RECHECK_${mode}_${vendorId || 0}_${reportId}_${seq}`,
          vendorId || null,
          reportTitle,
          reportId,
          'RECHECK',
          seq,
          mode
        ).lastInsertRowid);

      const status = mode === 'INHOUSE' ? 'REQUESTED' : 'OUTSOURCE_PENDING_DISPATCH';
      const collectionStatus = mode === 'INHOUSE' ? 'COLLECTED' : 'OUTSOURCE_READY';
      const collectionMode = mode === 'INHOUSE' ? 'INHOUSE' : 'OUTSOURCE';
      const finalSource = mode === 'INHOUSE' ? 'MANUAL' : 'OUTSOURCE';
      const insertChild = this.db.prepare(`INSERT INTO report_items(
          report_id,test_id,test_name,department_name,side_header,result_value,unit,normal_range,method,priority,highlight_parameter,heading_kind,source_profile_id,source_profile_name,
          flag_status,is_critical,critical_message,formula_status,result_status,selected_for_reporting,report_order_override,group_order_override,
          recheck_mode,recheck_status,recheck_vendor_id,recheck_requested_at,recheck_remarks,sample_priority,source_report_item_id,original_report_item_id,is_recheck_item,original_result_value,
          collection_status,collection_mode,outsource_result_value,internal_check_required,internal_check_status,final_result_source,specimen_id,specimen_type_id,specimen_name,sample_type,sample_remarks
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      const markParent = this.db.prepare(`UPDATE report_items SET
          selected_for_reporting=0,
          excluded_from_approval=1,
          moved_to_recheck_report_id=?,
          recheck_child_report_item_id=?,
          sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE report_id=? AND id=?`);
      const childBySource = new Map<number, number>();
      for (const src of rows) {
        const rowRemark = remarksById.get(+src.id) || '';
        const combined = rowRemark || reason;
        const childId = Number(insertChild.run(
          childReportId,
          src.test_id || null,
          src.test_name || '',
          src.department_name || '',
          src.side_header || '',
          '',
          src.unit || '',
          src.normal_range || '',
          src.method || '',
          +(src.priority || 0),
          +(src.highlight_parameter || 0),
          src.heading_kind || '',
          src.source_profile_id || null,
          src.source_profile_name || '',
          '',
          0,
          '',
          '',
          'PENDING',
          1,
          src.report_order_override ?? null,
          src.group_order_override ?? null,
          mode,
          status,
          vendorId || null,
          now,
          combined,
          src.sample_priority || src.source_sample_priority || 'ROUTINE',
          +src.id,
          +src.id,
          1,
          src.result_value || '',
          collectionStatus,
          collectionMode,
          '',
          mode === 'BOTH' ? 1 : (+src.internal_check_required || 0),
          mode === 'BOTH' ? 'PENDING' : 'NOT_REQUIRED',
          finalSource,
          src.specimen_id || src.source_specimen_id || '',
          src.specimen_type_id || src.source_specimen_type_id || null,
          src.specimen_name || src.source_specimen_name || '',
          src.sample_type || src.source_sample_type || '',
          `Recheck from report ${reportId}: ${combined}`
        ).lastInsertRowid);
        childBySource.set(+src.id, childId);
        childItemIds.push(childId);
        markParent.run(childReportId, childId, `Moved to recheck report ${childReportId}: ${combined}`, reportId, +src.id);
      }

      if (mode === 'OUTSOURCE' || mode === 'BOTH') {
        const groups = new Map<string, any[]>();
        for (const src of rows) {
          const key = String(src.source_collection_id || 0) + '|' + String(src.source_specimen_name || src.specimen_name || 'Specimen') + '|' + String(src.source_sample_type || src.sample_type || '');
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key)!.push(src);
        }
        const insertCollection = this.db.prepare(`INSERT INTO specimen_collections(bill_id,specimen_id,specimen_type_id,specimen_name,sample_type,collection_mode,outsource_vendor_id,sample_priority,dispatch_status,status,collect_timing,expected_collect_at,remarks,collected_at,parent_collection_id,updated_at,source_type,sample_identification,recheck_report_id)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        const insertSct = this.db.prepare(`INSERT INTO specimen_collection_tests(collection_id,report_item_id,test_id,test_name,source_report_item_id,collection_mode,internal_check_required,outsource_vendor_id)
          VALUES(?,?,?,?,?,?,?,?)`);
        for (const groupRows of groups.values()) {
          const first = groupRows[0] || {};
          const specimenName = String(first.source_specimen_name || first.specimen_name || 'Specimen');
          const specimenId = this.nextSpecimenId(specimenName, now);
          const collectionId = Number(insertCollection.run(
            +parentReport.bill_id,
            specimenId,
            first.source_specimen_type_id || first.specimen_type_id || null,
            specimenName,
            first.source_sample_type || first.sample_type || '',
            'OUTSOURCE',
            vendorId,
            first.source_sample_priority || first.sample_priority || 'ROUTINE',
            'READY',
            'COLLECTED',
            first.source_collect_timing || 'NOW',
            first.source_expected_collect_at || null,
            `Recheck outsource collection for report ${childReportId}: ${reason}`,
            now,
            first.source_collection_id || null,
            now,
            'RECHECK',
            'RECHECK',
            childReportId
          ).lastInsertRowid);
          for (const src of groupRows) {
            const childId = childBySource.get(+src.id) || 0;
            if (!childId) continue;
            insertSct.run(collectionId, childId, src.test_id || null, src.test_name || '', +src.id, 'OUTSOURCE', mode === 'BOTH' ? 1 : (+src.internal_check_required || 0), vendorId);
          }
        }
      }

      const remaining = this.db.prepare(`SELECT
          SUM(CASE WHEN COALESCE(result_status,'PENDING')='PENDING' OR TRIM(COALESCE(result_value,''))='' THEN 1 ELSE 0 END) pending_count,
          SUM(CASE WHEN COALESCE(result_status,'PENDING')='ENTERED' AND TRIM(COALESCE(result_value,''))<>'' THEN 1 ELSE 0 END) entered_count,
          SUM(CASE WHEN COALESCE(result_status,'PENDING')='APPROVED' AND TRIM(COALESCE(result_value,''))<>'' THEN 1 ELSE 0 END) approved_count,
          COUNT(*) item_count
        FROM report_items WHERE report_id=? AND test_id IS NOT NULL AND COALESCE(selected_for_reporting,1)=1 AND NOT (COALESCE(excluded_from_approval,0)=1 OR COALESCE(moved_to_recheck_report_id,0)>0)`).get(reportId) as any;
      const pendingCount = +remaining?.pending_count || 0;
      const enteredCount = +remaining?.entered_count || 0;
      const approvedCount = +remaining?.approved_count || 0;
      const itemCount = +remaining?.item_count || 0;
      const nextParentStatus = itemCount === 0 ? 'RECHECK_SPLIT' : (pendingCount > 0 ? 'DRAFT' : (enteredCount > 0 ? 'TYPED' : (approvedCount > 0 ? 'APPROVED' : 'DRAFT')));
      this.db.prepare(`UPDATE reports SET status=?, remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE id=?`).run(nextParentStatus, `Split ${rows.length} test(s) to recheck report ${childReportId}: ${reason}`, now, reportId);
      this.audit('report.recheck.split', JSON.stringify({ parentReportId: reportId, childReportId, parentItemIds: ids, childItemIds, mode, vendorId, reason }));
    });
    tx();
    return { ok: true, report_id: childReportId, parent_report_id: reportId, count: rows.length, mode, child_item_ids: childItemIds };
  }

  revertReportRecheck(payload: any = {}) {
    this.ensureCollectionSchema();
    this.ensureMultiReportSchema();
    const childReportId = +payload.report_id || 0;
    let ids = Array.from(new Set((payload.report_item_ids || []).map((x:any)=>+x).filter(Boolean)));
    if (!childReportId) throw new Error('Recheck report id is required.');
    const childReport = this.db.prepare(`SELECT * FROM reports WHERE id=?`).get(childReportId) as any;
    if (!childReport?.id) throw new Error('Recheck report not found.');
    if (String(childReport.report_kind || '').toUpperCase() !== 'RECHECK' && String(childReport.report_scope || '').toUpperCase() !== 'RECHECK') throw new Error('Selected report is not a recheck report.');
    const parentReportId = +childReport.parent_report_id || 0;
    if (!parentReportId) throw new Error('Original report link is missing for this recheck report.');

    // Reporting > Pending Rechecks is the single place allowed to cancel/reject a recheck.
    // Resolve child recheck rows by the child report and parent/original links. Do not depend on
    // old same-report recheck statuses, because split child reports may store different statuses
    // after dispatch/receive. If the UI sends no item ids, reject all active child recheck rows.
    let rows: any[] = [];
    const activePredicate = `
      ri.test_id IS NOT NULL
      AND COALESCE(ri.selected_for_reporting,1)=1
      AND (
        COALESCE(ri.is_recheck_item,0)=1
        OR COALESCE(ri.original_report_item_id,0)>0
        OR COALESCE(ri.source_report_item_id,0)>0
        OR UPPER(COALESCE(ri.recheck_mode,'NONE')) IN ('INHOUSE','OUTSOURCE','BOTH')
      )
      AND UPPER(COALESCE(ri.result_status,'PENDING')) NOT IN ('CANCELLED','APPROVED','FINALIZED')
      AND UPPER(COALESCE(ri.recheck_status,'PENDING')) NOT IN ('REVERTED','RECHECK_REVERTED','RECHECK_REJECTED','CANCELLED','DONE','APPROVED','FINALIZED')`;
    const selectBase = `SELECT
        ri.id,
        ri.original_report_item_id,
        ri.source_report_item_id,
        ri.recheck_mode,
        ri.recheck_status,
        ri.result_status,
        sct.collection_id
      FROM report_items ri
      LEFT JOIN specimen_collection_tests sct ON sct.report_item_id=ri.id
      WHERE ri.report_id=? AND ${activePredicate}`;
    if (ids.length) {
      const placeholders = ids.map(()=>'?').join(',');
      rows = this.db.prepare(`${selectBase} AND ri.id IN (${placeholders})`).all(childReportId, ...ids) as any[];
    }
    if (!rows.length) {
      rows = this.db.prepare(selectBase).all(childReportId) as any[];
      ids = rows.map((x:any)=>+x.id).filter(Boolean);
    }
    if (!rows.length) {
      // Final fallback for current DBs where the child recheck row was created with an older
      // status/selection combination. Pending Rechecks reject is report-scoped, so when the UI
      // sends no usable item ids we can safely resolve by the child RECHECK report links.
      rows = this.db.prepare(`SELECT
          ri.id,
          ri.original_report_item_id,
          ri.source_report_item_id,
          ri.recheck_mode,
          ri.recheck_status,
          ri.result_status,
          sct.collection_id
        FROM report_items ri
        LEFT JOIN specimen_collection_tests sct ON sct.report_item_id=ri.id
        WHERE ri.report_id=?
          AND ri.test_id IS NOT NULL
          AND (
            COALESCE(ri.is_recheck_item,0)=1
            OR COALESCE(ri.original_report_item_id,0)>0
            OR COALESCE(ri.source_report_item_id,0)>0
            OR UPPER(COALESCE(ri.recheck_mode,'NONE')) IN ('INHOUSE','OUTSOURCE','BOTH')
          )
          AND UPPER(COALESCE(ri.result_status,'PENDING')) NOT IN ('APPROVED','FINALIZED')
          AND UPPER(COALESCE(ri.recheck_status,'PENDING')) NOT IN ('REVERTED','RECHECK_REVERTED','RECHECK_REJECTED','CANCELLED','APPROVED','FINALIZED')`).all(childReportId) as any[];
      ids = rows.map((x:any)=>+x.id).filter(Boolean);
    }
    if (!rows.length) throw new Error('No active pending recheck items found to reject. Refresh Pending Rechecks and try again.');
    const locked = rows.find((x:any)=>['APPROVED','FINALIZED'].includes(String(x.result_status || '').toUpperCase()) || ['APPROVED','FINALIZED'].includes(String(x.recheck_status || '').toUpperCase()));
    if (locked) throw new Error('Completed/approved recheck cannot be reverted here. Use correction/admin flow.');
    const reason = String(payload.reason || 'Recheck reverted').trim();
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      const restoreParent = this.db.prepare(`UPDATE report_items SET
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
          sample_remarks=TRIM(COALESCE(sample_remarks,'') || CASE WHEN COALESCE(sample_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE report_id=? AND id=?`);
      const cancelChild = this.db.prepare(`UPDATE report_items SET
          selected_for_reporting=0,
          result_status='CANCELLED',
          recheck_status='REVERTED',
          recheck_reverted_at=?,
          recheck_remarks=TRIM(COALESCE(recheck_remarks,'') || CASE WHEN COALESCE(recheck_remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
        WHERE report_id=? AND id=?`);
      const originalItemIds = Array.from(new Set(rows.map((x:any)=>+x.original_report_item_id || +x.source_report_item_id || 0).filter(Boolean)));
      const childCollectionIds = Array.from(new Set(rows.map((x:any)=>+x.collection_id || 0).filter(Boolean)));
      for (const row of rows) {
        const originalId = +row.original_report_item_id || +row.source_report_item_id || 0;
        if (originalId) restoreParent.run(`Recheck report ${childReportId} rejected/reverted: ${reason}`, parentReportId, originalId);
        cancelChild.run(now, reason, childReportId, +row.id);
      }
      // OUTSOURCE/BOTH child recheck collections are cancelled here and removed from active outsource collection.
      // Internal/in-house recheck has no child outsource collection, so this section is naturally skipped.
      if (childCollectionIds.length) {
        const ph = childCollectionIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE specimen_collections SET
            status='CANCELLED',
            dispatch_status='CANCELLED',
            source_type='RECHECK',
            sample_identification='RECHECK',
            reject_reason=?,
            rejected_at=?,
            updated_at=?,
            remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?)
          WHERE id IN (${ph})`).run(reason, now, now, 'Recheck rejected/reverted from Pending Rechecks - removed from active outsource recheck collection: ' + reason, ...childCollectionIds);
        this.db.prepare(`UPDATE specimen_collection_tests SET
            collection_mode='RECHECK_CANCELLED',
            internal_check_required=0
          WHERE collection_id IN (${ph})`).run(...childCollectionIds);
      }
      // Restored parent/original active samples must not keep a RECHECK identity after revert/reject.
      // This updates only collections directly linked to the restored original item ids, not the old child history.
      if (originalItemIds.length) {
        const ph = originalItemIds.map(()=>'?').join(',');
        this.db.prepare(`UPDATE specimen_collections SET
            source_type='NORMAL',
            sample_identification='NORMAL',
            updated_at=?
          WHERE id IN (SELECT DISTINCT collection_id FROM specimen_collection_tests WHERE report_item_id IN (${ph}))
            AND (UPPER(COALESCE(source_type,''))='RECHECK' OR UPPER(COALESCE(sample_identification,''))='RECHECK')`).run(now, ...originalItemIds);
      }
      const activeChild = this.db.prepare(`SELECT COUNT(*) c FROM report_items
        WHERE report_id=?
          AND test_id IS NOT NULL
          AND COALESCE(selected_for_reporting,1)=1
          AND UPPER(COALESCE(result_status,'PENDING')) NOT IN ('CANCELLED','APPROVED','FINALIZED')`).get(childReportId) as any;
      if ((+activeChild?.c || 0) === 0) this.db.prepare(`UPDATE reports SET status='RECHECK_CANCELLED', remarks=TRIM(COALESCE(remarks,'') || CASE WHEN COALESCE(remarks,'')<>'' THEN ' | ' ELSE '' END || ?), updated_at=? WHERE id=?`).run(`Recheck rejected/reverted: ${reason}`, now, childReportId);
      this.recomputeReportStatusForActiveItems(parentReportId);
      this.audit('report.recheck.reject_restore', JSON.stringify({ parentReportId, childReportId, childItemIds: rows.map((x:any)=>+x.id), originalItemIds, childCollectionIds, reason }));
    });
    tx();
    return { ok: true, report_id: parentReportId, recheck_report_id: childReportId, count: rows.length };
  }

}
