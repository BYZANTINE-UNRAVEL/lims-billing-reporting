import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { AuthRole, AuthUser, HistoryRow, RoleCatalog } from '../../lims-api';
import { DateTimeSettingsService } from '../../shared/date-time-settings.service';
import { LoginService, plainError } from '../../shared/login.service';
import { UiDialogService } from '../../shared/ui-dialog.service';
import { HistoryRowsComponent } from './history-dialog.component';
import { RecoveryCodeComponent } from './recovery-code.component';

type UserForm = { id: number; username: string; display_name: string; mobile: string; role: string; active: boolean; password: string; password2: string };
const MAIN_COLUMNS = ['view', 'create', 'edit', 'delete'];

/** Settings & Backup → App login: turn it on or off, users, roles, and everything users did. */
@Component({
  selector: 'app-login-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, HistoryRowsComponent, RecoveryCodeComponent],
  template: `
    <section class="login-settings" data-testid="login-settings">
      <header class="panel-title">
        <div><h3>App login</h3><p>{{ login.enabled() ? 'Everyone signs in, and bills, reports and masters show who created and edited them.' : 'Off: the app opens without a sign-in screen.' }}</p></div>
        <span class="status-pill">{{ login.enabled() ? 'ON' : 'OFF' }}</span>
      </header>

      <app-recovery-code *ngIf="recoveryCode()" [code]="recoveryCode()" (saved)="recoveryCode.set('')"></app-recovery-code>
      <p class="msg" [class.error]="isError()" role="status" *ngIf="message()">{{ message() }}</p>

      <form *ngIf="!login.enabled()" class="fields" (ngSubmit)="turnOn()">
        <p class="wide hint" *ngIf="!login.status()?.has_admin; else existingAdmin">Create the first admin to turn it on. Admins can do everything; you add other users and roles afterwards.</p>
        <ng-template #existingAdmin><p class="wide hint">Sign in as an admin to turn it on again. Users and history from before are kept.</p></ng-template>
        <label *ngIf="!login.status()?.has_admin">Name<input name="name" data-testid="admin-name" [(ngModel)]="admin.display_name" autocomplete="off"></label>
        <label>{{ login.status()?.has_admin ? 'Admin username' : 'Username' }}<input name="username" data-testid="admin-username" [(ngModel)]="admin.username" autocomplete="off"></label>
        <label>Password<input name="password" data-testid="admin-password" type="password" [(ngModel)]="admin.password" autocomplete="new-password"></label>
        <label *ngIf="!login.status()?.has_admin">Password again<input name="password2" data-testid="admin-password2" type="password" [(ngModel)]="admin.password2" autocomplete="new-password"></label>
        <div class="wide bar"><button class="btn primary" type="submit" data-testid="login-enable" [disabled]="busy()">Turn on app login</button><button *ngIf="login.status()?.has_admin" class="link" type="button" (click)="forgot = !forgot">Forgot the password?</button></div>
        <ng-container *ngIf="forgot && login.status()?.has_admin">
          <p class="wide hint">Enter the admin username above, the recovery code you saved, and a new password.</p>
          <label>Recovery code<input name="code" [(ngModel)]="recoverCode" autocomplete="off"></label>
          <label>New password<input name="recoverPassword" type="password" [(ngModel)]="recoverPassword" autocomplete="new-password"></label>
          <div class="wide"><button class="btn secondary small" type="button" [disabled]="busy() || !admin.username || !recoverCode || !recoverPassword" (click)="recover()">Set new password</button></div>
        </ng-container>
      </form>

      <ng-container *ngIf="login.enabled()">
        <nav class="tabs">
          <button type="button" *ngFor="let t of tabs" [class.active]="tab() === t.id" [attr.data-testid]="'login-tab-' + t.id" (click)="openTab(t.id)">{{ t.label }}</button>
        </nav>

        <!-- Users -->
        <ng-container *ngIf="tab() === 'users'">
          <div class="bar"><button class="btn primary small" type="button" data-testid="user-add" *ngIf="!userForm" (click)="newUser()">+ Add user</button></div>
          <form class="fields box" *ngIf="userForm as f" (ngSubmit)="saveUser()">
            <h4 class="wide">{{ f.id ? 'Edit user' : 'New user' }}</h4>
            <label>Name<input name="name" data-testid="user-name" [(ngModel)]="f.display_name" autocomplete="off"></label>
            <label>Username<input name="username" data-testid="user-username" [(ngModel)]="f.username" autocomplete="off"></label>
            <label>Mobile<input name="mobile" [(ngModel)]="f.mobile" autocomplete="off"></label>
            <label>Role<select name="role" data-testid="user-role" [(ngModel)]="f.role"><option value="">Choose a role</option><option value="admin">Admin (everything)</option><option *ngFor="let r of roles()" [value]="'' + r.id">{{ r.name }}</option></select></label>
            <ng-container *ngIf="!f.id">
              <label>Password<input name="password" data-testid="user-password" type="password" [(ngModel)]="f.password" autocomplete="new-password"></label>
              <label>Password again<input name="password2" data-testid="user-password2" type="password" [(ngModel)]="f.password2" autocomplete="new-password"></label>
            </ng-container>
            <label class="check wide"><input type="checkbox" name="active" [(ngModel)]="f.active"> Active (can sign in)</label>
            <div class="wide bar"><button class="btn primary small" type="submit" data-testid="user-save" [disabled]="busy()">Save user</button><button class="btn secondary small" type="button" (click)="userForm = null">Cancel</button></div>
          </form>
          <form class="fields box" *ngIf="resetFor as u" (ngSubmit)="resetPassword()">
            <h4 class="wide">New password for {{ u.display_name }}</h4>
            <label>New password<input name="np" data-testid="reset-password" type="password" [(ngModel)]="resetValue" autocomplete="new-password"></label>
            <label>New password again<input name="np2" data-testid="reset-password2" type="password" [(ngModel)]="resetValue2" autocomplete="new-password"></label>
            <div class="wide bar"><button class="btn primary small" type="submit" data-testid="reset-save" [disabled]="busy()">Set password</button><button class="btn secondary small" type="button" (click)="resetFor = null">Cancel</button></div>
          </form>
          <div class="scroll"><table>
            <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead>
            <tbody>
              <tr *ngFor="let u of users()" [class.off]="!u.active">
                <td><b>{{ u.display_name }}</b><small *ngIf="u.mobile">{{ u.mobile }}</small></td><td>{{ u.username }}</td><td>{{ u.role_name }}</td>
                <td>{{ !u.active ? 'Inactive' : u.paused ? 'Paused (wrong passwords)' : 'Active' }}</td><td>{{ when(u.last_login_at) || 'Never' }}</td>
                <td class="row-btns"><button class="btn secondary small" type="button" (click)="editUser(u)">Edit</button><button class="btn secondary small" type="button" (click)="startReset(u)">Set password</button></td>
              </tr>
            </tbody>
          </table></div>
        </ng-container>

        <!-- Roles -->
        <ng-container *ngIf="tab() === 'roles'">
          <div class="bar" *ngIf="!roleForm"><button class="btn primary small" type="button" data-testid="role-add" (click)="newRole()">+ Add role</button><span class="hint">A role says which pages a person sees and what they can do there. Admin has everything and needs no role.</span></div>
          <form class="box" *ngIf="roleForm as f" (ngSubmit)="saveRole()">
            <div class="fields">
              <h4 class="wide">{{ f.id ? 'Edit role' : 'New role' }}</h4>
              <label>Role name<input name="name" data-testid="role-name" [(ngModel)]="f.name" autocomplete="off"></label>
              <label>Description<input name="description" [(ngModel)]="f.description" autocomplete="off"></label>
            </div>
            <div class="scroll"><table class="grid">
              <thead><tr><th>Page</th><th>View</th><th>Create</th><th>Edit</th><th>Delete</th><th>More</th><th></th></tr></thead>
              <tbody *ngFor="let m of catalog()">
                <tr class="group"><td colspan="7">{{ m.label }}</td></tr>
                <tr *ngFor="let p of m.features">
                  <td>{{ p.label }}</td>
                  <td *ngFor="let c of columns"><input *ngIf="action(p, c) as a" type="checkbox" [title]="a.label" [attr.aria-label]="p.label + ': ' + a.label" [attr.data-testid]="'perm-' + p.key + '-' + c" [checked]="f.permissions.has(p.key + ':' + c)" (change)="tick(p, c, $any($event.target).checked)"></td>
                  <td><div class="extras"><label class="check" *ngFor="let a of extras(p)"><input type="checkbox" [attr.data-testid]="'perm-' + p.key + '-' + a.key" [checked]="f.permissions.has(p.key + ':' + a.key)" (change)="tick(p, a.key, $any($event.target).checked)"> {{ a.label }}</label></div></td>
                  <td><button class="link" type="button" (click)="tickAll(p)">{{ hasAll(p) ? 'None' : 'All' }}</button></td>
                </tr>
              </tbody>
            </table></div>
            <p class="hint">Settings &amp; Backup, users, roles and activity are for admins only.</p>
            <div class="bar"><button class="btn primary small" type="submit" data-testid="role-save" [disabled]="busy()">Save role</button><button class="btn secondary small" type="button" (click)="roleForm = null">Cancel</button></div>
          </form>
          <div class="scroll" *ngIf="!roleForm"><table>
            <thead><tr><th>Role</th><th>Description</th><th>Users</th><th></th></tr></thead>
            <tbody><tr *ngFor="let r of roles()"><td><b>{{ r.name }}</b></td><td>{{ r.description || '—' }}</td><td>{{ r.users }}</td>
              <td class="row-btns"><button class="btn secondary small" type="button" (click)="editRole(r)">Edit</button><button class="btn secondary small" type="button" (click)="copyRole(r)">Copy</button><button class="btn secondary small" type="button" [disabled]="r.users > 0" [title]="r.users > 0 ? 'Give its users another role first' : ''" (click)="deleteRole(r)">Delete</button></td></tr></tbody>
          </table></div>
        </ng-container>

        <!-- Activity -->
        <ng-container *ngIf="tab() === 'activity'">
          <form class="bar filters" (ngSubmit)="loadActivity(1)">
            <input name="q" [(ngModel)]="filter.q" placeholder="Bill no, name, text">
            <select name="type" [(ngModel)]="filter.type" aria-label="Kind of record"><option value="">Everything</option><option *ngFor="let t of types" [value]="t[0]">{{ t[1] }}</option></select>
            <select name="user" [(ngModel)]="filter.user_id" aria-label="User"><option [ngValue]="0">All users</option><option *ngFor="let u of users()" [ngValue]="u.id">{{ u.display_name }}</option></select>
            <input name="from" type="date" [(ngModel)]="filter.from" aria-label="From date"><input name="to" type="date" [(ngModel)]="filter.to" aria-label="To date">
            <button class="btn primary small" type="submit">Show</button>
          </form>
          <app-history-rows [rows]="activity()" [showRecord]="true"></app-history-rows>
          <p class="hint" *ngIf="!activity().length">Nothing found.</p>
          <div class="bar" *ngIf="total() > 50"><button class="btn secondary small" type="button" [disabled]="page() <= 1" (click)="loadActivity(page() - 1)">Newer</button><span class="hint">Page {{ page() }} of {{ pages() }}</span><button class="btn secondary small" type="button" [disabled]="page() >= pages()" (click)="loadActivity(page() + 1)">Older</button></div>
        </ng-container>

        <!-- On / off -->
        <div class="fields" *ngIf="tab() === 'security'">
          <p class="wide hint">Enter your own password, then choose what to do.</p>
          <label>Your password<input type="password" data-testid="own-password" [(ngModel)]="ownPassword" autocomplete="current-password"></label>
          <div class="wide bar">
            <button class="btn secondary small" type="button" [disabled]="busy() || !ownPassword" (click)="newCode()">Make a new recovery code</button>
            <button class="btn secondary small" type="button" data-testid="login-disable" [disabled]="busy() || !ownPassword" (click)="turnOff()">Turn off app login</button>
          </div>
          <p class="wide hint">A new recovery code replaces the old one. Turning login off keeps users and history; the app then opens without a sign-in and stops recording who did what.</p>
        </div>
      </ng-container>
    </section>
  `,
  styles: [`
    .login-settings{display:grid;gap:14px;padding:18px;border:1px solid var(--border);border-radius:18px;background:var(--panel);color:var(--text)}
    h3,h4{margin:0}.panel-title p,.hint{margin:4px 0 0;color:var(--muted);font-size:12px;line-height:1.5}
    .tabs,.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    .tabs button{border:1px solid var(--border);border-radius:10px;padding:8px 14px;background:transparent;color:var(--text);font-weight:700;cursor:pointer}
    .tabs button.active{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}
    .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;align-items:end;max-width:960px}
    .box{border:1px solid var(--border);border-radius:14px;padding:14px;background:var(--row);max-width:none;display:grid;gap:12px}
    .wide{grid-column:1/-1}
    label{display:grid;gap:6px;font-size:12px;font-weight:700;color:var(--muted)}
    .check{display:flex;align-items:center;gap:8px;color:var(--text)}
    input:not([type=checkbox]),select{box-sizing:border-box;width:100%;padding:9px 11px;border:1px solid var(--border);border-radius:10px;background:var(--input);color:var(--text);font-size:13px}
    .filters input,.filters select{width:auto}
    select option{background:var(--bg);color:var(--text)}
    input[type=checkbox]{width:16px;height:16px;margin:0;accent-color:var(--accent);cursor:pointer}
    .scroll{overflow:auto}
    table{width:100%;border-collapse:collapse;font-size:13px}
    th{text-align:left;font-size:11px;color:var(--muted);padding:8px 10px;border-bottom:1px solid var(--border)}
    td{padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:middle}
    td small{display:block;color:var(--muted)}
    tr.off td{opacity:.6}tr.off td.row-btns{opacity:1}
    .row-btns{text-align:right;white-space:nowrap}.row-btns .btn{margin-left:6px}
    .grid .group td{font-weight:800;color:var(--accent);padding-top:14px}
    .extras{display:flex;flex-wrap:wrap;gap:6px 14px}.extras .check{font-weight:500}
    .link{border:0;background:transparent;color:var(--accent);font-weight:700;cursor:pointer}
    .msg{margin:0;font-weight:700;color:var(--success)}.msg.error{color:var(--danger)}
  `]
})
export class LoginSettingsComponent implements OnInit {
  login = inject(LoginService);
  private dialog = inject(UiDialogService);
  readonly tabs = [{ id: 'users', label: 'Users' }, { id: 'roles', label: 'Roles' }, { id: 'activity', label: 'Activity' }, { id: 'security', label: 'Recovery code / turn off' }];
  readonly columns = MAIN_COLUMNS;
  readonly types = [['bill', 'Bills'], ['report', 'Reports'], ['patient', 'Patients'], ['test', 'Tests'], ['profile', 'Profiles'], ['department', 'Departments'], ['unit', 'Units'], ['specimen', 'Specimens'], ['consultant', 'Consultants'], ['equipment', 'Equipment'], ['history_chart', 'Chart links'], ['commission_group', 'Commission groups']];
  tab = signal('users');
  busy = signal(false);
  message = signal('');
  isError = signal(false);
  recoveryCode = signal('');
  users = signal<AuthUser[]>([]);
  roles = signal<AuthRole[]>([]);
  catalog = signal<RoleCatalog['catalog']>([]);
  activity = signal<HistoryRow[]>([]);
  total = signal(0);
  page = signal(1);
  admin = { display_name: '', username: '', password: '', password2: '' };
  userForm: UserForm | null = null;
  resetFor: AuthUser | null = null;
  resetValue = ''; resetValue2 = '';
  roleForm: { id: number; name: string; description: string; permissions: Set<string> } | null = null;
  filter = { q: '', type: '', user_id: 0, from: '', to: '' };
  ownPassword = '';
  forgot = false; recoverCode = ''; recoverPassword = '';

