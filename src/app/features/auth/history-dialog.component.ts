import { CommonModule } from '@angular/common';
import { Component, HostListener, Input, effect, inject, signal, untracked } from '@angular/core';
import type { HistoryRow } from '../../lims-api';
import { DateTimeSettingsService } from '../../shared/date-time-settings.service';
import { HistoryTarget, LoginService, plainError } from '../../shared/login.service';

/** One list of history rows: used by the record window and by the admin's Activity list. */
@Component({
  selector: 'app-history-rows',
  standalone: true,
  imports: [CommonModule],
  template: `
    <article class="history-row" *ngFor="let r of rows; trackBy: trackRow">
      <header>
        <b>{{ r.what }}</b>
        <span class="record" *ngIf="showRecord && r.type">{{ r.type_label }} · {{ r.label }}</span>
        <span class="who">{{ r.user || 'Not recorded' }} · {{ when(r.at) }}</span>
      </header>
      <p *ngIf="r.text">{{ r.text }}</p>
      <ul *ngIf="r.changes.length">
        <li *ngFor="let c of shown(r)">
          <span class="field">{{ c.f }}</span>
          <ng-container *ngIf="c.t; else values">{{ c.t }}</ng-container>
          <ng-template #values>
            <ng-container *ngIf="c.a"><s>{{ c.a }}</s> → </ng-container><b>{{ c.b || 'empty' }}</b>
          </ng-template>
        </li>
      </ul>
      <button type="button" class="more" *ngIf="r.changes.length > limit" (click)="toggle(r.id)">{{ opened.has(r.id) ? 'Show less' : 'Show all ' + r.changes.length + ' changes' }}</button>
    </article>
  `,
  styles: [`
    :host{display:grid;gap:8px}
    .history-row{border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:var(--row);font-size:13px}
    header{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
    .record{color:var(--text);overflow-wrap:anywhere}
    .who{margin-left:auto;color:var(--muted);font-size:12px}
    p{margin:6px 0 0;color:var(--muted);overflow-wrap:anywhere}
    ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:4px}
    li{display:block;overflow-wrap:anywhere}
    .field{display:inline-block;min-width:150px;margin-right:10px;color:var(--muted)}
    s{color:var(--muted)}
    .more{margin-top:8px;border:0;background:transparent;color:var(--accent);font-weight:700;cursor:pointer;padding:0}
  `]
})
export class HistoryRowsComponent {
  @Input() rows: HistoryRow[] = [];
  @Input() showRecord = false;
  readonly limit = 12;
  opened = new Set<number>();
  trackRow = (_: number, r: HistoryRow) => r.id;
  when(value: string) { return DateTimeSettingsService.dateTime(value); }
  shown(r: HistoryRow) { return this.opened.has(r.id) ? r.changes : r.changes.slice(0, this.limit); }
  toggle(id: number) { if (!this.opened.delete(id)) this.opened.add(id); }
}

@Component({
  selector: 'app-history-dialog',
  standalone: true,
  imports: [CommonModule, HistoryRowsComponent],
  template: `
    <div class="history-backdrop" *ngIf="login.historyTarget() as t" (click)="close()">
      <section class="history-card" role="dialog" aria-modal="true" aria-label="Edit history" data-testid="history-dialog" (click)="$event.stopPropagation()">
        <header>
          <div><h3>Edit history</h3><p>{{ t.title }}</p></div>
          <button class="btn secondary small" type="button" (click)="close()">Close</button>
        </header>
        <div class="history-body">
          <p class="note" *ngIf="error()">{{ error() }}</p>
          <p class="note" *ngIf="!loading() && !error() && !rows().length">Nothing recorded yet. Changes are recorded from the day app login was turned on.</p>
          <app-history-rows [rows]="rows()"></app-history-rows>
        </div>
      </section>
    </div>
  `,
  styles: [`
    .history-backdrop{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:24px;background:rgba(15,23,42,.6)}
    .history-card{width:min(760px,100%);max-height:86vh;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:18px;background:var(--bg);color:var(--text);box-shadow:var(--shadow);overflow:hidden}
    .history-card>header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding:16px 18px;border-bottom:1px solid var(--border)}
    h3{margin:0;font-size:17px}header p{margin:4px 0 0;color:var(--muted);font-size:13px;overflow-wrap:anywhere}
    .history-body{padding:14px 18px 18px;overflow:auto;min-height:80px}
    .note{margin:0 0 8px;color:var(--muted);font-size:13px}
  `]
})
export class HistoryDialogComponent {
  login = inject(LoginService);
  rows = signal<HistoryRow[]>([]);
  loading = signal(false);
  error = signal('');

  constructor() { effect(() => { const t = this.login.historyTarget(); if (t) untracked(() => this.load(t)); }); }

  @HostListener('document:keydown.escape') close() { this.login.historyTarget.set(null); }

  private async load(t: HistoryTarget) {
    this.rows.set([]); this.error.set(''); this.loading.set(true);
    try {
      const rows = await window.limsApi.historyList(t.type, t.id);
      if (this.login.historyTarget() === t) this.rows.set(rows);
    } catch (error) { this.error.set(plainError(error)); }
    finally { this.loading.set(false); }
  }
}
