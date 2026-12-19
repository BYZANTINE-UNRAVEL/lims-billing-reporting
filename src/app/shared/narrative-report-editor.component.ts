import { CommonModule } from '@angular/common';
import {
  AfterViewInit, Component, ElementRef, EventEmitter, ExistingProvider, forwardRef, HostListener,
  Input, OnDestroy, Output, ViewChild, computed, signal
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import {
  BUNDLED_REPORT_FONTS,
  DEFAULT_NARRATIVE_FONT_FAMILY,
  DEFAULT_NARRATIVE_FONT_SIZE,
  DEFAULT_NARRATIVE_HEIGHT_PX,
  DEFAULT_NARRATIVE_LETTER_SPACING_PX,
  DEFAULT_NARRATIVE_LINE_HEIGHT,
  NARRATIVE_FONT_SIZES,
  NARRATIVE_LINE_BREAK_OPTIONS,
  NARRATIVE_LINE_HEIGHT_OPTIONS,
  NARRATIVE_WORD_BREAK_OPTIONS,
  narrativeEditorCssFontFamily,
  nearestNarrativeFontSize,
  normalizeBundledReportFont,
  normalizeNarrativeFontSize,
  normalizeNarrativeHeightPx,
  normalizeNarrativeLetterSpacingPx,
  normalizeNarrativeLineBreak,
  normalizeNarrativeLineHeight,
  normalizeNarrativeWordBreak,
  type NarrativeLineBreak,
  type NarrativeWordBreak,
} from './narrative.model';
import { DateTimeSettingsService } from './date-time-settings.service';
import { isMicrosoftWordHtml, preparePastedNarrativeHtml, cssFontSizeToPt } from './narrative-paste-html';
import { cleanNarrativeFragment, legacyFontPxToPt, prepareNarrativeImage, screenFontPxToPt } from './narrative-html-cleanup';

type NarrativeListKind = 'disc' | 'circle' | 'square' | 'decimal' | 'lower-alpha' | 'upper-alpha' | 'lower-roman' | 'upper-roman';

export const NARRATIVE_EDITOR_VALUE_ACCESSOR: ExistingProvider = {
  provide: NG_VALUE_ACCESSOR,
  useExisting: forwardRef(() => NarrativeReportEditorComponent),
  multi: true,
};

@Component({
  selector: 'app-narrative-report-editor',
  standalone: true,
  imports: [CommonModule],
  providers: [NARRATIVE_EDITOR_VALUE_ACCESSOR],
  template: `
    <div class="narrative-editor" [class.locked]="locked">
      <div class="toolbar" *ngIf="!locked" (mousedown)="onToolbarMouseDown($event)">
        <div class="toolbar-row">
          <span class="toolbar-group">
            <button type="button" title="Undo" (click)="format('undo')">↺</button>
            <button type="button" title="Redo" (click)="format('redo')">↻</button>
          </span>
          <label class="toolbar-field">Font
            <select [value]="displayFont()" (change)="setFont($any($event.target).value)">
              <option *ngFor="let f of fontOptions" [value]="f.value">{{ f.label }}</option>
            </select>
          </label>
          <label class="toolbar-field">Size (pt)
            <select [value]="'' + displaySize()" (change)="setFontSize($any($event.target).value)">
              <option *ngFor="let s of fontSizes" [value]="'' + s">{{ s }}</option>
            </select>
          </label>
          <span class="toolbar-group">
            <button type="button" title="Smaller" (click)="nudgeFontSize(-1)">A−</button>
            <button type="button" title="Larger" (click)="nudgeFontSize(1)">A+</button>
          </span>
          <label class="toolbar-field color-field">Color
            <input type="color" [value]="activeColor()" (input)="setColor($any($event.target).value)" title="Font color">
          </label>
          <label class="toolbar-field color-field">Highlight
            <span class="color-with-clear">
              <input type="color" [value]="activeHighlight()" (input)="setHighlight($any($event.target).value)" title="Highlight selected text">
              <button type="button" title="Remove highlight from selected word or sentence" (click)="clearHighlight()">None</button>
            </span>
          </label>
          <span class="toolbar-group">
            <button type="button" title="Bold" [class.on]="marks().bold" (click)="format('bold')"><b>B</b></button>
            <button type="button" title="Italic" [class.on]="marks().italic" (click)="format('italic')"><i>I</i></button>
            <button type="button" title="Underline" [class.on]="marks().underline" (click)="format('underline')"><u>U</u></button>
            <button type="button" title="Strikethrough" [class.on]="marks().strike" (click)="format('strikeThrough')"><s>S</s></button>
            <button type="button" title="Subscript" [class.on]="marks().sub" (click)="format('subscript')">x<sub>2</sub></button>
            <button type="button" title="Superscript" [class.on]="marks().sup" (click)="format('superscript')">x<sup>2</sup></button>
            <button type="button" title="Clear formatting" (click)="format('removeFormat')">Clear</button>
          </span>
        </div>
        <div class="toolbar-row">
          <span class="toolbar-group">
            <button type="button" title="Align left" [class.on]="marks().align==='left'" (click)="format('justifyLeft')">Left</button>
            <button type="button" title="Align center" [class.on]="marks().align==='center'" (click)="format('justifyCenter')">Center</button>
            <button type="button" title="Align right" [class.on]="marks().align==='right'" (click)="format('justifyRight')">Right</button>
            <button type="button" title="Justify" [class.on]="marks().align==='justify'" (click)="format('justifyFull')">Justify</button>
            <button type="button" title="Decrease indent" (click)="format('outdent')">⇤</button>
            <button type="button" title="Increase indent" (click)="format('indent')">⇥</button>
          </span>
          <span class="toolbar-group">
            <button type="button" title="Heading 1" [class.on]="marks().heading==='h1'" (click)="format('formatBlock','h1')">H1</button>
            <button type="button" title="Heading 2" [class.on]="marks().heading==='h2'" (click)="format('formatBlock','h2')">H2</button>
            <button type="button" title="Heading 3" [class.on]="marks().heading==='h3'" (click)="format('formatBlock','h3')">H3</button>
            <button type="button" title="Paragraph" [class.on]="marks().heading==='p'" (click)="format('formatBlock','p')">P</button>
            <button type="button" title="Quote" [class.on]="marks().heading==='blockquote'" (click)="format('formatBlock','blockquote')">Quote</button>
            <button type="button" title="Preformatted" [class.on]="marks().heading==='pre'" (click)="format('formatBlock','pre')">Pre</button>
            <button type="button" title="New paragraph / extra spacing" (click)="format('insertParagraph')">¶</button>
          </span>
          <span class="toolbar-group">
            <button type="button" title="Bullet list" (click)="insertList('disc')">•</button>
            <button type="button" title="Circle bullets" (click)="insertList('circle')">○</button>
            <button type="button" title="Square bullets" (click)="insertList('square')">■</button>
            <button type="button" title="Numbered 1. 2. 3." (click)="insertList('decimal')">1.</button>
            <button type="button" title="a. b. c." (click)="insertList('lower-alpha')">a.</button>
            <button type="button" title="A. B. C." (click)="insertList('upper-alpha')">A.</button>
            <button type="button" title="i. ii. iii." (click)="insertList('lower-roman')">i.</button>
            <button type="button" title="I. II. III." (click)="insertList('upper-roman')">I.</button>
          </span>
        </div>
        <div class="toolbar-row">
          <span class="toolbar-group">
            <button type="button" title="Insert image" (click)="pickImage()">Image</button>
            <div class="table-tool">
              <button type="button" title="Insert table" (click)="toggleTablePicker($event)">Table</button>
              <div class="table-picker" *ngIf="tablePickerOpen()" (mousedown)="$event.stopPropagation()" (click)="$event.stopPropagation()">
                <div class="table-picker-grid">
                  <button type="button" *ngFor="let cell of tablePickerCells"
                    [class.on]="cell.r <= tableHover().r && cell.c <= tableHover().c"
                    (mouseenter)="tableHover.set({ r: cell.r, c: cell.c })"
                    (click)="insertTable(cell.r, cell.c)"></button>
                </div>
                <small>{{ tableHover().r }} × {{ tableHover().c }}</small>
              </div>
            </div>
            <button type="button" title="Horizontal line" (click)="insertHtml('<hr>')">Line</button>
            <button type="button" title="Page break in PDF" (click)="insertPageBreak()">Break</button>
            <div class="table-tool">
              <button type="button" title="Insert link" (click)="toggleLinkPicker($event)">Link</button>
              <div class="mini-pop" *ngIf="linkPickerOpen()" (mousedown)="$event.stopPropagation()" (click)="$event.stopPropagation()">
                <input type="text" [value]="linkUrl()" (input)="linkUrl.set($any($event.target).value)" placeholder="https://">
                <button type="button" (click)="applyLink()">Apply</button>
                <button type="button" (click)="format('unlink')">Remove</button>
              </div>
            </div>
            <div class="table-tool">
              <button type="button" title="Special characters" (click)="toggleCharPicker($event)">Ω</button>
              <div class="char-picker" *ngIf="charPickerOpen()" (mousedown)="$event.stopPropagation()" (click)="$event.stopPropagation()">
                <button type="button" *ngFor="let ch of specialChars" (click)="insertText(ch)">{{ ch }}</button>
              </div>
            </div>
            <button type="button" title="Insert today's date (Indian format from Settings)" (click)="insertText(todayDate())">Date</button>
            <input #imageFile type="file" accept="image/*" hidden (change)="onImageFile($event)">
          </span>
          <span class="toolbar-group" *ngIf="marks().inTable">
            <button type="button" title="Row above" (click)="addTableRow('above')">Row+</button>
            <button type="button" title="Row below" (click)="addTableRow('below')">Row↓</button>
            <button type="button" title="Delete row" (click)="deleteTableRow()">Row−</button>
            <button type="button" title="Column left" (click)="addTableCol('left')">Col+</button>
            <button type="button" title="Column right" (click)="addTableCol('right')">Col→</button>
            <button type="button" title="Delete column" (click)="deleteTableCol()">Col−</button>
            <button type="button" title="Full borders" (click)="setTableBorder('full')">▦</button>
            <button type="button" title="Outer border" (click)="setTableBorder('outer')">□</button>
            <button type="button" title="No border" (click)="setTableBorder('none')">▢</button>
          </span>
          <span class="toolbar-group" *ngIf="selectedImgEl">
            <button type="button" title="Image left" (click)="alignImage('left')">Img L</button>
            <button type="button" title="Image center" (click)="alignImage('center')">Img C</button>
            <button type="button" title="Image right" (click)="alignImage('right')">Img R</button>
          </span>
          <label class="toolbar-field">Line height
            <select (change)="setLineHeight($any($event.target).value)">
              <option *ngFor="let opt of lineHeightChoices()" [value]="opt.value" [selected]="opt.value === displayLineHeight()">{{ opt.label }}</option>
            </select>
          </label>
          <label class="toolbar-field">Line break
            <select [value]="displayLineBreak()" (change)="setLineBreak($any($event.target).value)">
              <option *ngFor="let opt of lineBreakOptions" [value]="opt.value">{{ opt.label }}</option>
            </select>
          </label>
          <label class="toolbar-field">Word break
            <select [value]="displayWordBreak()" (change)="setWordBreak($any($event.target).value)">
              <option *ngFor="let opt of wordBreakOptions" [value]="opt.value">{{ opt.label }}</option>
            </select>
          </label>
          <label class="toolbar-field">Letter spacing
            <input type="number" min="0" max="5" step="0.1" [value]="displayLetterSpacing()"
              (change)="setLetterSpacing($any($event.target).value)">
          </label>
        </div>
      </div>
      <div class="notice" *ngIf="notice()" role="status">{{ notice() }} <button type="button" (click)="notice.set('')">Dismiss</button></div>
      <div class="surface-wrap">
        <div class="surface-page">
          <div #surface class="surface" contenteditable="true" [attr.contenteditable]="locked ? 'false' : 'true'"
            [style.min-height.px]="heightPx()"
            [style.font-family]="surfaceFontFamily()"
            [style.font-size.pt]="surfaceFontSize()"
            [style.line-height]="displayLineHeight()"
            [style.letter-spacing.px]="displayLetterSpacing()"
            [style.word-break]="displayWordBreak()"
            [style.overflow-wrap]="displayLineBreak() === 'anywhere' ? 'anywhere' : 'break-word'"
            [style.white-space]="displayLineBreak() === 'preserve' ? 'pre-wrap' : 'normal'"
            (input)="onInput()" (keydown)="onSurfaceKeydown($event)" (keyup)="onKeyup()" (mouseup)="syncToolbarFromSelection()" (blur)="onTouched()"
            (click)="onSurfaceClick($event)" (paste)="onPaste($event)" (scroll)="syncImageHandle()"></div>
        </div>
        <button type="button" class="img-resize-handle" *ngIf="selectedImgEl"
          [style.left.px]="imageHandle().x" [style.top.px]="imageHandle().y"
          (mousedown)="startImageResize($event)" title="Drag to resize"></button>
        <div class="suggest" *ngIf="matches().length">
          <button type="button" *ngFor="let s of matches()" (mousedown)="insertSuggestion($event, s)">
            <b>{{ s.trigger_text }}</b>
            <small>{{ s.suggestion_text }}</small>
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .narrative-editor{border:1px solid var(--border);border-radius:14px;overflow:hidden;background:var(--panel)}
    .toolbar{display:flex;flex-direction:column;gap:6px;padding:8px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--row) 70%,transparent)}
    .toolbar-row{display:flex;flex-wrap:wrap;gap:6px;align-items:end}
    .toolbar-group{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding-right:6px;margin-right:2px;border-right:1px solid var(--border)}
    .toolbar-group:last-child{border-right:0}
    .toolbar button,.toolbar select,.toolbar input{height:30px;border-radius:8px;border:1px solid var(--border);background:var(--input);color:var(--text);padding:0 8px;font-weight:800;cursor:pointer;pointer-events:auto}
    .toolbar button.on{border-color:color-mix(in srgb,var(--accent) 55%,var(--border));background:color-mix(in srgb,var(--accent) 16%,var(--input));color:var(--accent)}
    .toolbar input[type=number]{width:68px}
    .toolbar input[type=color]{width:42px;padding:2px;cursor:pointer}
    .color-with-clear{display:flex;gap:4px;align-items:center}
    .color-with-clear button{height:30px;padding:0 8px;font-size:11px;font-weight:800}
    .toolbar-field{display:grid;gap:2px;font-size:10px;font-weight:800;color:var(--muted)}
    .toolbar-field select{min-width:120px}
    .surface-wrap{position:relative;overflow:auto;padding:14px 12px;background:#d3d6da;scrollbar-width:thin}
    .surface-wrap::-webkit-scrollbar{width:8px;height:8px}
    .surface-wrap::-webkit-scrollbar-thumb{background:#9aa0a6;border-radius:8px}
    .surface-page{width:210mm;min-width:210mm;max-width:210mm;margin:0 auto;background:#fff;color:#111;box-shadow:0 1px 3px rgba(0,0,0,.2),0 8px 24px rgba(0,0,0,.12)}
    .surface{min-height:280px;padding:12.7mm 8.8mm;outline:0;font-size:9pt;font-weight:400;line-height:1.15;color:#111;background:#fff;font-family:Roboto, "Segoe UI", sans-serif;user-select:text;cursor:text;-webkit-user-select:text}
    /* Surface content is pasted/loaded HTML without Angular's _ngcontent attribute, so these rules
       must use ::ng-deep or they never apply (the app's global p/table CSS leaks in instead).
       Values mirror the PDF builder so the editor shows what the PDF prints.
       No :is() here: Angular's style shim still scopes selectors inside :is() after ::ng-deep, so they never match. */
    :host ::ng-deep .surface p,:host ::ng-deep .surface div,:host ::ng-deep .surface h1,:host ::ng-deep .surface h2,:host ::ng-deep .surface h3,:host ::ng-deep .surface h4,:host ::ng-deep .surface h5,:host ::ng-deep .surface h6{margin-top:0;margin-right:0;margin-left:0;margin-bottom:0;min-height:1lh}
    :host ::ng-deep .surface h1{font-size:calc(1em + 6pt);font-weight:800}
    :host ::ng-deep .surface h2{font-size:calc(1em + 5pt);font-weight:800}
    :host ::ng-deep .surface h3{font-size:calc(1em + 4pt);font-weight:800}
    :host ::ng-deep .surface h4,:host ::ng-deep .surface h5,:host ::ng-deep .surface h6{font-size:calc(1em + 3pt);font-weight:800}
    :host ::ng-deep .surface ul,:host ::ng-deep .surface ol{margin:0;padding-left:18pt}
    :host ::ng-deep .surface li{margin:0}
    :host ::ng-deep .surface table{width:auto;margin:2pt 0 3pt;border-collapse:collapse}
    :host ::ng-deep .surface table:not(.narrative-table) td,:host ::ng-deep .surface table:not(.narrative-table) th{padding:4.5pt 6pt;border:0.5pt solid #94a3b8;text-align:inherit}
    :host ::ng-deep .surface table[border="0"]:not(.narrative-table) td,:host ::ng-deep .surface table[border="0"]:not(.narrative-table) th{border:0}
    :host ::ng-deep .surface table.narrative-table{width:100%;table-layout:fixed}
    :host ::ng-deep .surface table.narrative-table td,:host ::ng-deep .surface table.narrative-table th{border:0.5pt solid #94a3b8;padding:4.5pt 6pt;vertical-align:top;text-align:inherit}
    :host ::ng-deep .surface table[data-border-mode="none"] td,:host ::ng-deep .surface table[data-border-mode="none"] th{border-color:transparent}
    .surface ul,.surface ol{margin:.35em 0;padding-left:1.6em}
    .surface li{margin:.65em 0;line-height:inherit}
    .surface ul{list-style:disc}
    .surface ul[style*="circle"],.surface ul.circle{list-style-type:circle}
    .surface ul[style*="square"],.surface ul.square{list-style-type:square}
    .surface ol{list-style:decimal}
    .surface ol[type="a"]{list-style-type:lower-alpha}
    .surface ol[type="A"]{list-style-type:upper-alpha}
    .surface ol[type="i"]{list-style-type:lower-roman}
    .surface ol[type="I"]{list-style-type:upper-roman}
    .surface blockquote{margin:.4em 0 .4em 16px;padding:.2em 0 .2em 12px;border-left:3px solid color-mix(in srgb,var(--accent) 55%,var(--border));color:var(--muted);font-style:italic}
    .surface pre{margin:.4em 0;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--row);white-space:pre-wrap;font-family:ui-monospace,Consolas,monospace;font-size:10pt}
    .surface hr{border:0;border-top:1px solid #94a3b8;margin:12px 0}
    .surface hr.page-break{border-top:2px dashed var(--accent);margin:18px 0}
    .surface a{color:#2563eb;text-decoration:underline}
    .surface mark{background:#fff59d;padding:0 .1em}
    .surface sub,.surface sup{font-size:8pt}
    .surface img.narrative-img{display:inline-block;vertical-align:top;margin:0 8px 8px 0;max-width:100%;height:auto;cursor:default}
    .surface img.narrative-img.selected{outline:2px solid var(--accent);outline-offset:2px}
    .surface img.align-center{display:block;margin:0 auto 8px}
    .surface img.align-right{display:block;margin:0 0 8px auto}
    .surface table.narrative-table{border-collapse:collapse;width:100%;margin:8px 0;table-layout:fixed}
    .surface table.narrative-table th,.surface table.narrative-table td{border:1px solid #94a3b8;padding:6px 8px;min-width:48px;min-height:22px;vertical-align:top}
    .surface table.narrative-table th{font-weight:900;background:color-mix(in srgb,var(--row) 80%,transparent)}
    .surface table[data-border-mode="none"] th,.surface table[data-border-mode="none"] td{border-color:transparent}
    .surface table[data-border-mode="outer"] th,.surface table[data-border-mode="outer"] td{border-color:transparent}
    .surface table[data-border-mode="outer"]{border:1px solid #94a3b8}
    .table-tool{position:relative}
    .table-picker,.mini-pop,.char-picker{position:absolute;left:0;top:calc(100% + 6px);z-index:8;padding:8px;border:1px solid var(--border);border-radius:12px;background:var(--panel);box-shadow:0 12px 28px rgba(0,0,0,.28)}
    .table-picker-grid{display:grid;grid-template-columns:repeat(6,14px);gap:3px}
    .table-picker-grid button{width:14px;height:14px;padding:0;border-radius:3px;background:var(--input)}
    .table-picker-grid button.on,.char-picker button:hover{background:var(--accent);border-color:var(--accent);color:#fff}
    .table-picker small{display:block;margin-top:6px;text-align:center;color:var(--muted);font-size:11px;font-weight:800}
    .mini-pop{display:flex;gap:6px;align-items:center;min-width:260px}
    .mini-pop input{min-width:160px}
    .char-picker{display:grid;grid-template-columns:repeat(8,28px);gap:4px;width:max-content}
    .char-picker button{width:28px;padding:0;font-size:14px}
    .img-resize-handle{position:absolute;width:12px;height:12px;border:2px solid #fff;background:var(--accent);border-radius:2px;padding:0;cursor:nwse-resize;z-index:6;box-shadow:0 0 0 1px rgba(15,23,42,.35)}
    .suggest{position:absolute;left:16px;bottom:12px;min-width:280px;max-height:180px;overflow:auto;border:1px solid var(--border);border-radius:10px;background:var(--panel);box-shadow:0 12px 30px rgba(0,0,0,.25);z-index:5}
    .suggest button{display:grid;width:100%;text-align:left;border:0;border-bottom:1px solid var(--border);background:transparent;color:var(--text);padding:8px 10px;cursor:pointer}
    .suggest button:hover{background:color-mix(in srgb,var(--accent) 12%,transparent)}
    .locked .surface{opacity:.85}
    .notice{display:flex;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--border);color:var(--text);background:color-mix(in srgb,#f59e0b 18%,var(--panel));font-size:12px;font-weight:700}
    .notice button{border:0;background:transparent;color:var(--accent);font-weight:800;cursor:pointer}
  `]
})
export class NarrativeReportEditorComponent implements ControlValueAccessor, AfterViewInit, OnDestroy {
  @Input() suggestions: any[] = [];
  @Input() minHeightPx: number | string | null = DEFAULT_NARRATIVE_HEIGHT_PX;
  @Input() defaultLineHeight: number | string | null = DEFAULT_NARRATIVE_LINE_HEIGHT;
  @Input() defaultFontFamily: string | null = DEFAULT_NARRATIVE_FONT_FAMILY;
  @Input() defaultFontSize: number | string | null = DEFAULT_NARRATIVE_FONT_SIZE;
  @Input() defaultLineBreak: NarrativeLineBreak | string | null = 'normal';
  @Input() defaultWordBreak: NarrativeWordBreak | string | null = 'normal';
  @Input() defaultLetterSpacingPx: number | string | null = DEFAULT_NARRATIVE_LETTER_SPACING_PX;
  @Input() disabled = false;
  @Output() suggestionUsed = new EventEmitter<any>();
  @ViewChild('surface') surface?: ElementRef<HTMLDivElement>;
  @ViewChild('imageFile') imageFile?: ElementRef<HTMLInputElement>;
  private formDisabled = false;
  notice = signal('');
  matches = signal<any[]>([]);
  tablePickerOpen = signal(false);
  linkPickerOpen = signal(false);
  charPickerOpen = signal(false);
  linkUrl = signal('https://');
  tableHover = signal({ r: 1, c: 1 });
  tablePickerCells = Array.from({ length: 36 }, (_, i) => ({ r: Math.floor(i / 6) + 1, c: (i % 6) + 1 }));
  imageHandle = signal({ x: 0, y: 0 });
  selectedImgEl: HTMLImageElement | null = null;
  private resizeState: { startX: number; startW: number } | null = null;
  activeHighlight = signal('#fff59d');
  marks = signal({ bold: false, italic: false, underline: false, strike: false, sub: false, sup: false, align: '', heading: '', inTable: false });
  specialChars = ['°','±','×','÷','−','≈','≠','≤','≥','→','←','↑','↓','α','β','γ','µ','λ','Ω','²','³','½','¼','¾','©','®','™','§','¶','•','◦','†'];
  private lineHeight = signal<number | null>(null);
  /** Word uses values such as 1.07; list the current one so the box is never blank. */
  lineHeightChoices = computed(() => {
    const current = this.lineHeight();
    if (current == null || NARRATIVE_LINE_HEIGHT_OPTIONS.some((opt) => opt.value === current)) return NARRATIVE_LINE_HEIGHT_OPTIONS;
    return [...NARRATIVE_LINE_HEIGHT_OPTIONS, { value: current, label: current.toFixed(2) }].sort((a, b) => a.value - b.value);
  });
  lineBreakOptions = NARRATIVE_LINE_BREAK_OPTIONS;
  wordBreakOptions = NARRATIVE_WORD_BREAK_OPTIONS;
  fontOptions = BUNDLED_REPORT_FONTS;
  fontSizes = NARRATIVE_FONT_SIZES;
  activeFont = signal<string | null>(null);
  activeSize = signal<number | null>(null);
  activeColor = signal('#111111');
  private lineBreak = signal<NarrativeLineBreak | null>(null);
  private wordBreak = signal<NarrativeWordBreak | null>(null);
  private letterSpacing = signal<number | null>(null);
  private value = '';
  private savedRange: Range | null = null;
  private onChange: (value: string) => void = () => {};
  onTouched: () => void = () => {};