  async ngOnInit() { if (this.login.enabled()) await this.run(() => this.loadLists()); }

  when(value?: string) { return value ? DateTimeSettingsService.dateTime(value) : ''; }
  pages() { return Math.max(1, Math.ceil(this.total() / 50)); }

  async openTab(id: string) {
    this.tab.set(id); this.message.set(''); this.userForm = null; this.roleForm = null; this.resetFor = null;
    if (id === 'activity') await this.loadActivity(1);
    else if (id !== 'security') await this.run(() => this.loadLists());
  }

  private async loadLists() {
    this.users.set(await window.limsApi.authUsers());
    this.setRoles(await window.limsApi.authRoles());
  }
  private setRoles(result: RoleCatalog) { this.catalog.set(result.catalog); this.roles.set(result.roles); }

  // ---- On / off ----
  async turnOn() {
    const first = !this.login.status()?.has_admin;
    if (first && this.admin.password !== this.admin.password2) return this.say('The two passwords are not the same.', true);
    await this.run(async () => {
      const { password2, ...payload } = this.admin;
      const result = await window.limsApi.authEnable(payload);
      this.admin = { display_name: '', username: '', password: '', password2: '' };
      this.recoveryCode.set(result.recovery_code);
      await this.login.refresh();
      await this.loadLists();
      this.say('App login is on.');
    });
  }
  async recover() {
    await this.run(async () => {
      const result = await window.limsApi.authRecover({ username: this.admin.username, code: this.recoverCode, new_password: this.recoverPassword });
      this.forgot = false; this.recoverCode = ''; this.recoverPassword = '';
      this.recoveryCode.set(result.recovery_code);
      this.say('New password saved. Turn on app login with it.');
    });
  }
  async turnOff() {
    const ok = await this.dialog.confirm({ title: 'Turn off app login?', message: 'The app will open without a sign-in, and changes will no longer show who made them.', tone: 'danger', confirmText: 'Turn off' });
    if (!ok) return;
    await this.run(async () => { await window.limsApi.authDisable({ password: this.ownPassword }); await this.login.refresh(); this.say('App login is off.'); });
    this.ownPassword = '';
  }
  async newCode() {
    await this.run(async () => { this.recoveryCode.set((await window.limsApi.authNewRecoveryCode({ password: this.ownPassword })).recovery_code); });
    this.ownPassword = '';
  }

