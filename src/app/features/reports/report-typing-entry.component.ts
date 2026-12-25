import { CommonModule } from '@angular/common';
import { AfterViewInit, ChangeDetectorRef, Component, DoCheck, ElementRef, HostListener, Input, NgZone, OnDestroy } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { OverlayModule } from '@angular/cdk/overlay';
import { IconComponent } from '../../shared/icon.component';
import { RowDrag, RowDragHooks, glow, slideLines } from './row-drag';
import { NarrativeReportEditorComponent } from '../../shared/narrative-report-editor.component';

@Component({
  selector: 'app-report-typing-entry',
  standalone: true,
  imports: [CommonModule, IconComponent, FormsModule, ReactiveFormsModule, MatMenuModule, OverlayModule, NarrativeReportEditorComponent],
  template: `
                <div class="entry-shell">
                <div class="tool-row">
                  <label class="plain-check"><input type="checkbox" [checked]="page.allEntrySelected(report)" (change)="page.toggleEntrySelection(report, $any($event.target).checked)"><span>Select all tests for result entry</span></label>
                  <span>{{report.selectedCount}} selected · {{page.isQuickFinishedEdit(report) ? 'deselect to hide from finished PDF (values kept)' : 'deselect tests that will be typed later'}}</span>
                </div>
                <div class="tool-row" *ngIf="page.isQuickFinishedEdit(report)">
                  <label class="plain-check" title="Only when checked: unchecked tests are removed from this finished report and return to Pending.">
                    <input type="checkbox" [checked]="page.returnUncheckedToPending" (change)="page.returnUncheckedToPending = $any($event.target).checked">
                    <span>Return unchecked tests to Pending</span>
                  </label>
                  <span class="field-help-inline">Off = keep values, exclude from print. On = remove from finished report.</span>
                </div>
                <div class="meta-row">
                  <label>Typed by<input [formControl]="page.fieldControl(report,'typed_by')" placeholder="Typed by"></label>
                  <label>Report remarks<input [formControl]="page.fieldControl(report,'remarks')" placeholder="Optional remarks"></label>
                </div>
                <div class="report-datetime-panel" *ngIf="page.quickReporting">
                  <div class="report-datetime-card">
                    <div class="report-datetime-head">
                      <strong>Collected date/time</strong>
                      <span>{{ page.reportCollectedSourceLabel(report) }}</span>
                    </div>
                    <label class="collection-datetime-label">
                      <div class="collection-datetime-ampm" [formGroup]="page.collectionTimeForm(report)">
                        <input type="date" formControlName="date" (click)="page.openDatePicker($event)">
                        <div class="ampm-time">
                          <select class="ampm-hour" formControlName="hour" aria-label="Hour">
                            <option *ngFor="let h of page.collectionHourOptions" [ngValue]="h">{{ h }}</option>
                          </select>
                          <span class="ampm-sep">:</span>
                          <select class="ampm-minute" formControlName="minute" aria-label="Minute">
                            <option *ngFor="let m of page.collectionMinuteOptions" [ngValue]="m">{{ m }}</option>
                          </select>
                          <select class="ampm-meridiem" formControlName="meridiem" aria-label="AM or PM">
                            <option value="AM">AM</option>
                            <option value="PM">PM</option>
                          </select>
                        </div>
                      </div>
                      <small class="datetime-ampm-preview">{{ page.reportCollectionDateTimeLabel(report) }}</small>
                    </label>
                    <div class="report-datetime-actions hor-pills">
                      <button type="button" [class.active]="page.isCollectedSource(report,'COLLECTED')" (click)="page.setReportCollectedSource(report,'COLLECTED')" title="Use billing collection time">Collected</button>
                      <button type="button" [class.active]="page.isCollectedSource(report,'CURRENT')" (click)="page.setReportCollectedSource(report,'CURRENT')" title="Use the time from Settings now">Current</button>
                    </div>
                  </div>
                  <div class="report-datetime-card">
                    <div class="report-datetime-head">
                      <strong>Reported date/time</strong>
                      <span>{{ page.reportReportedSourceLabel(report) }}</span>
                    </div>
                    <label class="collection-datetime-label">
                      <div class="collection-datetime-ampm" [formGroup]="page.reportedTimeForm(report)">
                        <input type="date" formControlName="date" (click)="page.openDatePicker($event)">
                        <div class="ampm-time">
                          <select class="ampm-hour" formControlName="hour" aria-label="Hour">
                            <option *ngFor="let h of page.collectionHourOptions" [ngValue]="h">{{ h }}</option>
                          </select>
                          <span class="ampm-sep">:</span>
                          <select class="ampm-minute" formControlName="minute" aria-label="Minute">
                            <option *ngFor="let m of page.collectionMinuteOptions" [ngValue]="m">{{ m }}</option>
                          </select>
                          <select class="ampm-meridiem" formControlName="meridiem" aria-label="AM or PM">
                            <option value="AM">AM</option>
                            <option value="PM">PM</option>
                          </select>
                        </div>
                      </div>
                      <small class="datetime-ampm-preview">{{ page.reportReportedDateTimeLabel(report) }}</small>
                    </label>
                    <div class="report-datetime-actions hor-pills">
                      <button type="button" [class.active]="page.isReportedSource(report,'CREATED')" (click)="page.setReportReportedSource(report,'CREATED')" title="Use the time this report was saved">Reported</button>
                      <button type="button" [class.active]="page.isReportedSource(report,'PRINTED')" (click)="page.setReportReportedSource(report,'PRINTED')" title="Use the time the PDF is printed">Printed</button>
                      <button type="button" [class.active]="page.isReportedSource(report,'CURRENT')" (click)="page.setReportReportedSource(report,'CURRENT')" title="Lock to the time from Settings now">Current</button>
                    </div>
                  </div>
                </div>

                <div class="entry-stick" *ngIf="page.entryGrid()">
                  <ng-container *ngIf="typedAbove() as typed">
                    <div class="typed-above" *ngIf="typed.length">
                      <div class="typed-above-head">
                        <strong>{{aboveTitle(typed)}}</strong>
                        <button type="button" class="btn tiny ghost" [attr.aria-expanded]="!typedHidden" (click)="typedHidden = !typedHidden">{{typedHidden ? 'Show' : 'Hide'}}</button>
                      </div>
                      <div class="typed-above-list" *ngIf="!typedHidden">
                        <button type="button" class="typed-cell" [class.unchecked]="x.selected_for_entry===false" *ngFor="let x of typed; let i = index; trackBy: page.trackItem" [style.grid-area]="aboveCell(i, typed.length)" (click)="goToItem(x)">
                          <span class="typed-line">
                            <span class="typed-name" [title]="x.test_name">{{x.test_name}}</span>
                            <span class="typed-value typed-none" *ngIf="x.selected_for_entry===false; else checkedValue">Unchecked</span>
                            <ng-template #checkedValue>
                              <b class="typed-value" *ngIf="page.typedResultText(x) as value; else noValue" [ngClass]="page.resultFlagClass(x)">{{value}}<ng-container *ngIf="flagArrow(x) as mark"> {{mark}}</ng-container></b>
                              <ng-template #noValue><span class="typed-value typed-none">No value</span></ng-template>
                            </ng-template>
                          </span>
                          <small *ngIf="x.selected_for_entry===false && page.typedResultText(x) as value">Typed: {{value}}</small>
                          <small *ngIf="x.recheck_remarks">{{x.recheck_remarks}}</small>
                          <small *ngIf="extraNote(x) as note">{{note}}</small>
                        </button>
                      </div>
                    </div>
                  </ng-container>
                  <div class="entry-cols" aria-hidden="true"><span></span><span></span><span>Test</span><span class="entry-cols-result"><span></span><span>Result</span><span>Flag</span></span><span>Unit</span><span>Range</span><span>Remarks</span></div>
                </div>

                <ng-container *ngFor="let block of (page.quickReporting ? report.safeDepartmentBlocks : [{ key: '_all', name: '', order: 0, sections: report.safeSections }]); trackBy: page.trackDepartmentBlock">
                <div class="department-block" [class.flat-block]="!page.quickReporting" [attr.data-dept-key]="block.key">
                  <div class="department-block-head" *ngIf="page.quickReporting">
                    <div class="department-block-title" [class.can-drag]="canMoveDepartments()" [attr.title]="canMoveDepartments() ? 'Drag to move this department' : null" (pointerdown)="pressDepartment($event, block)" (mousedown)="holdCursor($event, canMoveDepartments())">
                      <span class="row-grip" *ngIf="canMoveDepartments()" aria-hidden="true">⋮⋮</span>
                      <h3>{{block.name}}</h3>
                      <p>{{block.sections.length}} card{{block.sections.length === 1 ? '' : 's'}} · dept order {{block.order}}</p>
                    </div>
                    <div class="profile-actions">
                      <button type="button" class="icon-mini" title="Move department up" (click)="page.moveDepartment(report, block, -1)" [disabled]="page.busy()">↑</button>
                      <button type="button" class="icon-mini" title="Move department down" (click)="page.moveDepartment(report, block, 1)" [disabled]="page.busy()">↓</button>
                    </div>
                  </div>
                <div class="department-card profile-card" *ngFor="let section of block.sections; trackBy: page.trackSection" [attr.data-group-key]="section.key" [attr.draggable]="page.entryGridActive() ? null : 'true'" (dragstart)="page.startSectionDrag($event,section)" (dragover)="page.allowSectionDrop($event)" (drop)="page.dropSection(report, section)">
                  <div class="department-head profile-head compact-report-head">
                    <div class="profile-title" [class.can-drag]="canMoveGroups(block)" (pointerdown)="pressGroup($event, block, section)" (mousedown)="holdCursor($event, canMoveGroups(block))"><span class="drag profile-drag" [class.row-grip]="canMoveGroups(block)" [title]="page.quickReporting ? 'Drag card to reorder within this department (profiles and singles)' : 'Drag profile/test card to change report order'">⋮⋮</span><label class="compact-group-check"><input type="checkbox" [checked]="page.sectionAllSelected(section)" [indeterminate]="page.sectionPartiallySelected(section)" (change)="page.toggleSectionSelection(report, section, $any($event.target).checked)"><span></span></label><div><h4>{{section.name}}</h4><p>{{page.sectionKindLabel(section)}} · {{page.sectionSelectedCount(section)}}/{{section.itemCount}} selected · {{section.entered}}/{{section.itemCount}} entered</p></div></div>
                    <div class="profile-actions">
                      <label class="dept-order-field" *ngIf="page.quickReporting" title="Card print order within this department (lower prints first). Singles and profiles in the same department can be repositioned.">
                        <span>Order</span>
                        <input type="number" [value]="section.order" (change)="page.onDepartmentOrderInput(report, section, $any($event.target).value)" (keydown.enter)="$any($event.target).blur()" [disabled]="page.busy()">
                      </label>
                      <button type="button" class="btn tiny ghost" (click)="page.toggleSectionSelection(report, section, true)" [disabled]="page.busy()">Select all</button>
                      <button type="button" class="btn tiny ghost" (click)="page.toggleSectionSelection(report, section, false)" [disabled]="page.busy()">Deselect</button>
                      <button type="button" class="icon-mini" [title]="page.quickReporting ? 'Move card up within department' : 'Move profile/test card up'" (click)="page.moveSection(report,section,-1)" [disabled]="page.busy()">↑</button>
                      <button type="button" class="icon-mini" [title]="page.quickReporting ? 'Move card down within department' : 'Move profile/test card down'" (click)="page.moveSection(report,section,1)" [disabled]="page.busy()">↓</button>
                    </div>
                  </div>
                  <ng-container *ngFor="let x of section.items; trackBy: page.trackItem">
                  <div class="result-row compact-result-row inner-header-row" *ngIf="page.isInnerHeading(x)">
                    <div class="inner-header-label"><b>{{x.test_name || x.side_header}}</b></div>
                  </div>
                  <div class="result-row compact-result-row" *ngIf="!page.isInnerHeading(x)" [attr.data-entry-key]="page.trackItem(0,x)" [class.off]="x.selected_for_entry===false" [class.highlight]="page.truthy(x.highlight_parameter)" [class.result-picker-open]="page.isOptionPanelOpen(report,x) || page.isSearchPanelOpen(report,x)">
                    <label class="compact-test-check" [title]="x.selected_for_entry===false ? (page.isQuickFinishedEdit(report) ? 'Excluded from finished PDF (values kept unless Return to Pending is on)' : 'Type later') : (page.isQuickFinishedEdit(report) ? 'Included in finished PDF' : 'Selected for entry')"><input type="checkbox" [formControl]="page.itemFieldControl(report,x,'selected_for_entry','selection')"><span></span></label>
                    <div class="order-actions" title="Test position override inside this card">
                      <span class="drag" [class.row-grip]="canMoveTests(section)" (pointerdown)="pressTest($event, section, x)" (mousedown)="holdCursor($event, canMoveTests(section))" [attr.title]="canMoveTests(section) ? 'Drag to move this test' : null">⋮⋮</span>
                      <button type="button" class="icon-mini" title="Move test up" (click)="page.moveItem(report,x,-1)" [disabled]="page.busy()">↑</button>
                      <button type="button" class="icon-mini" title="Move test down" (click)="page.moveItem(report,x,1)" [disabled]="page.busy()">↓</button>
                    </div>
                    <div class="result-name" [class.can-drag]="canMoveTests(section)" (pointerdown)="pressTest($event, section, x)" (mousedown)="holdCursor($event, canMoveTests(section))"><b [attr.title]="canMoveTests(section) ? 'Drag to move this test' : null">{{x.test_name}}</b><small class="sent-back" *ngIf="x.sent_back_reason && (x.result_status || 'PENDING') === 'PENDING'">Sent back: {{x.sent_back_reason}}</small><small *ngIf="!page.quickReporting">{{x.department_name || section.name}}</small><small *ngIf="page.quickReporting && section.kind === 'SINGLE'">{{section.department || x.department_name}}</small><small *ngIf="page.quickReporting && section.kind === 'PROFILE'">{{section.department || x.department_name}}</small><small class="sample-id-line" *ngIf="page.sampleIdLabel(x)">Sample: {{page.sampleIdLabel(x)}}</small><div class="badges"><span *ngIf="page.truthy(x.highlight_parameter)">Highlight</span><span *ngIf="x.has_formula || x.formula_expression">Calculated</span><span *ngIf="page.isOutsourceItem(x)">Outsource</span><span *ngIf="x.internal_check_required">Internal check</span><span *ngIf="x.recheck_mode && x.recheck_mode !== 'NONE'">Recheck {{x.recheck_mode}}</span></div></div>
                    <div class="result-editor">
                      <span class="calc-slot">
                        <button class="icon-mini calc left-calc" *ngIf="x.has_formula || x.formula_expression" type="button" title="Calculate result" (click)="page.calculateItem(report,x)" [disabled]="page.busy()">∑</button>
                      </span>
                      <div class="result-input-label rt-result-label"><span class="rt-label-text">{{page.resultLabel(x)}}</span>
                        <small class="flag-auto-hint" *ngIf="page.flagAutoHint(x)">{{page.flagAutoHint(x)}}</small>
                        <button type="button" class="prev-result-chip" *ngIf="page.previousResultFor(report,x) as prev" (click)="page.openCompare(report,x)" [disabled]="page.busy()" [title]="page.previousResultTooltip(prev)" aria-label="Compare with previous result">
                          <svg class="prev-info-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" report="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 10.5v5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.4" report="1.15" fill="currentColor"/></svg>
                          <span class="prev-result-copy"><b>Prev {{prev.result_value}}</b><small>{{page.shortHistoryDate(prev.bill_date || prev.created_at)}}{{prev.bill_no ? ' · ' + prev.bill_no : ''}}</small></span>
                        </button>
                        <span class="history-on-report-chip" *ngIf="page.historyOnReportEnabled(x)" [class.off]="!page.historyPagesOnReportEnabled(report)" [title]="page.historyPagesOnReportEnabled(report) ? 'Previous results will print on a dedicated page after the main report' : 'Configured for this test, but history pages are off for this report'">On report · {{page.historyOnReportChipLabel(x)}}{{page.historyPagesOnReportEnabled(report) ? '' : ' · off'}}</span>
                        <div class="rt-control has-history-btn" [class.disabled]="page.isResultLocked(x)" [class.has-chips]="page.useResultChips(x)" [ngClass]="page.resultFlagClass(x)" [attr.title]="page.resultFlagTitle(x)">
                          <span class="rt-flag-mark" *ngIf="page.resultFlagMark(x) as mark" aria-hidden="true">{{mark}}</span>
                          <ng-container *ngIf="page.useResultChips(x); else pickerOrFreeInput">
                            <div class="rt-chips-wrap" [class.chips-closed]="chipsClosedFor===page.trackItem(0,x)">
                              <div class="rt-chips" role="listbox" [attr.aria-label]="(x.test_name || 'Result') + ' options'">
                                <button type="button" class="rt-chip" role="option"
                                  *ngFor="let opt of page.chipChoices(x); trackBy: page.trackResultOption"
                                  [class.selected]="page.chipIsSelected(x,opt)"
                                  [attr.aria-selected]="page.chipIsSelected(x,opt)"
                                  [disabled]="page.isResultLocked(x)"
                                  (click)="page.commitChipResult($event,report,x,opt); closeChips($event,x)">{{page.optionChoiceLabel(opt)}}</button>
                                <button type="button" class="rt-chip rt-chip-clear" *ngIf="page.chipHasValue(x)" [disabled]="page.isResultLocked(x)" title="Clear result" (click)="page.clearChipResult($event,report,x)">Clear</button>
                              </div>
                              <input class="rt-field rt-chip-type" type="text" (focus)="chipsClosedFor=null" (click)="chipsClosedFor=null" (input)="chipsClosedFor=null"
                                *ngIf="page.isOptionInput(x); else chipSearchType"
                                [formControl]="page.optionTextControl(report,x)"
                                placeholder="Or type a value"
                                autocomplete="off"
                                title="Type a custom value when no chip matches">
                              <ng-template #chipSearchType>
                                <input class="rt-field rt-chip-type" type="text" (focus)="chipsClosedFor=null" (click)="chipsClosedFor=null" (input)="chipsClosedFor=null"
                                  [formControl]="page.searchResultControl(report,x)"
                                  placeholder="Or type a value"
                                  autocomplete="off"
                                  title="Type a custom value when no chip matches">
                              </ng-template>
                            </div>
                          </ng-container>
                          <ng-template #pickerOrFreeInput>
                            <ng-container *ngIf="page.isOptionInput(x); else searchOrFreeInput">
                              <div class="rt-control rt-picker" [class.open]="page.isOptionPanelOpen(report,x)" [class.disabled]="page.isResultLocked(x)">
                                <input class="rt-field rt-dropdown-input" type="text" cdkOverlayOrigin #optionOrigin="cdkOverlayOrigin" [formControl]="page.optionTextControl(report,x)" (focus)="page.openOptionPanel(report,x,true,$any($event.target)); $any($event.target).select()" (click)="page.openOptionPanel(report,x,false,$any($event.target))" (keydown)="page.handleOptionKeydown($event,report,x)" (blur)="page.scheduleCloseOptionPanel(report,x)" placeholder="Type or select a result" autocomplete="off">
                                <span class="rt-chevron" aria-hidden="true">⌄</span>
                                <ng-template
                                  cdkConnectedOverlay
                                  [cdkConnectedOverlayOrigin]="optionOrigin"
                                  [cdkConnectedOverlayOpen]="page.isOptionPanelOpen(report,x)"
                                  [cdkConnectedOverlayPositions]="page.resultOverlayPositions"
                                  [cdkConnectedOverlayScrollStrategy]="page.resultOverlayScrollStrategy"
                                  [cdkConnectedOverlayPush]="true"
                                  [cdkConnectedOverlayViewportMargin]="8"
                                  [cdkConnectedOverlayMinWidth]="page.overlayOriginWidth(optionOrigin)"
                                  [cdkConnectedOverlayHasBackdrop]="false"
                                  cdkConnectedOverlayPanelClass="rt-options-overlay-pane"
                                  (overlayOutsideClick)="page.closeOptionPanel(report,x)">
                                  <div class="rt-options-panel rt-options-overlay" role="listbox" draggable="false" (mousedown)="page.keepResultPickerOpen($event)" (click)="$event.stopPropagation()" (dragstart)="page.cancelResultPickerDrag($event)">
                                    <button type="button" class="rt-option muted" *ngIf="!page.filteredOptionChoices(report,x).length" draggable="false">No matching suggestions — typed value will be used</button>
                                    <button type="button" class="rt-option" *ngFor="let opt of page.filteredOptionChoices(report,x); trackBy: page.trackResultOption" [class.selected]="page.optionChoiceIsSelected(x,opt)" [class.active]="page.optionChoiceIsActive(report,x,opt)" [attr.aria-selected]="page.optionChoiceIsActive(report,x,opt)" draggable="false" (pointerdown)="page.commitOptionResult($event,report,x,opt)"><span class="rt-option-text">{{page.optionChoiceLabel(opt)}}</span><span class="rt-check" *ngIf="page.optionChoiceIsSelected(x,opt)">✓</span></button>
                                  </div>
                                </ng-template>
                              </div>
                            </ng-container>
                            <ng-template #searchOrFreeInput>
                              <ng-container *ngIf="page.isSearchSelectInput(x); else freeInput">
                                <div class="rt-control rt-picker" [class.open]="page.isSearchPanelOpen(report,x)" [class.disabled]="page.isResultLocked(x)">
                                  <input class="rt-field" type="text" cdkOverlayOrigin #searchOrigin="cdkOverlayOrigin" [formControl]="page.searchResultControl(report,x)" (focus)="page.openSearchPanel(report,x,true,$any($event.target)); $any($event.target).select()" (click)="page.openSearchPanel(report,x,true,$any($event.target))" (blur)="page.scheduleCloseSearchPanel(report,x)" [placeholder]="page.inputPlaceholder(x)" autocomplete="off">
                                  <ng-template
                                    cdkConnectedOverlay
                                    [cdkConnectedOverlayOrigin]="searchOrigin"
                                    [cdkConnectedOverlayOpen]="page.isSearchPanelOpen(report,x)"
                                    [cdkConnectedOverlayPositions]="page.resultOverlayPositions"
                                    [cdkConnectedOverlayScrollStrategy]="page.resultOverlayScrollStrategy"
                                    [cdkConnectedOverlayPush]="true"
                                    [cdkConnectedOverlayViewportMargin]="8"
                                    [cdkConnectedOverlayMinWidth]="page.overlayOriginWidth(searchOrigin)"
                                    [cdkConnectedOverlayHasBackdrop]="false"
                                    cdkConnectedOverlayPanelClass="rt-options-overlay-pane"
                                    (overlayOutsideClick)="page.closeSearchPanel(report,x)">
                                    <div class="rt-options-panel rt-options-overlay" role="listbox" draggable="false" (mousedown)="page.keepResultPickerOpen($event)" (click)="$event.stopPropagation()" (dragstart)="page.cancelResultPickerDrag($event)">
                                      <button type="button" class="rt-option muted" *ngIf="!page.filteredSearchSelectOptions(report,x).length" draggable="false">No matching suggestions — typed value will be used</button>
                                      <button type="button" class="rt-option" *ngFor="let opt of page.filteredSearchSelectOptions(report,x)" draggable="false" [class.selected]="page.searchChoiceIsSelected(x,opt)" (pointerdown)="page.commitSearchSelectResult($event,report,x,opt)" (dragstart)="page.cancelResultPickerDrag($event)"><span class="rt-option-text"><ng-container *ngFor="let part of page.searchOptionParts(report,x,opt)"><mark *ngIf="part.match; else normalPart">{{part.text}}</mark><ng-template #normalPart>{{part.text}}</ng-template></ng-container></span><span class="rt-check" *ngIf="page.searchChoiceIsSelected(x,opt)">✓</span></button>
                                    </div>
                                  </ng-template>
                                </div>
                              </ng-container>
                              <ng-template #freeInput>
                                <input class="rt-field" [type]="page.inputType(x)" [attr.inputmode]="page.inputMode(x)" [formControl]="page.resultValueControl(report,x)" [placeholder]="page.inputPlaceholder(x)" autocomplete="off">
                              </ng-template>
                            </ng-template>
                          </ng-template>
                          <button class="rt-history-btn" type="button" title="View result history" (click)="$event.stopPropagation(); page.openHistory(report,x)" [disabled]="page.busy()">↺</button>
                        </div>
                      </div>
                      <select class="flag-select" [ngModel]="page.flagChoiceKey(x)" (ngModelChange)="page.setFlagChoice(report,x,$event)" [disabled]="page.busy() || page.isResultLocked(x)" title="Result flag">
                        <option value="AUTO">Auto</option>
                        <option value="NONE">None</option>
                        <option value="LOW_ARROW">Low ↓</option>
                        <option value="HIGH_ARROW">High ↑</option>
                        <option value="LOW_CRIT">Crit ↓↓</option>
                        <option value="HIGH_CRIT">Crit ↑↑</option>
                        <option value="LOW_COLOR">Low color</option>
                        <option value="HIGH_COLOR">High color</option>
                      </select>
                    </div>
                    <label class="small-field">Unit<input [formControl]="page.itemFieldControl(report,x,'unit')" placeholder="Unit"></label>
                    <ng-container *ngIf="page.entryGrid(); else detailedFields">
                      <label class="small-field">Range<textarea rows="1" [formControl]="page.itemFieldControl(report,x,'normal_range')" placeholder="Reference" (keydown.enter)="$event.preventDefault()" (paste)="pasteOneLine($event)"></textarea></label>
                      <label class="small-field">Remarks<textarea rows="1" [formControl]="page.itemFieldControl(report,x,'recheck_remarks')" placeholder="Test remarks" (keydown.enter)="$event.preventDefault()" (paste)="pasteOneLine($event)"></textarea></label>
                    </ng-container>
                    <ng-template #detailedFields>
                      <label class="small-field">Range<input [formControl]="page.itemFieldControl(report,x,'normal_range')" placeholder="Reference"></label>
                      <label class="small-field">Remarks<input [formControl]="page.itemFieldControl(report,x,'recheck_remarks')" placeholder="Test remarks"></label>
                    </ng-template>

                    <div class="outsource-panel" *ngIf="page.isOutsourceItem(x)">
                      <div class="panel-title">Outsource result</div>
                      <label>Vendor result method<select [formControl]="page.itemFieldControl(report,x,'vendor_result_method','vendorMethod')"><option value="ENTER_VALUES">Enter result values</option><option value="ATTACH_REPORT_ONLY">Attach vendor report only</option></select></label>
                      <label *ngIf="x.vendor_result_method==='ATTACH_REPORT_ONLY'">Vendor report ref<input [formControl]="page.itemFieldControl(report,x,'vendor_report_file','vendorReport')" placeholder="PDF / file reference"></label>
                      <label>Outsource value<input [type]="page.inputType(x)" [formControl]="page.itemFieldControl(report,x,'outsource_result_value','outsource')" placeholder="External lab value"></label>
                      <label *ngIf="page.truthy(x.internal_check_required)">Internal check<input [type]="page.inputType(x)" [formControl]="page.itemFieldControl(report,x,'internal_check_value','internalCheck')" placeholder="Local check value"></label>
                      <label>Final source<select [formControl]="page.itemFieldControl(report,x,'final_result_source','finalSource')"><option value="OUTSOURCE">Outsource</option><option *ngIf="page.truthy(x.internal_check_required)" value="INTERNAL_CHECK">Internal check</option><option value="MANUAL">Manual</option></select></label>
                      <label class="wide">Remarks<input [formControl]="page.itemFieldControl(report,x,'internal_check_remarks')" placeholder="Internal check / outsource remarks"></label>
                      <span class="notice-inline" *ngIf="page.outsourceMismatch(x)">Mismatch: outsource and internal check values differ.</span>
                    </div>
                  </div>
                  <ng-container *ngIf="page.testInterpretation(report,x) as interp" [ngTemplateOutlet]="interpretationRow" [ngTemplateOutletContext]="{ $implicit: interp }"></ng-container>
                  </ng-container>
                  <div class="meta-row profile-remarks-row" *ngIf="section.kind === 'PROFILE'">
                    <label class="wide">Profile remarks
                      <input [formControl]="page.profileRemarksControl(report, section)" placeholder="Remarks for this whole profile (prints after tests, before interpretation)">
                    </label>
                  </div>
                  <ng-container *ngIf="page.profileInterpretation(report,section) as interp" [ngTemplateOutlet]="interpretationRow" [ngTemplateOutletContext]="{ $implicit: interp }"></ng-container>
                </div>
                </div>
                </ng-container>

                <ng-template #interpretationRow let-entry>
                  <div class="interp-row" [class.off]="!entry.enabled">
                    <div class="interp-head">
                      <label class="plain-check" title="Untick to leave this interpretation out of this report only">
                        <input type="checkbox" [checked]="entry.enabled" (change)="entry.enabled = $any($event.target).checked" [disabled]="page.busy()">
                        <span>{{entry.kind === 'profile' ? 'Profile interpretation' : 'Interpretation'}} - {{entry.label}}</span>
                      </label>
                      <span class="interp-tag" *ngIf="entry.text !== undefined">Edited for this report</span>
                      <span class="interp-note" *ngIf="!entry.enabled">Will not print on this report</span>
                      <span class="interp-note" *ngIf="entry.enabled && page.interpretationIsEmpty(entry)">Empty, nothing will print</span>
                      <span class="interp-note" *ngIf="entry.enabled && !page.interpretationPrinting[entry.kind]">Interpretation printing is off in Report Settings</span>
                      <span class="interp-actions">
                        <button type="button" class="btn tiny ghost" *ngIf="entry.text !== undefined" (click)="page.resetInterpretation(entry)" [disabled]="page.busy()">Use Masters text</button>
                        <button type="button" class="btn tiny ghost" *ngIf="entry.enabled" (click)="entry.open = !entry.open" [attr.aria-expanded]="entry.open" [disabled]="page.busy()">{{entry.open ? 'Close editor' : 'Edit'}}</button>
                      </span>
                    </div>
                    <div class="interp-text" *ngIf="page.entryGrid() && entry.enabled && !entry.open && entry.text !== undefined" [innerHTML]="entry.html"></div>
                    <div class="interp-editor" *ngIf="entry.enabled && entry.open">
                      <p>Changes here apply to this report only. The Masters text stays the same.</p>
                      <app-narrative-report-editor [ngModel]="entry.html" (ngModelChange)="page.editInterpretation(entry,$event)" [ngModelOptions]="{standalone:true}" [defaultFontFamily]="page.interpretationFontFamily" [defaultFontSize]="page.interpretationFontSize"></app-narrative-report-editor>
                    </div>
                  </div>
                </ng-template>

                <div class="button-row">
                  <span class="entry-keys"><kbd>Enter</kbd> next result</span>
                  <span class="entry-left" *ngIf="page.entryGrid()">{{leftText()}}</span>
                  <button class="btn ghost" data-shortcut="save" *ngIf="!page.quickReporting" type="button" (click)="page.saveResultDraft()" [disabled]="page.busy() || !report.selectedCount"><app-icon name="save"></app-icon>Save Draft<kbd>Ctrl S</kbd></button>
                  <button class="btn primary" *ngIf="!page.quickReporting" type="button" data-shortcut="finish" (click)="page.submitForApproval()" [disabled]="page.busy() || !report.selectedCount"><app-icon name="check"></app-icon>Submit for Approval<kbd>Ctrl Enter</kbd></button>
                  <button class="btn primary" *ngIf="page.quickReporting" type="button" data-shortcut="finish" (click)="page.quickFinishSelected()" [disabled]="page.busy() || !report.selectedCount"><app-icon name="check"></app-icon>{{page.quickFinishButtonLabel(report)}}<kbd>Ctrl Enter</kbd></button>
                </div>
                </div>
  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`
    :host { display: contents; }
    .button-row .btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; }
    .entry-keys { color: var(--muted); font-size: 12px; font-weight: 700; white-space: nowrap; }
    .interp-row { margin: 2px 0 8px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--row); }
    .interp-row.off { opacity: .75; }
    .interp-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
    .interp-tag { padding: 2px 8px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 800; }
    .interp-note, .interp-editor p { color: var(--muted); font-size: 11px; }
    .interp-actions { display: flex; gap: 6px; margin-left: auto; }
    .interp-editor p { margin: 8px 0; }

    .interp-text { margin-top: 6px; font-size: 12px; overflow-wrap: anywhere; }
    .entry-stick { position: sticky; top: var(--entry-head-h); z-index: 20; margin: 0 -16px 6px; padding: 0 16px; background: var(--panel); border-bottom: 1px solid var(--border); }
    .typed-above-head { display: flex; align-items: center; justify-content: space-between; padding: 5px 0; color: var(--accent); font-size: 12px; }
    .typed-above-list { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); max-height: 28vh; overflow-y: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--row); }
    .typed-cell { min-width: 0; padding: 4px 10px; border: 0; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); background: transparent; color: var(--text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
    .typed-cell:hover, .typed-cell:focus-visible { background: var(--accent-soft); outline: 0; }
    .typed-line { display: flex; align-items: baseline; gap: 8px; }
    .typed-name { flex: 0 0 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .typed-value { flex: 1 1 0; min-width: 0; text-align: right; overflow-wrap: anywhere; }
    .typed-value.rt-flag-high, .typed-value.rt-flag-crit-high { color: #ef4444; }
    .typed-value.rt-flag-low, .typed-value.rt-flag-crit-low { color: #3b82f6; }
    .typed-value.typed-none { color: var(--muted); font-size: 12px; font-style: italic; }
    .typed-cell.unchecked .typed-name { color: var(--muted); }
    .typed-cell small { display: block; color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }

    :host-context(.entry-grid) .entry-cols, :host-context(.entry-grid) .result-row:not(.inner-header-row) { display: grid; grid-template-columns: 24px 74px minmax(120px, 1fr) minmax(270px, 1.5fr) minmax(56px, .35fr) minmax(90px, .8fr) minmax(100px, 1fr); gap: 6px; align-items: center; }
    .entry-cols { padding: 4px 11px; color: var(--muted); font-size: 11px; font-weight: 800; }
    .entry-cols-result { display: grid; grid-template-columns: 28px minmax(0, 1fr) 88px; gap: 4px; }
    :host-context(.entry-grid) .department-block { padding: 0; border: 0; background: transparent; }
    :host-context(.entry-grid) .department-card { position: relative; padding: 4px 10px; }
    :host-context(.entry-grid) .department-card:focus-within { z-index: 5; }
    :host-context(.entry-grid) .department-head { margin-bottom: 2px; padding-bottom: 4px; }
    :host-context(.entry-grid) .result-row.highlight { margin: 0; padding-left: 0; padding-right: 0; border-radius: 0; }
    :host-context(.entry-grid) .compact-result-row:not(.inner-header-row) { padding: 2px 0 !important; }
    :host-context(.entry-grid) .result-row:focus-within { z-index: 10; background: var(--accent-soft) !important; }
    :host-context(.entry-grid) .order-actions { visibility: hidden; }
    :host-context(.entry-grid) .result-row:hover .order-actions, :host-context(.entry-grid) .result-row:focus-within .order-actions { visibility: visible; }
    :host-context(.entry-grid) .result-name { min-width: 0; overflow-wrap: anywhere; }
    :host-context(.entry-grid) .result-name > small:not(.sample-id-line) { display: none; }
    :host-context(.entry-grid) .badges { margin-top: 0; }
    :host-context(.entry-grid) .result-editor { grid-template-columns: 28px minmax(0, 1fr) 88px; align-items: center; }
    :host-context(.entry-grid) .result-editor .calc-slot { display: grid; width: 28px; height: 28px; align-self: center; }
    :host-context(.entry-grid) .rt-result-label { display: flex; align-items: center; gap: 4px !important; }
    :host-context(.entry-grid) .rt-result-label > .rt-control { flex: 1 1 auto; }
    :host-context(.entry-grid) .prev-result-chip { order: 2; flex: 0 1 auto; max-width: 45%; margin: 0; }
    :host-context(.entry-grid) .prev-result-chip small, :host-context(.entry-grid) .prev-info-svg { display: none; }
    :host-context(.entry-grid) .rt-label-text, :host-context(.entry-grid) .flag-auto-hint, :host-context(.entry-grid) .history-on-report-chip { display: none; }
    :host-context(.entry-grid) .small-field { font-size: 0; gap: 0; }
    :host-context(.entry-grid) .small-field input, :host-context(.entry-grid) .small-field textarea { width: 100%; min-width: 0; min-height: 30px; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--input); color: var(--text); font: inherit; font-size: 12px; line-height: 16px; }
    :host-context(.entry-grid) .small-field input { height: 30px !important; min-height: 0 !important; }
    :host-context(.entry-grid) .small-field textarea { display: block; resize: none; overflow: hidden; field-sizing: content; overflow-wrap: anywhere; }
    :host-context(.entry-grid) .rt-chips-wrap { position: relative; }
    :host-context(.entry-grid) .rt-chip-type { max-width: none; }
    :host-context(.entry-grid) .rt-chips { display: none; position: absolute; top: calc(100% + 4px); left: 0; z-index: 30; width: max-content; max-width: 420px; padding: 8px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); box-shadow: 0 10px 28px rgba(0, 0, 0, .28); }
    :host-context(.entry-grid) .rt-chips-wrap:not(.chips-closed):focus-within .rt-chips { display: flex; }
    :host-context(.entry-grid) .rt-control.has-chips .rt-flag-mark, :host-context(.entry-grid) .rt-control.has-chips .rt-history-btn { top: 50%; bottom: auto; transform: translateY(-50%); }
    :host-context(.entry-grid) .button-row { position: sticky; bottom: 0; z-index: 20; align-items: center; margin: 8px -16px 0; padding: 8px 16px; background: var(--panel); border-top: 1px solid var(--border); }
    /* Dragging (Grid): by the name or heading with the mouse, by the dots also with a finger. */
    .can-drag, .row-grip { cursor: grab; user-select: none; }
    .row-grip { touch-action: none; }
    .department-block-title.can-drag { display: grid; grid-template-columns: auto 1fr; column-gap: 8px; align-items: center; }
    .department-block-title .row-grip { grid-row: 1 / 3; color: var(--muted); }
    .row-grip:hover { color: var(--accent); }
    .entry-shell.dragging, .entry-shell.dragging * { cursor: grabbing !important; }
    .entry-shell.dragging .order-actions { visibility: hidden !important; }
    .entry-shell.dragging .row-dragging.row-dragging.row-dragging { position: relative; z-index: 12; box-shadow: 0 0 0 1px var(--accent), 0 6px 16px rgba(0, 0, 0, .22) !important; background: linear-gradient(var(--accent-soft), var(--accent-soft)), linear-gradient(var(--panel), var(--panel)), var(--bg) !important; }
    /* While a card or department is dragged, the list folds to headings. Hidden by position, not display, so the cursor stays in its box. */
    .folded-cards > .department-card, .folded-departments > .department-block { position: relative; overflow: hidden; }
    .folded-cards > .department-card > :not(.department-head), .folded-departments > .department-block > :not(.department-block-head) { position: absolute !important; opacity: 0 !important; pointer-events: none !important; }
    .entry-left { margin-right: auto; color: var(--muted); font-size: 12px; font-weight: 800; }
  `]
})
export class ReportTypingEntryComponent implements AfterViewInit, DoCheck, OnDestroy {
  /** Parent Report Typing page (methods + signals). */
  @Input({ required: true }) page!: any;
  @Input({ required: true }) report!: any;

  typedHidden = false;
  /** Test whose option buttons were closed by choosing one; its box opens them again. */
  chipsClosedFor: any = null;
  /** Rows that have scrolled up behind the fixed area. */
  private above = new Set<string>();
  private scroller: HTMLElement | null = null;
  private main: HTMLElement | null = null;
  private resize?: ResizeObserver;
  private frame = 0;
  private focusedAt = 0;
  private glide = 0;
  private lastGrid?: boolean;
  /** Arrow keys used in the current option list, so Enter means "take the highlighted option". */
  private pickedByArrow = false;
  private readonly onScroll = () => this.queueUpdate();
  private readonly onFocusIn = (event: FocusEvent) => { this.pickedByArrow = false; this.focusedAt = Date.now(); this.keepVisible(event.target as HTMLElement); };
  private readonly onKey = (event: KeyboardEvent) => this.handleKey(event);

  constructor(private host: ElementRef<HTMLElement>, private zone: NgZone, private cdr: ChangeDetectorRef) {}

  ngAfterViewInit() {
    this.scroller = this.host.nativeElement.closest('.workspace-card');
    this.main = this.host.nativeElement.closest('.pro-main');
    this.zone.runOutsideAngular(() => {
      this.scroller?.addEventListener('scroll', this.onScroll, { passive: true });
      this.scroller?.addEventListener('focusin', this.onFocusIn);
      this.scroller?.addEventListener('keydown', this.onKey, true);
      this.resize = new ResizeObserver(() => { this.fitHeight(); this.queueUpdate(); });
      if (this.main) this.resize.observe(this.main);
      this.fitHeight();
    });
  }

  ngDoCheck() {
    const grid = this.page.entryGrid();
    if (this.lastGrid !== undefined && this.lastGrid !== grid) {
      this.above = new Set();
      this.zone.runOutsideAngular(() => requestAnimationFrame(() => { this.fitHeight(); this.queueUpdate(); }));
    }
    this.lastGrid = grid;
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.drag?.cancel();
    this.scroller?.removeEventListener('scroll', this.onScroll);
    this.scroller?.removeEventListener('focusin', this.onFocusIn);
    this.scroller?.removeEventListener('keydown', this.onKey, true);
    this.scroller?.style.removeProperty('--entry-h');
    this.resize?.disconnect();
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.glide);
  }

  typedAbove(): any[] {
    if (!this.above.size) return [];
    return (this.report?.safeDepartmentBlocks || [])
      .flatMap((block: any) => block.sections || [])
      .flatMap((section: any) => section.items || [])
      .filter((x: any) => this.above.has(String(this.page.trackItem(0, x))));
  }

  /**
   * Tests read downwards in five columns. Up to five sit in one row; the sixth creates a second row and pulls the
   * second test under the first, and so on, so a row is only added when the one before it is full.
   */
  aboveCell(index: number, count: number): string {
    const columns = 5, height = Math.floor(count / columns), taller = count % columns;
    const inTaller = taller * (height + 1);
    const column = index < inTaller ? Math.floor(index / (height + 1)) : taller + Math.floor((index - inTaller) / height);
    const row = index < inTaller ? index % (height + 1) : (index - inTaller) % height;
    return `${row + 1} / ${column + 1}`;
  }

  aboveTitle(items: any[]): string {
    const unchecked = items.filter(x => x.selected_for_entry === false).length;
    const empty = items.filter(x => x.selected_for_entry !== false && !this.page.typedResultText(x)).length;
    return `Typed above (${items.length - unchecked - empty})` + (empty ? ` · ${empty} no value` : '') + (unchecked ? ` · ${unchecked} unchecked` : '');
  }

  /** After a choice, put the cursor back in the box (so Enter goes on) with the buttons closed. */
  closeChips(event: Event, item: any) {
    (event.currentTarget as HTMLElement).closest('.rt-chips-wrap')?.querySelector<HTMLInputElement>('.rt-field')?.focus({ preventScroll: true });
    this.chipsClosedFor = this.page.trackItem(0, item);
  }

  flagArrow(item: any): string { const mark = this.page.resultFlagMark(item); return mark === '✓' ? '' : mark; }

  extraNote(item: any): string {
    const notes: string[] = [];
    if (item.outsource_result_value) notes.push('Outsource: ' + item.outsource_result_value);
    if (item.internal_check_value) notes.push('Internal check: ' + item.internal_check_value);
    if (this.page.testInterpretation(this.report, item)?.text !== undefined) notes.push('Interpretation edited');
    return notes.join(' · ');
  }

  leftText(): string {
    const left = this.report.selectedCount - this.page.enteredCount(this.report);
    return left ? `${left} still to type` : 'All results entered';
  }

  /** Scroll gently to the test, then put the cursor in its result box. */
  goToItem(item: any) {
    const row = this.rows().find(x => x.dataset['entryKey'] === String(this.page.trackItem(0, item)));
    if (!row) return;
    if (!this.page.entryGrid()) row.scrollIntoView({ block: 'center' });
    this.zone.runOutsideAngular(() => this.glideTo(row, () => {
      const field = row.querySelector<HTMLInputElement>('.rt-field');
      if (field && !field.disabled && !row.classList.contains('off')) this.zone.run(() => { field.focus({ preventScroll: true }); field.select(); });
    }));
  }

  private glideTo(row: HTMLElement, arrived: () => void) {
    const scroller = this.scroller;
    const stick = scroller?.querySelector<HTMLElement>('.entry-stick');
    if (!scroller) return;
    if (!stick) { arrived(); return; }
    cancelAnimationFrame(this.glide);
    const length = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 500;
    const ease = (t: number) => t < .5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    let start = 0, done = 0, stopped = false;
    // Scrolling or pressing anything takes over at once.
    const stop = () => { stopped = true; };
    const events = ['wheel', 'pointerdown', 'keydown'];
    events.forEach(name => scroller.addEventListener(name, stop, { passive: true }));
    const step = (now: number) => {
      start ||= now;
      const eased = ease(Math.min(1, (now - start) / length));
      if (!stopped) {
        // Measured every frame because the fixed card gets shorter as rows come back.
        const distance = row.getBoundingClientRect().top - stick.getBoundingClientRect().bottom - 40;
        scroller.scrollTop += done < 1 ? distance * (eased - done) / (1 - done) : 0;
        done = eased;
        if (done < 1) { this.glide = requestAnimationFrame(step); return; }
      }
      events.forEach(name => scroller.removeEventListener(name, stop));
      if (!stopped) arrived();
    };
    this.glide = requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- Dragging (Grid layout; Detailed keeps its arrows)
  private drag: RowDrag | null = null;
  private destroyed = false;

  canMoveTests(section: any): boolean { return this.page.entryGridActive() && section.itemCount > 1; }
  canMoveGroups(block: any): boolean { return this.page.entryGridActive() && (block.sections || []).length > 1; }
  canMoveDepartments(): boolean { return this.page.entryGridActive() && this.page.quickReporting && (this.report?.safeDepartmentBlocks || []).length > 1; }

  /** Pressing a name to drag it leaves the cursor in the box being typed. */
  holdCursor(event: MouseEvent, movable: boolean) { if (movable && !this.isControl(event.target)) event.preventDefault(); }
  private isControl(target: EventTarget | null): boolean { return !!(target as HTMLElement | null)?.closest?.('button, a, input, select, textarea, label'); }

  pressTest(event: PointerEvent, section: any, item: any) {
    if (this.canMoveTests(section)) this.press(event, '[data-entry-key]', (steps) => this.moveTest(item, steps));
  }

  pressGroup(event: PointerEvent, block: any, section: any) {
    if (!this.canMoveGroups(block)) return;
    this.press(event, '[data-group-key]', (steps, el) => this.dropped(el, steps, (step) => {
      const now = (this.report.safeSections || []).find((s: any) => s.key === section.key);
      if (now) this.page.moveSection(this.report, now, step);
    }), 'folded-cards');
  }

  pressDepartment(event: PointerEvent, block: any) {
    if (!this.canMoveDepartments()) return;
    this.press(event, '[data-dept-key]', (steps, el) => this.dropped(el, steps, (step) => {
      const now = (this.report.safeDepartmentBlocks || []).find((b: any) => b.key === block.key);
      if (now) this.page.moveDepartment(this.report, now, step);
    }), 'folded-departments');
  }

  /** Follow a press on a name or its dots; it becomes a drag once the pointer moves. */
  private press(event: PointerEvent, line: string, ended: (steps: number, el: HTMLElement) => void, fold?: string) {
    const target = event.target as HTMLElement;
    // A finger on a name scrolls the list; it drags by the dots.
    if (event.button !== 0 || !event.isPrimary || (event.pointerType !== 'mouse' && !target.closest('.row-grip')) || this.isControl(target)) return;
    const el = target.closest<HTMLElement>(line), shell = el?.closest<HTMLElement>('.entry-shell'), scroller = this.scroller;
    if (this.page.busy() || !el || !shell || !scroller) return;
    this.drag?.cancel();
    this.zone.runOutsideAngular(() => {
      const hooks: RowDragHooks = {
        scroller,
        fold,
        view: () => ({
          top: scroller.querySelector('.entry-stick')?.getBoundingClientRect().bottom ?? 0,
          bottom: scroller.querySelector('.button-row')?.getBoundingClientRect().top ?? window.innerHeight,
        }),
        started: () => {
          cancelAnimationFrame(this.glide);
          shell.classList.add('dragging');
          this.zone.run(() => { this.page.resultOptionPanelKey = ''; this.cdr.detectChanges(); });
        },
        ended: (steps) => {
          shell.classList.remove('dragging');
          if (!this.destroyed) this.zone.run(() => ended(this.page.busy() ? 0 : steps, el));
        },
      };
      this.drag = new RowDrag(event, el, hooks);
    });
  }

  private dropped(el: HTMLElement, steps: number, one: (step: number) => void) {
    for (let i = 0; i < Math.abs(steps); i++) one(Math.sign(steps));
    this.cdr.detectChanges();
    if (steps) glow(el);
    this.queueUpdate();
  }

  /** Move a test by this many places in its card (0 slides it back), then put the cursor in its box with the options closed. */
  private moveTest(item: any, steps: number) {
    const key = this.page.trackItem(0, item);
    const find = () => this.rows().find(row => row.dataset['entryKey'] === String(key));
    const held = find();
    if (!held) return;
    slideLines(held, () => {
      for (let i = 0; i < Math.abs(steps); i++) this.page.moveItem(this.report, item, Math.sign(steps));
      this.cdr.detectChanges();
    }, !!steps, () => this.queueUpdate());
    if (!steps) return;
    setTimeout(() => {
      const row = find();
      if (!row) return;
      const field = row.querySelector<HTMLInputElement>('.rt-field:not([disabled])');
      field?.focus({ preventScroll: true });
      this.chipsClosedFor = key;
      this.page.closeOptionPanel(this.report, item);
      this.page.closeSearchPanel(this.report, item);
      this.keepVisible(field || row);
      this.cdr.markForCheck();
    });
  }

  /** Range and remarks stay on one line of text, as they do in the detailed layout. */
  pasteOneLine(event: ClipboardEvent) {
    const text = event.clipboardData?.getData('text/plain') || '';
    if (!/[\r\n]/.test(text)) return;
    event.preventDefault();
    document.execCommand('insertText', false, text.replace(/\s*[\r\n]+\s*/g, ' '));
  }

  private rows(): HTMLElement[] { return Array.from(this.scroller?.querySelectorAll<HTMLElement>('[data-entry-key]') || []); }

  private fitHeight() {
    if (!this.scroller || !this.main || !this.page.entryGrid()) return;
    const top = this.scroller.getBoundingClientRect().top - this.main.getBoundingClientRect().top + this.main.scrollTop;
    this.scroller.style.setProperty('--entry-h', Math.max(420, Math.floor(this.main.clientHeight - top - 12)) + 'px');
  }

  private queueUpdate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.updateAbove(); });
  }

  private updateAbove() {
    const stick = this.scroller?.querySelector<HTMLElement>('.entry-stick');
    // While something is dragged the rows are out of their places; this runs again when it is dropped.
    if (!stick || this.drag?.active) return;
    const edge = stick.getBoundingClientRect().bottom;
    const next = new Set<string>();
    for (const row of this.rows()) {
      const box = row.getBoundingClientRect();
      if (box.top + Math.min(box.height, 34) / 2 >= edge) break;
      next.add(row.dataset['entryKey'] || '');
    }
    if (next.size === this.above.size && [...next].every(key => this.above.has(key))) return;
    // The card changes height with its rows; after moving to a box, keep that box clear of it.
    if (Date.now() - this.focusedAt < 500 && document.activeElement) this.keepVisible(document.activeElement as HTMLElement);
    const grew = next.size > this.above.size;
    this.zone.run(() => { this.above = next; this.cdr.markForCheck(); });
    if (grew) {
      const list = this.scroller?.querySelector<HTMLElement>('.typed-above-list');
      const newest = list?.lastElementChild;
      if (list && newest) {
        const view = list.getBoundingClientRect(), cell = newest.getBoundingClientRect();
        if (cell.bottom > view.bottom) list.scrollTop += cell.bottom - view.bottom;
        else if (cell.top < view.top) list.scrollTop -= view.top - cell.top;
      }
    }
  }

  private keepVisible(target: HTMLElement) {
    if (!this.page.entryGrid()) return;
    const row = target.closest<HTMLElement>('[data-entry-key]');
    if (row) requestAnimationFrame(() => { this.showRow(row); this.followOpenList(); });
  }

  /** An open option list floats over the page; make it line up with its box again after rows move. */
  private followOpenList() {
    setTimeout(() => { if (document.querySelector('.rt-options-overlay')) window.dispatchEvent(new Event('resize')); }, 60);
  }

  /** Scroll only as far as needed to clear the fixed areas above and below. */
  private showRow(row: HTMLElement) {
    const stick = this.scroller?.querySelector<HTMLElement>('.entry-stick');
    const foot = this.scroller?.querySelector<HTMLElement>('.button-row');
    if (!this.scroller || !stick || !foot || this.drag?.active) return;
    const box = row.getBoundingClientRect();
    const top = stick.getBoundingClientRect().bottom + 4;
    // Leave room under the row for its option buttons.
    const bottom = foot.getBoundingClientRect().top - (row.querySelector('.rt-chips') ? 90 : 8);
    if (box.top < top) this.scroller.scrollTop -= top - box.top;
    else if (box.bottom > bottom) this.scroller.scrollTop += Math.min(box.bottom - bottom, box.top - top);
  }

  /** Ctrl+S saves the draft, Ctrl+Enter submits or finishes. */
  @HostListener('document:keydown', ['$event'])
  onSaveKey(event: KeyboardEvent) {
    const save = event.key.toLowerCase() === 's', finish = event.key === 'Enter';
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || (!save && !finish)) return;
    if (document.querySelector('dialog[open], .modal-backdrop, div.dialog-backdrop')) return;
    event.preventDefault();
    if (event.repeat) return;
    // Leaving the box first keeps what was just typed.
    (document.activeElement as HTMLElement | null)?.blur();
    this.scroller?.querySelector<HTMLButtonElement>(`[data-shortcut="${save ? 'save' : 'finish'}"]`)?.click();
  }

  /** Enter goes to the next result, in both layouts; Up and Down move between plain result boxes. */
  private handleKey(event: KeyboardEvent) {
    const field = event.target as HTMLInputElement;
    if (!field.classList?.contains('rt-field') || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) { if (event.key === 'Enter' && field.closest('.rt-picker')) { event.stopPropagation(); this.onSaveKey(event); } return; }
    const picker = !!field.closest('.rt-picker');
    const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
    if (picker && arrow) { this.pickedByArrow = true; return; }
    if (arrow && field.type !== 'text') return;
    if (event.key !== 'Enter' && !arrow) return;
    // Enter on an empty option box must skip it, not fill in the first option.
    const skipping = picker && !field.value.trim() && !this.pickedByArrow;
    if (!picker || skipping) { event.preventDefault(); if (skipping) event.stopPropagation(); }
    setTimeout(() => this.focusNext(field, event.key === 'ArrowUp' ? -1 : 1));
  }

  private focusNext(field: HTMLInputElement, step: number) {
    const fields = this.rows().filter(row => !row.classList.contains('off') || row.contains(field)).map(row => row.querySelector<HTMLInputElement>('.rt-field')).filter((x): x is HTMLInputElement => !!x && !x.disabled);
    const next = fields[fields.indexOf(field) + step];
    if (!next || !fields.includes(field)) return;
    this.zone.run(() => { next.focus({ preventScroll: true }); next.select(); });
    if (!this.page.entryGrid()) next.closest('[data-entry-key]')?.scrollIntoView({ block: 'nearest' });
  }
}
