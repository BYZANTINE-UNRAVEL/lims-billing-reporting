import { Directive, ElementRef, Injectable, Input, computed, effect, inject, signal } from '@angular/core';
import type { AuthStatus, RecordStamp } from '../lims-api';

export type HistoryTarget = { type: string; id: number; title: string };

/** Electron prefixes errors from the main process; people only need the message. */
export function plainError(error: any, fallback = 'Something went wrong.'): string {
  return String(error?.message || error || fallback).replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '') || fallback;
}

/**
 * State of the optional app login for the screens. It only decides what to show: the main process checks every call
 * itself, so a hidden button is a convenience and not the protection.
 */
@Injectable({ providedIn: 'root' })
export class LoginService {
  readonly status = signal<AuthStatus | null>(null);
  readonly enabled = computed(() => !!this.status()?.enabled);
  readonly user = computed(() => this.status()?.user || null);
  readonly isAdmin = computed(() => !this.enabled() || !!this.user()?.is_admin);
  /** Record whose edit history is open. */
  readonly historyTarget = signal<HistoryTarget | null>(null);
  readonly changedRecords = signal<Set<string>>(new Set());

  private waiting = new Map<string, Array<{ id: number; done: (stamp: RecordStamp | null) => void }>>();

  async refresh() { this.status.set(await window.limsApi.authStatus()); }

  /** True when login is off, for admins, and when the role has one of these permissions. */
  can(...permissions: string[]): boolean {
    return this.isAdmin() || permissions.some(p => !!this.user()?.permissions.includes(p));
  }

  canOpenTab(tab: string): boolean { return this.isAdmin() || !!this.user()?.tabs.includes(tab); }

  /** Lists ask for one record each; requests made together go out as one call. */
  stamp(type: string, id: number): Promise<RecordStamp | null> {
    return new Promise(done => {
      const queue = this.waiting.get(type);
      if (queue) { queue.push({ id, done }); return; }
      this.waiting.set(type, [{ id, done }]);
      setTimeout(async () => {
        const batch = this.waiting.get(type) || [];
        this.waiting.delete(type);
        let stamps: Record<number, RecordStamp> = {};
        try { stamps = await window.limsApi.historyStamps(type, batch.map(x => x.id)); } catch { /* shown as not recorded */ }
        batch.forEach(x => x.done(stamps[x.id] || null));
      }, 15);
    });
  }
}

/** Hides a button the signed-in role cannot use: appNeed="bills:edit" (several: "reports:edit,reports:approve"). */
@Directive({ selector: '[appNeed]', standalone: true })
export class NeedDirective {
  private login = inject(LoginService);
  private host = inject(ElementRef<HTMLElement>);
  private need = signal('');
  @Input() set appNeed(value: string) { this.need.set(value); }
  constructor() {
    effect(() => {
      const list = this.need().split(',').map(x => x.trim()).filter(Boolean);
      if (!list.length || this.login.can(...list)) this.host.nativeElement.style.removeProperty('display');
      else this.host.nativeElement.style.setProperty('display', 'none', 'important');
    });
  }
}
