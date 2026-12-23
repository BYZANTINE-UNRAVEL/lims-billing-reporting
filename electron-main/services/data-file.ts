import crypto from 'node:crypto';
import fs from 'node:fs';
import Database from 'better-sqlite3-multiple-ciphers';

const PLAIN_HEADER = 'SQLite format 3\u0000';

/** True for a database file whose first bytes are not the plain SQLite header, i.e. encrypted. */
export function isEncryptedFile(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16);
    const read = fs.readSync(fd, head, 0, 16, 0);
    return read === 16 && head.toString('latin1') !== PLAIN_HEADER;
  } catch { return false; } finally { if (fd !== null) fs.closeSync(fd); }
}

export function applyKey(db: Database.Database, key: Buffer | null) {
  if (key) db.pragma(`hexkey='${key.toString('hex')}'`);
}

/** Opens a database file, with its key when it is encrypted. Throws a plain message when the key does not fit. */
export function openDatabase(file: string, key: Buffer | null, options: Database.Options = {}): Database.Database {
  const db = new Database(file, options);
  try {
    applyKey(db, key);
    db.prepare('SELECT count(*) AS n FROM sqlite_master').get();
    return db;
  } catch (err: any) {
    try { db.close(); } catch { /* already closed */ }
    if (String(err?.code) === 'SQLITE_NOTADB') throw Object.assign(new Error('This data is locked with a different key.'), { code: 'WRONG_KEY' });
    throw err;
  }
}

export function keyOpens(file: string, key: Buffer | null): boolean {
  try { openDatabase(file, key, { readonly: true, fileMustExist: true }).close(); return true; } catch { return false; }
}

/**
 * Encrypts a plain copy where it lies. Encryption cannot be changed while the copy uses a write-ahead log, and the copy
 * stays without one (the live database switches it on when it opens), so checking the copy leaves no side files.
 */
export function encryptFileInPlace(file: string, key: Buffer) {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
    db.pragma(`hexrekey='${key.toString('hex')}'`);
    const check = String(db.pragma('quick_check', { simple: true }) || '');
    if (check.toLowerCase() !== 'ok') throw new Error(`Encrypted copy failed its check: ${check}`);
  } finally { db.close(); }
}

/** Copies an open database to a new file with VACUUM INTO. An encrypted database gives an encrypted copy with the same key. */
export function copyDatabase(db: Database.Database, dest: string) {
  if (fs.existsSync(dest)) throw new Error(`File already exists: ${dest}`);
  db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
}

export interface Comparison { tables: number; rows: number; }

/** Every table and every row of two databases must be the same; throws on the first difference. */
export function compareDatabases(a: string, aKey: Buffer | null, b: string, bKey: Buffer | null): Comparison {
  const da = openDatabase(a, aKey, { readonly: true, fileMustExist: true });
  const db = openDatabase(b, bKey, { readonly: true, fileMustExist: true });
  try {
    const schema = (d: Database.Database) => d.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").all() as any[];
    const sa = schema(da), sb = schema(db);
    if (JSON.stringify(sa) !== JSON.stringify(sb)) throw new Error('The encrypted copy has a different table layout.');
    let rows = 0, tables = 0;
    for (const t of sa.filter(x => x.type === 'table' && !/^CREATE\s+VIRTUAL/i.test(String(x.sql || '')))) {
      const digest = (d: Database.Database) => {
        const h = crypto.createHash('sha256');
        let n = 0;
        for (const row of d.prepare(`SELECT * FROM "${String(t.name).replace(/"/g, '""')}"`).raw().iterate() as Iterable<any[]>) {
          h.update(JSON.stringify(row, (_k, v) => (v && v.type === 'Buffer' ? 'b:' + Buffer.from(v.data).toString('hex') : typeof v === 'bigint' ? 'n:' + v : v)));
          h.update('\n');
          n++;
        }
        return { n, hash: h.digest('hex') };
      };
      const x = digest(da), y = digest(db);
      if (x.n !== y.n || x.hash !== y.hash) throw new Error(`Table ${t.name} differs in the encrypted copy (${x.n} rows before, ${y.n} after).`);
      rows += x.n; tables++;
    }
    return { tables, rows };
  } finally { da.close(); db.close(); }
}
