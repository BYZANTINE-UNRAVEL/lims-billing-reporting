import { ChangeDetectorRef, Directive, ElementRef, Input, NgZone, OnDestroy, inject } from '@angular/core';
import { RowDrag, slideGroups, slideLines } from '../reports/row-drag';

/** Nearest box around an element that scrolls up and down. */
export function scrollerOf(el: HTMLElement): HTMLElement {
  for (let box = el.parentElement; box; box = box.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box;
  }
  return document.scrollingElement as HTMLElement;
}

/**
 * Rows moved as in Report Typing: by Move up / Move down (`data-move="-1"` / `"1"` buttons in the row) or by dragging
 * the dots (`.move-grip`) or, with a mouse, the name (`.move-name`). Put it on the box that holds the rows; each row is
 * a direct child with `.move-line` and `[attr.data-key]`.
 */
@Directive({ selector: '[moveRows]', standalone: true })
export class MoveRowsDirective implements OnDestroy {
  @Input('moveRows') enabled = true;
  /** Puts the row in its new place, at once; steps are places up (-) or down (+). */
  @Input({ required: true }) moveApply!: (key: string, steps: number) => void;

  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly zone = inject(NgZone);
  private drag: RowDrag | null = null;
  private dragged = false;
  private settle: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.zone.runOutsideAngular(() => {
      this.host.addEventListener('pointerdown', this.down);
      this.host.addEventListener('mousedown', this.hold);
      this.host.addEventListener('click', this.click, true);
      this.host.addEventListener('pointermove', this.moved);
    });
  }

  ngOnDestroy() { this.drag?.cancel(); clearTimeout(this.settle); }

  /** No text selection and no lost cursor when a row is picked up. */
  private readonly hold = (event: MouseEvent) => {
    if (this.enabled && (event.target as HTMLElement).closest('.move-grip, .move-name, .move-btns')) event.preventDefault();
  };

  private readonly down = (event: PointerEvent) => {
    this.dragged = false;
    const target = event.target as HTMLElement;
    const grip = target.closest('.move-grip');
    // A finger on the name scrolls the list; it drags by the dots.
    if (!this.enabled || event.button !== 0 || !event.isPrimary || !(grip || (event.pointerType === 'mouse' && target.closest('.move-name')))) return;
    const row = target.closest<HTMLElement>('.move-line');
    if (!row || row.parentElement !== this.host) return;
    const scroller = scrollerOf(this.host);
    this.drag?.cancel();
    this.drag = new RowDrag(event, row, {
      scroller,
      view: () => {
        const box = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
        const stick = scroller.querySelector('.ml-stick')?.getBoundingClientRect();
        return { top: Math.max(box.top, stick?.bottom ?? 0), bottom: Math.min(box.bottom, window.innerHeight) };
      },
      started: () => { this.dragged = true; this.host.classList.add('rows-dragging'); },
      ended: (steps) => {
        this.host.classList.remove('rows-dragging');
        slideLines(row, () => this.apply(row, steps), !!steps, () => undefined);
      },
    });
  };

  private readonly click = (event: MouseEvent) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-move]');
    const row = (event.target as HTMLElement).closest<HTMLElement>('.move-line');
    // Letting go after a drag is not a click on the name, and a second quick click that lands on another row is not meant for it.
    if ((this.dragged && event.detail) || (this.host.classList.contains('just-moved') && !row?.classList.contains('pinned'))) {
      this.dragged = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!button || !row || button.disabled || !this.enabled) return;
    this.host.querySelectorAll('.pinned').forEach((el) => el.classList.remove('pinned'));
    this.host.classList.add('just-moved');
    row.classList.add('pinned');
    slideGroups(row, scrollerOf(this.host), () => this.apply(row, Number(button.dataset['move'])), () => undefined);
    // Moving a row in the page drops its cursor; at the end of the list the other button takes it.
    const next = button.disabled ? row.querySelector<HTMLElement>('.move-btns [data-move]:not(:disabled)') : button;
    next?.focus({ preventScroll: true });
    clearTimeout(this.settle);
    this.settle = setTimeout(this.rest, 2500);
  };

  private readonly moved = (event: PointerEvent) => { if (event.movementX || event.movementY) this.rest(); };
  private readonly rest = () => {
    if (!this.host.classList.contains('just-moved')) return;
    this.host.classList.remove('just-moved');
    this.host.querySelectorAll('.pinned').forEach((el) => el.classList.remove('pinned'));
  };

  private apply(row: HTMLElement, steps: number) {
    this.zone.run(() => {
      if (steps) this.moveApply(row.dataset['key'] || '', steps);
      this.cdr.detectChanges();
    });
  }
}
