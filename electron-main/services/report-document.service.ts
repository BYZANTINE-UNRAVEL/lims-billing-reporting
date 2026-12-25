import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import ExcelJS from 'exceljs';
const PdfPrinter = require('pdfmake');
type ReportAlignment = 'left' | 'center' | 'right';
import { BrowserWindow, shell } from 'electron';
import { ReportContentService } from './report-content.service';
import { normalizeResultSpanMode, resultSpanPlan } from '../shared/result-span';

export class ReportDocumentService extends ReportContentService {  async createReportPdf(reportOrBillId:number, withBackground?: boolean, options:any = {}) {
    const previousLayoutProfile = this.layoutProfile;
    this.layoutProfile = withBackground === false ? 'noBg' : 'withBg';
    try {
      return await this.createReportPdfInner(reportOrBillId, withBackground, options);
    } finally {
      this.layoutProfile = previousLayoutProfile;
    }
  }

  private async createReportPdfInner(reportOrBillId:number, withBackground?: boolean, options:any = {}) {
    const ids = this.normalizeReportIdList(reportOrBillId, options);
    const pdfOutputMode = String(options?.pdfOutputMode || options?.outputMode || '').toLowerCase();
    const shouldExportPdf = pdfOutputMode === 'export' || options?.export === true || options?.saveToExportFolder === true;
    const previewMode = String(options?.previewMode || '').toLowerCase();
    const reports = previewMode
      ? [this.buildReportSettingsPreviewReport(previewMode)]
      // Per report, before any merge: each report keeps its own interpretation choices.
      : ids.map((id:number)=>this.withInterpretationOverrides(this.db.getReport(id))).filter(Boolean) as any[];
    if(!reports.length) throw new Error('Report not found');

    const r:any = {...reports[0]};
    if (ids.length > 1 || String(options?.merge_mode || '').toUpperCase() === 'MERGE') {
      r.items = this.finalReportItemsForApprovedOutput(reports, options);
      r.status = reports.some((x:any)=>String(x.status || '').toUpperCase().includes('CANCEL')) ? 'CANCELLED' : 'APPROVED';
      r.report_no = reports.map((x:any)=>x.report_no || `RPT${String(x.id).padStart(4,'0')}`).join(', ');
      // History pages only when every selected report still has the master switch on.
      r.history_pages_on_report = reports.every((x:any) => !(x?.history_pages_on_report === 0 || x?.history_pages_on_report === '0' || x?.history_pages_on_report === false)) ? 1 : 0;
      // Union of Chart Links enabled on any selected report (Masters alone never implies print).
      // HISTORY wins over CURRENT when the same link is enabled on multiple reports.
      const linkMap = new Map<number, 'HISTORY' | 'CURRENT'>();
      for (const x of reports) {
        const raw = x?.history_chart_links_json ?? x?.historyChartLinksJson;
        let list: any[] = [];
        if (Array.isArray(raw)) list = raw;
        else if (typeof raw === 'string' && raw.trim()) {
          try {
            const parsed = JSON.parse(raw);
            list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.enabledGroupIds) ? parsed.enabledGroupIds : (Array.isArray(parsed?.links) ? parsed.links : []));
          } catch { list = []; }
        }
        for (const entry of list) {
          const id = typeof entry === 'object' && entry != null ? (+entry.id || +entry.groupId || 0) : (+entry || 0);
          if (id <= 0) continue;
          const scopeRaw = typeof entry === 'object' && entry != null
            ? String(entry.visitScope || entry.scope || entry.mode || '').toUpperCase()
            : '';
          const visitScope: 'HISTORY' | 'CURRENT' =
            scopeRaw === 'HISTORY' || scopeRaw === 'PREVIOUS' || scopeRaw === 'COUNT' || scopeRaw === 'MONTHS'
              ? 'HISTORY'
              : 'CURRENT';
          const prev = linkMap.get(id);
          if (!prev || visitScope === 'HISTORY') linkMap.set(id, visitScope);
        }
      }
      r.history_chart_links_json = JSON.stringify([...linkMap.entries()].map(([id, visitScope]) => ({ id, visitScope })));
    }

    const showProfileName = options?.show_profile_name !== false && r.show_profile_name_on_report !== 0;
    const showSubHeader = options?.show_sub_header !== false && r.show_sub_header_on_report !== 0;
    const pdfOptions = {
      ...options,
      show_profile_name: showProfileName,
      show_sub_header: showSubHeader,
      order_mode: String(options?.order_mode || '').toUpperCase() || (String(r.report_scope || '').toUpperCase() === 'QUICK' ? 'TYPED' : '')
    };
    const normalizedReportItems = this.normalizeReportItemsForPdf(r.items || [], pdfOptions);
    const printableItems = normalizedReportItems.filter((i:any)=> {
      if (i.test_id) return true;
      const kind = String(i.heading_kind || '').toUpperCase();
      if (kind === 'DEPARTMENT') return true;
      if (kind === 'INNER') return showSubHeader;
      return showProfileName;
    });
    const isReportCancelled = String(r.status || '').toUpperCase().includes('CANCEL');

    const specimenSummary = this.uniqueJoinedSpecimens(printableItems, r);
    const computed = {
      patientName: this.formatPatientNameForReport(r),
      patientNo: this.safeText(r.patient_no, '-'),
      ageGender: [this.formatAgeForDisplay(r), this.safeText(r.gender, '')].filter(Boolean).join(' / ') || '-',
      consultant: this.safeText(r.consultant_name || r.ref_by || r.referred_by, 'Self'),
      specimenSummary,
      collectedOn: this.fmtPatientBlockDate(r.collected_at || r.collection_date || r.sample_collected_at || r.bill_date, 'collected'),
      reportedOn: this.fmtPatientBlockDate(this.reportReportedStamp(r), 'reported')
    };

    const showSpecimen = this.reportBool('report.simple.specimenVisible', this.reportBool('report.simple.showSpecimenInTestName', true));
    const specimenPlacement = this.reportSetting('report.simple.specimenPlacement', 'under-test');
    const specimenPrefix = this.reportSetting('report.simple.specimenPrefix', '').trim();
    const showMethod = this.reportBool('report.simple.methodVisible', this.reportBool('report.simple.showMethodInReference', true));
    const showReference = true;
    const referencePlacement = 'right-column';
    const methodPlacement = this.reportSetting('report.simple.methodPlacement', 'under-reference');
    const methodPrefix = this.reportSetting('report.simple.methodPrefix', '').trim();
    const showSampleId = this.reportBool('report.simple.showSampleIdInTestName', false);
    const showReportTitle = this.reportBool('report.simple.reportTitleEnabled', true);
    const reportTitleText = this.reportSetting('report.simple.reportTitleText', 'LABORATORY REPORT');

    const allTableColumns = this.reportTableColumnKeys();
    // The columns of the table being filled; a table that does not use Reference is built without it.
    let tableColumns = allTableColumns;
    let tableWidths = this.reportResultTableWidths(tableColumns);
    const tableColumnSets:string[][] = [];
    const tableUsesReference:boolean[] = [];
    let tablesWithoutReference = new Set<number>();
    const useColumnsOfTable = (index:number) => {
      tableColumns = tablesWithoutReference.has(index) ? allTableColumns.filter((key:string) => key !== 'reference' && key !== 'reference_method') : allTableColumns;
      tableWidths = this.reportResultTableWidths(tableColumns);
      tableColumnSets[index] = tableColumns;
    };
    useColumnsOfTable(0);
    const buildTableHeader = () => this.reportTableHeadingRow(tableColumns);
    // One continuous results table so pdfmake headerRows can reprint
    // Test/Specimen|Flag|Result|Unit|Reference on every page. Flag cells use SVG
    // (not canvas), so colSpan section rows in the same table are safe.
    const tableBodies:any[][] = [[buildTableHeader()]];
    const tableBreakReasons:string[] = [''];
    let tableBody:any[] = tableBodies[0];
    const beginFreshReportTable = (reason = 'continued') => {
      if (tableBody.length <= 1) return;
      useColumnsOfTable(tableBodies.length);
      tableBody = [buildTableHeader()];
      tableBodies.push(tableBody);
      tableBreakReasons.push(reason);
    };
    // Each filler cell must be its own object (never Array.fill({})).
    const spanRow = (cell:any) => [
      cell,
      ...Array.from({ length: Math.max(0, tableColumns.length - 1) }, () => ({ text: '' }))
    ];
    const pushHeading = (rawText: string, kind: 'department' | 'profile' | 'side') => {
      const styleName = kind === 'department' ? 'categoryHeader' : kind === 'profile' ? 'profileHeader' : 'sectionHeader';
      const styleKey = kind === 'department' ? 'groupHeaderStyle' : kind === 'profile' ? 'profileHeaderStyle' : 'sectionHeaderStyle';
      const spanAll = this.reportHeaderSpan(`${kind}HeaderSpan`) === 'all';
      const align = this.reportAlign(`report.simple.${kind}HeaderAlign`, 'left');
      const color = this.reportColor(`report.simple.${styleKey}.color`, kind === 'department' ? '#0F3E82' : '#244C87');
      const fontSize = this.reportNumber(`report.simple.${styleKey}.fontSize`, kind === 'department' ? 11 : 10, 4, 72);
      const font = this.reportFont(this.reportSetting(`report.simple.${styleKey}.fontFamily`, 'Roboto'));
      const bold = this.reportBool(`report.simple.${styleKey}.bold`, true);
      const marked = this.reportHeaderMarkedText(this.safeText(rawText, ''), `${kind}HeaderMark`, align, color, fontSize, font, bold);
      const pad = (side: 'Top' | 'Right' | 'Bottom' | 'Left') => this.reportHeaderPaddingMm(kind, side);
      const cell: any = {
        ...(typeof marked === 'string' ? { text: marked } : marked),
        style: styleName,
        alignment: align,
        border: [true, true, true, true],
        headerKind: kind,
        margin: [
          this.mmToPt(pad('Left') - this.reportTablePaddingMm('Left')),
          0,
          this.mmToPt(pad('Right') - this.reportTablePaddingMm('Right')),
          0
        ]
      };
      if (spanAll && tableColumns.length > 1) {
        cell.colSpan = tableColumns.length;
        tableBody.push(spanRow(cell));
        return;
      }
      const filler = () => ({ text: '', border: [false, false, false, false] });
      tableBody.push([cell, ...Array.from({ length: Math.max(0, tableColumns.length - 1) }, filler)]);
    };
    const flagMode = this.reportFlagMode();
    const flagsEnabled = this.reportBool('report.simple.tableFlagsEnabled', true) && flagMode !== 'none' && flagMode !== 'range_only';
    const flagStylesEnabled = flagsEnabled && (flagMode === 'flag_abnormal' || flagMode === 'critical_flag_abnormal');
    const criticalEnabled = flagsEnabled && flagMode === 'critical_flag_abnormal';

    // Never listTests/listProfiles here — stress masters (~80k+) OOM the process during print.
    const pageBreakTestIds = new Set<number>();
    const pageBreakAfterProfileIds = new Set<number>();
    // "No unit" / "No reference" in the test master win over what an older report line still holds.
    const noUnitTestIds = new Set<number>();
    const noReferenceTestIds = new Set<number>();
    try {
      const rawDb = (this.db as any)?.db;
      if (rawDb?.prepare) {
        for (const row of rawDb.prepare('SELECT id FROM tests WHERE COALESCE(start_new_page,0)=1').all() as any[]) {
          const id = +row.id || 0;
          if (id) pageBreakTestIds.add(id);
        }
        // The settings preview uses made-up test ids, so masters do not apply to it.
        if (!previewMode) {
          for (const row of rawDb.prepare('SELECT id,no_unit,no_reference FROM tests WHERE no_unit=1 OR no_reference=1').all() as any[]) {
            if (Number(row.no_unit) === 1) noUnitTestIds.add(+row.id);
            if (Number(row.no_reference) === 1) noReferenceTestIds.add(+row.id);
          }
        }
        for (const row of rawDb.prepare(
          'SELECT id FROM profiles WHERE COALESCE(break_page_after,0)=1 OR COALESCE(start_new_page,0)=1'
        ).all() as any[]) {
          const id = +row.id || 0;
          if (id) pageBreakAfterProfileIds.add(id);
        }
      }
    } catch { /* older schemas may lack page-break columns */ }
    const resultSpanMode = normalizeResultSpanMode(this.reportSetting('report.simple.resultSpan', 'both'));
    const resultSpanJoinUnit = this.reportBool('report.simple.resultSpanJoinUnit', true);
    const departmentRows:any[] = this.db.listDepartments ? this.db.listDepartments() : [];
    const pageBreakAfterDepartmentIds = new Set(departmentRows.filter((x:any)=>Number(x.page_break_after || 0)===1).map((x:any)=>+x.id));
    const pageBreakAfterDepartmentNames = new Set(departmentRows.filter((x:any)=>Number(x.page_break_after || 0)===1).map((x:any)=>String(x.name || '').trim().toLowerCase()).filter(Boolean));
    let lastRenderedProfileId = 0;
    let lastRenderedDepartmentId = 0;
    let lastRenderedDepartmentName = '';
    const departmentBreakEnabled = (id:number, name:string) => (id > 0 && pageBreakAfterDepartmentIds.has(id)) || (!!name && pageBreakAfterDepartmentNames.has(name));
    let hasAnyDepartment = false;
    const activeProfileInterpretations:any[] = [];
    const profileRemarksMap = this.parseProfileRemarksMap(r.profile_remarks ?? r.profile_remarks_json);
    const lookupProfileRemarkText = (entry:any) => {
      const id = +(entry?.profileId || 0) || 0;
      const name = String(entry?.label || entry?.profileName || '').trim();
      const keys = [
        id > 0 ? String(id) : '',
        id > 0 ? `id:${id}` : '',
        name,
        name ? `name:${name}` : ''
      ].filter(Boolean);
      for (const key of keys) {
        const text = String(profileRemarksMap?.[key] || '').trim();
        if (text) return text;
      }
      return '';
    };
    const flushProfileInterpretation = () => {
      const entry = activeProfileInterpretations.pop();
      if (!entry) return;
      if (entry.seenTest && this.profileRemarksAllowed()) {
        const remarksText = lookupProfileRemarkText(entry);
        if (this.hasPrintableHtml(remarksText)) {
          tableBody.push(spanRow({ stack:this.buildRemarksPdfNodes(remarksText, 'profile'), colSpan:tableColumns.length }));
        }
      }
      if (entry.seenTest && this.interpretationAllowed('profile') && Number(entry.enabled || 0) === 1 && this.hasPrintableHtml(entry.html)) {
        tableBody.push(spanRow(this.buildInterpretationCell(entry.html, entry.label || 'Profile', tableColumns.length)));
      }
    };
    const flushAllProfileInterpretations = () => { while (activeProfileInterpretations.length) flushProfileInterpretation(); };
    const addItem = (item:any) => {
      const headingKind = String(item?.heading_kind || '').toUpperCase();
      const isDepartmentHeading = !item?.test_id && headingKind === 'DEPARTMENT';
      const currentDepartmentId = +(item?.department_id || 0) || 0;
      const currentDepartmentName = String(isDepartmentHeading ? (item?.test_name || '') : (item?.department_name || '')).trim().toLowerCase();
      const departmentChanged = (currentDepartmentId > 0 && lastRenderedDepartmentId > 0 && currentDepartmentId !== lastRenderedDepartmentId)
        || (!!currentDepartmentName && !!lastRenderedDepartmentName && currentDepartmentName !== lastRenderedDepartmentName);
      if (departmentChanged && departmentBreakEnabled(lastRenderedDepartmentId, lastRenderedDepartmentName)) {
        // Mixed multi-dept packages stay open across departments — only flush when the
        // active profile is not a mixed package (otherwise interpretation/page-break
        // mid-package can corrupt the next table and fail pdfmake).
        const openMixed = activeProfileInterpretations.some((x:any) => this.isMixedProfileMaster(+x.profileId || 0));
        if (!openMixed) {
          flushAllProfileInterpretations();
          lastRenderedProfileId = 0;
        }
        beginFreshReportTable('category');
      }

      const currentProfileId = +(item?.source_profile_id || 0) || 0;
      if (lastRenderedProfileId && currentProfileId !== lastRenderedProfileId && pageBreakAfterProfileIds.has(lastRenderedProfileId)) {
        // Keep the profile interpretation with the profile, then force the next
        // profile/group/test onto a genuinely new PDF page.
        flushAllProfileInterpretations();
        beginFreshReportTable('profile');
        lastRenderedProfileId = 0;
      }
      const startNewPage = Number(item?.start_new_page || 0) === 1 || (item?.test_id && pageBreakTestIds.has(+item.test_id));
      if (startNewPage && item?.test_id) {
        flushAllProfileInterpretations();
        beginFreshReportTable('test');
      }
      if (!item.test_id) {
        const kind = String(item.heading_kind || '').toUpperCase();
        const isDepartment = kind === 'DEPARTMENT';
        const isInner = kind === 'INNER';
        const isProfile = kind === 'PROFILE' || (!isDepartment && !isInner);

        // Flush profile interpretation before every next heading so profile
        // interpretation stays attached to its own profile block.
        while (activeProfileInterpretations.length && activeProfileInterpretations[activeProfileInterpretations.length - 1].seenTest) flushProfileInterpretation();

        if (isProfile) {
          activeProfileInterpretations.push({
            label: this.safeText(item.test_name, 'Profile'),
            profileName: this.safeText(item.source_profile_name || item.test_name, ''),
            profileId: +(item.source_profile_id || 0) || 0,
            enabled: item.profile_interpretation_enabled,
            html: item.profile_interpretation_text,
            seenTest: false
          });
        }

        pushHeading(item.test_name, isDepartment ? 'department' : isProfile ? 'profile' : 'side');
        hasAnyDepartment = true;
        if (isDepartment) {
          lastRenderedDepartmentId = currentDepartmentId;
          lastRenderedDepartmentName = currentDepartmentName;
        }
        return;
      }

      activeProfileInterpretations.forEach((x:any) => {
        x.seenTest = true;
        if (!(+x.profileId || 0) && currentProfileId) x.profileId = currentProfileId;
        if (!String(x.profileName || '').trim() && item?.source_profile_name) {
          x.profileName = String(item.source_profile_name || '').trim();
        }
      });
      if (!hasAnyDepartment && item.department_name) {
        pushHeading(String(item.department_name), 'department');
        hasAnyDepartment = true;
      }

      const itemFlagsEnabled = Number(item?.flag_enabled ?? 1) !== 0;
      const manualFlag = String(item?.flag_source || '').toUpperCase() === 'MANUAL'
        && !!String(item?.flag_status || '').trim();
      const rawResultValue = String(item?.result_value ?? '').trim();
      const hasRealResult = rawResultValue !== '' && rawResultValue !== '-' && rawResultValue !== '—';
      const allowFlags = hasRealResult && (manualFlag || (flagsEnabled && itemFlagsEnabled));
      const rawFlag = allowFlags ? this.resultFlag(item, criticalEnabled) : '';
      const flag = allowFlags ? rawFlag : '';
      const colorOnlyFlag = String(item?.flag_display || '').toUpperCase() === 'COLOR';
      const arrowFlag = colorOnlyFlag ? '' : flag;
      const specimen = this.reportItemSpecimenText(item);
      const specimenText = specimenPrefix && specimen ? `${specimenPrefix} ${specimen}` : specimen;
      const testNameText = this.safeText(item.test_name || item.name, '-');
      const isHighlightedParam = Number(item?.highlight_parameter || 0) === 1;
      const testNameCellStyle = isHighlightedParam ? 'highlightedParamName' : 'testName';
      const testNameCellFill = isHighlightedParam ? this.reportColor('report.simple.highlightedParamBgColor','#fff3bf') : undefined;
      const testStack:any[] = [];
      if (showSpecimen && specimen && specimenPlacement === 'above-test') testStack.push({ text: specimenText, style:'specimen', margin:[0,0,0,3] });
      testStack.push({ text: showSpecimen && specimen && specimenPlacement === 'same-line' ? `${testNameText}  ${specimenText}` : testNameText, style:testNameCellStyle });
      const method = String(item?.method || item?.method_name || item?.reference_method || '').trim();
      const methodText = methodPrefix && method ? `${methodPrefix} ${method}` : method;
      const methodUnderTest = !!(showMethod && method && methodPlacement === 'under-test');
      const specimenUnderTest = !!(showSpecimen && specimen && specimenPlacement === 'under-test');
      // When both sit under the parameter name, print one line: Specimen / Method
      if (specimenUnderTest && methodUnderTest) {
        testStack.push({ text: `${specimenText} / ${methodText}`, style:'specimen', margin:[0,6,0,0] });
      } else if (specimenUnderTest) {
        testStack.push({ text: specimenText, style:'specimen', margin:[0,6,0,0] });
      }
      const sampleId = String(item?.specimen_id || item?.sample_id || item?.sampleId || '').trim();
      if (showSampleId && sampleId) testStack.push({ text:`Sample: ${sampleId}`, style:'specimen', margin:[0,3,0,0] });
      if (methodUnderTest && !specimenUnderTest) testStack.push({ text: methodText, style:'refMethod', margin:[0,3,0,0] });

      const referenceOnly = noReferenceTestIds.has(+item.test_id) ? '' : this.reportReferenceText(item);
      const unitText = noUnitTestIds.has(+item.test_id) ? '' : this.safeText(item.unit, '');
      const refStack:any[] = [];
      if (showMethod && method && methodPlacement === 'above-reference') refStack.push({ text: methodText, style:'refMethod' });
      if (showReference && referencePlacement === 'right-column' && referenceOnly) refStack.push(this.buildReferencePdfNode(referenceOnly, refStack.length ? [0,4,0,0] : [0,0,0,0], this.reportTableColumnBodyAlign('reference_method')));
      if (showMethod && method && methodPlacement === 'under-reference') refStack.push({ text: methodText, style:'refMethod', margin:[0,6,0,0] });

      if (unitText.trim() || referenceOnly.trim() || refStack.length) tableUsesReference[tableBodies.length - 1] = true;

      const resultText = this.safeText(this.formatReportResultForDisplay(item, item.result_value), '-');
      const hasSeparateFlagColumn = tableColumns.includes('flag');
      
      const cellFor = (key:string): any => {
        const resultStyle = flag && (flagStylesEnabled || manualFlag) ? this.resultStyleForReport(flag) : 'resultNormal';
        let cell:any;
        switch (key) {
          case 'test_specimen': cell = { stack:testStack }; if(testNameCellFill) cell.fillColor = testNameCellFill; break;
          case 'test': cell = { text:testNameText, style:testNameCellStyle }; if(testNameCellFill) cell.fillColor = testNameCellFill; break;
          case 'specimen': cell = { text: showSpecimen ? specimenText : '', style:'specimen' }; break;
          // Separate Flag column: Result is value-only. Combined layout only when
          // arrangement uses result_flag without a Flag column.
          case 'result_flag': cell = hasSeparateFlagColumn
            ? { text:resultText, style:resultStyle }
            : (arrowFlag ? this.buildResultFlagCell(resultText, arrowFlag, resultStyle) : { text:resultText, style:resultStyle }); break;
          case 'result': cell = { text:resultText, style:resultStyle }; break;
          case 'flag': cell = hasSeparateFlagColumn && arrowFlag ? this.buildReportFlagCell(arrowFlag) : { text:'' }; break;
          case 'unit': cell = { text:unitText, style:'tableData' }; break;
          case 'reference_method': cell = { stack:refStack.length ? refStack : [{text:''}] }; break;
          case 'reference': cell = this.buildReferencePdfNode(referenceOnly, [0,0,0,0], this.reportTableColumnBodyAlign('reference')); break;
          case 'method': cell = { text: showMethod ? methodText : '', style:'refMethod' }; break;
          default: cell = { text:'', style:'tableData' };
        }
        return cell;
      };
      const rawRow = tableColumns.map(cellFor);
      const resultAt = tableColumns.findIndex((key:string) => key === 'result' || key === 'result_flag');
      const spanPlan = resultSpanPlan(resultSpanMode, resultSpanJoinUnit, tableColumns, resultAt, (key:string) => {
        switch (key) {
          case 'flag': return !arrowFlag;
          case 'unit': return !unitText.trim();
          case 'reference': return !referenceOnly.trim();
          case 'reference_method': return !refStack.length;
          case 'method': return !(showMethod && methodText);
          case 'specimen': return !(showSpecimen && specimenText);
          default: return false;
        }
      }, { unitEmpty: !unitText.trim(), refEmpty: !referenceOnly.trim() });
      // The unit can only join a plain value, not the value + arrow cell.
      const joinUnit = spanPlan.joinUnit && typeof rawRow[resultAt]?.text === 'string';
      const resultSpan = spanPlan.joinUnit && !joinUnit ? 1 : spanPlan.span;
      if (joinUnit) rawRow[resultAt].text = [{ text: resultText }, { text: ` ${unitText}`, style: 'tableData' }];
      const rowLineCounts = rawRow.map((cell:any) => this.reportTableBodyCellLineCount(cell));
      const rowMaxLines = Math.max(1, ...rowLineCounts);
      const row = rawRow.map((cell:any, index:number) => this.applyReportTableBodyAlignment(cell, tableColumns[index], rowMaxLines, rowLineCounts[index], tableColumns));
      if (resultSpan > 1) {
        const printed = joinUnit ? `${resultText} ${unitText}` : resultText;
        row[resultAt] = this.spanResultCell(row[resultAt], printed, resultSpan, Number(tableWidths[resultAt]) || 0);
        for (let k = resultAt + 1; k < resultAt + resultSpan; k++) row[k] = { text: '' };
      }
      tableBody.push(row);
      lastRenderedProfileId = currentProfileId;
      if (currentDepartmentId > 0) lastRenderedDepartmentId = currentDepartmentId;
      if (currentDepartmentName) lastRenderedDepartmentName = currentDepartmentName;
      if (this.interpretationAllowed('test') && Number(item.interpretation_enabled || 0) === 1 && this.hasPrintableHtml(item.interpretation_text)) {
        tableBody.push(spanRow(this.buildInterpretationCell(item.interpretation_text, testNameText, tableColumns.length)));
      }
      if (this.remarksAllowed() && this.hasPrintableHtml(item.recheck_remarks)) {
        tableBody.push(spanRow({ stack:this.buildRemarksPdfNodes(item.recheck_remarks), colSpan:tableColumns.length }));
      }
    };
    const addAllItems = () => { for (const item of printableItems) addItem(item); flushAllProfileInterpretations(); };
    addAllItems();
    // A table in which no test has a reference, a method beside it or a unit is built again without the empty Reference column.
    const hasTests = (body:any[]) => body.some((row:any[], index:number) => index > 0 && !row[0]?.headerKind);
    tablesWithoutReference = new Set(tableBodies.map((_body:any, index:number) => index).filter((index:number) => !tableUsesReference[index] && hasTests(tableBodies[index])));
    if (tablesWithoutReference.size) {
      useColumnsOfTable(0);
      tableBody = [buildTableHeader()];
      tableBodies.splice(0, tableBodies.length, tableBody);
      tableBreakReasons.splice(0, tableBreakReasons.length, '');
      lastRenderedProfileId = 0;
      lastRenderedDepartmentId = 0;
      lastRenderedDepartmentName = '';
      hasAnyDepartment = false;
      addAllItems();
    }

    if (tableBody.length === 1) {
      tableBody.push(spanRow({ text:'No approved report items found', colSpan:tableColumns.length, alignment:'center', margin:[0,8,0,8], color:'#64748b' }));
    }

    const content:any[] = [];
    const bodyTopMm = this.reportNumber('report.simple.mainBodyMarginTopMm', 0, 0, 100);
    if (bodyTopMm > 0) content.push({ text: '', margin: [0, this.mmToPt(bodyTopMm), 0, 0] });
    const bodyPatientBlocks = this.buildReportPatientBlock(r, computed, 'body');
    if (bodyPatientBlocks.length) {
      content.push(...this.reportHrBlocks('before-patient'));
      content.push(...bodyPatientBlocks);
      content.push(...this.reportHrBlocks('after-patient'));
      const patientGapMm = this.reportNumber('report.simple.patientDetailsGapMm', 0, 0, 100);
      if (patientGapMm > 0) content.push({ text: '', margin: [0, 0, 0, this.mmToPt(patientGapMm)] });
    }
    content.push(...this.reportHrBlocks('before-title'));
    if (showReportTitle && reportTitleText.trim()) {
      content.push({ text: reportTitleText, style:'reportTitle', margin:[0,0,0,this.mmToPt(this.reportNumber('report.simple.reportTitleMarginBottomMm', 2), 6)] });
    }
    const subtitle = this.reportSetting('report.simple.reportSubtitleText', 'Analyzed on Horiba Yumizen CA 40 [Semi Automated Biochemistry Analyzer]').trim();
    if (subtitle) content.push({ text: subtitle, style:'analyzedText', margin:[0,0,0,this.mmToPt(this.reportNumber('report.simple.reportSubtitleMarginBottomMm', 1.4), 4)] });
    content.push(...this.reportHrBlocks('after-title'));
    content.push(...this.reportHrBlocks('before-table'));
    tableBodies.forEach((body:any[], index:number) => {
      // Skip accidental header-only tables (can happen with stacked page-breaks).
      if (!body.length || (index > 0 && body.length <= 1)) return;
      const breakReason = String(tableBreakReasons[index] || '');
      const nextBreakReason = String(tableBreakReasons[index + 1] || '');
      const showContinued = (nextBreakReason === 'profile' || nextBreakReason === 'category') && body.length > 1;
      const tableBottomMm = showContinued
        ? Math.min(2, this.reportNumber('report.simple.tableMarginBottomMm', 6))
        : this.reportNumber('report.simple.tableMarginBottomMm', 6);
      const topMm = this.reportNumber('report.simple.tableMarginTopMm', 2);
      // Without any heading there is no heading row to print.
      const headed = body[0].some((cell:any) => String(cell?.text || '').trim());
      content.push({
        pageBreak: index > 0 && ['profile', 'category', 'test'].includes(breakReason) ? 'before' : undefined,
        margin:[this.mmToPt(this.reportNumber('report.simple.tableMarginLeftMm', 0, 0, 100), 0), this.mmToPt(topMm, 0), this.mmToPt(this.reportNumber('report.simple.tableMarginRightMm', 0, 0, 100), 0), this.mmToPt(tableBottomMm, showContinued ? 6 : 18)],
        // Own widths per table — shared arrays can be mutated by pdfmake across page-break tables.
        table:{ headerRows: headed ? 1 : 0, dontBreakRows:true, keepWithHeaderRows: headed ? 1 : 0, widths: this.reportResultTableWidths(tableColumnSets[index]), body: headed ? body : body.slice(1) },
        layout:this.reportTableLayout()
      });
      if (showContinued) {
        content.push({
          id: `lims-continued-${index}`,
          text: 'Continued on next page…',
          style: 'continuedNotice',
          alignment: 'right',
          margin: [0, this.mmToPt(1.5), 0, this.mmToPt(1)]
        });
      }
    });

    // Opt-in history/chart pages — after main results table, before end-of-report.
    // Tests stay in the main table so existing layouts are unchanged when this is off.
    try {
      content.push(...this.buildHistoryOnReportPages(r, printableItems));
    } catch (err) {
      console.error('[ReportPDF] history-on-report pages failed', err);
    }

    content.push(...this.reportHrBlocks('end'));
    const endText = this.reportSetting('report.simple.endReportText', '-------------------------- END OF REPORT --------------------------');
    if (this.reportBool('report.simple.endReportEnabled', true) && endText.trim()) {
      content.push({ text:endText, style:'endReport', margin:[0,this.mmToPt(this.reportNumber('report.simple.endReportMarginTopMm', 7), 22),0,this.mmToPt(this.reportNumber('report.simple.endReportMarginBottomMm', 7), 40)] });
    }
    content.push(...this.buildReportLabSignatureBlock({ ...options, withBackground: withBackground === true }));
    content.push(...this.buildReportDisclaimerBlock('body'));

    const coverImage = this.reportCoverImage(this.includeCoverPageOption(options));
    if (coverImage) {
      const page = this.reportPageSizePt();
      content.unshift(
        { image: coverImage, width: page.width, height: page.height, absolutePosition: { x: 0, y: 0 } },
        { text: '', fontSize: 1, margin: [0, 0, 0, 0], pageBreak: 'after' }
      );
    }

    const pageHeader = () => ({ margin:[this.reportPageMargins()[0], this.mmToPt(this.reportNumber('report.simple.marginTopMm', 15, 0, 100) + this.reportNumber('report.simple.headerMarginTopMm', 0, 0, 60),43), this.reportPageMargins()[2], 0], stack:this.buildReportHeaderBlock(r, computed) });
    const doc:any = {
      pageSize: this.reportPageSize(),
      pageOrientation: String(this.reportSetting('report.simple.orientation', 'portrait')) === 'landscape' ? 'landscape' : 'portrait',
      pageMargins: this.reportPageMargins(),
      background: (currentPage:number, pageSize:any) => {
        if (coverImage && currentPage === 1) return undefined;
        if (isReportCancelled) return { text:'CANCELLED', color:'#ef4444', opacity:0.10, bold:true, fontSize:90, alignment:'center', absolutePosition:{ x:0, y:pageSize.height/2-70 } };
        const paint = this.reportBackground(withBackground);
        return typeof paint === 'function' ? paint(currentPage, pageSize) : paint;
      },
      defaultStyle:{ font: this.reportDefaultFont(), fontSize:this.reportNumber('report.simple.defaultFontSize', 10, 5, 32), color:this.reportColor('report.simple.defaultColor', '#0f172a') },
      header:(currentPage:number, pageCount:number)=> (coverImage && currentPage === 1) || options?.show_header === false ? {text:''} : pageHeader(),
      footer:this.buildReportFooterBlock(!!coverImage, options),
      content,
      styles:{
        categoryHeader:{ ...this.reportStyle('groupHeaderStyle',{bold:true,fontSize:11,color:'#0F3E82'}), fillColor:this.reportColor('report.simple.groupHeaderBgColor','#E6EEF9') },
        profileHeader:{ ...this.reportStyle('profileHeaderStyle', this.reportStyle('sectionHeaderStyle',{bold:true,fontSize:10,color:'#244C87'})), fillColor:this.reportColor('report.simple.profileHeaderBgColor', this.reportColor('report.simple.sectionHeaderBgColor','#F3F6FB')) },
        sectionHeader:{ ...this.reportStyle('sectionHeaderStyle',{bold:true,fontSize:10,color:'#244C87'}), fillColor:this.reportColor('report.simple.sectionHeaderBgColor','#F3F6FB') },
        columnHeader:{ ...this.reportStyle('tableHeaderStyle',{bold:true,fontSize:10,color:'#1756AD'}), fillColor:this.reportColor('report.simple.tableHeaderBgColor','#F7FAFF') },
        testName:this.reportStyle('testNameStyle',{bold:true,fontSize:11,color:'#111111'}),
        highlightedParamName:this.reportStyle('highlightedParamStyle',{bold:true,fontSize:11,color:this.reportColor('report.simple.highlightedParamTextColor','#111111')}),
        specimen:this.reportStyle('specimenStyle',{italics:true,fontSize:9,color:'#6e6e6e'}),
        refMain:this.reportStyle('referenceStyle',{bold:true,fontSize:11,color:'#111111',alignment:'right'}),
        refMethod:this.reportStyle('methodStyle',{italics:true,fontSize:8,color:'#777777',alignment:'right'}),
        reportTitle:this.reportStyle('headerStyle',{bold:true,fontSize:11,alignment:'center',color:'#1756AD'}),
        analyzedText:this.reportStyle('subtitleStyle',{fontSize:9,alignment:'center',color:'#444444',italics:true}),
        endReport:this.reportStyle('endReportStyle',{bold:true,fontSize:10,alignment:'center',color:'#c00'}),
        continuedNotice:{ italics:true, fontSize:8, color:'#64748b' },
        historyPageEyebrow:{ bold:true, fontSize:9, color:'#64748b', characterSpacing:0.6 },
        historyPageTitle:{ bold:true, fontSize:16, color:'#0f172a' },
        historyPageMeta:{ fontSize:9, color:'#64748b' },
        historyPageCurrent:{ bold:true, fontSize:28, color:'#0f172a' },
        historyPageRef:{ bold:true, fontSize:12, color:'#334155' },
        historyStatValue:{ bold:true, fontSize:13, color:'#0f172a' },
        tableData:this.reportStyle('tableDataStyle',{fontSize:10,color:'#111111'}),
        arrowHigh:{...this.reportStyle('flagStyle',{bold:true,fontSize:11,color:'#111111',fontFamily:'NotoSansSymbols'}), color:this.reportColor('report.simple.highColor','#c00')},
        arrowLow:{...this.reportStyle('flagStyle',{bold:true,fontSize:11,color:'#111111',fontFamily:'NotoSansSymbols'}), color:this.reportColor('report.simple.lowColor','#00c')},
        arrowNormal:this.reportStyle('flagStyle',{bold:true,fontSize:11,color:'#111111',fontFamily:'NotoSansSymbols'}),
        interpretation:this.reportStyle('interpretationStyle',{fontSize:9,color:'#111111'}),
        remarks:this.reportStyle('remarksStyle',{fontSize:9,color:'#111111'}),
        resultHigh:{...this.reportStyle('tableDataStyle',{fontSize:12,color:'#111111'}), bold:true, fontSize:this.reportNumber('report.simple.resultAbnormalFontSize',13,6,30),color:this.reportColor('report.simple.highColor','#c00')},
        resultLow:{...this.reportStyle('tableDataStyle',{fontSize:12,color:'#111111'}), bold:true, fontSize:this.reportNumber('report.simple.resultAbnormalFontSize',13,6,30),color:this.reportColor('report.simple.lowColor','#00c')},
        resultNormal:{...this.reportStyle('tableDataStyle',{fontSize:12,color:'#111111'}), fontSize:this.reportNumber('report.simple.resultFontSize',12,6,30)}
      }
    };

    if (options?.show_header !== false) doc.pageMargins[1] = this.reportTopMarginFor(doc, pageHeader());

    let file: string;
    if (shouldExportPdf) {
      const exportDir = this.reportExportDir();
      this.cleanupLegacyTimestampedReportPdfs(exportDir, r);
      file = path.join(exportDir, this.buildReportPdfFileName(r, computed));
    } else {
      this.cleanupOldTempReportPdfs();
      const safeBill = this.safeReportFilePart(r.bill_no || r.report_no || String(reportOrBillId || 'preview'), 'preview', 80);
      file = path.join(this.reportTempDir(), `report-temp-${safeBill}-${Date.now()}.pdf`);
    }
    const backgroundImagePath = this.safeImagePath(this.reportSetting('report.simple.backgroundImagePath', ''));
    // Keep this normalization identical to reportBackground(). Older databases
    // may contain values such as "full-page" or "fullPage". The normal
    // renderer already treats every non-watermark value as full page, so the
    // Multiply path must do the same instead of requiring the exact text
    // "full_page".
    const rawBackgroundArea = String(this.reportSetting('report.simple.backgroundImageArea', 'full_page'))
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const backgroundArea = rawBackgroundArea === 'body_watermark' ? 'body_watermark' : 'full_page';
    // Classic letterheads (header art + white body, e.g. ASP Clinical Laboratory)
    // must use pdfMake's normal background. The Multiply flatten path rasterises
    // the page and washes out signature stamps (they still show without BG).
    // Opt in only when a lab explicitly needs Multiply for patterned letterheads.
    const useFlattenedMultiply = withBackground === true
      && !isReportCancelled
      && !!backgroundImagePath
      && backgroundArea === 'full_page'
      && this.reportBool('report.simple.backgroundEnabled', this.org().background)
      && this.reportBool('report.simple.backgroundImageMultiplyFlatten', false);

    if (useFlattenedMultiply) {
      try {
        await this.writePdfFileWithFlattenedMultiplyBackground(doc, file, backgroundImagePath, {
          fit: this.reportSetting('report.simple.backgroundImageFit', 'cover'),
          opacity: this.reportNumber('report.simple.backgroundImageOpacity', 1, 0.01, 1),
          offsetXPt: this.mmToPt(this.reportNumber('report.simple.backgroundImageOffsetXMm', 0, -100, 100)),
          offsetYPt: this.mmToPt(this.reportNumber('report.simple.backgroundImageOffsetYMm', 0, -100, 100)),
          dpi: 300,
          coverPage: !!coverImage,
          onProgress: typeof options?.reportProgress === 'function' ? options.reportProgress : undefined
        });
        console.info('[report] Flattened Multiply background applied:', file);
      } catch (error) {
        // Never block report delivery if the optional raster compositor fails.
        // Fall back to the existing pdfMake background output unchanged.
        console.warn('[report] Multiply background composition failed; using normal background output.', error);
        try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch {}
        await this.writePdfFile(doc, file);
      }
    } else {
      await this.writePdfFile(doc, file);
    }
    return file;
  }

  async createReportSettingsPreviewPdf(mode:string = 'profile', withBackground:boolean = true, options:any = {}) {
    const previewMode = String(mode || 'profile').toLowerCase() === 'single' ? 'single' : 'profile';
    return this.createReportPdf(-1, withBackground, { ...options, previewMode, pdfOutputMode:'preview' });
  }

  protected buildReportSettingsPreviewReport(mode:string) {
    const now = new Date();
    const base:any = {
      id: -1,
      bill_no: mode === 'single' ? 'PREVIEW-SINGLE' : 'PREVIEW-PROFILE',
      report_no: mode === 'single' ? 'RPT-PREVIEW-SINGLE' : 'RPT-PREVIEW-PROFILE',
      status: 'APPROVED',
      patient_name: 'Preview Patient',
      patient_no: 'PAT-0001',
      age: '32 Years',
      gender: 'Male',
      consultant_name: 'Dr. Reference',
      ref_by: 'Dr. Reference',
      referred_by: 'Dr. Reference',
      collected_at: now,
      reported_at: now,
      approved_at: now,
      updated_at: now,
      bill_date: now,
      show_profile_name_on_report: 1,
      show_sub_header_on_report: 1,
      items: [] as any[]
    };

    if (mode === 'single') {
      base.items = [
        { test_id: 1, department_name: 'BIOCHEMISTRY', test_name: 'Glucose - Fasting', result_value: '96', unit: 'mg/dL', normal_range: '70 - 110', method: 'GOD-POD', specimen_name: 'Blood', interpretation_enabled: 1, interpretation_text: '<p><b>Clinical note:</b> Fasting glucose is within expected limits.</p>' },
        { test_id: 2, department_name: 'BIOCHEMISTRY', test_name: 'Creatinine', result_value: '1.10', unit: 'mg/dL', normal_range: '0.7 - 1.3', method: 'Jaffe', specimen_name: 'Serum', recheck_remarks: 'Sample slightly hemolyzed; repeat if clinically indicated.' }
      ];
      return base;
    }

    const profileItems:any[] = [
      { test_id: null, test_name: 'COMPLETE BLOOD COUNT', heading_kind: 'PROFILE', source_profile_name: 'COMPLETE BLOOD COUNT', profile_interpretation_enabled: 1, profile_interpretation_text: '<p><b>CBC Interpretation:</b> Correlate with clinical history and peripheral smear findings.</p>' },
      { test_id: 11, department_name: 'HEMATOLOGY', test_name: 'Hemoglobin', result_value: '13.5', unit: 'g/dL', normal_range: '13.0 - 17.0', method: 'SLS', specimen_name: 'Whole Blood' },
      { test_id: 12, department_name: 'HEMATOLOGY', test_name: 'Total WBC Count', result_value: '8500', unit: '/cumm', normal_range: '4000 - 11000', method: 'Impedance', specimen_name: 'Whole Blood' },
      { test_id: 13, department_name: 'HEMATOLOGY', test_name: 'RBC Count', result_value: '4.82', unit: 'mill/cumm', normal_range: '4.5 - 5.5', method: 'Impedance', specimen_name: 'Whole Blood' },
      { test_id: 14, department_name: 'HEMATOLOGY', test_name: 'Hematocrit / PCV', result_value: '42.0', unit: '%', normal_range: '40 - 50', method: 'Calculated', specimen_name: 'Whole Blood' },
      { test_id: 15, department_name: 'HEMATOLOGY', test_name: 'MCV', result_value: '87.1', unit: 'fL', normal_range: '80 - 100', method: 'Calculated', specimen_name: 'Whole Blood' },
      { test_id: 16, department_name: 'HEMATOLOGY', test_name: 'MCH', result_value: '28.0', unit: 'pg', normal_range: '27 - 32', method: 'Calculated', specimen_name: 'Whole Blood' },
      { test_id: 17, department_name: 'HEMATOLOGY', test_name: 'MCHC', result_value: '32.1', unit: 'g/dL', normal_range: '32 - 36', method: 'Calculated', specimen_name: 'Whole Blood' },
      { test_id: 18, department_name: 'HEMATOLOGY', test_name: 'RDW-CV', result_value: '13.2', unit: '%', normal_range: '11.5 - 14.5', method: 'Calculated', specimen_name: 'Whole Blood' },
      { test_id: 19, department_name: 'HEMATOLOGY', test_name: 'Platelet Count', result_value: '1.45', unit: 'lakhs/cumm', normal_range: '1.5 - 4.5', method: 'Impedance', specimen_name: 'Whole Blood' },
      { test_id: 20, department_name: 'HEMATOLOGY', test_name: 'MPV', result_value: '9.8', unit: 'fL', normal_range: '7.5 - 11.5', method: 'Calculated', specimen_name: 'Whole Blood' },
      { test_id: null, test_name: 'DIFFERENTIAL COUNT', heading_kind: 'INNER' },
      { test_id: 21, department_name: 'HEMATOLOGY', test_name: 'Neutrophils', result_value: '62', unit: '%', normal_range: '40 - 70', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: 22, department_name: 'HEMATOLOGY', test_name: 'Lymphocytes', result_value: '32', unit: '%', normal_range: '20 - 40', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: 23, department_name: 'HEMATOLOGY', test_name: 'Monocytes', result_value: '04', unit: '%', normal_range: '2 - 8', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: 24, department_name: 'HEMATOLOGY', test_name: 'Eosinophils', result_value: '02', unit: '%', normal_range: '1 - 6', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: 25, department_name: 'HEMATOLOGY', test_name: 'Basophils', result_value: '00', unit: '%', normal_range: '0 - 1', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: null, test_name: 'PERIPHERAL SMEAR', heading_kind: 'INNER' },
      { test_id: 26, department_name: 'HEMATOLOGY', test_name: 'RBC Morphology', result_value: 'Normocytic Normochromic', unit: '', normal_range: '', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: 27, department_name: 'HEMATOLOGY', test_name: 'WBC Morphology', result_value: 'Within normal limits', unit: '', normal_range: '', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: 28, department_name: 'HEMATOLOGY', test_name: 'Platelet Morphology', result_value: 'Adequate', unit: '', normal_range: '', method: 'Microscopy', specimen_name: 'Smear' },
      { test_id: null, test_name: 'LIVER FUNCTION PROFILE', heading_kind: 'PROFILE', source_profile_name: 'LIVER FUNCTION PROFILE' },
      { test_id: 31, department_name: 'BIOCHEMISTRY', test_name: 'Total Bilirubin', result_value: '0.8', unit: 'mg/dL', normal_range: '0.2 - 1.2', method: 'Diazo', specimen_name: 'Serum' },
      { test_id: 32, department_name: 'BIOCHEMISTRY', test_name: 'Direct Bilirubin', result_value: '0.2', unit: 'mg/dL', normal_range: '0.0 - 0.3', method: 'Diazo', specimen_name: 'Serum' },
      { test_id: 33, department_name: 'BIOCHEMISTRY', test_name: 'Indirect Bilirubin', result_value: '0.6', unit: 'mg/dL', normal_range: '0.2 - 0.9', method: 'Calculated', specimen_name: 'Serum' },
      { test_id: 34, department_name: 'BIOCHEMISTRY', test_name: 'SGOT / AST', result_value: '28', unit: 'U/L', normal_range: '0 - 40', method: 'IFCC', specimen_name: 'Serum' },
      { test_id: 35, department_name: 'BIOCHEMISTRY', test_name: 'SGPT / ALT', result_value: '31', unit: 'U/L', normal_range: '0 - 41', method: 'IFCC', specimen_name: 'Serum' },
      { test_id: 36, department_name: 'BIOCHEMISTRY', test_name: 'Alkaline Phosphatase', result_value: '82', unit: 'U/L', normal_range: '40 - 129', method: 'IFCC', specimen_name: 'Serum' },
      { test_id: 37, department_name: 'BIOCHEMISTRY', test_name: 'Total Protein', result_value: '7.2', unit: 'g/dL', normal_range: '6.4 - 8.3', method: 'Biuret', specimen_name: 'Serum' },
      { test_id: 38, department_name: 'BIOCHEMISTRY', test_name: 'Albumin', result_value: '4.4', unit: 'g/dL', normal_range: '3.5 - 5.2', method: 'BCG', specimen_name: 'Serum' },
      { test_id: 39, department_name: 'BIOCHEMISTRY', test_name: 'Globulin', result_value: '2.8', unit: 'g/dL', normal_range: '2.0 - 3.5', method: 'Calculated', specimen_name: 'Serum' },
      { test_id: 40, department_name: 'BIOCHEMISTRY', test_name: 'A/G Ratio', result_value: '1.57', unit: '', normal_range: '1.0 - 2.2', method: 'Calculated', specimen_name: 'Serum' },
      { test_id: null, test_name: 'RENAL FUNCTION PROFILE', heading_kind: 'PROFILE', source_profile_name: 'RENAL FUNCTION PROFILE' },
      { test_id: 41, department_name: 'BIOCHEMISTRY', test_name: 'Urea', result_value: '28', unit: 'mg/dL', normal_range: '15 - 45', method: 'Urease', specimen_name: 'Serum' },
      { test_id: 42, department_name: 'BIOCHEMISTRY', test_name: 'Creatinine', result_value: '1.10', unit: 'mg/dL', normal_range: '0.7 - 1.3', method: 'Jaffe', specimen_name: 'Serum' },
      { test_id: 43, department_name: 'BIOCHEMISTRY', test_name: 'Uric Acid', result_value: '5.4', unit: 'mg/dL', normal_range: '3.5 - 7.2', method: 'Uricase', specimen_name: 'Serum' },
      { test_id: 44, department_name: 'BIOCHEMISTRY', test_name: 'Sodium', result_value: '139', unit: 'mmol/L', normal_range: '135 - 145', method: 'ISE', specimen_name: 'Serum' },
      { test_id: 45, department_name: 'BIOCHEMISTRY', test_name: 'Potassium', result_value: '4.2', unit: 'mmol/L', normal_range: '3.5 - 5.1', method: 'ISE', specimen_name: 'Serum' },
      { test_id: 46, department_name: 'BIOCHEMISTRY', test_name: 'Chloride', result_value: '102', unit: 'mmol/L', normal_range: '98 - 107', method: 'ISE', specimen_name: 'Serum' }
    ];
    base.items = profileItems;
    return base;
  }

  /**
   * Result over the empty cells after it. A short value keeps its place in the Result column, in line with the
   * results above; only a longer one runs on into the spare cells, from the Result column's left edge.
   */
  protected spanResultCell(cell:any, printed:string, span:number, resultWidth:number): any {
    const fontPt = this.reportNumber('report.simple.resultFontSize', 12, 6, 30);
    const longest = Math.max(0, ...printed.split(/\r?\n/).map(line => line.length));
    if (resultWidth > 0 && longest * fontPt * 0.56 <= resultWidth) {
      return { columns: [{ ...cell, width: resultWidth }, { width: '*', text: '' }], columnGap: 0, colSpan: span };
    }
    const left = this.applyReportTableAlignmentDeep(cell, 'left');
    // Value + arrow: keep the arrow next to the value instead of at the far end of the wide cell.
    if (Array.isArray(left.columns)) left.columns = left.columns.map((part:any) => part.width === '*' ? { ...part, width: 'auto' } : part);
    return { ...left, colSpan: span };
  }

  protected resultFlag(i:any, criticalEnabled = false): string {
    const manual = String(i?.flag_source || '').toUpperCase() === 'MANUAL';
    if (!manual && Number(i?.flag_enabled ?? 1) === 0) return '';
    const explicit = String(i?.flag || i?.result_flag || i?.flag_status || '').trim().toUpperCase();
    // Prefer stored flags (incl. inequality Auto / manual). Do not re-strip <N/>N here —
    // that would mis-classify critical (e.g. <5 with cL=5).
    if (explicit) {
      if (criticalEnabled && +i?.is_critical) {
        if (['H','HIGH'].includes(explicit)) return 'CH';
        if (['L','LOW'].includes(explicit)) return 'CL';
      }
      return explicit;
    }
    if (!criticalEnabled) return '';
    const value = Number(String(i?.result_value ?? '').replace(/[^0-9.+-]/g, ''));
    if (!Number.isFinite(value)) return '';
    const cLow = i?.critical_low === null || i?.critical_low === undefined || i?.critical_low === '' ? null : Number(i.critical_low);
    const cHigh = i?.critical_high === null || i?.critical_high === undefined || i?.critical_high === '' ? null : Number(i.critical_high);
    if (cHigh !== null && Number.isFinite(cHigh) && value >= cHigh) return 'CH';
    if (cLow !== null && Number.isFinite(cLow) && value <= cLow) return 'CL';
    return '';
  }

  protected arrowForReportFlag(flag:string): string {
    const f = String(flag || '').toUpperCase();
    if (['CH','CRITICAL_HIGH','CRITICAL HIGH','HH'].includes(f)) return this.reportFlagOutputText('CH');
    if (['CL','CRITICAL_LOW','CRITICAL LOW','LL'].includes(f)) return this.reportFlagOutputText('CL');
    if (['H','HIGH','CR','C','CRIT','CRITICAL'].includes(f)) return this.reportFlagOutputText('H');
    if (['L','LOW'].includes(f)) return this.reportFlagOutputText('L');
    return '';
  }

  protected arrowStyleForReport(flag:string): string {
    const f = String(flag || '').toUpperCase();
    if (['CH','CRITICAL_HIGH','CRITICAL HIGH','HH','H','HIGH','CR','C','CRIT','CRITICAL'].includes(f)) return 'arrowHigh';
    if (['CL','CRITICAL_LOW','CRITICAL LOW','LL','L','LOW'].includes(f)) return 'arrowLow';
    return 'arrowNormal';
  }

  protected resultStyleForReport(flag:string): string {
    const f = String(flag || '').toUpperCase();
    if (['CH','CRITICAL_HIGH','CRITICAL HIGH','HH','H','HIGH','CR','C','CRIT','CRITICAL'].includes(f)) return 'resultHigh';
    if (['CL','CRITICAL_LOW','CRITICAL LOW','LL','L','LOW'].includes(f)) return 'resultLow';
    return 'resultNormal';
  }

  protected money(value:any) { return (+value || 0).toFixed(2); }

  protected inr(value:any) { return `₹${this.money(value)}`; }
  protected dateTimeSettings() {
    const s = this.db.getSettings();
    return {
      timeZone: s['display.timeZone'] || 'Asia/Kolkata',
      dateFormat: s['display.dateFormat'] || 'dd-MM-yyyy',
      timeFormat: s['display.timeFormat'] || '24h'
    };
  }
  protected fmtDateOnly(value:any) {
    const p = this.dateParts(value);
    if (!p) return '-';
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const format = this.dateTimeSettings().dateFormat;
    if (format === 'dd/MM/yyyy') return `${p.d}/${p.mo}/${p.y}`;
    if (format === 'yyyy-MM-dd') return `${p.y}-${p.mo}-${p.d}`;
    if (format === 'dd MMM yyyy') return `${p.d} ${months[Number(p.mo)-1] || p.mo} ${p.y}`;
    if (format === 'MMM dd, yyyy') return `${months[Number(p.mo)-1] || p.mo} ${p.d}, ${p.y}`;
    return `${p.d}-${p.mo}-${p.y}`;
  }
  protected fmtTimeOnly(value:any) {
    const p = this.dateParts(value);
    if (!p) return '';
    if (this.dateTimeSettings().timeFormat === '12h') {
      const h = Number(p.h);
      return `${String(h % 12 || 12).padStart(2,'0')}:${p.mi} ${h >= 12 ? 'PM' : 'AM'}`;
    }
    return `${p.h}:${p.mi}`;
  }
  protected fmtDate(value:any) {
    if (!value) return '-';
    const d = this.fmtDateOnly(value);
    const t = this.fmtTimeOnly(value);
    return d && t ? `${d} ${t}` : d || '-';
  }
  protected dateParts(value:any): { y:string; mo:string; d:string; h:string; mi:string } | null {
    if (!value) return null;
    if (value instanceof Date) return this.datePartsFromDate(value);
    const text = String(value).trim();
    const wall = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(?!\s*(?:Z|[+-]\d{2}:?\d{2}))/);
    if (wall) return { y: wall[1], mo: wall[2], d: wall[3], h: wall[4] || '00', mi: wall[5] || '00' };
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return this.datePartsFromDate(d);
  }
  protected datePartsFromDate(d:Date): { y:string; mo:string; d:string; h:string; mi:string } {
    const map:any = {};
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: this.dateTimeSettings().timeZone || 'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false }).formatToParts(d);
    for (const part of parts) if (part.type !== 'literal') map[part.type] = part.value;
    return { y: map.year, mo: map.month, d: map.day, h: map.hour, mi: map.minute };
  }
  protected safeText(value:any, fallback='-') { const v = value === undefined || value === null ? '' : String(value).trim(); return v || fallback; }
  protected statusLabel(b:any) {
    const paid = +b.paid || 0;
    const total = +b.total || 0;
    const due = +b.due || 0;
    const excess = Math.max(0, paid - total);
    if (String(b.status || '').toUpperCase() === 'CANCELLED') return 'CANCELLED';
    if (paid <= 0) return 'PENDING';
    if (excess > 0) return 'EXCESS PAID';
    if (due > 0) return 'PARTIAL PAID';
    return 'PAID';
  }

  /**
   * Dedicated pages (after main results) for tests with history_on_report_json enabled,
   * plus Masters Chart Links explicitly enabled on this report in Report Typing.
   * Creating a Chart Link in Masters alone never prints it.
   */
  protected buildHistoryOnReportPages(report: any, printableItems: any[]): any[] {
    const {
      parseHistoryOnReportJson,
      filterHistoryRowsForReport,
      buildHistoryChartPoints,
      buildAlignedHistorySeries,
      renderHistoryTrendChartSvg,
      renderHistoryMultiSeriesChartSvg,
      renderHistoryVisitBarChartSvg,
      historyStats,
      historySeriesColor,
      parseNumericResult,
      plotNumericResult,
      MAX_HISTORY_ON_REPORT_TESTS
    } = require('./report-history-chart.service');

    // Report-level master switch (DB): 0 = do not print any history pages.
    if (report?.history_pages_on_report === 0 || report?.history_pages_on_report === '0' || report?.history_pages_on_report === false) {
      return [];
    }
    const items = (Array.isArray(printableItems) ? printableItems : []).filter((x: any) => +x?.test_id > 0);
    const itemsByTestId = new Map<number, any>();
    for (const it of items) itemsByTestId.set(+it.test_id, it);

    const patientId = +report?.patient_id || 0;
    const currentReportId = +report?.id || 0;
    const reportSource = String(report?.report_scope || '').toUpperCase() === 'QUICK' ? 'QUICK' : 'REGULAR';
    const pages: any[] = [];
    const emittedGroupIds = new Set<number>();
    const skippedMemberTestIds = new Set<number>();
    let emittedCount = 0;
    const maxTests = Math.max(1, +MAX_HISTORY_ON_REPORT_TESTS || 50);
    const enabledLinks = (() => {
      const raw = report?.history_chart_links_json ?? report?.historyChartLinksJson;
      const map = new Map<number, 'HISTORY' | 'CURRENT'>();
      if (raw == null || raw === '') return map;
      let list: any[] = [];
      if (Array.isArray(raw)) list = raw;
      else if (typeof raw === 'string') {
        try {
          const parsed = JSON.parse(raw.trim() || '[]');
          list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.enabledGroupIds) ? parsed.enabledGroupIds : (Array.isArray(parsed?.links) ? parsed.links : []));
        } catch { list = []; }
      } else if (Array.isArray(raw?.enabledGroupIds)) {
        list = raw.enabledGroupIds;
      } else if (Array.isArray(raw?.links)) {
        list = raw.links;
      }
      for (const x of list) {
        const id = typeof x === 'object' && x != null ? (+x.id || +x.groupId || 0) : (+x || 0);
        if (id <= 0 || map.has(id)) continue;
        const scopeRaw = typeof x === 'object' && x != null
          ? String(x.visitScope || x.scope || x.mode || '').toUpperCase()
          : '';
        const visitScope: 'HISTORY' | 'CURRENT' =
          scopeRaw === 'HISTORY' || scopeRaw === 'PREVIOUS' || scopeRaw === 'COUNT' || scopeRaw === 'MONTHS'
            ? 'HISTORY'
            : 'CURRENT';
        map.set(id, visitScope);
      }
      return map;
    })();
    const defaultLinkCfg = { enabled: true, displayMode: 'CHART' as const, mode: 'CURRENT' as const, count: 5, months: 6 };

    const fetchPriors = (testId: number, cfg: any) => {
      let rows: any[] = [];
      try {
        if (patientId && testId && typeof this.db.reportItemHistory === 'function') {
          rows = this.db.reportItemHistory(patientId, +testId, currentReportId, 100, reportSource) || [];
        }
      } catch (err) {
        console.error('[ReportPDF] history fetch failed', testId, err);
      }
      return filterHistoryRowsForReport(rows, cfg, currentReportId);
    };

    const pushPage = (stack: any[]) => {
      pages.push({ pageBreak: 'before', stack, margin: [0, 8, 0, 0] });
      emittedCount += 1;
    };

    const buildSinglePage = (item: any, cfg: any) => {
      const priors = fetchPriors(+item.test_id, cfg);
      const testName = this.safeText(item.test_name || item.name, 'Test');
      const unit = this.safeText(item.unit, '');
      const currentValue = this.safeText(this.formatReportResultForDisplay(item, item.result_value), '—');
      const reference = this.safeText(this.reportReferenceText(item), '');
      const specimen = this.safeText(this.reportItemSpecimenText(item), '');
      const thisVisitOnly = cfg?.mode === 'CURRENT';
      const numericPriors = priors.map((r: any) => parseNumericResult(r?.result_value)).filter((n: any) => n != null) as number[];
      const currentNum = parseNumericResult(item.result_value);
      const currentPlot = plotNumericResult(item.result_value);
      const allNums = currentNum != null ? [...numericPriors.slice().reverse(), currentNum] : [...numericPriors].reverse();
      const stats = thisVisitOnly ? null : historyStats(allNums);
      const points = buildHistoryChartPoints(priors, item);
      let chartSvg: { svg: string; width: number; height: number } | null = null;
      let chartCaption = '';
      if (thisVisitOnly) {
        // Single session: always bar chart (not a trend line).
        if (currentPlot != null) {
          chartSvg = renderHistoryVisitBarChartSvg(
            [{ label: testName, value: currentPlot, raw: currentValue, color: historySeriesColor(0) }],
            { unit, title: testName }
          );
          chartCaption = 'Bar = this visit result';
        }
      } else if (cfg.displayMode === 'CHART' && points.length >= 2) {
        chartSvg = renderHistoryTrendChartSvg(points, { unit, title: testName });
        chartCaption = 'Blue = previous visits · Red = current';
      }
      const useChart = !!chartSvg?.svg;
      const stack: any[] = [
        { text: thisVisitOnly ? 'THIS VISIT' : 'PREVIOUS RESULTS', style: 'historyPageEyebrow', margin: [0, 0, 0, 6] },
        { text: testName, style: 'historyPageTitle', margin: [0, 0, 0, 4] },
        { text: [specimen, unit].filter(Boolean).join(' · ') || ' ', style: 'historyPageMeta', margin: [0, 0, 0, 12] },
        {
          columns: [
            { width: '*', stack: [{ text: 'Current result', style: 'historyPageMeta', margin: [0, 0, 0, 2] }, { text: currentValue, style: 'historyPageCurrent', margin: [0, 0, 0, 2] }, { text: unit || ' ', style: 'historyPageMeta' }] },
            { width: '*', stack: [{ text: 'Normal range', style: 'historyPageMeta', margin: [0, 0, 0, 2] }, { text: reference || '—', style: 'historyPageRef' }] }
          ],
          margin: [0, 0, 0, 14]
        }
      ];
      if (stats) {
        const fmt = (n: number) => {
          const abs = Math.abs(n);
          if (abs >= 100) return n.toFixed(0);
          if (abs >= 10) return n.toFixed(1);
          if (abs >= 1) return n.toFixed(2);
          return n.toFixed(3);
        };
        const deltaText = stats.delta == null ? '—' : `${stats.delta > 0 ? '+' : ''}${fmt(stats.delta)}`;
        stack.push({
          columns: [
            { width: '*', stack: [{ text: 'Min', style: 'historyPageMeta' }, { text: fmt(stats.min), style: 'historyStatValue' }] },
            { width: '*', stack: [{ text: 'Max', style: 'historyPageMeta' }, { text: fmt(stats.max), style: 'historyStatValue' }] },
            { width: '*', stack: [{ text: 'Avg', style: 'historyPageMeta' }, { text: fmt(stats.avg), style: 'historyStatValue' }] },
            { width: '*', stack: [{ text: 'Δ vs last', style: 'historyPageMeta' }, { text: deltaText, style: 'historyStatValue' }] }
          ],
          columnGap: 10,
          margin: [0, 0, 0, 14]
        });
      }
      if (useChart && chartSvg) {
        const chartWidth = 480;
        const chartHeight = Math.round((chartWidth * chartSvg.height) / Math.max(1, chartSvg.width));
        stack.push({ svg: chartSvg.svg, width: chartWidth, height: chartHeight, alignment: 'center', margin: [0, 0, 0, 10] });
        if (chartCaption) {
          stack.push({ text: chartCaption, style: 'historyPageMeta', alignment: 'center', margin: [0, 0, 0, 8] });
        }
      }
      if (!useChart) {
        if (thisVisitOnly) {
          // Non-numeric: current + normal range already shown.
        } else if (!priors.length) {
          stack.push({ text: 'No previous results for the selected period.', style: 'historyPageMeta', margin: [0, 8, 0, 0] });
        } else {
          const body: any[][] = [[
            { text: 'Date', style: 'columnHeader', fillColor: '#F7FAFF' },
            { text: 'Bill', style: 'columnHeader', fillColor: '#F7FAFF' },
            { text: 'Result', style: 'columnHeader', fillColor: '#F7FAFF' },
            { text: 'Flag', style: 'columnHeader', fillColor: '#F7FAFF' }
          ]];
          for (const row of priors) {
            body.push([
              { text: this.fmtDateOnly(row.bill_date || row.created_at) || '—', style: 'tableData' },
              { text: this.safeText(row.bill_no, '—'), style: 'tableData' },
              { text: this.safeText(row.result_value, '—'), style: 'tableData', bold: true },
              { text: this.safeText(row.flag_status, ''), style: 'tableData' }
            ]);
          }
          stack.push({ table: { headerRows: 1, widths: ['*', '*', '*', 50], body }, layout: 'lightHorizontalLines', margin: [0, 4, 0, 0] });
        }
      } else if (!thisVisitOnly && priors.length) {
        stack.push({
          text: priors.slice(0, 6).map((row: any) =>
            `${this.fmtDateOnly(row.bill_date || row.created_at) || '—'} · ${this.safeText(row.result_value, '—')}${unit ? ' ' + unit : ''}`
          ).join('   |   '),
          style: 'historyPageMeta',
          margin: [0, 4, 0, 0]
        });
      }
      pushPage(stack);
    };

    const buildGroupPage = (group: any, primaryItem: any, cfg: any) => {
      const membersOnReport = (group.items || [])
        .map((gi: any) => {
          const item = itemsByTestId.get(+gi.test_id);
          if (!item) return null;
          return { gi, item };
        })
        .filter(Boolean);
      if (membersOnReport.length < 2) {
        const soloCfg = parseHistoryOnReportJson(primaryItem?.history_on_report_json);
        if (soloCfg && primaryItem) buildSinglePage(primaryItem, soloCfg);
        return;
      }
      const units = new Set(
        membersOnReport.map((m: any) => String(m.item.unit || m.gi.unit_name || '').trim().toLowerCase()).filter(Boolean)
      );
      const unitMismatch = units.size > 1;
      const seriesInput = membersOnReport.map((m: any) => ({
        id: String(m.gi.test_id),
        label: String(m.gi.series_label || m.item.test_name || m.item.name || m.gi.test_name || 'Test').trim(),
        priorRows: fetchPriors(+m.gi.test_id, cfg),
        currentItem: m.item
      }));
      const aligned = buildAlignedHistorySeries(seriesInput);
      const unit = this.safeText(primaryItem.unit || membersOnReport[0]?.gi?.unit_name, '');
      const title = this.safeText(group.name, 'Linked tests');
      const thisVisitOnly = cfg?.mode === 'CURRENT';
      const stack: any[] = [
        { text: thisVisitOnly ? 'THIS VISIT · LINKED CHART' : 'PREVIOUS RESULTS · LINKED CHART', style: 'historyPageEyebrow', margin: [0, 0, 0, 6] },
        { text: title, style: 'historyPageTitle', margin: [0, 0, 0, 4] },
        {
          text: membersOnReport.map((m: any) => m.gi.series_label || m.item.test_name || m.item.name).join(' · '),
          style: 'historyPageMeta',
          margin: [0, 0, 0, 12]
        }
      ];

      // This visit: compare linked current values with a bar chart; show each test's normal range (not Min/Max/Avg).
      if (thisVisitOnly) {
        const bars = membersOnReport.map((m: any, idx: number) => {
          const n = plotNumericResult(m.item?.result_value);
          const rawText = this.safeText(this.formatReportResultForDisplay(m.item, m.item.result_value), '—');
          return {
            id: String(m.gi.test_id),
            label: String(m.gi.series_label || m.item.test_name || m.item.name || 'Test').trim(),
            value: n == null ? Number.NaN : n,
            raw: rawText,
            color: historySeriesColor(idx)
          };
        }).filter((b: any) => Number.isFinite(b.value));
        stack.push({
          columns: membersOnReport.map((m: any) => {
            const label = this.safeText(m.gi.series_label || m.item.test_name || m.item.name, 'Test');
            const ref = this.safeText(this.reportReferenceText(m.item), '—');
            return {
              width: '*',
              stack: [
                { text: label, style: 'historyPageMeta', margin: [0, 0, 0, 2] },
                { text: ref, style: 'historyPageRef' }
              ]
            };
          }),
          columnGap: 10,
          margin: [0, 0, 0, 14]
        });
        let barSvg: { svg: string; width: number; height: number } | null = null;
        // Single session always uses a bar chart (ignore Chart/Table toggle).
        if (!unitMismatch && bars.length >= 1) {
          barSvg = renderHistoryVisitBarChartSvg(bars, { unit, title });
        }
        if (barSvg?.svg) {
          const chartWidth = 480;
          const chartHeight = Math.round((chartWidth * barSvg.height) / Math.max(1, barSvg.width));
          stack.push({ svg: barSvg.svg, width: chartWidth, height: chartHeight, alignment: 'center', margin: [0, 0, 0, 10] });
          stack.push({ text: 'Bars = linked tests on this visit', style: 'historyPageMeta', alignment: 'center', margin: [0, 0, 0, 8] });
        } else {
          if (unitMismatch) {
            stack.push({ text: 'Units differ across linked tests — showing values table.', style: 'historyPageMeta', margin: [0, 0, 0, 8] });
          }
          const body: any[][] = [[
            { text: 'Test', style: 'columnHeader', fillColor: '#F7FAFF' },
            { text: 'Result', style: 'columnHeader', fillColor: '#F7FAFF' },
            { text: 'Normal range', style: 'columnHeader', fillColor: '#F7FAFF' },
            { text: 'Unit', style: 'columnHeader', fillColor: '#F7FAFF' }
          ]];
          for (const m of membersOnReport) {
            body.push([
              { text: this.safeText(m.gi.series_label || m.item.test_name || m.item.name, 'Test'), style: 'tableData' },
              { text: this.safeText(this.formatReportResultForDisplay(m.item, m.item.result_value), '—'), style: 'tableData', bold: true },
              { text: this.safeText(this.reportReferenceText(m.item), '—'), style: 'tableData' },
              { text: this.safeText(m.item.unit || m.gi.unit_name, ''), style: 'tableData' }
            ]);
          }
          stack.push({ table: { headerRows: 1, widths: ['*', '*', '*', 50], body }, layout: 'lightHorizontalLines', margin: [0, 4, 0, 0] });
        }
        pushPage(stack);
        for (const m of membersOnReport) {
          skippedMemberTestIds.add(+m.item.test_id);
        }
        return;
      }

      let chartSvg: { svg: string; width: number; height: number } | null = null;
      if (!unitMismatch && cfg.displayMode === 'CHART') {
        chartSvg = renderHistoryMultiSeriesChartSvg(aligned.series, { unit, title });
      }
      if (chartSvg?.svg) {
        const chartWidth = 480;
        const chartHeight = Math.round((chartWidth * chartSvg.height) / Math.max(1, chartSvg.width));
        stack.push({ svg: chartSvg.svg, width: chartWidth, height: chartHeight, alignment: 'center', margin: [0, 0, 0, 10] });
        stack.push({
          text: 'Coloured lines = linked tests · Red markers = current visit',
          style: 'historyPageMeta',
          alignment: 'center',
          margin: [0, 0, 0, 8]
        });
      } else {
        if (unitMismatch) {
          stack.push({ text: 'Units differ across linked tests — showing table instead of a combined chart.', style: 'historyPageMeta', margin: [0, 0, 0, 8] });
        }
        const header = [
          { text: 'Date', style: 'columnHeader', fillColor: '#F7FAFF' },
          ...membersOnReport.map((m: any) => ({
            text: this.safeText(m.gi.series_label || m.item.test_name || m.item.name, 'Test'),
            style: 'columnHeader',
            fillColor: '#F7FAFF'
          }))
        ];
        const body: any[][] = [header];
        const slotCount = aligned.labels.length;
        for (let i = 0; i < slotCount; i++) {
          body.push([
            { text: aligned.labels[i] || '—', style: 'tableData' },
            ...aligned.series.map((s: any) => {
              const p = s.points[i];
              const text = p && Number.isFinite(p.value) ? this.safeText(p.raw || p.value, '—') : '—';
              return { text, style: 'tableData', bold: !!p?.isCurrent };
            })
          ]);
        }
        if (body.length <= 1) {
          stack.push({ text: 'No previous results for the selected period.', style: 'historyPageMeta', margin: [0, 8, 0, 0] });
        } else {
          const widths = ['*', ...membersOnReport.map(() => '*')];
          stack.push({ table: { headerRows: 1, widths, body }, layout: 'lightHorizontalLines', margin: [0, 4, 0, 0] });
        }
      }
      pushPage(stack);
      for (const m of membersOnReport) {
        skippedMemberTestIds.add(+m.item.test_id);
      }
    };

    // 1) Report Typing–enabled Chart Links only (Masters alone never prints).
    for (const [groupId, visitScope] of enabledLinks) {
      if (emittedCount >= maxTests) break;
      if (emittedGroupIds.has(groupId)) continue;
      try {
        let group: any = null;
        if (typeof this.db.getHistoryChartGroup === 'function') {
          group = this.db.getHistoryChartGroup(groupId);
        }
        if (!group?.id || +group.active === 0) continue;
        const primaryGi = (group.items || []).find((x: any) => x.is_primary) || (group.items || [])[0];
        const primaryItem = itemsByTestId.get(+primaryGi?.test_id)
          || (group.items || []).map((gi: any) => itemsByTestId.get(+gi.test_id)).find(Boolean);
        if (!primaryItem) continue;
        const primaryCfg = parseHistoryOnReportJson(primaryItem?.history_on_report_json);
        const linkCfg = visitScope === 'CURRENT'
          ? { ...(primaryCfg || defaultLinkCfg), mode: 'CURRENT' as const }
          : (primaryCfg?.mode === 'CURRENT'
            ? { ...primaryCfg, mode: 'COUNT' as const, count: primaryCfg.count || 5 }
            : (primaryCfg || { ...defaultLinkCfg, mode: 'COUNT' as const }));
        emittedGroupIds.add(+group.id);
        buildGroupPage(group, primaryItem, linkCfg);
      } catch (err) {
        console.error('[ReportPDF] chart link group failed', groupId, err);
      }
    }

    // 2) Per-test Include on PDF (single pages). Skip members covered by an enabled link.
    const enabledCandidates = items
      .map((item: any) => ({ item, cfg: parseHistoryOnReportJson(item?.history_on_report_json) }))
      .filter((x: any) => !!x.cfg);

    for (const { item, cfg } of enabledCandidates) {
      if (emittedCount >= maxTests) break;
      if (skippedMemberTestIds.has(+item.test_id)) continue;
      try {
        buildSinglePage(item, cfg);
      } catch (err) {
        console.error('[ReportPDF] history page for test failed', item?.test_id, err);
      }
    }

    if (enabledCandidates.length + enabledLinks.size > maxTests) {
      console.warn(`[ReportPDF] history chart/table count capped near ${maxTests} pages.`);
    }
    return pages;
  }

  private reportHeaderSpan(key: string): 'all' | 'first' {
    const raw = String(this.reportSetting(`report.simple.${key}`, 'all')).trim().toLowerCase();
    return raw === 'first' || raw === 'one' || raw === 'single' ? 'first' : 'all';
  }

  private reportHeaderMarkedText(value: string, markKey: string, align: 'left' | 'center' | 'right' = 'left', color = '#244C87', fontSize = 10, font = 'Roboto', bold = true): any {
    const text = String(value || '').trim();
    const mark = String(this.reportSetting(`report.simple.${markKey}`, 'none')).trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (!text || mark === 'none') return text;
    if (mark === 'both-asterisk' || mark === 'asterisk') return `*  ${text}  *`;
    if (mark === 'both-dash' || mark === 'dash-both') return `—  ${text}  —`;
    const prefix = mark === 'prefix-star' || mark === 'star-prefix' || mark === 'both-star' || mark === 'star-both';
    const suffix = mark === 'suffix-star' || mark === 'star-suffix' || mark === 'both-star' || mark === 'star-both';
    if (!prefix && !suffix) return text;
    const size = Math.max(5.5, Math.min(fontSize * 0.78, 12));
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#244C87';
    const star = {
      width: size,
      height: size,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><polygon fill="${safeColor}" points="12,1.6 14.9,8.4 22.2,8.9 16.6,13.7 18.4,20.8 12,16.9 5.6,20.8 7.4,13.7 1.8,8.9 9.1,8.4"/></svg>`,
      margin: [0, Math.max(0, fontSize * 0.16), 0, 0]
    };
    const label = { width: 'auto', text, font, fontSize, bold, color: safeColor, margin: [prefix ? 3 : 0, 0, suffix ? 3 : 0, 0] };
    const parts: any[] = [];
    if (prefix) parts.push({ ...star });
    parts.push(label);
    if (suffix) parts.push({ ...star });
    const cluster = { width: 'auto', columns: parts, columnGap: 0 };
    if (align === 'center') return { columns: [{ width: '*', text: '' }, cluster, { width: '*', text: '' }], columnGap: 0 };
    if (align === 'right') return { columns: [{ width: '*', text: '' }, cluster], columnGap: 0 };
    return { columns: parts, columnGap: 0 };
  }

}
