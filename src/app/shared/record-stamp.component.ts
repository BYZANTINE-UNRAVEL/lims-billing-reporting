import { CommonModule } from '@angular/common';
import { Component, Input, OnChanges, computed, effect, inject, signal, untracked } from '@angular/core';
import type { RecordStamp } from '../lims-api';
import { DateTimeSettingsService } from './date-time-settings.service';
import { LoginService } from './login.service';

/** "Created by … / Edited by …" for one saved record; a click opens its edit history. Shown only while app login is on. */
@Component({
  selector: 'app-record-stamp',
  standalone: true,
  imports: [CommonModule],
  template: `
    <button *ngIf="visible()" type="button" class="record-stamp" [class.full]="full" title="Open edit history" (click)="open($event)">
      <ng-container *ngIf="full; else short">
        <span>Created by <b>{{ stamp()?.created_by_name || 'Not recorded' }}</b><ng-container *ngIf="stamp()?.created_at"> · {{ when(stamp()?.created_at) }}</ng-container></span>
        <span *ngIf="stamp()?.updated_by_name">Edited by <b>{{ stamp()?.updated_by_name }}</b> · {{ when(stamp()?.updated_at) }}</span>
        <u>Edit history</u>
      </ng-container>
      <ng-template #short>{{ shortText() }}</ng-template>
    </button>
  `,
  styles: [`
    :host{display:block;min-width:0}
    :host-context(.masters-table){display:inline-block;margin-left:10px;vertical-align:middle}
    .record-stamp{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;background:transparent;padding:1px 0;margin:0;color:var(--muted);font:inherit;font-size:11px;font-weight:600;line-height:1.35;text-align:left;cursor:pointer}
    .record-stamp:hover{color:var(--accent);text-decoration:underline}
    .record-stamp.full{display:flex;flex-wrap:wrap;gap:4px 16px;white-space:normal;font-size:12px;padding:6px 2px}
    .record-stamp.full:hover{text-decoration:none}
    .record-stamp b{color:var(--text)}
    .record-stamp u{color:var(--accent)}
  `]
})
export class RecordStampComponent implements OnChanges {
  @Input() type = '';
  @Input() recordId: any = 0;
  /** Heading of the history window. */
  @Input() name = '';
  /** Whole line with both names and times (editors); otherwise one short line (lists). */
  @Input() full = false;

  private login = inject(LoginService);
  private target = signal({ type: '', id: 0 });
  stamp = signal<RecordStamp | null>(null);
  visible = computed(() => this.login.enabled() && !!this.login.user() && this.target().id > 0);
  shortText = computed(() => {
    const s = this.stamp();
    if (s?.updated_by_name) return `Edited: ${s.updated_by_name}`;
    return s?.created_by_name ? `By ${s.created_by_name}` : 'Not recorded';
  });

  constructor() {
    effect(() => {
      const { type, id } = this.target();
      if (this.visible()) untracked(() => this.load(type, id));
    });
    effect(() => {
      const changed = this.login.changedRecords();
      const { type, id } = untracked(() => this.target());
      if (id > 0 && changed.has(`${type}:${id}`)) untracked(() => this.load(type, id));
    });
  }

  ngOnChanges() {
    const next = { type: this.type, id: Number(this.recordId) || 0 };
    const now = this.target();
    if (now.type !== next.type || now.id !== next.id) { this.stamp.set(null); this.target.set(next); }
  }

  when(value?: string) { return value ? DateTimeSettingsService.dateTime(value) : ''; }

  open(event: Event) {
    event.stopPropagation();
    this.login.historyTarget.set({ ...this.target(), title: this.name });
  }

  private async load(type: string, id: number) {
    const stamp = await this.login.stamp(type, id);
    const now = this.target();
    if (now.type === type && now.id === id) this.stamp.set(stamp);
  }
}
