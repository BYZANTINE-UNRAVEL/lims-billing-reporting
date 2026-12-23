import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppComponent } from '../../app.component';
import { LoginService, plainError } from '../../shared/login.service';
import { HistoryDialogComponent } from './history-dialog.component';
import { RecoveryCodeComponent } from './recovery-code.component';
import { ActivationComponent } from './activation.component';
import { DataProtectionComponent, DataUnlockComponent } from './data-protection.component';
import type { DataStatus, LicenceStatus } from '../../lims-api';

/** Root of the app: opens it straight away when app login is off, and asks who is using it when login is on. */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, AppComponent, HistoryDialogComponent, RecoveryCodeComponent, ActivationComponent, DataUnlockComponent, DataProtectionComponent],
  template: `
    <app-activation *ngIf="licence() && (!licensed() || renewing()) && !closing()" [status]="licence()" [closable]="licensed()" (activated)="onActivated($event)" (closed)="renewing.set(false)"></app-activation>
    <aside class="licence-notice" [class.ended]="licence()?.state === 'view_only'" data-testid="licence-notice" *ngIf="licensed() && licence()?.warning && !noticeHidden() && !renewing()">
      <span>{{ licence()?.warning }}</span>
      <button class="btn primary" type="button" (click)="renewing.set(true)">Enter new licence</button>
      <button class="btn" type="button" *ngIf="licence()?.state !== 'view_only'" (click)="noticeHidden.set(true)">Later</button>
    </aside>
    <app-data-unlock *ngIf="licensed() && data()?.state === 'locked' && !closing()" [status]="data()" (unlocked)="onUnlocked($event)"></app-data-unlock>
    <app-data-protection *ngIf="open() && data()?.state === 'plain' && login.isAdmin() && !protectLater()" (closed)="protectLater.set(true)" (finished)="onProtected()"></app-data-protection>
    <app-main *ngIf="open()"></app-main>
    <app-history-dialog *ngIf="open() && login.enabled()"></app-history-dialog>

    <main class="login-page" *ngIf="login.status() as s" [hidden]="open()">
      <section class="login-card" *ngIf="!open() && !closing()">
        <div class="login-mark" aria-hidden="true">{{ (s.org_name || 'L').charAt(0) }}</div>
        <h1>{{ s.org_name }}</h1>

        <app-recovery-code *ngIf="newCode(); else forms" [code]="newCode()" (saved)="newCode.set('')"></app-recovery-code>

        <ng-template #forms>
          <form *ngIf="mode() === 'login'; else forgot" (ngSubmit)="signIn()">
            <p class="login-note" *ngIf="message()">{{ message() }}</p>
            <label>Username<input name="username" data-testid="login-username" [(ngModel)]="username" autocomplete="username" autofocus></label>
            <label>Password<input name="password" data-testid="login-password" [type]="show ? 'text' : 'password'" [(ngModel)]="password" autocomplete="current-password"></label>
            <label class="login-check"><input type="checkbox" name="show" [(ngModel)]="show"> Show password</label>
            <p class="login-error" role="alert" *ngIf="error()">{{ error() }}</p>
            <button class="btn primary" data-testid="login-submit" type="submit" [disabled]="busy() || !username.trim() || !password">{{ busy() ? 'Signing in…' : 'Sign in' }}</button>
            <button class="login-link" type="button" (click)="go('forgot')">Forgot password?</button>
          </form>

          <ng-template #forgot>
            <form (ngSubmit)="recover()">
              <p class="login-note">Staff: ask an admin to set a new password in Settings &amp; Backup → App login.<br>Admin: enter the recovery code you saved when login was turned on.</p>
              <label>Admin username<input name="username" [(ngModel)]="username" autocomplete="username"></label>
              <label>Recovery code<input name="code" [(ngModel)]="code" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off"></label>
              <label>New password<input name="newPassword" type="password" [(ngModel)]="newPassword" autocomplete="new-password"></label>
              <label>New password again<input name="newPassword2" type="password" [(ngModel)]="newPassword2" autocomplete="new-password"></label>
              <p class="login-error" role="alert" *ngIf="error()">{{ error() }}</p>
              <button class="btn primary" type="submit" [disabled]="busy() || !username.trim() || !code.trim() || !newPassword">Set new password</button>
              <button class="login-link" type="button" (click)="go('login')">Back to sign in</button>
            </form>
          </ng-template>
        </ng-template>
      </section>
      <section class="login-card" *ngIf="closing()"><h1>Closing LIMS…</h1><p class="login-note">{{ closing() }}</p></section>
    </main>
  `,
  styles: [`
    .login-page{position:fixed;inset:0;display:grid;place-items:center;padding:24px;overflow:auto;color:var(--text)}
    .login-page[hidden]{display:none}
    .licence-notice{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:4000;display:flex;align-items:center;gap:12px;max-width:min(900px,92vw);padding:10px 14px;border:1px solid #d97706;border-radius:14px;background:#fff7e6;color:#5b3a00;font-size:13px;font-weight:600;box-shadow:var(--shadow)}
    .licence-notice.ended{border-color:#dc2626;background:#fee2e2;color:#7f1d1d}
    .login-card{width:min(380px,100%);box-sizing:border-box;padding:28px;border:1px solid var(--border);border-radius:22px;background:var(--panel);box-shadow:var(--shadow);display:grid;gap:14px;justify-items:center}
    .login-mark{width:52px;height:52px;border-radius:16px;display:grid;place-items:center;background:var(--accent-gradient);color:#fff;font-weight:900;font-size:24px}
    .login-card h1{margin:0;font-size:20px;text-align:center}
    form,app-recovery-code{width:100%;display:grid;gap:12px}
    label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--muted)}
    input:not([type=checkbox]){width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--border);border-radius:11px;background:var(--input);color:var(--text);font-size:14px}
    .login-check{display:flex;align-items:center;gap:8px}
    .login-note{margin:0;font-size:12px;line-height:1.5;color:var(--muted)}
    .login-error{margin:0;font-size:13px;font-weight:700;color:var(--danger)}
    .login-link{border:0;background:transparent;color:var(--accent);font-weight:700;cursor:pointer;padding:4px}
  `]
})
export class AppRootComponent implements OnInit, OnDestroy {
  login = inject(LoginService);
  licence = signal<LicenceStatus | null>(null);
  licensed = computed(() => { const l = this.licence(); return !!l && l.state !== 'unlicensed'; });
  renewing = signal(false);
  noticeHidden = signal(false);
  /** Encryption of the lab's data on this computer. */
  data = signal<DataStatus | null>(null);
  dataOpen = computed(() => { const d = this.data(); return !!d && d.state !== 'locked'; });
  /** "Later" on the data protection prompt: asked again at the next start. */
  protectLater = signal(false);
  open = computed(() => { const s = this.login.status(); return this.licensed() && this.dataOpen() && !!s && (!s.enabled || !!s.user); });
  private licenceTimer: any;
  mode = signal<'login' | 'forgot'>('login');
  busy = signal(false);
  error = signal('');
  message = signal('');
  newCode = signal('');
  closing = signal('');
  username = ''; password = ''; show = false;
  code = ''; newPassword = ''; newPassword2 = '';
  private stops: Array<(() => void) | undefined> = [];

