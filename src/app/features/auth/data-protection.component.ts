import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { DataStatus } from '../../lims-api';
import { plainError } from '../../shared/login.service';

type Step = 'intro' | 'code' | 'working' | 'done';

/**
 * Turns on encryption of the lab's data (or replaces the recovery code). The recovery code must be saved or printed,
 * and its last group typed back, before anything is encrypted.
 */
@Component({
  selector: 'app-data-protection',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="dp-backdrop" (click)="step() !== 'working' && closed.emit()">
      <section class="dp-card" data-testid="data-protection" (click)="$event.stopPropagation()">
        <ng-container [ngSwitch]="step()">
          <ng-container *ngSwitchCase="'intro'">
            <h2>{{ newCode ? 'Make a new data recovery code' : 'Protect your lab data' }}</h2>
            <ng-container *ngIf="!newCode">
              <p>LIMS will encrypt the database and every new backup on this computer.</p>
              <ul>
                <li>Staff keep working as now: nothing to type.</li>
                <li>A copy of the database or a backup taken to another computer cannot be read.</li>
                <li>You get a <b>data recovery code</b>. Keep it safe, away from this computer: it opens the data and backups if this computer fails or is replaced.</li>
                <li>A plain backup is made first, and every record is checked before the switch. If anything goes wrong, the data stays as it is.</li>
              </ul>
            </ng-container>
            <p *ngIf="newCode">The old code stops working for this data. Backups made before today still need the old code (or your software vendor).</p>
            <p class="dp-error" *ngIf="error()">{{ error() }}</p>
            <div class="dp-actions">
              <button class="btn" type="button" (click)="closed.emit()">{{ newCode ? 'Cancel' : 'Later' }}</button>
              <button class="btn primary" type="button" data-testid="dp-show-code" (click)="showCode()" [disabled]="busy()">Show recovery code</button>
            </div>
          </ng-container>

          <ng-container *ngSwitchCase="'code'">
            <h2>Your data recovery code</h2>
            <p>Save it to a USB drive or print it, and keep it away from this computer.</p>
            <div class="dp-code" data-testid="dp-code">{{ code() }}</div>
            <div class="dp-row">
              <button class="btn" type="button" (click)="save()">{{ saved() ? 'Saved ✓' : 'Save to file…' }}</button>
              <button class="btn" type="button" (click)="print()">Print</button>
              <button class="btn" type="button" (click)="copy()">{{ copied() ? 'Copied ✓' : 'Copy' }}</button>
            </div>
            <label class="dp-check"><input type="checkbox" data-testid="dp-kept" [(ngModel)]="kept"> I have saved or printed this code and will keep it away from this computer.</label>
            <label>Type the last group of the code ({{ lastHint() }})
              <input data-testid="dp-confirm" [(ngModel)]="confirm" autocomplete="off" spellcheck="false" maxlength="10">
            </label>
            <p class="dp-error" *ngIf="error()">{{ error() }}</p>
            <div class="dp-actions">
              <button class="btn" type="button" (click)="closed.emit()">Cancel</button>
              <button class="btn primary" type="button" data-testid="dp-encrypt" (click)="go()" [disabled]="busy() || !kept || !confirm.trim()">{{ newCode ? 'Use this new code' : 'Encrypt my data now' }}</button>
            </div>
          </ng-container>

          <ng-container *ngSwitchCase="'working'">
            <h2>Encrypting your data…</h2>
            <p>Making a backup, encrypting a copy and checking every record. Do not close LIMS. This can take a few minutes on a large database.</p>
          </ng-container>

          <ng-container *ngSwitchCase="'done'">
            <h2>{{ newCode ? 'New recovery code saved' : 'Your data is encrypted' }}</h2>
            <p *ngIf="result() as r" data-testid="dp-result">{{ r.tables }} tables and {{ r.rows }} records were checked and match. New backups are encrypted too.</p>
            <p *ngIf="(result()?.plain_backups || 0) > 0" class="dp-warn">{{ result()?.plain_backups }} older backup{{ result()?.plain_backups === 1 ? ' is' : 's are' }} not encrypted (including the one made just now), in {{ result()?.backup_dir }}. They were left in place. Delete them, or move them somewhere safe, when you no longer need them.</p>
            <div class="dp-actions"><button class="btn primary" type="button" data-testid="dp-close" (click)="finished.emit()">Close</button></div>
          </ng-container>
        </ng-container>
      </section>
    </div>
  `,
  styles: [`
    .dp-backdrop{position:fixed;inset:0;z-index:4500;display:grid;place-items:center;padding:24px;background:rgba(5,10,20,.55);overflow:auto}
    .dp-card{width:min(560px,100%);box-sizing:border-box;padding:26px;border:1px solid var(--border);border-radius:20px;background:var(--panel);color:var(--text);box-shadow:var(--shadow);display:grid;gap:12px}
    h2{margin:0;font-size:19px}
    p,li{margin:0;font-size:13px;line-height:1.55;color:var(--muted)} ul{margin:0;padding-left:18px;display:grid;gap:6px}
    .dp-code{padding:14px;border:2px dashed var(--accent,#2563eb);border-radius:12px;font:700 20px/1.3 Consolas,monospace;letter-spacing:.08em;text-align:center;user-select:all;color:var(--text)}
    .dp-row,.dp-actions{display:flex;gap:10px;flex-wrap:wrap} .dp-actions{justify-content:flex-end}
    label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--muted)}
    .dp-check{display:flex;align-items:flex-start;gap:8px;font-weight:600}
    input:not([type=checkbox]){padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--input);color:var(--text);font:700 15px Consolas,monospace;letter-spacing:.08em}
    .dp-error{color:var(--danger);font-weight:700} .dp-warn{color:#b45309;font-weight:600}
  `]
})
export class DataProtectionComponent {
  /** true: replace the recovery code of data that is already encrypted. */
  @Input() newCode = false;
  @Output() closed = new EventEmitter<void>();
  @Output() finished = new EventEmitter<void>();
  step = signal<Step>('intro');
  code = signal('');
  busy = signal(false);
  error = signal('');
  saved = signal(false);
  copied = signal(false);
  result = signal<{ tables: number; rows: number; plain_backups: number; backup_dir: string } | null>(null);
  kept = false;
  confirm = '';

  lastHint() { return this.code() ? '5 characters' : ''; }

  async showCode() {
    await this.run(async () => { this.code.set((await window.limsApi.dataPrepare()).code); this.step.set('code'); });
  }
  async save() { await this.run(async () => { if (await window.limsApi.dataSaveCode(this.code())) this.saved.set(true); }); }
  async copy() {
    try { await navigator.clipboard.writeText(this.code()); this.copied.set(true); setTimeout(() => this.copied.set(false), 1500); } catch { /* it can be selected by hand */ }
  }
  /** Prints from a hidden frame, so the code is never written to a file on this computer. */
  print() {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px';
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<html><body style="font-family:Arial;padding:40px"><h2>LIMS data recovery code</h2><p style="font:700 26px Consolas,monospace;letter-spacing:3px">${this.code()}</p><p>Keep this safe and away from the LIMS computer. It opens the lab's encrypted data and backups if this computer fails.</p><p>Printed ${new Date().toLocaleDateString()}</p></body></html>`);
    doc.close();
    setTimeout(() => { try { frame.contentWindow?.print(); } finally { setTimeout(() => frame.remove(), 1000); } }, 100);
  }

  async go() {
    this.error.set('');
    if (this.newCode) {
      await this.run(async () => { await window.limsApi.dataNewCode(this.confirm); this.result.set(null); this.step.set('done'); });
      return;
    }
    this.step.set('working');
    try { this.result.set(await window.limsApi.dataEncrypt(this.confirm)); this.step.set('done'); }
    catch (error) { this.error.set(plainError(error)); this.step.set('code'); }
  }

  private async run(work: () => Promise<void>) {
    this.busy.set(true); this.error.set('');
    try { await work(); } catch (error) { this.error.set(plainError(error)); } finally { this.busy.set(false); }
  }
}

