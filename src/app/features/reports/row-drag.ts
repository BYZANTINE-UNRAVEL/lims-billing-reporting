/** Dragging tests in their card, cards in their department and departments in the report (Grid layout of Report Typing). Side headers keep their place. */

/** Order of the lines (by index) once the test at place `from` is moved to place `to`; lines that are not tests stay where they are. */
export function movedOrder(isTest: boolean[], from: number, to: number): number[] {
  const slots = isTest.map((test, i) => (test ? i : -1)).filter((i) => i >= 0);
  const tests = [...slots];
  tests.splice(to, 0, ...tests.splice(from, 1));
  const order = isTest.map((_, i) => i);
  slots.forEach((slot, n) => { order[slot] = tests[n]; });
  return order;
}

/** Order numbers to share out, smallest first. Equal ones are set apart, or a move would change nothing: tests by 0.001, cards and departments by 1 (printing drops fractions of a card's order). */
export function distinctRanks(values: number[], step = 0.001): number[] {
  let prev = Number.NEGATIVE_INFINITY;
  return [...values].sort((a, b) => a - b).map((value) => (prev = value > prev ? value : Math.round((prev + step) * 1000) / 1000));
}

/** Top of each line (by its own index) when the lines are stacked in this order. */
export function stackedTops(order: number[], heights: number[]): number[] {
  const tops: number[] = [];
  let y = 0;
  for (const i of order) { tops[i] = y; y += heights[i]; }
  return tops;
}

/** Place whose top is nearest to where the row is being held. */
export function nearestPlace(tops: number[], y: number): number {
  let best = 0;
  tops.forEach((top, i) => { if (Math.abs(top - y) < Math.abs(tops[best] - y)) best = i; });
  return best;
}

/** Order numbers for cards and departments: whole and at least 1, as 0 is read as "not set" when a report is printed. */
export function wholeRanks(values: number[]): number[] {
  return distinctRanks(values.map((value) => Math.max(1, Math.round(value) || 0)), 1);
}

const SLIDE_MS = 160;
const EASE = 'cubic-bezier(.2,.7,.3,1)';
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A test's row with whatever is shown under it (its interpretation line), a side header, a card or a department. */
export interface Line { row: HTMLElement; parts: HTMLElement[]; test: boolean; }

function linesOf(card: HTMLElement): Line[] {
  const lines: Line[] = [];
  let open = false;
  for (const el of Array.from(card.children) as HTMLElement[]) {
    if (el.classList.contains('move-line')) lines.push({ row: el, parts: [el], test: true }); // Masters lists
    else if (el.classList.contains('result-row')) { lines.push({ row: el, parts: [el], test: !!el.dataset['entryKey'] }); open = true; }
    else if (el.matches('.department-card, .department-block')) { lines.push({ row: el, parts: [el], test: true }); open = false; }
    else if (el.classList.contains('profile-remarks-row')) open = false;
    else if (open) lines[lines.length - 1].parts.push(el);
  }
  return lines;
}

const topOf = (el: Element) => el.getBoundingClientRect().top;

export function glow(el: HTMLElement) {
  const ring = el.matches('.result-row, .move-line') ? 0 : 2;
  el.animate([
    { boxShadow: `inset 0 0 0 999px color-mix(in srgb, var(--accent) 24%, transparent), 0 0 0 ${ring}px var(--accent)` },
    { boxShadow: `inset 0 0 0 999px transparent, 0 0 0 ${ring}px transparent` },
  ], { id: 'moved', duration: 1000, easing: 'ease-out' });
}

/** Run a change of order; every line then slides from where it was on screen to its new place, and a moved row glows for a second. */
export function slideLines(row: HTMLElement, change: () => void, moved: boolean, done: () => void) {
  const card = row.parentElement;
  if (!card) { change(); return; }
  const base = () => card.getBoundingClientRect().top;
  const from = base();
  const parts = linesOf(card).flatMap((line) => line.parts);
  const before = new Map(parts.map((el) => [el, el.getBoundingClientRect().top - from]));
  parts.forEach((el) => { el.getAnimations().forEach((a) => a.id === 'slide' && a.cancel()); el.style.transform = ''; el.style.transition = ''; });
  change();
  const now = base();
  const running: Promise<unknown>[] = [];
  if (!calm()) {
    before.forEach((top, el) => {
      const by = top - (el.getBoundingClientRect().top - now);
      if (Math.abs(by) < 1 || !el.isConnected) return;
      running.push(el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { id: 'slide', duration: SLIDE_MS, easing: EASE }).finished);
    });
  }
  if (moved) glow(row);
  Promise.allSettled(running).then(done);
}