  get locked() { return this.disabled || this.formDisabled; }
  heightPx() { return normalizeNarrativeHeightPx(this.minHeightPx); }
  displayLineHeight() { return this.lineHeight() ?? normalizeNarrativeLineHeight(this.defaultLineHeight); }
  displayFont() { return this.activeFont() ?? normalizeBundledReportFont(this.defaultFontFamily, DEFAULT_NARRATIVE_FONT_FAMILY); }
  displaySize() { return this.activeSize() ?? normalizeNarrativeFontSize(this.defaultFontSize); }
  surfaceFontFamily() { return narrativeEditorCssFontFamily(this.defaultFontFamily); }
  surfaceFontSize() { return normalizeNarrativeFontSize(this.defaultFontSize); }
  displayLineBreak() { return this.lineBreak() ?? normalizeNarrativeLineBreak(this.defaultLineBreak); }
  displayWordBreak() { return this.wordBreak() ?? normalizeNarrativeWordBreak(this.defaultWordBreak); }
  displayLetterSpacing() { return this.letterSpacing() ?? normalizeNarrativeLetterSpacingPx(this.defaultLetterSpacingPx); }

  private snapshotSelection() {
    const root = this.surface?.nativeElement;
    const sel = window.getSelection();
    if (!root || !sel?.rangeCount) return;
    const node = sel.anchorNode;
    if (!node || !root.contains(node)) return;
    this.savedRange = sel.getRangeAt(0).cloneRange();
  }