/** Encrypted data that this computer cannot open yet (new computer, Windows reinstalled, folder copied). */
@Component({
  selector: 'app-data-unlock',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="du-card" data-testid="data-unlock">
      <h1>Unlock your LIMS data</h1>
      <p>The data in this folder is encrypted, and this computer does not have its key yet (for example a new computer, Windows reinstalled, or the data folder was copied here). Nothing has been lost.</p>
      <label>Data recovery code
        <input data-testid="du-code" [(ngModel)]="code" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" spellcheck="false">
      </label>
      <p class="du-error" role="alert" *ngIf="error()" data-testid="du-error">{{ error() }}</p>
      <div class="du-actions">
        <button class="btn" type="button" (click)="loadFile()" [disabled]="busy()">Load unlock file…</button>
        <button class="btn primary" type="button" data-testid="du-unlock" (click)="unlock()" [disabled]="busy() || !code.trim()">Unlock</button>
      </div>
      <p class="du-note">No recovery code? Send your software vendor this computer's Machine ID <b>{{ status?.machine_id }}</b> and the recovery file
        <a href="#" (click)="$event.preventDefault(); show()">lims-data.limsrec</a> from the data folder ({{ status?.data_dir }}). They will send an unlock file for this computer.</p>
    </section>
  `,
  styles: [`
    :host{position:fixed;inset:0;z-index:5000;display:grid;place-items:center;padding:24px;overflow:auto;color:var(--text);background:var(--bg,#0b1220)}
    .du-card{width:min(540px,100%);box-sizing:border-box;padding:28px;border:1px solid var(--border);border-radius:22px;background:var(--panel);box-shadow:var(--shadow);display:grid;gap:14px}
    h1{margin:0;font-size:20px} p{margin:0;font-size:13px;line-height:1.5;color:var(--muted)}
    label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--muted)}
    input{padding:11px 12px;border:1px solid var(--border);border-radius:11px;background:var(--input);color:var(--text);font:700 15px Consolas,monospace;letter-spacing:.06em}
    .du-error{color:var(--danger);font-weight:700} .du-actions{display:flex;justify-content:flex-end;gap:10px}
    .du-note{font-size:12px} a{color:var(--accent)}
  `]
})
export class DataUnlockComponent {
  @Input() status: DataStatus | null = null;
  @Output() unlocked = new EventEmitter<DataStatus>();
  code = '';
  busy = signal(false);
  error = signal('');

  unlock() { return this.run(() => window.limsApi.dataUnlockCode(this.code)); }
  loadFile() { return this.run(() => window.limsApi.dataUnlockFile()); }
  show() { void window.limsApi.dataShowRecoveryFile().catch(() => undefined); }

  private async run(work: () => Promise<DataStatus | null>) {
    this.busy.set(true); this.error.set('');
    try { const s = await work(); if (s) { this.code = ''; this.unlocked.emit(s); } }
    catch (error) { this.error.set(plainError(error)); }
    finally { this.busy.set(false); }
  }
}
