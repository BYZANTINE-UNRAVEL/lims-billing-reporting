import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseService } from './database.service';
import type { BackupService } from './backup.service';
import {
  DataKeyService, KeyFile, RECOVERY_EXT, Sealed, keyId, newRecoveryCode, normalizeCode, openUnlockFile, openWithCode,
  parseRecoveryFile, sealWithCode
} from './data-key.service';
import { compareDatabases, encryptFileInPlace, keyOpens } from './data-file';
import { machineId } from './machine-id';

export interface DataStatus {
  /** plain: not encrypted yet; encrypted: open; locked: encrypted and this computer has no key yet. */
  state: 'plain' | 'encrypted' | 'locked';
  key_id: string;
  machine_id: string;
  /** False when the lab has no recovery code for this key (it was unlocked by the vendor): make a new one. */
  has_recovery_code: boolean;
  vendor_recovery: boolean;
  data_dir: string;
  recovery_file: string;
  backup_dir: string;
  plain_backups: number;
}

export interface EncryptResult { tables: number; rows: number; plain_backup: string; plain_backups: number; backup_dir: string; }

/**
 * Encrypts the lab's database, keeps backups encrypted, and opens the data again on a new computer.
 * Existing data is never deleted: before encrypting, a plain backup is made, every table and row of the encrypted
 * copy is compared with the original, and only then is the copy switched in. Any failure leaves the original in use.
 */
export class DataProtectionService {
  private pending: { key: Buffer | null; code: string } | null = null;

  constructor(private db: DatabaseService, private keys: DataKeyService, private backups: () => BackupService, private lab: () => string) {}

  private keyFile(): KeyFile | null { return this.keys.readKeyFile(this.db.dataDir); }
  private backupDir() { try { return String(this.db.getSetting('backup.path') || ''); } catch { return ''; } }
  private plainBackups(): number {
    try { return this.backups().listBackups().filter((b: any) => !b.encrypted).length; } catch { return 0; }
  }

  status(): DataStatus {
    const kf = this.keyFile();
    const state = this.db.locked ? 'locked' : this.db.encrypted ? 'encrypted' : 'plain';
    let id = '';
    try { id = machineId(); } catch { /* shown as unknown */ }
    return {
      state, key_id: this.db.key ? keyId(this.db.key) : kf?.key_id || '', machine_id: id,
      has_recovery_code: state === 'plain' ? false : !!kf?.lab_wrap,
      vendor_recovery: this.keys.vendorRecoveryReady(),
      data_dir: this.db.dataDir, recovery_file: this.keys.recoveryFilePath(this.db.dataDir),
      backup_dir: state === 'locked' ? '' : this.backupDir(),
      plain_backups: state === 'locked' ? 0 : this.plainBackups()
    };
  }

  /** Step 1 of setup (or of a new recovery code): the code to print or save. Nothing changes yet. */
  prepare(): { code: string } {
    if (this.db.locked) throw new Error('Unlock the data first.');
    if (!this.pending) this.pending = { key: this.db.encrypted ? null : crypto.randomBytes(32), code: newRecoveryCode() };
    return { code: this.pending.code };
  }

  private checkConfirmation(confirm: string) {
    if (!this.pending) throw new Error('Start again: no recovery code has been made yet.');
    const want = normalizeCode(this.pending.code).slice(-5);
    if (normalizeCode(confirm) !== want) throw new Error('Type the last group of the recovery code exactly as printed, to show it has been saved.');
  }

  /** Step 2 of setup: encrypts the data. The code must have been printed or saved first. */
  async encrypt(confirm: string): Promise<EncryptResult> {
    if (this.db.encrypted) throw new Error('The data is already encrypted.');
    this.checkConfirmation(confirm);
    const { key, code } = this.pending!;
    const result = await this.encryptWithKey(key!, sealWithCode(key!, code), true);
    this.pending = null;
    return result;
  }

  /** For data that is already encrypted: replaces the lab's recovery code (the old one stops working for new backups). */
  newRecoveryCode(confirm: string): DataStatus {
    if (!this.db.encrypted || !this.db.key) throw new Error('The data is not encrypted yet.');
    this.checkConfirmation(confirm);
    this.keys.save(this.db.dataDir, this.db.key, sealWithCode(this.db.key, this.pending!.code), this.lab() || this.keyFile()?.lab || '');
    this.writeRecovery();
    this.pending = null;
    return this.status();
  }