  private restoreSelection() {
    const root = this.surface?.nativeElement;
    if (!root) return;
    root.focus();
    if (!this.savedRange) return;
    try {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(this.savedRange);
    } catch { /* range can go stale after DOM edits */ }
  }

  ngAfterViewInit() {
    try { document.execCommand('defaultParagraphSeparator', false, 'div'); } catch { /* Chromium only */ }
  }

  writeValue(value: string): void {
    // The model only writes here when another record is opened or the value is reset, so always show it,
    // even if the caret is still inside the editor.
    this.value = legacyFontPxToPt(value || '');
    this.savedRange = null;
    this.selectedImgEl = null;
    this.notice.set('');
    queueMicrotask(() => this.renderValue());
  }

  private renderValue() {
    const surface = this.surface?.nativeElement;
    if (!surface) return;
    const template = document.createElement('template');
    template.innerHTML = this.value;
    cleanNarrativeFragment(template.content);
    surface.replaceChildren(template.content);
    this.ensureEditableBlankLines();
    this.bindNarrativeImages();
  }
  registerOnChange(fn: (value: string) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(isDisabled: boolean): void { this.formDisabled = isDisabled; }

  onToolbarMouseDown(event: MouseEvent) {
    this.snapshotSelection();
    const target = event.target as HTMLElement | null;
    if (target?.closest('select, input, textarea, option')) return;
    event.preventDefault();
  }

  format(command: string, value?: string) {
    if (this.locked) return;
    this.restoreSelection();
    const cmdValue = command === 'formatBlock' && value && !/^</.test(value) ? `<${value}>` : value;
    document.execCommand(command, false, cmdValue);
    if (command === 'removeFormat') this.stripHighlightFromSelection();
    this.onInput();
    this.syncToolbarFromSelection();
  }

  setFont(family: string) {
    const next = normalizeBundledReportFont(family);
    this.activeFont.set(next);
    this.format('fontName', next);
  }

  setFontSize(pt: string) {
    if (this.locked) return;
    const size = normalizeNarrativeFontSize(pt, this.displaySize());
    this.activeSize.set(size);
    this.restoreSelection();
    document.execCommand('fontSize', false, '7');
    const root = this.surface?.nativeElement;
    const apply = `${size}pt`;
    root?.querySelectorAll('font[size="7"], font[size="7"] span').forEach((el) => {
      const node = el as HTMLElement;
      if (node.tagName === 'FONT') node.removeAttribute('size');
      node.style.fontSize = apply;
    });
    root?.querySelectorAll('span').forEach((el) => {
      const fs = String(el.style.fontSize || '').toLowerCase();
      if (fs.includes('xxx-large') || fs === 'xx-large' || fs === '-webkit-xxx-large') {
        el.style.fontSize = apply;
      }
    });
    const sel = window.getSelection();
    if (root && sel?.rangeCount && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      root.querySelectorAll('span, font, p, div, td, th, li, h1, h2, h3, h4, h5, h6').forEach((el) => {
        const node = el as HTMLElement;
        if (!node.style?.fontSize || !range.intersectsNode(node)) return;
        node.style.fontSize = apply;
      });
    }
    this.snapshotSelection();
    this.onInput();
  }

  setColor(color: string) {
    const hex = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#111111';
    this.activeColor.set(hex);
    this.format('foreColor', hex);
  }

  setHighlight(color: string) {
    const hex = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#fff59d';
    this.activeHighlight.set(hex);
    this.restoreSelection();
    document.execCommand('hiliteColor', false, hex);
    document.execCommand('backColor', false, hex);
    this.onInput();
  }

  clearHighlight() {
    if (this.locked) return;
    this.restoreSelection();
    document.execCommand('hiliteColor', false, 'transparent');
    document.execCommand('backColor', false, 'transparent');
    this.stripHighlightFromSelection();
    this.onInput();
    this.syncToolbarFromSelection();
  }

  nudgeFontSize(dir: number) {
    const sizes = NARRATIVE_FONT_SIZES;
    const current = this.displaySize();
    const idx = Math.max(0, sizes.findIndex((n) => n === current));
    const next = sizes[Math.max(0, Math.min(sizes.length - 1, idx + dir))] || current;
    this.setFontSize(String(next));
  }

  insertHtml(html: string) {
    if (this.locked || !html) return;
    this.restoreSelection();
    document.execCommand('insertHTML', false, html);
    this.bindNarrativeImages();
    this.onInput();
  }

  insertText(text: string) {
    if (this.locked || !text) return;
    this.restoreSelection();
    document.execCommand('insertText', false, text);
    this.charPickerOpen.set(false);
    this.onInput();
  }

  insertPageBreak() {
    this.insertHtml('<hr class="page-break">');
  }

  todayDate() {
    return DateTimeSettingsService.date(new Date()) || new Date().toLocaleDateString('en-IN');
  }

  toggleLinkPicker(event: Event) {
    event.stopPropagation();
    if (this.locked) return;
    this.snapshotSelection();
    this.linkPickerOpen.update((open) => !open);
    this.tablePickerOpen.set(false);
    this.charPickerOpen.set(false);
  }

  toggleCharPicker(event: Event) {
    event.stopPropagation();
    if (this.locked) return;
    this.snapshotSelection();
    this.charPickerOpen.update((open) => !open);
    this.tablePickerOpen.set(false);
    this.linkPickerOpen.set(false);
  }

  applyLink() {
    const url = String(this.linkUrl() || '').trim();
    if (!url) return;
    this.restoreSelection();
    document.execCommand('createLink', false, url);
    this.linkPickerOpen.set(false);
    this.onInput();
  }

  alignImage(align: 'left' | 'center' | 'right') {
    const img = this.selectedImgEl;
    if (!img) return;
    img.classList.remove('align-center', 'align-right');
    img.setAttribute('data-align', align);
    img.style.display = align === 'left' ? 'inline-block' : 'block';
    img.style.margin = align === 'center' ? '0 auto 8px' : align === 'right' ? '0 0 8px auto' : '0 8px 8px 0';
    if (align !== 'left') img.classList.add(align === 'center' ? 'align-center' : 'align-right');
    this.onInput();
    this.syncImageHandle();
  }

  private closestTable(): HTMLTableElement | null {
    const el = this.selectionElement();
    const table = el?.closest?.('table') as HTMLTableElement | null;
    const root = this.surface?.nativeElement;
    return table && root?.contains(table) ? table : null;
  }

  private closestRow(): HTMLTableRowElement | null {
    const el = this.selectionElement();
    const row = el?.closest?.('tr') as HTMLTableRowElement | null;
    const root = this.surface?.nativeElement;
    return row && root?.contains(row) ? row : null;
  }

  private closestCell(): HTMLTableCellElement | null {
    const el = this.selectionElement();
    const cell = el?.closest?.('td,th') as HTMLTableCellElement | null;
    const root = this.surface?.nativeElement;
    return cell && root?.contains(cell) ? cell : null;
  }

  private selectionElement(): HTMLElement | null {
    const node = window.getSelection()?.anchorNode;
    return (node instanceof HTMLElement ? node : node?.parentElement) || null;
  }

  private stripHighlightFromSelection() {
    const root = this.surface?.nativeElement;
    const sel = window.getSelection();
    if (!root || !sel) return;
    const range = sel.rangeCount ? sel.getRangeAt(0) : null;
    const hasHighlight = (el: HTMLElement) => {
      if (el.tagName === 'MARK' || el.hasAttribute('bgcolor')) return true;
      return !!(el.style.backgroundColor || el.style.background);
    };
    const clearEl = (el: HTMLElement) => {
      el.style.removeProperty('background-color');
      el.style.removeProperty('background');
      el.removeAttribute('bgcolor');
      const emptyStyle = !String(el.getAttribute('style') || '').trim();
      if (emptyStyle) el.removeAttribute('style');
      const unwrap = el.tagName === 'MARK' || (el.tagName === 'SPAN' && emptyStyle && !el.className);
      if (!unwrap || !el.parentNode) return;
      const parent = el.parentNode;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
    };
    if (!range || range.collapsed) {
      let el = this.selectionElement();
      while (el && root.contains(el) && el !== root) {
        const parent = el.parentElement;
        if (hasHighlight(el)) clearEl(el);
        el = parent;
      }
      return;
    }
    const nodes: HTMLElement[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      const el = walker.currentNode as HTMLElement;
      if (range.intersectsNode(el) && hasHighlight(el)) nodes.push(el);
    }
    for (const el of nodes.reverse()) clearEl(el);
  }

  addTableRow(where: 'above' | 'below') {
    const row = this.closestRow();
    const table = this.closestTable();
    if (!row || !table) return;
    const next = table.insertRow(where === 'above' ? row.rowIndex : row.rowIndex + 1);
    const count = Math.max(1, row.cells.length);
    for (let i = 0; i < count; i++) {
      const cell = next.insertCell();
      cell.innerHTML = '&nbsp;';
    }
    this.onInput();
  }

  deleteTableRow() {
    const row = this.closestRow();
    const table = this.closestTable();
    if (!row || !table || table.rows.length <= 1) return;
    table.deleteRow(row.rowIndex);
    this.onInput();
  }

  addTableCol(where: 'left' | 'right') {
    const cell = this.closestCell();
    const table = this.closestTable();
    if (!cell || !table) return;
    const idx = cell.cellIndex + (where === 'right' ? 1 : 0);
    Array.from(table.rows).forEach((row) => {
      const head = Array.from(row.cells).every((c) => c.tagName === 'TH');
      const created = document.createElement(head ? 'th' : 'td');
      created.innerHTML = '&nbsp;';
      row.insertBefore(created, row.cells[idx] || null);
    });
    this.onInput();
  }

  deleteTableCol() {
    const cell = this.closestCell();
    const table = this.closestTable();
    if (!cell || !table || (table.rows[0]?.cells.length || 0) <= 1) return;
    const idx = cell.cellIndex;
    Array.from(table.rows).forEach((row) => {
      if (row.cells[idx]) row.deleteCell(idx);
    });
    this.onInput();
  }

  setTableBorder(mode: 'full' | 'outer' | 'none') {
    const table = this.closestTable();
    if (!table) return;
    table.setAttribute('data-border-mode', mode);
    this.onInput();
  }

  pickImage() {
    if (this.locked) return;
    this.snapshotSelection();
    this.imageFile?.nativeElement.click();
  }

  async onImageFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    await this.insertImageFile(file);
  }

