import { CommonModule } from '@angular/common';
import { Component, ElementRef, EventEmitter, Output, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LoginService, plainError } from '../../shared/login.service';

/** Signed-in user at the foot of the menu: change own password and log out. Nothing is shown while app login is off. */
@Component({
  selector: 'app-account-menu',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <ng-container *ngIf="login.user() as u">
      <button class="nav-button account" type="button" title="Change password" data-testid="account-name" (click)="start()">
        <span class="nav-icon">{{ u.display_name.charAt(0).toUpperCase() }}</span>
        <span class="nav-label"><b>{{ u.display_name }}</b><small>{{ u.role_name }} · password</small></span>
      </button>
      <button class="nav-button" type="button" data-testid="logout" (click)="logout.emit()"><span class="nav-icon">⏻</span><span class="nav-label">Log out</span></button>
    </ng-container>

    <dialog #box class="password-box">
      <form (ngSubmit)="save()">
        <h3>Change your password</h3>
        <label>Current password<input name="current" type="password" [(ngModel)]="current" autocomplete="current-password"></label>
        <label>New password<input name="next" type="password" [(ngModel)]="next" autocomplete="new-password"></label>
        <label>New password again<input name="next2" type="password" [(ngModel)]="next2" autocomplete="new-password"></label>
        <p role="status" [class.error]="!done()" *ngIf="message()">{{ message() }}</p>
        <div><button class="btn primary small" type="submit" *ngIf="!done()">Save password</button><button class="btn secondary small" type="button" (click)="box.close()">Close</button></div>
      </form>
    </dialog>
  `,
  styles: [`
    :host{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;flex:0 0 auto}
    .account .nav-label b,.account .nav-label small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .account .nav-label small{color:var(--muted);font-size:11px;font-weight:600}
    .password-box{width:min(380px,calc(100vw - 48px));border:0;padding:0;background:transparent;color:var(--text)}
    .password-box::backdrop{background:rgba(15,23,42,.6)}
    form{box-sizing:border-box;display:grid;gap:12px;padding:20px;border:1px solid var(--border);border-radius:18px;background:var(--bg)}
    h3{margin:0}label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--muted)}
    input{box-sizing:border-box;width:100%;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--input);color:var(--text)}
    p{margin:0;font-size:13px;font-weight:700;color:var(--success)}p.error{color:var(--danger)}form div{display:flex;gap:8px}
  `]
})
export class AccountMenuComponent {
  login = inject(LoginService);
  @Output() logout = new EventEmitter<void>();
  @ViewChild('box') private box?: ElementRef<HTMLDialogElement>;
  message = signal('');
  done = signal(false);
  current = ''; next = ''; next2 = '';

  start() { this.current = this.next = this.next2 = ''; this.message.set(''); this.done.set(false); this.box?.nativeElement.showModal(); }
  async save() {
    if (this.next !== this.next2) { this.message.set('The two new passwords are not the same.'); return; }
    try {
      await window.limsApi.authChangePassword({ current_password: this.current, new_password: this.next });
      this.current = this.next = this.next2 = '';
      this.done.set(true); this.message.set('Password changed.');
    } catch (error) { this.message.set(plainError(error)); }
  }
}