  // ---- Users ----
  newUser() { this.resetFor = null; this.userForm = { id: 0, username: '', display_name: '', mobile: '', role: '', active: true, password: '', password2: '' }; }
  editUser(u: AuthUser) { this.resetFor = null; this.userForm = { id: u.id, username: u.username, display_name: u.display_name, mobile: u.mobile, role: u.is_admin ? 'admin' : String(u.role_id || ''), active: u.active, password: '', password2: '' }; }
  startReset(u: AuthUser) { this.userForm = null; this.resetFor = u; this.resetValue = ''; this.resetValue2 = ''; }
  async saveUser() {
    const f = this.userForm!;
    if (!f.id && f.password !== f.password2) return this.say('The two passwords are not the same.', true);
    await this.run(async () => {
      this.users.set(await window.limsApi.authSaveUser({ id: f.id, username: f.username, display_name: f.display_name, mobile: f.mobile, is_admin: f.role === 'admin', role_id: Number(f.role) || 0, active: f.active, password: f.password }));
      this.userForm = null;
      await this.login.refresh();
      this.say('User saved.');
    });
  }
  async resetPassword() {
    if (this.resetValue !== this.resetValue2) return this.say('The two passwords are not the same.', true);
    await this.run(async () => {
      const user = this.resetFor!;
      await window.limsApi.authResetPassword({ id: user.id, new_password: this.resetValue });
      this.resetFor = null; this.resetValue = ''; this.resetValue2 = '';
      this.users.set(await window.limsApi.authUsers());
      this.say(`New password set for ${user.display_name}.`);
    });
  }

