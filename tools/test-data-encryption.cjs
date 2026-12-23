// Data encryption and recovery, on throwaway folders only. Run: npx electron tools/test-data-encryption.cjs
// Uses a throwaway vendor recovery key; the real vendor keys are never touched.
const { app } = require('electron');
const assert = require('node:assert/strict');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lims-enc-'));
const MACHINE = 'AAAAA-BBBBB-CCCCC-DDDDD', OTHER_MACHINE = 'ZZZZZ-YYYYY-XXXXX-WWWWW';
process.env.LIMS_E2E = '1'; process.env.LIMS_E2E_MACHINE = MACHINE;
app.setPath('userData', path.join(ROOT, 'user')); app.setPath('documents', path.join(ROOT, 'documents'));
process.on('uncaughtException', e => { console.error('FAILED', e); app.exit(1); });
process.on('unhandledRejection', e => { console.error('FAILED', e); app.exit(1); });

app.whenReady().then(async () => {
  const D = p => require(path.join(__dirname, '..', 'dist-electron', 'services', p));
  const { DatabaseService } = D('database.service.js');
  const { DatabaseCoreService } = D('database-core.service.js');
  const { BackupService } = D('backup.service.js');
  const { DataKeyService, windowsProtection, RECOVERY_EXT, openUnlockFile } = D('data-key.service.js');
  const { DataProtectionService } = D('data-protection.service.js');
  const { isEncryptedFile, keyOpens } = D('data-file.js');
  const step = name => console.log('ok  ' + name);

  // Throwaway vendor recovery key, password-protected like the real one.
  const VENDOR_PASSWORD = 'test-password-' + crypto.randomBytes(4).toString('hex');
  const rk = crypto.generateKeyPairSync('x25519');
  const vendorDir = path.join(ROOT, 'vendor'); fs.mkdirSync(vendorDir);
  fs.writeFileSync(path.join(vendorDir, 'recovery-private-key.pem'), rk.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: VENDOR_PASSWORD }));
  const recoveryPub = rk.publicKey.export({ type: 'spki', format: 'pem' });

  /** Windows protection of another computer: copies made here open, copies from "this" computer do not. */
  const otherComputer = () => ({
    available: () => true,
    protectForUser: d => 'other:' + d.toString('hex'), unprotectForUser: t => { if (!t.startsWith('other:')) throw new Error('not this computer'); return Buffer.from(t.slice(6), 'hex'); },
    protectForComputer: d => 'other:' + d.toString('hex'), unprotectForComputer: t => { if (!t.startsWith('other:')) throw new Error('not this computer'); return Buffer.from(t.slice(6), 'hex'); }
  });

  /** One lab: its own app folder, data folder and backup folder. */
  function lab(name, win = windowsProtection) {
    const userData = path.join(ROOT, name, 'user');
    fs.mkdirSync(userData, { recursive: true });
    app.setPath('userData', userData);
    const keys = new DataKeyService(recoveryPub, win);
    DatabaseCoreService.dataKey = dir => keys.load(dir);
    const db = new DatabaseService();
    const backupDir = path.join(ROOT, name, 'backups');
    if (!db.locked) db.setSetting('backup.path', backupDir);
    let protection;
    const backups = new BackupService(db, file => protection.afterBackup(file));
    protection = new DataProtectionService(db, keys, () => backups, () => name);
    return { db, keys, backups, protection, backupDir, userData };
  }
  const counts = db => Object.fromEntries(['patients', 'bills', 'departments', 'tests', 'settings'].map(t => [t, db.db.prepare(`SELECT count(*) n FROM ${t}`).get().n]));
  function addRecords(db, tag) {
    db.savePatient({ name: `${tag} Patient`, gender: 'Female', age_value: 40, age_unit: 'YEARS', mobile: '9000000001' });
    const test = db.db.prepare('SELECT id, name, price FROM tests LIMIT 1').get();
    db.createBill({ patient: { name: `${tag} Bill Patient`, gender: 'Male', age_value: 30, age_unit: 'YEARS', mobile: '9000000002' }, items: [{ item_type: 'TEST', item_id: test.id, name: test.name, price: Number(test.price || 100), qty: 1 }] });
  }

  // ---- 1. Existing lab with plain data turns on encryption.
  let A = lab('lab-a');
  addRecords(A.db, 'A');
  const before = counts(A.db);
  assert.equal(A.protection.status().state, 'plain');
  assert.equal(isEncryptedFile(A.db.dbPath), false);
  const { code } = A.protection.prepare();
  assert.match(code, /^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/);
  await assert.rejects(A.protection.encrypt('WRONG'), /last group/);
  assert.equal(A.protection.status().state, 'plain', 'nothing changes without the confirmation');
  const result = await A.protection.encrypt(code.slice(-5).toLowerCase());
  assert.ok(result.rows > 0 && result.tables > 10, 'every table compared');
  assert.ok(fs.existsSync(result.plain_backup) && !isEncryptedFile(result.plain_backup), 'plain backup made before encrypting');
  assert.equal(A.protection.status().state, 'encrypted');
  assert.equal(isEncryptedFile(A.db.dbPath), true);
  assert.equal(keyOpens(A.db.dbPath, null), false, 'database cannot be read without the key');
  assert.deepEqual(counts(A.db), before, 'same records after encrypting');
  assert.deepEqual(fs.readdirSync(path.dirname(A.db.dbPath)).filter(f => /plain-|encrypting/.test(f)), [], "no plain copy left in the data folder");
  assert.ok(fs.existsSync(A.keys.recoveryFilePath(A.db.dataDir)));
  assert.equal(A.protection.status().plain_backups, 1, 'the plain backup is pointed out');
  step('encrypt existing data: backup first, every record checked, plain original gone from data folder');

  // ---- 2. New backups are encrypted, with a recovery file beside them.
  A.db.savePatient({ name: 'After Encryption', gender: 'Male', age_value: 20, age_unit: 'YEARS', mobile: '9000000003' });
  const bk = await A.backups.createBackup('manual');
  assert.equal(isEncryptedFile(bk.path), true);
  assert.equal(keyOpens(bk.path, null), false);
  const rec = JSON.parse(fs.readFileSync(bk.path + RECOVERY_EXT, 'utf8'));
  assert.equal(rec.kind, 'lims-data-recovery'); assert.ok(rec.vendor_wrap && rec.lab_wrap);
  assert.doesNotMatch(JSON.stringify(rec), /Patient|After Encryption/, 'recovery file holds no patient data');
  assert.equal(A.backups.validateBackup(bk.path).valid, true);
  assert.equal(A.backups.listBackups().find(b => b.path === bk.path).encrypted, true);
  step('backups encrypted, recovery file beside each, no patient data in it');

  // ---- 3. Next start on the same computer opens without anyone typing.
  const afterBackup = counts(A.db);
  A.db.closeDatabaseConnection();
  A = lab('lab-a');
  assert.equal(A.db.locked, false); assert.equal(A.protection.status().state, 'encrypted');
  assert.deepEqual(counts(A.db), afterBackup);
  step('restart on the same computer: opens by itself');

  // ---- 4. The data folder on another computer: locked until the recovery code is entered.
  A.db.closeDatabaseConnection();
  let B = lab('lab-a', otherComputer);
  assert.equal(B.db.locked, true); assert.equal(B.protection.status().state, 'locked');
  assert.throws(() => B.protection.unlockWithCode('AAAAA-BBBBB-CCCCC-DDDDD-EEEEE'), /not right/);
  assert.throws(() => B.protection.unlockWithCode('short'), /25 letters/);
  assert.equal(B.protection.unlockWithCode(code).state, 'encrypted');
  assert.deepEqual(counts(B.db), afterBackup);
  B.db.closeDatabaseConnection();
  const again = lab('lab-a', otherComputer);
  assert.equal(again.db.locked, false, 'after unlocking, that computer opens it by itself');
  again.db.closeDatabaseConnection();
  step('other computer: locked, wrong code refused, right code unlocks');

  // ---- 5. Vendor route: recovery file -> vendor tool -> unlock file for one computer.
  const recFile = path.join(ROOT, 'sent-by-lab.limsrec');
  fs.copyFileSync(A.keys.recoveryFilePath(A.db.dataDir), recFile);
  const tool = 'D:/lims-licence-vendor/recover-data.js';
  const unlockOut = path.join(ROOT, 'unlock-for-a.limsunlock');
  execFileSync(process.env.NODE_EXE || 'node', [tool, '--file', recFile, '--machine', MACHINE, '--key', path.join(vendorDir, 'recovery-private-key.pem'), '--out', unlockOut], { env: { ...process.env, LIMS_RECOVERY_PASSWORD: VENDOR_PASSWORD, ELECTRON_RUN_AS_NODE: '' }, stdio: 'pipe' });
  let wrongPassword = '';
  try { execFileSync(process.env.NODE_EXE || 'node', [tool, '--file', recFile, '--machine', MACHINE, '--key', path.join(vendorDir, 'recovery-private-key.pem'), '--out', unlockOut + '2'], { env: { ...process.env, LIMS_RECOVERY_PASSWORD: 'wrong-password-123' }, stdio: 'pipe' }); } catch (e) { wrongPassword = String(e.stderr); }
  assert.match(wrongPassword, /Wrong password/);
  const unlockText = fs.readFileSync(unlockOut, 'utf8');
  assert.throws(() => openUnlockFile(unlockText, OTHER_MACHINE), /another computer/);
  const tampered = JSON.parse(unlockText); tampered.machine = OTHER_MACHINE;
  assert.throws(() => openUnlockFile(JSON.stringify(tampered), OTHER_MACHINE), /damaged/);
  // Windows reinstalled: neither saved copy opens any more.
  const third = () => {
    const open = t => { if (!String(t).startsWith('third:')) throw new Error('not this Windows'); return Buffer.from(String(t).slice(6), 'hex'); };
    return { available: () => true, protectForUser: d => 'third:' + d.toString('hex'), unprotectForUser: open, protectForComputer: d => 'third:' + d.toString('hex'), unprotectForComputer: open };
  };
  B = lab('lab-a', third);
  assert.equal(B.db.locked, true);
  assert.equal(B.protection.unlockWithFile(unlockText).state, 'encrypted');
  assert.deepEqual(counts(B.db), afterBackup);
  B.db.closeDatabaseConnection();
  step('vendor route: unlock file opens the data only on the computer it was made for; wrong password refused');

  // ---- 6. A backup from another lab/computer (another key): restore with that lab's code.
  // Back on the real computer: steps 4-5 saved the key for the simulated ones, so unlock once more here.
  A = lab('lab-a');
  if (A.db.locked) A.protection.unlockWithCode(code);
  assert.equal(A.db.locked, false);
  A.db.closeDatabaseConnection();
  let C = lab('lab-c');
  addRecords(C.db, 'C'); addRecords(C.db, 'C2');
  const cCode = C.protection.prepare().code;
  await C.protection.encrypt(cCode.slice(-5));
  const cBackup = await C.backups.createBackup('manual');
  const cCounts = counts(C.db);
  C.db.closeDatabaseConnection();
  A = lab('lab-a');
  const moved = path.join(A.backupDir, path.basename(cBackup.path));
  fs.copyFileSync(cBackup.path, moved); fs.copyFileSync(cBackup.path + RECOVERY_EXT, moved + RECOVERY_EXT);
  const v = A.backups.validateBackup(moved);
  assert.equal(v.valid, false); assert.equal(v.needsKey, true);
  await assert.rejects(A.backups.restoreBackup(moved), /different data key/);
  assert.throws(() => A.protection.backupKey(moved, { code }), /not right/);
  const other = A.protection.backupKey(moved, { code: cCode });
  const restored = await A.backups.restoreBackup(moved, other.key);
  await A.protection.afterRestore(restored, other);
  assert.deepEqual(counts(A.db), cCounts);
  assert.equal(A.keys.readKeyFile(A.db.dataDir).key_id, C.keys.readKeyFile(path.join(ROOT, 'lab-c', 'user', 'data')).key_id, 'this computer now keeps the restored key');
  A.db.closeDatabaseConnection(); A = lab('lab-a');
  assert.equal(A.db.locked, false); assert.deepEqual(counts(A.db), cCounts);
  step('backup made with another key: refused without unlock, restored with that lab\'s code, opens by itself afterwards');

  // ---- 7. Restoring an old plain backup keeps the data encrypted.
  const plainBk = result.plain_backup;
  const movedPlain = path.join(A.backupDir, 'lims-old-plain.sqlite3');
  fs.copyFileSync(plainBk, movedPlain);
  const r2 = await A.backups.restoreBackup(movedPlain);
  await A.protection.afterRestore(r2, null);
  assert.equal(isEncryptedFile(A.db.dbPath), true, 'encrypted again after restoring a plain backup');
  assert.deepEqual(counts(A.db), before);
  step('restore of an old plain backup: data encrypted again');

  // ---- 7b. Restore from a file outside the backup folder (USB drive, old install).
  const usb = path.join(ROOT, 'usb'); fs.mkdirSync(usb);
  fs.copyFileSync(plainBk, path.join(usb, 'old lims.db'));
  const imp = A.backups.importBackup(path.join(usb, 'old lims.db'));
  assert.equal(path.dirname(imp.path), path.resolve(A.backupDir)); assert.match(imp.name, /^lims-imported-old-lims-.*\.sqlite3$/);
  assert.equal(imp.encrypted, false); assert.equal(A.backups.validateBackup(imp.path).valid, true);
  assert.ok(fs.existsSync(path.join(usb, 'old lims.db')), 'the original file is left where it was');
  fs.writeFileSync(path.join(usb, 'notes.db'), 'x'.repeat(5000));
  const beforeJunk = fs.readdirSync(A.backupDir).length;
  assert.throws(() => A.backups.importBackup(path.join(usb, 'notes.db')), /cannot be restored/);
  assert.equal(fs.readdirSync(A.backupDir).length, beforeJunk, 'a file that is not a database leaves nothing behind');
  fs.copyFileSync(cBackup.path, path.join(usb, 'lab-c.sqlite3')); fs.copyFileSync(cBackup.path + RECOVERY_EXT, path.join(usb, 'lab-c.sqlite3' + RECOVERY_EXT));
  const impC = A.backups.importBackup(path.join(usb, 'lab-c.sqlite3'));
  assert.equal(impC.encrypted, true); assert.ok(fs.existsSync(impC.path + RECOVERY_EXT), 'recovery file copied along');
  const r3 = await A.backups.restoreBackup(imp.path);
  await A.protection.afterRestore(r3, null);
  assert.deepEqual(counts(A.db), before); assert.equal(isEncryptedFile(A.db.dbPath), true);
  step('restore from a file elsewhere: copied into the backup folder, checked, restored; junk refused');

  // ---- 8. A failure while encrypting leaves the original in use.
  const failing = () => ({ ...windowsProtection(), protectForComputer: () => { throw new Error('Windows refused'); } });
  let F = lab('lab-f', failing);
  addRecords(F.db, 'F');
  const fCounts = counts(F.db);
  const fCode = F.protection.prepare().code;
  await assert.rejects(F.protection.encrypt(fCode.slice(-5)), /Windows refused/);
  assert.equal(F.protection.status().state, 'plain');
  assert.equal(isEncryptedFile(F.db.dbPath), false);
  assert.deepEqual(counts(F.db), fCounts);
  assert.equal(fs.existsSync(F.keys.keyFilePath(F.db.dataDir)), false);
  assert.equal(fs.readdirSync(F.db.dataDir).filter(f => /plain-|encrypting/.test(f)).length, 0);
  F.db.savePatient({ name: 'Still Works', gender: 'Male', age_value: 20, age_unit: 'YEARS', mobile: '9000000004' });
  step('failure while encrypting: original still in use and writable, nothing left behind');

  // ---- 9. A new recovery code replaces the old one.
  const n = A.protection.prepare().code;
  A.protection.newRecoveryCode(n.slice(-5));
  A.db.closeDatabaseConnection();
  B = lab('lab-a', third);
  assert.throws(() => B.protection.unlockWithCode(cCode), /not right/);
  assert.equal(B.protection.unlockWithCode(n).state, 'encrypted');
  B.db.closeDatabaseConnection();
  step('new recovery code replaces the old one');

  for (const x of [A, F, C]) { try { x.db.closeDatabaseConnection(); } catch { /* closed */ } }
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* temp folder: Windows clears it */ }
  console.log('data encryption tests passed');
  app.exit(0);
});
