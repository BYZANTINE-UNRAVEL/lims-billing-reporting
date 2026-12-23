import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { RECOVERY_PUBLIC_KEY } from './recovery-public-key';

/**
 * The key that encrypts a lab's database and backups.
 *
 * One random key per lab. On the lab's computer it is kept two ways, both locked by Windows to that computer, so staff
 * never type anything: for the Windows user (fast) and for the computer (any Windows user on it; read through
 * PowerShell, only when the first way is missing). Two more copies exist for recovery: one locked with the lab's
 * recovery code, and one locked with the vendor's recovery key. Neither lets anyone in without that code or key.
 */
export const KEY_FILE = 'lims-key.json';
export const RECOVERY_FILE = 'lims-data.limsrec';
export const RECOVERY_EXT = '.limsrec';
const ENTROPY = 'lims-data-key-v1';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export interface Sealed { salt?: string; iv: string; tag: string; ct: string; }
export interface VendorSealed { epk: string; iv: string; tag: string; ct: string; }
export interface KeyFile { v: 1; key_id: string; created: string; lab: string; users: Record<string, string>; machine: string; lab_wrap: Sealed | null; vendor_wrap: VendorSealed | null; }
/** Sent to the vendor when the lab cannot unlock its data. No patient data, and useless without the vendor's key. */
export interface RecoveryFile { kind: 'lims-data-recovery'; v: 1; lab: string; machine_id: string; key_id: string; created: string; lab_wrap: Sealed | null; vendor_wrap: VendorSealed | null; }
/** Made by the vendor's recovery tool for one computer. */
export interface UnlockFile { kind: 'lims-data-unlock'; v: 1; lab: string; machine: string; key_id: string; issued: string; salt: string; iv: string; tag: string; ct: string; }

const b64 = (b: Buffer) => b.toString('base64');
const unb64 = (s: string) => Buffer.from(String(s || ''), 'base64');

export const keyId = (key: Buffer) => crypto.createHash('sha256').update('lims-data-key|').update(key).digest('hex').slice(0, 16);

/** Data recovery code: 25 letters/digits in five groups, easy to read aloud and type. */
export function newRecoveryCode(): string {
  const bytes = crypto.randomBytes(16);
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < 125; i += 5) out += BASE32[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{5}/g)!.join('-');
}
export const normalizeCode = (code: string) => String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, '');

function gcmSeal(key: Buffer, data: Buffer, aad: string): { iv: string; tag: string; ct: string } {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return { iv: b64(iv), tag: b64(c.getAuthTag()), ct: b64(ct) };
}
function gcmOpen(key: Buffer, sealed: { iv: string; tag: string; ct: string }, aad: string): Buffer {
  const d = crypto.createDecipheriv('aes-256-gcm', key, unb64(sealed.iv));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(unb64(sealed.tag));
  return Buffer.concat([d.update(unb64(sealed.ct)), d.final()]);
}

const codeKey = (code: string, salt: Buffer) => crypto.scryptSync(normalizeCode(code), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export function sealWithCode(key: Buffer, code: string): Sealed {
  const salt = crypto.randomBytes(16);
  return { salt: b64(salt), ...gcmSeal(codeKey(code, salt), key, 'lims-lab-wrap') };
}
export function openWithCode(sealed: Sealed, code: string): Buffer {
  if (normalizeCode(code).length !== 25) throw new Error('The data recovery code has 25 letters and digits (five groups of five). Check it and try again.');
  try { return gcmOpen(codeKey(code, unb64(sealed.salt || '')), sealed, 'lims-lab-wrap'); }
  catch { throw new Error('This data recovery code is not right for this data. Check it and try again.'); }
}

export function sealForVendor(key: Buffer, publicKeyPem: string): VendorSealed | null {
  if (!String(publicKeyPem || '').trim()) return null;
  const eph = crypto.generateKeyPairSync('x25519');
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: crypto.createPublicKey(publicKeyPem) });
  const epk = eph.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const k = Buffer.from(crypto.hkdfSync('sha256', shared, epk, 'lims-recovery-v1', 32));
  return { epk: b64(epk), ...gcmSeal(k, key, `lims-recovery|${keyId(key)}`) };
}