/** Change the order of cards or departments. The moved one stays where it is on screen (so its buttons stay under the mouse) and the others slide softly past it. */
export function slideGroups(group: HTMLElement, scroller: HTMLElement, change: () => void, done: () => void) {
  const list = group.parentElement;
  if (!list) { change(); return; }
  const y = topOf(group);
  const stay = () => { scroller.scrollTop += topOf(group) - y; };
  const parts = linesOf(list).flatMap((line) => line.parts);
  parts.forEach((el) => el.getAnimations().forEach((a) => a.id === 'slide' && a.cancel()));
  const before = new Map(parts.map((el) => [el, topOf(el)]));
  change();
  stay();
  // The "Typed above" card may change height with the new order, so the place is put right once more, unless the user scrolls.
  let taken = false;
  const take = () => { taken = true; };
  const inputs = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
  inputs.forEach((name) => scroller.addEventListener(name, take, { passive: true }));
  const running: Promise<unknown>[] = [];
  if (!calm()) {
    before.forEach((top, el) => {
      const by = Math.max(-60, Math.min(60, top - topOf(el)));
      if (Math.abs(by) >= 1 && el.isConnected) running.push(el.animate([{ transform: `translateY(${by}px)`, opacity: .6 }, { transform: 'none', opacity: 1 }], { id: 'slide', duration: SLIDE_MS, easing: EASE }).finished);
    });
  }
  glow(group);
  Promise.allSettled(running).then(() => {
    inputs.forEach((name) => scroller.removeEventListener(name, take));
    if (!taken) stay();
    done();
  });
}

export interface RowDragHooks {
  scroller: HTMLElement;
  /** Fixed areas above and below; near them the list scrolls by itself. */
  view: () => { top: number; bottom: number };
  started: () => void;
  /** Class for the list while dragging that folds each card or department to its heading; tests do not fold. */
  fold?: string;
  /** Steps moved (0 = put back), always called once after started(). */
  ended: (steps: number) => void;
}

/** Follows one press on a row. Nothing happens until the pointer has moved a little, so a click stays a click. */
export class RowDrag {
  active = false;
  private readonly row: HTMLElement;
  private lines: Line[] = [];
  private self = 0;
  private from = 0;
  private to = 0;
  /** Tops of every line for each place the row could go to. */
  private plans: number[][] = [];
  private grab = 0;
  private frame = 0;
  private last = 0;
  private y: number;

  constructor(private readonly press: PointerEvent, row: HTMLElement, private readonly hooks: RowDragHooks) {
    this.row = row;
    this.y = press.clientY;
    window.addEventListener('pointermove', this.move);
    window.addEventListener('pointerup', this.up);
    window.addEventListener('pointercancel', this.cancel);
    window.addEventListener('blur', this.cancel);
    // On <html>, not window: zone.js joins listeners on one target, and the window already has a passive one that may not block a key.
    document.documentElement.addEventListener('keydown', this.key, true);
  }

  readonly cancel = () => this.finish(0);
  private readonly up = (event: PointerEvent) => { if (event.pointerId === this.press.pointerId) this.finish(this.to - this.from); };
  private readonly key = (event: KeyboardEvent) => {
    if (!this.active) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') this.cancel();
  };

  private readonly move = (event: PointerEvent) => {
    if (event.pointerId !== this.press.pointerId) return;
    this.y = event.clientY;
    if (this.active || Math.abs(this.y - this.press.clientY) < 5) return;
    this.start();
  };