  private async insertImageFile(file: Blob) {
    try {
      this.insertImage(await prepareNarrativeImage(file));
      this.notice.set('');
    } catch {
      this.notice.set('This image could not be read. Use a PNG or JPEG file.');
    }
  }

  insertImage(dataUrl: string) {
    if (this.locked || !dataUrl) return;
    this.restoreSelection();
    document.execCommand('insertHTML', false, `<img class="narrative-img" src="${dataUrl}" width="220" style="width:220px;height:auto" alt="">`);
    this.bindNarrativeImages();
    this.onInput();
  }

  toggleTablePicker(event: Event) {
    event.stopPropagation();
    if (this.locked) return;
    this.snapshotSelection();
    this.tablePickerOpen.update((open) => !open);
    this.linkPickerOpen.set(false);
    this.charPickerOpen.set(false);
    this.tableHover.set({ r: 3, c: 3 });
  }

  insertTable(rows: number, cols: number) {
    if (this.locked) return;
    const r = Math.max(1, Math.min(12, rows || 3));
    const c = Math.max(1, Math.min(12, cols || 3));
    const cell = (tag: string) => `<${tag}>&nbsp;</${tag}>`;
    const header = `<tr>${Array.from({ length: c }, () => cell('th')).join('')}</tr>`;
    const body = Array.from({ length: Math.max(0, r - 1) }, () => `<tr>${Array.from({ length: c }, () => cell('td')).join('')}</tr>`).join('');
    this.restoreSelection();
    document.execCommand('insertHTML', false, `<table class="narrative-table" data-border-mode="full">${header}${body}</table>`);
    this.tablePickerOpen.set(false);
    this.onInput();
  }