  private async encryptWithKey(key: Buffer, labWrap: Sealed | null, makeBackup: boolean): Promise<EncryptResult> {
    const db = this.db;
    if (db.encrypted || db.locked) throw new Error('The data is already encrypted.');
    const plainBackup = makeBackup ? (await this.backups().createBackup('before-encryption')).path : '';
    const dbPath = db.dbPath;
    const tmp = `${dbPath}.encrypting`;
    const old = `${dbPath}.plain-${Date.now()}`;
    const keyFilePath = this.keys.keyFilePath(db.dataDir);
    const previousKeyFile = fs.existsSync(keyFilePath) ? fs.readFileSync(keyFilePath) : null;
    const removeTmp = () => { for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`, `${tmp}-journal`]) { try { fs.rmSync(f, { force: true }); } catch { /* not there */ } } };
    removeTmp();
    db.closeDatabaseConnection();
    let swapped = false;
    try {
      const wal = `${dbPath}-wal`;
      if (fs.existsSync(wal) && fs.statSync(wal).size > 0) throw new Error('The database could not be closed cleanly. Restart LIMS and try again.');
      fs.copyFileSync(dbPath, tmp);
      encryptFileInPlace(tmp, key);
      if (keyOpens(tmp, null)) throw new Error('The copy was not encrypted.');
      const check = compareDatabases(dbPath, null, tmp, key);
      // The key is saved before the switch, so the encrypted database can always be opened.
      this.keys.save(db.dataDir, key, labWrap, this.lab() || '');
      fs.renameSync(dbPath, old);
      for (const s of ['-wal', '-shm']) fs.rmSync(dbPath + s, { force: true });
      fs.renameSync(tmp, dbPath);
      swapped = true;
      removeTmp();
      db.unlock(key);
      // The plain original: the verified encrypted copy and the plain backup hold the same data.
      fs.rmSync(old, { force: true });
      this.writeRecovery();
      return { ...check, plain_backup: plainBackup, plain_backups: this.plainBackups(), backup_dir: this.backupDir() };
    } catch (err) {
      try {
        if (swapped) { db.closeDatabaseConnection(); for (const s of ['', '-wal', '-shm']) fs.rmSync(dbPath + s, { force: true }); }
        if (fs.existsSync(old)) { fs.rmSync(dbPath, { force: true }); fs.renameSync(old, dbPath); }
        removeTmp();
        if (previousKeyFile) fs.writeFileSync(keyFilePath, previousKeyFile); else this.keys.removeKeyFile(db.dataDir);
        db.unlock(null);
      } catch (rollbackError) {
        throw new Error(`Encrypting failed and the original could not be reopened. Restart LIMS. (${String((err as any)?.message || err)}; ${String((rollbackError as any)?.message || rollbackError)})`);
      }
      throw err;
    }
  }

  /** The recovery file kept in the data folder; the lab sends it to the vendor when nothing else works. */
  writeRecovery() {
    const kf = this.keyFile();
    if (kf) this.keys.writeRecoveryFile(this.keys.recoveryFilePath(this.db.dataDir), kf, safeMachineId());
  }

  /** Saves the recovery copy beside a backup. */
  afterBackup(file: string) {
    const kf = this.keyFile();
    if (kf && this.db.key && kf.key_id === keyId(this.db.key)) this.keys.writeRecoveryFile(file + RECOVERY_EXT, kf, safeMachineId());
  }

  /** Locked data, opened with the lab's recovery code. */
  unlockWithCode(code: string): DataStatus {
    if (!this.db.locked) return this.status();
    const kf = this.keyFile() || this.readRecoveryInDataDir();
    if (!kf?.lab_wrap) throw new Error('No recovery copy of the data key was found in the data folder. Ask your software vendor for an unlock file.');
    const key = openWithCode(kf.lab_wrap, code);
    return this.adoptAndOpen(key, kf.lab_wrap, (kf as any).lab || '');
  }

  /** Locked data, opened with an unlock file the vendor made for this computer. */
  unlockWithFile(text: string): DataStatus {
    if (!this.db.locked) return this.status();
    const key = openUnlockFile(text, machineId());
    const kf = this.keyFile() || this.readRecoveryInDataDir();
    const labWrap = kf && kf.key_id === keyId(key) ? kf.lab_wrap : null;
    return this.adoptAndOpen(key, labWrap, (kf as any)?.lab || '');
  }

  private readRecoveryInDataDir() {
    try { return parseRecoveryFile(fs.readFileSync(this.keys.recoveryFilePath(this.db.dataDir), 'utf8')); } catch { return null; }
  }

  private adoptAndOpen(key: Buffer, labWrap: Sealed | null, lab: string): DataStatus {
    if (!keyOpens(this.db.dbPath, key)) throw new Error('This key does not open the LIMS data in this folder.');
    this.keys.save(this.db.dataDir, key, labWrap, this.lab() || lab);
    this.db.unlock(key);
    this.writeRecovery();
    return this.status();
  }

  /** The key of a backup made with another key, from the lab's recovery code or a vendor unlock file. */
  backupKey(file: string, how: { code?: string; unlockText?: string }): { key: Buffer; labWrap: Sealed | null; lab: string } {
    const rec = this.keys.readRecoveryBeside(file);
    if (how.unlockText) {
      const key = openUnlockFile(how.unlockText, machineId());
      return { key, labWrap: rec && rec.key_id === keyId(key) ? rec.lab_wrap : null, lab: rec?.lab || '' };
    }
    if (!rec?.lab_wrap) throw new Error(`The recovery file for this backup (${path.basename(file)}${RECOVERY_EXT}) is missing from the backup folder. Copy it there, or ask your software vendor for an unlock file.`);
    return { key: openWithCode(rec.lab_wrap, String(how.code || '')), labWrap: rec.lab_wrap, lab: rec.lab };
  }

  /**
   * After a restore. A backup with another key: that key becomes this computer's key. A plain (old) backup while the
   * data was encrypted: it is encrypted again with the same key, so the data never stays readable.
   */
  async afterRestore(restored: { key: Buffer | null; previousKey: Buffer | null }, backupWrap: { labWrap: Sealed | null; lab: string } | null) {
    if (restored.key) {
      if (!restored.previousKey || keyId(restored.key) !== keyId(restored.previousKey)) {
        this.keys.save(this.db.dataDir, restored.key, backupWrap?.labWrap ?? null, this.lab() || backupWrap?.lab || '');
      }
      this.writeRecovery();
      return;
    }
    if (restored.previousKey) {
      const kf = this.keyFile();
      await this.encryptWithKey(restored.previousKey, kf && kf.key_id === keyId(restored.previousKey) ? kf.lab_wrap : null, false);
    }
  }
}

function safeMachineId() { try { return machineId(); } catch { return ''; } }