/** Vendor side (used by the vendor tool and the tests): opens a recovery file's vendor copy. */
export function openForVendor(sealed: VendorSealed, keyIdExpected: string, privateKey: crypto.KeyObject): Buffer {
  const epk = unb64(sealed.epk);
  const shared = crypto.diffieHellman({ privateKey, publicKey: crypto.createPublicKey({ key: epk, format: 'der', type: 'spki' }) });
  const k = Buffer.from(crypto.hkdfSync('sha256', shared, epk, 'lims-recovery-v1', 32));
  const key = gcmOpen(k, sealed, `lims-recovery|${keyIdExpected}`);
  if (keyId(key) !== keyIdExpected) throw new Error('Recovery file does not match its key.');
  return key;
}

/** Vendor side: an unlock file that only opens on the computer with this Machine ID. */
export function makeUnlockFile(key: Buffer, machine: string, lab: string): UnlockFile {
  const salt = crypto.randomBytes(16);
  const k = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(machine).toUpperCase()), salt, 'lims-unlock-v1', 32));
  return { kind: 'lims-data-unlock', v: 1, lab, machine: String(machine).toUpperCase(), key_id: keyId(key), issued: new Date().toISOString().slice(0, 10), salt: b64(salt), ...gcmSeal(k, key, 'lims-unlock') };
}

export function openUnlockFile(text: string, thisMachine: string): Buffer {
  let u: UnlockFile;
  try { u = JSON.parse(String(text || '')); } catch { throw new Error('This is not a LIMS data unlock file.'); }
  if (u?.kind !== 'lims-data-unlock' || u.v !== 1) throw new Error('This is not a LIMS data unlock file.');
  if (String(u.machine).toUpperCase() !== String(thisMachine).toUpperCase()) throw new Error(`This unlock file is for another computer (${u.machine}). Send this computer's Machine ID (${thisMachine}) to your software vendor.`);
  try {
    const k = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(thisMachine).toUpperCase()), unb64(u.salt), 'lims-unlock-v1', 32));
    const key = gcmOpen(k, u, 'lims-unlock');
    if (keyId(key) !== u.key_id) throw new Error('mismatch');
    return key;
  } catch { throw new Error('This unlock file is damaged. Ask your software vendor for a new one.'); }
}

export function parseRecoveryFile(text: string): RecoveryFile {
  let r: RecoveryFile;
  try { r = JSON.parse(String(text || '')); } catch { throw new Error('This is not a LIMS data recovery file.'); }
  if (r?.kind !== 'lims-data-recovery' || r.v !== 1 || !r.lab_wrap || !r.key_id) throw new Error('This is not a LIMS data recovery file.');
  return r;
}

export interface WindowsProtection {
  available(): boolean;
  protectForUser(data: Buffer): string;
  unprotectForUser(text: string): Buffer;
  protectForComputer(data: Buffer): string;
  unprotectForComputer(text: string): Buffer;
}

/** Windows' own data protection (DPAPI): copies made with it only open on this computer. */
export function windowsProtection(): WindowsProtection {
  const { safeStorage } = require('electron');
  const dpapi = (op: 'Protect' | 'Unprotect', data: string): string => {
    const script = "$d=[Console]::In.ReadToEnd().Trim();Add-Type -AssemblyName System.Security;" +
      `$e=[Text.Encoding]::UTF8.GetBytes('${ENTROPY}');` +
      `$o=[Security.Cryptography.ProtectedData]::${op}([Convert]::FromBase64String($d),$e,[Security.Cryptography.DataProtectionScope]::LocalMachine);` +
      '[Convert]::ToBase64String($o)';
    const out = String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input: data, encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['pipe', 'pipe', 'ignore'] })).trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(out)) throw new Error('Windows could not protect the data key.');
    return out;
  };
  return {
    available: () => !!safeStorage?.isEncryptionAvailable?.(),
    protectForUser: data => b64(safeStorage.encryptString(data.toString('hex'))),
    unprotectForUser: text => Buffer.from(safeStorage.decryptString(unb64(text)), 'hex'),
    protectForComputer: data => dpapi('Protect', b64(data)),
    unprotectForComputer: text => unb64(dpapi('Unprotect', text))
  };
}

