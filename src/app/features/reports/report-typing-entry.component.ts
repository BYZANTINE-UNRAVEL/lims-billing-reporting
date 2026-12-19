import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatMenuModule } from '@angular/material/menu';
import { OverlayModule } from '@angular/cdk/overlay';
import { NarrativeReportEditorComponent } from '../../shared/narrative-report-editor.component';

@Component({
  selector: 'app-report-typing-entry',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MatMenuModule, OverlayModule, NarrativeReportEditorComponent],
  template: `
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

                <ng-container *ngFor="let block of (page.quickReporting ? report.safeDepartmentBlocks : [{ key: '_all', name: '', order: 0, sections: report.safeSections }]); trackBy: page.trackDepartmentBlock">
                <div class="department-block" [class.flat-block]="!page.quickReporting">
                  <div class="department-block-head" *ngIf="page.quickReporting">
                    <div class="department-block-title">
                      <h3>{{block.name}}</h3>
                      <p>{{block.sections.length}} card{{block.sections.length === 1 ? '' : 's'}} · dept order {{block.order}}</p>
                    </div>
                    <div class="profile-actions">
                      <button type="button" class="icon-mini" title="Move department up" (click)="page.moveDepartment(report, block, -1)" [disabled]="page.busy()">↑</button>
                      <button type="button" class="icon-mini" title="Move department down" (click)="page.moveDepartment(report, block, 1)" [disabled]="page.busy()">↓</button>
                    </div>
                  </div>
                <div class="department-card profile-card" *ngFor="let section of block.sections; trackBy: page.trackSection" draggable="true" (dragstart)="page.startSectionDrag($event,section)" (dragover)="page.allowSectionDrop($event)" (drop)="page.dropSection(report, section)">
                  <div class="department-head profile-head compact-report-head">
                    <div class="profile-title"><span class="drag profile-drag" [title]="page.quickReporting ? 'Drag card to reorder within this department (profiles and singles)' : 'Drag profile/test card to change report order'">⋮⋮</span><label class="compact-group-check"><input type="checkbox" [checked]="page.sectionAllSelected(section)" [indeterminate]="page.sectionPartiallySelected(section)" (change)="page.toggleSectionSelection(report, section, $any($event.target).checked)"><span></span></label><div><h4>{{section.name}}</h4><p>{{page.sectionKindLabel(section)}} · {{page.sectionSelectedCount(section)}}/{{section.itemCount}} selected · {{section.entered}}/{{section.itemCount}} entered</p></div></div>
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
                  <div class="result-row compact-result-row" *ngIf="!page.isInnerHeading(x)" [class.off]="x.selected_for_entry===false" [class.highlight]="page.truthy(x.highlight_parameter)" [class.result-picker-open]="page.isOptionPanelOpen(report,x) || page.isSearchPanelOpen(report,x)">
                    <label class="compact-test-check" [title]="x.selected_for_entry===false ? (page.isQuickFinishedEdit(report) ? 'Excluded from finished PDF (values kept unless Return to Pending is on)' : 'Type later') : (page.isQuickFinishedEdit(report) ? 'Included in finished PDF' : 'Selected for entry')"><input type="checkbox" [formControl]="page.itemFieldControl(report,x,'selected_for_entry','selection')"><span></span></label>
                    <div class="order-actions" title="Test position override inside this card">
                      <span class="drag">⋮⋮</span>
                      <button type="button" class="icon-mini" title="Move test up" (click)="page.moveItem(report,x,-1)" [disabled]="page.busy()">↑</button>
                      <button type="button" class="icon-mini" title="Move test down" (click)="page.moveItem(report,x,1)" [disabled]="page.busy()">↓</button>
                    </div>
                    <div class="result-name"><b>{{x.test_name}}</b><small *ngIf="!page.quickReporting">{{x.department_name || section.name}}</small><small *ngIf="page.quickReporting && section.kind === 'SINGLE'">{{section.department || x.department_name}}</small><small *ngIf="page.quickReporting && section.kind === 'PROFILE'">{{section.department || x.department_name}}</small><small class="sample-id-line" *ngIf="page.sampleIdLabel(x)">Sample: {{page.sampleIdLabel(x)}}</small><div class="badges"><span *ngIf="page.truthy(x.highlight_parameter)">Highlight</span><span *ngIf="x.has_formula || x.formula_expression">Calculated</span><span *ngIf="page.isOutsourceItem(x)">Outsource</span><span *ngIf="x.internal_check_required">Internal check</span><span *ngIf="x.recheck_mode && x.recheck_mode !== 'NONE'">Recheck {{x.recheck_mode}}</span></div></div>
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
                            <div class="rt-chips-wrap">
                              <div class="rt-chips" role="listbox" [attr.aria-label]="(x.test_name || 'Result') + ' options'">
                                <button type="button" class="rt-chip" role="option"
                                  *ngFor="let opt of page.chipChoices(x); trackBy: page.trackResultOption"
                                  [class.selected]="page.chipIsSelected(x,opt)"
                                  [attr.aria-selected]="page.chipIsSelected(x,opt)"
                                  [disabled]="page.isResultLocked(x)"
                                  (click)="page.commitChipResult($event,report,x,opt)">{{page.optionChoiceLabel(opt)}}</button>
                                <button type="button" class="rt-chip rt-chip-clear" *ngIf="page.chipHasValue(x)" [disabled]="page.isResultLocked(x)" title="Clear result" (click)="page.clearChipResult($event,report,x)">Clear</button>
                              </div>
                              <input class="rt-field rt-chip-type" type="text"
                                *ngIf="page.isOptionInput(x); else chipSearchType"
                                [formControl]="page.optionTextControl(report,x)"
                                placeholder="Or type a value"
                                autocomplete="off"
                                title="Type a custom value when no chip matches">
                              <ng-template #chipSearchType>
                                <input class="rt-field rt-chip-type" type="text"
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
                                  [cdkConnectedOverlayScrollStrategy]="resultOverlayScrollStrategy"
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
                                    [cdkConnectedOverlayScrollStrategy]="resultOverlayScrollStrategy"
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
                    <label class="small-field">Range<input [formControl]="page.itemFieldControl(report,x,'normal_range')" placeholder="Reference"></label>
                    <label class="small-field">Remarks<input [formControl]="page.itemFieldControl(report,x,'recheck_remarks')" placeholder="Test remarks"></label>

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
                    <div class="interp-editor" *ngIf="entry.enabled && entry.open">
                      <p>Changes here apply to this report only. The Masters text stays the same.</p>
                      <app-narrative-report-editor [ngModel]="entry.html" (ngModelChange)="page.editInterpretation(entry,$event)" [ngModelOptions]="{standalone:true}" [defaultFontFamily]="page.interpretationFontFamily" [defaultFontSize]="page.interpretationFontSize"></app-narrative-report-editor>
                    </div>
                  </div>
                </ng-template>

                <div class="button-row">
                  <button class="btn ghost" *ngIf="!page.quickReporting" type="button" (click)="page.saveResultDraft()" [disabled]="page.busy() || !report.selectedCount">Save Draft</button>
                  <button class="btn primary" *ngIf="!page.quickReporting" type="button" (click)="page.submitForApproval()" [disabled]="page.busy() || !report.selectedCount">Submit for Approval</button>
                  <button class="btn primary" *ngIf="page.quickReporting" type="button" (click)="page.quickFinishSelected()" [disabled]="page.busy() || !report.selectedCount">{{page.quickFinishButtonLabel(report)}}</button>
                </div>
  `,
  styleUrls: ['./report-typing-page.component.scss'],
  styles: [`
    :host { display: contents; }
    .interp-row { margin: 2px 0 8px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--row); }
    .interp-row.off { opacity: .75; }
    .interp-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
    .interp-tag { padding: 2px 8px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 800; }
    .interp-note, .interp-editor p { color: var(--muted); font-size: 11px; }
    .interp-actions { display: flex; gap: 6px; margin-left: auto; }
    .interp-editor p { margin: 8px 0; }
  `]
})
export class ReportTypingEntryComponent {
  /** Parent Report Typing page (methods + signals). */
  @Input({ required: true }) page!: any;
  @Input({ required: true }) report!: any;
}
