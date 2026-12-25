import { Component, ElementRef, EventEmitter, Input, Output, ViewChild, signal } from '@angular/core';

const money = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** What was typed: null = not a price. */
export function typedPrice(text: string): number | null {
  const clean = String(text).replace(/[,₹\s]/g, '');
  const n = Number(clean);
  return clean && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

/**
 * Price in a Masters list row, changed on the spot: Enter saves and goes to the next price, leaving the box saves, Esc
 * puts the old price back. Only the price is saved; bills already made keep theirs.
 */
@Component({
  selector: 'app-price-cell',
  standalone: true,
  template: `<label class="box" [class.bad]="bad()" [class.busy]="busy()"><span>₹</span><input #box type="text" inputmode="decimal" autocomplete="off" maxlength="12"
      [value]="row.price ?? 0" [disabled]="!canEdit" [attr.aria-label]="'Price of ' + name" [attr.aria-invalid]="bad()" [title]="bad() ? 'Enter a price of 0 or more' : 'Applies to new bills'"
      (focus)="box.select()" (input)="bad.set(false)" (blur)="commit()" (keydown)="key($event)" data-testid="list-price"></label>`,
  styles: [`
    :host{display:block}
    .box{display:flex;align-items:center;gap:2px;height:30px;padding:0 8px;border:1px solid var(--border);border-radius:8px;background:var(--input);cursor:text}
    .box:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 15%,transparent)}
    .box.bad{border-color:#ef4444}.box.busy{opacity:.6}
    span{color:var(--muted);font-size:12px}
    input{width:100%;min-width:0;height:100%;padding:0;border:0;outline:0;background:transparent;color:var(--text);font:inherit;font-size:13px;font-weight:700;text-align:right;font-variant-numeric:tabular-nums}
    input:focus{box-shadow:none!important;outline:0!important}
    @media (max-width:720px){.box{height:40px}input{font-size:16px}}
  `],
})
export class PriceCellComponent {
  @Input({ required: true }) row!: any;
  @Input() name = '';
  @Input() canEdit = false;
  @Input({ required: true }) save!: (id: number, price: number) => Promise<{ price: number }>;
  @ViewChild('box', { static: true }) box!: ElementRef<HTMLInputElement>;
  readonly bad = signal(false);
  readonly busy = signal(false);
  /** What to tell the user; undo puts the old price back. */
  @Output() readonly told = new EventEmitter<{ text: string; bad?: boolean; undo?: () => void }>();

  key(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.reset();
      this.box.nativeElement.select();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (typedPrice(this.box.nativeElement.value) === null) { this.bad.set(true); return; }
      const all = Array.from(document.querySelectorAll<HTMLInputElement>('app-price-cell input:not(:disabled)'));
      const next = all[all.indexOf(this.box.nativeElement) + 1];
      if (next) next.focus(); else this.box.nativeElement.blur();
    }
  }

  private reset() { this.box.nativeElement.value = String(this.row.price ?? 0); this.bad.set(false); }

  /** Leaving the box with something that is not a price puts the old one back. */
  commit() {
    const price = typedPrice(this.box.nativeElement.value);
    const row = this.row, before = Number(row.price || 0), name = this.name;
    if (price === null) { this.reset(); this.told.emit({ text: `${name}: that is not a price, so it stays ${money(before)}.`, bad: true }); return; }
    if (price === before) { this.reset(); return; }
    void this.store(row, price).then((ok) => ok && this.told.emit({ text: `${name}: ${money(before)} → ${money(price)}`, undo: () => void this.store(row, before) }));
  }

  private async store(row: any, price: number): Promise<boolean> {
    const before = row.price;
    row.price = price;
    this.busy.set(true);
    try {
      row.price = (await this.save(+row.id, price)).price;
      return true;
    } catch (error: any) {
      row.price = before;
      this.told.emit({ text: String(error?.message || 'The price could not be saved.').replace(/^.*Error:\s*/, ''), bad: true });
      return false;
    } finally {
      this.busy.set(false);
      if (this.row === row && document.activeElement !== this.box.nativeElement) this.reset();
    }
  }
}
