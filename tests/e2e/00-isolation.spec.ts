import { _electron as electron, expect, Page, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { closeLims, copyLicence, createBasicBill, electronMainFile, firstLimsPage, launchLims, makeTestDir, projectRoot, removeTestDir, resetTransactionData } from './lims-test-utils';

const billCount = (page: Page) => page.evaluate(async () => (await (window as any).limsApi.listBills({ from: '1900-01-01', to: '2999-12-31', q: '' })).length);

/**
 * LIMS started the normal way (not as a test folder), but with its folders moved away from the real ones,
 * so these checks stay harmless even if a guard is broken.
 */
function writeNormalStart(dir: string) {
  const main = electronMainFile();
  const file = path.join(dir, 'normal-start.cjs');
  fs.writeFileSync(file, `
const { app } = require('electron'); const fs = require('fs'); const path = require('path');
for (const name of ['userData', 'documents', 'logs']) { const dir = path.join(${JSON.stringify(dir)}, 'normal', name); fs.mkdirSync(dir, { recursive: true }); app.setPath(name, dir); }
require(${JSON.stringify(path.join(path.dirname(main), 'services', 'analyzer-api.service.js'))}).AnalyzerApiService.prototype.start = () => ({ running: false });
require(${JSON.stringify(main)});
`);
  return file;
}

test('every launch uses its own temporary folder, removed afterwards', async () => {
  const { electronApp, page, testDir } = await launchLims();
  try {
    const root = fs.realpathSync.native(testDir) + path.sep;
    const paths = await electronApp.evaluate(({ app }) => (['userData', 'sessionData', 'documents', 'desktop', 'downloads', 'pictures', 'temp', 'logs'] as const).map(name => app.getPath(name)));
    const dataDir = await page.evaluate(() => (window as any).limsApi.getDataDir());
    const reportsDir = await page.evaluate(() => (window as any).limsApi.getReportsDir());
    const settings = await page.evaluate(() => (window as any).limsApi.getSettings());
    console.log(`Data folder of this launch: ${dataDir}`);
    for (const dir of [...paths, dataDir, reportsDir, settings['backup.path'], settings['analyzer.api.logPath']]) expect(String(dir).startsWith(root), String(dir)).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'lims.sqlite3'))).toBe(true);
    expect(await billCount(page)).toBe(0);
    expect((await page.evaluate(() => (window as any).limsApi.analyzerApiStatus())).running).toBe(false);
  } finally {
    await closeLims(electronApp);
  }
  expect(fs.existsSync(testDir)).toBe(false);
});

test('reset works on a test folder', async () => {
  const { electronApp, page } = await launchLims();
  try {
    await createBasicBill(page, 'Isolation Reset', '9000000001', ['Complete Blood Count']);
    expect(await billCount(page)).toBe(1);
    await resetTransactionData(page);
    expect(await billCount(page)).toBe(0);
  } finally {
    await closeLims(electronApp);
  }
});

test('reset is refused when LIMS is not on a test folder', async () => {
  const dir = makeTestDir();
  const { LIMS_E2E, LIMS_E2E_DIR, ...env } = process.env;
  copyLicence(path.join(dir, 'normal', 'userData'));
  const electronApp = await electron.launch({ args: [writeNormalStart(dir)], cwd: projectRoot, env: env as Record<string, string> });
  try {
    const page = await firstLimsPage(electronApp);
    expect(await page.evaluate(() => (window as any).limsApi.getDataDir())).toBe(path.join(dir, 'normal', 'userData', 'data'));
    await createBasicBill(page, 'Isolation Refuse', '9000000002', ['Complete Blood Count']);
    await expect(resetTransactionData(page)).rejects.toThrow(/Test reset refused/);
    expect(await billCount(page)).toBe(1);
  } finally {
    await closeLims(electronApp);
    await removeTestDir(dir);
  }
});

test('LIMS does not start in test mode without a proper test folder', async () => {
  const dir = makeTestDir();
  try {
    const start = writeNormalStart(dir);
    const plain = path.join(dir, 'plain');
    fs.mkdirSync(plain);
    for (const LIMS_E2E_DIR of ['', plain, path.join(dir, 'missing')]) {
      const run = spawnSync(String(require('electron')), [start], { cwd: projectRoot, env: { ...process.env, LIMS_E2E: '1', LIMS_E2E_DIR }, encoding: 'utf8', timeout: 30_000 });
      expect(run.status, `LIMS_E2E_DIR="${LIMS_E2E_DIR}"`).toBe(1);
      expect(run.stderr).toContain('[e2e] LIMS did not start.');
    }
    // A data folder set to somewhere else (lims-paths.json) is refused before the database is opened.
    const elsewhere = path.join(dir, '..', `${path.basename(dir)}-elsewhere`);
    fs.mkdirSync(path.join(dir, 'userData'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'userData', 'lims-paths.json'), JSON.stringify({ dataDir: elsewhere }));
    const run = spawnSync(String(require('electron')), [start], { cwd: projectRoot, env: { ...process.env, LIMS_E2E: '1', LIMS_E2E_DIR: dir }, encoding: 'utf8', timeout: 30_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('outside the test folder');
    expect(fs.existsSync(elsewhere)).toBe(false);
  } finally {
    await removeTestDir(dir);
  }
});
