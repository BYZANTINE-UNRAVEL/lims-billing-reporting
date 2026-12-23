import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { LicenceStatus } from '../../lims-api';
import { plainError } from '../../shared/login.service';

/** Shows this computer's Machine ID and takes the licence the vendor issued for it. */
@Component({
  selector: 'app-activation',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="act-card" data-testid="activation">
      <h1>{{ status?.state === 'unlicensed' ? 'Activate LIMS on this computer' : 'Enter a new licence' }}</h1>
      <p class="act-note" *ngIf="status?.state === 'unlicensed'">LIMS needs a licence for this computer. Send the Machine ID below to your software vendor, then paste the licence they send back. Your existing data is safe and is not changed.</p>
      <p class="act-note" *ngIf="status?.lab">Current licence: {{ status?.lab }} · {{ status?.expiry ? 'ends ' + status?.expiry : 'no end date' }}</p>
      <label>Machine ID
        <span class="act-id"><b data-testid="machine-id">{{ status?.machine_id || '—' }}</b>
          <button class="btn" type="button" (click)="copy()" [disabled]="!status?.machine_id">{{ copied() ? 'Copied' : 'Copy' }}</button></span>
      </label>
      <label>Licence
        <textarea data-testid="licence-text" rows="5" [(ngModel)]="text" placeholder="Paste the licence text here (starts with LIMS-LICENCE)" spellcheck="false"></textarea>
      </label>
      <p class="act-error" role="alert" data-testid="licence-error" *ngIf="error() || (status?.state === 'unlicensed' && status?.problem)">{{ error() || status?.problem }}</p>
      <div class="act-actions">
        <button class="btn" type="button" *ngIf="closable" (click)="closed.emit()">Cancel</button>
        <button class="btn" type="button" (click)="loadFile()" [disabled]="busy()">Load licence file…</button>
        <button class="btn primary" type="button" data-testid="licence-activate" (click)="activate()" [disabled]="busy() || !text.trim()">Activate</button>
      </div>
    </section>
  `,
  styles: [`
    :host{position:fixed;inset:0;z-index:5000;display:grid;place-items:center;padding:24px;overflow:auto;color:var(--text);background:var(--bg, #0b1220)}
    .act-card{width:min(520px,100%);box-sizing:border-box;padding:28px;border:1px solid var(--border);border-radius:22px;background:var(--panel);box-shadow:var(--shadow);display:grid;gap:14px}
    h1{margin:0;font-size:20px}
    .act-note{margin:0;font-size:13px;line-height:1.5;color:var(--muted)}
    label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--muted)}
    .act-id{display:flex;align-items:center;gap:10px}
    .act-id b{flex:1;padding:11px 12px;border:1px dashed var(--border);border-radius:11px;font:700 16px/1.2 Consolas,monospace;letter-spacing:.06em;color:var(--text);user-select:all}
    textarea{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--border);border-radius:11px;background:var(--input);color:var(--text);font:12px/1.4 Consolas,monospace;resize:vertical;word-break:break-all}
    .act-error{margin:0;font-size:13px;font-weight:700;color:var(--danger)}
    .act-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}
  `]
})
export class ActivationComponent {
  @Input() status: LicenceStatus | null = null;
  @Input() closable = false;
  @Output() activated = new EventEmitter<LicenceStatus>();
  @Output() closed = new EventEmitter<void>();
  text = '';
  busy = signal(false);
  error = signal('');
  copied = signal(false);

  async copy() {
    try { await navigator.clipboard.writeText(this.status?.machine_id || ''); this.copied.set(true); setTimeout(() => this.copied.set(false), 1500); } catch { /* the code can still be selected by hand */ }
  }
  activate() { return this.run(() => window.limsApi.licenceActivate(this.text)); }
  loadFile() { return this.run(() => window.limsApi.licenceLoadFile()); }

  private async run(work: () => Promise<LicenceStatus | null>) {
    this.busy.set(true); this.error.set('');
    try { const status = await work(); if (status) { this.text = ''; this.activated.emit(status); } }
    catch (error) { this.error.set(plainError(error)); }
    finally { this.busy.set(false); }
  }
}
