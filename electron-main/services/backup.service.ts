import fs from 'node:fs';
import path from 'node:path';
import { DatabaseService } from './database.service';
import { isEncryptedFile, openDatabase } from './data-file';
import { RECOVERY_EXT } from './data-key.service';

export interface BackupValidation {
  valid: boolean;
  path: string;
  name: string;
  size: number;
  modifiedAt: string;
  integrity: string;
  tables: string[];
  counts: Record<string, number>;
  encrypted?: boolean;
  /** Encrypted with a key this computer does not have: unlock it with the lab's recovery code or a vendor unlock file. */
  needsKey?: boolean;
  error?: string;
}

export const OTHER_KEY_MESSAGE = 'This backup is locked with a different data key (it was made on another computer, or before the data was unlocked again). Use "Unlock backup" with the lab\'s data recovery code or a vendor unlock file.';

export class BackupService {
  private timer: NodeJS.Timeout | null = null;
  /** afterBackup: saves the recovery copy of the data key beside an encrypted backup. */
  constructor(private db: DatabaseService, private afterBackup: (file: string) => void = () => {}) {}

  start() {
    this.stop();
    if (this.db.getSetting('backup.enabled', 'true') !== 'true') return;
    const minutes = Math.max(5, Number(this.db.getSetting('backup.intervalMinutes', '60')) || 60);
    this.timer = setInterval(() => this.createBackup('auto').catch(console.error), minutes * 60 * 1000);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  async createBackup(reason = 'manual') {
    const backupDir = this.db.getSetting('backup.path');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(backupDir, `lims-${reason}-${stamp}.sqlite3`);
    // VACUUM INTO: a consistent copy; an encrypted database gives an encrypted backup with the same key.
    this.db.copyTo(dest);
    if (this.db.encrypted) {
      try { this.afterBackup(dest); } catch (err) { console.error('recovery file for backup failed', err); }
    }
    this.db.audit('backup.create', dest);
    return { path: dest, createdAt: new Date().toISOString() };
  }
  /**
   * Copies a database file the user picked (from a USB drive, another folder, an old install) into the backup folder,
   * with its recovery file if one lies beside it, so it can be restored with the usual checks. Nothing is replaced yet.
   */
  importBackup(source: string) {
    const src = path.resolve(String(source || ''));
    const stat = fs.statSync(src);
    // A database (plain or encrypted) is always whole pages; this tells random files apart from encrypted ones.
    if (!stat.isFile() || stat.size < 512 || stat.size % 512 !== 0) throw new Error('This file cannot be restored: it is not a LIMS database.');
    const backupDir = this.db.getSetting('backup.path');
    fs.mkdirSync(backupDir, { recursive: true });
    if (path.dirname(src) === path.resolve(backupDir) && src.toLowerCase().endsWith('.sqlite3')) return this.listBackups().find(b => b.path === src) || null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const base = path.basename(src).replace(/\.(sqlite3|sqlite|db)$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) || 'file';
    const dest = path.join(backupDir, `lims-imported-${base}-${stamp}.sqlite3`);
    fs.copyFileSync(src, dest);
    const sidecar = src + RECOVERY_EXT;
    if (fs.existsSync(sidecar)) fs.copyFileSync(sidecar, dest + RECOVERY_EXT);
    const check = this.validateBackup(dest);
    if (!check.valid && !check.needsKey) {
      try { fs.unlinkSync(dest); } catch { /* best effort */ }
      try { fs.unlinkSync(dest + RECOVERY_EXT); } catch { /* none */ }
      throw new Error(`This file cannot be restored: ${check.error}`);
    }
    this.db.audit('backup.import', `${src} -> ${dest}`);
    return this.listBackups().find(b => b.path === dest) || null;
  }

  listBackups() {
    const backupDir = this.db.getSetting('backup.path');
    if (!fs.existsSync(backupDir)) return [];
    return fs.readdirSync(backupDir).filter(f => f.endsWith('.sqlite3')).map(f => {
      const full = path.join(backupDir, f); const st = fs.statSync(full);
      return { name: f, path: full, size: st.size, modifiedAt: st.mtime.toISOString(), encrypted: isEncryptedFile(full) };
    }).sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));
  }

  private resolveManagedBackup(filePath: string) {
    const backupDir = path.resolve(this.db.getSetting('backup.path'));
    const candidate = path.resolve(String(filePath || ''));
    if (!candidate || path.dirname(candidate) !== backupDir) throw new Error('Only files in the configured backup folder can be restored.');
    if (path.extname(candidate).toLowerCase() !== '.sqlite3') throw new Error('The selected file is not a SQLite backup.');
    return candidate;
  }

  /** key: for a backup made with another data key (from the lab's recovery code or a vendor unlock file). */
  validateBackup(filePath: string, key: Buffer | null = null): BackupValidation {
    let candidate = '';
    let encrypted = false;
    try {
      candidate = this.resolveManagedBackup(filePath);
      const stat = fs.statSync(candidate);
      if (!stat.isFile() || stat.size < 100) throw new Error('The backup file is empty or unreadable.');
      encrypted = isEncryptedFile(candidate);
      const useKey = encrypted ? (key || this.db.key) : null;
      if (encrypted && !useKey) throw Object.assign(new Error(OTHER_KEY_MESSAGE), { code: 'WRONG_KEY' });
      let backupDb;
      try { backupDb = openDatabase(candidate, useKey, { readonly: true, fileMustExist: true }); }
      catch (err: any) { throw err?.code === 'WRONG_KEY' ? Object.assign(new Error(OTHER_KEY_MESSAGE), { code: 'WRONG_KEY' }) : err; }
      try {
        const integrityRows = backupDb.pragma('integrity_check') as any[];
        const integrity = integrityRows.map(row => String(row.integrity_check || Object.values(row)[0] || '')).join('; ');
        const tables = (backupDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as any[]).map(row => String(row.name));
        const required = ['settings','tests','patients','bills','reports','report_items'];
        const missing = required.filter(name => !tables.includes(name));
        if (integrity.toLowerCase() !== 'ok') throw new Error(`SQLite integrity check failed: ${integrity}`);
        if (missing.length) throw new Error(`Required LIMS tables are missing: ${missing.join(', ')}`);
        const counts: Record<string, number> = {};
        for (const table of ['tests','patients','bills','reports']) counts[table] = Number((backupDb.prepare(`SELECT COUNT(*) count FROM ${table}`).get() as any)?.count || 0);
        return { valid: true, path: candidate, name: path.basename(candidate), size: stat.size, modifiedAt: stat.mtime.toISOString(), integrity, tables, counts, encrypted };
      } finally { backupDb.close(); }
    } catch (error: any) {
      let stat: fs.Stats | null = null;
      try { if (candidate) stat = fs.statSync(candidate); } catch {}
      return { valid: false, path: candidate || String(filePath || ''), name: path.basename(candidate || String(filePath || '')), size: stat?.size || 0, modifiedAt: stat?.mtime.toISOString() || '', integrity: 'failed', tables: [], counts: {}, encrypted, needsKey: error?.code === 'WRONG_KEY', error: String(error?.message || error || 'Backup validation failed.') };
    }
  }

  /**
   * Restores a backup. key: the data key of a backup made with another key. Afterwards the database is open with the
   * backup's own key (main.ts then keeps that key for this computer, or encrypts a plain backup again).
   */
  async restoreBackup(filePath: string, key: Buffer | null = null) {
    const validation = this.validateBackup(filePath, key);
    if (!validation.valid) throw Object.assign(new Error(validation.error || 'Backup validation failed.'), { needsKey: !!validation.needsKey });
    const previousKey = this.db.key;
    const backupKey = validation.encrypted ? (key || this.db.key) : null;
    const safetyBackup = await this.createBackup('pre-restore');
    const staged = `${this.db.dbPath}.restore-${Date.now()}.staged`;
    fs.copyFileSync(validation.path, staged);
    const stagedDb = openDatabase(staged, backupKey, { readonly: true, fileMustExist: true });
    try {
      const result = stagedDb.pragma('integrity_check') as any[];
      if (String(result?.[0]?.integrity_check || '').toLowerCase() !== 'ok') throw new Error('The staged restore file failed its integrity check.');
    } finally { stagedDb.close(); }

    this.db.closeDatabaseConnection();
    let restoreError: any = null;
    try {
      for (const suffix of ['-wal','-shm']) { const sidecar = this.db.dbPath + suffix; if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar); }
      fs.copyFileSync(staged, this.db.dbPath);
      this.db.unlock(backupKey);
      if (!this.db.db?.open) throw new Error('Database reopen failed after restore.');
      this.db.audit('backup.restore', `${validation.path}; safety=${safetyBackup.path}`);
      return { restoredFrom: validation.path, safetyBackup: safetyBackup.path, validation, restartRequired: false, key: backupKey, previousKey };
    } catch (error) {
      restoreError = error;
      let rollbackError: any = null;
      try {
        if (this.db.db?.open) this.db.closeDatabaseConnection();
        for (const suffix of ['-wal','-shm']) { const sidecar = this.db.dbPath + suffix; if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar); }
        fs.copyFileSync(safetyBackup.path, this.db.dbPath);
        this.db.unlock(previousKey);
        if (!this.db.db?.open) throw new Error('Database reopen failed after restore rollback.');
      } catch (err) {
        rollbackError = err;
      }
      if (rollbackError) {
        throw new Error(
          `Restore failed and safety rollback also failed. Restart LIMS immediately. ` +
          `Restore error: ${String((restoreError as any)?.message || restoreError)}. ` +
          `Rollback error: ${String((rollbackError as any)?.message || rollbackError)}. ` +
          `Safety backup: ${safetyBackup.path}`
        );
      }
      throw restoreError;
    } finally {
      try { if (fs.existsSync(staged)) fs.unlinkSync(staged); } catch {}
    }
  }
}
