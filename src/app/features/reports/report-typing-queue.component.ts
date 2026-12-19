import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { OverlayModule } from '@angular/cdk/overlay';
import { DATE_RANGE_FILTER_STYLES } from '../../shared/date-range-filters';
import { RecordStampComponent } from '../../shared/record-stamp.component';
import { NeedDirective } from '../../shared/login.service';

@Component({
  selector: 'app-report-typing-queue',
  standalone: true,
  imports: [CommonModule, RecordStampComponent, NeedDirective, FormsModule, ReactiveFormsModule, MatMenuModule, OverlayModule],
  template: `
        <div class="report-fixed-head">
          <div class="report-tabs">
            <button type="button" [class.active]="page.reportStatus==='DRAFT'" (click)="page.setReportStatus('DRAFT')"><span>Pending Results</span><b>{{page.reportCountByStatus('DRAFT')}}</b></button>
            <button type="button" *ngIf="!page.quickReporting" [class.active]="page.reportStatus==='TYPED'" (click)="page.setReportStatus('TYPED')"><span>Waiting Approval</span><b>{{page.reportCountByStatus('TYPED')}}</b></button>
            <!-- Pending Rechecks is intentionally hidden from Reporting. Recheck workflow stays internal/action-based. -->
            <button type="button" [class.active]="page.reportStatus==='APPROVED'" (click)="page.setReportStatus('APPROVED')"><span>{{page.quickReporting ? 'Finished' : 'Approved'}}</span><b>{{page.reportCountByStatus('APPROVED')}}</b></button>
            <button type="button" *ngIf="!page.quickReporting" [class.active]="page.reportStatus==='CANCELLED'" (click)="page.setReportStatus('CANCELLED')"><span>Cancelled</span><b>{{page.reportCountByStatus('CANCELLED')}}</b></button>
            <button type="button" *ngIf="!page.quickReporting" [class.active]="page.reportStatus==='LOG'" (click)="page.setReportStatus('LOG')"><span>Report log</span><b>{{page.reportLogCount()}}</b></button>
          </div>
        </div>

        <div class="report-content">
          <div class="master-card list-card">
            <div class="section-title">
              <div><h3>{{page.activeQueueTitle()}}</h3></div>
              <div class="head-actions"><button class="btn ghost small" type="button" (click)="page.reload()" [disabled]="page.busy()">↻ Refresh</button></div>
            </div>
            <div class="filter-row">
              <div class="queue-search-bar">
                <select class="queue-search-field" [ngModel]="page.reportSearchField" (ngModelChange)="page.onQueueSearchFieldChange($event)" aria-label="Search by">
                  <option *ngFor="let opt of page.queueSearchFieldOptions" [ngValue]="opt.value">{{ opt.label }}</option>
                </select>
                <div class="queue-search-box" id="reportQueueSearchArea">
                  <div class="queue-search-input-shell">
                    <input
                      #queueSearchInput
                      class="queue-search-input"
                      [placeholder]="page.queueSearchPlaceholder()"
                      [formControl]="page.queueFilterForm.controls.search"
                      (focus)="page.openQueueSearchPopover()"
                      (keydown)="page.onQueueSearchKeydown($event)"
                      autocomplete="off">
                    <button
                      type="button"
                      class="queue-search-clear"
                      *ngIf="page.reportSearch"
                      aria-label="Clear search"
                      (mousedown)="$event.preventDefault()"
                      (click)="page.clearQueueSearch()">×</button>
                  </div>

                  <div
                    class="queue-search-popover"
                    *ngIf="page.queueSearchOpen && page.reportSearch.trim()"
                    (mousedown)="$event.preventDefault()">
                    <div class="queue-search-popover-head">
                      <span>{{ page.queueSearchSuggestions().length }} result{{ page.queueSearchSuggestions().length === 1 ? '' : 's' }} for <b>"{{ page.reportSearch.trim() }}"</b></span>
                      <span>Use ↑ ↓ and Enter</span>
                    </div>
                    <div class="queue-search-results" *ngIf="page.queueSearchSuggestions().length; else noQueueSearchMatches">
                      <button
                        type="button"
                        class="queue-search-result-row"
                        *ngFor="let s of page.queueSearchSuggestions(); let i = index; trackBy: page.trackQueueSuggestion"
                        [class.active]="i === page.queueSearchActiveIndex"
                        (click)="page.selectQueueSearchSuggestion(s.value)"
                        (mouseenter)="page.queueSearchActiveIndex = i">
                        <b>{{ s.label }}</b>
                        <small *ngIf="s.meta">{{ s.meta }}</small>
                      </button>
                    </div>
                    <ng-template #noQueueSearchMatches>
                      <div class="queue-search-empty">
                        <b>No matching {{ page.queueSearchFieldLabel() }}</b>
                        <span>Try another spelling, or clear search to browse by date.</span>
                      </div>
                    </ng-template>
                  </div>
                </div>
              </div>
              <div class="date-range-filters" aria-label="Report date filters">
                <label class="date-field"><input type="date" [formControl]="page.queueFilterForm.controls.fromDate" (click)="page.openDatePicker($event)" (keydown.enter)="page.openDatePicker($event)"></label>
                <span class="range-arrow">→</span>
                <label class="date-field"><input type="date" [formControl]="page.queueFilterForm.controls.toDate" (click)="page.openDatePicker($event)" (keydown.enter)="page.openDatePicker($event)"></label>
                <button type="button" [class.active]="page.isQueueTodayRange" (click)="page.setQueueDatePreset('today')">Today</button>
                <button type="button" [class.active]="page.isQueuePreviousDayRange" (click)="page.setQueueDatePreset('previousDay')">Previous Day</button>
                <button type="button" [class.active]="page.isQueueCurrentMonthRange" (click)="page.setQueueDatePreset('currentMonth')">Current Month</button>
                <button type="button" [class.active]="page.isQueueLastMonthRange" (click)="page.setQueueDatePreset('lastMonth')">Last Month</button>
                <button type="button" [class.active]="page.isQueueThirtyDayRange" (click)="page.setQueueDatePreset('thirtyDays')">30 Days</button>
                <button type="button" [class.active]="page.isQueueCurrentYearRange" (click)="page.setQueueDatePreset('currentYear')">Current Year</button>
                <button type="button" [class.active]="page.isQueueLastYearRange" (click)="page.setQueueDatePreset('lastYear')">Last Year</button>
              </div>
              <p class="date-range-error" *ngIf="page.queueDateError">{{page.queueDateError}}</p>
            </div>
            <div class="pending-summary-toolbar" *ngIf="page.reportStatus==='DRAFT' && page.filteredReports().length">
              <label class="plain-check pending-master-check">
                <input type="checkbox" [checked]="page.allVisiblePendingSelected()" [indeterminate]="page.someVisiblePendingSelected() && !page.allVisiblePendingSelected()" (change)="page.toggleAllVisiblePending($any($event.target).checked)">
                <span>Select pending</span>
              </label>
              <span class="pending-selected-count">{{page.pendingSummarySelectedCount()}} selected</span>
              <button class="btn primary small" type="button" *ngIf="page.pendingSummarySelectedCount() > 0" (click)="page.printPendingSummary()" [disabled]="page.busy()">Pending Summary</button>
              <button class="btn ghost small" type="button" *ngIf="page.pendingSummarySelectedCount() > 0" (click)="page.printBulkQuickBarcodeSelected()" [disabled]="page.busy()">Print Barcodes</button>
            </div>
            <div class="queue-view-toggle" *ngIf="page.canGroupReportQueue()">
              <button type="button" [class.active]="page.reportQueueView==='BILL'" (click)="page.setReportQueueView('BILL')">Group by bill</button>
              <button type="button" [class.active]="page.reportQueueView==='REPORT'" (click)="page.setReportQueueView('REPORT')">Group by report</button>
              <span>{{page.quickReporting ? (page.reportQueueView==='BILL' ? 'Finished reports are grouped bill-wise for review and printing.' : 'Each finished report is shown separately.') : (page.reportQueueView==='BILL' ? 'Bill view is for review/printing. Reject is hidden here.' : 'Report view is for approve/reject workflow actions.')}}</span>
            </div>
            <div class="log-type-filter" *ngIf="page.reportStatus==='LOG'">
              <button type="button" [class.active]="page.logFilter==='ALL'" (click)="page.logFilter='ALL'">All</button>
              <button type="button" [class.active]="page.logFilter==='RESULT'" (click)="page.logFilter='RESULT'">Result</button>
              <button type="button" [class.active]="page.logFilter==='CORRECTION'" (click)="page.logFilter='CORRECTION'">Correction</button>
              <button type="button" [class.active]="page.logFilter==='RECHECK'" (click)="page.logFilter='RECHECK'">Recheck</button>
              <button type="button" [class.active]="page.logFilter==='DELIVERY'" (click)="page.logFilter='DELIVERY'">Delivery</button>
              <button type="button" [class.active]="page.logFilter==='CANCEL'" (click)="page.logFilter='CANCEL'">Cancel</button>
            </div>
            <ng-container *ngIf="page.reportStatus==='LOG'; else reportQueueTable">
              <table class="master-table">
                <thead><tr><th>Date / time</th><th>Bill</th><th>Patient</th><th>Activity</th><th>Status</th></tr></thead>
                <tbody>
                  <tr *ngFor="let l of page.filteredReportLogs(); trackBy: page.trackLog">
                    <td><b>{{page.formatDateTime(l.created_at)}}</b><small>{{page.dateOnly(l.created_at)}}</small></td>
                    <td><b>{{l.bill_no || '-'}}</b><small>{{l.details_label || l.details || ''}}</small></td>
                    <td><b>{{l.patient_name || '-'}}</b><small>{{l.patient_mobile || ''}}</small></td>
                    <td><span class="status-pill">{{l.action_label || l.action}}</span></td>
                    <td><span class="status-pill" [class.typed]="l.status==='TYPED'" [class.approved]="l.status==='APPROVED'">{{l.status ? page.statusDisplay(l.status) : '-'}}</span></td>
                  </tr>
                </tbody>
              </table>
              <div class="empty" *ngIf="!page.filteredReportLogs().length">No reporting log found.</div>
            </ng-container>
            <ng-template #reportQueueTable>
              <div class="queue-fetch-banner" *ngIf="page.queueLoading()" aria-live="polite">
                <span class="queue-fetch-spinner" aria-hidden="true"></span>
                <b>Loading reports…</b>
                <small>Fetching from database with current filters</small>
              </div>
              <div class="report-queue-scroll" [class.is-loading]="page.queueLoading()">
              <table class="master-table report-queue-table">
                <colgroup>
                  <col class="rq-select-col">
                  <col class="rq-bill-col">
                  <col class="rq-patient-col">
                  <col class="rq-date-col">
                  <col class="rq-action-col">
                  <col class="rq-expand-col">
                </colgroup>
                <thead><tr><th class="select-col"></th><th>Bill</th><th>Patient</th><th>Date</th><th>Action</th><th class="expand-head"></th></tr></thead>
                <tbody>
                  <ng-container *ngFor="let r of page.pagedFilteredReports(); trackBy: page.trackReport">
                    <tr class="report-queue-row" [class.report-pending-colors]="page.reportStatus==='DRAFT'" [class.pending-selected]="page.isPendingSummarySelected(r)">
                      <td class="select-col pending-select-cell">
                        <input *ngIf="page.reportStatus==='DRAFT'" type="checkbox" [checked]="page.isPendingSummarySelected(r)" (click)="$event.stopPropagation()" (change)="page.togglePendingSummaryRow(r, $any($event.target).checked)">
                      </td>
                      <td class="bill-status-cell">
                        <div class="bill-status-line" [class.complete]="page.progressTone(r)==='complete'" [class.pending]="page.progressTone(r)!=='complete'">
                          <span class="queue-status-icon queue-progress-ring" [style.--pct]="page.reportProgressPercent(r)"><b>{{page.queueStatusFraction(r)}}</b></span>
                          <b class="bill-no-inline">{{r.bill_no}}</b>
                        </div>
                        <small class="queue-group-line">{{page.queueGroupLabel(r)}}</small>
                        <app-record-stamp [type]="page.quickReporting ? 'quick_report' : 'report'" [recordId]="page.reportStatus==='APPROVED' ? page.primaryApprovedReportId(r) : r.id" [name]="'Report · ' + r.bill_no + ' · ' + (r.patient_name || '')"></app-record-stamp>
                      </td>
                      <td class="patient-summary-cell">
                        <b>{{r.patient_name || 'Unknown'}} · {{page.patientAgeGender(r)}}</b>
                        <small>{{r.patient_no || '-'}}</small>
                        <small>{{r.consultant_name || 'Self'}}</small>
                      </td>
                      <td class="date-stack-cell">
                        <div><b>Ordered</b><span>{{page.dateOnly(r.bill_date || r.created_at)}} {{page.timeOnly(r.bill_date || r.created_at)}}</span></div>
                        <div><b>{{page.quickReporting ? (page.reportStatus==='APPROVED' ? 'Saved' : 'Pending') : 'Collected'}}</b><span>{{page.quickReporting ? (page.dateOnly(r.updated_at || r.created_at || r.bill_date) + ' ' + page.timeOnly(r.updated_at || r.created_at || r.bill_date)) : (page.dateOnly(r.collected_at) + ' ' + page.timeOnly(r.collected_at))}}</span></div>
                      </td>
                      <td class="action-cell">
                        <div class="queue-actions compact-actions">
                          <button appNeed="reports:edit" class="icon-action primary" *ngIf="page.reportStatus==='DRAFT' && !page.isEntryLocked(r)" type="button" (click)="page.openReport(r, 'DRAFT')" [disabled]="page.busy() || page.itemCountForQueue(r)===0" title="Enter Results" aria-label="Enter Results">📝</button>
                          <ng-container *ngIf="page.quickReporting && page.reportStatus==='DRAFT'">
                            <button class="icon-action more-dot quick-barcode-more" type="button" title="Barcode actions" aria-label="Barcode actions" [matMenuTriggerFor]="quickBarcodeActionsMenu" [disabled]="page.busy() || page.itemCountForQueue(r)===0">⋮</button>
                            <mat-menu #quickBarcodeActionsMenu="matMenu" class="lims-action-mat-menu quick-barcode-action-menu" xPosition="before" yPosition="below" [overlapTrigger]="false">
                              <div class="quick-menu-status" (click)="$event.stopPropagation()">
                                <span class="status-pill quick-barcode-pill" [class.approved]="page.quickBarcodeStatus(r)==='GENERATED'" [class.typed]="page.quickBarcodeStatus(r)==='PARTIAL'">{{page.quickBarcodeLabel(r)}}</span>
                              </div>
                              <button mat-menu-item type="button" (click)="page.openQuickBarcode(r, 'GENERATE')" [disabled]="page.busy() || page.itemCountForQueue(r)===0 || page.quickBarcodeStatus(r)==='GENERATED'">
                                <span>▦</span>
                                Generate Barcode
                              </button>
                              <button mat-menu-item type="button" (click)="page.printQuickBarcodeForBill(r)" *ngIf="page.quickBarcodeHasGenerated(r)" [disabled]="page.busy()">
                                <span>⎙</span>
                                Print Barcode
                              </button>
                              <button mat-menu-item type="button" (click)="page.openQuickBarcode(r, 'RESET')" [disabled]="page.busy() || page.itemCountForQueue(r)===0 || page.quickBarcodeStatus(r)==='PENDING'">
                                <span>↺</span>
                                Reset Barcode
                              </button>
                            </mat-menu>
                          </ng-container>
                          <button appNeed="reports:delete" class="icon-action danger" *ngIf="page.reportStatus==='DRAFT' && !page.quickReporting" type="button" (click)="page.removePendingReportFromQueue(r.id)" [disabled]="page.busy()" title="Remove untouched pending report" aria-label="Remove pending report">🗑</button>
                          <span class="status-pill muted-action-pill" *ngIf="page.reportStatus==='DRAFT' && !page.quickReporting && page.isEntryLocked(r)" title="Result entry opens only after Collection receives the outsource result.">Awaiting result</span>
                          <button class="icon-action primary" *ngIf="page.reportStatus==='RECHECK' && !page.isRecheckEntryLocked(r)" type="button" (click)="page.openReport(r, 'RECHECK')" [disabled]="page.busy() || page.itemCountForQueue(r)===0" title="Enter Recheck Result" aria-label="Enter Recheck Result">↻</button><span class="status-pill muted-action-pill" *ngIf="page.reportStatus==='RECHECK' && page.isRecheckEntryLocked(r)" title="Outsource recheck can be typed only after dispatch and vendor result receive.">Awaiting outsource result</span>
                          <button class="icon-action danger" *ngIf="page.reportStatus==='RECHECK'" type="button" (click)="page.rejectRecheckFromQueue(r.id)" [disabled]="page.busy() || page.itemCountForQueue(r)===0" title="Reject recheck / restore to report pending" aria-label="Reject recheck">✕</button>
                          <ng-container *ngIf="page.reportStatus==='TYPED' && !page.isBillGroupedQueueRow(r)">
                            <button class="icon-action secondary" type="button" (click)="page.viewPdfFromQueue(r.id)" [disabled]="page.busy() || page.itemCountForQueue(r)===0" title="View" aria-label="View">👁</button>
                            <button class="icon-action" type="button" (click)="page.openReport(r, 'DRAFT')" [disabled]="page.busy() || page.itemCountForQueue(r)===0" title="Edit Results" aria-label="Edit Results">✎</button>
                            <button appNeed="reports:approve" class="icon-action primary" type="button" (click)="page.openReport(r, 'TYPED')" [disabled]="page.busy() || page.itemCountForQueue(r)===0" title="Verify / Approve" aria-label="Verify / Approve">✓</button>
                            <button appNeed="reports:sendBack" class="icon-action danger" type="button" (click)="page.startRejectFromQueue(r.id)" [disabled]="page.busy()" title="Reject" aria-label="Reject">✕</button>
                          </ng-container>
                          <span class="status-pill muted-action-pill" *ngIf="page.reportStatus==='TYPED' && page.isBillGroupedQueueRow(r)" title="Switch to Group by report to approve or reject one exact report.">Use report view</span>
                          <ng-container *ngIf="page.reportStatus==='APPROVED'">
                            <div class="quick-finished-actions" *ngIf="page.quickReporting; else normalApprovedMenu">
                              <ng-container *ngIf="page.reportQueueView==='BILL'; else reportFinishedActions">
                                <button class="quick-action-logo" type="button" [matMenuTriggerFor]="quickBillFinishedActions" [disabled]="page.busy()" title="Report actions" aria-label="Open report actions">
                                  <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M7.1 3.6 3.6 7.1a1.25 1.25 0 0 0 0 1.8l3.5 3.5a1.25 1.25 0 0 0 1.8 0l3.5-3.5a1.25 1.25 0 0 0 0-1.8L8.9 3.6a1.25 1.25 0 0 0-1.8 0Z"/>
                                    <path d="m15.1 11.6-3.5 3.5a1.25 1.25 0 0 0 0 1.8l3.5 3.5a1.25 1.25 0 0 0 1.8 0l3.5-3.5a1.25 1.25 0 0 0 0-1.8l-3.5-3.5a1.25 1.25 0 0 0-1.8 0Z"/>
                                    <circle cx="16.6" cy="6.7" r="2.1"/>
                                    <circle cx="7.3" cy="17.1" r="1.65"/>
                                  </svg>
                                  <span class="quick-action-logo-dot"></span>
                                </button>
                                <mat-menu #quickBillFinishedActions="matMenu" class="lims-action-mat-menu quick-output-actions-menu" xPosition="before" yPosition="below" [overlapTrigger]="false">
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'PRINT')"><span>⎙</span>Print</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'PDF')"><span>⇩</span>Export</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'EMAIL')" [disabled]="page.busy()"><span>✉</span>Email</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'WHATSAPP')" [disabled]="page.busy()"><span>☏</span>WhatsApp</button>
                                  <button mat-menu-item type="button" appNeed="reports:delete" class="danger-menu-item" (click)="page.quickDeleteFinishedGroup(r)"><span>🗑</span>Delete</button>
                                </mat-menu>
                              </ng-container>
                              <ng-template #reportFinishedActions>
                                <button class="quick-action-logo" type="button" [matMenuTriggerFor]="quickReportFinishedActions" [disabled]="page.busy()" title="Report actions" aria-label="Open report actions">
                                  <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M7.1 3.6 3.6 7.1a1.25 1.25 0 0 0 0 1.8l3.5 3.5a1.25 1.25 0 0 0 1.8 0l3.5-3.5a1.25 1.25 0 0 0 0-1.8L8.9 3.6a1.25 1.25 0 0 0-1.8 0Z"/>
                                    <path d="m15.1 11.6-3.5 3.5a1.25 1.25 0 0 0 0 1.8l3.5 3.5a1.25 1.25 0 0 0 1.8 0l3.5-3.5a1.25 1.25 0 0 0 0-1.8l-3.5-3.5a1.25 1.25 0 0 0-1.8 0Z"/>
                                    <circle cx="16.6" cy="6.7" r="2.1"/>
                                    <circle cx="7.3" cy="17.1" r="1.65"/>
                                  </svg>
                                  <span class="quick-action-logo-dot"></span>
                                </button>
                                <mat-menu #quickReportFinishedActions="matMenu" class="lims-action-mat-menu quick-output-actions-menu" xPosition="before" yPosition="below" [overlapTrigger]="false">
                                  <button mat-menu-item type="button" (click)="page.openFinishedReportForEdit(page.primaryApprovedReportId(r))"><span>✎</span>Edit</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'PRINT')"><span>⎙</span>Print</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'PDF')"><span>⇩</span>Export</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'EMAIL')" [disabled]="page.busy()"><span>✉</span>Email</button>
                                  <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'WHATSAPP')" [disabled]="page.busy()"><span>☏</span>WhatsApp</button>
                                  <button mat-menu-item type="button" appNeed="reports:delete" class="danger-menu-item" (click)="page.quickDeleteFinishedGroup(r)"><span>🗑</span>Delete</button>
                                </mat-menu>
                              </ng-template>
                            </div>
                            <ng-template #normalApprovedMenu>
                              <button class="icon-action more-dot" type="button" title="Actions" aria-label="Approved report actions" [matMenuTriggerFor]="approvedReportActionsMenu">⋮</button>
                              <mat-menu #approvedReportActionsMenu="matMenu" class="lims-action-mat-menu" xPosition="before" yPosition="below" [overlapTrigger]="false">
                                <button mat-menu-item *ngIf="!page.isBillGroupedQueueRow(r)" type="button" appNeed="reports:sendBack" class="danger-menu-item" (click)="page.startCorrectionFromQueue(page.primaryApprovedReportId(r))" [disabled]="page.busy()"><span>✕</span>Reject report</button>
                                <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'VIEW')" [disabled]="page.busy()"><span>👁</span>View report</button>
                                <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'PDF')" [disabled]="page.busy()"><span>PDF</span>Export PDF</button>
                                <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'PRINT')" [disabled]="page.busy()"><span>⎙</span>Print</button>
                                <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'EMAIL')" [disabled]="page.busy()"><span>✉</span>Email</button>
                                <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'WHATSAPP')" [disabled]="page.busy()"><span>☏</span>WhatsApp</button>
                                <button mat-menu-item type="button" (click)="page.startApprovedAction(page.primaryApprovedReportId(r), 'SMS')" [disabled]="page.busy()"><span>☏</span>SMS</button>
                              </mat-menu>
                            </ng-template>
                          </ng-container>
                        </div>
                      </td>
                      <td class="expand-cell"><button class="queue-expand-btn" type="button" (click)="page.toggleQueueDetails(r)" [disabled]="page.busy()" [attr.aria-label]="page.isQueueExpanded(r) ? 'Collapse report details' : 'Expand report details'">{{page.isQueueExpanded(r) ? '⌃' : '⌄'}}</button></td>
                    </tr>
                    <tr *ngIf="page.isQueueExpanded(r)" class="queue-detail-row">
                      <td colspan="6">
                        <div class="queue-detail-panel">
                          <div class="queue-detail-block">
                            <h4>{{page.reportStatus==='DRAFT' ? 'Pending tests' : page.reportStatus==='TYPED' ? 'Waiting approval tests' : page.reportStatus==='APPROVED' ? 'Approved tests' : 'Queue tests'}}</h4>
                            <div class="mini-list" *ngIf="page.queuePrimaryItems(r).length; else noPrimaryQueueItems">
                              <span *ngFor="let item of page.queuePrimaryItems(r)"><b>{{item.test_name}}</b><small *ngIf="page.sampleIdLabel(item)">Sample: {{page.sampleIdLabel(item)}}</small><small *ngIf="page.quickReporting && item.collection_type">{{item.collection_type}} <ng-container *ngIf="item.collection_datetime">· {{item.collection_datetime}}</ng-container></small></span>
                            </div>
                            <ng-template #noPrimaryQueueItems><p>No tests in this queue.</p></ng-template>
                          </div>
                          <div class="queue-detail-block" *ngIf="page.queueCompletedItems(r).length">
                            <h4>Already completed</h4>
                            <div class="mini-list muted"><span *ngFor="let item of page.queueCompletedItems(r)"><b>{{item.test_name}}</b><small *ngIf="page.sampleIdLabel(item)">Sample: {{page.sampleIdLabel(item)}} · {{page.resultStatusLabel(item)}}</small><small *ngIf="!page.sampleIdLabel(item)">{{page.resultStatusLabel(item)}}</small></span></div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </ng-container>
                </tbody>
              </table>
              </div>
              <div class="queue-pager" *ngIf="page.quickReporting && page.queueTotal">
                <span>Showing {{page.queuePageStart()}}–{{page.queuePageEnd()}} of {{page.queueTotal}}</span>
                <div class="pager">
                  <label>Rows
                    <select [value]="page.queuePageSize" (change)="page.setQueuePageSize(+$any($event.target).value)">
                      <option [value]="10">10</option>
                      <option [value]="25">25</option>
                      <option [value]="50">50</option>
                      <option [value]="100">100</option>
                    </select>
                  </label>
                  <button type="button" title="First page" aria-label="First page" (click)="page.setQueuePage(1)" [disabled]="page.queuePage <= 1">«</button>
                  <button type="button" title="Previous page" aria-label="Previous page" (click)="page.setQueuePage(page.queuePage - 1)" [disabled]="page.queuePage <= 1">‹</button>
                  <b>{{page.queuePage}} / {{page.queueTotalPages()}}</b>
                  <button type="button" title="Next page" aria-label="Next page" (click)="page.setQueuePage(page.queuePage + 1)" [disabled]="page.queuePage >= page.queueTotalPages()">›</button>
                  <button type="button" title="Last page" aria-label="Last page" (click)="page.setQueuePage(page.queueTotalPages())" [disabled]="page.queuePage >= page.queueTotalPages()">»</button>
                </div>
              </div>
              <div class="empty" *ngIf="!page.queueLoading() && !page.filteredReports().length">No {{page.activeQueueTitle().toLowerCase()}} found.</div>
            </ng-template>
          </div>
        </div>
  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`:host { display: contents; }`, `${DATE_RANGE_FILTER_STYLES}`]
})
export class ReportTypingQueueComponent {
  /** Parent Report Typing page (methods + signals). */
  @Input({ required: true }) page!: any;
}