  // ---- Roles ----
  newRole() { this.roleForm = { id: 0, name: '', description: '', permissions: new Set() }; }
  editRole(r: AuthRole) { this.roleForm = { id: r.id, name: r.name, description: r.description, permissions: new Set(r.permissions) }; }
  copyRole(r: AuthRole) { this.roleForm = { id: 0, name: `${r.name} copy`, description: r.description, permissions: new Set(r.permissions) }; }
  action(p: any, key: string) { return p.actions.find((a: any) => a.key === key) || null; }
  extras(p: any) { return p.actions.filter((a: any) => !MAIN_COLUMNS.includes(a.key)); }
  hasAll(p: any) { return p.actions.every((a: any) => this.roleForm?.permissions.has(`${p.key}:${a.key}`)); }
  tick(p: any, key: string, on: boolean) {
    const have = new Set(this.roleForm!.permissions);
    if (on) {
      have.add(`${p.key}:${key}`);
      if (this.action(p, 'view')) have.add(`${p.key}:view`);
    } else if (key === 'view') p.actions.forEach((a: any) => have.delete(`${p.key}:${a.key}`));
    else have.delete(`${p.key}:${key}`);
    this.roleForm!.permissions = have;
  }
  tickAll(p: any) { const on = !this.hasAll(p); p.actions.forEach((a: any) => this.tick(p, a.key, on)); }
  async saveRole() {
    const f = this.roleForm!;
    await this.run(async () => { this.setRoles(await window.limsApi.authSaveRole({ ...f, permissions: [...f.permissions] })); this.roleForm = null; this.say('Role saved.'); });
  }
  async deleteRole(r: AuthRole) {
    if (!(await this.dialog.confirm({ title: `Delete the role "${r.name}"?`, message: 'No user has this role.', tone: 'danger', confirmText: 'Delete' }))) return;
    await this.run(async () => { this.setRoles(await window.limsApi.authDeleteRole(r.id)); this.say('Role deleted.'); });
  }

  // ---- Activity ----
  async loadActivity(page: number) {
    await this.run(async () => {
      const result = await window.limsApi.historyActivity({ ...this.filter, page });
      this.activity.set(result.rows); this.total.set(result.total); this.page.set(result.page);
    });
  }

  private say(text: string, error = false) { this.message.set(text); this.isError.set(error); }
  private async run(work: () => Promise<void>) {
    this.busy.set(true); this.message.set('');
    try { await work(); } catch (error) { this.say(plainError(error), true); } finally { this.busy.set(false); }
  }
}
