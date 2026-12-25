import { CommonModule } from '@angular/common';
import { ConnectedPosition, Overlay, OverlayModule, ScrollStrategy } from '@angular/cdk/overlay';
import { Component, ElementRef, EventEmitter, HostListener, OnDestroy, OnInit, Output, ViewChild, inject, signal } from '@angular/core';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { DateTimeSettingsService } from '../../shared/date-time-settings.service';
import { code128Svg } from '../../shared/code128';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { OptionInputEngine } from './result-input/option-input.engine';
import { SearchSelectInputEngine } from './result-input/search-select-input.engine';
import { ResultOption } from './result-input/result-option';
import { useResultChips as shouldUseResultChips, useResultOverlay as shouldUseResultOverlay } from './result-input/result-picker-mode';
import { dateRangeFilterError, dateRangePresets, matchesDateRange, openNativeDatePicker, DATE_RANGE_FILTER_STYLES } from '../../shared/date-range-filters';
import { loadPageListState, savePageListState } from '../../shared/page-list-memory';
import { UiDialogService } from '../../shared/ui-dialog.service';
import { hasNarrativeContent } from '../../shared/narrative-html-cleanup';
import { QuickBarcodeModalComponent } from './quick-barcode-modal.component';
import { ReportTypingQueueComponent } from './report-typing-queue.component';
import { ReportTypingEntryComponent } from './report-typing-entry.component';
import { ReportFindTestComponent } from './report-find-test.component';
import { distinctRanks, wholeRanks } from './row-drag';
import { ReportTypingApproveComponent } from './report-typing-approve.component';
import {
  normalizeHistoryChartLinksJson as normalizeHistoryChartLinksJsonUtil,
  parseHistoryChartLinkIds as parseHistoryChartLinkIdsUtil,
  parseHistoryChartLinkSelections as parseHistoryChartLinkSelectionsUtil,
  parseHistoryOnReportConfig as parseHistoryOnReportConfigUtil
} from './report-history-on-pdf.util';
import { RecordStampComponent } from '../../shared/record-stamp.component';

type ReportQueueStatus = 'DRAFT' | 'TYPED' | 'RECHECK' | 'APPROVED' | 'CANCELLED' | 'LOG';
type QueueSearchField = 'NAME' | 'BILL_NO' | 'MOBILE' | 'PATIENT_ID' | 'CONSULTANT';
type WorkspaceMode = 'ENTRY' | 'APPROVE' | 'APPROVED';
type PdfPreviewState = { title: string; url: SafeResourceUrl } | null;
type ReopenState = { report: ReportVm; reason: string; error: string } | null;
type ResetConfirmState = { title: string; message: string; details: string; confirmText: string; cancelText: string } | null;
type WhatsAppPromptState = { patientName: string; billNo: string; error: string; purpose?: 'contact' | 'report' } | null;
type WhatsAppHandoffStep = { id: string; label: string; status: 'pending' | 'running' | 'done' | 'error' | 'skipped'; detail?: string };
type WhatsAppHandoffState = {
  title: string;
  billNo: string;
  progress: number;
  steps: WhatsAppHandoffStep[];
  summary: string;
  clipboardCopied: boolean | null;
  clipboardMode: string;
  exportPath: string;
  done: boolean;
  cancelled: boolean;
  error: string;
} | null;
type ApprovedAction = 'VIEW' | 'PDF' | 'PRINT' | 'EMAIL' | 'WHATSAPP' | 'SMS';
type SingleTestPlacement = 'TOP' | 'DEPARTMENT' | 'CUSTOM';
type ApprovedActionState = { action: ApprovedAction; sourceReportId: number; reports: any[]; pending: any[]; showProfileName: boolean; showSubHeader: boolean; withBackground: boolean; includeCoverPage: boolean; coverPageAvailable: boolean; signatures: any[]; mergeMode: 'MERGE' | 'SEPARATE'; printGrouping: 'BILL' | 'REPORT'; singleTestPlacement: SingleTestPlacement; singleTestPlacementCustomAvailable: boolean; error: string } | null;
type EmailRecipientChoice = { key: 'consultant' | 'institution'; label: string; email: string };
type EmailComposeState = {
  reportId: number;
  billNo: string;
  patientName: string;
  fromAddress: string;
  configured: boolean;
  to: string;
  subject: string;
  body: string;
  opts: any;
  error: string;
  askWho: boolean;
  recipients: EmailRecipientChoice[];
  chosenRecipient: '' | 'consultant' | 'institution';
  recipientDefault: 'patient' | 'consultant_institution';
  consultantName: string;
  consultantEmail: string;
  institutionName: string;
  institutionEmail: string;
} | null;
type RejectState = { report: ReportVm; mode: 'ENTRY' | 'RECOLLECTION' | 'RECHECK'; reason: string; error: string; picked: Set<number> } | null;
type RecheckRequestState = { report: ReportVm; items: any[]; mode: 'INHOUSE' | 'OUTSOURCE' | 'BOTH'; vendor_id: number; reason: string; error: string } | null;
type ReportSection = { key: string; name: string; items: any[]; entered: number; itemCount: number; order: number; kind: 'PROFILE' | 'SINGLE' | 'GROUP' | 'DEPARTMENT'; department?: string };
/** One interpretation as used on one report. `text` is undefined until it is edited here. */
export type ReportInterpretationEntry = {
  key: string; label: string; kind: 'test' | 'profile'; enabled: boolean;
  masterText: string; text?: string; html: string; open: boolean;
};
type ReportDepartmentBlock = { key: string; name: string; order: number; sections: ReportSection[] };
type ReportVm = any & { safeItems: any[]; safeSections: ReportSection[]; safeDepartmentBlocks: ReportDepartmentBlock[]; selectedCount: number; completionPercent: number; criticalList: any[]; abnormalList: any[] };

type HistoryOnReportDraft = {
  enabled: boolean;
  displayMode: 'CHART' | 'TABLE';
  mode: 'COUNT' | 'MONTHS' | 'CURRENT';
  count: number;
  months: number;
  selectedReportIds: number[];
  saving?: boolean;
  saveError?: string;
};
type HistoryState = {
  item: any;
  report?: ReportVm;
  previous?: any | null;
  rows: any[];
  loading: boolean;
  error: string;
  showAll?: boolean;
  mode?: 'HISTORY' | 'COMPARE';
  page?: number;
  pageSize?: number;
  /** True after at least one history IPC fetch for this modal. */
  historyLoaded?: boolean;
  onReport?: HistoryOnReportDraft;
  /** Masters Chart Links group for this test (read-only hint). */
  linkedChartGroup?: { id: number; name: string; isPrimary: boolean; memberNames: string[] } | null;
} | null;

@Component({
  selector: 'app-report-typing-page',
  standalone: true,
  imports: [CommonModule, RecordStampComponent, FormsModule, ReactiveFormsModule, MatMenuModule, MatSnackBarModule, OverlayModule, QuickBarcodeModalComponent, ReportTypingQueueComponent, ReportTypingEntryComponent, ReportFindTestComponent, ReportTypingApproveComponent],
  template: `
    <section class="reporting-page">
      <ng-container *ngIf="!selectedReport(); else reportWorkspace">
        <app-report-typing-queue [page]="this"></app-report-typing-queue>
      </ng-container>

      <ng-template #reportWorkspace>
        <div *ngIf="selectedReport() as r" class="report-content workspace-wrap" [class.entry-grid-wrap]="entryGridActive()">
          <div class="master-card workspace-card" [class.entry-grid]="entryGridActive()" cdkScrollable>
            <div class="section-title form-head">
              <div><h3>{{workspaceTitle()}}</h3><p>{{r.bill_no}} · {{r.patient_name}} · {{reportableItems(r).length}} report items</p></div>
              <div class="entry-head-tools">
                <strong class="entry-count" *ngIf="entryGridActive()">{{enteredCount(r)}} of {{r.selectedCount}} entered</strong>
                <app-report-find-test *ngIf="workspaceMode()==='ENTRY'" [page]="this" [report]="r" (jump)="typingEntry?.goToItem($event)"></app-report-find-test>
                <div class="entry-layout-switch" role="group" aria-label="Typing layout" *ngIf="workspaceMode()==='ENTRY'">
                  <button type="button" [class.active]="entryGrid()" [attr.aria-pressed]="entryGrid()" (click)="setEntryGrid(true)">Grid</button>
                  <button type="button" [class.active]="!entryGrid()" [attr.aria-pressed]="!entryGrid()" (click)="setEntryGrid(false)">Detailed</button>
                </div>
                <button class="btn ghost small" type="button" (click)="closeReport()">Back to list</button>
              </div>
            </div>

            <div class="flow-status"><b>{{workspaceStatusTitle()}}</b><span>{{workspaceStatusText(r)}}</span></div>
            <div class="notice warning" *ngIf="criticalNotice()">{{criticalNotice()}}</div>
            <div class="notice danger" *ngIf="!r.safeItems.length">No collected reportable tests found. Please complete Collection before entering results.</div>
            <div class="history-pages-master" *ngIf="historyOnReportConfiguredNames(r) as horNames">
              <div class="tool-row history-pages-master-row">
                <label class="plain-check" title="Report-level switch. Per-test Include on PDF settings stay saved; this only controls whether those history pages print.">
                  <input type="checkbox" [checked]="historyPagesOnReportEnabled(r)" (change)="setHistoryPagesOnReport(r, $any($event.target).checked)" [disabled]="busy()">
                  <span>{{historyPagesOnReportEnabled(r) ? 'Display history pages on PDF' : 'Do not display history pages on PDF'}}</span>
                </label>
                <button type="button" class="history-pages-expand" (click)="toggleHistoryPagesNamesOpen()" [attr.aria-expanded]="historyPagesNamesOpen()" [title]="'Safe count limit: up to ' + maxHistoryOnReportTests + ' tests with history chart/table per PDF'">
                  <span>{{historyOnReportConfiguredCount(r)}}/{{maxHistoryOnReportTests}}{{historyPagesOnReportEnabled(r) ? '' : ' · off'}}</span>
                  <b>{{historyPagesNamesOpen() ? 'Hide' : 'Show'}}</b>
                </button>
              </div>
              <small class="history-pages-pending-hint" *ngIf="(+r.id || 0) <= 0">Applies when you Finish/save this report (pending draft keeps the choice in this session).</small>
              <div class="history-pages-names" *ngIf="historyPagesNamesOpen()" [class.off]="!historyPagesOnReportEnabled(r)">
                <span class="history-pages-name" *ngFor="let name of horNames">{{name}}</span>
                <small class="history-pages-limit-hint" *ngIf="historyOnReportConfiguredCount(r) > maxHistoryOnReportTests">Safe count: only the first {{maxHistoryOnReportTests}} tests print a history chart/table.</small>
              </div>
            </div>
            <div class="chart-links-panel" *ngIf="availableChartLinksForReport(r) as chartLinks">
              <div class="chart-links-head">
                <div>
                  <b>Chart links on PDF</b>
                  <small>Enable a link, then choose This visit (default, bar compare) or Previous visits (trend). Masters alone never prints.</small>
                </div>
                <span class="chart-links-count">{{enabledChartLinkCount(r)}}/{{chartLinks.length}} on</span>
              </div>
              <div class="chart-link-row" *ngFor="let link of chartLinks" [class.off]="!historyPagesOnReportEnabled(r)">
                <label class="plain-check">
                  <input type="checkbox"
                    [checked]="isChartLinkEnabled(r, link.id)"
                    (change)="setChartLinkEnabled(r, link.id, $any($event.target).checked)"
                    [disabled]="busy()">
                  <span>
                    <strong>{{link.name}}</strong>
                    <em>{{link.memberNames.join(' · ')}}</em>
                  </span>
                </label>
                <div class="chart-link-scope" *ngIf="isChartLinkEnabled(r, link.id)" role="group" [attr.aria-label]="link.name + ' visit scope'">
                  <button type="button" [class.active]="chartLinkVisitScope(r, link.id)==='CURRENT'" (click)="setChartLinkVisitScope(r, link.id, 'CURRENT')" [disabled]="busy()">This visit</button>
                  <button type="button" [class.active]="chartLinkVisitScope(r, link.id)==='HISTORY'" (click)="setChartLinkVisitScope(r, link.id, 'HISTORY')" [disabled]="busy()">Previous visits</button>
                </div>
              </div>
              <small class="history-pages-pending-hint" *ngIf="(+r.id || 0) <= 0">Pending draft keeps Chart Link choices until Finish/save.</small>
            </div>

            <app-record-stamp [type]="quickReporting ? 'quick_report' : 'report'" [recordId]="r.id" [name]="'Report · ' + r.bill_no + ' · ' + (r.patient_name || '')" [full]="true"></app-record-stamp>
            <ng-container [ngSwitch]="workspaceMode()">
              <app-report-typing-entry *ngSwitchCase="'ENTRY'" [page]="this" [report]="r"></app-report-typing-entry>
              <app-report-typing-approve *ngSwitchCase="'APPROVE'" [page]="this" [report]="r"></app-report-typing-approve>
              <app-report-typing-approve *ngSwitchDefault [page]="this" [report]="r"></app-report-typing-approve>
            </ng-container>
          </div>
        </div>
      </ng-template>

      <div class="modal-backdrop output-modal-backdrop result-history-backdrop" *ngIf="historyState() as h" (click)="closeHistoryModal()" (wheel)="$event.stopPropagation()" (touchmove)="$event.stopPropagation()">
        <div class="history-modal approved-action-modal rich-output-modal result-history-modal" [class.compare-mode]="h.mode==='COMPARE'" (click)="$event.stopPropagation()">
          <header class="output-modal-header">
            <div class="output-modal-heading">
              <span class="output-modal-icon">{{h.mode==='COMPARE' ? '⚖' : '↺'}}</span>
              <div>
                <h3>{{h.item?.test_name || 'Test'}} {{h.mode==='COMPARE' ? 'comparison' : 'history'}}</h3>
                <p *ngIf="h.mode==='COMPARE'; else histSub">Previous vs current · straight comparison</p>
                <ng-template #histSub><p>Previous patient values for this test · current entry excluded</p></ng-template>
              </div>
            </div>
            <button class="output-modal-close" type="button" (click)="closeHistoryModal()" aria-label="Close" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
          </header>
          <div class="output-modal-body result-history-body">
            <div *ngIf="h.loading" class="empty">Loading...</div>
            <div *ngIf="h.error" class="notice danger">{{h.error}}</div>

            <ng-container *ngIf="!h.loading && h.mode==='COMPARE'">
              <div class="compare-hero" [attr.data-delta]="compareDeltaTone(h)">
                <div class="compare-tile prev">
                  <span>Previous</span>
                  <b>{{h.previous?.result_value || '—'}}</b>
                  <small>{{h.previous?.unit || h.item?.unit || ''}}</small>
                  <em>{{h.previous ? (dateOnly(h.previous.bill_date || h.previous.created_at) + (h.previous.bill_no ? ' · ' + h.previous.bill_no : '')) : 'No prior result'}}</em>
                  <i *ngIf="h.previous" class="flag-pill flag-arrow" [title]="flagStatusTitle(h.previous.flag_status, h.previous.is_critical)">{{flagStatusIcon(h.previous.flag_status, h.previous.is_critical)}}</i>
                </div>
                <div class="compare-tile curr" [ngClass]="resultFlagClass(h.item)">
                  <span>Current</span>
                  <b>{{h.item?.result_value || '—'}}</b>
                  <small>{{h.item?.unit || ''}}</small>
                  <em>This entry</em>
                  <i class="flag-pill flag-arrow" [title]="flagTitle(h.item)">{{flagIcon(h.item)}}</i>
                </div>
                <div class="compare-tile delta" [attr.data-tone]="compareDeltaTone(h)">
                  <span>Change</span>
                  <b>{{compareDeltaLabel(h)}}</b>
                  <small>{{compareDeltaDetail(h)}}</small>
                  <em *ngIf="h.previous">vs last visit</em>
                </div>
              </div>
              <p class="compare-context" *ngIf="h.previous">vs last visit · {{h.previous.bill_no || '—'}} · {{dateOnly(h.previous.bill_date || h.previous.created_at)}}</p>
            </ng-container>

            <div class="compare-earlier" *ngIf="!h.loading && (h.mode==='COMPARE' ? !!(h.previous || h.rows.length) : !!h.rows.length)">
              <button type="button" class="compare-earlier-toggle" *ngIf="h.mode==='COMPARE'" (click)="toggleHistoryShowAll()">
                {{h.showAll ? 'Hide earlier visits' : (h.historyLoaded ? ('Earlier visits · ' + h.rows.length) : 'Earlier visits')}}
              </button>
              <ng-container *ngIf="h.mode!=='COMPARE' || h.showAll">
                <table class="review-table result-history-table" *ngIf="historyRowsVisible(h).length">
                  <thead><tr><th>Bill / date</th><th>Result</th><th>Unit</th><th>Flag</th></tr></thead>
                  <tbody>
                    <tr *ngFor="let row of historyRowsVisible(h)">
                      <td><b>{{row.bill_no || '-'}}</b><small>{{dateOnly(row.bill_date || row.created_at)}}</small></td>
                      <td>{{row.result_value || '-'}}</td>
                      <td>{{row.unit || '-'}}</td>
                      <td><span class="flag-pill flag-arrow" [title]="flagStatusTitle(row.flag_status, row.is_critical)">{{flagStatusIcon(row.flag_status, row.is_critical)}}</span></td>
                    </tr>
                  </tbody>
                </table>
                <div class="history-pagination" *ngIf="h.historyLoaded && h.rows.length">
                  <span>{{historyPageRangeLabel(h)}} of {{h.rows.length}}</span>
                  <div class="history-page-controls">
                    <label>Rows
                      <select [ngModel]="h.pageSize || 25" (ngModelChange)="setHistoryPageSize(+$event)">
                        <option [ngValue]="25">25</option>
                        <option [ngValue]="50">50</option>
                        <option [ngValue]="100">100</option>
                      </select>
                    </label>
                    <button type="button" class="btn ghost tiny" (click)="setHistoryPage((h.page||1)-1)" [disabled]="(h.page||1)<=1 || historyTotalPages(h)<=1">Prev</button>
                    <b>Page {{h.page||1}} / {{historyTotalPages(h)}}</b>
                    <button type="button" class="btn ghost tiny" (click)="setHistoryPage((h.page||1)+1)" [disabled]="(h.page||1)>=historyTotalPages(h)">Next</button>
                  </div>
                </div>
              </ng-container>
            </div>
            <div *ngIf="!h.loading && !h.rows.length && h.mode!=='COMPARE'" class="empty">No previous result history found.</div>
            <div *ngIf="!h.loading && h.mode==='COMPARE' && !h.previous && !h.rows.length" class="empty">No previous result history found.</div>
          </div>
          <footer class="output-modal-footer history-on-report-footer" *ngIf="!h.loading">
            <section class="hor-card" *ngIf="h.onReport as or" [class.hor-card-on]="or.enabled">
              <div class="hor-linked-chip" *ngIf="h.linkedChartGroup as lg">
                <b>Linked chart: {{ lg.name }}</b>
                <small>{{ lg.memberNames.join(' · ') }} · enable this Chart Link above in Report Typing to print the combined page (Masters alone does not print)</small>
              </div>
              <div class="hor-card-top">
                <div class="hor-card-copy">
                  <b>Include on PDF</b>
                  <small *ngIf="!h.linkedChartGroup">Adds this test’s current value and prior visits (chart or table) after the main report. Safe count: max {{maxHistoryOnReportTests}} tests per PDF.</small>
                  <small *ngIf="h.linkedChartGroup">Single-test history page for this analyte. For the combined linked chart, use Chart links on PDF above. Safe count: max {{maxHistoryOnReportTests}} tests per PDF.</small>
                </div>
                <button type="button" class="hor-switch" [class.on]="or.enabled" (click)="setHistoryOnReportEnabled(!or.enabled)" [attr.aria-pressed]="or.enabled" [attr.aria-label]="or.enabled ? 'Included on PDF' : 'Not on PDF'" [disabled]="!or.enabled && historyOnReportAtSafeLimit(h)">
                  <i></i>
                  <span>{{or.enabled ? 'On' : 'Off'}}</span>
                </button>
              </div>
              <small class="hor-limit-warn" *ngIf="!or.enabled && historyOnReportAtSafeLimit(h)">Safe count reached ({{maxHistoryOnReportTests}} tests). Turn one off before enabling another.</small>

              <div class="hor-card-body" *ngIf="or.enabled">
                <div class="hor-field">
                  <span class="hor-label">How it looks</span>
                  <div class="hor-seg" role="group" aria-label="PDF history style">
                    <button type="button" [class.active]="or.displayMode==='CHART'" (click)="setHistoryOnReportDisplayMode('CHART')">
                      <b>Chart</b><small>Trend line</small>
                    </button>
                    <button type="button" [class.active]="or.displayMode==='TABLE'" (click)="setHistoryOnReportDisplayMode('TABLE')">
                      <b>Table</b><small>Visit list</small>
                    </button>
                  </div>
                  <em class="hor-soft" *ngIf="or.displayMode==='CHART' && !historyOnReportCanChart(h)">Non-numeric results print as a table automatically.</em>
                </div>

                <div class="hor-field">
                  <span class="hor-label">How much history</span>
                  <div class="hor-pills" role="group" aria-label="History range">
                    <button type="button" [class.active]="or.mode==='CURRENT'" (click)="setHistoryOnReportPreset('CURRENT',0)">This visit</button>
                    <button type="button" [class.active]="or.mode==='COUNT' && or.count===3" (click)="setHistoryOnReportPreset('COUNT',3)">Last 3</button>
                    <button type="button" [class.active]="or.mode==='COUNT' && or.count===5" (click)="setHistoryOnReportPreset('COUNT',5)">Last 5</button>
                    <button type="button" [class.active]="or.mode==='COUNT' && or.count===10" (click)="setHistoryOnReportPreset('COUNT',10)">Last 10</button>
                    <button type="button" [class.active]="or.mode==='MONTHS' && or.months===3" (click)="setHistoryOnReportPreset('MONTHS',3)">3 months</button>
                    <button type="button" [class.active]="or.mode==='MONTHS' && or.months===6" (click)="setHistoryOnReportPreset('MONTHS',6)">6 months</button>
                    <button type="button" [class.active]="or.mode==='MONTHS' && or.months===12" (click)="setHistoryOnReportPreset('MONTHS',12)">12 months</button>
                  </div>
                </div>

                <div class="hor-preview">
                  <span class="hor-preview-ico" [class.chart]="or.displayMode==='CHART'" [class.table]="or.displayMode==='TABLE'" aria-hidden="true">
                    <svg *ngIf="or.displayMode==='CHART'" viewBox="0 0 24 24"><path d="M4 19V5M4 19h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 14l3.2-3.5 2.6 2.2L17 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    <svg *ngIf="or.displayMode==='TABLE'" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 10h16M4 14h16M10 5v14" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
                  </span>
                  <div>
                    <b>{{historyOnReportPreviewTitle(h)}}</b>
                    <small>{{historyOnReportPreviewDetail(h)}}</small>
                  </div>
                </div>
                <div class="inline-error" *ngIf="or.saveError">{{or.saveError}}</div>
              </div>
            </section>

            <div class="hor-footer-row">
              <div class="output-footer-summary">
                <b>{{h.mode==='COMPARE' ? 'Compare view' : (h.rows.length + ' previous result' + (h.rows.length===1?'':'s'))}}</b>
                <small>Current entry is never listed as history</small>
              </div>
              <div class="output-footer-actions">
                <button class="btn ghost" type="button" (click)="closeHistoryModal()" [disabled]="h.onReport?.saving">Cancel</button>
                <button class="btn primary" type="button" (click)="saveHistoryOnReportAndClose()" [disabled]="h.onReport?.saving">{{h.onReport?.saving ? 'Saving…' : 'Done'}}</button>
              </div>
            </div>
          </footer>
        </div>
      </div>


      <app-quick-barcode-modal
        [busy]="busy()"
        (completed)="onQuickBarcodeCompleted($event)"
      ></app-quick-barcode-modal>

      <div class="modal-backdrop pdf-backdrop" *ngIf="pdfPreview() as p" (click)="pdfPreview.set(null)">
        <div class="pdf-modal" (click)="$event.stopPropagation()">
          <div class="pdf-head"><div><h3>{{p.title}}</h3><p>Read-only PDF preview. Print/download controls are hidden here.</p></div><button class="icon pdf-close" type="button" (click)="pdfPreview.set(null)">✕</button></div>
          <div class="pdf-viewer-mask"><iframe class="pdf-frame" [src]="p.url"></iframe></div>
        </div>
      </div>

      <div class="modal-backdrop" *ngIf="reopenState() as c" (click)="reopenState.set(null)">
        <div class="history-modal" (click)="$event.stopPropagation()">
          <div class="section-title"><div><h3>Reopen approved report?</h3><p>{{c.report.bill_no}} · {{c.report.patient_name}}</p></div><button class="icon" type="button" (click)="reopenState.set(null)">✕</button></div>
          <div class="notice warning">Approved reports cannot be edited directly. Start a correction flow with a reason.</div>
          <label class="reason-field">Correction reason *<textarea [formControl]="fieldControl(c,'reason')" placeholder="Enter correction reason" data-report-autofocus="reopen"></textarea></label>
          <div class="notice danger" *ngIf="c.error">{{c.error}}</div>
          <div class="button-row"><button class="btn ghost" type="button" (click)="reopenState.set(null)">Cancel</button><button class="btn primary" type="button" (click)="confirmReopenCorrection()" [disabled]="busy()">Reopen for correction</button></div>
        </div>
      </div>

      <div class="modal-backdrop" *ngIf="rejectState() as rej" (click)="rejectState.set(null)">
        <div class="history-modal" (click)="$event.stopPropagation()">
          <div class="section-title"><div><h3>Send tests back?</h3><p>{{rej.report.bill_no}} · {{rej.report.patient_name}}</p></div><button class="icon" type="button" (click)="rejectState.set(null)">✕</button></div>
          <div class="notice warning">Only the ticked tests go back, and their typed results are cleared. The other tests keep their results and stay in Waiting Approval.</div>
          <div class="send-back-list">
            <label class="all"><input type="checkbox" [checked]="rej.picked.size === sendBackItems(rej.report).length" (change)="toggleSendBackAll()"><b>All tests</b><small>{{rej.picked.size}} of {{sendBackItems(rej.report).length}} ticked</small></label>
            <label *ngFor="let item of sendBackItems(rej.report)"><input type="checkbox" [checked]="rej.picked.has(+item.id)" (change)="toggleSendBack(+item.id)"><b>{{item.test_name}}</b><small>{{sendBackValue(item)}} {{item.unit}}</small></label>
          </div>
          <div class="reject-options">
            <label><input type="radio" value="ENTRY" [formControl]="fieldControl(rej,'mode')"><span>Back to result entry</span></label>
            <label><input type="radio" value="RECOLLECTION" [formControl]="fieldControl(rej,'mode')"><span>Request recollection</span></label>
          </div>
          <label class="reason-field">Reason *<textarea [formControl]="fieldControl(rej,'reason')" placeholder="Shown to the person who types it again" data-report-autofocus="reject"></textarea></label>
          <div class="notice danger" *ngIf="rej.error">{{rej.error}}</div>
          <div class="button-row"><button class="btn ghost" type="button" (click)="rejectState.set(null)">Cancel</button><button class="btn danger-soft" type="button" (click)="confirmRejectReport()" [disabled]="busy() || !rej.picked.size">Send back {{rej.picked.size || ''}}</button></div>
        </div>
      </div>


      <div class="modal-backdrop" *ngIf="recheckRequestState() as rc" (click)="recheckRequestState.set(null)">
        <div class="history-modal" (click)="$event.stopPropagation()">
          <div class="section-title"><div><h3>Recheck selected tests</h3><p>{{rc.report.bill_no}} · {{rc.items.length}} selected test(s)</p></div><button class="icon" type="button" (click)="recheckRequestState.set(null)">✕</button></div>
          <div class="mini-list"><span *ngFor="let item of rc.items"><b>{{item.test_name}}</b><small>{{item.recheck_remarks || 'No row remarks'}}</small></span></div>
          <div class="reject-options">
            <label><input type="radio" value="INHOUSE" [formControl]="fieldControl(rc,'mode')"><span>In-house</span></label>
            <label><input type="radio" value="OUTSOURCE" [formControl]="fieldControl(rc,'mode')"><span>Outsource</span></label>
            <label><input type="radio" value="BOTH" [formControl]="fieldControl(rc,'mode')"><span>Outsource + internal check</span></label>
          </div>
          <label class="reason-field" *ngIf="rc.mode==='OUTSOURCE' || rc.mode==='BOTH'">Vendor *<select [formControl]="fieldControl(rc,'vendor_id')"><option [ngValue]="0">Select vendor</option><option *ngFor="let v of outsourceVendors" [ngValue]="+v.id">{{v.name}}</option></select></label>
          <label class="reason-field">Common recheck remarks *<textarea [formControl]="fieldControl(rc,'reason')" placeholder="Enter recheck reason / remarks"></textarea></label>
          <div class="notice warning" *ngIf="rc.mode==='OUTSOURCE' || rc.mode==='BOTH'">Outsource recheck result entry will stay locked until Collection dispatch is completed and vendor result is received.</div>
          <div class="notice danger" *ngIf="rc.error">{{rc.error}}</div>
          <div class="button-row"><button class="btn ghost" type="button" (click)="recheckRequestState.set(null)">Cancel</button><button class="btn primary" type="button" (click)="confirmBulkRecheck()" [disabled]="busy()">Save Recheck</button></div>
        </div>
      </div>


      <div #outputModalBackdrop class="modal-backdrop output-modal-backdrop" *ngIf="approvedActionState() as a" (click)="approvedActionState.set(null)" (wheel)="$event.stopPropagation()" (touchmove)="$event.stopPropagation()">
        <div class="history-modal approved-action-modal rich-output-modal" (click)="$event.stopPropagation()">
          <header class="output-modal-header">
            <div class="output-modal-heading">
              <span class="output-modal-icon" [class.whatsapp-output-icon]="a.action==='WHATSAPP'">{{a.action==='PRINT' ? '⎙' : a.action==='WHATSAPP' ? '☏' : a.action==='EMAIL' ? '✉' : a.action==='SMS' ? '☏' : '⇩'}}</span>
              <div>
                <h3>{{a.action==='PRINT' ? 'Print reports' : a.action==='PDF' ? 'Export reports' : a.action==='WHATSAPP' ? 'WhatsApp report' : a.action==='EMAIL' ? 'Email reports' : a.action==='SMS' ? 'SMS' : 'Report output'}}</h3>
                <p>{{reportQueueView==='BILL' ? 'Bill-wise output settings' : 'Report-wise output settings'}} · same settings as Export / Print</p>
              </div>
            </div>
            <button class="output-modal-close" type="button" (click)="approvedActionState.set(null)" aria-label="Close" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
          </header>
          <div class="output-modal-meta"><div><span>Bill</span><b>{{a.reports[0]?.bill_no || '-'}}</b></div><div><span>Selected</span><b>{{approvedSelectedCount(a)}} / {{a.reports.length}} reports</b></div><div><span>Output</span><b>{{a.mergeMode==='MERGE' ? 'Merged document' : 'Separate reports'}}</b></div></div>
          <div class="output-modal-body output-designer-grid">
            <section class="output-column reports-column">
              <div class="output-column-head"><div><h4>Reports to include</h4><p>Select reports and arrange their merge order.</p></div><span class="selected-count-pill">{{approvedSelectedCount(a)}} selected</span></div>
              <div class="notice warning" *ngIf="a.pending.length">Some tests/profiles are still pending. Only finished reports are included.</div>
              <div class="report-select-list ordered-report-list compact-report-list">
                <label class="report-select-row" *ngFor="let rpt of a.reports; let i=index">
                  <input type="checkbox" [formControl]="approvedReportControl(rpt)"><span class="order-badge">{{i+1}}</span>
                  <span class="report-row-copy"><b>{{rpt.report_no || ('Report #' + rpt.id)}}</b><small>{{rpt.specimen_label || rpt.collection_label || rpt.bill_no}} · {{rpt.item_count || rpt.approved_count || 0}} item(s)</small></span>
                  <span class="order-buttons"><button type="button" (click)="$event.preventDefault(); moveApprovedReport(a,i,-1)" [disabled]="i===0" aria-label="Move report up">↑</button><button type="button" (click)="$event.preventDefault(); moveApprovedReport(a,i,1)" [disabled]="i===a.reports.length-1" aria-label="Move report down">↓</button></span>
                </label>
              </div>
              <div class="reorder-hint"><span>↕</span><div><b>Report order</b><small>The selected reports will be generated in this visible order.</small></div></div>
            </section>
            <section class="output-column settings-column">
              <div class="output-column-head"><div><h4>Output settings</h4><p>Choose how the final document should be prepared.</p></div></div>
              <div class="compact-setting-block" *ngIf="approvedSelectedCount(a)>1"><div class="setting-title"><b>Merge or separate</b></div><div class="choice-card-grid compact-choice-grid"><label [class.active]="a.mergeMode==='MERGE'"><input type="radio" value="MERGE" [formControl]="fieldControl(a,'mergeMode')"><span><b>Merge into one document</b></span></label><label [class.active]="a.mergeMode==='SEPARATE'"><input type="radio" value="SEPARATE" [formControl]="fieldControl(a,'mergeMode')"><span><b>Keep reports separate</b></span></label></div></div>
              <div class="compact-setting-block"><div class="setting-title"><b>Document appearance</b><small>Header is always included.</small></div><div class="choice-card-grid compact-choice-grid"><label [class.active]="a.withBackground"><input type="radio" name="documentAppearance" [value]="true" [formControl]="fieldControl(a,'withBackground')"><span><b>With background</b></span></label><label [class.active]="!a.withBackground"><input type="radio" name="documentAppearance" [value]="false" [formControl]="fieldControl(a,'withBackground')"><span><b>Without background</b></span></label></div></div><div class="compact-setting-block"><div class="setting-title"><b>Cover page</b><small>{{a.coverPageAvailable ? 'Starts from Report Settings. This choice applies only to this print, export, email, or WhatsApp.' : 'Upload a cover image in Report Settings, then it can be included here.'}}</small></div><label class="signature-rich-include" [class.active]="a.includeCoverPage" [class.off]="!a.includeCoverPage"><input type="checkbox" [formControl]="coverPageControl(a)"><span class="signature-row-copy"><b>Include cover page</b><small>{{a.coverPageAvailable ? (a.includeCoverPage ? 'Printed as page 1' : 'Not included this time') : 'No cover image set'}}</small></span></label></div>
              <div class="compact-setting-block"><div class="setting-title"><b>Single tests position</b><small>{{a.singleTestPlacementCustomAvailable ? 'Typing order was customized. Choose Custom to keep it, or Beginning/End to override for this print.' : 'Applied inside each department.'}}</small></div><div class="choice-card-grid compact-choice-grid" [class.three]="a.singleTestPlacementCustomAvailable"><label [class.active]="a.singleTestPlacement==='TOP'"><input type="radio" name="singleTestPlacement" value="TOP" [formControl]="fieldControl(a,'singleTestPlacement')"><span><b>At the beginning</b></span></label><label [class.active]="a.singleTestPlacement==='DEPARTMENT'"><input type="radio" name="singleTestPlacement" value="DEPARTMENT" [formControl]="fieldControl(a,'singleTestPlacement')"><span><b>At the end</b></span></label><label *ngIf="a.singleTestPlacementCustomAvailable" [class.active]="a.singleTestPlacement==='CUSTOM'"><input type="radio" name="singleTestPlacement" value="CUSTOM" [formControl]="fieldControl(a,'singleTestPlacement')"><span><b>Custom</b><small>As arranged in report typing</small></span></label></div></div>
              <div class="compact-setting-block" *ngIf="a.signatures.length"><div class="setting-title"><b>Signatures</b><small>All Report Settings signs. Include each sign and choose image + text, image only, or text only.</small></div><div class="signature-rich-list"><article class="signature-rich-card" *ngFor="let sign of a.signatures" [class.active]="sign.selected" [class.off]="!sign.selected"><label class="signature-rich-include"><input type="checkbox" [formControl]="approvedSignatureControl(sign)"><span class="signature-row-copy"><b>{{sign.label}}</b><small>{{sign.hasImage ? 'Image available' : 'No image uploaded'}}</small></span><em>{{sign.selected ? (sign.contentMode==='TEXT_ONLY' ? 'Text only' : sign.contentMode==='IMAGE_ONLY' ? 'Image only' : 'Image + text') : 'Excluded'}}</em></label><div class="choice-card-grid compact-choice-grid signature-content-grid three" *ngIf="sign.selected"><label [class.active]="sign.contentMode==='IMAGE_TEXT'"><input type="radio" [name]="'signContent-' + sign.id" value="IMAGE_TEXT" [formControl]="fieldControl(sign,'contentMode')"><span><b>Image + text</b></span></label><label [class.active]="sign.contentMode==='IMAGE_ONLY'"><input type="radio" [name]="'signContent-' + sign.id" value="IMAGE_ONLY" [formControl]="fieldControl(sign,'contentMode')"><span><b>Image only</b></span></label><label [class.active]="sign.contentMode==='TEXT_ONLY'"><input type="radio" [name]="'signContent-' + sign.id" value="TEXT_ONLY" [formControl]="fieldControl(sign,'contentMode')"><span><b>Text only</b></span></label></div></article></div></div>
              <div class="notice danger" *ngIf="a.error">{{a.error}}</div>
            </section>
            <aside class="output-column preview-column"><div class="preview-card"><div class="preview-document-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"></path><path d="M14 3v5h5M10 12h5M10 16h5"></path></svg></div><h4>Preview summary</h4><div class="preview-summary-row"><span>Reports</span><b>{{approvedSelectedCount(a)}} selected</b></div><div class="preview-summary-row"><span>Output</span><b>{{a.mergeMode==='MERGE' ? 'Merged document' : 'Separate reports'}}</b></div><div class="preview-summary-row"><span>Background</span><b>{{a.withBackground ? 'Enabled' : 'Plain'}}</b></div><div class="preview-summary-row"><span>Cover page</span><b>{{a.includeCoverPage ? 'Included' : 'Not included'}}</b></div><div class="preview-summary-row"><span>Single tests</span><b>{{singleTestPlacementLabel(a.singleTestPlacement)}}</b></div><div class="preview-summary-row" *ngIf="a.signatures.length"><span>Signatures</span><b>{{approvedSelectedSignatures(a).length}} included</b></div><div class="preview-summary-row" *ngIf="approvedSelectedSignatures(a).length"><span>Sign content</span><b>{{signatureContentSummary(a)}}</b></div></div></aside>
          </div>
          <footer class="output-modal-footer"><div class="output-footer-summary"><b>{{approvedSelectedCount(a)}} report{{approvedSelectedCount(a)===1 ? '' : 's'}} selected</b><small>{{a.mergeMode==='MERGE' ? 'Will be merged into one document' : 'Will be generated separately'}}</small></div><div class="output-footer-actions"><button class="btn ghost" type="button" (click)="approvedActionState.set(null)">Cancel</button><button class="btn primary output-primary-action" type="button" [class.whatsapp-solid]="a.action==='WHATSAPP'" (click)="confirmApprovedAction()" [disabled]="busy() || approvedSelectedCount(a)===0">{{approvedActionButton(a.action)}}</button></div></footer>
        </div>
      </div>

      <div #emailComposeBackdrop class="modal-backdrop output-modal-backdrop" *ngIf="emailComposeState() as e" (click)="emailComposeState.set(null)" (keydown.escape)="emailComposeState.set(null)" (wheel)="$event.stopPropagation()" (touchmove)="$event.stopPropagation()">
        <div class="history-modal approved-action-modal rich-output-modal reason-output-modal email-compose-modal" (click)="$event.stopPropagation()">
          <header class="output-modal-header">
            <div class="output-modal-heading">
              <span class="output-modal-icon" aria-hidden="true">✉</span>
              <div>
                <h3>Send report email</h3>
                <p>Edit the message, then send with the PDF attached</p>
              </div>
            </div>
            <button class="output-modal-close" type="button" (click)="emailComposeState.set(null)" aria-label="Close" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
          </header>
          <div class="output-modal-meta">
            <div><span>Bill</span><b>{{e.billNo || '-'}}</b></div>
            <div><span>Patient</span><b>{{e.patientName || '-'}}</b></div>
            <div><span>From</span><b>{{e.fromAddress || 'Not configured'}}</b></div>
            <div *ngIf="e.institutionName"><span>Clinic</span><b>{{e.institutionName}} · {{e.institutionEmail || e.consultantEmail || 'No email on file'}}</b></div>
          </div>
          <div class="output-modal-body">
            <div class="notice warning" *ngIf="!e.configured">Gmail is not configured. Open Settings &amp; Backup, enter the Gmail address and App Password, then Save.</div>
            <div class="compact-setting-block" *ngIf="e.recipients?.length">
              <div class="setting-title"><b>Send this report to</b><small>{{e.askWho ? 'Consultant and clinic both have an email. Choose one, or type a different address below.' : 'This address is filled from Consultants. You can still edit To.'}}</small></div>
              <div class="choice-card-grid compact-choice-grid">
                <label *ngFor="let r of e.recipients" [class.active]="e.chosenRecipient===r.key">
                  <input type="radio" name="emailRecipient" [value]="r.key" [formControl]="fieldControl(e,'chosenRecipient')" (change)="onEmailRecipientChoice(e, r)">
                  <span><b>{{r.label}}</b><small>{{r.email}}</small></span>
                </label>
              </div>
            </div>
            <div class="notice warning" *ngIf="e.recipientDefault==='consultant_institution' && !e.recipients?.length">No consultant email on this bill. Add it under Consultants, or type the address in To.</div>
            <label class="reason-field">To *<input type="email" [formControl]="fieldControl(e,'to')" placeholder="name@email.com" autocomplete="off"></label>
            <label class="reason-field">Subject *<input [formControl]="fieldControl(e,'subject')" placeholder="Lab report"></label>
            <label class="reason-field">Message<textarea rows="8" [formControl]="fieldControl(e,'body')" placeholder="Message sent with the PDF"></textarea></label>
            <div class="notice danger" *ngIf="e.error">{{e.error}}</div>
          </div>
          <footer class="output-modal-footer">
            <div class="output-footer-summary"><b>PDF attached</b><small>Generated with the output settings you just chose</small></div>
            <div class="output-footer-actions">
              <button class="btn ghost" type="button" (click)="emailComposeState.set(null)">Cancel</button>
              <button class="btn primary" type="button" (click)="confirmEmailCompose()" [disabled]="busy() || !e.configured">Send email</button>
            </div>
          </footer>
        </div>
      </div>

      <div class="modal-backdrop confirm-backdrop" *ngIf="resetConfirm() as d" (click)="finishResetConfirm(false)">
        <div class="confirm-card" (click)="$event.stopPropagation()">
          <div class="confirm-top">
            <div class="confirm-icon danger">!</div>
            <button class="icon confirm-x" type="button" (click)="finishResetConfirm(false)">✕</button>
          </div>
          <h3>{{d.title}}</h3>
          <p>{{d.message}}</p>
          <div class="confirm-details">{{d.details}}</div>
          <div class="confirm-actions">
            <button class="btn ghost" type="button" (click)="finishResetConfirm(false)">{{d.cancelText}}</button>
            <button class="btn danger-solid" type="button" (click)="finishResetConfirm(true)">{{d.confirmText}}</button>
          </div>
        </div>
      </div>

      <div #whatsAppHandoffBackdrop class="modal-backdrop output-modal-backdrop whatsapp-output-backdrop" *ngIf="whatsAppHandoff() as h" (click)="h.done || h.cancelled ? closeWhatsAppHandoff() : null" (wheel)="$event.stopPropagation()" (touchmove)="$event.stopPropagation()">
        <div class="history-modal approved-action-modal rich-output-modal whatsapp-output-modal whatsapp-handoff-modal" (click)="$event.stopPropagation()">
          <header class="output-modal-header">
            <div class="output-modal-heading">
              <span class="output-modal-icon whatsapp-output-icon" aria-hidden="true">☏</span>
              <div>
                <h3>{{h.title}}</h3>
                <p>Live status · bill {{h.billNo || '-'}}</p>
              </div>
            </div>
            <button class="output-modal-close" type="button" *ngIf="h.done || h.cancelled" (click)="closeWhatsAppHandoff()" aria-label="Close">✕</button>
          </header>
          <div class="whatsapp-handoff-progress-bar"><span [style.width.%]="h.progress"></span></div>
          <div class="output-modal-body whatsapp-handoff-body">
            <ul class="whatsapp-handoff-steps">
              <li *ngFor="let s of h.steps" [class.running]="s.status==='running'" [class.done]="s.status==='done'" [class.error]="s.status==='error'" [class.skipped]="s.status==='skipped'">
                <b>{{s.status==='running' ? '…' : s.status==='done' ? '✓' : s.status==='error' ? '!' : s.status==='skipped' ? '–' : '○'}}</b>
                <div>
                  <strong>{{s.label}}</strong>
                  <small *ngIf="s.detail">{{s.detail}}</small>
                </div>
              </li>
            </ul>
            <div class="whatsapp-handoff-clipboard" [class.ok]="h.clipboardCopied===true" [class.bad]="h.clipboardCopied===false" *ngIf="h.clipboardCopied!==null">
              <span>Clipboard</span>
              <b>{{h.clipboardCopied ? (h.clipboardMode==='file' ? 'Copied — press Ctrl+V in WhatsApp Desktop to attach' : 'Path copied (attach file manually if paste fails)') : 'Not copied — attach the saved PDF manually'}}</b>
            </div>
            <div class="notice" *ngIf="h.summary">{{h.summary}}</div>
            <div class="notice danger" *ngIf="h.error">{{h.error}}</div>
            <div class="whatsapp-handoff-path" *ngIf="h.exportPath"><span>PDF</span><code>{{h.exportPath}}</code></div>
          </div>
          <footer class="output-modal-footer" *ngIf="h.done || h.cancelled">
            <div class="output-footer-summary"><b>{{h.cancelled ? 'Cancelled' : 'Handoff finished'}}</b><small>{{h.clipboardCopied ? 'You can paste the PDF in the open chat.' : 'Open the saved PDF if you need to attach it manually.'}}</small></div>
            <div class="output-footer-actions"><button class="btn whatsapp-solid" type="button" (click)="closeWhatsAppHandoff()">Close</button></div>
          </footer>
        </div>
      </div>

      <div #whatsAppPromptBackdrop class="modal-backdrop output-modal-backdrop whatsapp-output-backdrop" *ngIf="whatsAppPrompt() as w" (click)="closeWhatsAppPrompt()" (wheel)="$event.stopPropagation()" (touchmove)="$event.stopPropagation()">
        <div class="history-modal approved-action-modal rich-output-modal whatsapp-output-modal" (click)="$event.stopPropagation()">
          <header class="output-modal-header">
            <div class="output-modal-heading">
              <span class="output-modal-icon whatsapp-output-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.9L2 22l5.25-1.38A9.9 9.9 0 1 0 12.04 2Zm0 1.8a8.1 8.1 0 0 1 6.9 12.3l-.3.46.2.96-1.1.63-.93.22-.48.29a8.1 8.1 0 1 1-4.29-14.86Zm-2.8 3.4c-.22 0-.58.08-.88.4-.3.32-1.14 1.11-1.14 2.7 0 1.6 1.17 3.14 1.33 3.35.17.22 2.26 3.62 5.57 4.93 2.75 1.09 3.31.87 3.91.82.6-.05 1.94-.79 2.21-1.55.28-.76.28-1.41.2-1.55-.08-.14-.3-.22-.63-.38-.33-.17-1.94-.96-2.24-1.07-.3-.1-.52-.16-.74.16-.22.32-.85 1.07-1.04 1.29-.19.22-.38.25-.71.08-.33-.16-1.38-.51-2.63-1.62-1-.89-1.68-1.98-1.88-2.31-.2-.33-.02-.5.15-.67.15-.15.33-.38.5-.57.16-.19.22-.32.33-.54.11-.22.05-.41-.03-.57-.08-.16-.74-1.78-1.01-2.44-.26-.63-.53-.54-.74-.55Z"/></svg>
              </span>
              <div>
                <h3>{{w.purpose==='report' ? 'WhatsApp number' : 'Open WhatsApp'}}</h3>
                <p>{{w.purpose==='report' ? 'No mobile on file · enter a number to continue' : 'No mobile number is saved · enter a number to open the chat'}}</p>
              </div>
            </div>
            <button class="output-modal-close" type="button" (click)="closeWhatsAppPrompt()" aria-label="Close" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
          </header>

          <div class="output-modal-meta">
            <div><span>Patient</span><b>{{w.patientName || '-'}}</b></div>
            <div><span>Bill</span><b>{{w.billNo || '-'}}</b></div>
            <div><span>Action</span><b>{{w.purpose==='report' ? 'Send report PDF' : 'Open chat only'}}</b></div>
          </div>

          <div class="output-modal-body whatsapp-output-body">
            <section class="output-column settings-column whatsapp-main-column">
              <div class="output-column-head">
                <div>
                  <h4>Mobile number</h4>
                  <p>Use the patient&apos;s WhatsApp number. Country code is added for 10-digit Indian numbers.</p>
                </div>
              </div>
              <label class="whatsapp-phone-field">
                <span>Mobile number</span>
                <div class="whatsapp-phone-input">
                  <em>+91</em>
                  <input type="tel" inputmode="tel" autocomplete="tel" maxlength="15" placeholder="98765 43210" [formControl]="whatsAppMobileControl" (keydown.enter)="confirmWhatsAppPrompt()" data-whatsapp-autofocus="1">
                </div>
                <small>Example: 9876543210 · do not include spaces or symbols</small>
              </label>
              <div class="notice danger" *ngIf="w.error">{{w.error}}</div>
            </section>

            <aside class="output-column preview-column">
              <div class="preview-card">
                <div class="preview-document-icon whatsapp-preview-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.9L2 22l5.25-1.38A9.9 9.9 0 1 0 12.04 2Z"/></svg>
                </div>
                <h4>WhatsApp handoff</h4>
                <div class="preview-summary-row"><span>Patient</span><b>{{w.patientName || '-'}}</b></div>
                <div class="preview-summary-row"><span>Bill</span><b>{{w.billNo || '-'}}</b></div>
                <div class="preview-summary-row"><span>Opens</span><b>WhatsApp chat</b></div>
                <div class="preview-summary-row"><span>Next</span><b>{{w.purpose==='report' ? 'Export PDF · copy · open' : 'Contact only'}}</b></div>
              </div>
            </aside>
          </div>

          <footer class="output-modal-footer">
            <div class="output-footer-summary">
              <b>{{w.purpose==='report' ? 'Continue to export' : 'Open WhatsApp contact'}}</b>
              <small>{{w.purpose==='report' ? 'After this, live status shows export and clipboard copy.' : 'Contact only — no report PDF.'}}</small>
            </div>
            <div class="output-footer-actions">
              <button class="btn ghost" type="button" (click)="closeWhatsAppPrompt()">Cancel</button>
              <button class="btn whatsapp-solid output-primary-action" type="button" (click)="confirmWhatsAppPrompt()" [disabled]="busy()">{{w.purpose==='report' ? 'Continue' : 'Open WhatsApp'}}</button>
            </div>
          </footer>
        </div>
      </div>
    </section>
  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`${DATE_RANGE_FILTER_STYLES}`]
})
export class ReportTypingPageComponent implements OnInit, OnDestroy {
  private readonly uiDialog = inject(UiDialogService);
  @ViewChild(ReportTypingEntryComponent) typingEntry?: ReportTypingEntryComponent;
  @ViewChild(QuickBarcodeModalComponent) private quickBarcodeModal?: QuickBarcodeModalComponent;

  private static readonly PAGE_STATE_KEY = 'report-typing-queue';
  private outputModalBackdropElement: HTMLElement | null = null;
  private emailComposeBackdropElement: HTMLElement | null = null;
  private whatsAppPromptBackdropElement: HTMLElement | null = null;
  private whatsAppHandoffBackdropElement: HTMLElement | null = null;
  private previousBodyOverflow = '';

  private anyOutputOverlayOpen() {
    return !!(this.outputModalBackdropElement || this.emailComposeBackdropElement || this.whatsAppPromptBackdropElement || this.whatsAppHandoffBackdropElement);
  }

  @ViewChild('outputModalBackdrop')
  set outputModalBackdrop(ref: ElementRef<HTMLElement> | undefined) {
    const element = ref?.nativeElement ?? null;
    if (element && element !== this.outputModalBackdropElement) {
      this.outputModalBackdropElement = element;
      this.previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      document.body.appendChild(element);
      return;
    }

    if (!element && this.outputModalBackdropElement) {
      this.outputModalBackdropElement = null;
      if (!this.anyOutputOverlayOpen()) {
        document.body.style.overflow = this.previousBodyOverflow;
      }
    }
  }

  @ViewChild('emailComposeBackdrop')
  set emailComposeBackdrop(ref: ElementRef<HTMLElement> | undefined) {
    const element = ref?.nativeElement ?? null;
    if (element && element !== this.emailComposeBackdropElement) {
      this.emailComposeBackdropElement = element;
      this.previousBodyOverflow = document.body.style.overflow || this.previousBodyOverflow;
      document.body.style.overflow = 'hidden';
      document.body.appendChild(element);
      return;
    }

    if (!element && this.emailComposeBackdropElement) {
      this.emailComposeBackdropElement = null;
      if (!this.anyOutputOverlayOpen()) {
        document.body.style.overflow = this.previousBodyOverflow;
      }
    }
  }

  @ViewChild('whatsAppPromptBackdrop')
  set whatsAppPromptBackdrop(ref: ElementRef<HTMLElement> | undefined) {
    const element = ref?.nativeElement ?? null;
    if (element && element !== this.whatsAppPromptBackdropElement) {
      this.whatsAppPromptBackdropElement = element;
      this.previousBodyOverflow = document.body.style.overflow || this.previousBodyOverflow;
      document.body.style.overflow = 'hidden';
      document.body.appendChild(element);
      return;
    }

    if (!element && this.whatsAppPromptBackdropElement) {
      this.whatsAppPromptBackdropElement = null;
      if (!this.anyOutputOverlayOpen()) {
        document.body.style.overflow = this.previousBodyOverflow;
      }
    }
  }

  @ViewChild('whatsAppHandoffBackdrop')
  set whatsAppHandoffBackdrop(ref: ElementRef<HTMLElement> | undefined) {
    const element = ref?.nativeElement ?? null;
    if (element && element !== this.whatsAppHandoffBackdropElement) {
      this.whatsAppHandoffBackdropElement = element;
      this.previousBodyOverflow = document.body.style.overflow || this.previousBodyOverflow;
      document.body.style.overflow = 'hidden';
      document.body.appendChild(element);
      return;
    }

    if (!element && this.whatsAppHandoffBackdropElement) {
      this.whatsAppHandoffBackdropElement = null;
      if (!this.anyOutputOverlayOpen()) {
        document.body.style.overflow = this.previousBodyOverflow;
      }
    }
  }

  constructor(private sanitizer: DomSanitizer, private snackBar: MatSnackBar, private overlay: Overlay) {
    this.resultOverlayScrollStrategy = this.overlay.scrollStrategies.reposition();
    this.queueFilterSubs.push(
      this.queueFilterForm.controls.search.valueChanges.subscribe(value => {
        this.reportSearch = String(value ?? '');
        this.queueSearchOpen = !!this.reportSearch.trim();
        this.queueSearchActiveIndex = 0;
        if (this.suppressSearchReload) return;
        this.searchExact = false;
        if (this.quickReporting) {
          this.resetQueuePage();
          if (this.searchReloadTimer) window.clearTimeout(this.searchReloadTimer);
          this.searchReloadTimer = window.setTimeout(() => { void this.loadReports(); }, 250);
        } else {
          this.ensureQueuePageInRange();
        }
      }),
      this.queueFilterForm.controls.fromDate.valueChanges.subscribe(value => { this.fromDate = value; this.onDateFilterChanged(); }),
      this.queueFilterForm.controls.toDate.valueChanges.subscribe(value => { this.toDate = value; this.onDateFilterChanged(); })
    );
  }
  private dateRangeRestored = false;
  private dateReloadTimer: any = null;
  private searchReloadTimer: any = null;
  private queueFilterSubs: { unsubscribe: () => void }[] = [];
  private suppressSearchReload = false;
  /** Suggestion pick → exact DB match; typing → LIKE. */
  private searchExact = false;
  /** Server-backed page per Quick queue (Pending / Finished × bill|report view). Survives open/edit/back. */
  private queuePageMemory: Record<string, number> = {};
  queuePage = 1;
  queuePageSize = 25;
  /** Total rows for current queue tab from DB (not just the current page). */
  queueTotal = 0;
  queueCounts: Record<string, number> = { DRAFT: 0, APPROVED: 0 };
  /** True while the report queue is fetching from DB (separate from action busy). */
  queueLoading = signal(false);
  private queueLoadGen = 0;
  @Output() changed = new EventEmitter<void>();
  reports = signal<any[]>([]);
  quickReporting = false;
  interpretationPrinting = { test: false, profile: false };
  interpretationFontFamily = 'Roboto';
  interpretationFontSize = 9;
  departmentPriorityByName = new Map<string, number>();
  quickSingleTestPlacement: 'TOP' | 'DEPARTMENT' = 'DEPARTMENT';
  reportLogs = signal<any[]>([]);
  selectedReport = signal<ReportVm | null>(null);
  workspaceMode = signal<WorkspaceMode>('ENTRY');
  /** Compact grid (default) or the older detailed rows; remembered on this computer. */
  entryGrid = signal(localStorage.getItem('lims-report-entry-layout') !== 'detailed');
  entryGridActive(): boolean { return this.entryGrid() && this.workspaceMode() === 'ENTRY'; }
  setEntryGrid(grid: boolean) {
    this.entryGrid.set(grid);
    localStorage.setItem('lims-report-entry-layout', grid ? 'grid' : 'detailed');
  }
  /** Counts ticked tests only; unticked ones are not being typed now. */
  enteredCount(report: ReportVm): number { return this.reportableItems(report).filter((x: any) => x.selected_for_entry !== false && !!this.typedResultText(x)).length; }
  /** The result as the typist sees it in the box (option label, not the stored code). */
  typedResultText(item: any): string {
    if (this.isOptionInput(item)) return this.optionSelectedValue(item);
    if (this.isSearchSelectInput(item)) return String(this.searchSelectEngine.display(item) || '').trim();
    return String(item?.result_value ?? '').trim();
  }
  returnUncheckedToPending = false;
  busy = signal(false);
  errorMessage = signal('');
  successMessage = signal('');
  criticalNotice = signal('');
  historyState = signal<HistoryState>(null);
  /** Prefetched last-previous rows keyed by test_id — chips read this without resetting the report VM. */
  previousByTestId = signal<Record<string, any>>({});
  private prefetchGen = 0;
  private prefetchIdleHandle: number | null = null;
  readonly historyOnReportCountOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  /** Keep in sync with electron MAX_HISTORY_ON_REPORT_TESTS — count of tests with history chart/table per PDF. */
  readonly maxHistoryOnReportTests = 50;
  historyPagesNamesOpen = signal(false);
  /** Active Masters Chart Link groups that match ≥2 tests on the open report. */
  availableChartLinks = signal<Array<{ id: number; name: string; memberNames: string[] }>>([]);
  pdfPreview = signal<PdfPreviewState>(null);
  reopenState = signal<ReopenState>(null);
  rejectState = signal<RejectState>(null);
  recheckRequestState = signal<RecheckRequestState>(null);
  resetConfirm = signal<ResetConfirmState>(null);
  whatsAppPrompt = signal<WhatsAppPromptState>(null);
  whatsAppHandoff = signal<WhatsAppHandoffState>(null);
  readonly whatsAppMobileControl = new FormControl('', { nonNullable: true });
  private whatsAppHandoffUnsub: (() => void) | null = null;
  approvedActionState = signal<ApprovedActionState>(null);
  emailComposeState = signal<EmailComposeState>(null);
  approvedQueueMenu = signal<{row:any; style:Record<string,string>}|null>(null);
  private resetConfirmResolver: ((value: boolean) => void) | null = null;
  private whatsAppPromptResolver: ((value: string | null) => void) | null = null;
  reportStatus: ReportQueueStatus = 'DRAFT';
  reportQueueView: 'BILL' | 'REPORT' = 'BILL';
  recheckEntryMode = false;
  reportSearch = '';
  reportSearchField: QueueSearchField = 'NAME';
  queueSearchOpen = false;
  queueSearchActiveIndex = 0;
  private queueInitialized = false;
  private queuedPatientNav: { billNo: string; status?: string; focusDate?: string; reportNo?: string } | null = null;
  readonly queueSearchFieldOptions: { value: QueueSearchField; label: string }[] = [
    { value: 'NAME', label: 'Name' },
    { value: 'BILL_NO', label: 'Bill No' },
    { value: 'MOBILE', label: 'Mobile No' },
    { value: 'PATIENT_ID', label: 'Patient ID' },
    { value: 'CONSULTANT', label: 'Referrer' },
  ];
  fromDate = DateTimeSettingsService.nowInputValue().slice(0, 10);
  toDate = DateTimeSettingsService.nowInputValue().slice(0, 10);
  queueDateError = '';
  readonly queueFilterForm = new FormGroup({
    search: new FormControl('', { nonNullable:true }),
    fromDate: new FormControl(this.fromDate, { nonNullable:true }),
    toDate: new FormControl(this.toDate, { nonNullable:true })
  });
  logFilter: 'ALL' | 'RESULT' | 'CORRECTION' | 'RECHECK' | 'DELIVERY' | 'CANCEL' = 'ALL';
  queueExpanded = new Set<string>();
  pendingSummarySelected = new Set<string>();
  queueDetails: Record<number, ReportVm> = {};
  resultOptionPanelKey = '';
  readonly resultOverlayPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 6 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -6 },
  ];
  resultOverlayScrollStrategy!: ScrollStrategy;
  resultOptionDrafts: Record<string, string> = {};
  resultOptionActiveIndex: Record<string, number> = {};
  resultSearchDrafts: Record<string, string> = {};
  private readonly optionEngine = new OptionInputEngine();
  private readonly optionTextControls = new WeakMap<object, FormControl<string>>();
  private readonly reactiveGroups = new WeakMap<object, FormGroup>();
  private readonly controlCallbacks = new WeakMap<FormControl<any>, (value:any)=>void>();
  private readonly searchControls = new WeakMap<object, FormControl<string>>();
  private readonly collectionTimeGroups = new WeakMap<object, FormGroup>();
  private readonly reportedTimeGroups = new WeakMap<object, FormGroup>();
  readonly collectionHourOptions = Array.from({ length: 12 }, (_, i) => i + 1);
  readonly collectionMinuteOptions = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
  private readonly searchSelectEngine = new SearchSelectInputEngine();
  private resultPanelCloseTimers: Record<string, any> = {};
  outsourceVendors: any[] = [];
  private errorListener = (event: ErrorEvent) => this.showError(event?.message || 'Unexpected reporting error.');
  private rejectionListener = (event: PromiseRejectionEvent) => this.showError(event?.reason?.message || String(event?.reason || 'Unexpected reporting error.'));

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent) {
    if (!this.queueSearchOpen) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('#reportQueueSearchArea')) return;
    this.queueSearchOpen = false;
  }

  openApprovedQueueMenu(event:MouseEvent, row:any){
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget as HTMLElement;
    const rect = trigger.getBoundingClientRect();
    const width = 250;
    const preferredHeight = 380;
    const margin = 12;
    const vw = document.documentElement.clientWidth || window.innerWidth || 1024;
    const vh = document.documentElement.clientHeight || window.innerHeight || 720;
    const menuHeight = Math.max(220, Math.min(preferredHeight, vh - margin * 2));
    const left = Math.max(margin, Math.min(rect.right - width, vw - width - margin));
    let top = rect.bottom + 8;
    if(top + menuHeight > vh - margin) top = rect.top - menuHeight - 8;
    if(top < margin) top = Math.max(margin, vh - menuHeight - margin);
    this.approvedQueueMenu.set({row, style:{left:`${Math.round(left)}px`, top:`${Math.round(top)}px`, maxHeight:`${Math.round(menuHeight)}px`}});
  }
  closeApprovedQueueMenu(){ this.approvedQueueMenu.set(null); }
  approvedQueueMenuDo(action: ApprovedAction | 'REJECT'){
    const menu = this.approvedQueueMenu();
    if(!menu) return;
    const id = this.primaryApprovedReportId(menu.row);
    this.closeApprovedQueueMenu();
    const result = action === 'REJECT' ? this.startCorrectionFromQueue(id) : this.startApprovedAction(id, action);
    if(result && typeof (result as any).then === 'function') (result as any).catch((err:any)=>this.showError(err?.message || String(err || 'Action failed.')));
  }
  async ngOnInit() {
    window.addEventListener('error', this.errorListener);
    window.addEventListener('unhandledrejection', this.rejectionListener);
    this.restorePageState();
    this.restoreDateRangeForStatus(this.reportStatus);
    await this.loadOutsourceVendors();
    await this.loadReports();
    this.queueInitialized = true;
    if (this.queuedPatientNav) {
      const nav = this.queuedPatientNav;
      this.queuedPatientNav = null;
      await this.applyPatientNavFocus(nav);
    }
  }
  async loadOutsourceVendors() { const api:any = window.limsApi as any; this.outsourceVendors = api.listOutsourceVendors ? await api.listOutsourceVendors() : []; }
  ngOnDestroy() {
    this.cancelPrefetchPreviousResults();
    this.setReportingModalOpen(false);
    this.persistPageState();
    document.body.style.overflow = this.previousBodyOverflow;
    this.outputModalBackdropElement = null;
    this.emailComposeBackdropElement = null;
    this.whatsAppPromptBackdropElement = null;
    this.whatsAppHandoffBackdropElement = null;
    this.whatsAppHandoffUnsub?.();
    this.whatsAppHandoffUnsub = null;
    window.removeEventListener('error', this.errorListener);
    window.removeEventListener('unhandledrejection', this.rejectionListener);
    if (this.dateReloadTimer) window.clearTimeout(this.dateReloadTimer);
    if (this.searchReloadTimer) window.clearTimeout(this.searchReloadTimer);
    for (const sub of this.queueFilterSubs.splice(0)) {
      try { sub.unsubscribe(); } catch { /* ignore */ }
    }
  }

  private persistPageState() {
    this.rememberQueuePage();
    savePageListState(ReportTypingPageComponent.PAGE_STATE_KEY, {
      page: this.queuePage,
      pageSize: this.queuePageSize,
      reportStatus: this.reportStatus,
      reportQueueView: this.reportQueueView,
      reportSearch: this.reportSearch,
      reportSearchField: this.reportSearchField,
      searchExact: this.searchExact,
      queuePageMemory: { ...this.queuePageMemory },
      logFilter: this.logFilter
    });
  }
  private restorePageState() {
    const saved = loadPageListState<{
      page?: number;
      pageSize?: number;
      reportStatus?: ReportQueueStatus;
      reportQueueView?: 'BILL' | 'REPORT';
      reportSearch?: string;
      reportSearchField?: QueueSearchField;
      searchExact?: boolean;
      queuePageMemory?: Record<string, number>;
      logFilter?: 'ALL' | 'RESULT' | 'CORRECTION' | 'RECHECK' | 'DELIVERY' | 'CANCEL';
    }>(ReportTypingPageComponent.PAGE_STATE_KEY);
    if (!saved) return;
    if ([10, 25, 50, 100].includes(Number(saved.pageSize))) this.queuePageSize = Number(saved.pageSize);
    if (['DRAFT', 'TYPED', 'RECHECK', 'APPROVED', 'CANCELLED', 'LOG'].includes(String(saved.reportStatus || ''))) {
      this.reportStatus = saved.reportStatus as ReportQueueStatus;
    }
    if (saved.reportQueueView === 'BILL' || saved.reportQueueView === 'REPORT') this.reportQueueView = saved.reportQueueView;
    if (['NAME', 'BILL_NO', 'MOBILE', 'PATIENT_ID', 'CONSULTANT'].includes(String(saved.reportSearchField || ''))) {
      this.reportSearchField = saved.reportSearchField as QueueSearchField;
    }
    if (saved.queuePageMemory && typeof saved.queuePageMemory === 'object') {
      this.queuePageMemory = { ...saved.queuePageMemory };
    }
    this.searchExact = !!saved.searchExact;
    this.reportSearch = String(saved.reportSearch || '');
    this.queueFilterForm.controls.search.setValue(this.reportSearch, { emitEvent: false });
    if (['ALL', 'RESULT', 'CORRECTION', 'RECHECK', 'DELIVERY', 'CANCEL'].includes(String(saved.logFilter || ''))) {
      this.logFilter = saved.logFilter as any;
    }
    this.queuePage = Math.max(1, Math.floor(Number(saved.page) || this.queuePageMemory[this.queuePageMemoryKey()] || 1));
  }
  private cleanErrorMessage(message: any, fallback = 'Unexpected reporting error.'): string {
    const raw = String(message || fallback || '').trim();
    return raw
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error occurred in handler for '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim() || fallback;
  }
  showError(message: string) {
    const clean = this.cleanErrorMessage(message);
    // Do not render the old inline "Reporting error" banner above the tabs.
    // Errors are shown only as Angular Material snack bars.
    this.errorMessage.set('');
    this.successMessage.set('');
    this.snackBar.open(clean, 'Close', {
      duration: 7000,
      horizontalPosition: 'right',
      verticalPosition: 'top',
      panelClass: ['reporting-snack', 'reporting-snack-error']
    });
  }
  showSuccess(message: string) {
    const clean = String(message || 'Done.').trim() || 'Done.';
    // Do not render the old inline "Reporting updated" banner above the tabs.
    // Success messages are shown only as Angular Material snack bars.
    this.successMessage.set('');
    this.errorMessage.set('');
    this.snackBar.open(clean, 'OK', {
      duration: 3500,
      horizontalPosition: 'right',
      verticalPosition: 'top',
      panelClass: ['reporting-snack', 'reporting-snack-success']
    });
  }
  async runAction<T>(action: () => Promise<T>, fallback: string): Promise<T | null> { if (this.busy()) return null; this.busy.set(true); this.errorMessage.set(''); this.successMessage.set(''); try { return await action(); } catch (err:any) { console.error('[Reporting]', err); this.showError(err?.message || fallback); return null; } finally { this.busy.set(false); } }

  askResetConfirm(): Promise<boolean> {
    this.resetConfirm.set({
      title: 'Reset test data?',
      message: 'This will clear Billing, Collection and Reporting transaction data for testing.',
      details: 'Master configuration, tests, profiles, patients, vendors and settings will not be deleted.',
      confirmText: 'Clear test data',
      cancelText: 'Cancel'
    });
    return new Promise(resolve => this.resetConfirmResolver = resolve);
  }
  finishResetConfirm(value: boolean) {
    this.resetConfirm.set(null);
    const resolve = this.resetConfirmResolver;
    this.resetConfirmResolver = null;
    resolve?.(value);
  }

  private askInlineConfirm(options: ResetConfirmState): Promise<boolean> {
    if (!options) return Promise.resolve(false);
    this.resetConfirm.set(options);
    return new Promise(resolve => this.resetConfirmResolver = resolve);
  }

  private focusReportModalTextarea(kind: 'reject' | 'reopen') {
    const selector = `textarea[data-report-autofocus="${kind}"]`;
    let tries = 0;
    const focus = () => {
      tries += 1;
      const el = document.querySelector(selector) as HTMLTextAreaElement | null;
      if (el) {
        el.focus({ preventScroll: true });
        el.select?.();
        return;
      }
      if (tries < 8) window.setTimeout(focus, 50);
    };
    window.setTimeout(focus, 80);
  }

  async resetWorkflowData() {
    const ok = await this.askResetConfirm();
    if (!ok) return;
    const api:any = window.limsApi as any;
    if (!api.resetWorkflowData) { this.showError('Reset action is not available in this build.'); return; }
    const result = await this.runAction(async()=>api.resetWorkflowData(), 'Unable to reset test workflow data.');
    if (!result) return;
    this.selectedReport.set(null); this.reportStatus='DRAFT'; await this.loadReports(); this.changed.emit(); this.showSuccess('Billing, Collection and Reporting test data cleared. Master setup is untouched.');
  }

  quickBarcodeStatus(r:any): string { return String(r?.quick_barcode_status || 'PENDING').toUpperCase(); }
  quickBarcodeLabel(r:any): string {
    const status = this.quickBarcodeStatus(r);
    if (status === 'GENERATED') return 'Barcode done';
    if (status === 'PARTIAL') return `Barcode ${+r?.quick_barcode_generated_count || 0}/${(+r?.quick_barcode_generated_count || 0) + (+r?.quick_barcode_pending_count || 0)}`;
    return 'Barcode pending';
  }
  quickBarcodeHasGenerated(r:any): boolean { return ['GENERATED','PARTIAL'].includes(this.quickBarcodeStatus(r)) || (+r?.quick_barcode_generated_count || 0) > 0; }

  openQuickBarcode(row: any, mode: 'GENERATE' | 'RESET') {
    if (!this.quickReporting) return;
    const api: any = window.limsApi as any;
    if (!api.quickBarcodeState) { this.showError('Quick Reporting barcode service is not available in this build.'); return; }
    this.quickBarcodeModal?.open(row, mode, {
      runGenerate: (billId, payload) => this.runAction(async () => api.quickBarcodeGenerate(billId, payload), 'Unable to generate barcode.'),
      runReset: (billId, payload) => this.runAction(async () => api.quickBarcodeReset(billId, payload), 'Unable to reset barcode.'),
      askConfirm: (options) => this.askInlineConfirm(options),
      showError: (message) => this.showError(message),
    });
  }

  async onQuickBarcodeCompleted(message: string) {
    await this.loadReports();
    this.showSuccess(message);
  }

  private htmlSafe(value:any): string { return String(value ?? '').replace(/[&<>"']/g, (ch:string)=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' } as any)[ch]); }
  private prettySampleId(value:any): string { const s=String(value || '').replace(/\D/g,''); return s.length > 4 ? s.replace(/(.{2})/g,'$1-').replace(/-$/,'') : this.htmlSafe(value || '-'); }
  private async openGeneratedPdfFromHtml(html:string, title:string, filePrefix:string, fallback:string, options:any = {}){
    const api:any = window.limsApi as any;
    if (!api.htmlToPdfOpen) { this.showError('PDF generator is not available in this build. Rebuild Electron after applying the patch.'); return; }
    await this.runAction(async()=>{
      const file = await api.htmlToPdfOpen({ html, title, filePrefix, pageSize:'A4', printBackground:true, preferCSSPageSize:true, open:true, ...options });
      if (!file) throw new Error('No PDF file was generated.');
      return file;
    }, fallback);
  }

  private async buildQuickBarcodeLabelHtml(rows:any[]): Promise<{ html:string; count:number; bills:number } | null> {
    const api:any = window.limsApi as any;
    if (!api.quickBarcodeState) { this.showError('Quick Reporting barcode service is not available in this build.'); return null; }
    const labels:string[] = [];
    let billCount = 0;
    for (const row of rows) {
      const state = await api.quickBarcodeState(row.id);
      const groups = (state?.generated_collections || []).filter((g:any)=>String(g?.sample_id || '').trim());
      if (!groups.length) continue;
      billCount += 1;
      for (const g of groups) {
        const sampleId = String(g.sample_id || '').trim();
        const tests = (g.items || []).map((x:any)=>this.htmlSafe(x.test_name || '')).filter(Boolean).join(', ');
        labels.push(`<section class="label"><div class="label-head"><b>${this.htmlSafe(row.patient_name || '-')}</b><span>${this.htmlSafe(row.bill_no || '-')}</span></div><div class="sample">${this.htmlSafe(sampleId)}</div><div class="barcode">${code128Svg(sampleId)}</div><div class="label-foot"><b>${this.htmlSafe(g.specimen_name || 'Specimen')}</b><span>${this.htmlSafe(g.collection_type || 'Random')} ${this.htmlSafe(g.collection_time || '')}</span></div><div class="tests">${tests}</div></section>`);
      }
    }
    if (!labels.length) return { html:'', count:0, bills:billCount };
    const html=`<html><head><title>Barcode Labels</title><style>@page{size:50mm 25mm;margin:0}*{box-sizing:border-box}html,body{width:50mm;margin:0;padding:0;background:#fff;color:#111;font-family:Arial,sans-serif}.label{width:50mm;height:25mm;padding:1.25mm 1.5mm;overflow:hidden;page-break-after:always;break-after:page}.label-head{display:flex;justify-content:space-between;gap:1.5mm;font-size:5.2pt;line-height:1.1;white-space:nowrap;overflow:hidden}.label-head b{max-width:31mm;overflow:hidden;text-overflow:ellipsis}.sample{text-align:center;font-size:8.8pt;font-weight:900;letter-spacing:.7pt;line-height:1;margin-top:.7mm}.barcode{width:45mm;height:9.4mm;margin:.8mm auto .6mm;overflow:hidden}.barcode svg{display:block;width:100%;height:100%}.label-foot{display:flex;justify-content:space-between;gap:1mm;font-size:5.2pt;line-height:1.1;white-space:nowrap;overflow:hidden}.label-foot b{max-width:22mm;overflow:hidden;text-overflow:ellipsis}.label-foot span{max-width:22mm;overflow:hidden;text-overflow:ellipsis}.tests{font-size:4.8pt;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:.35mm}</style></head><body>${labels.join('')}</body></html>`;
    return { html, count:labels.length, bills:billCount };
  }

  async printQuickBarcodeForBill(row:any){
    const result = await this.runAction(async()=>this.buildQuickBarcodeLabelHtml([row]), 'Unable to load generated barcode details.');
    if (!result) return;
    if (!result.count) { this.showError('No generated barcode found for this bill.'); return; }
    await this.openGeneratedPdfFromHtml(result.html, `Barcode ${row.bill_no || ''}`, `barcode-${row.bill_no || row.id || 'bill'}`, 'Unable to generate barcode PDF.', { pageSize:'CSS', width:240, height:140 });
  }

  async printBulkQuickBarcodeSelected(){
    const rows = this.pendingSummarySelectedRows();
    if (!rows.length) { this.showError('Select one or more pending reports.'); return; }
    const result = await this.runAction(async()=>this.buildQuickBarcodeLabelHtml(rows), 'Unable to load selected barcode details.');
    if (!result) return;
    if (!result.count) { this.showError('No generated barcodes found in the selected pending reports.'); return; }
    const now = DateTimeSettingsService.nowInputValue();
    await this.openGeneratedPdfFromHtml(result.html, 'Bulk Barcode Labels', `bulk-barcodes-${now.slice(0,10)}`, 'Unable to generate bulk barcode PDF.', { pageSize:'CSS', width:240, height:140 });
  }

  async reload() { await this.loadReports(); }

  private dateRangeStorageKey(status: ReportQueueStatus = this.reportStatus): string {
    const mode = this.quickReporting ? 'quick' : 'normal';
    return `lims.reportTyping.dateRange.${mode}.${String(status || 'DRAFT').toUpperCase()}`;
  }

  private validInputDate(value: any): string {
    const raw = String(value || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
  }

  private restoreDateRangeForStatus(status: ReportQueueStatus = this.reportStatus) {
    try {
      const raw = localStorage.getItem(this.dateRangeStorageKey(status));
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const today = DateTimeSettingsService.nowInputValue().slice(0, 10);
      const savedOn = this.validInputDate(parsed?.savedOn);
      let from = this.validInputDate(parsed?.fromDate);
      let to = this.validInputDate(parsed?.toDate);
      // Roll yesterday's default one-day filter forward, but preserve intentional custom/history ranges.
      if (savedOn && savedOn !== today && from === savedOn && to === savedOn) {
        from = today;
        to = today;
      }
      if (from) this.fromDate = from;
      if (to) this.toDate = to;
      this.queueFilterForm.patchValue({fromDate:this.fromDate,toDate:this.toDate},{emitEvent:false});
      this.saveDateRangeForStatus(status);
    } catch {}
  }

  private saveDateRangeForStatus(status: ReportQueueStatus = this.reportStatus) {
    try {
      localStorage.setItem(this.dateRangeStorageKey(status), JSON.stringify({
        fromDate: this.validInputDate(this.fromDate),
        toDate: this.validInputDate(this.toDate),
        savedOn: DateTimeSettingsService.nowInputValue().slice(0, 10)
      }));
    } catch {}
  }


  openDatePicker(event: Event) { openNativeDatePicker(event); }

  ensureReportCollectionDateTime(report: any): string {
    const current = DateTimeSettingsService.toInputDateTime(report?.collected_at);
    if (current) {
      report.collected_at = current;
      return current;
    }
    const fallback = DateTimeSettingsService.toInputDateTime(report?._collected_at_baseline || report?.bill_date) || DateTimeSettingsService.nowInputValue();
    report.collected_at = fallback;
    return fallback;
  }
  private reportCollectionTimeParts(report: any): { date: string; hour24: number; minute: string } {
    const raw = String(this.ensureReportCollectionDateTime(report) || '').trim();
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})/);
    if (match) return { date: match[1], hour24: Number(match[2]) || 0, minute: match[3] };
    const now = DateTimeSettingsService.nowInputValue();
    const fallback = now.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    return { date: fallback?.[1] || '', hour24: Number(fallback?.[2] || 0), minute: fallback?.[3] || '00' };
  }
  private writeReportCollectionDateTime(report: any, date: string, hour24: number, minute: string) {
    if (!report._collected_at_baseline) report._collected_at_baseline = DateTimeSettingsService.toInputDateTime(report.collected_at) || report.collected_at;
    const hour = Math.max(0, Math.min(23, Number(hour24) || 0));
    const minutes = String(minute || '00').padStart(2, '0').slice(0, 2);
    const day = String(date || '').slice(0, 10) || DateTimeSettingsService.nowInputValue().slice(0, 10);
    report.collected_at = `${day}T${String(hour).padStart(2, '0')}:${minutes}`;
    report.collected_at_overridden = 1;
    report.collected_time_source = 'CURRENT';
    report._collected_source_dirty = true;
  }
  setReportCollectionDateOnly(report: any, value: string) {
    const parts = this.reportCollectionTimeParts(report);
    this.writeReportCollectionDateTime(report, String(value || '').slice(0, 10), parts.hour24, parts.minute);
  }
  setReportCollectionHour12(report: any, value: number) {
    const parts = this.reportCollectionTimeParts(report);
    const hour12 = Math.max(1, Math.min(12, Number(value) || 12));
    let hour24 = hour12 % 12;
    if (parts.hour24 >= 12) hour24 += 12;
    this.writeReportCollectionDateTime(report, parts.date, hour24, parts.minute);
  }
  setReportCollectionMinute(report: any, value: string | number) {
    const parts = this.reportCollectionTimeParts(report);
    this.writeReportCollectionDateTime(report, parts.date, parts.hour24, String(value ?? '00'));
  }
  setReportCollectionAmPm(report: any, value: string) {
    const parts = this.reportCollectionTimeParts(report);
    const hour12 = parts.hour24 % 12 || 12;
    let hour24 = hour12 % 12;
    if (String(value || '').toUpperCase() === 'PM') hour24 += 12;
    this.writeReportCollectionDateTime(report, parts.date, hour24, parts.minute);
  }
  collectionTimeForm(report: any): FormGroup {
    const parts = this.reportCollectionTimeParts(report);
    const current = {
      date: parts.date,
      hour: parts.hour24 % 12 || 12,
      minute: parts.minute,
      meridiem: parts.hour24 >= 12 ? 'PM' : 'AM'
    };
    let group = this.collectionTimeGroups.get(report);
    if (!group) {
      group = new FormGroup({
        date: new FormControl(current.date, { nonNullable: true }),
        hour: new FormControl<number>(current.hour, { nonNullable: true }),
        minute: new FormControl(current.minute, { nonNullable: true }),
        meridiem: new FormControl(current.meridiem, { nonNullable: true })
      });
      group.controls['date'].valueChanges.subscribe(value => this.setReportCollectionDateOnly(report, value));
      group.controls['hour'].valueChanges.subscribe(value => this.setReportCollectionHour12(report, +value));
      group.controls['minute'].valueChanges.subscribe(value => this.setReportCollectionMinute(report, value));
      group.controls['meridiem'].valueChanges.subscribe(value => this.setReportCollectionAmPm(report, value));
      this.collectionTimeGroups.set(report, group);
    }
    const raw = group.getRawValue();
    if (raw.date !== current.date || raw.hour !== current.hour || raw.minute !== current.minute || raw.meridiem !== current.meridiem) {
      group.setValue(current, { emitEvent: false });
    }
    return group;
  }
  reportCollectionDateTimeLabel(report: any) {
    this.ensureReportCollectionDateTime(report);
    const parts = this.reportCollectionTimeParts(report);
    const hour12 = parts.hour24 % 12 || 12;
    return `${DateTimeSettingsService.date(report.collected_at)} ${String(hour12).padStart(2, '0')}:${parts.minute} ${parts.hour24 >= 12 ? 'PM' : 'AM'}`;
  }
  reportCollectedSourceLabel(report: any): string {
    if (this.isCollectedSource(report, 'CURRENT')) return 'Active: Current';
    if (this.isCollectedSource(report, 'COLLECTED')) return 'Active: Collected · from billing';
    return 'Active: Custom';
  }
  isCollectedSource(report: any, source: 'COLLECTED' | 'CURRENT'): boolean {
    if (source === 'CURRENT') return !!report?.collected_at_overridden && String(report?.collected_time_source || '').toUpperCase() === 'CURRENT';
    return !report?.collected_at_overridden;
  }
  setReportCollectedSource(report: any, source: 'COLLECTED' | 'CURRENT') {
    report.collected_time_source = source;
    report._collected_source_dirty = true;
    if (source === 'COLLECTED') {
      report.collected_at_overridden = 0;
      const baseline = DateTimeSettingsService.toInputDateTime(report._collected_at_baseline);
      if (baseline) report.collected_at = baseline;
      return;
    }
    report.collected_at = DateTimeSettingsService.nowInputValue();
    report.collected_at_overridden = 1;
  }
  ensureReportReportedDateTime(report: any): string {
    if (report?.reported_at_overridden) {
      const current = DateTimeSettingsService.toInputDateTime(report?.reported_at);
      if (current) {
        report.reported_at = current;
        return current;
      }
    }
    const source = String(report?.reported_time_source || 'CREATED').toUpperCase();
    if (source === 'PRINTED') {
      const preview = DateTimeSettingsService.nowInputValue();
      report.reported_at = preview;
      return preview;
    }
    const created = DateTimeSettingsService.toInputDateTime(report?.created_at || report?.createdAt) || DateTimeSettingsService.nowInputValue();
    report.reported_at = created;
    return created;
  }
  private reportReportedTimeParts(report: any): { date: string; hour24: number; minute: string } {
    const raw = String(this.ensureReportReportedDateTime(report) || '').trim();
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})/);
    if (match) return { date: match[1], hour24: Number(match[2]) || 0, minute: match[3] };
    const now = DateTimeSettingsService.nowInputValue();
    const fallback = now.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    return { date: fallback?.[1] || '', hour24: Number(fallback?.[2] || 0), minute: fallback?.[3] || '00' };
  }
  private writeReportReportedDateTime(report: any, date: string, hour24: number, minute: string) {
    const hour = Math.max(0, Math.min(23, Number(hour24) || 0));
    const minutes = String(minute || '00').padStart(2, '0').slice(0, 2);
    const day = String(date || '').slice(0, 10) || DateTimeSettingsService.nowInputValue().slice(0, 10);
    report.reported_at = `${day}T${String(hour).padStart(2, '0')}:${minutes}`;
    report.reported_at_overridden = 1;
    report.reported_time_source = 'CURRENT';
    report._reported_at_clear = false;
    report._reported_source_dirty = true;
  }
  setReportReportedDateOnly(report: any, value: string) {
    const parts = this.reportReportedTimeParts(report);
    this.writeReportReportedDateTime(report, String(value || '').slice(0, 10), parts.hour24, parts.minute);
  }
  setReportReportedHour12(report: any, value: number) {
    const parts = this.reportReportedTimeParts(report);
    const hour12 = Math.max(1, Math.min(12, Number(value) || 12));
    let hour24 = hour12 % 12;
    if (parts.hour24 >= 12) hour24 += 12;
    this.writeReportReportedDateTime(report, parts.date, hour24, parts.minute);
  }
  setReportReportedMinute(report: any, value: string | number) {
    const parts = this.reportReportedTimeParts(report);
    this.writeReportReportedDateTime(report, parts.date, parts.hour24, String(value ?? '00'));
  }
  setReportReportedAmPm(report: any, value: string) {
    const parts = this.reportReportedTimeParts(report);
    const hour12 = parts.hour24 % 12 || 12;
    let hour24 = hour12 % 12;
    if (String(value || '').toUpperCase() === 'PM') hour24 += 12;
    this.writeReportReportedDateTime(report, parts.date, hour24, parts.minute);
  }
  reportedTimeForm(report: any): FormGroup {
    const parts = this.reportReportedTimeParts(report);
    const current = {
      date: parts.date,
      hour: parts.hour24 % 12 || 12,
      minute: parts.minute,
      meridiem: parts.hour24 >= 12 ? 'PM' : 'AM'
    };
    let group = this.reportedTimeGroups.get(report);
    if (!group) {
      group = new FormGroup({
        date: new FormControl(current.date, { nonNullable: true }),
        hour: new FormControl<number>(current.hour, { nonNullable: true }),
        minute: new FormControl(current.minute, { nonNullable: true }),
        meridiem: new FormControl(current.meridiem, { nonNullable: true })
      });
      group.controls['date'].valueChanges.subscribe(value => this.setReportReportedDateOnly(report, value));
      group.controls['hour'].valueChanges.subscribe(value => this.setReportReportedHour12(report, +value));
      group.controls['minute'].valueChanges.subscribe(value => this.setReportReportedMinute(report, value));
      group.controls['meridiem'].valueChanges.subscribe(value => this.setReportReportedAmPm(report, value));
      this.reportedTimeGroups.set(report, group);
    }
    const raw = group.getRawValue();
    if (raw.date !== current.date || raw.hour !== current.hour || raw.minute !== current.minute || raw.meridiem !== current.meridiem) {
      group.setValue(current, { emitEvent: false });
    }
    return group;
  }
  reportReportedDateTimeLabel(report: any) {
    this.ensureReportReportedDateTime(report);
    const parts = this.reportReportedTimeParts(report);
    const hour12 = parts.hour24 % 12 || 12;
    return `${DateTimeSettingsService.date(report.reported_at)} ${String(hour12).padStart(2, '0')}:${parts.minute} ${parts.hour24 >= 12 ? 'PM' : 'AM'}`;
  }
  reportReportedSourceLabel(report: any): string {
    if (this.isReportedSource(report, 'CURRENT')) return 'Active: Current';
    if (this.isReportedSource(report, 'PRINTED')) return 'Active: Printed';
    if (this.isReportedSource(report, 'CREATED')) return 'Active: Reported (saved)';
    return 'Active: Custom';
  }
  isReportedSource(report: any, source: 'CREATED' | 'PRINTED' | 'CURRENT'): boolean {
    if (source === 'CURRENT') return !!report?.reported_at_overridden || String(report?.reported_time_source || '').toUpperCase() === 'CURRENT';
    if (report?.reported_at_overridden) return false;
    return String(report?.reported_time_source || 'CREATED').toUpperCase() === source;
  }
  setReportReportedSource(report: any, source: 'CREATED' | 'PRINTED' | 'CURRENT') {
    report._reported_source_dirty = true;
    if (source === 'CURRENT') {
      report.reported_at = DateTimeSettingsService.nowInputValue();
      report.reported_at_overridden = 1;
      report._reported_at_clear = false;
      report.reported_time_source = 'CURRENT';
      return;
    }
    report.reported_time_source = source;
    report.reported_at_overridden = 0;
    report._reported_at_clear = true;
    this.ensureReportReportedDateTime(report);
  }

  setQueueDatePreset(key: keyof ReturnType<typeof dateRangePresets>) {
    const range = dateRangePresets()[key];
    this.fromDate = range.from;
    this.toDate = range.to;
    this.queueFilterForm.patchValue({ fromDate: this.fromDate, toDate: this.toDate }, { emitEvent: false });
    this.onDateFilterChanged();
  }
  private queueMatches(key: keyof ReturnType<typeof dateRangePresets>) {
    return matchesDateRange(this.fromDate, this.toDate, dateRangePresets()[key]);
  }
  get isQueueTodayRange(){ return this.queueMatches('today'); }
  get isQueuePreviousDayRange(){ return this.queueMatches('previousDay'); }
  get isQueueCurrentMonthRange(){ return this.queueMatches('currentMonth'); }
  get isQueueLastMonthRange(){ return this.queueMatches('lastMonth'); }
  get isQueueThirtyDayRange(){ return this.queueMatches('thirtyDays'); }
  get isQueueCurrentYearRange(){ return this.queueMatches('currentYear'); }
  get isQueueLastYearRange(){ return this.queueMatches('lastYear'); }

  onDateFilterChanged() {
    this.saveDateRangeForStatus(this.reportStatus);
    this.pendingSummarySelected.clear();
    this.resetQueuePage();
    if (this.dateReloadTimer) window.clearTimeout(this.dateReloadTimer);
    this.dateReloadTimer = window.setTimeout(() => { void this.loadReports(); }, 120);
  }

  private queuePageMemoryKey(status: ReportQueueStatus = this.reportStatus, view: 'BILL' | 'REPORT' = this.reportQueueView): string {
    return `quick:${String(status || 'DRAFT').toUpperCase()}:${view}`;
  }
  private rememberQueuePage() {
    if (!this.quickReporting) return;
    this.queuePageMemory[this.queuePageMemoryKey()] = Math.max(1, this.queuePage || 1);
  }
  private rememberAndPersistQueuePage() {
    this.rememberQueuePage();
    this.persistPageState();
  }
  private restoreQueuePage() {
    if (!this.quickReporting) { this.queuePage = 1; return; }
    this.queuePage = Math.max(1, +this.queuePageMemory[this.queuePageMemoryKey()] || 1);
  }
  private resetQueuePage() {
    this.queuePage = 1;
    this.rememberQueuePage();
  }
  ensureQueuePageInRange() {
    if (!this.quickReporting) return;
    const total = this.queueTotalPages();
    if (this.queuePage > total) this.queuePage = total;
    if (this.queuePage < 1) this.queuePage = 1;
    this.rememberAndPersistQueuePage();
  }
  setQueuePage(page: number) {
    const next = Math.max(1, Math.min(this.queueTotalPages(), Math.floor(+page || 1)));
    if (next === this.queuePage && this.reports().length) {
      this.rememberAndPersistQueuePage();
      return;
    }
    this.queuePage = next;
    this.rememberAndPersistQueuePage();
    if (this.quickReporting) void this.loadReports();
  }
  setQueuePageSize(size: number) {
    const next = [10, 25, 50, 100].includes(+size) ? +size : 25;
    this.queuePageSize = next;
    this.resetQueuePage();
    this.persistPageState();
    if (this.quickReporting) void this.loadReports();
  }
  queueTotalPages(): number {
    const total = this.quickReporting ? this.queueTotal : this.filteredReports().length;
    return Math.max(1, Math.ceil(total / Math.max(1, this.queuePageSize || 25)));
  }
  queuePageStart(): number {
    const total = this.quickReporting ? this.queueTotal : this.filteredReports().length;
    return total ? (this.queuePage - 1) * this.queuePageSize + 1 : 0;
  }
  queuePageEnd(): number {
    const total = this.quickReporting ? this.queueTotal : this.filteredReports().length;
    return Math.min(this.queuePage * this.queuePageSize, total);
  }
  pagedFilteredReports(): any[] {
    // Quick Reporting pages in SQL; rows are already the current page.
    if (this.quickReporting) return this.filteredReports();
    const rows = this.filteredReports();
    const start = (Math.max(1, this.queuePage) - 1) * Math.max(1, this.queuePageSize);
    return rows.slice(start, start + Math.max(1, this.queuePageSize));
  }
  isQuickFinishedEdit(report: any): boolean {
    return !!this.quickReporting && +report?.id > 0 && this.normalizeStatus(report?.status) === 'APPROVED';
  }
  quickFinishButtonLabel(report: any): string {
    return this.isQuickFinishedEdit(report) ? 'Edit Report' : 'Save Reports';
  }

  async loadReports(opts?: { search?: string; searchExact?: boolean }) {
    const gen = ++this.queueLoadGen;
    if (opts?.search != null) {
      const next = String(opts.search || '').trim();
      this.reportSearch = next;
      this.queueFilterForm.controls.search.setValue(next, { emitEvent: false });
    }
    if (opts?.searchExact != null) this.searchExact = !!opts.searchExact;
    const searchTerm = String(this.reportSearch || '').trim();
    const searchExact = !!this.searchExact;
    this.queueLoading.set(true);
    this.errorMessage.set('');
    try {
      const settings = await window.limsApi.getSettings();
      if (gen !== this.queueLoadGen) return;
      const nextQuickReporting = String(settings['quickReporting.enabled'] || 'false').toLowerCase() === 'true';
      const interpretationOn = ['true', '1', 'yes', 'on'].includes(String(settings['report.simple.interpretationEnabled'] ?? 'false').toLowerCase());
      const interpretationSource = String(settings['report.simple.interpretationSource'] || 'both').toLowerCase();
      this.interpretationPrinting = {
        test: interpretationOn && ['both', 'test'].includes(interpretationSource),
        profile: interpretationOn && ['both', 'profile'].includes(interpretationSource)
      };
      this.interpretationFontFamily = settings['report.simple.interpretationStyle.fontFamily'] || 'Roboto';
      this.interpretationFontSize = Number(settings['report.simple.interpretationStyle.fontSize']) || 9;
      const quickModeChanged = nextQuickReporting !== this.quickReporting;
      this.quickReporting = nextQuickReporting;
      if (this.quickReporting && !['DRAFT','APPROVED'].includes(this.reportStatus)) this.reportStatus = 'DRAFT';
      if (!this.dateRangeRestored || quickModeChanged) {
        this.restoreDateRangeForStatus(this.reportStatus);
        this.dateRangeRestored = true;
      }
      this.queueDateError = dateRangeFilterError(this.fromDate, this.toDate);
      if (this.queueDateError) {
        this.reports.set([]);
        this.queueTotal = 0;
        this.reportLogs.set([]);
        return;
      }
      try {
        const depts = await window.limsApi.listDepartments();
        this.departmentPriorityByName = new Map((Array.isArray(depts) ? depts : []).map((d:any) => [String(d?.name || '').trim().toLowerCase(), +(d?.priority ?? 9999)]));
      } catch {
        this.departmentPriorityByName = new Map();
      }
      try {
        const parsed = JSON.parse(String(settings?.['report.printDefaults.json'] || '{}'));
        this.quickSingleTestPlacement = String(parsed?.singleTestPlacement || 'DEPARTMENT').toUpperCase() === 'TOP' ? 'TOP' : 'DEPARTMENT';
      } catch {
        this.quickSingleTestPlacement = 'DEPARTMENT';
      }
      if (gen !== this.queueLoadGen) return;

      const listArgs = {
        status: this.quickReporting ? this.reportStatus : '',
        from: this.fromDate || undefined,
        to: this.toDate || undefined,
        page: this.queuePage || 1,
        pageSize: this.queuePageSize || 25,
        search: this.quickReporting ? (searchTerm || undefined) : undefined,
        searchField: this.quickReporting ? this.reportSearchField : undefined,
        searchExact: this.quickReporting ? searchExact : undefined,
        view: this.quickReporting && this.reportStatus === 'APPROVED' ? this.reportQueueView : 'REPORT'
      };
      const result: any = await window.limsApi.listReports(listArgs);
      if (gen !== this.queueLoadGen) return;

      let rows = Array.isArray(result) ? result : (Array.isArray(result?.rows) ? result.rows : []);
      this.queueTotal = Array.isArray(result) ? rows.length : Math.max(0, +result?.total || rows.length);
      this.queueCounts = {
        DRAFT: result?.counts?.DRAFT != null ? Math.max(0, +result.counts.DRAFT) : this.queueCounts.DRAFT,
        APPROVED: result?.counts?.APPROVED != null ? Math.max(0, +result.counts.APPROVED) : this.queueCounts.APPROVED,
        TYPED: result?.counts?.TYPED != null ? Math.max(0, +result.counts.TYPED) : this.queueCounts.TYPED,
        CANCELLED: result?.counts?.CANCELLED != null ? Math.max(0, +result.counts.CANCELLED) : this.queueCounts.CANCELLED,
        RECHECK: result?.counts?.RECHECK != null ? Math.max(0, +result.counts.RECHECK) : this.queueCounts.RECHECK
      };
      const maxPage = Math.max(1, Math.ceil(this.queueTotal / Math.max(1, this.queuePageSize || 25)));
      if (this.quickReporting && this.queuePage > maxPage) {
        this.queuePage = maxPage;
        this.rememberQueuePage();
        const retry: any = await window.limsApi.listReports({
          ...listArgs,
          page: this.queuePage,
          search: searchTerm || undefined,
          searchExact
        });
        if (gen !== this.queueLoadGen) return;
        rows = Array.isArray(retry) ? retry : (Array.isArray(retry?.rows) ? retry.rows : []);
        this.queueTotal = Array.isArray(retry) ? rows.length : Math.max(0, +retry?.total || rows.length);
        this.queueCounts = {
          DRAFT: retry?.counts?.DRAFT != null ? Math.max(0, +retry.counts.DRAFT) : this.queueCounts.DRAFT,
          APPROVED: retry?.counts?.APPROVED != null ? Math.max(0, +retry.counts.APPROVED) : this.queueCounts.APPROVED,
          TYPED: retry?.counts?.TYPED != null ? Math.max(0, +retry.counts.TYPED) : this.queueCounts.TYPED,
          CANCELLED: retry?.counts?.CANCELLED != null ? Math.max(0, +retry.counts.CANCELLED) : this.queueCounts.CANCELLED,
          RECHECK: retry?.counts?.RECHECK != null ? Math.max(0, +retry.counts.RECHECK) : this.queueCounts.RECHECK
        };
      }
      this.reports.set(rows.map((r: any) => ({...r, status: this.normalizeStatus(r.status)})));
      // Keep the selected/typed search text visible after fetch.
      this.queueFilterForm.controls.search.setValue(searchTerm, { emitEvent: false });
      this.reportSearch = searchTerm;
      const api:any = window.limsApi as any;
      const logs = api.listReportLogs ? await api.listReportLogs({ from: this.fromDate || '1900-01-01', to: this.toDate || '2999-12-31' }) : [];
      if (gen !== this.queueLoadGen) return;
      this.reportLogs.set(Array.isArray(logs) ? logs : []);
      this.ensureQueuePageInRange();
    } catch (err: any) {
      if (gen !== this.queueLoadGen) return;
      console.error('[Reporting]', err);
      const msg = err?.message || 'Unable to load reports.';
      if (/date range|from date|to date/i.test(String(msg))) this.queueDateError = msg;
      this.showError(msg);
    } finally {
      if (gen === this.queueLoadGen) this.queueLoading.set(false);
    }
  }

  setReportStatus(status: ReportQueueStatus) {
    if (status === 'RECHECK') status = 'DRAFT';
    if (this.quickReporting && !['DRAFT','APPROVED'].includes(status)) status = 'DRAFT';
    this.saveDateRangeForStatus(this.reportStatus);
    this.rememberQueuePage();
    this.reportStatus = status;
    if (status === 'TYPED' || status === 'APPROVED') this.reportQueueView = 'BILL';
    this.restoreDateRangeForStatus(this.reportStatus);
    this.restoreQueuePage();
    this.pendingSummarySelected.clear();
    this.persistPageState();
    void this.loadReports();
  }

  /** Deep-link from Patient history: Finished/Pending + exact bill search on the report day. */
  focusFromPatientNav(nav: { billNo: string; status?: string; focusDate?: string; reportNo?: string }) {
    if (!this.queueInitialized) {
      this.queuedPatientNav = nav;
      return;
    }
    void this.applyPatientNavFocus(nav);
  }

  private async applyPatientNavFocus(nav: { billNo: string; status?: string; focusDate?: string; reportNo?: string }) {
    const billNo = String(nav?.billNo || '').trim();
    if (!billNo) return;
    const rawStatus = String(nav?.status || '').trim().toUpperCase();
    const queueStatus: ReportQueueStatus = (rawStatus === 'FINISHED' || rawStatus === 'APPROVED') ? 'APPROVED' : 'DRAFT';
    this.saveDateRangeForStatus(this.reportStatus);
    this.reportStatus = queueStatus;
    if (queueStatus === 'APPROVED') this.reportQueueView = 'BILL';
    const day = this.validInputDate(nav?.focusDate) || DateTimeSettingsService.nowInputValue().slice(0, 10);
    this.fromDate = day;
    this.toDate = day;
    this.queueFilterForm.patchValue({ fromDate: day, toDate: day }, { emitEvent: false });
    this.saveDateRangeForStatus(queueStatus);
    this.reportSearchField = 'BILL_NO';
    this.searchExact = true;
    this.reportSearch = billNo;
    this.queueFilterForm.controls.search.setValue(billNo, { emitEvent: false });
    this.queueSearchOpen = false;
    this.queueSearchActiveIndex = 0;
    this.resetQueuePage();
    this.pendingSummarySelected.clear();
    this.selectedReport.set(null);
    await this.loadReports({ search: billNo, searchExact: true });
  }
  canGroupReportQueue(): boolean {
    if (this.quickReporting) return this.reportStatus === 'APPROVED';
    return this.reportStatus === 'TYPED' || this.reportStatus === 'APPROVED';
  }
  setReportQueueView(mode: 'BILL' | 'REPORT') {
    this.rememberQueuePage();
    this.reportQueueView = mode;
    this.restoreQueuePage();
    this.queueExpanded.clear();
    this.pendingSummarySelected.clear();
    this.persistPageState();
    if (this.quickReporting) void this.loadReports();
    else this.ensureQueuePageInRange();
  }
  isBillGroupedQueueRow(r:any): boolean { return !!(r?._bill_group || r?._approved_bill_group); }
  isRecheckEntryLocked(r:any): boolean { return (+r?.recheck_count || 0) > 0 && (+r?.ready_for_entry_count || 0) === 0; }

  async openReport(ref: any, status?: string) {
    const source = typeof ref === 'object' && ref ? ref : null;
    const id = +(source?.id ?? ref ?? 0);
    const groupKey = source?.queue_group_key || '';
    if (!id) return;
    this.rememberQueuePage();
    if (!this.quickReporting && String(status || this.reportStatus || '').toUpperCase() === 'DRAFT' && this.isEntryLocked(source)) { this.showError('Result entry is locked until Collection receives the outsource result.'); return; }
    if (String(status || this.reportStatus || '').toUpperCase() === 'RECHECK' && this.isRecheckEntryLocked(source)) { this.showError('Outsource recheck entry is locked until Collection dispatch is completed and vendor result is received.'); return; }

    const requestedStatus = String(status || this.reportStatus || source?.status || '').toUpperCase();
    const queueStatus = String(this.reportStatus || source?.status || requestedStatus || '').toUpperCase();

    // Important: the Waiting Approval pencil button opens the report for editing,
    // but the row still belongs to the TYPED / waiting-approval queue.  The old
    // code passed DRAFT and then filtered for pending items, so edited results
    // could throw "No collected reportable tests found" even though entered
    // items were present.  Keep ENTRY workspace, but filter the items as TYPED.
    const filterStatus = queueStatus === 'TYPED' && requestedStatus === 'DRAFT'
      ? 'TYPED'
      : (queueStatus === 'APPROVED' && requestedStatus === 'DRAFT'
        ? 'APPROVED'
        : (requestedStatus || queueStatus || 'DRAFT'));

    const report = await this.runAction(async () => {
      const raw = await window.limsApi.getReport(id);
      if (!raw?.id) throw new Error('Report not found. Refresh Reporting and try again.');

      let vm = this.toReportVm(raw);
      this.filterReportItemsForQueue(vm, filterStatus, groupKey, source);

      // Waiting approval / approved reports are report-level actions.  If a stale
      // or over-specific collection workflow key filters everything out, fall
      // back to the full report-level status filter instead of showing a wrong
      // collection workflow error.
      if (!this.reportableItems(vm).length && groupKey && ['TYPED', 'ENTERED', 'WAITING_APPROVAL', 'APPROVED'].includes(filterStatus)) {
        const fallbackVm = this.toReportVm(raw);
        this.filterReportItemsForQueue(fallbackVm, filterStatus, '', source);
        if (this.reportableItems(fallbackVm).length) {
          vm = fallbackVm;
          this.snackBar.open('Opened the full report because this collection group has no matching reportable rows.', 'OK', {
            duration: 4500,
            horizontalPosition: 'right',
            verticalPosition: 'top',
            panelClass: ['reporting-snack', 'reporting-snack-info']
          });
        }
      }

      if (!this.reportableItems(vm).length) {
        throw new Error(
          ['TYPED', 'ENTERED', 'WAITING_APPROVAL', 'APPROVED'].includes(filterStatus)
            ? 'No reportable entered results found for this report. Refresh Reporting or check whether the report items were cancelled/reopened.'
            : 'No collected reportable tests found for this collection type / workflow.'
        );
      }
      if (this.reportableItems(vm).length > 800) throw new Error(`Too many report items (${this.reportableItems(vm).length}). Check duplicated profile/group configuration.`);
      return vm;
    }, 'Unable to open report.');
    if (!report) return;
    this.recheckEntryMode = requestedStatus === 'RECHECK';
    if (this.recheckEntryMode) this.prepareRecheckSelection(report);
    this.selectedReport.set(report);
    const currentStatus = this.normalizeStatus(requestedStatus || report.status);
    this.workspaceMode.set(this.recheckEntryMode ? 'ENTRY' : currentStatus === 'APPROVED' ? 'APPROVED' : currentStatus === 'TYPED' ? 'APPROVE' : 'ENTRY');
    this.setCriticalNotice(report);
    this.schedulePrefetchPreviousResults(report);
    void this.refreshAvailableChartLinks(report);
  }
  async openFinishedReportForEdit(ref:any) {
    await this.openReport(ref, 'DRAFT');
    const report = this.selectedReport();
    if (!report) return;
    this.prepareEntrySelection(report);
    this.refreshSelectedState(report);
    this.workspaceMode.set('ENTRY');
  }

  closeReport() {
    this.recheckEntryMode = false;
    this.cancelPrefetchPreviousResults();
    this.previousByTestId.set({});
    this.historyPagesNamesOpen.set(false);
    this.availableChartLinks.set([]);
    this.closeHistoryModal();
    this.selectedReport.set(null);
    this.criticalNotice.set('');
    this.errorMessage.set('');
    this.pdfPreview.set(null);
    this.reopenState.set(null);
    this.rejectState.set(null);
    this.restoreQueuePage();
    void this.loadReports();
  }
  editResults() {
    const r = this.selectedReport();
    this.returnUncheckedToPending = false;
    if (r) { this.prepareEntrySelection(r); this.refreshSelectedState(r); }
    this.workspaceMode.set('ENTRY');
  }

  async quickFinishSelected() {
    const report = this.selectedReport(); if (!report) return;
    this.refreshSelectedState(report);
    if (!report.selectedCount) { this.showError('Select at least one test before saving finished report.'); return; }
    const selected = this.selectedEntryItems(report);
    if (!selected.some((x:any)=>this.hasRealResultValue(x))) {
      this.showError('Enter at least one result value before saving the finished report. Empty-only reports are not allowed.');
      return;
    }
    const groupError = this.validateSelectedReportGroup(report); if (groupError) { this.showError(groupError); return; }
    const wasEdit = this.isQuickFinishedEdit(report);
    const uncheckedCount = wasEdit
      ? this.reportableItems(report).filter((x:any) => x.selected_for_entry === false).length
      : 0;
    let returnUnchecked = false;
    if (wasEdit && uncheckedCount > 0 && this.returnUncheckedToPending) {
      const ok = await this.askInlineConfirm({
        title: 'Return unchecked tests to Pending?',
        message: `${uncheckedCount} unchecked test(s) will be removed from this finished report and return to Pending.`,
        details: 'Their finished values on this report will be deleted. Cancel to keep values and only hide them from the PDF instead.',
        confirmText: 'Return to Pending',
        cancelText: 'Cancel'
      });
      if (!ok) return;
      returnUnchecked = true;
    }
    const saved = await this.saveReportWithStatus(report, 'APPROVED', 'Unable to save finished report.', {
      return_unchecked_to_pending: returnUnchecked
    });
    if (!saved) return;
    this.returnUncheckedToPending = false;
    this.rememberQueuePage();
    this.selectedReport.set(null);
    this.workspaceMode.set('ENTRY');
    this.reportStatus = 'APPROVED';
    this.reportQueueView = 'BILL';
    this.restoreQueuePage();
    await this.loadReports();
    this.changed.emit();
    const msg = !wasEdit
      ? 'Finished report saved. Remaining tests stay pending.'
      : (returnUnchecked
        ? 'Finished report updated. Unchecked tests returned to Pending.'
        : (uncheckedCount
          ? 'Finished report updated. Unchecked tests kept but hidden from PDF.'
          : 'Finished report updated.'));
    this.showSuccess(msg);
  }

  async quickSingleTestPlacementOption(id:number): Promise<SingleTestPlacement> {
    try {
      const raw = await window.limsApi.getReport(id);
      const items = Array.isArray(raw?.items) ? raw.items : [];
      const printDefaults = await this.loadPrintDefaults();
      const info = this.analyzeSingleTestPlacement(items, printDefaults.singleTestPlacement);
      if (!info.hasBoth) return printDefaults.singleTestPlacement;
      if (info.customAvailable) {
        const keepCustom = await this.uiDialog.confirm({
          title: 'Single-test print order',
          message: 'Single-test order was customized in report typing.',
          details: 'Continue to print with Custom typing order, or cancel to choose Beginning or End for this print.',
          tone: 'info',
          confirmText: 'Use custom order',
          cancelText: 'Choose position'
        });
        if (keepCustom) return 'CUSTOM';
      }
      const below = await this.uiDialog.confirm({
        title: 'Single tests position',
        message: 'Where should single tests print inside each department?',
        details: 'Choose End or Beginning for this print.',
        tone: 'info',
        confirmText: 'Print at end',
        cancelText: 'Print at beginning'
      });
      return below ? 'DEPARTMENT' : 'TOP';
    } catch {}
    return 'DEPARTMENT';
  }
  async quickPrint(id:number, withBackground:boolean) {
    const single_test_placement = await this.quickSingleTestPlacementOption(id);
    const api:any = window.limsApi as any;
    if (api.approvedReportPrint) {
      await this.safeOpenPath(() => api.approvedReportPrint(id, { withBackground, single_test_placement }));
      return;
    }
    await this.safeOpenPath(() => window.limsApi.printReport(id, withBackground));
  }
  async quickExport(id:number, withBackground:boolean) {
    const single_test_placement = await this.quickSingleTestPlacementOption(id);
    const api:any = window.limsApi as any;
    if (api.approvedReportPdfExport) {
      await this.safeExportPath(() => api.approvedReportPdfExport(id, { withBackground, single_test_placement }));
      return;
    }
    await this.safeExportPath(() => window.limsApi.reportPdf(id, withBackground));
  }
  async quickDeleteFinished(id:number) {
    const ok = await this.askInlineConfirm({ title:'Delete finished report?', message:'This will remove this finished report and return its tests to Pending.', details:'Only this report entry is affected. Other finished reports for the same bill stay finished.', confirmText:'Delete report', cancelText:'Cancel' });
    if (!ok) return;
    const api:any = window.limsApi as any;
    if (!api.quickDeleteReport) { this.showError('Quick report delete action is not available in this build.'); return; }
    const result = await this.runAction(async()=>api.quickDeleteReport(id, 'Deleted from Finished Reports'), 'Unable to delete finished report.');
    if (!result) return;
    this.selectedReport.set(null);
    this.workspaceMode.set('ENTRY');
    this.reportStatus = 'DRAFT';
    await this.loadReports(); this.changed.emit(); this.showSuccess('Finished report deleted. Its tests are back in Pending.');
  }

  async saveResultDraft() {
    const report = this.selectedReport(); if (!report) return;
    this.refreshSelectedState(report);
    if (!report.selectedCount) { this.showError('Select at least one test to save as draft.'); return; }
    const groupError = this.validateSelectedReportGroup(report); if (groupError) { this.showError(groupError); return; }
    const saved = await this.saveReportWithStatus(report, 'DRAFT', 'Unable to save result draft.');
    if (!saved) return;
    if (this.quickReporting && String(report.report_scope || '').toUpperCase() === 'QUICK' && String(report.status || '').toUpperCase() === 'APPROVED' && +report.id > 0) {
      this.selectedReport.set(saved);
      this.workspaceMode.set('APPROVED');
      this.reportStatus = 'APPROVED';
      await this.loadReports();
      this.changed.emit();
      this.showSuccess('Finished report updated.');
      return;
    }

    // Save Draft keeps the result as draft/pending, then returns the user to the
    // Pending Results stepper/list.  It must never move to Waiting Approval or
    // open the approve/review stepper.  The saved draft can be reopened from
    // Pending Results for continued entry.
    this.selectedReport.set(null);
    this.workspaceMode.set('ENTRY');
    this.recheckEntryMode = false;
    this.reportStatus = 'DRAFT';
    await this.loadReports();
    this.changed.emit();
    this.showSuccess('Draft saved in Pending Results.');
  }
  async submitForApproval() {
    const report = this.selectedReport(); if (!report) return;
    this.refreshSelectedState(report);
    if (!report.selectedCount) { this.showError('Select at least one test before submitting for approval.'); return; }
    const groupError = this.validateSelectedReportGroup(report); if (groupError) { this.showError(groupError); return; }
    const saved = await this.saveReportWithStatus(report, 'TYPED', 'Unable to submit results for approval.');
    if (!saved) return;
    if (this.quickReporting && String(report.report_scope || '').toUpperCase() === 'QUICK' && String(report.status || '').toUpperCase() === 'APPROVED' && +report.id > 0) {
      this.selectedReport.set(saved);
      this.workspaceMode.set('APPROVED');
      this.reportStatus = 'APPROVED';
      await this.loadReports();
      this.changed.emit();
      this.showSuccess('Finished report updated.');
      return;
    }

    // Submit should move the selected items to the Waiting Approval queue, but it
    // must not auto-open the approve/review stepper.  Auto-navigation to approve
    // caused users to think that simple result entry/save was already approval.
    // Keep approval as a separate queue action.
    this.selectedReport.set(null);
    this.workspaceMode.set('ENTRY');
    this.reportStatus = 'TYPED';
    await this.loadReports();
    this.changed.emit();
    this.showSuccess('Results submitted to Waiting Approval.');
  }

  async saveResultsEntered() {
    // Any legacy "results entered" action is now a draft save only.
    // It must not submit to approval and must not navigate to the approve stepper.
    await this.saveResultDraft();
  }
  async saveReportWithStatus(report: ReportVm, status: ReportQueueStatus, fallback: string, extra: any = {}): Promise<ReportVm | null> {
    return await this.runAction(async () => {
      // IMPORTANT: save/submit/approve must touch only the rows the user selected.
      // A physical sample can contain in-house, outsource and recheck tests together;
      // approving selected in-house tests must never approve the remaining tests in the
      // same sample/specimen/profile. Unselected rows stay in their current queue.
      for (const section of report.safeSections || []) {
        if (section?.kind === 'PROFILE' && (section as any)._profileRemarks !== undefined) {
          this.writeProfileRemarks(report, section, String((section as any)._profileRemarks ?? ''));
        }
      }
      const profileRemarks = this.parseProfileRemarksMap(report.profile_remarks);
      const selectedItems = this.reportableItems(report).filter((x:any) => x.selected_for_entry === true);
      const payload = {
        ...report,
        ...extra,
        recheck_entry_mode: this.recheckEntryMode,
        items: selectedItems,
        status,
        profile_remarks: profileRemarks,
        profile_remarks_json: JSON.stringify(profileRemarks),
        interpretation_overrides: this.interpretationOverridesForSave(report),
        _interpretations: undefined
      };
      const raw = await window.limsApi.saveReport(payload);
      return this.toReportVm(raw);
    }, fallback);
  }
  async verifyApproveReport() {
    const report = this.selectedReport(); if (!report) return;
    const groupError = this.validateSelectedReportGroup(report); if (groupError) { this.showError(groupError); return; }
    const saved = await this.saveReportWithStatus(report, 'APPROVED', 'Unable to verify and approve report.');
    if (!saved) return; this.selectedReport.set(saved); await this.loadReports(); this.changed.emit(); this.workspaceMode.set('APPROVED'); this.setCriticalNotice(saved);
  }
  async viewReportPdf(report: ReportVm) {
    if (!report?.id) { this.showError('Report not found. Refresh Reporting and try again.'); return; }
    const preview = await this.runAction(async () => {
      if (window.limsApi.reportPdfData) {
        const generated = await window.limsApi.reportPdfData(report.id, false);
        if (!generated?.dataUrl) throw new Error('No PDF preview was generated.');
        return generated.dataUrl + '#toolbar=0&navpanes=0&scrollbar=1';
      }
      const generated = await window.limsApi.reportPdf(report.id, false);
      if (!generated) throw new Error('No PDF was generated.');
      const normalized = String(generated).replace(/\\/g,'/');
      const fileUrl = normalized.startsWith('file:') ? normalized : `file:///${encodeURI(normalized)}`;
      return fileUrl + '#toolbar=0&navpanes=0&scrollbar=1';
    }, 'Unable to generate PDF preview.');
    if (!preview) return;
    this.pdfPreview.set({title: `${report.bill_no || 'Report'} preview`, url: this.sanitizer.bypassSecurityTrustResourceUrl(preview)});
  }
  async viewPdfFromQueue(id: number) {
    if (!id) return;
    const report = await this.runAction(async () => {
      const raw = await window.limsApi.getReport(id);
      if (!raw?.id) throw new Error('Report not found. Refresh Reporting and try again.');
      const vm = this.toReportVm(raw);
      if (!this.reportableItems(vm).length) throw new Error('No reportable items found for PDF preview.');
      return vm;
    }, 'Unable to load report for preview.');
    if (report) await this.viewReportPdf(report);
  }
  async removePendingReportFromQueue(id: number) {
    if (!id) { this.showError('Report not found. Refresh Reporting and try again.'); return; }
    const ok = await this.askInlineConfirm({
      title: 'Remove pending report?',
      message: 'This removes only the untouched pending report record from Reporting.',
      details: 'Use this before rejecting/deleting a freshly collected sample. Collection and specimen data stay safe; only untouched pending report items are removed.',
      confirmText: 'Remove pending report',
      cancelText: 'Cancel'
    });
    if (!ok) return;
    const api:any = window.limsApi as any;
    if (!api.removePendingReport) { this.showError('Remove pending report action is not available in this build.'); return; }
    const result = await this.runAction(async()=>api.removePendingReport(id, {reason:'Removed from Pending Results before collection reject/delete'}), 'Unable to remove pending report.');
    if (!result) return;
    await this.loadReports(); this.changed.emit(); this.showSuccess('Pending report removed. You can now reject/delete the collection if needed.');
  }

  async startRejectFromQueue(id: number) {
    if (!id) { this.showError('Report not found. Refresh Reporting and try again.'); return; }
    const report = await this.runAction(async () => {
      const raw = await window.limsApi.getReport(id);
      if (!raw?.id) throw new Error('Report not found. Refresh Reporting and try again.');
      return this.toReportVm(raw);
    }, 'Unable to open report rejection.');
    if (report) this.openRejectModal(report);
  }
  openRejectModal(report: ReportVm) { this.rejectState.set({report, mode:'ENTRY', reason:'', error:'', picked:new Set()}); this.focusReportModalTextarea('reject'); }
  sendBackItems(report: ReportVm): any[] {
    return (report.items || []).filter((x: any) => x.test_id && ['ENTERED','TYPED','WAITING_APPROVAL'].includes(String(x.result_status || '').toUpperCase())
      && [x.result_value, x.outsource_result_value, x.internal_check_value].some(v => String(v ?? '').trim()));
  }
  sendBackValue(item: any): string {
    const text = String(item.result_value || item.outsource_result_value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    return text.length > 60 ? text.slice(0, 60) + '…' : text;
  }
  toggleSendBack(id: number) {
    const state = this.rejectState(); if (!state) return;
    const picked = new Set(state.picked); if (!picked.delete(id)) picked.add(id);
    state.picked = picked;
  }
  toggleSendBackAll() {
    const state = this.rejectState(); if (!state) return;
    const ids = this.sendBackItems(state.report).map((x: any) => +x.id);
    state.picked = state.picked.size === ids.length ? new Set() : new Set(ids);
  }
  async confirmRejectReport() {
    const state = this.rejectState(); if (!state) return;
    const reason = String(state.reason || '').trim();
    if (!state.picked.size) { this.rejectState.set({...state, error:'Tick at least one test to send back.'}); return; }
    if (!reason) { this.rejectState.set({...state, error:'Give a reason. The person fixing it sees it.'}); return; }
    const api:any = window.limsApi as any;
    if (!api.rejectReport) { this.rejectState.set({...state, error:'Reject report action is not available in this build.'}); return; }
    const result = await this.runAction(async()=>api.rejectReport(+state.report.id, {mode: state.mode, reason, report_item_ids: [...state.picked]}), 'Unable to reject report.');
    if (!result) { this.rejectState.set({...state, error:'Unable to reject report. Please refresh and try again.'}); return; }
    this.rejectState.set(null); this.selectedReport.set(null); this.workspaceMode.set('ENTRY'); this.recheckEntryMode=false;
    await this.loadReports(); this.changed.emit();
    this.reportStatus = state.mode === 'RECHECK' ? 'RECHECK' : 'DRAFT';
    this.showSuccess(state.mode === 'RECOLLECTION' ? 'Ticked tests moved to Pending Collection.' : 'Ticked tests sent back to result entry.');
  }

  selectedEntryItems(report: ReportVm): any[] { return this.reportableItems(report).filter((x:any)=>x.selected_for_entry === true); }
  hasSelectedRecheckItems(report: ReportVm): boolean { return this.selectedEntryItems(report).some((x:any)=>String(x?.recheck_mode || 'NONE').toUpperCase() !== 'NONE'); }
  openBulkRecheck(report: ReportVm) {
    const items = this.selectedEntryItems(report);
    if (!items.length) { this.showError('Select at least one test for recheck.'); return; }
    this.recheckRequestState.set({ report, items, mode:'INHOUSE', vendor_id:0, reason:'', error:'' });
  }
  async confirmBulkRecheck() {
    const state = this.recheckRequestState(); if (!state) return;
    const reason = String(state.reason || '').trim();
    if (!reason) { this.recheckRequestState.set({...state, error:'Recheck remarks are required.'}); return; }
    const mode = String(state.mode || 'INHOUSE').toUpperCase();
    const vendorRequired = mode === 'OUTSOURCE' || mode === 'BOTH';
    if (vendorRequired && !(+state.vendor_id || 0)) { this.recheckRequestState.set({...state, error:'Vendor is required for outsource recheck.'}); return; }
    const payload = {
      report_id: +state.report.id,
      report_item_ids: state.items.map((x:any)=>+x.id).filter(Boolean),
      recheck_mode: mode,
      recheck_vendor_id: vendorRequired ? (+state.vendor_id || 0) : null,
      recheck_remarks: reason,
      item_remarks: state.items.map((x:any)=>({ report_item_id:+x.id, remarks:String(x.recheck_remarks || '').trim() }))
    };
    const api:any = window.limsApi as any;
    if (!api.requestReportRecheck) { this.recheckRequestState.set({...state, error:'Recheck request action is not available in this build.'}); return; }
    const result = await this.runAction(async()=>api.requestReportRecheck(payload), 'Unable to save recheck request.');
    if (!result) return;
    this.recheckRequestState.set(null); this.selectedReport.set(null); this.workspaceMode.set('ENTRY'); this.reportStatus='RECHECK'; this.recheckEntryMode=false;
    await this.loadReports(); this.changed.emit();
    this.showSuccess(vendorRequired ? 'Selected tests split into a new outsource recheck report. Result entry is locked until vendor result is received.' : 'Selected tests split into a new in-house recheck report.');
  }
  async revertSelectedRecheck(report: ReportVm) {
    const items = this.selectedEntryItems(report).filter((x:any)=>String(x?.recheck_mode || 'NONE').toUpperCase() !== 'NONE');
    if (!items.length) { this.showError('Select recheck test(s) to revert.'); return; }
    const ok = await this.askInlineConfirm({ title:'Revert recheck?', message:`This will revert recheck for ${items.length} selected test(s) only.`, details:'The selected recheck item(s) will be cancelled and restored back to the original report. Original result values are preserved.', confirmText:'Revert selected recheck', cancelText:'Cancel' });
    if (!ok) return;
    const api:any = window.limsApi as any;
    if (!api.revertReportRecheck) { this.showError('Revert recheck action is not available in this build.'); return; }
    const result = await this.runAction(async()=>api.revertReportRecheck({ report_id:+report.id, report_item_ids:items.map((x:any)=>+x.id).filter(Boolean), reason:'Recheck reverted from Reporting' }), 'Unable to revert recheck.');
    if (!result) return;
    this.selectedReport.set(null); this.workspaceMode.set('ENTRY'); this.recheckEntryMode=false;
    await this.loadReports(); this.changed.emit(); this.showSuccess('Selected recheck item(s) reverted back to the original report.');
  }

  async rejectRecheckFromQueue(id: number) {
    if (!id) { this.showError('Recheck report not found. Refresh Reporting and try again.'); return; }
    const report = await this.runAction(async () => {
      const raw = await window.limsApi.getReport(id);
      if (!raw?.id) throw new Error('Recheck report not found. Refresh Reporting and try again.');
      return this.toReportVm(raw);
    }, 'Unable to open recheck rejection.');
    if (!report) return;
    const items = (report.safeItems || report.items || []).filter((x:any)=>this.isPendingRecheckItem(x));
    const ok = await this.askInlineConfirm({
      title:'Reject recheck?',
      message: items.length
        ? `This will reject/revert ${items.length} recheck test(s) and restore them back to report pending.`
        : 'This will reject/revert the active recheck test(s) in this child recheck report and restore them back to report pending.',
      details:'If this is an outsource recheck, its child outsource collection will be cancelled/removed from active outsource collection. Normal collection/report flows are not changed.',
      confirmText:'Reject recheck',
      cancelText:'Cancel'
    });
    if (!ok) return;
    const api:any = window.limsApi as any;
    if (!api.revertReportRecheck) { this.showError('Reject recheck action is not available in this build.'); return; }
    const result = await this.runAction(async()=>api.revertReportRecheck({ report_id:+report.id, report_item_ids:items.map((x:any)=>+x.id).filter(Boolean), reason:'Recheck rejected from Pending Rechecks' }), 'Unable to reject recheck.');
    if (!result) return;
    this.selectedReport.set(null); this.workspaceMode.set('ENTRY'); this.recheckEntryMode=false; this.reportStatus='DRAFT';
    await this.loadReports(); this.changed.emit(); this.showSuccess('Recheck rejected. Selected test(s) restored to report pending and removed from active outsource recheck collection.');
  }

  async startCorrectionFromQueue(id: number) {
    const report = await this.runAction(async () => this.toReportVm(await window.limsApi.getReport(id)), 'Unable to open report for correction.');
    if (report) this.openCorrectionModal(report);
  }
  openCorrectionModal(report: ReportVm) { this.reopenState.set({report, reason:'', error:''}); this.focusReportModalTextarea('reopen'); }
  async confirmReopenCorrection() {
    const state = this.reopenState(); if (!state) return;
    const reason = String(state.reason || '').trim();
    if (!reason) { this.reopenState.set({...state, error:'Correction reason is required.'}); return; }
    const api:any = window.limsApi as any;
    if (!api.reopenApprovedReportForCorrection) { this.reopenState.set({...state, error:'Correction reopen action is not available in this build.'}); return; }
    const saved = await this.runAction(async()=>api.reopenApprovedReportForCorrection(+state.report.id, { reason }), 'Unable to reopen report for correction.');
    if (!saved) return;
    this.reopenState.set(null);
    this.selectedReport.set(null);
    this.workspaceMode.set('ENTRY');
    this.reportStatus = 'TYPED';
    await this.loadReports();
    this.changed.emit();
    this.showSuccess('Approved report reopened for correction in Waiting Approval. No new report was created.');
  }
  validateSelectedReportGroup(report: ReportVm): string {
    const selected = this.reportableItems(report).filter((x:any)=>x.selected_for_entry === true);

    // Report typing/submission boundary is now the real workflow report id.
    // A single report can legitimately contain multiple physical specimens collected
    // in the same session, same workflow mode, and same vendor/timing.  Do not block
    // submission just because sample/specimen ids differ; each item still carries its
    // specimen id for traceability/integration.
    const reportIds = Array.from(new Set(selected
      .map((x:any)=>+(x.report_id || x.source_report_id || x.parent_report_id || report?.id || 0))
      .filter((id:number)=>id > 0)));
    if (reportIds.length > 1) return 'Selected tests belong to more than one report. Open one report at a time and submit again.';
    return '';
  }
  reportTypingGroupKey(x:any): string {
    // Kept only for older callers/debugging.  The active validation above uses report id,
    // not specimen id, because same-report multi-specimen submission is valid.
    const reportId = String(+(x.report_id || x.source_report_id || x.parent_report_id || 0));
    const mode = this.normalizedGroupPart(x.collection_mode || (this.isOutsourceItem(x) ? 'OUTSOURCE' : 'INHOUSE'));
    const vendor = String(+(x.outsource_vendor_id || x.vendor_id || 0));
    return `${reportId}|${mode}|${vendor}`;
  }
  onVendorMethodChange(report: ReportVm, item:any) {
    if (!item.vendor_result_method) item.vendor_result_method = 'ENTER_VALUES';
    if (item.vendor_result_method === 'ATTACH_REPORT_ONLY') {
      item.final_result_source = 'VENDOR_REPORT';
      if (String(item.vendor_report_file || '').trim()) item.result_value = 'See attached vendor report';
    } else if (item.final_result_source === 'VENDOR_REPORT') {
      item.final_result_source = this.truthy(item.internal_check_required) ? 'INTERNAL_CHECK' : 'OUTSOURCE';
      if (item.result_value === 'See attached vendor report') item.result_value = '';
    }
    this.refreshSelectedState(report);
  }
  onVendorReportRefChange(report: ReportVm, item:any) {
    item.vendor_report_status = String(item.vendor_report_file || '').trim() ? 'RECEIVED' : 'PENDING';
    if (item.vendor_result_method === 'ATTACH_REPORT_ONLY' && item.vendor_report_status === 'RECEIVED') item.result_value = 'See attached vendor report';
    this.refreshSelectedState(report);
  }
  pendingWarningText(report:any): string {
    const pending = this.pendingItemsForBill(report);
    return pending.length ? `${pending.length} test/profile item(s) are still pending for this bill. Approved report actions will include approved reports only.` : '';
  }
  pendingItemsForBill(report:any): any[] {
    const items = (this.queueDetailReport(report) || report)?.safeItems || report?.items || [];
    return (items || []).filter((x:any)=>x?.test_id && this.isPendingResultItem(x)).map((x:any)=>({label:`${x.source_profile_name ? x.source_profile_name + ': ' : ''}${x.test_name || 'Pending test'}`}));
  }
  approvedActionTitle(action: ApprovedAction): string { return action==='PDF' ? 'Export PDF' : action==='PRINT' ? 'Print' : action==='EMAIL' ? 'Email' : action==='WHATSAPP' ? 'WhatsApp' : action==='SMS' ? 'SMS' : 'View'; }
  approvedActionButton(action: ApprovedAction): string { return action==='PDF' ? 'Export selected reports' : action==='PRINT' ? 'Print selected reports' : action==='EMAIL' ? 'Continue to email' : action==='WHATSAPP' ? 'Send via WhatsApp' : action==='SMS' ? 'Send SMS' : 'View selected'; }
  async startApprovedAction(id:number, action: ApprovedAction) {
    const source = await this.runAction(async()=>this.toReportVm(await window.limsApi.getReport(id)), 'Unable to prepare approved report action.');
    if (!source) return;
    const sameBill = (this.reports() || []).filter((r:any)=>String(r.bill_no || '') === String(source.bill_no || ''));
    const defaultPrintGrouping: 'BILL' | 'REPORT' = this.reportQueueView === 'REPORT' ? 'REPORT' : 'BILL';
    const approved = sameBill.filter((r:any)=>(+r.approved_count || 0) > 0 || this.normalizeStatus(r.status)==='APPROVED').map((r:any)=>({ ...r, selected: defaultPrintGrouping === 'BILL' || +r.id === +source.id, status:'APPROVED', report_no: r.report_no || `RPT${String(r.id).padStart(4,'0')}`, item_count: (+r.approved_count || 0) || this.reportCompletedCount(r) || r.item_count || 0 }));
    if (!approved.some((r:any)=>+r.id === +source.id) && (this.normalizeStatus(source.status)==='APPROVED' || this.reportableItems(source).some((x:any)=>this.isApprovedResultItem(x)))) approved.unshift({ ...source, selected:true, status:'APPROVED', report_no:`RPT${String(source.id).padStart(4,'0')}`, item_count:this.reportableItems(source).filter((x:any)=>this.isApprovedResultItem(x)).length || this.reportableItems(source).length });
    const pending = this.reportableItems(source).filter((x:any)=>this.isPendingResultItem(x)).map((x:any)=>({label:`${x.source_profile_name ? x.source_profile_name + ': ' : ''}${x.test_name}`}));
    const printDefaults = await this.loadPrintDefaults();
    const placementInfo = this.analyzeSingleTestPlacement(source?.safeItems || source?.items || [], printDefaults.singleTestPlacement);
    let signatures:any[] = [];
    let coverPageAvailable = false;
    let includeCoverPage = false;
    try {
      const settings:any = await window.limsApi.getSettings();
      const coverPath = String(settings?.['report.simple.coverPageImagePath'] || '').trim();
      const coverFlag = String(settings?.['report.simple.coverPageEnabled'] || '').trim().toLowerCase();
      coverPageAvailable = !!coverPath;
      includeCoverPage = coverPageAvailable && (coverFlag === 'true' || coverFlag === '1' || coverFlag === 'yes' || coverFlag === 'on');
      const parsed = JSON.parse(String(settings?.['report.simple.signatureRowsJson'] || '[]'));
      const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.signatures) ? parsed.signatures : [];
      signatures = rows
        .map((x:any, index:number) => ({ row: x, index }))
        .filter((entry:any) => entry.row && entry.row.enabled !== false)
        .map((entry:any) => {
        const x = entry.row;
        const idValue = String(x.uid || x.id || entry.index);
        const saved = printDefaults.signatures?.[idValue] || printDefaults.signatures?.[String(x.id ?? '')] || printDefaults.signatures?.[String(entry.index)];
        return {
          id: idValue,
          sourceIndex: entry.index,
          selected: saved?.selected !== false,
          contentMode: this.normalizeSignContentMode(saved?.contentMode),
          label: String(x.label || x.name || (Array.isArray(x.lines) ? x.lines.map((line:any)=>String(line?.text || '').trim()).filter(Boolean)[0] : '') || `Signature ${entry.index + 1}`),
          hasImage: !!String(x.imagePath || x.signatureImagePath || '').trim()
        };
      });
    } catch { signatures = []; }
    this.approvedActionState.set({
      action,
      sourceReportId: id,
      reports: approved,
      pending,
      showProfileName: true,
      showSubHeader: true,
      withBackground: printDefaults.withBackground,
      includeCoverPage,
      coverPageAvailable,
      signatures,
      mergeMode: printDefaults.mergeMode || (defaultPrintGrouping === 'BILL' ? 'MERGE' : 'SEPARATE'),
      printGrouping: defaultPrintGrouping,
      singleTestPlacement: placementInfo.customAvailable ? 'CUSTOM' : printDefaults.singleTestPlacement,
      singleTestPlacementCustomAvailable: placementInfo.customAvailable,
      error: ''
    });
  }
  singleTestPlacementLabel(value: SingleTestPlacement | string): string {
    const mode = String(value || '').toUpperCase();
    if (mode === 'TOP') return 'At beginning';
    if (mode === 'CUSTOM') return 'Custom (typing order)';
    return 'At end';
  }
  private isSingleTestItem(row:any): boolean {
    return !!row?.test_id && !String(row?.source_profile_name || '').trim() && !(+(row?.source_profile_id || 0));
  }
  private analyzeSingleTestPlacement(items:any[], settingsDefault: SingleTestPlacement = 'DEPARTMENT'): { hasBoth: boolean; inferred: SingleTestPlacement; customAvailable: boolean } {
    const tests = (Array.isArray(items) ? items : []).filter((x:any)=>x?.test_id);
    const hasProfileTests = tests.some((x:any)=>!this.isSingleTestItem(x));
    const hasSingleTests = tests.some((x:any)=>this.isSingleTestItem(x));
    if (!hasProfileTests || !hasSingleTests) {
      return { hasBoth: false, inferred: settingsDefault === 'TOP' ? 'TOP' : 'DEPARTMENT', customAvailable: false };
    }
    const byDept = new Map<string, { singles: number[]; profiles: number[] }>();
    for (const row of tests) {
      const dept = String(row.department_name || '').trim().toLowerCase() || 'general';
      if (!byDept.has(dept)) byDept.set(dept, { singles: [], profiles: [] });
      const bucket = byDept.get(dept)!;
      const order = +(row.group_order_override ?? row.priority ?? 0);
      const within = this.cardWithinOrder(order);
      if (this.isSingleTestItem(row)) bucket.singles.push(within);
      else bucket.profiles.push(within);
    }
    let sawTop = false;
    let sawEnd = false;
    let sawCustom = false;
    for (const bucket of byDept.values()) {
      if (!bucket.singles.length || !bucket.profiles.length) continue;
      const sMin = Math.min(...bucket.singles);
      const sMax = Math.max(...bucket.singles);
      const pMin = Math.min(...bucket.profiles);
      const pMax = Math.max(...bucket.profiles);
      if (sMax < pMin) sawTop = true;
      else if (sMin > pMax) sawEnd = true;
      else sawCustom = true; // interleaved inside the department
    }
    let inferred: SingleTestPlacement = 'DEPARTMENT';
    if (sawCustom || (sawTop && sawEnd)) inferred = 'CUSTOM';
    else if (sawTop) inferred = 'TOP';
    else if (sawEnd) inferred = 'DEPARTMENT';
    const settingsNorm: SingleTestPlacement = settingsDefault === 'TOP' ? 'TOP' : 'DEPARTMENT';
    const customAvailable = inferred === 'CUSTOM' || inferred !== settingsNorm;
    return { hasBoth: true, inferred, customAvailable };
  }
  private normalizeSignContentMode(value: any): 'IMAGE_TEXT' | 'IMAGE_ONLY' | 'TEXT_ONLY' {
    const mode = String(value || 'IMAGE_TEXT').toUpperCase();
    if (mode === 'TEXT_ONLY') return 'TEXT_ONLY';
    if (mode === 'IMAGE_ONLY') return 'IMAGE_ONLY';
    return 'IMAGE_TEXT';
  }
  private async loadPrintDefaults() {
    const fallback = { withBackground: true, mergeMode: 'MERGE' as const, singleTestPlacement: 'DEPARTMENT' as const, signatures: {} as Record<string, { selected: boolean; contentMode: 'IMAGE_TEXT' | 'IMAGE_ONLY' | 'TEXT_ONLY' }> };
    try {
      const settings: any = await window.limsApi.getSettings();
      const parsed = JSON.parse(String(settings?.['report.printDefaults.json'] || '{}'));
      const signatures: Record<string, { selected: boolean; contentMode: 'IMAGE_TEXT' | 'IMAGE_ONLY' | 'TEXT_ONLY' }> = {};
      const source = parsed?.signatures && typeof parsed.signatures === 'object' ? parsed.signatures : {};
      Object.keys(source).forEach((key) => {
        const row = source[key] || {};
        signatures[String(key)] = {
          selected: row.selected !== false,
          contentMode: this.normalizeSignContentMode(row.contentMode)
        };
      });
      return {
        withBackground: parsed?.withBackground !== false,
        mergeMode: (String(parsed?.mergeMode || 'MERGE').toUpperCase() === 'SEPARATE' ? 'SEPARATE' : 'MERGE') as 'MERGE' | 'SEPARATE',
        singleTestPlacement: (String(parsed?.singleTestPlacement || 'DEPARTMENT').toUpperCase() === 'TOP' ? 'TOP' : 'DEPARTMENT') as 'TOP' | 'DEPARTMENT',
        signatures
      };
    } catch {
      return fallback;
    }
  }
  approvedSelectedCount(state:any): number { return (state?.reports || []).filter((r:any)=>r.selected && r.status === 'APPROVED').length; }
  approvedSelectedSignatures(state:any): any[] { return (state?.signatures || []).filter((x:any)=>x?.selected); }
  signatureContentSummary(state:any): string {
    const selected = this.approvedSelectedSignatures(state);
    if (!selected.length) return 'None';
    const imageText = selected.filter((x:any)=>this.normalizeSignContentMode(x.contentMode) === 'IMAGE_TEXT').length;
    const imageOnly = selected.filter((x:any)=>this.normalizeSignContentMode(x.contentMode) === 'IMAGE_ONLY').length;
    const textOnly = selected.filter((x:any)=>this.normalizeSignContentMode(x.contentMode) === 'TEXT_ONLY').length;
    const parts: string[] = [];
    if (imageText) parts.push(`${imageText} image+text`);
    if (imageOnly) parts.push(`${imageOnly} image`);
    if (textOnly) parts.push(`${textOnly} text`);
    return parts.join(' · ') || 'Image + text';
  }
  approvedSignatureControl(sign:any): FormControl { return this.fieldControl(sign,'selected') as FormControl; }
  coverPageControl(state:any): FormControl { return this.setControlDisabled(this.fieldControl(state,'includeCoverPage'), !state?.coverPageAvailable); }
  private buildApprovedOutputOptions(state:any, selected:any[]) {
    const selectedSigns = (state.signatures || []).filter((x:any)=>x.selected);
    const signature_content: Record<string, 'IMAGE_TEXT' | 'IMAGE_ONLY' | 'TEXT_ONLY'> = {};
    selectedSigns.forEach((sign:any) => {
      signature_content[String(sign.id)] = this.normalizeSignContentMode(sign.contentMode);
    });
    return {
      show_profile_name: state.showProfileName,
      show_sub_header: state.showSubHeader,
      show_header: true,
      withBackground: state.withBackground,
      include_cover_page: !!state.includeCoverPage && !!state.coverPageAvailable,
      signature_ids: selectedSigns.map((x:any)=>String(x.id)),
      signature_content,
      show_signatures: selectedSigns.length > 0,
      merge_mode: state.mergeMode,
      single_test_placement: state.singleTestPlacement,
      report_ids: selected.map((r:any)=>+r.id)
    };
  }
  moveApprovedReport(state:any, index:number, direction:number) {
    const next = index + direction;
    if (!state || next < 0 || next >= state.reports.length) return;
    const rows = [...state.reports];
    [rows[index], rows[next]] = [rows[next], rows[index]];
    this.approvedActionState.set({...state, reports:rows});
  }
  async quickDeleteFinishedGroup(row:any) {
    const ids:number[] = this.reportQueueView === 'BILL' && Array.isArray(row?._approved_report_ids) ? row._approved_report_ids.map((x:any)=>+x).filter((x:number)=>x>0) : [+this.primaryApprovedReportId(row)].filter((x:number)=>x>0);
    if (!ids.length) return;
    const ok = await this.askInlineConfirm({ title:ids.length > 1 ? 'Delete finished reports for this bill?' : 'Delete finished report?', message:ids.length > 1 ? `This will delete ${ids.length} finished reports and return their tests to Pending.` : 'This will remove this finished report and return its tests to Pending.', details:ids.length > 1 ? 'All finished reports currently grouped under this bill will be affected.' : 'Other finished reports for the same bill stay finished.', confirmText:ids.length > 1 ? 'Delete reports' : 'Delete report', cancelText:'Cancel' });
    if (!ok) return;
    const api:any = window.limsApi as any;
    if (!api.quickDeleteReport) { this.showError('Quick report delete action is not available in this build.'); return; }
    const result = await this.runAction(async()=>{ for (const id of ids) await api.quickDeleteReport(id, 'Deleted from Finished Reports'); return true; }, 'Unable to delete finished report(s).');
    if (!result) return;
    await this.loadReports(); this.changed.emit(); this.showSuccess(`${ids.length} finished report${ids.length===1?'':'s'} deleted. Tests are back in Pending.`);
  }

  private patientMobileDigits(raw: any): string {
    return String(raw || '').replace(/[^0-9]/g, '');
  }

  private focusWhatsAppMobileInput() {
    let tries = 0;
    const focus = () => {
      tries += 1;
      const el = document.querySelector('input[data-whatsapp-autofocus="1"]') as HTMLInputElement | null;
      if (el) {
        el.focus({ preventScroll: true });
        el.select?.();
        return;
      }
      if (tries < 8) window.setTimeout(focus, 50);
    };
    window.setTimeout(focus, 80);
  }

  private openWhatsAppPrompt(row: any, purpose: 'contact' | 'report' = 'contact'): Promise<string | null> {
    this.whatsAppMobileControl.setValue('');
    this.whatsAppPrompt.set({
      patientName: String(row?.patient_name || '').trim(),
      billNo: String(row?.bill_no || '').trim(),
      error: '',
      purpose
    });
    this.focusWhatsAppMobileInput();
    return new Promise(resolve => {
      this.whatsAppPromptResolver = resolve;
    });
  }

  closeWhatsAppPrompt() {
    this.whatsAppPrompt.set(null);
    const resolve = this.whatsAppPromptResolver;
    this.whatsAppPromptResolver = null;
    resolve?.(null);
  }

  confirmWhatsAppPrompt() {
    const state = this.whatsAppPrompt();
    if (!state) return;
    const mobile = this.patientMobileDigits(this.whatsAppMobileControl.value);
    if (mobile.length < 8) {
      this.whatsAppPrompt.set({ ...state, error: 'Enter a valid mobile number (at least 8 digits).' });
      this.focusWhatsAppMobileInput();
      return;
    }
    this.whatsAppPrompt.set(null);
    const resolve = this.whatsAppPromptResolver;
    this.whatsAppPromptResolver = null;
    resolve?.(mobile);
  }

  private async launchWhatsAppContact(mobile: string) {
    const api: any = window.limsApi as any;
    if (!api.openWhatsAppContact) {
      this.showError('Open WhatsApp is not available in this build. Restart the app after rebuild.');
      return;
    }
    const result = await this.runAction(async () => api.openWhatsAppContact(mobile), 'Unable to open WhatsApp.');
    if (result) this.showSuccess(`Opened WhatsApp for ${result.mobile || mobile}.`);
  }

  async openPatientWhatsApp(row: any) {
    let mobile = this.patientMobileDigits(row?.patient_mobile || row?.mobile);
    if (!mobile) {
      const reportId = +this.primaryApprovedReportId(row) || 0;
      if (reportId) {
        const report = await this.runAction(async () => window.limsApi.getReport(reportId), 'Unable to load patient mobile.');
        mobile = this.patientMobileDigits((report as any)?.patient_mobile || (report as any)?.mobile);
      }
    }
    if (!mobile) {
      mobile = (await this.openWhatsAppPrompt(row)) || '';
      if (!mobile) return;
    }
    await this.launchWhatsAppContact(mobile);
  }

  async confirmApprovedAction() {
    const state = this.approvedActionState(); if (!state) return;
    const selected = (state.reports || []).filter((r:any)=>r.selected && r.status === 'APPROVED');
    if (!selected.length) { this.approvedActionState.set({...state, error:'Select at least one approved report.'}); return; }
    const opts = this.buildApprovedOutputOptions(state, selected);
    if (state.action === 'VIEW') { this.approvedActionState.set(null); await this.safeOpenPath(() => (window.limsApi as any).approvedReportPdfExport(+selected[0].id, opts)); return; }
    if (state.action === 'PDF') {
      this.approvedActionState.set(null);
      if (state.mergeMode === 'SEPARATE' && selected.length > 1) {
        await this.runAction(async()=>{ for (const report of selected) await (window.limsApi as any).approvedReportPdfExport(+report.id, {...opts, report_ids:[+report.id], merge_mode:'SEPARATE'}); return true; }, 'Unable to export selected reports separately.');
        await this.afterDeliveryAction(`${selected.length} report PDFs exported separately.`);
      } else {
        await this.safeExportPath(() => (window.limsApi as any).approvedReportPdfExport(+selected[0].id, opts));
        await this.afterDeliveryAction('PDF exported. Report delivery status updated.');
      }
      return;
    }
    if (state.action === 'PRINT') {
      this.approvedActionState.set(null);
      if (state.mergeMode === 'SEPARATE') {
        await this.runAction(async()=>{
          for (const report of selected) {
            await (window.limsApi as any).approvedReportPrint(+report.id, {
              ...opts,
              report_ids: [+report.id],
              merge_mode: 'SEPARATE'
            });
          }
          return true;
        }, 'Unable to print selected reports separately.');
        await this.afterDeliveryAction(`${selected.length} report${selected.length === 1 ? '' : 's'} opened separately for printing.`);
      } else {
        await this.safeOpenPath(() => (window.limsApi as any).approvedReportPrint(+selected[0].id, {...opts, merge_mode:'MERGE'}));
        await this.afterDeliveryAction('Bill-wise report opened for printing. Report print status updated.');
      }
      return;
    }
    if (state.action === 'EMAIL') {
      this.approvedActionState.set(null);
      await this.openEmailCompose(+selected[0].id, opts, selected[0]);
      return;
    }
    if (state.action === 'WHATSAPP') {
      this.approvedActionState.set(null);
      const report = selected[0];
      let mobile = this.patientMobileDigits(report?.patient_mobile || report?.mobile);
      if (!mobile) {
        const fresh = await this.runAction(async () => window.limsApi.getReport(+report.id), 'Unable to load patient mobile.');
        mobile = this.patientMobileDigits((fresh as any)?.patient_mobile || (fresh as any)?.mobile);
      }
      if (!mobile) {
        mobile = (await this.openWhatsAppPrompt(report, 'report')) || '';
        if (!mobile) return;
      }
      await this.runWhatsAppHandoff(+report.id, { ...opts, mobile }, String(report?.bill_no || ''));
      return;
    }
    if (state.action === 'SMS') { this.approvedActionState.set(null); await this.runDeliveryAction(async()=> (window.limsApi as any).approvedReportSms(+selected[0].id, opts), 'SMS handoff opened. Report SMS status updated.'); return; }
  }

  async openEmailCompose(reportId: number, opts: any, reportRow?: any) {
    const drafted = await this.runAction(async () => {
      const api = window.limsApi as any;
      if (typeof api.emailComposeDefaults === 'function') return api.emailComposeDefaults(reportId);
      const report = await window.limsApi.getReport(reportId);
      return {
        to: String(report?.patient_email || report?.email || '').trim(),
        subject: `Lab report ${report?.bill_no || ''}`.trim(),
        body: '',
        fromAddress: '',
        fromName: '',
        configured: false
      };
    }, 'Unable to prepare email.');
    if (!drafted) return;
    const patientName = String(reportRow?.patient_name || drafted.patientName || '').trim();
    const recipients = Array.isArray(drafted.recipients) ? drafted.recipients : [];
    this.emailComposeState.set({
      reportId,
      billNo: String(reportRow?.bill_no || drafted.billNo || '').trim(),
      patientName,
      fromAddress: String(drafted.fromAddress || '').trim(),
      configured: !!drafted.configured,
      to: String(drafted.to || '').trim(),
      subject: String(drafted.subject || '').trim(),
      body: String(drafted.body || ''),
      opts,
      error: drafted.configured ? '' : 'Gmail is not configured. Open Settings & Backup, enter the Gmail address and App Password, then Save.',
      askWho: !!drafted.askWho,
      recipients,
      chosenRecipient: recipients.length === 1 ? recipients[0].key : '',
      recipientDefault: drafted.recipientDefault === 'consultant_institution' ? 'consultant_institution' : 'patient',
      consultantName: String(drafted.consultantName || '').trim(),
      consultantEmail: String(drafted.consultantEmail || '').trim(),
      institutionName: String(drafted.institutionName || '').trim(),
      institutionEmail: String(drafted.institutionEmail || '').trim()
    });
  }

  onEmailRecipientChoice(state: NonNullable<EmailComposeState>, recipient: EmailRecipientChoice) {
    state.chosenRecipient = recipient.key;
    state.to = recipient.email;
    this.fieldControl(state, 'to').setValue(recipient.email);
  }

  async confirmEmailCompose() {
    const state = this.emailComposeState();
    if (!state) return;
    const to = String(state.to || '').trim();
    const subject = String(state.subject || '').trim();
    if (!state.configured) {
      this.emailComposeState.set({ ...state, error: 'Gmail is not configured. Open Settings & Backup, enter the Gmail address and App Password, then Save.' });
      return;
    }
    if (!to || !to.includes('@')) {
      this.emailComposeState.set({
        ...state,
        error: state.askWho
          ? 'Choose consultant or clinic, or type a recipient email address.'
          : 'Enter a valid recipient email address.'
      });
      return;
    }
    if (!subject) {
      this.emailComposeState.set({ ...state, error: 'Enter a subject.' });
      return;
    }
    this.emailComposeState.set(null);
    await this.runDeliveryAction(
      async () => (window.limsApi as any).approvedReportEmail(+state.reportId, { ...state.opts, to, subject, body: String(state.body || '') }),
      `Report emailed to ${to}.`
    );
  }

  private beginWhatsAppHandoff(billNo: string, options?: { subscribe?: boolean }) {
    const subscribe = options?.subscribe !== false;
    if (subscribe) {
      this.whatsAppHandoffUnsub?.();
      this.whatsAppHandoffUnsub = null;
    }
    this.whatsAppHandoff.set({
      title: 'Sending via WhatsApp',
      billNo: billNo || '-',
      progress: 5,
      steps: [
        { id: 'clipboard', label: 'Copying PDF to clipboard', status: 'pending' },
        { id: 'whatsapp', label: 'Opening WhatsApp', status: 'pending' }
      ],
      summary: '',
      clipboardCopied: null,
      clipboardMode: '',
      exportPath: '',
      done: false,
      cancelled: false,
      error: ''
    });
    if (subscribe) {
      const api: any = window.limsApi as any;
      if (typeof api.onWhatsAppHandoffProgress === 'function') {
        this.whatsAppHandoffUnsub = api.onWhatsAppHandoffProgress((payload: any) => this.applyWhatsAppHandoffProgress(payload));
      }
    }
  }

  private ensureWhatsAppHandoffVisible(billNo: string) {
    if (!this.whatsAppHandoff()) this.beginWhatsAppHandoff(billNo, { subscribe: false });
  }

  private applyWhatsAppHandoffProgress(payload: any) {
    const sid = String(payload?.id || '');
    // PDF export uses the global Report Generation overlay first; open WhatsApp status only after that phase.
    if (!payload || sid === 'generate') return;
    this.ensureWhatsAppHandoffVisible(String(payload?.billNo || ''));
    const cur = this.whatsAppHandoff();
    if (!cur) return;
    const nextSteps = [...cur.steps];
    if (sid && sid !== 'done') {
      const idx = nextSteps.findIndex(s => s.id === sid);
      const step: WhatsAppHandoffStep = {
        id: sid,
        label: String(payload.label || sid),
        status: (payload.status || 'running') as WhatsAppHandoffStep['status'],
        detail: String(payload.detail || '')
      };
      if (idx >= 0) nextSteps[idx] = step;
      else nextSteps.push(step);
    }
    let clipboardCopied = cur.clipboardCopied;
    let clipboardMode = cur.clipboardMode;
    if (payload.clipboardCopied != null) {
      clipboardCopied = !!payload.clipboardCopied;
      clipboardMode = String(payload.clipboardMode || clipboardMode || '');
    } else if (sid === 'clipboard') {
      if (payload.status === 'done') {
        clipboardCopied = true;
        clipboardMode = /path copied/i.test(String(payload.label || '')) ? 'path' : 'file';
      } else if (payload.status === 'error') {
        clipboardCopied = false;
        clipboardMode = '';
      }
    }
    const exportPath = (sid === 'clipboard' || sid === 'done') && payload.detail
      ? String(payload.detail)
      : cur.exportPath;
    const done = sid === 'done' || payload.cancelled === true;
    this.whatsAppHandoff.set({
      ...cur,
      billNo: String(payload.billNo || cur.billNo || '-'),
      progress: Math.max(cur.progress, Number(payload.progress || 0) || cur.progress),
      steps: nextSteps,
      summary: sid === 'done' ? String(payload.label || cur.summary || '') : cur.summary,
      clipboardCopied,
      clipboardMode,
      exportPath,
      done,
      cancelled: !!payload.cancelled,
      error: payload.status === 'error' && sid !== 'clipboard' ? String(payload.detail || cur.error || '') : cur.error
    });
  }

  closeWhatsAppHandoff() {
    this.whatsAppHandoffUnsub?.();
    this.whatsAppHandoffUnsub = null;
    this.whatsAppHandoff.set(null);
  }

  private async runWhatsAppHandoff(reportId: number, opts: any, billNo: string) {
    // Subscribe early, but do not open WhatsApp status until PDF Report Generation finishes.
    this.whatsAppHandoffUnsub?.();
    this.whatsAppHandoffUnsub = null;
    this.whatsAppHandoff.set(null);
    const api: any = window.limsApi as any;
    if (typeof api.onWhatsAppHandoffProgress === 'function') {
      this.whatsAppHandoffUnsub = api.onWhatsAppHandoffProgress((payload: any) => this.applyWhatsAppHandoffProgress(payload));
    }
    try {
      const result = await this.runAction(
        async () => (window.limsApi as any).approvedReportWhatsapp(reportId, opts),
        'Unable to complete WhatsApp handoff.'
      );
      if (!result) {
        this.ensureWhatsAppHandoffVisible(billNo);
        const cur = this.whatsAppHandoff();
        if (cur && !cur.done) {
          this.whatsAppHandoff.set({ ...cur, done: true, error: cur.error || 'WhatsApp handoff failed.', progress: 100 });
        }
        return;
      }
      if (result.cancelled) {
        this.ensureWhatsAppHandoffVisible(billNo);
        const cur = this.whatsAppHandoff();
        if (cur) this.whatsAppHandoff.set({ ...cur, done: true, cancelled: true, progress: 100, summary: 'Cancelled' });
        return;
      }
      this.ensureWhatsAppHandoffVisible(billNo);
      const cur = this.whatsAppHandoff();
      if (cur) {
        this.whatsAppHandoff.set({
          ...cur,
          done: true,
          progress: 100,
          exportPath: String(result.file || cur.exportPath || ''),
          clipboardCopied: result.clipboardCopied != null ? !!result.clipboardCopied : cur.clipboardCopied,
          clipboardMode: String(result.clipboardMode || cur.clipboardMode || ''),
          summary: String(result.summary || cur.summary || 'WhatsApp handoff finished.'),
          error: result.clipboardCopied === false ? String(result.clipboardError || '') : cur.error
        });
      }
      await this.afterDeliveryAction(
        result?.clipboardCopied && result?.clipboardMode === 'file'
          ? 'WhatsApp opened. Report PDF is on the clipboard — press Ctrl+V in the chat to attach.'
          : result?.clipboardCopied
            ? 'WhatsApp opened. PDF path copied — attach manually if paste does not work.'
            : 'WhatsApp opened. Attach the report PDF manually from the reports folder.'
      );
    } catch (err: any) {
      this.ensureWhatsAppHandoffVisible(billNo);
      const cur = this.whatsAppHandoff();
      if (cur) {
        this.whatsAppHandoff.set({
          ...cur,
          done: true,
          progress: 100,
          error: this.cleanErrorMessage(err?.message || err || 'WhatsApp handoff failed.')
        });
      }
    }
  }

  async reportPdf(id:number,bg:boolean){ await this.safeOpenPath(() => window.limsApi.reportPdf(id,bg)); }
  async reportExcel(id:number){ await this.safeOpenPath(() => window.limsApi.reportExcel(id)); }
  async printReport(id:number){ await this.safeOpenPath(() => window.limsApi.printReport(id)); }
  async approvedPdfExport(id:number){ await this.safeExportPath(() => (window.limsApi as any).approvedReportPdfExport(id)); await this.afterDeliveryAction('PDF exported. Report delivery status updated.'); }
  async approvedPrint(id:number){ await this.safeOpenPath(() => (window.limsApi as any).approvedReportPrint(id)); await this.afterDeliveryAction('Print opened. Report print status updated.'); }
  async approvedEmail(id:number){ await this.runDeliveryAction(async()=> (window.limsApi as any).approvedReportEmail(id), 'Email handoff opened. Report email status updated.'); }
  async approvedSms(id:number){ await this.runDeliveryAction(async()=> (window.limsApi as any).approvedReportSms(id), 'SMS handoff opened. Report SMS status updated.'); }
  async runDeliveryAction(action:()=>Promise<any>, message:string){ await this.runAction(async()=>{ const result=await action(); if(result?.file && result?.openFile !== false) await window.limsApi.openPath(result.file); return result; }, 'Unable to complete approved report delivery action.'); await this.afterDeliveryAction(message); }
  async afterDeliveryAction(message:string){ await this.loadReports(); const current=this.selectedReport(); if(current?.id){ const raw=await this.runAction(async()=>window.limsApi.getReport(current.id),'Unable to refresh report delivery status.'); if(raw) this.selectedReport.set(this.toReportVm(raw)); } this.changed.emit(); window.setTimeout(()=>this.showSuccess(message), 0); }
  async safeOpenPath(action:()=>Promise<string>){ await this.runAction(async()=>{ const filePath=await action(); if(!filePath) throw new Error('No file was generated.'); await window.limsApi.openPath(filePath); }, 'Unable to open generated file.'); }
  async safeExportPath(action:()=>Promise<string>){ await this.runAction(async()=>{ const filePath=await action(); if(!filePath) throw new Error('No file was generated.'); const folder = String(filePath).replace(/[\\/][^\\/]*$/, ''); await window.limsApi.openPath(folder || filePath); }, 'Unable to export report PDF.'); }

  toReportVm(raw:any): ReportVm {
    const report: ReportVm = {...(raw || {})} as ReportVm;
    report.status = this.normalizeStatus(report.status);
    report.profile_remarks = this.parseProfileRemarksMap(raw?.profile_remarks ?? raw?.profile_remarks_json);
    report.history_pages_on_report = (raw?.history_pages_on_report === 0 || raw?.history_pages_on_report === '0' || raw?.history_pages_on_report === false) ? 0 : 1;
    report.history_chart_links_json = this.normalizeHistoryChartLinksJson(raw?.history_chart_links_json ?? raw?.historyChartLinksJson);
    if (this.quickReporting || String(raw?.report_scope || '').toUpperCase() === 'QUICK') this.hydrateQuickReportDateTimes(report, raw);
    report.safeItems = this.cleanItems(raw?.items || [], report);
    // Sync Auto flags on open (analyzer-filled / seeded rows may have value but empty flag_status).
    for (const item of report.safeItems) {
      if (item?._isHeading || !item?.test_id) continue;
      this.applyClientFlag(item);
    }
    report._interpretations = this.buildInterpretationEntries(report);
    this.prepareEntrySelection(report);
    this.refreshSelectedState(report);
    return report;
  }
  private hydrateQuickReportDateTimes(report: any, raw: any) {
    const overridden = (value: any) => value === 1 || value === true || value === '1';
    report.collected_at_overridden = overridden(raw?.collected_at_overridden) ? 1 : 0;
    const collectedSource = String(raw?.collected_time_source || raw?.collectedTimeSource || '').toUpperCase();
    report.collected_time_source = report.collected_at_overridden || collectedSource === 'CURRENT' ? 'CURRENT' : 'COLLECTED';
    report._collected_source_dirty = false;
    report._collected_at_baseline = DateTimeSettingsService.toInputDateTime(
      raw?.collected_at_baseline || (!report.collected_at_overridden ? raw?.collected_at : null) || raw?.bill_date || raw?.created_at
    ) || '';
    report.collected_at = DateTimeSettingsService.toInputDateTime(
      raw?.collected_at || report._collected_at_baseline || raw?.bill_date || DateTimeSettingsService.nowInputValue()
    ) || DateTimeSettingsService.nowInputValue();
    if (!report._collected_at_baseline) report._collected_at_baseline = report.collected_at;
    report.reported_at_overridden = overridden(raw?.reported_at_overridden) ? 1 : 0;
    const reportedSource = String(raw?.reported_time_source || raw?.reportedTimeSource || 'CREATED').toUpperCase();
    report.reported_time_source = report.reported_at_overridden || reportedSource === 'CURRENT'
      ? 'CURRENT'
      : reportedSource === 'PRINTED' ? 'PRINTED' : 'CREATED';
    report._reported_at_clear = false;
    report._reported_source_dirty = false;
    report.created_at = raw?.created_at || raw?.createdAt || report.created_at;
    report.reported_at = DateTimeSettingsService.toInputDateTime(
      report.reported_at_overridden
        ? (raw?.reported_at || raw?.reported_at_override)
        : (report.reported_time_source === 'PRINTED'
          ? DateTimeSettingsService.nowInputValue()
          : (raw?.reported_at || raw?.created_at || raw?.createdAt))
    ) || DateTimeSettingsService.nowInputValue();
  }
  private interpretationOverrideMap(report: ReportVm): Record<string, { enabled: boolean; text?: string }> {
    try { return JSON.parse(String(report?.interpretation_overrides_json || '{}')) || {}; } catch { return {}; }
  }
  /** Interpretations enabled in Masters (or already changed on this report), keyed like the saved overrides. */
  private buildInterpretationEntries(report: ReportVm): Record<string, ReportInterpretationEntry> {
    const saved = this.interpretationOverrideMap(report);
    const entries: Record<string, ReportInterpretationEntry> = {};
    const add = (key: string, kind: 'test' | 'profile', label: string, masterOn: any, masterText: any) => {
      if (entries[key]) return;
      const override = saved[key];
      const master = String(masterText || '');
      if (!override && !(this.truthy(masterOn) && hasNarrativeContent(master))) return;
      const text = typeof override?.text === 'string' ? override.text : undefined;
      entries[key] = { key, kind, label, enabled: override ? override.enabled !== false : true, masterText: master, text, html: text ?? master, open: false };
    };
    for (const item of report.safeItems || []) {
      if (!item?.test_id || item._isHeading) continue;
      const profileId = +(item.source_profile_id || 0) || 0;
      add(`test:${profileId}:${+item.test_id}`, 'test', item.test_name, item.interpretation_enabled, item.interpretation_text);
      if (profileId) add(`profile:${profileId}`, 'profile', item.source_profile_name || 'Profile', item.profile_interpretation_enabled, item.profile_interpretation_text);
    }
    return entries;
  }
  private interpretationOverridesForSave(report: ReportVm) {
    const map = this.interpretationOverrideMap(report);
    for (const entry of Object.values(report?._interpretations || {}) as ReportInterpretationEntry[]) {
      if (entry.enabled && entry.text === undefined) delete map[entry.key];
      else map[entry.key] = { enabled: entry.enabled, ...(entry.text === undefined ? {} : { text: entry.text }) };
    }
    return map;
  }
  testInterpretation(report: ReportVm, item: any): ReportInterpretationEntry | null {
    if (!item?.test_id || item.selected_for_entry === false) return null;
    return report?._interpretations?.[`test:${+(item.source_profile_id || 0) || 0}:${+item.test_id}`] || null;
  }
  profileInterpretation(report: ReportVm, section: ReportSection): ReportInterpretationEntry | null {
    if (section?.kind !== 'PROFILE') return null;
    const seed = (section.items || []).find((x: any) => x?.test_id && +(x.source_profile_id || 0) && x.selected_for_entry !== false);
    return seed ? report?._interpretations?.[`profile:${+seed.source_profile_id}`] || null : null;
  }
  editInterpretation(entry: ReportInterpretationEntry, html: string) {
    entry.html = html;
    entry.text = html === entry.masterText ? undefined : html;
  }
  interpretationIsEmpty(entry: ReportInterpretationEntry): boolean { return !entry.open && entry.text !== undefined && !hasNarrativeContent(entry.text); }
  async resetInterpretation(entry: ReportInterpretationEntry) {
    const ok = await this.askInlineConfirm({
      title: 'Use the Masters text again?',
      message: `The changes to "${entry.label}" made on this report will be removed.`,
      details: 'Nothing is changed in Test Master or Profile Master.',
      confirmText: 'Use Masters text', cancelText: 'Keep my changes'
    });
    if (!ok) return;
    entry.text = undefined;
    entry.html = entry.masterText;
  }
  private parseProfileRemarksMap(raw: any): Record<string, string> {
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        const key = String(k || '').trim();
        const text = String(v ?? '').trim();
        if (key) out[key] = text;
      }
      return out;
    }
    try { return this.parseProfileRemarksMap(JSON.parse(String(raw || '{}'))); } catch { return {}; }
  }
  private profileRemarksKeys(section: ReportSection): string[] {
    const seed = (section.items || []).find((x: any) => +(x?.source_profile_id || 0) || String(x?.source_profile_name || '').trim()) || section.items?.[0];
    const id = +(seed?.source_profile_id || 0) || 0;
    const name = String(section.name || seed?.source_profile_name || '').trim();
    const keys: string[] = [];
    if (id > 0) { keys.push(String(id), `id:${id}`); }
    if (name) { keys.push(name, `name:${name}`); }
    if (section.key) keys.push(String(section.key));
    return [...new Set(keys.filter(Boolean))];
  }
  private lookupProfileRemarks(map: Record<string, string>, section: ReportSection): string {
    for (const key of this.profileRemarksKeys(section)) {
      const text = String(map?.[key] || '').trim();
      if (text) return text;
    }
    return '';
  }
  private writeProfileRemarks(report: ReportVm, section: ReportSection, value: string) {
    const map = this.parseProfileRemarksMap(report.profile_remarks);
    const text = String(value || '').trim();
    const keys = this.profileRemarksKeys(section);
    for (const key of keys) {
      if (text) map[key] = text;
      else delete map[key];
    }
    report.profile_remarks = map;
  }
  profileRemarksControl(report: ReportVm, section: ReportSection): FormControl<any> {
    if (!report.profile_remarks || typeof report.profile_remarks !== 'object') {
      report.profile_remarks = this.parseProfileRemarksMap(report.profile_remarks_json);
    }
    const sectionAny = section as any;
    if (sectionAny._profileRemarks === undefined) {
      sectionAny._profileRemarks = this.lookupProfileRemarks(report.profile_remarks, section);
    }
    return this.reactiveControl(sectionAny, '_profileRemarks', (value) => {
      this.writeProfileRemarks(report, section, String(value ?? ''));
    });
  }
  cleanItems(items:any[], report?: any): any[] {
    const keepExcluded = !!this.quickReporting || String(report?.report_scope || '').toUpperCase() === 'QUICK';
    const seen = new Set<string>();
    const cleaned = (Array.isArray(items) ? items : [])
      .filter(x => {
        if (!x) return false;
        // Finished Quick edit must still show excluded rows (unchecked) so values can be re-included.
        if (keepExcluded) return true;
        return x.selected_for_reporting !== false && +x.selected_for_reporting !== 0;
      })
      .map((x,i) => {
        const heading = !x.test_id;
        const excluded = x.selected_for_reporting === false || +x.selected_for_reporting === 0;
        const item:any = {
          ...x,
          _key:`${x.id || 'row'}-${x.test_id || 'head'}-${i}`,
          _isHeading: heading,
          test_name:x.test_name || x.name || (heading ? 'Profile' : 'Test'),
          department_name:x.department_name || '',
          selected_for_entry: x.selected_for_entry === false ? false : (excluded ? false : (x.selected_for_entry ?? true)),
          selected_for_reporting: excluded ? 0 : (x.selected_for_reporting ?? 1),
          recheck_mode:x.recheck_mode || 'NONE'
        };
        if (!heading && this.optionEngine.accepts(item)) item.optionsValue = this.optionEngine.options(item);
        return item;
      })
      .filter(x => { const key = String(x.id || x._key); if (seen.has(key)) return false; seen.add(key); return true; });
    if (this.quickReporting) this.ensureQuickOrderDefaults(cleaned);
    return cleaned.sort((a,b) => this.itemSortKey(a, b));
  }
  /**
   * Card-within-department order.
   * Masters profile report_order uses safe gaps (1000, 2000, … 19000, 21000).
   * Do NOT apply legacy dept*10000+% — that turned 21000→1000 and 19000→9000
   * and reversed Microscopic vs Urine Examination in typing.
   * Department sort uses department_priority separately.
   */
  private cardWithinOrder(value:any): number {
    const n = +value;
    if (!Number.isFinite(n)) return 0;
    return n;
  }
  /** Effective department print order (typing override wins over Masters). */
  private effectiveDepartmentOrder(item:any): number {
    const override = +(item?.department_order_override ?? Number.NaN);
    if (Number.isFinite(override)) return override;
    if ((+item?.department_order_overridden === 1 || item?._departmentOrderOverridden)
      && item?.department_priority != null && item?.department_priority !== '') {
      return +item.department_priority;
    }
    return +(item?.department_priority ?? 9999) || 9999;
  }
  private itemSortKey(a:any, b:any): number {
    // Always department first, then card-within (profiles + singles). Never cross-dept via card ranks.
    return this.effectiveDepartmentOrder(a) - this.effectiveDepartmentOrder(b) ||
      this.cardWithinOrder(a.group_order_override ?? a.priority) - this.cardWithinOrder(b.group_order_override ?? b.priority) ||
      (+(a.report_order_override ?? a.priority ?? 0)) - (+(b.report_order_override ?? b.priority ?? 0)) ||
      (+a.id || 0) - (+b.id || 0);
  }
  ensureQuickOrderDefaults(items:any[]) {
    for (const x of items || []) {
      if (!x || !x.test_id) continue;
      const deptKey = String(x.department_name || '').trim().toLowerCase();
      const mastersDept = this.departmentPriorityByName.get(deptKey) ?? 9999;
      const deptOverridden = !!(+x.department_order_overridden === 1 || x._departmentOrderOverridden
        || (x.department_order_override !== null && x.department_order_override !== undefined && x.department_order_override !== ''));
      if (deptOverridden) {
        const override = +(x.department_order_override ?? x.department_priority ?? mastersDept);
        x.department_order_override = override;
        x.department_priority = override;
        x._departmentOrderOverridden = true;
        x.department_order_overridden = 1;
      } else {
        const deptPriority = x.department_priority != null && x.department_priority !== ''
          ? +x.department_priority
          : mastersDept;
        x.department_priority = deptPriority;
      }
      const isSingle = !(+(x.source_profile_id || 0)) && !String(x.source_profile_name || '').trim();
      if (+x.report_order_overridden === 1 || x._reportOrderOverridden) {
        x._reportOrderOverridden = true;
        x.report_order_overridden = 1;
      }
      if (+x.group_order_overridden === 1 || x._groupOrderOverridden) {
        x._groupOrderOverridden = true;
        x.group_order_overridden = 1;
      }
      const masterRo = +(x.master_report_order ?? 0) || 0;
      const hasSaved = x.report_order_override !== null
        && x.report_order_override !== undefined
        && x.report_order_override !== '';
      // Singles: keep whatever was saved (Masters number or typing ↑↓). Fill only if empty.
      if (isSingle && !hasSaved && masterRo) {
        x.report_order_override = masterRo;
      }
      if (x.group_order_override === null || x.group_order_override === undefined || x.group_order_override === '') {
        // Card-within-department only. Singles default after profiles (5000).
        x.group_order_override = isSingle ? 5000 : (+(x.report_order_override ?? masterRo ?? x.priority ?? 0) || 0);
      } else {
        // Keep stored card order as Masters report_order / typing value (no %10000 strip).
        x.group_order_override = this.cardWithinOrder(x.group_order_override);
      }
      if (x.report_order_override === null || x.report_order_override === undefined || x.report_order_override === '') {
        x.report_order_override = masterRo || +x.priority || 0;
      }
    }
  }
  isMovedToRecheckOriginal(x:any): boolean {
    return !!x && +x.is_recheck_item !== 1 && (
      +x.excluded_from_approval === 1 ||
      +x.moved_to_recheck_report_id > 0 ||
      String(x.status || '').toUpperCase() === 'MOVED_TO_RECHECK'
    );
  }
  reportableItems(report: ReportVm): any[] { return (report.safeItems || []).filter((x:any)=>x && x.test_id && !x._isHeading && !this.isMovedToRecheckOriginal(x)); }
  isInnerHeading(x:any): boolean {
    if (!x || x.test_id) return false;
    return String(x.heading_kind || '').toUpperCase() === 'INNER';
  }
  prepareEntrySelection(report: ReportVm) {
    // Pending: select all by default. Finished edit: restore include/exclude from selected_for_reporting.
    const finishedEdit = this.isQuickFinishedEdit(report);
    this.reportableItems(report).forEach((x:any)=>{
      if (finishedEdit) {
        x.selected_for_entry = !(x.selected_for_reporting === false || +x.selected_for_reporting === 0);
      } else {
        x.selected_for_entry = true;
      }
      if (!x.final_result_source) x.final_result_source = this.isOutsourceItem(x) ? 'OUTSOURCE' : 'MANUAL';
      if (!x.recheck_mode) x.recheck_mode = 'NONE';
      if (!x.vendor_result_method) x.vendor_result_method = x.vendor_report_file ? 'ATTACH_REPORT_ONLY' : 'ENTER_VALUES';
    });
  }
  prepareRecheckSelection(report: ReportVm) {
    this.reportableItems(report).forEach((x:any)=>{
      const pending = this.isPendingRecheckItem(x);
      x.selected_for_entry = pending;
      if (!x.final_result_source) x.final_result_source = this.isOutsourceItem(x) ? 'OUTSOURCE' : 'MANUAL';
    });
    this.refreshSelectedState(report);
  }
  isPendingRecheckItem(x:any): boolean {
    const mode = String(x?.recheck_mode || 'NONE').toUpperCase();
    const recheckStatus = String(x?.recheck_status || '').toUpperCase();
    const resultStatus = String(x?.result_status || '').toUpperCase();
    const isRecheckRow = mode !== 'NONE' || +x?.is_recheck_item === 1 || +x?.original_report_item_id > 0 || +x?.source_report_item_id > 0;
    const inactive = ['DONE','REVERTED','RECHECK_REVERTED','RECHECK_REJECTED','CANCELLED','APPROVED','FINALIZED'].includes(recheckStatus)
      || ['CANCELLED','APPROVED','FINALIZED'].includes(resultStatus);
    return isRecheckRow && !inactive;
  }
  refreshSelectedState(report: ReportVm) {
    const items = this.reportableItems(report);
    report.selectedCount = items.filter((x:any)=>x.selected_for_entry === true).length;
    report.safeSections = this.buildSections(report.safeItems);
    report.safeDepartmentBlocks = this.quickReporting
      ? this.buildDepartmentBlocks(report.safeSections)
      : [{ key: '_all', name: '', order: 0, sections: report.safeSections || [] }];
    report.completionPercent = this.calcCompletion(items);
    report.criticalList = items.filter((x:any)=>this.truthy(x.is_critical));
    report.abnormalList = items.filter((x:any)=>!!this.flagText(x) && !this.truthy(x.is_critical));
  }
  buildDepartmentBlocks(sections: ReportSection[]): ReportDepartmentBlock[] {
    const map = new Map<string, ReportDepartmentBlock>();
    for (const section of sections || []) {
      const name = String(section.department || '').trim() || 'General';
      const key = name.toLowerCase();
      if (!map.has(key)) {
        const seed = (section.items || []).find((x:any) => x?.test_id) || section.items?.[0];
        const order = this.effectiveDepartmentOrder(seed || { department_priority: this.departmentPriorityByName.get(key) ?? 9999 });
        map.set(key, { key, name, order, sections: [] });
      }
      map.get(key)!.sections.push(section);
    }
    return Array.from(map.values()).sort((a, b) =>
      (a.order || 0) - (b.order || 0) || String(a.name || '').localeCompare(String(b.name || ''))
    );
  }
  buildSections(rows:any[]): ReportSection[] {
    if (this.quickReporting) return this.buildDepartmentSections(rows);
    // Group cards by billed profile/group source. Parameter headings like Proteins/Enzymes
    // are inner headings and never define the outer draggable card.
    const sections: ReportSection[] = [];
    const byKey = new Map<string, ReportSection>();
    let single: ReportSection | null = null;
    const sourceOrder = new Map<string, number>();

    const ensureSingle = (item:any) => {
      if (!single) {
        single = {
          key: 'single-tests',
          name: 'Single tests',
          items: [],
          entered: 0,
          itemCount: 0,
          order: +(item?.group_order_override || item?.priority || 999000),
          kind: 'SINGLE'
        };
        sections.push(single);
      }
      return single;
    };

    const ensureProfile = (item:any) => {
      const name = String(item?.source_profile_name || item?.profile_name || item?.group_name || '').trim();
      if (!name) return ensureSingle(item);
      const key = `profile-${item?.source_profile_id || name}`;
      let section = byKey.get(key);
      if (!section) {
        const order = sourceOrder.get(key) ?? +(item?.group_order_override || item?.priority || sections.length + 1);
        sourceOrder.set(key, order);
        section = { key, name, items: [], entered: 0, itemCount: 0, order, kind: 'PROFILE' };
        byKey.set(key, section);
        sections.push(section);
      }
      return section;
    };

    for (const row of rows || []) {
      if (!row || this.isMovedToRecheckOriginal(row)) continue;
      if (row.test_id && !row._isHeading) {
        const sec = ensureProfile(row);
        sec.items.push(row);
        continue;
      }
      // Keep profile-layout HEADER (INNER) rows inside the profile card.
      if (this.isInnerHeading(row)) {
        const sec = ensureProfile(row);
        sec.items.push(row);
      }
    }

    return sections
      .filter((s: ReportSection) => s.items.length)
      .map((s: ReportSection) => {
        const tests = s.items.filter((x:any)=>x && x.test_id && !x._isHeading && !this.isInnerHeading(x));
        const sorted = [...s.items].sort((a:any,b:any) => (+a.report_order_override || +a.priority || 0) - (+b.report_order_override || +b.priority || 0) || (+a.id || 0) - (+b.id || 0));
        return {...s, items: sorted, itemCount: tests.length, entered: tests.filter((x:any)=>!!String(x.result_value || '').trim()).length};
      })
      .sort((a: ReportSection,b: ReportSection)=>{
        // Respect the billing/report configured order. Do not force "Single tests"
        // before profiles, because profile-owned interpretation rows must stay visually
        // with their profile card order instead of being pushed after/before unrelated tests.
        const d = (a.order || 0) - (b.order || 0);
        if (d) return d;
        if (a.kind === 'SINGLE' && b.kind !== 'SINGLE') return 1;
        if (a.kind !== 'SINGLE' && b.kind === 'SINGLE') return -1;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
  }
  buildDepartmentSections(rows:any[]): ReportSection[] {
    // Quick Reporting cards: profiles + singles, ordered by department priority.
    // INNER side-headers must stay inside the same profile card as their tests —
    // never become a separate card because of empty department / key mismatch.
    const singlesAtStart = this.quickSingleTestPlacement === 'TOP';
    const cardOrderOverridden = (rows || []).some((x:any) =>
      +x?.group_order_overridden === 1 || !!x?._groupOrderOverridden
    );
    const isInner = (row:any) => this.isInnerHeading(row);
    const isSingleTest = (row:any) => !isInner(row) && !String(row?.source_profile_name || '').trim() && !(+(row?.source_profile_id || 0));
    const deptNameOf = (row:any) => String(row?.department_name || '').trim() || 'General';
    const deptPriorityOf = (dept:string, row?:any) => {
      if (row && (row.department_order_override !== null && row.department_order_override !== undefined && row.department_order_override !== ''
        || +row.department_order_overridden === 1 || row._departmentOrderOverridden)) {
        return this.effectiveDepartmentOrder(row);
      }
      // Masters department list wins (e.g. Hematology 1000 before Biochemistry 2000).
      const fromMasters = this.departmentPriorityByName.get(String(dept || '').trim().toLowerCase());
      if (fromMasters != null) return fromMasters;
      if (row?.department_priority != null && row?.department_priority !== '') return +row.department_priority;
      return 9999;
    };
    const profileKeyOf = (row:any) => {
      const id = +(row?.source_profile_id || 0);
      const name = String(row?.source_profile_name || row?.profile_name || row?.group_name || '').trim();
      if (id > 0) return `id:${id}`;
      if (name) return `name:${name.toLowerCase()}`;
      return '';
    };
    // Mixed packages can put one source profile into multiple departments (e.g. Master healt
    // sugars → Biochemistry, blood grouping → Hematology). Key must include department so
    // hide-name does not collapse everything under the first test's department.
    const profileDeptKeyOf = (row:any) => {
      const base = profileKeyOf(row);
      if (!base) return '';
      return `${base}|dept:${deptNameOf(row).toLowerCase()}`;
    };

    const usable = (rows || []).filter((row:any) => row && ((row.test_id && !row._isHeading) || isInner(row)));
    const testRows = usable.filter((row:any) => row.test_id && !isInner(row));
    const innerRows = usable.filter((row:any) => isInner(row));

    // Build profile groups from tests first (department comes from each test row).
    type ProfGroup = { key: string; name: string; dept: string; items: any[]; seed: any };
    const profileGroups = new Map<string, ProfGroup>();
    const profileByAlias = new Map<string, ProfGroup>();
    const registerAliases = (g: ProfGroup) => {
      profileByAlias.set(g.key, g);
      const dk = g.dept.toLowerCase();
      const nameAlias = g.name ? `name:${g.name.trim().toLowerCase()}|dept:${dk}` : '';
      if (nameAlias) profileByAlias.set(nameAlias, g);
      const id = +(g.seed?.source_profile_id || 0);
      if (id > 0) profileByAlias.set(`id:${id}|dept:${dk}`, g);
    };

    const singlesByDept = new Map<string, any[]>();

    for (const row of testRows) {
      if (isSingleTest(row)) {
        const dept = deptNameOf(row);
        const dk = dept.toLowerCase();
        if (!singlesByDept.has(dk)) singlesByDept.set(dk, []);
        singlesByDept.get(dk)!.push(row);
        continue;
      }
      const key = profileDeptKeyOf(row);
      if (!key) continue;
      const dept = deptNameOf(row);
      const dk = dept.toLowerCase();
      let g = profileGroups.get(key) || profileByAlias.get(key) || null;
      if (!g) {
        // Same profile + same department under name: vs id: — merge only within that dept.
        const base = profileKeyOf(row);
        if (base.startsWith('id:')) {
          const name = String(row.source_profile_name || '').trim().toLowerCase();
          g = name ? profileByAlias.get(`name:${name}|dept:${dk}`) || null : null;
        } else if (base.startsWith('name:')) {
          // Prefer id-keyed group in this department when both exist.
          const id = +(row.source_profile_id || 0);
          g = id > 0 ? profileByAlias.get(`id:${id}|dept:${dk}`) || null : null;
        }
      }
      if (!g) {
        g = {
          key,
          name: String(row.source_profile_name || row.profile_name || row.group_name || 'Profile').trim() || 'Profile',
          dept,
          items: [],
          seed: row
        };
        profileGroups.set(key, g);
        registerAliases(g);
      } else if (!profileGroups.has(g.key)) {
        profileGroups.set(g.key, g);
        registerAliases(g);
      }
      g.items.push(row);
    }

    // Attach INNER headers into the matching profile group (by id/name + department).
    // Use the group's department so headers never form an orphan "General" card.
    for (const h of innerRows) {
      const id = +(h.source_profile_id || 0);
      const name = String(h.source_profile_name || '').trim().toLowerCase();
      const headerDept = deptNameOf(h).toLowerCase();
      let g: ProfGroup | null = null;
      if (headerDept && headerDept !== 'general') {
        g = (id > 0 ? profileByAlias.get(`id:${id}|dept:${headerDept}`) : null)
          || (name ? profileByAlias.get(`name:${name}|dept:${headerDept}`) : null)
          || null;
      }
      if (!g) {
        // Header missing/blank dept (common under Mixed): attach to the profile group that
        // already holds tests for this source — prefer Clinical Pathology-style matches by id.
        const candidates = Array.from(profileGroups.values()).filter((x) => {
          const sid = +(x.seed?.source_profile_id || 0);
          const sn = String(x.name || '').trim().toLowerCase();
          return (id > 0 && sid === id) || (!!name && sn === name);
        });
        g = candidates.length === 1 ? candidates[0]
          : candidates.find((x) => x.items.some((t:any) => t?.test_id)) || candidates[0] || null;
      }
      if (g) {
        h.department_name = g.dept;
        h.department_priority = deptPriorityOf(g.dept, g.seed);
        if (+(h.source_profile_id || 0) <= 0 && +(g.seed?.source_profile_id || 0) > 0) {
          h.source_profile_id = g.seed.source_profile_id;
        }
        if (!String(h.source_profile_name || '').trim()) h.source_profile_name = g.name;
        g.items.push(h);
      }
      // Orphan INNER with no matching tests: drop (do not create a header-only card).
    }

    const preferStoredForDept = (singles:any[], profiles:any[]) => {
      if (!singles.length || !profiles.length) return true;
      const orderOf = (r:any) => {
        if (r.group_order_override === null || r.group_order_override === undefined || r.group_order_override === '') return null;
        return this.cardWithinOrder(r.group_order_override);
      };
      const sOrders = singles.map(orderOf).filter((n:number|null): n is number => n !== null);
      const pOrders = profiles.map(orderOf).filter((n:number|null): n is number => n !== null);
      if (!sOrders.length || !pOrders.length) return false;
      return Math.min(...sOrders) !== Math.min(...pOrders);
    };

    const sections: ReportSection[] = [];
    const allDepts = new Set<string>([
      ...Array.from(singlesByDept.keys()),
      ...Array.from(profileGroups.values()).map(g => g.dept.toLowerCase())
    ]);

    for (const dk of allDepts) {
      const singles = singlesByDept.get(dk) || [];
      const groups = Array.from(profileGroups.values()).filter(g => g.dept.toLowerCase() === dk);
      if (!singles.length && !groups.length) continue;
      const dept = singles[0] ? deptNameOf(singles[0]) : groups[0].dept;
      const profileSeeds = groups.map(g => g.seed);
      const useStored = preferStoredForDept(singles, profileSeeds);

      if (singles.length) {
        const stored = Math.min(...singles.map((r:any) => this.cardWithinOrder(r.group_order_override)).filter((n) => Number.isFinite(n)));
        // Card-within only (not dept*10000). Department sort uses department_priority
        // unless the user overrode card order (then keep exchanged values).
        const within = cardOrderOverridden && Number.isFinite(stored)
          ? stored
          : (useStored && Number.isFinite(stored) ? stored : (singlesAtStart ? 0 : 5000));
        if (!cardOrderOverridden) {
          singles.forEach((x:any) => { x.group_order_override = within; });
        } else {
          singles.forEach((x:any) => {
            if (x.group_order_override == null || x.group_order_override === '') x.group_order_override = within;
            x._groupOrderOverridden = true;
            x.group_order_overridden = 1;
          });
        }
        sections.push({
          key: `single-${dk}`,
          name: `Single tests · ${dept}`,
          department: dept,
          items: [...singles].sort((a:any,b:any) => (+a.report_order_override || +a.priority || 0) - (+b.report_order_override || +b.priority || 0) || (+a.id || 0) - (+b.id || 0)),
          entered: 0,
          itemCount: 0,
          order: within,
          kind: 'SINGLE'
        });
      }

      // Within a department: respect distinct stored card orders (user drag), otherwise
      // fall back to layout report_order so nested own-cards (e.g. Microscopic under
      // Urine Complete) stay below their parent instead of colliding on dept priority.
      const minReportOf = (g: ProfGroup) => {
        const vals = g.items.filter((x:any) => x?.test_id).map((r:any) => +(r.report_order_override ?? r.priority ?? 0));
        return vals.length ? Math.min(...vals) : Number.POSITIVE_INFINITY;
      };
      const storedOf = (g: ProfGroup) => {
        const vals = g.items.filter((x:any) => x?.test_id).map((r:any) => {
          if (r.group_order_override === null || r.group_order_override === undefined || r.group_order_override === '') return null;
          return this.cardWithinOrder(r.group_order_override);
        }).filter((n:number|null): n is number => n !== null && Number.isFinite(n));
        return vals.length ? Math.min(...vals) : Number.POSITIVE_INFINITY;
      };
      const activeGroups = groups.filter((g) => g.items.some((x:any) => x.test_id));
      const storedKeys = activeGroups.map((g) => storedOf(g)).filter((n) => Number.isFinite(n) && n !== Number.POSITIVE_INFINITY);
      const storedCollide = storedKeys.length > 1 && new Set(storedKeys).size < storedKeys.length;

      groups.sort((a, b) => {
        const ao = storedOf(a);
        const bo = storedOf(b);
        if (!storedCollide && Number.isFinite(ao) && Number.isFinite(bo) && ao !== bo) return ao - bo;
        const ar = minReportOf(a);
        const br = minReportOf(b);
        if (ar !== br) return ar - br;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });

      let profileIndex = 0;
      for (const g of groups) {
        const hasTests = g.items.some((x:any) => x.test_id);
        if (!hasTests) continue; // never show header-only cards
        const stored = storedOf(g);
        // Distinct stored withins → keep them. Colliding / missing → sequential by layout sort.
        const within = cardOrderOverridden && Number.isFinite(stored) && stored !== Number.POSITIVE_INFINITY
          ? stored
          : ((!storedCollide && Number.isFinite(stored) && stored !== Number.POSITIVE_INFINITY)
            ? stored
            : ((singlesAtStart ? 1000 : 0) + (profileIndex * 10)));
        if (!cardOrderOverridden) {
          g.items.forEach((x:any) => { x.group_order_override = within; });
        } else {
          g.items.forEach((x:any) => {
            if (x.group_order_override == null || x.group_order_override === '') x.group_order_override = within;
            x._groupOrderOverridden = true;
            x.group_order_overridden = 1;
          });
        }
        sections.push({
          key: `profile-${dk}-${g.key}`,
          name: g.name,
          department: dept,
          items: [...g.items].sort((a:any,b:any) => (+a.report_order_override || +a.priority || 0) - (+b.report_order_override || +b.priority || 0) || (+a.id || 0) - (+b.id || 0)),
          entered: 0,
          itemCount: 0,
          order: within,
          kind: 'PROFILE'
        });
        profileIndex += 1;
      }
    }

    return sections
      .map((s: ReportSection) => {
        const testsOnly = s.items.filter((x:any)=>x && x.test_id && !x._isHeading && !this.isInnerHeading(x));
        return {
          ...s,
          itemCount: testsOnly.length,
          entered: testsOnly.filter((x:any)=>!!String(x.result_value || '').trim()).length
        };
      })
      .filter((s: ReportSection) => s.itemCount > 0)
      .sort((a: ReportSection, b: ReportSection) => {
        // Always department first. Card ranks (incl. singles customization) stay within dept only.
        const da = deptPriorityOf(a.department || '', a.items?.[0]);
        const db = deptPriorityOf(b.department || '', b.items?.[0]);
        if (da !== db) return da - db;
        const d = (a.order || 0) - (b.order || 0);
        if (d) return d;
        const ad = String(a.department || '').localeCompare(String(b.department || ''));
        if (ad) return ad;
        if (a.kind === 'SINGLE' && b.kind !== 'SINGLE') return singlesAtStart ? -1 : 1;
        if (a.kind !== 'SINGLE' && b.kind === 'SINGLE') return singlesAtStart ? 1 : -1;
        const minRO = (s: ReportSection) => {
          const vals = (s.items || []).filter((x:any) => x?.test_id).map((r:any) => +(r.report_order_override ?? r.priority ?? 0));
          return vals.length ? Math.min(...vals) : Number.POSITIVE_INFINITY;
        };
        const rd = minRO(a) - minRO(b);
        if (rd) return rd;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
  }
  sectionKindLabel(section: ReportSection): string {
    if (section.kind === 'DEPARTMENT') return 'Department';
    if (section.kind === 'SINGLE') return section.department ? `Single tests · ${section.department}` : 'Single tests';
    if (section.kind === 'PROFILE' && section.department) return `Profile · ${section.department}`;
    return 'Profile / group';
  }
  calcCompletion(items:any[]): number { if(!items.length) return 0; return Math.round((items.filter(x=>!!String(x.result_value || '').trim()).length / items.length) * 100); }
  setCriticalNotice(report: ReportVm) { const critical = report.criticalList || []; this.criticalNotice.set(critical.length ? 'Critical value alert: ' + critical.map((x:any)=>(x.test_name + ': ' + (x.critical_message || 'Review immediately'))).join(' | ') : ''); }

  onResultValueChange(report: ReportVm, item:any, value:any) {
    item.result_value = this.normalizeInput(item, value);
    // Manual edit after instrument transfer — keep typed value on next reload.
    if (String(item.final_result_source || '').toUpperCase() === 'ANALYZER') {
      item.final_result_source = 'MANUAL';
    } else if (!item.final_result_source) {
      item.final_result_source = 'MANUAL';
    }
    this.applyClientFlag(item);
    this.applyFinalSource(report,item);
    this.recalculateDependentItems(report, item);
    this.refreshSelectedState(report);
    this.setCriticalNotice(report);
  }
  onOutsourceValueChange(report: ReportVm,item:any,value:any){ item.outsource_result_value=this.normalizeInput(item,value); if ((item.final_result_source || 'OUTSOURCE') === 'OUTSOURCE') item.result_value = item.outsource_result_value; this.applyClientFlag(item); this.refreshSelectedState(report); }
  onInternalCheckValueChange(report: ReportVm,item:any,value:any){ item.internal_check_value=this.normalizeInput(item,value); if (item.final_result_source === 'INTERNAL_CHECK') item.result_value = item.internal_check_value; this.applyClientFlag(item); this.refreshSelectedState(report); }
  applyFinalSource(report: ReportVm,item:any){ const src = item.final_result_source || (this.isOutsourceItem(item) ? 'OUTSOURCE' : 'MANUAL'); if (src === 'OUTSOURCE') item.result_value = item.outsource_result_value || item.result_value || ''; else if (src === 'INTERNAL_CHECK') item.result_value = item.internal_check_value || item.result_value || ''; this.applyClientFlag(item); this.refreshSelectedState(report); }
  normalizeInput(item:any,value:any): string {
    let normalized = String(value ?? '');
    if (this.isOptionInput(item) || this.isSearchSelectInput(item)) return normalized;
    if (String(item.result_data_type || 'NUMBER').toUpperCase() === 'NUMBER') {
      const trimmed = normalized.trim();
      let prefix = '';
      let body = trimmed;
      if (/^[<>]/.test(trimmed)) {
        prefix = trimmed.charAt(0);
        body = trimmed.slice(1);
      }
      body = body.replace(/[^0-9+\-.]/g, '');
      const parts = body.split('.');
      if (parts.length > 2) body = parts.shift() + '.' + parts.join('');
      normalized = prefix + body;
    }
    return normalized;
  }
  inputType(item:any): string { const type = String(item.result_data_type || 'NUMBER').toUpperCase(); if (type === 'DATE') return 'date'; if (type === 'TIME') return 'time'; return 'text'; }
  inputMode(item:any): string { return String(item.result_data_type || 'NUMBER').toUpperCase() === 'NUMBER' ? 'decimal' : 'text'; }
  inputPlaceholder(item:any): string { if (this.isSearchSelectInput(item)) return 'Search, select, or type a result'; return String(item.result_data_type || 'NUMBER').toUpperCase() === 'NUMBER' ? 'Numeric value' : 'Enter result'; }

  isOptionInput(item:any): boolean { return this.optionEngine.accepts(item); }
  isSearchSelectInput(item:any): boolean { return this.searchSelectEngine.accepts(item); }
  useResultChips(item:any): boolean { return shouldUseResultChips(item); }
  useResultOverlay(item:any): boolean { return shouldUseResultOverlay(item); }
  chipChoices(item:any): ResultOption[] {
    if (this.isOptionInput(item)) return this.optionChoices(item);
    if (this.isSearchSelectInput(item)) return this.searchSelectEngine.options(item);
    return [];
  }
  chipIsSelected(item:any, option:ResultOption): boolean {
    if (this.isOptionInput(item)) return this.optionChoiceIsSelected(item, option);
    if (this.isSearchSelectInput(item)) return this.searchChoiceIsSelected(item, option);
    return false;
  }
  chipHasValue(item:any): boolean {
    return String(item?.result_value || item?._selected_result_label || '').trim().length > 0;
  }
  commitChipResult(event:Event, report:ReportVm, item:any, option:ResultOption) {
    if (this.isResultLocked(item)) return;
    if (this.isOptionInput(item)) this.commitOptionResult(event, report, item, option);
    else if (this.isSearchSelectInput(item)) this.commitSearchSelectResult(event, report, item, option);
  }
  clearChipResult(event:Event, report:ReportVm, item:any) {
    event.preventDefault();
    event.stopPropagation();
    if (this.isResultLocked(item)) return;
    const key = this.resultFieldKey(report, item);
    this.resultOptionDrafts[key] = '';
    this.resultSearchDrafts[key] = '';
    this.optionTextControls.get(item)?.setValue('', { emitEvent: false });
    this.searchControls.get(item)?.setValue('', { emitEvent: false });
    this.applyCommittedEngineResult(report, item, '', false);
  }
  overlayOriginWidth(origin: { elementRef?: ElementRef<HTMLElement> } | null): number {
    const el = origin?.elementRef?.nativeElement;
    return el?.offsetWidth || 220;
  }
  private reactiveControl(owner:any,key:string,onChange?:(value:any)=>void): FormControl<any> {
    if (!owner || (typeof owner !== 'object' && typeof owner !== 'function')) return new FormControl('');
    let group=this.reactiveGroups.get(owner);
    if (!group) { group=new FormGroup({}); this.reactiveGroups.set(owner,group); }
    let control=group.get(key) as FormControl<any> | null;
    if (!control) {
      control=new FormControl(owner[key] ?? '');
      group.addControl(key,control);
      if (onChange) {
        this.controlCallbacks.set(control,onChange);
        control.valueChanges.subscribe(value=>{
          owner[key]=value;
          this.controlCallbacks.get(control!)?.(value);
        });
      } else control.valueChanges.subscribe(value=>{ owner[key]=value; });
    }
    const external=owner[key] ?? '';
    if (!Object.is(control.value,external)) control.setValue(external,{emitEvent:false});
    return control;
  }
  private setControlDisabled(control:FormControl<any>,disabled:boolean) {
    if (disabled && control.enabled) control.disable({emitEvent:false});
    if (!disabled && control.disabled) control.enable({emitEvent:false});
    return control;
  }
  fieldControl(owner:any,key:string): FormControl<any> { return this.reactiveControl(owner,key); }
  itemFieldControl(report:ReportVm,item:any,key:string,behavior=''): FormControl<any> {
    const control=this.reactiveControl(item,key,value=>{
      if (behavior==='selection') this.refreshSelectedState(report);
      else if (behavior==='vendorMethod') this.onVendorMethodChange(report,item);
      else if (behavior==='vendorReport') this.onVendorReportRefChange(report,item);
      else if (behavior==='outsource') this.onOutsourceValueChange(report,item,value);
      else if (behavior==='internalCheck') this.onInternalCheckValueChange(report,item,value);
      else if (behavior==='finalSource') this.applyFinalSource(report,item);
    });
    const selectionDependent=['unit','normal_range','recheck_remarks'].includes(key) && item.selected_for_entry===false;
    return this.setControlDisabled(control,selectionDependent);
  }
  resultValueControl(report:ReportVm,item:any): FormControl<any> {
    return this.setControlDisabled(this.reactiveControl(item,'result_value',value=>this.onResultValueChange(report,item,value)),this.isResultLocked(item));
  }
  searchResultControl(report:ReportVm,item:any): FormControl<string> {
    let control=this.searchControls.get(item);
    if (!control) {
      control=new FormControl(this.searchDraftValue(report,item),{nonNullable:true});
      control.valueChanges.subscribe(value=>this.onSearchSelectTyping(report,item,value));
      this.searchControls.set(item,control);
    }
    return this.setControlDisabled(control,this.isResultLocked(item)) as FormControl<string>;
  }
  approvedReportControl(report:any): FormControl<any> {
    return this.setControlDisabled(this.reactiveControl(report,'selected'),report.status!=='APPROVED');
  }
  resultFieldKey(report:any,item:any): string { return `${report?.id || 'r'}:${item?.id || item?.report_item_id || item?.test_id || item?.test_name || 'x'}`; }
  resultPanelKey(report:any,item:any,type:'option'|'search'): string { return type + ':' + this.resultFieldKey(report,item); }
  keepResultPickerOpen(event:Event){ event.preventDefault(); event.stopPropagation(); }
  cancelResultPickerDrag(event:Event){ event.preventDefault(); event.stopPropagation(); }
  stopResultOptionClick(event:Event){ event.preventDefault(); event.stopPropagation(); (event as any).stopImmediatePropagation?.(); }

  optionChoices(item:any): ResultOption[] {
    if (!this.isOptionInput(item)) return [];
    if (!Array.isArray(item.optionsValue)) item.optionsValue = this.optionEngine.options(item);
    return item.optionsValue;
  }
  optionChoiceLabel(option:ResultOption): string { return String(option?.label || option?.value || '').trim(); }
  optionChoiceValue(option:ResultOption): string { return String(option?.value || option?.label || '').trim(); }
  optionSelectedValue(item:any): string {
    const option=this.optionEngine.resolve(item,item?.result_value);
    return option ? this.optionChoiceLabel(option) : String(item?.result_value || '').trim();
  }
  trackResultOption(_index:number,option:ResultOption): string {
    const value=String(option?.value || option?.label || '').trim();
    const label=String(option?.label || option?.value || '').trim();
    return `${value}\u0000${label}`;
  }
  optionDraftValue(report:any,item:any): string {
    const key=this.resultFieldKey(report,item);
    return Object.prototype.hasOwnProperty.call(this.resultOptionDrafts,key) ? this.resultOptionDrafts[key] || '' : this.optionSelectedValue(item);
  }
  optionTextControl(report:ReportVm,item:any): FormControl<string> {
    let control=this.optionTextControls.get(item);
    if (!control) {
      control=new FormControl(this.optionDraftValue(report,item),{nonNullable:true});
      control.valueChanges.subscribe(value=>this.onOptionTyping(report,item,value));
      this.optionTextControls.set(item,control);
    }
    return this.setControlDisabled(control,this.isResultLocked(item)) as FormControl<string>;
  }
  isOptionPanelOpen(report:any,item:any): boolean { return this.resultOptionPanelKey===this.resultPanelKey(report,item,'option'); }
  openOptionPanel(report:any,item:any,resetToSelected=false,_trigger?:HTMLElement) {
    if (this.isResultLocked(item)) return;
    const panelKey=this.resultPanelKey(report,item,'option');
    if (this.resultPanelCloseTimers[panelKey]) clearTimeout(this.resultPanelCloseTimers[panelKey]);
    this.resultOptionPanelKey=panelKey;
    const dataKey=this.resultFieldKey(report,item);
    if (resetToSelected || this.resultOptionDrafts[dataKey]===undefined) {
      const selected=this.optionSelectedValue(item);
      this.resultOptionDrafts[dataKey]=selected;
      this.optionTextControls.get(item)?.setValue(selected,{emitEvent:false});
    }
    const choices=this.filteredOptionChoices(report,item);
    const selectedIndex=choices.findIndex(option=>this.optionChoiceIsSelected(item,option));
    // Highlight only the option that is the current result; otherwise Enter would replace what was typed.
    this.resultOptionActiveIndex[panelKey]=selectedIndex;
  }
  closeOptionPanel(report:any,item:any){ const key=this.resultPanelKey(report,item,'option'); if(this.resultOptionPanelKey===key) this.resultOptionPanelKey=''; }
  scheduleCloseOptionPanel(report:any,item:any){ const key=this.resultPanelKey(report,item,'option'); if(this.resultPanelCloseTimers[key]) clearTimeout(this.resultPanelCloseTimers[key]); this.resultPanelCloseTimers[key]=setTimeout(()=>this.closeOptionPanel(report,item),160); }
  onOptionTyping(report:ReportVm,item:any,value:any) {
    const typed=String(value ?? '');
    this.resultOptionDrafts[this.resultFieldKey(report,item)]=typed;
    this.applyCommittedEngineResult(report,item,typed,false);
    if (this.useResultChips(item)) return;
    this.openOptionPanel(report,item,false);
  }
  filteredOptionChoices(report:any,item:any): ResultOption[] {
    const options=this.optionChoices(item);
    const query=String(this.optionDraftValue(report,item) || '').trim().toLowerCase();
    const exact=options.some(option=>this.optionChoiceValue(option).toLowerCase()===query || this.optionChoiceLabel(option).toLowerCase()===query);
    if (!query || exact) return options;
    return options.filter(option=>this.optionChoiceValue(option).toLowerCase().includes(query) || this.optionChoiceLabel(option).toLowerCase().includes(query));
  }
  optionChoiceIsSelected(item:any,option:ResultOption): boolean { return this.optionEngine.isSelected(item,option); }

  optionChoiceIsActive(report:any,item:any,option:ResultOption): boolean {
    const choices=this.filteredOptionChoices(report,item);
    const index=choices.findIndex(candidate=>this.trackResultOption(0,candidate)===this.trackResultOption(0,option));
    return index >= 0 && this.resultOptionActiveIndex[this.resultPanelKey(report,item,'option')]===index;
  }
  handleOptionKeydown(event:KeyboardEvent,report:ReportVm,item:any) {
    if (this.isResultLocked(item)) return;
    const key=event.key;
    if (!['ArrowDown','ArrowUp','Enter','Escape'].includes(key)) return;
    const panelKey=this.resultPanelKey(report,item,'option');
    if (key === 'Escape') {
      event.preventDefault();
      this.closeOptionPanel(report,item);
      return;
    }
    if (!this.isOptionPanelOpen(report,item)) this.openOptionPanel(report,item,false,event.currentTarget as HTMLElement);
    const choices=this.filteredOptionChoices(report,item);
    if (!choices.length) return;
    let index=this.resultOptionActiveIndex[panelKey];
    if (!Number.isInteger(index) || index < 0 || index >= choices.length) index=-1;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      index=key === 'ArrowDown' ? (index + 1) % choices.length : (index <= 0 ? choices.length : index) - 1;
      this.resultOptionActiveIndex[panelKey]=index;
      this.scrollActiveOptionIntoView(event.currentTarget as HTMLElement,index);
      return;
    }
    if (key === 'Enter') {
      event.preventDefault();
      if (index >= 0) this.commitOptionResult(event,report,item,choices[index]);
      else this.closeOptionPanel(report,item);
    }
  }
  private scrollActiveOptionIntoView(input:HTMLElement,index:number) {
    setTimeout(()=>{
      const overlayOptions=document.querySelectorAll<HTMLElement>('.cdk-overlay-container .rt-options-overlay .rt-option:not(.muted)');
      if (overlayOptions.length) {
        overlayOptions[index]?.scrollIntoView({block:'nearest'});
        return;
      }
      const picker=input.closest('.rt-picker');
      const options=picker?.querySelectorAll<HTMLElement>('.rt-options-panel .rt-option:not(.muted)');
      options?.[index]?.scrollIntoView({block:'nearest'});
    });
  }
  commitOptionResult(event:Event,report:ReportVm,item:any,option:ResultOption) {
    event.preventDefault(); event.stopPropagation(); (event as any).stopImmediatePropagation?.();
    const selected=this.optionEngine.commit(option);
    this.resultOptionDrafts[this.resultFieldKey(report,item)]=selected;
    this.optionTextControls.get(item)?.setValue(selected,{emitEvent:false});
    this.applyCommittedEngineResult(report,item,selected,false);
    this.closeOptionPanel(report,item);
  }

  searchDraftValue(report:any,item:any): string { const key=this.resultFieldKey(report,item); return Object.prototype.hasOwnProperty.call(this.resultSearchDrafts,key) ? this.resultSearchDrafts[key] || '' : this.searchSelectEngine.display(item); }
  isSearchPanelOpen(report:any,item:any): boolean { return this.resultOptionPanelKey === this.resultPanelKey(report,item,'search'); }
  openSearchPanel(report:any,item:any,resetToSelected=false,_trigger?:HTMLElement){
    if (this.isResultLocked(item)) return;
    const panelKey=this.resultPanelKey(report,item,'search');
    if(this.resultPanelCloseTimers[panelKey]) clearTimeout(this.resultPanelCloseTimers[panelKey]);
    this.resultOptionPanelKey=panelKey;
    const dataKey=this.resultFieldKey(report,item);
    if(resetToSelected || this.resultSearchDrafts[dataKey] === undefined) {
      const selected=this.searchSelectEngine.display(item);
      this.resultSearchDrafts[dataKey]=selected;
      this.searchControls.get(item)?.setValue(selected,{emitEvent:false});
    }
  }
  closeSearchPanel(report:any,item:any){ const key=this.resultPanelKey(report,item,'search'); if(this.resultOptionPanelKey===key) this.resultOptionPanelKey=''; }
  scheduleCloseSearchPanel(report:any,item:any){ const key=this.resultPanelKey(report,item,'search'); if(this.resultPanelCloseTimers[key]) clearTimeout(this.resultPanelCloseTimers[key]); this.resultPanelCloseTimers[key]=setTimeout(()=>this.closeSearchPanel(report,item),160); }
  onSearchSelectTyping(report:ReportVm,item:any,value:any){ const typed=String(value ?? ''); this.resultSearchDrafts[this.resultFieldKey(report,item)]=typed; this.applyCommittedEngineResult(report,item,typed,false); if (this.useResultChips(item)) return; this.openSearchPanel(report,item,false); }
  filteredSearchSelectOptions(report:any,item:any): ResultOption[] { return this.isSearchSelectInput(item) ? this.searchSelectEngine.filter(item,this.searchDraftValue(report,item)) : []; }
  searchChoiceIsSelected(item:any,option:ResultOption): boolean { return this.searchSelectEngine.isSelected(item,option); }
  searchOptionParts(report:any,item:any,option:ResultOption){ return this.searchSelectEngine.parts(item,option,this.searchDraftValue(report,item)); }
  commitSearchSelectResult(event:Event,report:ReportVm,item:any,option:ResultOption){
    event.preventDefault(); event.stopPropagation(); (event as any).stopImmediatePropagation?.();
    if (!this.isSearchSelectInput(item)) return;
    const selected=this.searchSelectEngine.commit(option);
    this.resultSearchDrafts[this.resultFieldKey(report,item)]=selected;
    this.searchControls.get(item)?.setValue(selected,{emitEvent:false});
    this.applyCommittedEngineResult(report,item,selected);
    this.closeSearchPanel(report,item);
  }

  private applyCommittedEngineResult(report:ReportVm,item:any,value:string,rememberDisplayLabel=true){
    item.result_value=value;
    if(rememberDisplayLabel) item._selected_result_label=value;
    else delete item._selected_result_label;
    if (String(item.final_result_source || '').toUpperCase() === 'ANALYZER') item.final_result_source = 'MANUAL';
    else if (!item.final_result_source) item.final_result_source = 'MANUAL';
    this.applyClientFlag(item);
    this.refreshSelectedState(report);
    this.setCriticalNotice(report);
  }
  resultLabel(item:any): string { return this.isOutsourceItem(item) ? 'Final result' : 'Result'; }
  isResultLocked(item:any): boolean {
    // Calculated fields stay editable (∑ may fill them; operator can still override).
    // Only outsource-recheck awaiting states lock the result input.
    return this.isOutsourceRecheckAwaitingResult(item);
  }
  isOutsourceRecheckAwaitingResult(item:any): boolean { const mode=String(item?.recheck_mode || 'NONE').toUpperCase(); const status=String(item?.recheck_status || '').toUpperCase(); return (mode==='OUTSOURCE' || mode==='BOTH') && !!status && !['OUTSOURCE_RESULT_RECEIVED','WAITING_RECHECK_ENTRY','DONE','NONE'].includes(status); }
  isOutsourceItem(item:any): boolean { const mode = String(item.collection_mode || '').toUpperCase(); const source = String(item.final_result_source || '').toUpperCase(); return mode.includes('OUTSOURCE') || source === 'OUTSOURCE' || source === 'VENDOR_REPORT' || !!item.outsource_result_value; }
  outsourceMismatch(item:any): boolean { if(!this.truthy(item.internal_check_required)) return false; const a = String(item.outsource_result_value || '').trim(); const b = String(item.internal_check_value || '').trim(); return !!a && !!b && a !== b; }
  flagText(item:any): string { return String(item?.flag_status || '').toUpperCase(); }
  /** Tone class for the result value box (not the Auto dropdown). */
  resultFlagClass(item:any): string {
    const tone = this.resultFlagTone(item);
    return tone ? `rt-flag-${tone}` : '';
  }
  resultFlagTone(item:any): ''|'normal'|'high'|'low'|'crit-high'|'crit-low' {
    if (!String(item?.result_value ?? '').trim()) return '';
    const source = String(item?.flag_source || 'AUTO').toUpperCase();
    // Prefer live Auto computation so stale empty flag_status never paints green over High/Low.
    if (source !== 'MANUAL') {
      const computed = this.computeAutoFlag(item);
      if (computed.autoAvailable) {
        const status = String(computed.flag_status || '').toUpperCase();
        const critical = !!computed.is_critical;
        if (status === 'HIGH') return critical ? 'crit-high' : 'high';
        if (status === 'LOW') return critical ? 'crit-low' : 'low';
        return 'normal';
      }
    }
    const status = this.flagText(item);
    const critical = this.truthy(item?.is_critical);
    if (status === 'HIGH') return critical ? 'crit-high' : 'high';
    if (status === 'LOW') return critical ? 'crit-low' : 'low';
    if (source === 'MANUAL' && !status) return 'normal';
    return '';
  }
  resultFlagMark(item:any): string {
    const tone = this.resultFlagTone(item);
    if (!tone) return '';
    if (tone === 'normal') return '✓';
    // Color-only mode: no arrows — a soft dot is enough.
    if (String(item?.flag_display || '').toUpperCase() === 'COLOR') return '●';
    if (tone === 'crit-high') return '↑↑';
    if (tone === 'high') return '↑';
    if (tone === 'crit-low') return '↓↓';
    if (tone === 'low') return '↓';
    return '';
  }
  resultFlagTitle(item:any): string {
    const tone = this.resultFlagTone(item);
    if (!tone) return '';
    if (tone === 'normal') return 'Within reference range';
    if (tone === 'crit-high') return 'Critical high';
    if (tone === 'crit-low') return 'Critical low';
    if (tone === 'high') return 'High';
    if (tone === 'low') return 'Low';
    return '';
  }
  flagIcon(item:any): string {
    if (String(item?.flag_display || '').toUpperCase() === 'COLOR') return '';
    return this.flagStatusIcon(item?.flag_status, item?.is_critical);
  }
  flagTitle(item:any): string {
    const base = this.flagStatusTitle(item?.flag_status, item?.is_critical);
    if (String(item?.flag_display || '').toUpperCase() === 'COLOR' && this.flagText(item)) return `${base} (value color only)`;
    return base;
  }
  flagStatusIcon(status:any, critical:any = false): string {
    const flag = String(status || '').toUpperCase();
    const isCritical = this.truthy(critical);
    if (flag === 'HIGH') return isCritical ? '↑↑' : '↑';
    if (flag === 'LOW') return isCritical ? '↓↓' : '↓';
    return '-';
  }
  flagStatusTitle(status:any, critical:any = false): string {
    const flag = String(status || '').toUpperCase();
    const isCritical = this.truthy(critical);
    if (flag === 'HIGH') return isCritical ? 'Critical high' : 'High';
    if (flag === 'LOW') return isCritical ? 'Critical low' : 'Low';
    return 'Normal';
  }
  flagChoiceKey(item:any): string {
    if (String(item?.flag_source || 'AUTO').toUpperCase() !== 'MANUAL') return 'AUTO';
    const status = this.flagText(item);
    if (!status) return 'NONE';
    const color = String(item?.flag_display || '').toUpperCase() === 'COLOR';
    const crit = this.truthy(item?.is_critical);
    if (status === 'LOW') return color ? 'LOW_COLOR' : (crit ? 'LOW_CRIT' : 'LOW_ARROW');
    if (status === 'HIGH') return color ? 'HIGH_COLOR' : (crit ? 'HIGH_CRIT' : 'HIGH_ARROW');
    return 'NONE';
  }
  setFlagChoice(report: ReportVm, item:any, key:any) {
    const choice = String(key || 'AUTO').toUpperCase();
    if (choice === 'AUTO') {
      item.flag_source = 'AUTO';
      item.flag_display = 'ARROW';
      item.critical_message = '';
      this.applyClientFlag(item);
    } else if (choice === 'NONE') {
      item.flag_source = 'MANUAL';
      item.flag_status = '';
      item.is_critical = 0;
      item.critical_message = '';
      item.flag_display = 'ARROW';
    } else {
      item.flag_source = 'MANUAL';
      item.flag_status = choice.startsWith('LOW') ? 'LOW' : 'HIGH';
      item.is_critical = choice.includes('CRIT') ? 1 : 0;
      item.flag_display = choice.endsWith('_COLOR') ? 'COLOR' : 'ARROW';
      item.critical_message = item.is_critical
        ? (item.flag_status === 'LOW' ? 'Critical low (manual)' : 'Critical high (manual)')
        : '';
    }
    this.refreshSelectedState(report);
    this.setCriticalNotice(report);
  }
  /** Live hint: what Auto would set for the current value vs selected reference. */
  flagAutoHint(item:any): string {
    const computed = this.computeAutoFlag(item);
    const range = this.selectedReferenceRangeLabel(item);
    const source = String(item?.flag_source || 'AUTO').toUpperCase();
    if (!computed.autoAvailable) {
      return range ? `Auto off · ${range}` : 'Auto off — set flag manually';
    }
    const label = computed.is_critical
      ? (computed.flag_status === 'LOW' ? 'Crit low' : 'Crit high')
      : (computed.flag_status === 'LOW' ? 'Low' : computed.flag_status === 'HIGH' ? 'High' : '—');
    const suffix = range ? ` · ${range}` : '';
    if (source === 'MANUAL') return `Auto would → ${label}${suffix}`;
    return `Auto → ${label}${suffix}`;
  }
  selectedReferenceRangeLabel(item:any): string {
    const low = this.selectedReferenceNumber(item, 'low');
    const high = this.selectedReferenceNumber(item, 'high');
    if (low !== null && high !== null) return `${low}–${high}`;
    if (low !== null) return `≥${low}`;
    if (high !== null) return `≤${high}`;
    return '';
  }
  parseResultNumeric(value:any): { mode:'EQ'|'LT'|'GT'|null; n:number|null } {
    const raw = String(value ?? '').replace(/,/g,'').trim();
    if (!raw) return { mode:null, n:null };
    const ineq = raw.match(/^([<>])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
    if (ineq) {
      const n = Number(ineq[2]);
      if (!Number.isFinite(n)) return { mode:null, n:null };
      return { mode: ineq[1] === '<' ? 'LT' : 'GT', n };
    }
    const eq = raw.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
    if (eq) {
      const n = Number(eq[1]);
      if (!Number.isFinite(n)) return { mode:null, n:null };
      return { mode:'EQ', n };
    }
    return { mode:null, n:null };
  }
  computeAutoFlag(item:any): { autoAvailable:boolean; flag_status:string; is_critical:number; critical_message:string } {
    const empty = { autoAvailable:false, flag_status:'', is_critical:0, critical_message:'' };
    // Only block when Masters explicitly disabled flags. Missing flag_enabled (older payloads) still allows Auto.
    const flagGate = item?.flag_enabled;
    if (flagGate !== undefined && flagGate !== null && flagGate !== '' && !this.truthy(flagGate)) return empty;
    const low = this.selectedReferenceNumber(item, 'low');
    const high = this.selectedReferenceNumber(item, 'high');
    const cLow = this.selectedReferenceNumber(item, 'critical_low');
    const cHigh = this.selectedReferenceNumber(item, 'critical_high');
    if (low === null && high === null && cLow === null && cHigh === null) return empty;
    if (low !== null && high !== null && low > high) return empty;
    const parsed = this.parseResultNumeric(item?.result_value);
    if (!parsed.mode || parsed.n === null) return { autoAvailable:true, flag_status:'', is_critical:0, critical_message:'' };
    const value = parsed.n;
    const mode = parsed.mode;
    if (cLow !== null && (mode === 'EQ' || mode === 'LT') && value <= cLow) {
      return { autoAvailable:true, flag_status:'LOW', is_critical:1, critical_message:`Critical low: ${mode === 'LT' ? '<' : ''}${value} <= ${cLow}` };
    }
    if (cHigh !== null && (mode === 'EQ' || mode === 'GT') && value >= cHigh) {
      return { autoAvailable:true, flag_status:'HIGH', is_critical:1, critical_message:`Critical high: ${mode === 'GT' ? '>' : ''}${value} >= ${cHigh}` };
    }
    let flag = '';
    if (low !== null) {
      if (mode === 'EQ' && value < low) flag = 'LOW';
      else if (mode === 'LT' && value <= low) flag = 'LOW';
    }
    if (high !== null) {
      if (mode === 'EQ' && value > high) flag = 'HIGH';
      else if (mode === 'GT' && value >= high) flag = 'HIGH';
    }
    return { autoAvailable:true, flag_status:flag, is_critical:0, critical_message:'' };
  }
  applyClientFlag(item:any) {
    if (String(item?.flag_source || 'AUTO').toUpperCase() === 'MANUAL') {
      if (!item.flag_display) item.flag_display = 'ARROW';
      return;
    }
    item.flag_source = 'AUTO';
    item.flag_display = 'ARROW';
    const computed = this.computeAutoFlag(item);
    item.flag_status = computed.flag_status;
    item.is_critical = computed.is_critical;
    item.critical_message = computed.critical_message;
  }
  selectedReferenceNumber(item:any, key:'low'|'high'|'critical_low'|'critical_high'): number|null {
    const candidates: any[] = key === 'low'
      ? [item?.selected_reference_low, item?.selected_ref_low, item?.selected_reference_lower_limit, item?.selected_ref_lower_limit]
      : key === 'high'
        ? [item?.selected_reference_high, item?.selected_ref_high, item?.selected_reference_upper_limit, item?.selected_ref_upper_limit]
        : key === 'critical_low'
          ? [item?.selected_reference_critical_low, item?.selected_ref_critical_low]
          : [item?.selected_reference_critical_high, item?.selected_ref_critical_high];
    for (const value of candidates) {
      const n = this.numericOrNull(value);
      if (n !== null) return n;
    }
    return null;
  }
  numericOrNull(value:any): number|null { const raw = String(value ?? '').replace(/,/g,'').trim(); if (!raw) return null; const n = Number(raw); return Number.isFinite(n) ? n : null; }
  parseRange(range:any): {low:number|null, high:number|null} { return { low:null, high:null }; }

  calculateItem(report: ReportVm, item:any, silent = false) {
    const predefinedKey = String(item.predefined_formula_key || item.formula_predefined_key || '').trim().toUpperCase();
    if ((predefinedKey === 'EGFR_CKD_EPI_2021' || predefinedKey === 'EGFR_CKD_EPI') || /^EGFR_CKD_EPI(?:_2021)?\s*\(/i.test(String(item.formula_expression || ''))) {
      const vars = this.formulaVariables(item);
      const scrVar = vars.find(v => String(v.variable_key || '').trim().toUpperCase() === 'SCR') || vars[0];
      const source = this.findEgfrCreatinineSource(report, scrVar, item);
      const creatinine = this.numericOrNull(source?.result_value);
      const age = this.patientAgeYears(report);
      if (creatinine === null || creatinine <= 0 || age === null || age < 18) {
        const dependencyName = source?.test_name || (scrVar?.source_test_id ? `selected creatinine test (#${scrVar.source_test_id})` : 'creatinine source test');
        item.formula_status = creatinine === null ? `Missing dependency: ${dependencyName}` : 'eGFR requires patient age 18 years or older';
        if (!silent) this.showError(item.test_name + ': ' + item.formula_status);
        this.refreshSelectedState(report);
        return;
      }
      const female = this.patientIsFemale(report);
      const kappa = female ? 0.7 : 0.9;
      const alpha = female ? -0.241 : -0.302;
      const ratio = creatinine / kappa;
      const calculated = 142 * Math.pow(Math.min(ratio, 1), alpha) * Math.pow(Math.max(ratio, 1), -1.2) * Math.pow(0.9938, age) * (female ? 1.012 : 1);
      item.result_value = this.formatNumberForItem(item, calculated);
      item.formula_status = 'Calculated';
      item.selected_for_entry = item.selected_for_entry === false ? false : true;
      this.applyClientFlag(item);
      this.refreshSelectedState(report);
      this.setCriticalNotice(report);
      return;
    }
    const expr = String(item.formula_expression || '').trim();
    if (!expr) { item.formula_status = 'No formula configured'; this.refreshSelectedState(report); return; }
    const vars = this.formulaVariables(item);
    if (!vars.length) { item.formula_status = 'No formula variables configured'; if (!silent) this.showError(item.test_name + ': no formula variables configured.'); this.refreshSelectedState(report); return; }
    let finalExpr = expr.replace(/\^/g, '**');
    let missing: string[] = [];
    for (const v of vars) {
      const source = this.findFormulaSource(report, v, item);
      const rawValue = String(source?.result_value ?? '').replace(/,/g,'').trim();
      const value = Number(rawValue);
      if (!source || !rawValue || !Number.isFinite(value)) { missing.push(v.variable_key); continue; }
      finalExpr = finalExpr.replace(new RegExp('\\b' + this.escapeRegExp(v.variable_key) + '\\b', 'g'), String(value));
    }
    if (missing.length) { item.formula_status = 'Missing dependency: ' + missing.join(', '); if (!silent) this.showError(item.test_name + ': ' + item.formula_status); this.refreshSelectedState(report); return; }
    if (/[A-Za-z_]/.test(finalExpr)) { item.formula_status = 'Unresolved formula token'; if (!silent) this.showError(item.test_name + ': formula still has unresolved text.'); this.refreshSelectedState(report); return; }
    const calculated = this.safeEval(finalExpr);
    if (calculated === null) { item.formula_status = 'Formula error'; if (!silent) this.showError(item.test_name + ': formula could not be calculated.'); this.refreshSelectedState(report); return; }
    item.result_value = this.formatNumberForItem(item, calculated);
    item.formula_status = 'Calculated';
    item.selected_for_entry = item.selected_for_entry === false ? false : true;
    this.applyClientFlag(item);
    this.refreshSelectedState(report);
    this.setCriticalNotice(report);
  }

  private patientAgeYears(report:any): number|null {
    const direct = this.numericOrNull(report?.age_value ?? report?.patient_age_value);
    const unit = String(report?.age_unit || report?.patient_age_unit || 'YEAR').toUpperCase();
    if (direct !== null) {
      if (unit.startsWith('MONTH')) return direct / 12;
      if (unit.startsWith('DAY')) return direct / 365.25;
      return direct;
    }
    const match = String(report?.age || report?.patient_age || '').match(/(\d+(?:\.\d+)?)/);
    return match ? Number(match[1]) : null;
  }
  private patientIsFemale(report:any): boolean {
    const gender = String(report?.gender || report?.patient_gender || '').trim().toUpperCase();
    return gender === 'F' || gender.startsWith('FEMALE');
  }
  private recalculateDependentItems(report: ReportVm, changedItem:any) {
    const changedId = +changedItem?.test_id || 0;
    const changedCode = String(changedItem?.test_code || changedItem?.code || '').trim().toUpperCase();
    for (const candidate of this.reportableItems(report)) {
      if (candidate === changedItem || !(candidate?.has_formula || candidate?.formula_expression || candidate?.predefined_formula_key)) continue;
      const vars = this.formulaVariables(candidate);
      const normalize = (v:any) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
      const changedTokens = [changedItem?.test_code, changedItem?.code, changedItem?.test_short_code, changedItem?.test_name, changedItem?.display_name]
        .map(normalize).filter(Boolean);
      const creatinineChanged = changedTokens.some((token:string)=>
        token === 'SCR' || token === 'CREA' || token === 'CREAT' || token === 'CREATININE' ||
        token === 'SCREATININE' || token.includes('SERUMCREATININE')
      );
      const depends = vars.some(v =>
        (+v.source_test_id && +v.source_test_id === changedId) ||
        (!v.source_test_id && normalize(v.variable_key) === normalize(changedCode)) ||
        (normalize(v.variable_key) === 'SCR' && creatinineChanged)
      );
      if (depends) this.calculateItem(report, candidate, true);
    }
  }

  formulaVariables(item:any): {variable_key:string, source_test_id:number}[] {
    const raw = String(item.formula_variables || '').trim();
    if(!raw) return [];
    return raw.split('||').map(p=>{
      const [k,id] = p.split('::');
      return { variable_key:String(k || '').trim(), source_test_id:+id || 0 };
    }).filter(v=>v.variable_key);
  }
  private findEgfrCreatinineSource(report: ReportVm, variable:any, currentItem:any): any {
    const items = this.reportableItems(report).filter((x:any)=>x !== currentItem);

    // Prefer the explicitly saved Test Master dependency when it is available.
    const sourceTestId = +variable?.source_test_id || 0;
    if (sourceTestId) {
      const byId = items.find((x:any)=>+x.test_id === sourceTestId && this.numericOrNull(x.result_value) !== null);
      if (byId) return byId;
    }

    // Older records commonly stored the variable as SCR while the actual test
    // code/name is CREA, CREATININE, S.CREATININE, SERUM CREATININE, etc.
    const normalize = (v:any) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
    const exactAliases = new Set([
      'SCR', 'SCREATININE', 'SERUMCREATININE', 'CREATININE', 'CREA',
      'CREAT', 'CREATININESERUM', 'CREATININES'
    ]);

    return items.find((x:any)=>{
      if (this.numericOrNull(x.result_value) === null) return false;
      const values = [x.test_code, x.code, x.test_short_code, x.test_name, x.display_name, x.side_header]
        .map(normalize).filter(Boolean);
      return values.some((value:string)=>
        exactAliases.has(value) ||
        value.includes('SERUMCREATININE') ||
        value === 'CREATININE' ||
        value === 'SCREATININE'
      );
    }) || null;
  }

  findFormulaSource(report: ReportVm, variable:{variable_key:string, source_test_id:number}, currentItem:any): any {
    const items = this.reportableItems(report).filter((x:any)=>x !== currentItem);
    const key = String(variable.variable_key || '').trim().toUpperCase();
    if (variable.source_test_id) {
      const byId = items.find((x:any)=>+x.test_id === +variable.source_test_id && String(x.result_value ?? '').trim());
      if (byId) return byId;
    }
    const normalize = (v:any) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
    const nk = normalize(key);
    return items.find((x:any)=>{
      const code = normalize(x.test_code || x.code || x.test_short_code || '');
      const name = normalize(x.test_name || x.display_name || '');
      const side = normalize(x.side_header || '');
      return !!String(x.result_value ?? '').trim() && (code === nk || name === nk || side === nk || code.includes(nk));
    });
  }
  safeEval(expr:string): number|null { const s = String(expr || '').replace(/\^/g,'**'); if (!/^[0-9+\-*/().\s]*$/.test(s)) return null; try { const v = Function(`"use strict"; return (${s})`)(); return Number.isFinite(Number(v)) ? Number(v) : null; } catch { return null; } }
  formatNumberForItem(item:any,value:number): string {
    const places = Number.isFinite(+item.decimal_places) ? Math.max(0,+item.decimal_places) : 2;
    let n = Number(value);
    const mode = String(item.rounding_mode || 'NEAREST').toUpperCase().replace(/[\s-]+/g, '_');
    if (mode === 'NO_TRANSFORM' || mode === 'NOTRANSFORM') {
      if (!Number.isFinite(n)) return String(value ?? '');
      return String(n);
    }
    const f = Math.pow(10, places);
    if (mode.includes('CEIL') || mode === 'UP') n = Math.ceil(n*f)/f;
    else if (mode.includes('FLOOR') || mode === 'DOWN') n = Math.floor(n*f)/f;
    else n = Math.round(n*f)/f;
    return n.toFixed(places);
  }
  escapeRegExp(s:string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  draggedSectionName = '';
  startSectionDrag(event:DragEvent,section:ReportSection) {
    const target=event.target as HTMLElement | null;
    if (!target?.closest('.profile-drag')) { event.preventDefault(); this.draggedSectionName=''; return; }
    this.draggedSectionName=section.key;
  }
  allowSectionDrop(event: DragEvent) { event.preventDefault(); }
  dropSection(report: ReportVm, target: ReportSection) {
    if (!this.draggedSectionName || this.draggedSectionName === target.key) return;
    const sections: ReportSection[] = report.safeSections || [];
    const from = sections.find((s: ReportSection) => s.key === this.draggedSectionName);
    if (!from) return;
    // Quick Reporting: profiles/singles may only swap inside the same department.
    if (this.quickReporting) {
      const fromDept = String(from.department || '').trim().toLowerCase();
      const toDept = String(target.department || '').trim().toLowerCase();
      if (fromDept !== toDept) { this.draggedSectionName = ''; return; }
      const peers = sections.filter((s: ReportSection) => String(s.department || '').trim().toLowerCase() === fromDept);
      const i = peers.findIndex((s: ReportSection) => s.key === from.key);
      const j = peers.findIndex((s: ReportSection) => s.key === target.key);
      if (i < 0 || j < 0 || i === j) { this.draggedSectionName = ''; return; }
      const [moved] = peers.splice(i, 1);
      peers.splice(j, 0, moved);
      this.applySectionOrder(report, peers);
      this.draggedSectionName = '';
      return;
    }
    const fromIdx = sections.findIndex((s: ReportSection) => s.key === this.draggedSectionName);
    const toIdx = sections.findIndex((s: ReportSection) => s.key === target.key);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = sections.splice(fromIdx, 1); sections.splice(toIdx, 0, moved);
    this.applySectionOrder(report, sections); this.draggedSectionName = '';
  }
  moveDepartment(report: ReportVm, block: ReportDepartmentBlock, delta: number) {
    if (!this.quickReporting) return;
    const blocks = [...(report.safeDepartmentBlocks || [])];
    const i = blocks.findIndex((b) => b.key === block.key);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= blocks.length) return;
    // Every department gets its own number, so departments that shared one can be moved too.
    const ranks = wholeRanks(blocks.map((b) => +(b.order ?? 0)));
    [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
    const applyDeptOrder = (deptKey: string, order: number) => {
      for (const x of report.safeItems || []) {
        if ((String(x.department_name || '').trim() || 'General').toLowerCase() !== deptKey) continue;
        x.department_priority = order;
        x.department_order_override = order;
        x._departmentOrderOverridden = true;
        x.department_order_overridden = 1;
      }
    };
    blocks.forEach((b, n) => applyDeptOrder(b.key, ranks[n]));
    this.syncSafeItemsOrder(report);
    this.refreshSelectedState(report);
  }
  moveSection(report: ReportVm, section: ReportSection, delta:number) {
    if (this.quickReporting) {
      const dept = String(section.department || '').trim().toLowerCase();
      const peers = (report.safeSections || []).filter((s: ReportSection) => String(s.department || '').trim().toLowerCase() === dept);
      const i = peers.findIndex((s: ReportSection) => s.key === section.key);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= peers.length) return;
      [peers[i], peers[j]] = [peers[j], peers[i]];
      this.applySectionOrder(report, peers);
      return;
    }
    const sections: ReportSection[] = [...(report.safeSections||[])];
    const i=sections.findIndex((s: ReportSection)=>s.key===section.key);
    const j=i+delta;
    if(i<0||j<0||j>=sections.length) return;
    [sections[i],sections[j]]=[sections[j],sections[i]];
    this.applySectionOrder(report,sections);
  }
  applySectionOrder(report: ReportVm, sections: ReportSection[]) {
    // Exchange card orders among the given sections only (same department in Quick Reporting).
    // Keeps singles card position customization within the department.
    const rankValues = wholeRanks(sections
      .map((section: ReportSection) => {
        const fromSection = +(section.order ?? Number.NaN);
        if (Number.isFinite(fromSection)) return this.cardWithinOrder(fromSection);
        const vals = (section.items || [])
          .map((x:any) => this.cardWithinOrder(x.group_order_override))
          .filter((n:number) => Number.isFinite(n));
        return vals.length ? Math.min(...vals) : 0;
      }));
    sections.forEach((section, index)=>{
      const order = rankValues[index] ?? ((index + 1) * 10);
      section.order = order;
      section.items.forEach((x:any) => {
        x.group_order_override = order;
        x._groupOrderOverridden = true;
        x.group_order_overridden = 1;
      });
      this.applyGroupOrderToRelatedHeadings(report, section, order);
    });
    (report as any)._cardOrderOverridden = true;
    this.syncSafeItemsOrder(report);
    this.refreshSelectedState(report);
  }
  onDepartmentOrderInput(report: ReportVm, section: ReportSection, raw:any) {
    const order = Number(raw);
    if (!Number.isFinite(order)) return;
    section.order = order;
    (section.items || []).forEach((x:any) => {
      x.group_order_override = order;
      x._groupOrderOverridden = true;
      x.group_order_overridden = 1;
    });
    (report as any)._cardOrderOverridden = true;
    this.applyGroupOrderToRelatedHeadings(report, section, order);
    this.syncSafeItemsOrder(report);
    this.refreshSelectedState(report);
  }
  applyGroupOrderToRelatedHeadings(report: ReportVm, section: ReportSection, order:number) {
    const dept = String(section.department || (section.kind === 'DEPARTMENT' ? section.name : '') || '').trim().toLowerCase();
    const profileNames = new Set((section.items || []).map((x:any)=>String(x.source_profile_name || '').trim()).filter(Boolean));
    (report.safeItems || []).forEach((x:any) => {
      if (x?.test_id) return;
      const sameDept = dept && String(x.department_name || '').trim().toLowerCase() === dept;
      const sameProfile = section.kind === 'PROFILE' && profileNames.has(String(x.source_profile_name || x.test_name || '').trim());
      const singleHeading = section.kind === 'SINGLE' && !String(x.source_profile_name || '').trim();
      if (sameProfile || (section.kind === 'SINGLE' && sameDept && singleHeading) || (section.kind === 'DEPARTMENT' && sameDept)) {
        x.group_order_override = order;
        x._groupOrderOverridden = true;
        x.group_order_overridden = 1;
      }
    });
  }
  syncSafeItemsOrder(report: ReportVm) {
    const items = [...(report.safeItems || [])];
    items.sort((a:any,b:any) => this.itemSortKey(a, b));
    report.safeItems = items;
  }
  moveItem(report: ReportVm, item:any, delta:number) {
    const section = (report.safeSections || []).find((s: ReportSection) => (s.items || []).includes(item));
    if (!section || !item?.test_id) return;
    const arr = section.items;
    // Only move among real tests — never swap with / rewrite INNER side-headers.
    const testIndexes = arr
      .map((x:any, idx:number) => (x?.test_id && !this.isInnerHeading(x) ? idx : -1))
      .filter((idx:number) => idx >= 0);
    const ti = testIndexes.findIndex((idx:number) => arr[idx] === item);
    const tj = ti + delta;
    if (ti < 0 || tj < 0 || tj >= testIndexes.length) return;
    const i = testIndexes[ti];
    const j = testIndexes[tj];
    [arr[i], arr[j]] = [arr[j], arr[i]];
    const sharedGroup = section.order != null && section.order !== ''
      ? this.cardWithinOrder(section.order)
      : this.cardWithinOrder(arr[0]?.group_order_override ?? 0);
    const isProfileSection = section.kind === 'PROFILE';
    const tests = testIndexes.map((idx:number) => arr[idx]);
    // Singles: exchange Masters report_order. Profile tests: exchange layout priorities.
    const rankValues = distinctRanks(tests
      .map((x:any) => {
        if (isProfileSection || (+(x.source_profile_id || 0) || String(x.source_profile_name || '').trim())) {
          const layout = +(x.master_profile_order ?? 0) || 0;
          const cur = +(x.report_order_override ?? x.priority ?? 0) || 0;
          return layout > 0 ? layout : cur;
        }
        const master = +(x.master_report_order ?? 0) || 0;
        const cur = +(x.report_order_override ?? x.priority ?? 0) || 0;
        return master > 0 ? master : cur;
      }));
    tests.forEach((x:any, idx:number) => {
      const next = rankValues[idx] ?? ((idx + 1) * 10);
      x.report_order_override = next;
      x.priority = next;
      x._reportOrderOverridden = true;
      x.report_order_overridden = 1;
      if (this.quickReporting) x.group_order_override = sharedGroup;
    });
    // Keep INNER headers seated just before the next test (do not mark them overridden).
    for (let k = 0; k < arr.length; k++) {
      const row = arr[k];
      if (!this.isInnerHeading(row)) continue;
      if (this.quickReporting) row.group_order_override = sharedGroup;
      let followOrder: number | null = null;
      for (let n = k + 1; n < arr.length; n++) {
        if (arr[n]?.test_id) {
          followOrder = +(arr[n].report_order_override ?? arr[n].priority ?? 0);
          break;
        }
      }
      if (followOrder != null && Number.isFinite(followOrder)) {
        row.report_order_override = followOrder - 0.0001;
        row.priority = row.report_order_override;
      }
    }
    this.syncSafeItemsOrder(report);
    this.refreshSelectedState(report);
  }
  private setReportingModalOpen(open: boolean) {
    document.body.classList.toggle('reporting-modal-open', !!open);
  }
  closeHistoryModal() {
    this.historyState.set(null);
    this.setReportingModalOpen(false);
  }
  private cancelPrefetchPreviousResults() {
    this.prefetchGen++;
    const handle = this.prefetchIdleHandle;
    this.prefetchIdleHandle = null;
    if (handle == null) return;
    const cancelIdle = (window as any).cancelIdleCallback as ((id: number) => void) | undefined;
    if (typeof cancelIdle === 'function') cancelIdle(handle);
    else window.clearTimeout(handle);
  }
  private schedulePrefetchPreviousResults(report: ReportVm) {
    this.cancelPrefetchPreviousResults();
    this.previousByTestId.set({});
    if (!report) return;
    const gen = this.prefetchGen;
    const run = () => {
      this.prefetchIdleHandle = null;
      if (gen !== this.prefetchGen) return;
      void this.prefetchPreviousResults(report, gen);
    };
    const requestIdle = (window as any).requestIdleCallback as ((cb: () => void, opts?: { timeout: number }) => number) | undefined;
    this.prefetchIdleHandle = typeof requestIdle === 'function'
      ? requestIdle(run, { timeout: 1200 })
      : window.setTimeout(run, 80);
  }
  async prefetchPreviousResults(report: ReportVm, gen = this.prefetchGen) {
    if (!report) return;
    const patientId = +report.patient_id || 0;
    const currentReportId = +report.id || 0;
    const testIds = [...new Set(
      (report.safeItems || report.items || [])
        .map((x:any) => +x?.test_id || 0)
        .filter((id:number) => id > 0)
    )];
    if (!patientId || !testIds.length) return;
    const api:any = window.limsApi as any;
    if (!api?.reportItemsLastPrevious) return;
    try {
      const scope = String(report.report_scope || '').toUpperCase() === 'QUICK' || this.quickReporting ? 'QUICK' : 'REGULAR';
      const rows = await api.reportItemsLastPrevious(patientId, testIds, currentReportId, scope);
      if (gen !== this.prefetchGen || this.selectedReport()?.id !== report.id) return;
      const map: Record<string, any> = {};
      for (const row of Array.isArray(rows) ? rows : []) {
        const tid = +row?.test_id || 0;
        if (!tid) continue;
        // Prefer source-aware exclude from API; keep abs guard only for same-source rows.
        const rowSource = String(row?.report_source || '').toUpperCase();
        const rid = Math.abs(+row.report_id || 0);
        if (currentReportId && rid === Math.abs(currentReportId) && (!rowSource || rowSource === scope)) continue;
        map[String(tid)] = row;
      }
      this.previousByTestId.set(map);
    } catch {
      if (gen === this.prefetchGen && this.selectedReport()?.id === report.id) {
        this.previousByTestId.set({});
      }
    }
  }
  previousResultFor(_report: ReportVm, item:any): any | null {
    const tid = +item?.test_id || 0;
    if (!tid) return null;
    return this.previousByTestId()[String(tid)] || null;
  }
  previousResultTooltip(prev:any): string {
    if (!prev) return '';
    const flag = this.flagStatusTitle(prev.flag_status, prev.is_critical);
    return `Previous: ${prev.result_value || '—'}${prev.unit ? ' ' + prev.unit : ''} · ${prev.bill_no || '—'} · ${this.dateOnly(prev.bill_date || prev.created_at)} · ${flag}`;
  }
  shortHistoryDate(value:any): string {
    const raw = String(value || '').trim();
    if (!raw) return '—';
    const d = new Date(raw.includes('T') || raw.includes(' ') ? raw : raw + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return this.dateOnly(raw);
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
  }
  openCompare(report: ReportVm, item:any) {
    const previous = this.previousResultFor(report, item);
    this.historyState.set({
      item, report, previous, rows: [], loading: false, error: '',
      showAll: false, mode: 'COMPARE', page: 1, pageSize: 25, historyLoaded: false,
      onReport: this.buildHistoryOnReportDraft(item),
      linkedChartGroup: null
    });
    this.setReportingModalOpen(true);
    void this.attachLinkedChartGroupHint(item);
  }
  async openHistory(report: ReportVm, item:any, mode:'HISTORY'|'COMPARE'='HISTORY') {
    if (mode === 'COMPARE') {
      this.openCompare(report, item);
      return;
    }
    const previous = this.previousResultFor(report, item);
    this.historyState.set({
      item, report, previous, rows: [], loading: true, error: '',
      showAll: true, mode: 'HISTORY', page: 1, pageSize: 25, historyLoaded: false,
      onReport: this.buildHistoryOnReportDraft(item),
      linkedChartGroup: null
    });
    this.setReportingModalOpen(true);
    void this.attachLinkedChartGroupHint(item);
    await this.loadHistoryRows(25);
  }

  private async attachLinkedChartGroupHint(item: any) {
    const testId = +item?.test_id || 0;
    if (!testId || !window.limsApi.findHistoryChartGroupForTest) return;
    try {
      const group = await window.limsApi.findHistoryChartGroupForTest(testId);
      const still = this.historyState();
      if (!still || still.item !== item) return;
      if (!group?.id) {
        this.historyState.set({ ...still, linkedChartGroup: null });
        return;
      }
      const primaryId = +(group.items || []).find((x: any) => x.is_primary)?.test_id
        || +(group.items || [])[0]?.test_id
        || 0;
      this.historyState.set({
        ...still,
        linkedChartGroup: {
          id: +group.id,
          name: String(group.name || 'Linked chart'),
          isPrimary: primaryId === testId,
          memberNames: (group.items || []).map((x: any) => String(x.series_label || x.test_name || x.test_code || '').trim()).filter(Boolean)
        }
      });
    } catch {
      /* optional master feature */
    }
  }
  private async loadHistoryRows(limit: number) {
    const current = this.historyState();
    if (!current?.report || !current?.item) return;
    const report = current.report;
    const item = current.item;
    const currentReportId = +report.id || 0;
    const pageSize = [25, 50, 100].includes(+limit) ? +limit : 25;
    let result: any[] | null = null;
    let loadError = '';
    try {
      const api:any = window.limsApi as any;
      const scope = String(report.report_scope || '').toUpperCase() === 'QUICK' || this.quickReporting ? 'QUICK' : 'REGULAR';
      result = api.reportItemHistory
        ? await api.reportItemHistory(+report.patient_id, +item.test_id, currentReportId, pageSize, scope)
        : [];
    } catch (err: any) {
      console.error('[Reporting] history', err);
      loadError = err?.message || 'Unable to load history.';
      result = null;
    }
    const still = this.historyState();
    if (!still || still.item !== item) return;
    const scope = String(report.report_scope || '').toUpperCase() === 'QUICK' || this.quickReporting ? 'QUICK' : 'REGULAR';
    const rows = (Array.isArray(result) ? result : []).filter((row:any)=>{
      if (!currentReportId) return true;
      const rid = Math.abs(+row.report_id || 0);
      const rowSource = String(row?.report_source || '').toUpperCase();
      if (rid !== Math.abs(currentReportId)) return true;
      return !!(rowSource && rowSource !== scope);
    });
    const nextPrevious = still.previous || rows[0] || null;
    this.historyState.set({
      ...still,
      previous: nextPrevious,
      rows,
      loading: false,
      error: loadError || (result === null ? 'Unable to load history.' : ''),
      pageSize,
      page: 1,
      historyLoaded: true
    });
  }
  async toggleHistoryShowAll() {
    const h = this.historyState();
    if (!h) return;
    if (!h.showAll && !h.historyLoaded) {
      this.historyState.set({ ...h, showAll: true, loading: true });
      await this.loadHistoryRows(h.pageSize || 25);
      return;
    }
    this.historyState.set({ ...h, showAll: !h.showAll });
  }
  setHistoryPage(page: number) {
    const h = this.historyState();
    if (!h) return;
    const total = this.historyTotalPages(h);
    const next = Math.min(Math.max(1, +page || 1), total);
    if (next === (h.page || 1)) return;
    this.historyState.set({ ...h, page: next });
  }
  async setHistoryPageSize(size: number) {
    const h = this.historyState();
    if (!h) return;
    const next = [25, 50, 100].includes(+size) ? +size : 25;
    if (next === (h.pageSize || 25) && h.historyLoaded) return;
    this.historyState.set({ ...h, pageSize: next, page: 1, loading: true });
    await this.loadHistoryRows(next);
  }
  historyTotalPages(h: NonNullable<HistoryState>): number {
    const size = h.pageSize || 25;
    return Math.max(1, Math.ceil((h.rows?.length || 0) / size));
  }
  historyPageRangeLabel(h: NonNullable<HistoryState>): string {
    const total = h.rows?.length || 0;
    if (!total) return '0–0';
    const size = h.pageSize || 25;
    const page = Math.max(1, h.page || 1);
    const start = (page - 1) * size + 1;
    const end = Math.min(total, page * size);
    return `${start}–${end}`;
  }
  historyRowsVisible(h: NonNullable<HistoryState>): any[] {
    if (!h?.rows?.length) return [];
    if (h.mode === 'COMPARE' && !h.showAll) return [];
    const size = h.pageSize || 25;
    const page = Math.max(1, h.page || 1);
    const start = (page - 1) * size;
    return h.rows.slice(start, start + size);
  }
  compareDeltaTone(h: NonNullable<HistoryState>): 'up'|'down'|'same'|'na' {
    if (!h?.previous) return 'na';
    const prev = this.parseResultNumeric(h.previous?.result_value);
    const curr = this.parseResultNumeric(h.item?.result_value);
    if (!prev.mode || prev.n === null || !curr.mode || curr.n === null) {
      const a = String(h.previous?.result_value || '').trim();
      const b = String(h.item?.result_value || '').trim();
      if (!a || !b) return 'na';
      return a === b ? 'same' : 'up';
    }
    if (curr.n === prev.n) return 'same';
    return curr.n > prev.n ? 'up' : 'down';
  }
  compareDeltaLabel(h: NonNullable<HistoryState>): string {
    if (!h?.previous) return '—';
    const prev = this.parseResultNumeric(h.previous?.result_value);
    const curr = this.parseResultNumeric(h.item?.result_value);
    if (!String(h.item?.result_value || '').trim()) return '—';
    if (!prev.mode || prev.n === null || !curr.mode || curr.n === null) {
      const a = String(h.previous?.result_value || '').trim();
      const b = String(h.item?.result_value || '').trim();
      if (!a || !b) return 'n/a';
      return a === b ? 'Same' : 'Changed';
    }
    if (curr.n === prev.n) return 'Same';
    const delta = curr.n - prev.n;
    const sign = delta > 0 ? '+' : '';
    const abs = Math.abs(delta);
    const rounded = abs >= 100 ? delta.toFixed(0) : abs >= 10 ? delta.toFixed(1) : abs >= 1 ? delta.toFixed(2) : delta.toFixed(3);
    return `${sign}${rounded}`;
  }
  compareDeltaDetail(h: NonNullable<HistoryState>): string {
    if (!h?.previous) return 'No prior visit';
    const prev = this.parseResultNumeric(h.previous?.result_value);
    const curr = this.parseResultNumeric(h.item?.result_value);
    if (!prev.mode || prev.n === null || !curr.mode || curr.n === null || prev.n === 0) {
      const tone = this.compareDeltaTone(h);
      if (tone === 'same') return 'No change';
      if (tone === 'na') return 'n/a';
      return tone === 'up' ? '↑ Higher' : '↓ Lower';
    }
    if (curr.n === prev.n) return 'No change';
    const pct = ((curr.n - prev.n) / Math.abs(prev.n)) * 100;
    const arrow = pct > 0 ? '↑' : '↓';
    return `${arrow} ${Math.abs(pct).toFixed(0)}%`;
  }



  private parseHistoryOnReportConfig(raw: any): HistoryOnReportDraft | null {
    return parseHistoryOnReportConfigUtil(raw);
  }
  buildHistoryOnReportDraft(item: any): HistoryOnReportDraft {
    const parsed = this.parseHistoryOnReportConfig(item?.history_on_report_json);
    if (parsed) return { ...parsed, saving: false, saveError: '' };
    return {
      enabled: false,
      displayMode: 'CHART',
      mode: 'CURRENT',
      count: 5,
      months: 6,
      selectedReportIds: [],
      saving: false,
      saveError: ''
    };
  }
  historyOnReportEnabled(item: any): boolean {
    return !!this.parseHistoryOnReportConfig(item?.history_on_report_json)?.enabled;
  }
  historyOnReportConfiguredCount(report: ReportVm | null | undefined): number {
    return this.historyOnReportConfiguredItems(report).length;
  }
  toggleHistoryPagesNamesOpen() {
    this.historyPagesNamesOpen.update((open) => !open);
  }
  /** Items with Include-on-PDF history enabled (printable selection only). */
  historyOnReportConfiguredItems(report: ReportVm | null | undefined): any[] {
    if (!report) return [];
    return this.reportableItems(report).filter((item: any) =>
      this.historyOnReportEnabled(item) && item?.selected_for_entry !== false
    );
  }
  /** Unique display names for the master bar expand list (null when none — hides the bar). */
  historyOnReportConfiguredNames(report: ReportVm | null | undefined): string[] | null {
    const items = this.historyOnReportConfiguredItems(report);
    if (!items.length) return null;
    const names: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const name = String(item?.test_name || item?.name || '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      names.push(name);
    }
    return names.length ? names : ['History'];
  }
  historyPagesOnReportEnabled(report: ReportVm | null | undefined): boolean {
    return +(report?.history_pages_on_report ?? 1) !== 0;
  }
  async setHistoryPagesOnReport(report: ReportVm, enabled: boolean) {
    if (!report) return;
    const next = enabled ? 1 : 0;
    report.history_pages_on_report = next;
    const reportId = +report.id || 0;
    // Pending Quick reports use synthetic negative report ids — keep in memory until Finish/save.
    if (reportId > 0) {
      try {
        const api: any = window.limsApi as any;
        if (api?.setReportHistoryPagesOnReport) {
          await api.setReportHistoryPagesOnReport({ reportId, enabled: next === 1 });
        }
      } catch (err: any) {
        report.history_pages_on_report = next === 1 ? 0 : 1;
        this.showError(err?.message || 'Unable to save history pages setting.');
        return;
      }
    }
    this.showSuccess(next === 1
      ? 'History pages will display on this PDF.'
      : 'History pages will not display on this PDF (per-test settings kept).');
  }

  parseHistoryChartLinkSelections(raw: any): Array<{ id: number; visitScope: 'HISTORY' | 'CURRENT' }> {
    return parseHistoryChartLinkSelectionsUtil(raw);
  }
  parseHistoryChartLinkIds(raw: any): number[] {
    return parseHistoryChartLinkIdsUtil(raw);
  }
  normalizeHistoryChartLinksJson(raw: any): string {
    return normalizeHistoryChartLinksJsonUtil(raw);
  }
  availableChartLinksForReport(_report: ReportVm | null | undefined): Array<{ id: number; name: string; memberNames: string[] }> | null {
    const links = this.availableChartLinks();
    return links.length ? links : null;
  }
  enabledChartLinkCount(report: ReportVm | null | undefined): number {
    return this.parseHistoryChartLinkSelections(report?.history_chart_links_json).length;
  }
  isChartLinkEnabled(report: ReportVm | null | undefined, groupId: number): boolean {
    return this.parseHistoryChartLinkSelections(report?.history_chart_links_json).some((x) => x.id === (+groupId || 0));
  }
  chartLinkVisitScope(report: ReportVm | null | undefined, groupId: number): 'HISTORY' | 'CURRENT' {
    const hit = this.parseHistoryChartLinkSelections(report?.history_chart_links_json).find((x) => x.id === (+groupId || 0));
    return hit?.visitScope === 'HISTORY' ? 'HISTORY' : 'CURRENT';
  }
  async refreshAvailableChartLinks(report: ReportVm | null | undefined) {
    if (!report || !window.limsApi.listHistoryChartGroups) {
      this.availableChartLinks.set([]);
      return;
    }
    try {
      const groups = await window.limsApi.listHistoryChartGroups(true) || [];
      const testIds = new Set(
        this.reportableItems(report)
          .map((x: any) => +x?.test_id || 0)
          .filter((id: number) => id > 0)
      );
      const links = (groups || [])
        .filter((g: any) => +g?.id > 0 && +g?.active !== 0)
        .map((g: any) => {
          const members = (g.items || []).filter((it: any) => testIds.has(+it.test_id || 0));
          if (members.length < 2) return null;
          return {
            id: +g.id,
            name: String(g.name || g.code || 'Chart link').trim() || 'Chart link',
            memberNames: members.map((it: any) =>
              String(it.series_label || it.test_name || it.test_code || '').trim()
            ).filter(Boolean)
          };
        })
        .filter(Boolean) as Array<{ id: number; name: string; memberNames: string[] }>;
      this.availableChartLinks.set(links);
      const allowed = new Set(links.map((x) => x.id));
      const kept = this.parseHistoryChartLinkSelections(report.history_chart_links_json).filter((x) => allowed.has(x.id));
      const nextJson = JSON.stringify(kept);
      if (nextJson !== this.normalizeHistoryChartLinksJson(report.history_chart_links_json)) {
        report.history_chart_links_json = nextJson;
      }
    } catch {
      this.availableChartLinks.set([]);
    }
  }
  private async persistChartLinkSelections(report: ReportVm, next: Array<{ id: number; visitScope: 'HISTORY' | 'CURRENT' }>, previousJson: string) {
    const json = JSON.stringify(next);
    report.history_chart_links_json = json;
    const reportId = +report.id || 0;
    if (reportId > 0) {
      try {
        const api: any = window.limsApi as any;
        if (api?.setReportHistoryChartLinks) {
          await api.setReportHistoryChartLinks({ reportId, history_chart_links_json: json });
        }
      } catch (err: any) {
        report.history_chart_links_json = previousJson;
        this.showError(err?.message || 'Unable to save chart link setting.');
        return false;
      }
    }
    return true;
  }
  async setChartLinkEnabled(report: ReportVm, groupId: number, enabled: boolean) {
    if (!report || !(+groupId > 0)) return;
    const previousJson = this.normalizeHistoryChartLinksJson(report.history_chart_links_json);
    const current = this.parseHistoryChartLinkSelections(report.history_chart_links_json);
    const id = +groupId;
    const next = enabled
      ? (current.some((x) => x.id === id) ? current : [...current, { id, visitScope: 'CURRENT' as const }])
      : current.filter((x) => x.id !== id);
    const ok = await this.persistChartLinkSelections(report, next, previousJson);
    if (!ok) return;
    this.showSuccess(enabled
      ? 'Chart link on (This visit). Switch to Previous visits if you want history.'
      : 'Chart link will not print on this PDF.');
  }
  async setChartLinkVisitScope(report: ReportVm, groupId: number, visitScope: 'HISTORY' | 'CURRENT') {
    if (!report || !(+groupId > 0)) return;
    const previousJson = this.normalizeHistoryChartLinksJson(report.history_chart_links_json);
    const current = this.parseHistoryChartLinkSelections(report.history_chart_links_json);
    const id = +groupId;
    if (!current.some((x) => x.id === id)) return;
    const next = current.map((x) => x.id === id ? { ...x, visitScope } : x);
    const ok = await this.persistChartLinkSelections(report, next, previousJson);
    if (!ok) return;
    this.showSuccess(visitScope === 'CURRENT'
      ? 'Chart link: this visit only.'
      : 'Chart link: previous visits + current.');
  }

  historyOnReportChipLabel(item: any): string {
    const cfg = this.parseHistoryOnReportConfig(item?.history_on_report_json);
    if (!cfg) return '';
    const style = cfg.displayMode === 'TABLE' ? 'Table' : 'Chart';
    const range = cfg.mode === 'CURRENT'
      ? 'This visit'
      : (cfg.mode === 'MONTHS' ? (cfg.months + ' mo') : (cfg.count + ' visits'));
    return style + ' · ' + range;
  }
  private patchHistoryOnReport(patch: Partial<HistoryOnReportDraft>) {
    const h = this.historyState();
    if (!h?.onReport) return;
    this.historyState.set({
      ...h,
      onReport: { ...h.onReport, ...patch, saveError: patch.saveError ?? '' }
    });
  }
  historyOnReportAtSafeLimit(h?: HistoryState | null): boolean {
    const report = h?.report || this.selectedReport();
    if (!report) return false;
    const count = this.historyOnReportConfiguredCount(report);
    if (count < this.maxHistoryOnReportTests) return false;
    // Current item already counted — turning it on again is fine.
    if (h?.item && this.historyOnReportEnabled(h.item)) return false;
    return true;
  }
  setHistoryOnReportEnabled(enabled: boolean) {
    if (enabled && this.historyOnReportAtSafeLimit(this.historyState())) {
      this.patchHistoryOnReport({
        saveError: `Safe count: at most ${this.maxHistoryOnReportTests} tests can include a history chart/table.`
      });
      return;
    }
    this.patchHistoryOnReport({ enabled: !!enabled, saveError: '' });
  }
  setHistoryOnReportDisplayMode(mode: 'CHART' | 'TABLE') {
    this.patchHistoryOnReport({ displayMode: mode === 'TABLE' ? 'TABLE' : 'CHART' });
  }
  setHistoryOnReportPreset(mode: 'COUNT' | 'MONTHS' | 'CURRENT', value: number) {
    if (mode === 'CURRENT') {
      this.patchHistoryOnReport({ mode: 'CURRENT' });
      return;
    }
    if (mode === 'MONTHS') {
      const months = [3, 6, 12].includes(+value) ? +value : 6;
      this.patchHistoryOnReport({ mode: 'MONTHS', months });
      return;
    }
    const count = Math.min(10, Math.max(1, +value || 5));
    this.patchHistoryOnReport({ mode: 'COUNT', count });
  }
  setHistoryOnReportMode(mode: any) {
    const raw = String(mode || '').toUpperCase();
    if (raw === 'CURRENT' || raw === 'THIS_VISIT' || raw === 'SAMPLE') {
      this.patchHistoryOnReport({ mode: 'CURRENT' });
      return;
    }
    this.patchHistoryOnReport({ mode: raw === 'MONTHS' ? 'MONTHS' : 'COUNT' });
  }
  setHistoryOnReportCount(count: number) {
    this.patchHistoryOnReport({ count: Math.min(10, Math.max(1, +count || 5)), mode: 'COUNT' });
  }
  setHistoryOnReportMonths(months: number) {
    this.patchHistoryOnReport({ months: [3, 6, 12].includes(+months) ? +months : 6, mode: 'MONTHS' });
  }
  historyOnReportCanChart(h: NonNullable<HistoryState>): boolean {
    const curr = this.parseResultNumeric(h.item?.result_value);
    if (curr.mode && curr.n != null) return true;
    const rows = h.rows?.length ? h.rows : (h.previous ? [h.previous] : []);
    return rows.some((row: any) => {
      const n = this.parseResultNumeric(row?.result_value);
      return !!(n.mode && n.n != null);
    });
  }
  historyOnReportPreviewTitle(h: NonNullable<HistoryState>): string {
    const or = h.onReport;
    if (!or?.enabled) return 'Not included on PDF';
    const style = or.displayMode === 'TABLE' ? 'Table page' : 'Chart page';
    return style + ' · ' + (h.item?.test_name || 'Test');
  }
  historyOnReportPreviewDetail(h: NonNullable<HistoryState>): string {
    const or = h.onReport;
    if (!or?.enabled) return '';
    if (or.mode === 'CURRENT') {
      return 'This visit only — no prior visits. Prints after the main results table.';
    }
    const range = or.mode === 'MONTHS'
      ? ('last ' + or.months + ' months of prior results')
      : ('last ' + or.count + ' prior visit' + (or.count === 1 ? '' : 's'));
    return 'Current result + ' + range + '. Prints after the main results table.';
  }
  async saveHistoryOnReportAndClose() {
    const h = this.historyState();
    if (!h?.item || !h.onReport) {
      this.closeHistoryModal();
      return;
    }
    const draft = h.onReport;
    if (draft.enabled && !this.historyOnReportEnabled(h.item) && this.historyOnReportAtSafeLimit(h)) {
      this.patchHistoryOnReport({
        saving: false,
        saveError: `Safe count: at most ${this.maxHistoryOnReportTests} tests can include a history chart/table. Turn one off first.`
      });
      return;
    }
    const config = draft.enabled
      ? {
          enabled: true,
          displayMode: draft.displayMode === 'TABLE' ? 'TABLE' : 'CHART',
          mode: draft.mode === 'CURRENT' ? 'CURRENT' : (draft.mode === 'MONTHS' ? 'MONTHS' : 'COUNT'),
          count: draft.count,
          months: draft.months,
          selectedReportIds: draft.selectedReportIds || []
        }
      : { enabled: false };
    const json = draft.enabled ? JSON.stringify(config) : '';
    this.patchHistoryOnReport({ saving: true, saveError: '' });
    try {
      const api: any = window.limsApi as any;
      const itemId = +h.item.id || 0;
      const reportId = +h.report?.id || 0;
      // Pending Quick uses synthetic positive item ids that are NOT DB rows. Only persist when the
      // report itself is already saved (finished/edit). Pending keeps config in memory until Finish.
      const canPersistNow = reportId > 0 && itemId > 0 && !!api?.setReportItemHistoryOnReport;
      if (canPersistNow) {
        await api.setReportItemHistoryOnReport({
          reportId,
          itemId,
          config: draft.enabled ? config : { enabled: false }
        });
      }
      h.item.history_on_report_json = json;
      const report = this.selectedReport();
      if (report?.safeItems?.length) {
        const match = report.safeItems.find((x: any) => +x.id === +h.item.id);
        if (match) match.history_on_report_json = json;
      }
      if (report?.items?.length) {
        const match = report.items.find((x: any) => +x.id === +h.item.id);
        if (match) match.history_on_report_json = json;
      }
      this.closeHistoryModal();
      if (draft.enabled) {
        this.showSuccess(canPersistNow
          ? 'History chart/table enabled for this test on the PDF.'
          : 'History chart/table will print on this PDF when you finish/save.');
      }
    } catch (err: any) {
      this.patchHistoryOnReport({ saving: false, saveError: err?.message || 'Unable to save history setting.' });
    }
  }

  normalizeResultStatus(item:any): string { return String(item?.result_status || 'PENDING').toUpperCase(); }
  hasRealResultValue(item:any): boolean {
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
  }
  isPendingResultItem(item:any): boolean {
    const s = this.normalizeResultStatus(item);
    // Vendor/outsource received is logistics only. Until the user submits the row for approval,
    // it must stay in Pending Results even if outsource_result_value/vendor file exists.
    return s === 'PENDING' || !this.hasRealResultValue(item);
  }
  isEnteredResultItem(item:any): boolean { const s=this.normalizeResultStatus(item); return (s === 'ENTERED' || s === 'TYPED' || s === 'WAITING_APPROVAL') && this.hasRealResultValue(item); }
  isApprovedResultItem(item:any): boolean { return this.normalizeResultStatus(item) === 'APPROVED' && this.hasRealResultValue(item); }
  resultStatusLabel(item:any): string { const s=this.normalizeResultStatus(item); return s === 'APPROVED' && this.hasRealResultValue(item) ? 'Approved' : this.isEnteredResultItem(item) ? 'Waiting approval' : 'Pending'; }
  queueGroupKeyForItem(item:any): string {
    // Must match database listReports.queue_group_key exactly.
    // Collection id is first because reporting scope must be the exact physical
    // collection/specimen group, not the billed profile.  This prevents one
    // outsourced test inside a profile from making the whole profile look outsourced.
    const collectionId = String(+(item?.collection_id || item?.specimen_collection_id || 0));
    const specimen = this.normalizedGroupPart(item?.specimen_id || item?.specimen_name || 'NO_SAMPLE');
    const specimenName = this.normalizedGroupPart(item?.specimen_name || 'SPECIMEN');
    const collectionType = this.normalizedGroupPart(item?.sample_type || item?.collection_type || item?.collectionType || 'UNSPECIFIED');
    const mode = this.normalizedGroupPart(item?.collection_mode || 'INHOUSE');
    const workflow = mode === 'OUTSOURCE' ? 'OUTSOURCE' : 'INHOUSE';
    const vendor = String(+(item?.outsource_vendor_id || item?.vendor_id || 0));
    return `${collectionId}|${specimen}|${specimenName}|${collectionType}|${mode}|${workflow}|${vendor}`;
  }
  normalizedGroupPart(v:any): string { return String(v || 'UNSPECIFIED').trim().toUpperCase().replace(/\s+/g, '_') || 'UNSPECIFIED'; }
  queueGroupMatches(item:any, groupKey:any): boolean { const key=String(groupKey || '').trim(); return !key || this.queueGroupKeyForItem(item) === key; }
  queueGroupLabel(r:any): string {
    if (this.quickReporting || String(r?.report_scope || '').toUpperCase() === 'QUICK') {
      const n = +r?.approved_count || +r?.pending_count || +r?.item_count || 0;
      if (this.normalizeStatus(r?.status) === 'APPROVED') {
        const no = String(r?.report_no || r?.report_title || ('Quick Report #' + (r?.id || ''))).trim();
        return `${no} · ${n} test${n === 1 ? '' : 's'}`;
      }
      return `${n} pending reportable test${n === 1 ? '' : 's'}`;
    }
    if (r?._bill_group) {
      const reportCount = +r._bill_report_count || (Array.isArray(r._bill_report_ids) ? r._bill_report_ids.length : 1);
      const tests = +r.entered_count || +r.item_count || 0;
      const labels = Array.isArray(r._bill_group_labels) ? r._bill_group_labels.slice(0, 2).join(' + ') : '';
      const more = Array.isArray(r._bill_group_labels) && r._bill_group_labels.length > 2 ? ` +${r._bill_group_labels.length - 2} more` : '';
      return `${reportCount} waiting report${reportCount === 1 ? '' : 's'} · ${tests} test${tests === 1 ? '' : 's'}${labels ? ' · ' + labels + more : ''}`;
    }
    if (r?._approved_bill_group) {
      const reportCount = +r._approved_report_count || (Array.isArray(r._approved_report_ids) ? r._approved_report_ids.length : 1);
      const tests = +r.approved_count || +r.item_count || 0;
      const labels = Array.isArray(r._approved_group_labels) ? r._approved_group_labels.slice(0, 2).join(' + ') : '';
      const more = Array.isArray(r._approved_group_labels) && r._approved_group_labels.length > 2 ? ` +${r._approved_group_labels.length - 2} more` : '';
      return `${reportCount} approved report${reportCount === 1 ? '' : 's'} · ${tests} test${tests === 1 ? '' : 's'}${labels ? ' · ' + labels + more : ''}`;
    }
    const specimen = String(r?.specimen_label || r?.specimen_name || '').trim();
    const type = String(r?.collection_type_label || r?.sample_type || '').trim() || 'Collection type not set';
    const workflow = String(r?.workflow_label || '').trim() || this.workflowLabelFromRow(r);
    const vendor = +(r?.queue_vendor_id || r?.outsource_vendor_id || 0) ? ` · Vendor ${+(r?.queue_vendor_id || r?.outsource_vendor_id || 0)}` : '';
    return `${specimen ? specimen + ' · ' : ''}${type} · ${workflow}${vendor}`;
  }
  workflowLabelFromRow(r:any): string {
    const mode = String(r?.collection_mode_label || r?.collection_mode || 'INHOUSE').toUpperCase();
    const workflow = String(r?.workflow_key || '').toUpperCase();
    if (workflow === 'OUTSOURCE' || mode === 'OUTSOURCE') return 'Outsource';
    return 'In-house';
  }
  filterReportItemsForQueue(report: ReportVm, status:any, groupKey:any = '', queueRow:any = null) {
    const queue = String(status || this.reportStatus || '').toUpperCase();
    const group = String(groupKey || '').trim();
    const allRows = (report.safeItems || []).filter((x:any)=>x && !this.isMovedToRecheckOriginal(x));
    // Profile-layout HEADER rows (INNER) must survive queue filtering or they never appear in typing.
    const innerHeadings = allRows.filter((x:any)=>this.isInnerHeading(x));
    let items = allRows.filter((x:any)=>!!x.test_id);

    // Strict Reporting scope:
    // A report-entry row must represent the exact physical collection + workflow.
    // Do not include the rest of a billed profile just because source_profile_name
    // is the same.  The collection/specimen row and per-test collection_mode are
    // the boundary for report typing.
    const collectionId = +(queueRow?.collection_id || 0);
    if (collectionId) {
      items = items.filter((x:any)=>+(x.collection_id || x.specimen_collection_id || 0) === collectionId);
    } else if (group) {
      items = items.filter((x:any)=>this.queueGroupMatches(x, group));
    }

    const workflow = String(queueRow?.workflow_key || queueRow?.workflow_label || '').toUpperCase();
    const mode = String(queueRow?.collection_mode || queueRow?.collection_mode_label || '').toUpperCase();
    if (workflow.includes('OUTSOURCE') || mode === 'OUTSOURCE') {
      items = items.filter((x:any)=>this.isOutsourceItem(x));
    } else if (workflow.includes('INHOUSE') || mode === 'INHOUSE') {
      items = items.filter((x:any)=>!this.isOutsourceItem(x));
    } else if (group) {
      const groupParts = group.split('|');
      const groupMode = String(groupParts[4] || groupParts[5] || '').toUpperCase();
      if (groupMode.includes('OUTSOURCE')) items = items.filter((x:any)=>this.isOutsourceItem(x));
      if (groupMode === 'INHOUSE') items = items.filter((x:any)=>!this.isOutsourceItem(x));
    }

    const vendorId = +(queueRow?.queue_vendor_id || queueRow?.outsource_vendor_id || 0);
    if (vendorId) items = items.filter((x:any)=>+(x.outsource_vendor_id || x.vendor_id || 0) === vendorId);

    if (queue === 'DRAFT' || queue === 'PENDING') items = items.filter((x:any)=>this.isPendingResultItem(x));
    else if (queue === 'TYPED' || queue === 'ENTERED' || queue === 'WAITING_APPROVAL') items = items.filter((x:any)=>this.isEnteredResultItem(x));
    else if (queue === 'APPROVED') {
      // Quick finished reports can include empty values (user may fill later on Edit).
      // Keep every saved test row; do not require hasRealResultValue.
      if (!(this.quickReporting || String(report?.report_scope || '').toUpperCase() === 'QUICK')) {
        items = items.filter((x:any)=>this.isApprovedResultItem(x));
      }
    }
    else if (queue === 'RECHECK') items = items.filter((x:any)=>this.isPendingRecheckItem(x));

    const profileKeys = new Set(
      items.map((x:any) => `${+(x.source_profile_id || 0)}|${String(x.source_profile_name || '').trim()}`)
        .filter((k:string) => k !== '0|')
    );
    const profileNames = new Set(items.map((x:any) => String(x.source_profile_name || '').trim()).filter(Boolean));
    const keptInners = innerHeadings.filter((h:any) => {
      const key = `${+(h.source_profile_id || 0)}|${String(h.source_profile_name || '').trim()}`;
      const name = String(h.source_profile_name || '').trim();
      return profileKeys.has(key) || (!!name && profileNames.has(name));
    });

    report.safeItems = [...items, ...keptInners].sort((a:any, b:any) => this.itemSortKey(a, b));

    this.prepareEntrySelection(report); this.refreshSelectedState(report);
  }
  queueRowKey(r:any): string { return `${+r?.id || 0}:${r?.queue_group_key || 'all'}`; }
  isQueueExpanded(r:any): boolean { return this.queueExpanded.has(this.queueRowKey(r)); }
  async toggleQueueDetails(r:any) {
    const id=+r.id; if(!id) return;
    const key=this.queueRowKey(r);
    if(this.queueExpanded.has(key)) { this.queueExpanded.delete(key); return; }
    this.queueExpanded.add(key);
    if(!this.queueDetails[id]) {
      const raw = await this.runAction(async()=>window.limsApi.getReport(id), 'Unable to load report item details.');
      if(raw) this.queueDetails[id] = this.toReportVm(raw);
    }
  }
  queueDetailReport(r:any): ReportVm | null { return this.queueDetails[+r.id] || null; }
  queuePrimaryItems(r:any): any[] {
    const detail=this.queueDetailReport(r); const items=detail ? this.reportableItems(detail).filter((x:any)=>this.queueGroupMatches(x, r?.queue_group_key)) : [];
    if(this.reportStatus==='DRAFT') return items.filter((x:any)=>this.isPendingResultItem(x));
    if(this.reportStatus==='TYPED') return items.filter((x:any)=>this.isEnteredResultItem(x));
    if(this.reportStatus==='APPROVED') {
      if (this.quickReporting || String(r?.report_scope || '').toUpperCase() === 'QUICK') return items;
      return items.filter((x:any)=>this.isApprovedResultItem(x));
    }
    if(this.reportStatus==='RECHECK') return items.filter((x:any)=>this.isPendingRecheckItem(x));
    return items;
  }
  queueCompletedItems(r:any): any[] {
    const detail=this.queueDetailReport(r); const items=detail ? this.reportableItems(detail).filter((x:any)=>this.queueGroupMatches(x, r?.queue_group_key)) : [];
    if(this.reportStatus==='DRAFT') return items.filter((x:any)=>!this.isPendingResultItem(x));
    return [];
  }


  primaryApprovedReportId(r:any): number {
    const ids = Array.isArray(r?._approved_report_ids) ? r._approved_report_ids : [];
    return +(ids[0] || r?.id || 0);
  }

  queueBillKey(r:any): string { return `${String(r?.bill_no || '').trim()}|${String(r?.patient_no || r?.patient_id || '').trim() || String(r?.patient_name || '').trim()}`; }
  waitingApprovalRows(): any[] { return (this.reports() || []).filter((r:any)=>(+r.entered_count || 0) > 0 && this.normalizeStatus(r.status) !== 'APPROVED' && (+r.recheck_count || 0) === 0 && this.inDateRange(r)); }
  waitingApprovalGroupedRows(): any[] {
    const groups = new Map<string, any>();
    for (const r of this.waitingApprovalRows()) {
      const key = this.queueBillKey(r);
      const enteredCount = (+r.entered_count || 0) || this.reportCompletedCount(r) || (+r.item_count || 0);
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          ...r,
          _bill_group: true,
          _bill_group_key: key,
          _bill_report_ids: [+r.id],
          _bill_report_count: 1,
          _bill_group_labels: [this.queueGroupLabel(r)].filter(Boolean),
          entered_count: enteredCount,
          item_count: enteredCount,
          total_item_count: enteredCount,
          pending_count: 0,
          status: 'TYPED'
        });
      } else {
        existing._bill_report_ids.push(+r.id);
        existing._bill_report_count += 1;
        const label = this.queueGroupLabel(r);
        if (label && !existing._bill_group_labels.includes(label)) existing._bill_group_labels.push(label);
        existing.entered_count = (+existing.entered_count || 0) + enteredCount;
        existing.item_count = (+existing.item_count || 0) + enteredCount;
        existing.total_item_count = (+existing.total_item_count || 0) + enteredCount;
        if (new Date(r.collected_at || r.created_at || 0).getTime() > new Date(existing.collected_at || existing.created_at || 0).getTime()) existing.collected_at = r.collected_at;
      }
    }
    return Array.from(groups.values());
  }

  approvedBillKey(r:any): string { return `${String(r?.bill_no || '').trim()}|${String(r?.patient_no || r?.patient_id || '').trim() || String(r?.patient_name || '').trim()}`; }
  approvedRows(): any[] {
    const rows = (this.reports() || []).filter((r: any) =>
      ((+r.approved_count || 0) > 0 || (this.normalizeStatus(r.status) === 'APPROVED' && this.reportCompletedCount(r) > 0))
      && (this.quickReporting || this.inDateRange(r))
    );
    return rows;
  }
  approvedGroupedRows(): any[] {
    const groups = new Map<string, any>();
    for (const r of this.approvedRows()) {
      const key = this.approvedBillKey(r);
      const approvedCount = (+r.approved_count || 0) || this.reportCompletedCount(r) || (+r.item_count || 0);
      const totalCount = (+r.total_item_count || 0) || (+r.item_count || 0) || approvedCount;
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          ...r,
          _approved_bill_group: true,
          _approved_group_key: key,
          _approved_report_ids: [+r.id],
          _approved_report_count: 1,
          _approved_group_labels: [this.queueGroupLabel({...r, _approved_bill_group:false})].filter(Boolean),
          approved_count: approvedCount,
          item_count: approvedCount,
          total_item_count: approvedCount,
          pending_count: 0,
          entered_count: 0,
          status: 'APPROVED'
        });
      } else {
        existing._approved_report_ids.push(+r.id);
        existing._approved_report_count += 1;
        const label = this.queueGroupLabel({...r, _approved_bill_group:false});
        if (label && !existing._approved_group_labels.includes(label)) existing._approved_group_labels.push(label);
        existing.approved_count = (+existing.approved_count || 0) + approvedCount;
        existing.item_count = (+existing.item_count || 0) + approvedCount;
        existing.total_item_count = (+existing.total_item_count || 0) + approvedCount;
        if (new Date(r.collected_at || r.created_at || 0).getTime() > new Date(existing.collected_at || existing.created_at || 0).getTime()) existing.collected_at = r.collected_at;
        if (new Date(r.bill_date || r.created_at || 0).getTime() < new Date(existing.bill_date || existing.created_at || Date.now()).getTime()) existing.bill_date = r.bill_date;
      }
    }
    return Array.from(groups.values());
  }
  pendingSummaryRowKey(r:any): string { return String(r?.id || r?.bill_id || r?.bill_no || ''); }
  visiblePendingRows(): any[] {
    const source = this.quickReporting ? this.pagedFilteredReports() : this.filteredReports();
    return this.reportStatus === 'DRAFT' ? source.filter((r:any)=>(+r?.id || 0) !== 0) : [];
  }
  private allPendingRowsForSummary(): any[] {
    return this.reportStatus === 'DRAFT' ? this.filteredReports().filter((r:any)=>(+r?.id || 0) !== 0) : [];
  }
  isPendingSummarySelected(r:any): boolean { return this.pendingSummarySelected.has(this.pendingSummaryRowKey(r)); }
  pendingSummarySelectedCount(): number {
    const visible = new Set(this.allPendingRowsForSummary().map((r:any)=>this.pendingSummaryRowKey(r)));
    return Array.from(this.pendingSummarySelected).filter(k=>visible.has(k)).length;
  }
  someVisiblePendingSelected(): boolean { return this.visiblePendingRows().some((r:any)=>this.isPendingSummarySelected(r)); }
  allVisiblePendingSelected(): boolean { const rows=this.visiblePendingRows(); return rows.length > 0 && rows.every((r:any)=>this.isPendingSummarySelected(r)); }
  togglePendingSummaryRow(r:any, checked:boolean){ const key=this.pendingSummaryRowKey(r); checked ? this.pendingSummarySelected.add(key) : this.pendingSummarySelected.delete(key); }
  toggleAllVisiblePending(checked:boolean){ for(const r of this.visiblePendingRows()){ const key=this.pendingSummaryRowKey(r); checked ? this.pendingSummarySelected.add(key) : this.pendingSummarySelected.delete(key); } }
  private pendingSummarySelectedRows(): any[] { return this.allPendingRowsForSummary().filter((r:any)=>this.isPendingSummarySelected(r)); }
  private pendingSummaryGroups(items:any[]): any[] {
    const map = new Map<string, any>();
    for (const item of (items || []).filter((x:any)=>x?.test_id)) {
      const sampleId = String(item.sample_id || item.barcode || item.specimen_id || '').trim() || 'Not generated';
      const specimen = String(item.specimen_name || item.sample_type || 'Specimen').trim() || 'Specimen';
      const collection = [item.collection_type || item.sample_type || 'Random', item.collection_time || '', item.collection_datetime || ''].filter(Boolean).join(' · ');
      const key = [sampleId, specimen, collection].join('|');
      if (!map.has(key)) map.set(key, { sampleId, specimen, collection, profiles:new Map<string,string[]>(), singles:[] as string[] });
      const group = map.get(key);
      const profile = String(item.source_profile_name || item.profile_name || item.group_name || '').trim();
      const testName = String(item.test_name || '').trim();
      if (profile) {
        if (!group.profiles.has(profile)) group.profiles.set(profile, []);
        if (testName) group.profiles.get(profile).push(testName);
      } else if (testName) group.singles.push(testName);
    }
    return Array.from(map.values()).map((g:any)=>{
      const profileText = Array.from(g.profiles.entries()).map(([name, tests]:any)=>`${name}: ${Array.from(new Set(tests)).join(', ')}`);
      const singleText = Array.from(new Set(g.singles));
      return {...g, tests:[...profileText, ...singleText].join(' | ') || '-'};
    });
  }
  async printPendingSummary(){
    const rows = this.pendingSummarySelectedRows();
    if (!rows.length) { this.showError('Select one or more pending reports.'); return; }
    const details:any[] = [];
    const loaded = await this.runAction(async()=>{
      for (const row of rows) {
        const raw = await window.limsApi.getReport(+row.id);
        details.push({ row, report: raw || row });
      }
      return true;
    }, 'Unable to load selected pending report details.');
    if (!loaded) return;
    const now = DateTimeSettingsService.nowInputValue();
    const blocks = details.map(({row, report}:any, idx:number)=>{
      const patient = this.htmlSafe(report?.patient_name || row?.patient_name || '-');
      const bill = this.htmlSafe(report?.bill_no || row?.bill_no || '-');
      const ageGender = this.htmlSafe(this.patientAgeGender(report || row));
      const refBy = this.htmlSafe(report?.consultant_name || row?.consultant_name || 'Self');
      const billDate = this.htmlSafe(this.dateOnly(report?.bill_date || row?.bill_date || row?.created_at));
      const groups = this.pendingSummaryGroups(report?.items || []);
      const sampleRows = groups.map((g:any)=>`<tr><td class="sid"><b>${this.prettySampleId(g.sampleId)}</b><small>${this.htmlSafe(g.sampleId)}</small></td><td>${this.htmlSafe(g.specimen)}</td><td>${this.htmlSafe(g.collection || '-')}</td><td>${this.htmlSafe(g.tests)}</td></tr>`).join('') || `<tr><td colspan="4" class="empty-print">No sample/test details found.</td></tr>`;
      return `<section class="bill-block"><table class="patient-table"><tr><td class="sl">${idx+1}</td><td><b>${bill}</b><small>Bill No</small></td><td><b>${patient}</b><small>Patient</small></td><td><b>${ageGender}</b><small>Age / Gender</small></td><td><b>${refBy}</b><small>Ref By</small></td><td><b>${billDate}</b><small>Bill Date</small></td></tr></table><table class="sample-table"><thead><tr><th>Sample ID</th><th>Specimen</th><th>Collection</th><th>Tests / Profiles</th></tr></thead><tbody>${sampleRows}</tbody></table></section>`;
    }).join('');
    const html=`<html><head><title>Pending Summary</title><style>@page{size:A4 portrait;margin:8mm}body{font-family:Arial,sans-serif;color:#111;margin:0;padding:0;font-size:11px}.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}.head h2{font-size:17px;margin:0}.head p{margin:2px 0 0;color:#555}.bill-block{break-inside:avoid;page-break-inside:avoid;margin:0 0 11px;border:1px solid #999;border-radius:8px;overflow:hidden}.patient-table,.sample-table{width:100%;border-collapse:collapse}.patient-table td{border-bottom:1px solid #bbb;padding:6px 7px;vertical-align:top}.patient-table .sl{width:24px;text-align:center;font-weight:900;background:#f3f4f6}.patient-table b{display:block;font-size:11px}.patient-table small{display:block;font-size:9px;color:#666;margin-top:1px}.sample-table th{background:#f3f4f6;text-align:left;border-bottom:1px solid #bbb;padding:5px 7px;font-size:11px}.sample-table td{border-top:1px solid #e5e7eb;padding:5px 7px;vertical-align:top;line-height:1.3;font-size:11px}.sample-table b{font-size:11px}.sid{width:105px}.sid small{display:block;color:#666;font-size:11px}.empty-print{text-align:center;color:#777}.foot{margin-top:8px;color:#666;font-size:11px}</style></head><body><div class="head"><div><h2>Pending Summary</h2><p>Selected pending reports with sample, specimen and test/profile details</p></div><div>${this.htmlSafe(now.slice(0,10))} ${this.htmlSafe(now.slice(11,16))}</div></div>${blocks}<div class="foot">Total bills: ${details.length}</div></body></html>`;
    await this.openGeneratedPdfFromHtml(html, 'Pending Summary', `pending-summary-${now.slice(0,10)}`, 'Unable to generate Pending Summary PDF.');
  }

  filteredReports(): any[] {
    if (this.reportStatus === 'LOG') return [];
    // Quick Reporting: search + date already applied in SQL; keep client search only for non-quick.
    if (this.quickReporting) return this.baseQueueRowsForSearch();
    const q=(this.reportSearch||'').trim().toLowerCase();
    const rows = this.baseQueueRowsForSearch();
    if(!q) return rows;
    return rows.filter((r:any)=> this.queueSearchMatches(r, q));
  }
  queueSearchPlaceholder(): string {
    switch (this.reportSearchField) {
      case 'BILL_NO': return 'Search by bill no...';
      case 'MOBILE': return 'Search by mobile no...';
      case 'PATIENT_ID': return 'Search by patient ID...';
      case 'CONSULTANT': return 'Search by referrer...';
      default: return 'Search by patient name...';
    }
  }
  onQueueSearchFieldChange(field: QueueSearchField) {
    this.reportSearchField = field || 'NAME';
    this.queueSearchActiveIndex = 0;
    this.queueSearchOpen = !!this.reportSearch.trim();
    if (this.quickReporting) {
      this.resetQueuePage();
      void this.loadReports();
    } else {
      this.ensureQueuePageInRange();
    }
  }
  queueSearchFieldLabel(): string {
    switch (this.reportSearchField) {
      case 'BILL_NO': return 'bill no';
      case 'MOBILE': return 'mobile no';
      case 'PATIENT_ID': return 'patient ID';
      case 'CONSULTANT': return 'referrer';
      default: return 'patient name';
    }
  }
  trackQueueSuggestion = (_: number, s: { value: string }) => s.value;
  openQueueSearchPopover() {
    this.queueSearchOpen = !!String(this.reportSearch || '').trim();
    this.queueSearchActiveIndex = 0;
  }
  clearQueueSearch() {
    if (this.searchReloadTimer) window.clearTimeout(this.searchReloadTimer);
    this.suppressSearchReload = true;
    this.searchExact = false;
    this.reportSearch = '';
    this.queueFilterForm.controls.search.setValue('', { emitEvent: false });
    this.queueSearchOpen = false;
    this.queueSearchActiveIndex = 0;
    this.suppressSearchReload = false;
    this.resetQueuePage();
    void this.loadReports({ search: '', searchExact: false });
  }
  onQueueSearchKeydown(event: KeyboardEvent) {
    const rows = this.queueSearchSuggestions();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.queueSearchOpen = false;
      return;
    }
    if (!this.queueSearchOpen || !rows.length) {
      if (event.key === 'ArrowDown' && String(this.reportSearch || '').trim()) {
        event.preventDefault();
        this.queueSearchOpen = true;
        this.queueSearchActiveIndex = 0;
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.queueSearchActiveIndex = Math.min(this.queueSearchActiveIndex + 1, rows.length - 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.queueSearchActiveIndex = Math.max(this.queueSearchActiveIndex - 1, 0);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const active = rows[this.queueSearchActiveIndex] || rows[0];
      if (active) this.selectQueueSearchSuggestion(active.value);
    }
  }
  selectQueueSearchSuggestion(value: string) {
    const next = String(value || '').trim();
    if (!next) return;
    if (this.searchReloadTimer) window.clearTimeout(this.searchReloadTimer);
    this.queueLoadGen += 1;
    this.suppressSearchReload = true;
    this.searchExact = true;
    this.reportSearch = next;
    this.queueFilterForm.controls.search.setValue(next, { emitEvent: false });
    this.queueSearchOpen = false;
    this.queueSearchActiveIndex = 0;
    this.resetQueuePage();
    this.suppressSearchReload = false;
    void this.loadReports({ search: next, searchExact: true });
  }
  queueRowSearchValue(r: any, field: QueueSearchField = this.reportSearchField): string {
    switch (field) {
      case 'BILL_NO': return String(r?.bill_no || r?.report_no || '').trim();
      case 'MOBILE': return String(r?.patient_mobile || r?.mobile || '').trim();
      case 'PATIENT_ID': return String(r?.patient_no || '').trim();
      case 'CONSULTANT': return String(r?.consultant_name || 'Self').trim();
      case 'NAME':
      default: return String(r?.patient_name || '').trim();
    }
  }
  queueSearchMatches(r: any, q: string = (this.reportSearch || '').trim().toLowerCase(), field: QueueSearchField = this.reportSearchField): boolean {
    if (!q) return true;
    return this.queueRowSearchValue(r, field).toLowerCase().includes(q);
  }
  logSearchMatches(l: any, q: string = (this.reportSearch || '').trim().toLowerCase(), field: QueueSearchField = this.reportSearchField): boolean {
    if (!q) return true;
    let value = '';
    switch (field) {
      case 'BILL_NO': value = String(l?.bill_no || '').trim(); break;
      case 'MOBILE': value = String(l?.patient_mobile || l?.mobile || '').trim(); break;
      case 'PATIENT_ID': value = String(l?.patient_no || '').trim(); break;
      case 'CONSULTANT': value = String(l?.consultant_name || 'Self').trim(); break;
      case 'NAME':
      default: value = String(l?.patient_name || '').trim(); break;
    }
    return value.toLowerCase().includes(q);
  }
  baseQueueRowsForSearch(): any[] {
    // Quick Reporting: DB already applied date/search/page filters.
    if (this.quickReporting) {
      return this.reportStatus === 'APPROVED'
        ? (this.reportQueueView === 'REPORT' ? this.approvedRows() : this.approvedGroupedRows())
        : (this.reports() || []).filter((r: any) => this.matchesReportTab(r));
    }
    return this.reportStatus === 'APPROVED'
      ? (this.reportQueueView === 'REPORT' ? this.approvedRows() : this.approvedGroupedRows())
      : (this.reportStatus === 'TYPED'
        ? (this.reportQueueView === 'REPORT' ? this.waitingApprovalRows() : this.waitingApprovalGroupedRows())
        : (this.reports() || []).filter((r: any) => this.matchesReportTab(r) && this.inDateRange(r)));
  }
  queueSearchSuggestions(): { value: string; label: string; meta: string }[] {
    const q = (this.reportSearch || '').trim().toLowerCase();
    if (q.length < 1) return [];
    const seen = new Set<string>();
    const out: { value: string; label: string; meta: string }[] = [];
    for (const r of this.baseQueueRowsForSearch()) {
      const value = this.queueRowSearchValue(r);
      if (!value || !value.toLowerCase().includes(q)) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const metaParts = [
        this.reportSearchField === 'BILL_NO' ? '' : String(r?.bill_no || '').trim(),
        this.reportSearchField === 'NAME' ? '' : String(r?.patient_name || '').trim(),
        this.reportSearchField === 'PATIENT_ID' ? '' : String(r?.patient_no || '').trim(),
        this.reportSearchField === 'MOBILE' ? '' : String(r?.patient_mobile || r?.mobile || '').trim(),
        this.reportSearchField === 'CONSULTANT' ? '' : String(r?.consultant_name || 'Self').trim(),
      ].filter(Boolean);
      out.push({ value, label: value, meta: metaParts.join(' · ') });
      if (out.length >= 12) break;
    }
    return out;
  }
  isRecheckReportRow(r:any): boolean {
    const scope = String(r?.report_scope || '').toUpperCase();
    const kind = String(r?.report_kind || '').toUpperCase();
    return scope === 'RECHECK' || kind === 'RECHECK' || +r?.is_recheck_report === 1;
  }
  matchesReportTab(r:any): boolean {
    const isRecheckReport = this.isRecheckReportRow(r);
    const activeRecheckCount = +r.recheck_count || 0;
    if (this.reportStatus === 'RECHECK') return activeRecheckCount > 0;
    if (isRecheckReport) return false;
    if (this.reportStatus === 'CANCELLED') return this.normalizeStatus(r.status) === 'CANCELLED';
    if (activeRecheckCount > 0) return false;
    if (this.reportStatus === 'DRAFT') return (+r.pending_count || 0) > 0;
    if (this.reportStatus === 'TYPED') return (+r.entered_count || 0) > 0 && this.normalizeStatus(r.status) !== 'APPROVED';
    if (this.reportStatus === 'APPROVED') return (+r.approved_count || 0) > 0 || (this.normalizeStatus(r.status) === 'APPROVED' && this.reportCompletedCount(r) > 0);
    return this.normalizeStatus(r.status)===this.reportStatus;
  }
  filteredReportLogs(): any[] {
    const q=(this.reportSearch||'').trim().toLowerCase();
    const rows=(this.reportLogs()||[]).filter((l:any)=>this.inDateRange(l) && this.matchesLogFilter(l));
    if(!q) return rows;
    return rows.filter((l:any)=> this.logSearchMatches(l, q));
  }
  matchesLogFilter(l:any): boolean {
    const a=String(l?.action||'').toLowerCase(); const f=this.logFilter;
    return f==='ALL' || (f==='RESULT' && (a.includes('draft') || a.includes('submit') || a.includes('approve'))) || (f==='CORRECTION' && a.includes('correction')) || (f==='RECHECK' && a.includes('recheck')) || (f==='DELIVERY' && a.includes('delivery')) || (f==='CANCEL' && (a.includes('cancel') || a.includes('reject')));
  }
  private queueFilterDateValue(r:any): any {
    return r?.bill_date || r?.billDate || r?.bill_date_time || r?.created_at || r?.createdAt || r?.updated_at;
  }

  private inputDateOnly(value:any): string {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    const dmyMatch = raw.match(/^(\d{2})[-\/](\d{2})[-\/](\d{4})/);
    if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
    return DateTimeSettingsService.toInputDateTime(value).slice(0, 10);
  }

  inDateRange(r:any): boolean {
    const d = this.inputDateOnly(this.queueFilterDateValue(r));
    if (!d) return !(this.fromDate || this.toDate);
    if (this.fromDate && d < this.fromDate) return false;
    if (this.toDate && d > this.toDate) return false;
    return true;
  }
  dateOnly(value:any): string { return DateTimeSettingsService.date(value); }
  formatDateTime(value:any): string { return DateTimeSettingsService.dateTime(value); }
  timeOnly(value:any): string { return DateTimeSettingsService.time(value, '-'); }

  reportTotalCount(r:any): number { return +r.total_item_count || +r.item_count || 0; }
  reportPendingCount(r:any): number { return +r.pending_count || 0; }
  reportCompletedCount(r:any): number { const total=this.reportTotalCount(r); const pending=this.reportPendingCount(r); const entered=+r.entered_count || 0; return Math.max(0, Math.min(total || entered, total ? total - pending : entered)); }
  progressTone(r:any): 'pending' | 'partial' | 'complete' { const total=this.reportTotalCount(r); const done=this.reportCompletedCount(r); if(total && done >= total) return 'complete'; if(done > 0) return 'partial'; return 'pending'; }
  progressDisplay(r:any): string { const tone=this.progressTone(r); if(tone==='complete') return this.reportStatus==='APPROVED' ? 'Approved' : 'Completed'; if(tone==='partial') return this.reportStatus==='TYPED' ? 'Partial waiting approval' : 'Partially entered'; return this.reportStatus==='RECHECK' ? 'Pending recheck' : this.reportStatus==='CANCELLED' ? 'Cancelled' : 'Pending'; }
  progressCountText(r:any): string { const total=this.reportTotalCount(r); const done=this.reportCompletedCount(r); return total ? `${done} of ${total} completed` : `${done} completed`; }
  reportProgressPercent(r:any): number { const total=this.reportTotalCount(r); if(!total) return 0; const pending=this.reportPendingCount(r); const completed=Math.max(0,total-pending); return Math.max(0, Math.min(100, Math.round((completed/total)*100))); }
  queueStatusIcon(r:any): string { if(this.normalizeStatus(r.status)==='CANCELLED') return '⚠'; return this.progressTone(r)==='complete' ? '✓' : '⏳'; }
  queueStatusFraction(r:any): string { const total=this.reportTotalCount(r); const pending=this.reportPendingCount(r); const done=this.reportCompletedCount(r); if(!total) return '0 / 0'; return this.progressTone(r)==='complete' ? `${total} / ${total}` : `${Math.max(0, pending)} / ${total}`; }
  patientAgeGender(r:any): string {
    const stored = String(r?.age || r?.patient_age || '').trim();
    const split = r?.age_split === true || r?.age_split === 1 || r?.age_split === '1' || r?.age_split === 'true';
    let age = '';
    if (stored && /month|day|week/i.test(stored)) {
      age = stored;
    } else if (split || (Number(r?.age_value) === 0 && stored && !/^0\s*years?$/i.test(stored))) {
      age = stored && !/^0\s*years?$/i.test(stored) ? stored : '';
      if (!age && r?.dob) {
        const dob = new Date(String(r.dob).slice(0, 10) + 'T00:00:00');
        const today = new Date();
        if (!Number.isNaN(dob.getTime()) && dob <= today) {
          let y = today.getFullYear() - dob.getFullYear();
          let m = today.getMonth() - dob.getMonth();
          let d = today.getDate() - dob.getDate();
          if (d < 0) { m--; d += new Date(today.getFullYear(), today.getMonth(), 0).getDate(); }
          if (m < 0) { y--; m += 12; }
          const bits: string[] = [];
          if (y > 0) bits.push(`${y} ${y === 1 ? 'year' : 'years'}`);
          if (m > 0) bits.push(`${m} ${m === 1 ? 'month' : 'months'}`);
          if (d > 0) bits.push(`${d} ${d === 1 ? 'day' : 'days'}`);
          age = bits.join(' ') || '0 years';
        }
      }
    }
    if (!age) {
      const value = r?.age_value;
      const unit = String(r?.age_unit || '').toUpperCase();
      if (value !== '' && value !== undefined && value !== null && Number.isFinite(+value)) {
        const n = +value;
        if (!(n === 0 && stored && !/^0\s*years?$/i.test(stored))) {
          const label = unit === 'MONTHS' ? (n === 1 ? 'month' : 'months')
            : unit === 'WEEKS' ? (n === 1 ? 'week' : 'weeks')
            : unit === 'DAYS' ? (n === 1 ? 'day' : 'days')
            : (n === 1 ? 'year' : 'years');
          age = `${n} ${label}`;
        } else {
          age = stored;
        }
      } else {
        age = stored;
      }
    }
    const gender = String(r?.gender || r?.patient_gender || '').trim();
    const agePart = age ? age.replace(/years?/i, 'Y').replace(/weeks?/i, 'W').replace(/months?/i, 'M').replace(/days?/i, 'D') : '-';
    const genderPart = gender || '-';
    return `${agePart} / ${genderPart}`;
  }

  sampleIdLabel(item:any): string {
    return String(item?.specimen_id || item?.sample_id || item?.barcode || '').trim();
  }
  isEntryLocked(r:any): boolean { if (this.quickReporting) return false; return !!r?.entry_locked || (+r?.ready_for_entry_count || 0) <= 0; }
  itemCountForQueue(r:any): number { const total=+r.item_count || 0; if(this.reportStatus==='DRAFT') return (+r.pending_count || 0); if(this.reportStatus==='TYPED') return (+r.entered_count || 0); if(this.reportStatus==='RECHECK') return (+r.recheck_count || 0); if(this.reportStatus==='APPROVED') return (+r.approved_count || 0) || total; return total; }
  queueItemLabel(r:any): string { const n=this.itemCountForQueue(r); if(this.reportStatus==='DRAFT') return n === 1 ? 'pending test' : 'pending tests'; if(this.reportStatus==='TYPED') return n === 1 ? 'waiting item' : 'waiting items'; return n === 1 ? 'item' : 'items'; }
  reportCountByStatus(status:ReportQueueStatus): number {
    if (status === 'LOG') return this.reportLogCount();
    if (this.quickReporting) {
      if (status === 'DRAFT') return Math.max(0, +this.queueCounts.DRAFT || 0);
      if (status === 'APPROVED') return Math.max(0, +this.queueCounts.APPROVED || 0);
      return 0;
    }
    if (status === 'RECHECK') return (this.reports() || []).filter((r:any)=>(+r.recheck_count || 0) > 0 && this.inDateRange(r)).length;
    if (status === 'CANCELLED') return (this.reports() || []).filter((r:any)=>!this.isRecheckReportRow(r) && this.normalizeStatus(r.status)==='CANCELLED' && this.inDateRange(r)).length;
    if (status === 'DRAFT') return (this.reports() || []).filter((r:any)=>!this.isRecheckReportRow(r) && (+r.pending_count || 0) > 0 && (+r.recheck_count || 0) === 0 && this.inDateRange(r)).length;
    if (status === 'TYPED') return this.waitingApprovalGroupedRows().length;
    if (status === 'APPROVED') return this.approvedGroupedRows().length;
    return (this.reports() || []).filter((r:any)=>!this.isRecheckReportRow(r) && this.normalizeStatus(r.status)===status && (+r.recheck_count || 0) === 0 && this.inDateRange(r)).length;
  }
  reportLogCount(): number { return (this.reportLogs() || []).length; }
  activeQueueTitle(): string { if (this.quickReporting) return this.reportStatus === 'APPROVED' ? 'Finished Reports' : 'Pending Reports'; return this.reportStatus === 'LOG' ? 'Reporting log' : this.reportStatus === 'RECHECK' ? 'Pending Rechecks' : this.reportStatus === 'CANCELLED' ? 'Cancelled Reports' : this.reportStatus === 'TYPED' ? 'Results Entered / Waiting Approval' : this.reportStatus === 'APPROVED' ? 'Approved' : 'Pending Results'; }
  normalizeStatus(status:any): ReportQueueStatus { const s=String(status || 'DRAFT').toUpperCase(); return s.includes('CANCEL') ? 'CANCELLED' : s==='APPROVED' ? 'APPROVED' : s==='TYPED' || s==='ENTERED' || s==='WAITING_APPROVAL' ? 'TYPED' : 'DRAFT'; }
  statusDisplay(status:string): string { const s=this.normalizeStatus(status); if (this.quickReporting) return s==='APPROVED' ? 'Finished' : 'Pending'; return s==='CANCELLED' ? 'Cancelled' : s==='TYPED' ? 'Waiting Approval' : s==='APPROVED' ? 'Approved' : 'Pending Results'; }
  queueActionLabel(status:string): string { const s=this.normalizeStatus(status); return s==='TYPED' ? 'Verify / Approve' : s==='APPROVED' ? 'View' : 'Enter Results'; }
  workspaceTitle(): string { return this.recheckEntryMode ? 'Enter recheck result' : this.workspaceMode()==='APPROVED' ? 'Approved report' : this.workspaceMode()==='APPROVE' ? 'Verify / Approve' : 'Enter results'; }
  workspaceStatusTitle(): string { return this.recheckEntryMode ? 'Pending recheck' : this.workspaceMode()==='APPROVED' ? 'Approved report' : this.workspaceMode()==='APPROVE' ? 'Verify / Approve' : 'Result entry'; }
  workspaceStatusText(report:ReportVm): string { if (this.quickReporting && this.workspaceMode()==='ENTRY') return `${report.selectedCount} selected · save as one finished report`; if (this.quickReporting && this.workspaceMode()==='APPROVED') return 'Finished · print/export with or without background, edit, or delete.'; if(this.recheckEntryMode) return `${report.selectedCount} recheck item(s) selected · enter recheck values and submit back for approval`; if(this.workspaceMode()==='ENTRY') return `${report.selectedCount} selected · save draft or submit for approval`; if(this.workspaceMode()==='APPROVE') return `${report.completionPercent}% completed · view PDF, edit, or verify & approve`; return 'Approved · view, PDF export, print, email, SMS, or use correction flow for changes.'; }
  deliverySummary(r:any): string { const parts:string[]=[]; if(r?.pdf_exported_at) parts.push('PDF exported'); if(r?.printed_at) parts.push('Printed'); if(r?.emailed_at) parts.push('Email sent/opened'); if(r?.smsed_at) parts.push('SMS sent/opened'); return parts.length ? 'Delivery status: ' + parts.join(' · ') : 'Delivery status: not exported, printed, emailed, or SMS shared yet.'; }
  sectionSelectedCount(section: ReportSection): number { return (section.items || []).filter((x:any)=>!this.isInnerHeading(x) && x.selected_for_entry === true).length; }
  sectionAllSelected(section: ReportSection): boolean {
    const items = (section.items || []).filter((x:any)=>!this.isInnerHeading(x));
    return !!items.length && items.every((x:any)=>x.selected_for_entry === true);
  }
  sectionPartiallySelected(section: ReportSection): boolean {
    const items = (section.items || []).filter((x:any)=>!this.isInnerHeading(x));
    const selected = items.filter((x:any)=>x.selected_for_entry === true).length;
    return selected > 0 && selected < items.length;
  }
  toggleSectionSelection(report:ReportVm, section:ReportSection, checked:boolean) {
    (section.items || []).forEach((x:any)=>{ if (!this.isInnerHeading(x)) x.selected_for_entry = checked; });
    this.refreshSelectedState(report);
  }
  allEntrySelected(report:ReportVm): boolean { return !!report.safeItems.length && report.safeItems.every((x:any)=>x.selected_for_entry !== false); }
  toggleEntrySelection(report:ReportVm, checked:boolean) { report.safeItems.forEach((x:any)=>x.selected_for_entry=checked); this.refreshSelectedState(report); }
  truthy(v:any): boolean { return v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true'; }
  trackReport = (_i:number,r:any) => { if (this.quickReporting) return r?._approved_group_key ? `quick-approved:${r._approved_group_key}` : `quick:${r?.id}:${r?.status || ''}`; return r?._bill_group_key ? `waiting:${r._bill_group_key}` : (r?._approved_group_key ? `approved:${r._approved_group_key}` : `${r.id}:${r.queue_group_key || 'all'}:${r.status || ''}`); };
  trackLog(_i:number,l:any){ return l.id || _i; }
  trackSection(_i:number,s:ReportSection){ return s.key; }
  trackDepartmentBlock(_i:number,b:ReportDepartmentBlock){ return b.key; }
  trackItem(_i:number,x:any){ return x._key || x.id || _i; }
}