  private start() {
    const card = this.row.parentElement!;
    this.lines = linesOf(card);
    this.self = this.lines.findIndex((line) => line.row === this.row);
    if (this.self < 0) { this.finish(0); return; }
    this.active = true;
    this.hooks.started();
    if (this.hooks.fold) this.foldList(card, this.hooks.fold);
    const rects = this.lines.map((line) => ({ top: topOf(line.parts[0]), bottom: Math.max(...line.parts.map((el) => el.getBoundingClientRect().bottom)) }));
    const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
    const heights = rects.map((box, i) => (rects[i + 1]?.top ?? box.bottom + gap) - box.top);
    const tests = this.lines.map((line) => line.test);
    this.from = this.to = tests.slice(0, this.self).filter(Boolean).length;
    this.plans = tests.filter(Boolean).map((_, place) => stackedTops(movedOrder(tests, this.from, place), heights));
    this.grab = this.press.clientY - rects[this.self].top;
    this.lines.forEach((line, i) => line.parts.forEach((el) => {
      if (i === this.self) el.classList.add('row-dragging');
      else if (!calm()) el.style.transition = `transform ${SLIDE_MS}ms ${EASE}`;
    }));
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Fold every line to its heading and keep the one being dragged under the pointer, with blank space where scrolling is not enough. */
  private foldList(list: HTMLElement, fold: string) {
    const { scroller } = this.hooks;
    const held = this.lines[this.self].parts[0], first = this.lines[0].parts[0], last = this.row.parentElement!.querySelector<HTMLElement>(':scope > :last-child')!;
    this.home = topOf(held);
    scroller.style.overflowAnchor = 'none';
    list.classList.add(fold);
    scroller.scrollTop += topOf(held) - this.home;
    const off = this.home - topOf(held);
    if (Math.abs(off) > 1) {
      const el = off > 0 ? first : last, side = off > 0 ? 'margin-top' : 'margin-bottom';
      el.style.setProperty(side, `${parseFloat(getComputedStyle(el).getPropertyValue(side)) + Math.abs(off)}px`, 'important');
      this.spaced = [el, side];
      scroller.scrollTop += topOf(held) - this.home;
    }
    this.unfold = () => {
      const y = topOf(held);
      list.classList.remove(fold);
      if (this.spaced) this.spaced[0].style.removeProperty(this.spaced[1]);
      this.lines.forEach((line) => line.parts.forEach((el) => { el.style.transition = ''; el.style.transform = ''; }));
      requestAnimationFrame(() => requestAnimationFrame(() => { scroller.style.overflowAnchor = ''; }));
      return y;
    };
  }
  /** Where the dragged heading was on screen when it was picked up. */
  private home = 0;
  private spaced: [HTMLElement, string] | null = null;
  private unfold: (() => number) | null = null;

  /** Every frame, as the list may be scrolling under a still pointer. */
  private readonly tick = (now: number) => {
    const { scroller } = this.hooks;
    const view = this.hooks.view();
    const near = 36;
    const push = this.y < view.top + near ? this.y - view.top - near : this.y > view.bottom - near ? this.y - view.bottom + near : 0;
    const passed = Math.min(50, now - (this.last || now));
    this.last = now;
    if (push) scroller.scrollTop += Math.max(-1, Math.min(1, push / near)) * passed * .7;
    // The card's first line never leaves the card, so its untransformed top is the zero of every plan.
    const card = this.row.parentElement!.getBoundingClientRect().top + this.offset();
    const home = this.plans[this.from];
    const lowest = Math.max(...this.plans.map((plan) => plan[this.self]));
    const highest = Math.min(...this.plans.map((plan) => plan[this.self]));
    const held = Math.max(highest - 8, Math.min(lowest + 8, this.y - this.grab - card));
    this.to = nearestPlace(this.plans.map((plan) => plan[this.self]), held);
    this.lines.forEach((line, i) => {
      const by = (i === this.self ? held : this.plans[this.to][i]) - home[i];
      const value = by ? `translateY(${by}px)` : '';
      line.parts.forEach((el) => { if (el.style.transform !== value) el.style.transform = value; });
    });
    this.frame = requestAnimationFrame(this.tick);
  };

  /** From the card's top to its first line (offsetTop ignores transforms). */
  private offset(): number {
    const card = this.row.parentElement!, first = this.lines[0].parts[0];
    return first.offsetParent === card ? first.offsetTop + card.clientTop : first.offsetTop - card.offsetTop;
  }

  private finish(steps: number) {
    window.removeEventListener('pointermove', this.move);
    window.removeEventListener('pointerup', this.up);
    window.removeEventListener('pointercancel', this.cancel);
    window.removeEventListener('blur', this.cancel);
    document.documentElement.removeEventListener('keydown', this.key, true);
    cancelAnimationFrame(this.frame);
    if (!this.active) return;
    this.active = false;
    this.lines[this.self].parts.forEach((el) => el.classList.remove('row-dragging'));
    const y = this.unfold?.();
    this.hooks.ended(steps);
    // Opened again: the heading stays where it was dropped, or goes back to where it was picked up.
    if (y !== undefined) this.hooks.scroller.scrollTop += topOf(this.lines[this.self].parts[0]) - (steps ? y : this.home);
  }
}
