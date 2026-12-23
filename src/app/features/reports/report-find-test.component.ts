import { CommonModule } from '@angular/common';
import { Component, ElementRef, EventEmitter, HostListener, Input, Output, ViewChild } from '@angular/core';
import { IconComponent } from '../../shared/icon.component';

type Match = { item: any; name: string; where: string; value: string };

/** Find a test in the open report and go to its result box (as in LIMS Web 2.0). F3 opens it. */
@Component({
  selector: 'app-report-find-test',
  standalone: true,
  imports: [CommonModule, IconComponent],
  template: `
    <div class="test-find" (focusout)="onBlur($event)">
      <app-icon name="search" class="tf-icon"></app-icon>
      <input #box class="tf-input" type="text" placeholder="Find test to type…" autocomplete="off" spellcheck="false" aria-label="Find a test in this report" data-testid="find-test"
        [value]="query" (input)="onInput(box.value)" (focus)="open = !!query.trim()" (keydown)="onKey($event)">
      <kbd *ngIf="!query">F3</kbd>
      <button type="button" class="tf-clear" *ngIf="query" (mousedown)="$event.preventDefault()" (click)="clear()" aria-label="Clear" title="Clear (Esc)">×</button>
      <div class="tf-pop" *ngIf="open && query.trim()" (mousedown)="$event.preventDefault()">
        <div class="tf-head"><span>{{ list.length }} test{{ list.length === 1 ? '' : 's' }}</span><span>↑ ↓ · Enter to type</span></div>
        <button type="button" class="tf-row" *ngFor="let m of list; let i = index" [class.active]="i === index" (mouseenter)="index = i" (click)="go(m)">
          <span class="tf-name"><b>{{ m.name }}</b><small>{{ m.where }}</small></span>
          <span class="tf-val" [class.empty]="!m.value">{{ m.value || 'not typed' }}</span>
        </button>
        <div class="tf-empty" *ngIf="!list.length">No test matches “{{ query.trim() }}”</div>
      </div>
    </div>`,
  styles: [`
    .test-find{position:relative;width:230px}
    .tf-icon{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none}
    .tf-input{width:100%;height:34px;padding:0 34px;border-radius:10px;border:1px solid var(--border);background:var(--input);color:var(--text);font:inherit;font-size:13px;font-weight:600}
    .tf-input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 18%,transparent)}
    .test-find kbd{position:absolute;right:8px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none}
    .tf-clear{position:absolute;right:5px;top:5px;width:24px;height:24px;border:0;border-radius:999px;background:color-mix(in srgb,var(--muted) 18%,transparent);color:var(--text);font-size:15px;font-weight:900;line-height:1;cursor:pointer}
    .tf-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:60;width:380px;max-width:80vw;max-height:340px;overflow:auto;padding:6px;border-radius:12px;border:1px solid var(--border);background:var(--panel);box-shadow:0 18px 44px rgba(2,6,23,.32)}
    .tf-head{display:flex;justify-content:space-between;gap:10px;padding:4px 8px 6px;font-size:11px;font-weight:700;color:var(--muted)}
    .tf-row{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 9px;border:0;border-radius:9px;background:transparent;color:var(--text);font:inherit;text-align:left;cursor:pointer}
    .tf-row.active{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent)}
    .tf-name{min-width:0;display:flex;flex-direction:column}
    .tf-name b,.tf-name small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .tf-name b{font-size:13px;font-weight:750}.tf-name small{font-size:11px;color:var(--muted)}
    .tf-val{flex:0 0 auto;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:800;padding:2px 8px;border-radius:6px;color:#059669;background:color-mix(in srgb,#059669 12%,transparent)}
    .tf-val.empty{color:var(--muted);background:var(--row);font-weight:650}
    .tf-empty{padding:10px 9px;font-size:12.5px;color:var(--muted)}
  `]
})
export class ReportFindTestComponent {
  /** Parent Report Typing page. */
  @Input({ required: true }) page!: any;
  @Input({ required: true }) report!: any;
  @Output() jump = new EventEmitter<any>();
  @ViewChild('box') box!: ElementRef<HTMLInputElement>;
  query = '';
  open = false;
  index = 0;
  list: Match[] = [];

  constructor(private host: ElementRef<HTMLElement>) {}

  @HostListener('document:keydown.f3', ['$event'])
  onF3(event: Event) {
    if (document.querySelector('dialog[open], .modal-backdrop, div.dialog-backdrop')) return;
    event.preventDefault();
    this.box.nativeElement.select();
  }

  onInput(value: string) {
    this.query = value;
    this.index = 0;
    this.open = !!value.trim();
    this.list = this.matches();
  }

  /** Name, code, profile or department; closest names first. */
  private matches(): Match[] {
    const q = this.query.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    const out: Array<Match & { score: number }> = [];
    for (const block of this.report?.safeDepartmentBlocks || []) for (const section of block.sections || []) for (const item of section.items || []) {
      if (this.page.isInnerHeading(item)) continue;
      const name = String(item.test_name || '').trim(), code = String(item.test_code || '').trim();
      const where = [code, section.kind === 'PROFILE' ? section.name : '', block.name].filter(Boolean).join(' · ');
      const all = `${name} ${where}`.toLowerCase(), n = name.toLowerCase();
      if (!words.every(w => all.includes(w))) continue;
      const score = n === q || code.toLowerCase() === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
      out.push({ item, name, where, value: this.page.typedResultText(item) || '', score });
    }
    return out.sort((a, b) => a.score - b.score).slice(0, 40);
  }

  onKey(event: KeyboardEvent) {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step && this.open && this.list.length) {
      this.index = (this.index + step + this.list.length) % this.list.length;
      setTimeout(() => this.host.nativeElement.querySelector('.tf-row.active')?.scrollIntoView({ block: 'nearest' }));
    } else if (event.key === 'Enter') { if (this.open && this.list[this.index]) this.go(this.list[this.index]); }
    else if (event.key === 'Escape') { if (this.query) this.clear(); else this.box.nativeElement.blur(); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  onBlur(event: FocusEvent) { if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) this.open = false; }
  clear() { this.query = ''; this.open = false; this.list = []; this.box.nativeElement.focus(); }
  go(match: Match) { this.query = ''; this.open = false; this.list = []; this.jump.emit(match.item); }
}