  async onPaste(event: ClipboardEvent) {
    if (this.locked) return;
    const html = String(event.clipboardData?.getData('text/html') || '');
    const item = Array.from(event.clipboardData?.items || []).find((entry) => entry.type.startsWith('image/'));
    if (!html && item) {
      const file = item.getAsFile();
      if (!file) return;
      event.preventDefault();
      this.snapshotSelection();
      await this.insertImageFile(file);
      return;
    }
    if (!html) return;
    event.preventDefault();
    const word = isMicrosoftWordHtml(html);
    const prepared = preparePastedNarrativeHtml(html, {
      fontFamily: normalizeBundledReportFont(this.defaultFontFamily, DEFAULT_NARRATIVE_FONT_FAMILY),
      fontSize: this.surfaceFontSize(),
    });
    this.insertHtmlFragment(word ? prepared : screenFontPxToPt(prepared));
    this.bindNarrativeImages();
    this.onInput();
  }

  /** Keep Word block/margin styles. execCommand insertHTML can flatten p tags and drop spacing. */
  private insertHtmlFragment(html: string) {
    const cleaned = String(html || '');
    if (!cleaned) return;
    const root = this.surface?.nativeElement;
    const sel = window.getSelection();
    if (!root || !sel) return;
    if (sel.rangeCount === 0 || !root.contains(sel.anchorNode) && sel.anchorNode !== root) {
      const range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const template = document.createElement('template');
    template.innerHTML = cleaned;
    const { removedImages } = cleanNarrativeFragment(template.content);
    this.notice.set(removedImages
      ? `${removedImages} linked image${removedImages === 1 ? ' was' : 's were'} left out. Copy each picture on its own and paste it, or use Image.`
      : '');
    const frag = document.createDocumentFragment();
    while (template.content.firstChild) frag.appendChild(template.content.firstChild);
    const last = frag.lastChild;
    const caretNode = Array.from(frag.childNodes).reverse().find((n) => !(n.nodeType === 3 && !String(n.textContent || '').trim())) || last;
    // Word pastes whole paragraphs/tables. Inserting them at the caret would nest <p> inside the current <p>
    // (invalid HTML: the PDF then uses the outer paragraph's spacing). Split the current block instead.
    const host = this.blockHostForInsert(range.startContainer, root);
    const fragHasBlocks = Array.from(frag.childNodes).some((n) => n.nodeType === 1 && /^(P|DIV|H[1-6]|TABLE|UL|OL|BLOCKQUOTE|PRE|HR)$/.test(n.nodeName));
    if (host && fragHasBlocks && host.parentNode) {
      const tailRange = document.createRange();
      tailRange.setStart(range.startContainer, range.startOffset);
      tailRange.setEnd(host, host.childNodes.length);
      const tail = host.cloneNode(false) as HTMLElement;
      tail.appendChild(tailRange.extractContents());
      const parent = host.parentNode;
      const hasContent = (el: HTMLElement) => !!(String(el.textContent || '').replace(/ /g, ' ').trim() || el.querySelector('img,table,hr'));
      parent.insertBefore(frag, host.nextSibling);
      if (hasContent(tail) && last) parent.insertBefore(tail, last.nextSibling);
      if (!hasContent(host)) host.remove();
    } else {
      range.insertNode(frag);
    }
    if (last) {
      // After pasting paragraphs, keep typing at the end of the last pasted paragraph (like Word),
      // not in the gap between blocks (Chrome would push it into the next paragraph).
      if (caretNode && caretNode.nodeType === 1 && /^(P|DIV|H[1-6]|BLOCKQUOTE|PRE)$/.test(caretNode.nodeName)) {
        range.selectNodeContents(caretNode);
        range.collapse(false);
      } else {
        range.setStartAfter(last);
        range.collapse(true);
      }
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  /** Nearest paragraph-like block that holds the caret, unless the caret is in a table cell or list item. */
  private blockHostForInsert(node: Node | null, root: HTMLElement): HTMLElement | null {
    let el: Node | null = node;
    while (el && el !== root) {
      if (el.nodeType === 1) {
        const tag = (el as HTMLElement).tagName;
        if (/^(TD|TH|LI)$/.test(tag)) return null;
        if (/^(P|DIV|H[1-6]|BLOCKQUOTE|PRE)$/.test(tag)) return el as HTMLElement;
      }
      el = el.parentNode;
    }
    return null;
  }

  onSurfaceClick(event: MouseEvent) {
    const img = (event.target as HTMLElement | null)?.closest?.('img.narrative-img') as HTMLImageElement | null;
    this.selectImage(img && this.surface?.nativeElement.contains(img) ? img : null);
  }

  private selectImage(img: HTMLImageElement | null) {
    this.surface?.nativeElement.querySelectorAll('img.narrative-img.selected').forEach((el) => el.classList.remove('selected'));
    this.selectedImgEl = img;
    if (img) img.classList.add('selected');
    this.syncImageHandle();
  }

  bindNarrativeImages() {
    this.surface?.nativeElement.querySelectorAll('img').forEach((img) => {
      img.classList.add('narrative-img');
      img.draggable = false;
    });
  }

  syncImageHandle() {
    const img = this.selectedImgEl;
    const wrap = this.surface?.nativeElement?.parentElement;
    if (!img || !wrap || !img.isConnected) {
      this.imageHandle.set({ x: -20, y: -20 });
      if (img && !img.isConnected) this.selectedImgEl = null;
      return;
    }
    const imgBox = img.getBoundingClientRect();
    const wrapBox = wrap.getBoundingClientRect();
    this.imageHandle.set({ x: imgBox.right - wrapBox.left - 6, y: imgBox.bottom - wrapBox.top - 6 });
  }

  startImageResize(event: MouseEvent) {
    if (this.locked || !this.selectedImgEl) return;
    event.preventDefault();
    event.stopPropagation();
    this.resizeState = { startX: event.clientX, startW: this.selectedImgEl.getBoundingClientRect().width };
  }

  private applyImageWidth(width: number) {
    const img = this.selectedImgEl;
    if (!img) return;
    const next = Math.max(48, Math.min(900, Math.round(width)));
    img.style.width = `${next}px`;
    img.style.height = 'auto';
    img.setAttribute('width', String(next));
    this.syncImageHandle();
  }

  setLineHeight(value: string) {
    const n = normalizeNarrativeLineHeight(value);
    this.lineHeight.set(n);
    this.applyLineHeightToDocument(n);
  }
  setLineBreak(value: string) {
    const kind = normalizeNarrativeLineBreak(value);
    this.lineBreak.set(kind);
    this.applyToSelection({ lineBreak: kind });
  }
  setWordBreak(value: string) {
    const kind = normalizeNarrativeWordBreak(value);
    this.wordBreak.set(kind);
    this.applyToSelection({ wordBreak: kind });
  }
  setLetterSpacing(value: string) {
    const n = normalizeNarrativeLetterSpacingPx(value);
    this.letterSpacing.set(n);
    this.applyToSelection({ letterSpacingPx: n });
  }

  insertList(kind: NarrativeListKind) {
    if (this.locked) return;
    this.restoreSelection();
    const existing = this.closestList();
    const wantOl = !['disc', 'circle', 'square'].includes(kind);
    if (existing && this.listKind(existing) === kind) {
      document.execCommand(existing.tagName === 'UL' ? 'insertUnorderedList' : 'insertOrderedList', false);
      this.onInput();
      return;
    }
    if (!existing || (wantOl !== (existing.tagName === 'OL'))) {
      document.execCommand(wantOl ? 'insertOrderedList' : 'insertUnorderedList', false);
    }
    const list = this.closestList();
    if (list) this.applyListKind(list, kind);
    this.onInput();
  }

  private applyToSelection(partial: {
    lineHeight?: number;
    lineBreak?: NarrativeLineBreak;
    wordBreak?: NarrativeWordBreak;
    letterSpacingPx?: number;
  }) {
    if (this.locked) return;
    this.restoreSelection();
    let blocks = this.selectedBlocks();
    if (!blocks.length) {
      document.execCommand('formatBlock', false, 'p');
      blocks = this.selectedBlocks();
    }
    if (!blocks.length && this.surface?.nativeElement) blocks = [this.surface.nativeElement];
    for (const block of blocks) {
      if (partial.lineHeight != null) block.style.lineHeight = String(partial.lineHeight);
      if (partial.letterSpacingPx != null) block.style.letterSpacing = `${partial.letterSpacingPx}px`;
      if (partial.wordBreak) block.style.wordBreak = partial.wordBreak;
      if (partial.lineBreak) this.applyLineBreak(block, partial.lineBreak);
    }
    this.onInput();
  }

  private applyLineHeightToDocument(n: number) {
    if (this.locked) return;
    const root = this.surface?.nativeElement;
    if (!root) return;
    const value = String(n);
    const blocks = Array.from(root.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre')) as HTMLElement[];
    const targets = blocks.filter((el) => el !== root && !el.closest('table'));
    if (!targets.length) root.style.lineHeight = value;
    else for (const el of targets) el.style.lineHeight = value;
    this.onInput();
  }

  private stampSurfaceLineHeight() {
    const root = this.surface?.nativeElement;
    if (!root) return;
    const lh = String(this.displayLineHeight());
    for (const child of Array.from(root.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (/^(TABLE|UL|OL|HR|IMG)$/i.test(child.tagName)) continue;
      if (String(child.style.lineHeight || '').trim()) continue;
      if (String(child.getAttribute('style') || '').match(/margin-(top|bottom)\s*:/i)) continue;
      child.style.lineHeight = lh;
    }
  }

  private applyLineBreak(el: HTMLElement, kind: NarrativeLineBreak) {
    if (kind === 'preserve') {
      el.style.whiteSpace = 'pre-wrap';
      el.style.overflowWrap = 'break-word';
      el.style.lineBreak = 'auto';
    } else if (kind === 'anywhere') {
      el.style.whiteSpace = 'normal';
      el.style.overflowWrap = 'anywhere';
      el.style.lineBreak = 'anywhere';
    } else {
      el.style.whiteSpace = 'normal';
      el.style.overflowWrap = 'normal';
      el.style.lineBreak = 'auto';
    }
  }

  private selectedBlocks(): HTMLElement[] {
    const root = this.surface?.nativeElement;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0) return [];
    const range = sel.getRangeAt(0);
    const selector = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre';
    const start = this.blockFromNode(range.startContainer, root, selector);
    const end = this.blockFromNode(range.endContainer, root, selector);
    if (!start && !end) return [];
    if (!end || start === end) return start ? [start] : [];
    const all = Array.from(root.querySelectorAll(selector)) as HTMLElement[];
    const from = all.indexOf(start!);
    const to = all.indexOf(end);
    if (from < 0 || to < 0) return [start!, end];
    return all.slice(Math.min(from, to), Math.max(from, to) + 1);
  }

  private blockFromNode(node: Node, root: HTMLElement, selector: string): HTMLElement | null {
    const el = node instanceof HTMLElement ? node : node.parentElement;
    const block = el?.closest?.(selector) as HTMLElement | null;
    if (!block || block === root || !root.contains(block)) return null;
    return block;
  }

  syncToolbarFromSelection() {
    const block = this.selectedBlocks()[0];
    if (block) {
      const lh = parseFloat(block.style.lineHeight);
      if (Number.isFinite(lh) && lh >= 0.8 && lh <= 3) this.lineHeight.set(lh);
      const ls = parseFloat(block.style.letterSpacing);
      if (Number.isFinite(ls)) this.letterSpacing.set(normalizeNarrativeLetterSpacingPx(ls));
      const wb = String(block.style.wordBreak || '').toLowerCase();
      if (wb === 'break-all' || wb === 'keep-all' || wb === 'normal') this.wordBreak.set(wb);
      const white = String(block.style.whiteSpace || '').toLowerCase();
      const wrap = String(block.style.overflowWrap || '').toLowerCase();
      if (white === 'pre-wrap') this.lineBreak.set('preserve');
      else if (wrap === 'anywhere') this.lineBreak.set('anywhere');
      else if (white || wrap) this.lineBreak.set('normal');
    }
    try {
      const rawColor = String(document.queryCommandValue('foreColor') || '');
      const hex = this.rgbToHex(rawColor);
      if (hex) this.activeColor.set(hex);
    } catch { /* selection outside editor */ }
    const node = window.getSelection()?.anchorNode;
    const el = node instanceof HTMLElement ? node : node?.parentElement;
    if (el) {
      this.activeFont.set(this.selectionFontFamily());
      const pt = this.selectionFontSizePt(el);
      this.activeSize.set(nearestNarrativeFontSize(pt, this.surfaceFontSize()));
    }
    const cmd = (name: string) => { try { return document.queryCommandState(name); } catch { return false; } };
    let align = '';
    if (cmd('justifyCenter')) align = 'center';
    else if (cmd('justifyRight')) align = 'right';
    else if (cmd('justifyFull')) align = 'justify';
    else if (cmd('justifyLeft')) align = 'left';
    this.marks.set({
      bold: cmd('bold'),
      italic: cmd('italic'),
      underline: cmd('underline'),
      strike: cmd('strikeThrough'),
      sub: cmd('subscript'),
      sup: cmd('superscript'),
      align,
      heading: String(block?.tagName || '').toLowerCase(),
      inTable: !!this.closestTable(),
    });
  }

  private selectionFontFamily(): string {
    const fallback = normalizeBundledReportFont(this.defaultFontFamily, DEFAULT_NARRATIVE_FONT_FAMILY);
    const root = this.surface?.nativeElement;
    const node = window.getSelection()?.anchorNode;
    let el: HTMLElement | null = node instanceof HTMLElement ? node : node?.parentElement || null;
    while (el && root?.contains(el)) {
      const inline = String(el.style?.fontFamily || el.getAttribute?.('face') || '').trim();
      if (inline) return normalizeBundledReportFont(inline, fallback);
      if (el === root) break;
      el = el.parentElement;
    }
    return fallback;
  }

  private selectionFontSizePt(start: HTMLElement): number {
    const root = this.surface?.nativeElement;
    let el: HTMLElement | null = start;
    while (el && root?.contains(el)) {
      const inline = String(el.style?.fontSize || '').trim();
      if (inline && !/xxx-large|xx-large/i.test(inline)) {
        const pt = parseFloat(cssFontSizeToPt(inline));
        if (Number.isFinite(pt) && pt > 0) return pt;
      }
      const sizeAttr = String(el.getAttribute?.('size') || '').trim();
      if (sizeAttr) {
        // execCommand('fontSize', 7) is a trick, not 7pt. Skip to a parent with a real pt size.
        if (el === root) break;
        el = el.parentElement;
        continue;
      }
      if (el === root) break;
      el = el.parentElement;
    }
    const px = parseFloat(window.getComputedStyle(start).fontSize);
    return Number.isFinite(px) && px > 0 ? px * 0.75 : this.surfaceFontSize();
  }

  private rgbToHex(value: string): string {
    const hex = String(value || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
    const m = hex.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!m) return '';
    const to = (n: string) => Number(n).toString(16).padStart(2, '0');
    return `#${to(m[1])}${to(m[2])}${to(m[3])}`;
  }

  private closestList(): HTMLElement | null {
    const sel = window.getSelection();
    if (!sel?.anchorNode) return null;
    const el = sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode.parentElement;
    const list = el?.closest?.('ol,ul') as HTMLElement | null;
    const root = this.surface?.nativeElement;
    return list && root?.contains(list) ? list : null;
  }

  private listKind(el: HTMLElement): NarrativeListKind {
    const type = String(el.getAttribute('type') || '').trim();
    const style = `${el.style.listStyleType || ''} ${el.getAttribute('style') || ''}`.toLowerCase();
    if (style.includes('circle')) return 'circle';
    if (style.includes('square')) return 'square';
    if (el.tagName === 'UL' || style.includes('disc')) return 'disc';
    if (style.includes('upper-roman') || type === 'I') return 'upper-roman';
    if (style.includes('lower-roman') || type === 'i') return 'lower-roman';
    if (style.includes('upper-alpha') || type === 'A') return 'upper-alpha';
    if (style.includes('lower-alpha') || type === 'a') return 'lower-alpha';
    return 'decimal';
  }

  private applyListKind(el: HTMLElement, kind: NarrativeListKind) {
    const map: Record<NarrativeListKind, { style: string; type: string | null }> = {
      disc: { style: 'disc', type: null },
      circle: { style: 'circle', type: null },
      square: { style: 'square', type: null },
      decimal: { style: 'decimal', type: '1' },
      'lower-alpha': { style: 'lower-alpha', type: 'a' },
      'upper-alpha': { style: 'upper-alpha', type: 'A' },
      'lower-roman': { style: 'lower-roman', type: 'i' },
      'upper-roman': { style: 'upper-roman', type: 'I' },
    };
    const spec = map[kind];
    el.style.listStyleType = spec.style;
    if (spec.type) el.setAttribute('type', spec.type);
    else el.removeAttribute('type');
  }

  /** Saved HTML: pt sizes only, without the editor's selection marker. */
  private serialize(): string {
    const root = this.surface?.nativeElement;
    if (!root) return '';
    const copy = root.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('img.selected').forEach((img) => img.classList.remove('selected'));
    const html = screenFontPxToPt(copy.innerHTML).trim();
    return /<(img|table|hr)\b/i.test(html) || String(copy.textContent || '').replace(/\u00A0/g, ' ').trim() ? html : '';
  }

  onInput() {
    this.ensureEditableBlankLines();
    this.stampSurfaceLineHeight();
    this.bindNarrativeImages();
    const html = this.serialize();
    this.value = html;
    this.onChange(html);
    this.syncImageHandle();
  }

  onSurfaceKeydown(event: KeyboardEvent) {
    if (this.locked || event.key !== 'Enter' || event.isComposing) return;
    queueMicrotask(() => this.ensureEditableBlankLines());
  }

  /** Empty Word/Enter paragraphs collapse to 0 height unless they contain a br. */
  private ensureEditableBlankLines() {
    const root = this.surface?.nativeElement;
    if (!root) return;
    const sel = window.getSelection();
    const focus = sel?.focusNode;
    let restoreEl: HTMLElement | null = null;
    const blocks = Array.from(root.querySelectorAll('p,div')) as HTMLElement[];
    for (const el of blocks) {
      if (el === root || el.closest('table,ul,ol,pre')) continue;
      if (el.querySelector('p,div,table,ul,ol,blockquote,pre,h1,h2,h3,h4,h5,h6')) continue;
      const text = String(el.textContent || '').replace(/\u00A0/g, ' ').trim();
      if (text || el.querySelector('img,svg,hr')) continue;
      const keepCaret = !!(focus && (el === focus || el.contains(focus)));
      if (!el.querySelector('br')) {
        while (el.firstChild) el.removeChild(el.firstChild);
        el.appendChild(document.createElement('br'));
        if (keepCaret) restoreEl = el;
      }
      el.style.marginTop = '0pt';
      el.style.marginBottom = '0pt';
    }
    if (!restoreEl || !sel) return;
    const range = document.createRange();
    range.setStart(restoreEl, 0);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  onKeyup() {
    this.syncToolbarFromSelection();
    const text = (window.getSelection()?.anchorNode?.textContent || '').slice(-40).toLowerCase();
    const hits = (this.suggestions || []).filter((s) => {
      const trigger = String(s.trigger_text || '').trim().toLowerCase();
      return trigger && text.endsWith(trigger);
    }).slice(0, 8);
    this.matches.set(hits);
  }

  insertSuggestion(event: Event, suggestion: any) {
    event.preventDefault();
    const replacement = String(suggestion.replacement_text || '');
    document.execCommand('insertText', false, replacement);
    this.matches.set([]);
    this.suggestionUsed.emit(suggestion);
    this.onInput();
  }

  @HostListener('document:click')
  close() {
    this.matches.set([]);
    this.tablePickerOpen.set(false);
    this.linkPickerOpen.set(false);
    this.charPickerOpen.set(false);
  }

  @HostListener('document:mousemove', ['$event'])
  onResizeMove(event: MouseEvent) {
    if (!this.resizeState || !this.selectedImgEl) return;
    this.applyImageWidth(this.resizeState.startW + (event.clientX - this.resizeState.startX));
  }

  @HostListener('document:mouseup')
  onResizeEnd() {
    if (!this.resizeState) return;
    this.resizeState = null;
    this.onInput();
  }

  ngOnDestroy(): void {
    this.matches.set([]);
    this.selectedImgEl = null;
  }
}