  async ngOnInit() {
    this.applyTheme();
    this.stops.push(
      window.limsApi.onHistoryChanged(refs => this.login.changedRecords.set(new Set(refs.map(r => `${r.type}:${r.id}`)))),
      window.limsApi.onLicenceChanged?.(() => void this.refreshLicence()),
      window.limsApi.onAuthChanged(text => { if (!this.open()) return; this.message.set(text || ''); void this.login.refresh(); }),
      // Once the app itself is open it handles closing, with its own questions about unsaved work.
      window.limsApi.onCloseRequest?.(() => { if (!this.open()) void this.closeFromLogin(); }) as any
    );
    // The computer licence comes first: without it the main process answers nothing else.
    await this.refreshLicence();
    this.licenceTimer = setInterval(() => void this.refreshLicence(), 30 * 60 * 1000);
    if (this.licensed()) await this.afterLicence();
  }

  /** Licensed: is the data open on this computer? Only then can anyone sign in. */
  private async afterLicence() {
    try { this.data.set(await window.limsApi.dataStatus()); } catch (error) { console.error(error); return; }
    if (this.dataOpen()) await this.login.refresh();
  }

  async onUnlocked(status: DataStatus) {
    this.data.set(status);
    await this.login.refresh();
  }

  async onProtected() {
    try { this.data.set(await window.limsApi.dataStatus()); } catch { /* shown again next start */ }
  }

  ngOnDestroy() { this.stops.forEach(stop => stop?.()); clearInterval(this.licenceTimer); }

  private async refreshLicence() {
    try { this.licence.set(await window.limsApi.licenceStatus()); } catch (error) { console.error(error); }
  }

  async onActivated(status: LicenceStatus) {
    this.licence.set(status);
    this.renewing.set(false);
    this.noticeHidden.set(false);
    if (!this.login.status() || !this.data()) await this.afterLicence();
  }

  go(mode: 'login' | 'forgot') { this.mode.set(mode); this.error.set(''); this.password = ''; this.code = ''; this.newPassword = ''; this.newPassword2 = ''; }

  async signIn() {
    await this.run(async () => {
      await window.limsApi.authLogin({ username: this.username, password: this.password });
      this.message.set('');
      await this.login.refresh();
      this.username = ''; this.show = false;
    });
    this.password = '';
  }

  async recover() {
    if (this.newPassword !== this.newPassword2) { this.error.set('The two new passwords are not the same.'); return; }
    await this.run(async () => {
      const result = await window.limsApi.authRecover({ username: this.username, code: this.code, new_password: this.newPassword });
      this.go('login');
      this.message.set('New password saved. Sign in with it.');
      this.newCode.set(result.recovery_code);
    });
  }

  private async run(work: () => Promise<void>) {
    this.busy.set(true); this.error.set('');
    try { await work(); } catch (error) { this.error.set(plainError(error)); } finally { this.busy.set(false); }
  }

  private async closeFromLogin() {
    if (this.closing()) return;
    try {
      if (this.login.status()?.backup_on_close) { this.closing.set('Saving the exit backup…'); await window.limsApi.createBackup('on-close'); }
      this.closing.set('Stopping services…');
      await window.limsApi.prepareShutdown?.();
    } catch { /* close anyway: nothing is being edited on the sign-in screen */ }
    window.limsApi.closeDecision?.(true);
  }

  /** Same choice the app itself applies later; the sign-in screen needs it first. */
  private applyTheme() {
    const light = localStorage.getItem('lims-theme') === 'light';
    for (const el of [document.body, document.documentElement]) { el.classList.toggle('light', light); el.classList.toggle('dark-theme', !light); }
  }
}
