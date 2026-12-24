import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';

/**
 * Automated tests (LIMS_E2E=1) run on a throwaway folder, never on the lab's data.
 * The test launcher makes the folder in the Windows temp folder, puts the marker file in it and names it in LIMS_E2E_DIR.
 * main.ts imports this file first, so every app folder is moved before anything reads or opens data.
 */
export const E2E_FOLDER_PREFIX = 'lims-e2e-';
export const E2E_MARKER = 'lims-e2e-folder.txt';

const real = (p: string) => fs.realpathSync.native(p);
const same = (a: string, b: string) => path.relative(a, b) === '';
const inside = (root: string, p: string) => { const r = path.relative(root, p); return !!r && !path.isAbsolute(r) && r.split(path.sep)[0] !== '..'; };

let testRoot = '';

/** The test folder this run uses; empty in normal use. */
export function e2eFolder() { return testRoot; }

function checkedRoot(dir: string, tempDir: string): string {
  if (!dir || !path.isAbsolute(dir) || !fs.existsSync(dir)) throw new Error('LIMS_E2E=1 needs LIMS_E2E_DIR, a test folder made by the test launcher.');
  const root = real(dir);
  if (!same(path.dirname(root), real(tempDir)) || !path.basename(root).startsWith(E2E_FOLDER_PREFIX) || !fs.existsSync(path.join(root, E2E_MARKER))) {
    throw new Error(`Not a LIMS test folder: ${root}`);
  }
  return root;
}

/** Throws unless this path lies in the test folder of this run. */
export function assertInE2eFolder(target: string) {
  // A path that does not exist yet is judged by its nearest existing parent, so a link cannot lead outside.
  let existing = path.resolve(target);
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  const full = path.join(real(existing), path.relative(existing, path.resolve(target)));
  if (!testRoot || !fs.existsSync(path.join(testRoot, E2E_MARKER)) || !inside(testRoot, full)) {
    throw new Error('Test reset refused: LIMS is not running on a temporary test folder.');
  }
}

if (process.env.LIMS_E2E === '1' && !app.isPackaged) {
  try {
    const root = checkedRoot(String(process.env.LIMS_E2E_DIR || ''), os.tmpdir());
    const folder = (name: string) => { const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true }); return dir; };
    // Documents holds the default backup and analyzer log folders, so it moves too.
    for (const name of ['userData', 'sessionData', 'documents', 'desktop', 'downloads', 'pictures', 'temp', 'logs', 'crashDumps'] as const) app.setPath(name, folder(name));
    process.env.TEMP = process.env.TMP = app.getPath('temp');
    testRoot = root;
  } catch (err: any) {
    // Stop at once: going on would open the lab's real data.
    console.error(`[e2e] LIMS did not start. ${err?.message || err}`);
    process.exit(1);
  }
}
