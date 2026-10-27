import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { OverlayModule } from '@angular/cdk/overlay';

@Component({
  selector: 'app-report-typing-approve',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, OverlayModule],
  template: `

              <ng-container *ngIf="page.workspaceMode()==='APPROVE'">
                <div class="summary-grid"><div><span>Completed</span><b>{{report.completionPercent}}%</b></div><div><span>Critical</span><b>{{report.criticalList.length}}</b></div><div><span>Abnormal</span><b>{{report.abnormalList.length}}</b></div></div>
                <div class="department-card" *ngFor="let section of report.safeSections; trackBy: page.trackSection">
                  <div class="department-head"><h4>{{section.name}}</h4></div>
                  <table class="review-table"><tbody><tr *ngFor="let x of section.items; trackBy: page.trackItem"><td><b>{{x.test_name}}</b><small>{{x.department_name || section.name}}</small><small class="sample-id-line" *ngIf="page.sampleIdLabel(x)">Sample: {{page.sampleIdLabel(x)}}</small></td><td>{{x.result_value || '-'}}</td><td>{{x.unit || '-'}}</td><td>{{x.normal_range || '-'}}</td><td><span class="flag-pill flag-arrow" [class.low]="page.flagText(x)==='LOW'" [class.high]="page.flagText(x)==='HIGH'" [class.critical]="page.truthy(x.is_critical)" [title]="page.flagTitle(x)">{{page.flagIcon(x)}}</span></td></tr></tbody></table>
                </div>
                <div class="meta-row"><label>Approved by<input [formControl]="page.fieldControl(report,'approved_by')" placeholder="Approved by"></label><label>Approval remarks<input [formControl]="page.fieldControl(report,'remarks')" placeholder="Optional remarks"></label></div>
                <div class="button-row">
                  <button class="btn ghost" type="button" (click)="page.editResults()" [disabled]="page.busy()">Edit Results</button>
                  <button class="btn secondary" type="button" (click)="page.viewReportPdf(report)" [disabled]="page.busy()">View PDF</button>
                  <button class="btn primary" type="button" (click)="page.verifyApproveReport()" [disabled]="page.busy()">Verify & Approve</button>
                </div>
              </ng-container>
              <ng-container *ngIf="page.workspaceMode()!=='APPROVE' && page.workspaceMode()!=='ENTRY'">
                <div class="summary-grid"><div><span>Status</span><b>Approved</b></div><div><span>Items</span><b>{{page.reportableItems(report).length}}</b></div><div><span>Completion</span><b>{{report.completionPercent}}%</b></div></div>
                <div class="delivery-line">{{page.deliverySummary(report)}}</div>
                <div class="notice warning" *ngIf="page.pendingWarningText(report)">{{page.pendingWarningText(report)}}</div>
                <div class="export-row">
                  <ng-container *ngIf="page.quickReporting; else normalFinishedWorkspaceActions">
                    <button class="btn secondary" type="button" (click)="page.quickPrint(report.id, true)" [disabled]="page.busy()">Print with BG</button>
                    <button class="btn ghost" type="button" (click)="page.quickPrint(report.id, false)" [disabled]="page.busy()">Print without BG</button>
                    <button class="btn ghost" type="button" (click)="page.quickExport(report.id, true)" [disabled]="page.busy()">Export with BG</button>
                    <button class="btn ghost" type="button" (click)="page.quickExport(report.id, false)" [disabled]="page.busy()">Export without BG</button>
                    <button class="btn ghost" type="button" (click)="page.editResults()" [disabled]="page.busy()">Edit</button>
                    <button class="btn danger-soft" type="button" (click)="page.quickDeleteFinished(report.id)" [disabled]="page.busy()">Delete</button>
                  </ng-container>
                  <ng-template #normalFinishedWorkspaceActions>
                    <button class="btn secondary" type="button" (click)="page.startApprovedAction(report.id, 'VIEW')" [disabled]="page.busy()">View PDF</button>
                    <button class="btn ghost" type="button" (click)="page.startApprovedAction(report.id, 'PDF')" [disabled]="page.busy()">PDF Export</button>
                    <button class="btn ghost" type="button" (click)="page.startApprovedAction(report.id, 'PRINT')" [disabled]="page.busy()">Print</button>
                    <button class="btn ghost" type="button" (click)="page.startApprovedAction(report.id, 'EMAIL')" [disabled]="page.busy()">Email</button>
                    <button class="btn ghost" type="button" (click)="page.startApprovedAction(report.id, 'WHATSAPP')" [disabled]="page.busy()">WhatsApp</button>
                    <button class="btn ghost" type="button" (click)="page.startApprovedAction(report.id, 'SMS')" [disabled]="page.busy()">SMS</button>
                    <button class="btn danger-soft" type="button" (click)="page.openCorrectionModal(report)" [disabled]="page.busy()">Reject / Reopen</button>
                  </ng-template>
                </div>
              </ng-container>
  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`:host { display: contents; }`]
})
export class ReportTypingApproveComponent {
  /** Parent Report Typing page (methods + signals). */
  @Input({ required: true }) page!: any;
  @Input({ required: true }) report!: any;
}
