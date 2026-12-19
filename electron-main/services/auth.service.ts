import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseService } from './database.service';
import { PERMISSION_CATALOG, STARTER_ROLES, allowedTabs, normalizePermissions, permissionLabel } from './auth-permissions';

export interface SessionUser {
  id: number; username: string; display_name: string; mobile: string;
  is_admin: boolean; role_id: number | null; role_name: string; active: boolean;
  permissions: string[]; tabs: string[];
}

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;
const MIN_PASSWORD = 6;
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const ENABLED_KEY = 'auth.loginEnabled';
const RECOVERY_KEY = 'auth.recoveryHash';
const WRONG = 'Wrong username or password.';

function hashSecret(value: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(value, salt, KEYLEN, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifySecret(value: string, stored: string): boolean {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (!salt.length || !expected.length) return false;
  const actual = scryptSync(value, salt, expected.length, { N: +parts[1], r: +parts[2], p: +parts[3] });
  return timingSafeEqual(actual, expected);
}

function requirePassword(value: any): string {
  const text = String(value ?? '');
  if (text.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`);
  return text;
}

function cleanUsername(value: any): string {
  const name = String(value ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,40}$/.test(name)) throw new Error('Username must be 3 to 40 letters, numbers, dots, dashes or underscores, without spaces.');
  return name;
}

const normalizeCode = (value: any) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Optional app login: users, roles and the signed-in session. The session lives only in the main process. */
export class AuthService {
  private sessionUserId: number | null = null;

  constructor(private db: DatabaseService) {}

  enabled(): boolean { return this.db.isLoginEnabled(); }

  /** The signed-in user, read fresh so a deactivated user or a changed role applies at once. */
  current(): SessionUser | null {
    if (!this.sessionUserId) return null;
    const user = this.userOut(this.row(this.sessionUserId));
    if (!user?.active) { this.sessionUserId = null; return null; }
    return user;
  }

  status() {
    const enabled = this.enabled();
    return {
      enabled,
      user: enabled ? this.current() : null,
      has_admin: this.activeAdmins() > 0,
      org_name: this.db.getSetting('org.name', '') || 'LIMS',
      backup_on_close: this.db.getSetting('backup.onClose', 'true') !== 'false'
    };
  }

  login(payload: any): SessionUser {
    if (!this.enabled()) throw new Error('App login is switched off.');
    const user = this.checkPassword(payload?.username, payload?.password);
    this.sessionUserId = user.id;
    this.record('auth.login', user, '');
    return this.current()!;
  }

  logout() {
    const user = this.current();
    if (user) this.record('auth.logout', user, '');
    this.sessionUserId = null;
    return { ok: true };
  }

  /** Ends the session without a log entry (after a restore, or when login is switched off). */
  dropSession() { this.sessionUserId = null; }

  /**
   * Turns login on. With no active admin yet, this creates the first one. Otherwise an existing admin must prove
   * the password, so login can never be on without somebody who can get in.
   */
  enable(payload: any) {
    if (this.enabled()) throw new Error('App login is already on.');
    let admin: SessionUser;
    if (this.activeAdmins() > 0) {
      admin = this.checkPassword(payload?.username, payload?.password);
      if (!admin.is_admin) throw new Error('Sign in with an admin user to turn on app login.');
    } else {
      const id = this.insertUser({ ...payload, is_admin: true, active: true });
      admin = this.userOut(this.row(id))!;
    }
    let recoveryCode = '';
    this.db.db.transaction(() => {
      this.seedRoles();
      if (!this.db.getSetting(RECOVERY_KEY, '')) recoveryCode = this.newRecoveryCode();
      this.db.setSetting(ENABLED_KEY, 'true');
    })();
    this.sessionUserId = admin.id;
    this.record('auth.enable', admin, 'App login turned on');
    return { user: this.current(), recovery_code: recoveryCode };
  }

  disable(payload: any) {
    const me = this.requireAdmin();
    this.checkPassword(me.username, payload?.password);
    this.record('auth.disable', me, 'App login turned off');
    this.db.setSetting(ENABLED_KEY, 'false');
    this.dropSession();
    return { ok: true };
  }

  /** Admin who forgot the password: the recovery code sets a new one, and a new code replaces the used one. */
  recover(payload: any) {
    if (!this.enabled() && this.activeAdmins() === 0) throw new Error('App login is not set up yet.');
    const row = this.byUsername(payload?.username);
    this.assertNotPaused(row);
    const ok = verifySecret(normalizeCode(payload?.code), this.db.getSetting(RECOVERY_KEY, ''));
    if (!ok || !row?.id || !row.is_admin || !row.active) {
      this.countFailure(row);
      throw new Error('That recovery code does not match an active admin user.');
    }
    const hash = hashSecret(requirePassword(payload?.new_password));
    const code = this.db.db.transaction(() => {
      this.db.db.prepare('UPDATE app_users SET password_hash=?,failed_count=0,failed_since=NULL,locked_until=NULL,updated_at=? WHERE id=?').run(hash, this.db.realIstTimestamp(), row.id);
      return this.newRecoveryCode();
    })();
    this.record('auth.recover', this.userOut(row)!, 'Password set with the recovery code');
    return { ok: true, recovery_code: code };
  }

  regenerateRecoveryCode(payload: any) {
    const me = this.requireAdmin();
    this.checkPassword(me.username, payload?.password);
    const code = this.newRecoveryCode();
    this.record('auth.recovery.new', me, 'New recovery code made');
    return { recovery_code: code };
  }

  changeOwnPassword(payload: any) {
    const me = this.current();
    if (!me) throw new Error('Please sign in.');
    this.checkPassword(me.username, payload?.current_password);
    this.setPassword(me.id, payload?.new_password);
    this.record('auth.password.change', me, 'Changed own password');
    return { ok: true };
  }

  // ---- Users -------------------------------------------------------------------------------------------------

  listUsers() {
    return (this.db.db.prepare('SELECT * FROM app_users ORDER BY active DESC, display_name COLLATE NOCASE').all() as any[])
      .map(row => ({ ...this.userOut(row)!, last_login_at: row.last_login_at || '', paused: Number(row.locked_until || 0) > Date.now() }));
  }

  saveUser(payload: any) {
    const me = this.requireAdmin();
    const id = Number(payload?.id || 0);
    if (!id) {
      const newId = this.insertUser(payload);
      const user = this.userOut(this.row(newId))!;
      this.record('auth.user.create', me, `${user.display_name} (${user.username}), ${user.role_name}`);
      return this.listUsers();
    }
    const before = this.userOut(this.row(id));
    if (!before) throw new Error('User not found.');
    const next = this.cleanUser(payload, id);
    const loosesAdmin = before.is_admin && before.active && !(next.is_admin && next.active);
    if (loosesAdmin && this.activeAdmins(id) < 1) throw new Error('Keep at least one active admin.');
    if (id === me.id && !next.active) throw new Error('You cannot deactivate your own login.');
    this.db.db.prepare('UPDATE app_users SET username=?,display_name=?,mobile=?,is_admin=?,role_id=?,active=?,updated_at=? WHERE id=?')
      .run(next.username, next.display_name, next.mobile, next.is_admin ? 1 : 0, next.role_id, next.active ? 1 : 0, this.db.realIstTimestamp(), id);
    const after = this.userOut(this.row(id))!;
    const bits = [
      before.username !== after.username ? `username ${before.username} → ${after.username}` : '',
      before.display_name !== after.display_name ? `name ${before.display_name} → ${after.display_name}` : '',
      before.mobile !== after.mobile ? 'mobile changed' : '',
      before.role_name !== after.role_name ? `role ${before.role_name} → ${after.role_name}` : '',
      before.active !== after.active ? (after.active ? 'activated' : 'deactivated') : ''
    ].filter(Boolean);
    if (bits.length) this.record('auth.user.update', me, `${after.display_name}: ${bits.join(', ')}`);
    return this.listUsers();
  }

  resetPassword(payload: any) {
    const me = this.requireAdmin();
    const user = this.userOut(this.row(Number(payload?.id || 0)));
    if (!user) throw new Error('User not found.');
    this.setPassword(user.id, payload?.new_password);
    this.record('auth.password.reset', me, `New password set for ${user.display_name} (${user.username})`);
    return { ok: true };
  }

  // ---- Roles -------------------------------------------------------------------------------------------------

  listRoles() {
    const rows = this.db.db.prepare('SELECT r.*, (SELECT COUNT(*) FROM app_users u WHERE u.role_id=r.id AND u.is_admin=0) users FROM app_roles r ORDER BY r.name COLLATE NOCASE').all() as any[];
    return { catalog: PERMISSION_CATALOG, roles: rows.map(r => ({ id: r.id, name: r.name, description: r.description || '', permissions: normalizePermissions(r.permissions_json), users: Number(r.users || 0) })) };
  }

  saveRole(payload: any) {
    const me = this.requireAdmin();
    const id = Number(payload?.id || 0);
    const name = String(payload?.name ?? '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) throw new Error('Give the role a name (2 to 60 characters).');
    const taken = this.db.db.prepare('SELECT id FROM app_roles WHERE lower(name)=lower(?) AND id<>?').get(name, id) as any;
    if (taken?.id || name.toLowerCase() === 'admin') throw new Error(`A role called "${name}" already exists.`);
    const description = String(payload?.description ?? '').trim().slice(0, 300);
    const permissions = normalizePermissions(payload?.permissions);
    const now = this.db.realIstTimestamp();
    if (id) {
      const row = this.db.db.prepare('SELECT * FROM app_roles WHERE id=?').get(id) as any;
      if (!row) throw new Error('That role no longer exists.');
      const before = normalizePermissions(row.permissions_json);
      this.db.db.prepare('UPDATE app_roles SET name=?,description=?,permissions_json=?,updated_at=? WHERE id=?').run(name, description, JSON.stringify(permissions), now, id);
      const added = permissions.filter(p => !before.includes(p)).map(permissionLabel);
      const removed = before.filter(p => !permissions.includes(p)).map(permissionLabel);
      const bits = [row.name !== name ? `renamed from "${row.name}"` : '', added.length ? `added ${added.join(', ')}` : '', removed.length ? `removed ${removed.join(', ')}` : ''].filter(Boolean);
      if (bits.length) this.record('auth.role.update', me, `Role "${name}": ${bits.join('; ')}`);
    } else {
      this.db.db.prepare('INSERT INTO app_roles(name,description,permissions_json,created_at,updated_at) VALUES(?,?,?,?,?)').run(name, description, JSON.stringify(permissions), now, now);
      this.record('auth.role.create', me, `Role "${name}"`);
    }
    return this.listRoles();
  }

  deleteRole(id: number) {
    const me = this.requireAdmin();
    const row = this.db.db.prepare('SELECT * FROM app_roles WHERE id=?').get(id) as any;
    if (!row) throw new Error('That role no longer exists.');
    const users = Number((this.db.db.prepare('SELECT COUNT(*) c FROM app_users WHERE role_id=? AND is_admin=0').get(id) as any)?.c || 0);
    if (users) throw new Error(`${users} user${users === 1 ? ' has' : 's have'} the role "${row.name}". Give them another role first.`);
    this.db.db.transaction(() => {
      this.db.db.prepare('UPDATE app_users SET role_id=NULL WHERE role_id=?').run(id);
      this.db.db.prepare('DELETE FROM app_roles WHERE id=?').run(id);
    })();
    this.record('auth.role.delete', me, `Role "${row.name}"`);
    return this.listRoles();
  }

  // ---- Backup restore ----------------------------------------------------------------------------------------

  /**
   * A restored backup may be older than the users. Keep today's users, roles and on/off switch, so a restore
   * neither switches login off nor brings back forgotten passwords.
   */
  snapshot() {
    if (!this.activeAdmins()) return null;
    return {
      users: this.db.db.prepare('SELECT * FROM app_users').all() as any[],
      roles: this.db.db.prepare('SELECT * FROM app_roles').all() as any[],
      enabled: this.db.getSetting(ENABLED_KEY, 'false'),
      recovery: this.db.getSetting(RECOVERY_KEY, '')
    };
  }

  restoreSnapshot(snap: ReturnType<AuthService['snapshot']>) {
    if (!snap) return;
    this.db.db.transaction(() => {
      for (const [table, rows] of [['app_users', snap.users], ['app_roles', snap.roles]] as Array<[string, any[]]>) {
        this.db.db.prepare(`DELETE FROM ${table}`).run();
        for (const row of rows) {
          const cols = Object.keys(row);
          this.db.db.prepare(`INSERT INTO ${table}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...cols.map(c => row[c]));
        }
      }
      this.db.setSetting(ENABLED_KEY, snap.enabled);
      this.db.setSetting(RECOVERY_KEY, snap.recovery);
    })();
  }

  // ---- Helpers -----------------------------------------------------------------------------------------------

  private row(id: number): any { return this.db.db.prepare('SELECT u.*, r.name role_name, r.permissions_json FROM app_users u LEFT JOIN app_roles r ON r.id=u.role_id WHERE u.id=?').get(Number(id) || 0); }
  private byUsername(username: any): any { return this.db.db.prepare('SELECT * FROM app_users WHERE username=?').get(String(username ?? '').trim().toLowerCase()); }

  private userOut(row: any): SessionUser | null {
    if (!row?.id) return null;
    // listUsers passes plain rows: read the role separately.
    const role = row.role_id && row.permissions_json === undefined
      ? this.db.db.prepare('SELECT name role_name, permissions_json FROM app_roles WHERE id=?').get(row.role_id) as any : row;
    const admin = +row.is_admin === 1;
    const permissions = admin ? [] : normalizePermissions(role?.permissions_json);
    return {
      id: +row.id, username: row.username, display_name: row.display_name || row.username, mobile: row.mobile || '',
      is_admin: admin, role_id: admin ? null : (Number(row.role_id) || null), role_name: admin ? 'Admin' : (role?.role_name || 'No role'),
      active: +row.active === 1, permissions, tabs: admin ? [] : allowedTabs(permissions)
    };
  }

  private activeAdmins(exceptId = 0): number {
    return Number((this.db.db.prepare('SELECT COUNT(*) c FROM app_users WHERE is_admin=1 AND active=1 AND id<>?').get(exceptId) as any)?.c || 0);
  }

  private requireAdmin(): SessionUser {
    const me = this.enabled() ? this.current() : null;
    if (!me?.is_admin) throw new Error('Only an admin can do this.');
    return me;
  }

  private cleanUser(payload: any, id: number) {
    const username = cleanUsername(payload?.username);
    const taken = this.db.db.prepare('SELECT id FROM app_users WHERE username=? AND id<>?').get(username, id) as any;
    if (taken?.id) throw new Error(`The username "${username}" is already used.`);
    const displayName = String(payload?.display_name ?? '').trim().slice(0, 80);
    if (!displayName) throw new Error('Enter the name of the person.');
    const isAdmin = payload?.is_admin === true;
    const roleId = isAdmin ? null : Number(payload?.role_id || 0);
    if (!isAdmin && !this.db.db.prepare('SELECT id FROM app_roles WHERE id=?').get(roleId)) throw new Error('Choose a role for this user.');
    return { username, display_name: displayName, mobile: String(payload?.mobile ?? '').trim().slice(0, 20), is_admin: isAdmin, role_id: roleId, active: payload?.active !== false };
  }

  private insertUser(payload: any): number {
    const user = this.cleanUser(payload, 0);
    const hash = hashSecret(requirePassword(payload?.password));
    const now = this.db.realIstTimestamp();
    return Number(this.db.db.prepare('INSERT INTO app_users(username,display_name,mobile,is_admin,role_id,password_hash,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(user.username, user.display_name, user.mobile, user.is_admin ? 1 : 0, user.role_id, hash, user.active ? 1 : 0, now, now).lastInsertRowid);
  }

  private setPassword(id: number, password: any) {
    this.db.db.prepare('UPDATE app_users SET password_hash=?,failed_count=0,failed_since=NULL,locked_until=NULL,updated_at=? WHERE id=?')
      .run(hashSecret(requirePassword(password)), this.db.realIstTimestamp(), id);
  }

  private checkPassword(username: any, password: any): SessionUser {
    const row = this.byUsername(username);
    this.assertNotPaused(row);
    if (!row?.id || !verifySecret(String(password ?? ''), row.password_hash)) {
      this.countFailure(row);
      throw new Error(WRONG);
    }
    if (+row.active !== 1) throw new Error('This login is not active. Ask an admin.');
    this.db.db.prepare('UPDATE app_users SET failed_count=0,failed_since=NULL,locked_until=NULL,last_login_at=? WHERE id=?').run(this.db.realIstTimestamp(), row.id);
    return this.userOut(this.row(row.id))!;
  }

  private assertNotPaused(row: any) {
    const left = Number(row?.locked_until || 0) - Date.now();
    if (left <= 0) return;
    const minutes = Math.max(1, Math.ceil(left / 60000));
    throw new Error(`Too many wrong tries. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or ask an admin to set a new password.`);
  }

  private countFailure(row: any) {
    if (!row?.id) return;
    const now = Date.now();
    const fresh = !row.failed_since || now - Number(row.failed_since) > WINDOW_MS || Number(row.locked_until || 0) > 0;
    const count = fresh ? 1 : Number(row.failed_count || 0) + 1;
    this.db.db.prepare('UPDATE app_users SET failed_count=?,failed_since=?,locked_until=? WHERE id=?')
      .run(count, fresh ? now : row.failed_since, count >= MAX_FAILURES ? now + WINDOW_MS : null, row.id);
    if (count >= MAX_FAILURES) this.record('auth.login.paused', this.userOut(this.row(row.id))!, 'Sign-in paused after wrong passwords');
  }

  private newRecoveryCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = Array.from(randomBytes(20), b => alphabet[b % 32]).join('');
    this.db.setSetting(RECOVERY_KEY, hashSecret(code));
    return code.match(/.{5}/g)!.join('-');
  }

  private seedRoles() {
    if (Number((this.db.db.prepare('SELECT COUNT(*) c FROM app_roles').get() as any)?.c || 0)) return;
    const now = this.db.realIstTimestamp();
    for (const role of STARTER_ROLES) {
      this.db.db.prepare('INSERT INTO app_roles(name,description,permissions_json,created_at,updated_at) VALUES(?,?,?,?,?)')
        .run(role.name, role.description, JSON.stringify(normalizePermissions(role.permissions)), now, now);
    }
  }

  private record(action: string, user: SessionUser, details: string) {
    this.db.audit(action, details, { actor: { id: user.id, name: user.display_name } });
  }
}
