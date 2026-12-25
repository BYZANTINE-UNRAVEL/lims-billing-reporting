import { Component, ElementRef, HostListener, Input, OnDestroy, ViewChild, inject, signal } from '@angular/core';

/** ⋮ with the less used actions of a row or a list. Put plain buttons inside; choosing one closes it. */
@Component({
  selector: 'app-row-menu',
  standalone: true,
  template: `<button #button type="button" class="dots" [attr.aria-label]="label" [title]="label" aria-haspopup="true" [attr.aria-expanded]="open()" (click)="toggle($event)">⋮</button>
    <div class="menu" [hidden]="!open()" [style.top.px]="top" [style.right.px]="right" (click)="close()"><ng-content></ng-content></div>`,
  styles: [`
    :host{display:inline-flex}
    .dots{width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:var(--muted);font-size:18px;font-weight:900;line-height:1;cursor:pointer}
    .dots:hover,.dots[aria-expanded=true]{background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--accent)}
    .dots:focus-visible{outline:2px solid var(--accent)}
    .menu{position:fixed;z-index:60;min-width:170px;padding:5px;border:1px solid var(--border);border-radius:12px;background:linear-gradient(var(--panel),var(--panel)),var(--bg,#fff);box-shadow:0 14px 34px rgba(0,0,0,.28)}
    .menu[hidden]{display:none}
    .menu ::ng-deep button{display:block;width:100%;min-height:34px;padding:0 11px;border:0;border-radius:8px;background:transparent;color:var(--text);font:inherit;font-size:13px;font-weight:650;text-align:left;cursor:pointer}
    .menu ::ng-deep button:hover:not(:disabled),.menu ::ng-deep button:focus-visible{background:color-mix(in srgb,var(--accent) 12%,transparent);outline:0}
    .menu ::ng-deep button:disabled{opacity:.4}
    .menu ::ng-deep button.danger{color:#ef4444}
    @media (max-width:720px){.dots{width:40px;height:40px}.menu ::ng-deep button{min-height:44px}}
  `],
})
export class RowMenuComponent implements OnDestroy {
  @Input() label = 'More';
  @ViewChild('button', { static: true }) button!: ElementRef<HTMLButtonElement>;
  readonly open = signal(false);
  top = 0;
  right = 0;
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  toggle(event: Event) {
    event.stopPropagation();
    if (this.open()) { this.close(); return; }
    const at = this.button.nativeElement.getBoundingClientRect();
    this.top = at.bottom + 4;
    this.right = Math.max(8, document.documentElement.clientWidth - at.right);
    this.open.set(true);
    this.watch();
    requestAnimationFrame(() => {
      const menu = this.host.querySelector<HTMLElement>('.menu')!;
      const height = menu.offsetHeight;
      if (at.bottom + height + 8 > window.innerHeight) menu.style.top = `${Math.max(8, at.top - height - 4)}px`;
      menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    });
  }

  /**
   * Closed by a click elsewhere, scrolling or a resize. Listened for only while open: a list has one of these per row, and
   * a listener in each made every wheel tick refresh the page once per row.
   */
  private watching?: AbortController;
  private watch() {
    this.watching?.abort();
    this.watching = new AbortController();
    const on = { capture: true, passive: true, signal: this.watching.signal }, close = () => this.close();
    document.addEventListener('pointerdown', (event) => { if (!this.host.contains(event.target as Node)) this.close(); }, on);
    for (const name of ['scroll', 'wheel', 'touchmove']) document.addEventListener(name, close, on);
    window.addEventListener('resize', close, on);
  }
  close() { this.watching?.abort(); this.watching = undefined; this.open.set(false); }
  ngOnDestroy() { this.watching?.abort(); }

  @HostListener('keydown', ['$event']) key(event: KeyboardEvent) {
    if (!this.open()) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.close(); this.button.nativeElement.focus(); return; }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = Array.from(this.host.querySelectorAll<HTMLElement>('.menu button:not(:disabled)'));
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  }
}