const windowsUser = () => `${process.env.USERDOMAIN || os.hostname()}\\${os.userInfo().username}`.toLowerCase();

export class DataKeyService {
  constructor(private recoveryPublicKey: string = RECOVERY_PUBLIC_KEY, private win: () => WindowsProtection = windowsProtection) {}

  vendorRecoveryReady() { return !!String(this.recoveryPublicKey || '').trim(); }
  keyFilePath(dir: string) { return path.join(dir, KEY_FILE); }
  recoveryFilePath(dir: string) { return path.join(dir, RECOVERY_FILE); }

  readKeyFile(dir: string): KeyFile | null {
    try { const k = JSON.parse(fs.readFileSync(this.keyFilePath(dir), 'utf8')); return k?.v === 1 && k.key_id ? k : null; } catch { return null; }
  }

  /** The data key on this computer, without asking anyone; null when this computer cannot open it. */
  load(dir: string): Buffer | null {
    const kf = this.readKeyFile(dir);
    if (!kf) return null;
    const win = this.win();
    const user = windowsUser();
    if (kf.users?.[user]) {
      try { const key = win.unprotectForUser(kf.users[user]); if (keyId(key) === kf.key_id) return key; } catch { /* Windows profile changed: try the computer copy */ }
    }
    if (kf.machine) {
      try {
        const key = win.unprotectForComputer(kf.machine);
        if (keyId(key) !== kf.key_id) return null;
        // Next start for this Windows user is quick again.
        try { kf.users = { ...(kf.users || {}), [user]: win.protectForUser(key) }; this.writeKeyFile(dir, kf); } catch { /* read-only folder */ }
        return key;
      } catch { /* another computer, or Windows reinstalled */ }
    }
    return null;
  }

  /** Locks the key to this computer and saves it with its recovery copies. */
  save(dir: string, key: Buffer, labWrap: Sealed | null, lab: string) {
    const win = this.win();
    const kf: KeyFile = {
      v: 1, key_id: keyId(key), created: new Date().toISOString(), lab,
      users: win.available() ? { [windowsUser()]: win.protectForUser(key) } : {},
      machine: win.protectForComputer(key),
      lab_wrap: labWrap,
      vendor_wrap: sealForVendor(key, this.recoveryPublicKey)
    };
    this.writeKeyFile(dir, kf);
    // The new copy must open before anything relies on it.
    if (!kf.machine || keyId(win.unprotectForComputer(kf.machine)) !== kf.key_id) throw new Error('Windows could not protect the data key on this computer.');
    return kf;
  }

  private writeKeyFile(dir: string, kf: KeyFile) {
    fs.mkdirSync(dir, { recursive: true });
    const file = this.keyFilePath(dir);
    fs.writeFileSync(file + '.tmp', JSON.stringify(kf, null, 2));
    fs.renameSync(file + '.tmp', file);
  }

  removeKeyFile(dir: string) { try { fs.unlinkSync(this.keyFilePath(dir)); } catch { /* none */ } }

  recoveryFor(kf: KeyFile, machineId: string): RecoveryFile {
    return { kind: 'lims-data-recovery', v: 1, lab: kf.lab, machine_id: machineId, key_id: kf.key_id, created: new Date().toISOString(), lab_wrap: kf.lab_wrap, vendor_wrap: kf.vendor_wrap };
  }

  writeRecoveryFile(file: string, kf: KeyFile, machineId: string) {
    fs.writeFileSync(file, JSON.stringify(this.recoveryFor(kf, machineId), null, 2));
  }

  /** Recovery copy saved next to a backup, if there is one. */
  readRecoveryBeside(file: string): RecoveryFile | null {
    try { return parseRecoveryFile(fs.readFileSync(file + RECOVERY_EXT, 'utf8')); } catch { return null; }
  }
}
