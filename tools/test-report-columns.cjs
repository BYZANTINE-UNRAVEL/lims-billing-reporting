// Columns and headings of the printed result table: shared and blank headings, and no empty Reference column.
// After `npm run build:electron`: npx electron tools/test-report-columns.cjs   (uses a throwaway database only)
process.env.TZ = 'Asia/Kolkata';
const { app } = require('electron');
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lims-columns-'));
process.env.LIMS_E2E = '1'; app.setPath('userData', path.join(ROOT, 'user')); app.setPath('documents', path.join(ROOT, 'documents'));
const fail = e => { console.error('FAILED', e); app.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
app.whenReady().then(async () => {
  const D = f => require(path.join(__dirname, '..', 'dist-electron', 'services', f));
  const db = new (D('database.service.js').DatabaseService)(); assert.ok(db.dbPath.startsWith(ROOT)); db.ensureBillingSchema();
  const reports = new (D('report.service.js').ReportService)(db), base = db.getSettings(), sample = reports.buildReportSettingsPreviewReport;
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), K = 'report.simple.';
  // Short headings, so that a narrow column does not break them.
  const HEADS = { tableTestSpecimenLabel: 'Qt', tableTestLabel: 'Qt', tableSpecimenLabel: 'Qs', tableResultFlagLabel: 'Qr', tableResultLabel: 'Qr', tableFlagLabel: 'Qg', tableUnitLabel: 'Qu', tableReferenceLabel: 'Qf', tableReferenceMethodLabel: 'Qf', tableMethodLabel: 'Qm' };
  /** Prints the sample report; `change` edits its tests. Returns every page's words with their places. */
  const print = async (settings = {}, change = i => i, keep = '') => {
    db.saveSettings({ ...base, ...Object.fromEntries(Object.entries({ ...HEADS, ...settings }).map(([k, v]) => [K + k, v])) });
    reports.buildReportSettingsPreviewReport = function (mode) { const r = sample.call(this, mode); return { ...r, items: r.items.map((i, n) => i.test_id ? change({ ...i }, n) : i) }; };
    const out = await reports.createReportSettingsPreviewPdf('profile', false, {}), file = typeof out === 'string' ? out : out.path;
    if (keep && process.argv[2]) fs.copyFileSync(file, path.join(process.argv[2], keep + '.pdf'));
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise, words = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), [, , width, height] = page.view;
      for (const i of (await page.getTextContent()).items) if (i.str.trim()) { assert.ok(i.transform[4] >= 0 && i.transform[4] + i.width <= width, `${i.str} runs off the page`); words.push({ text: i.str, x: i.transform[4], y: height - i.transform[5], page: n }); }
    }
    return { words, has: t => words.some(w => w.text.includes(t)), count: t => words.filter(w => w.text.includes(t)).length, find: t => words.find(w => w.text.includes(t)), all: words.map(w => w.text).join('').replace(/\s/g, '') };
  };
  const bare = i => ({ ...i, unit: '', normal_range: '', reference_text: '', reference_range: '', reference_ranges: [], male_reference_text: '', female_reference_text: '', lower_limit: null, upper_limit: null, method: '', method_name: '', reference_method: '', flag_status: '' });
  const split = { specimenPlacement: 'separate-column', tableShowFlagColumn: 'true', tableColumnArrangement: 'test,specimen,result,flag,unit,reference_method' };

  const normal = await print({}, undefined, 'normal'); assert.ok(normal.has('Qt') && normal.has('Qr') && normal.has('Qf'));
  const apart = await print(split, undefined, 'apart'); for (const h of ['Qt', 'Qs', 'Qr', 'Qg']) assert.ok(apart.has(h), h);
  console.log('ok  every column prints its own heading by default');

  const joined = await print({ ...split, tableHeadingJoin: 'specimen,flag' }, undefined, 'joined');
  assert.ok(!joined.has('Qs') && !joined.has('Qg')); assert.ok(joined.has('Qt') && joined.has('Qr'));
  for (const h of ['Qu', 'Qf']) if (apart.has(h)) assert.equal(Math.round(joined.find(h).x), Math.round(apart.find(h).x), h + ' keeps its place');
  assert.equal(joined.all.replace(/Q[a-z]/g, ''), apart.all.replace(/Q[a-z]/g, ''), 'the results are the same');
  const three = await print({ ...split, tableHeadingJoin: 'result,flag' }); assert.ok(three.has('Qs') && !three.has('Qr') && !three.has('Qg'));
  console.log('ok  separate columns share the heading of the column before them, and stay separate');

  const one = await print({ tableResultFlagLabel: '__blank__' }); assert.ok(!one.has('Qr') && one.has('Qt'));
  const none = await print(Object.fromEntries(Object.keys(HEADS).map(k => [k, '__blank__'])), undefined, 'none');
  assert.ok(!/Q[a-z]/.test(none.all)); const first = 'Hemoglobin'; assert.ok(none.find(first).y < normal.find(first).y - 5, 'the heading row takes no space');
  assert.equal(none.all, normal.all.replace(/Q[a-z]/g, ''));
  console.log('ok  one heading can be blank; with none at all the heading row is not printed');

  const plain = await print({}, bare, 'plain'); assert.ok(!plain.has('Qf') && plain.has('Qt') && plain.has('Qr') && plain.has(first));
  assert.ok(plain.find('Qr').x > normal.find('Qr').x, 'the other columns use the space');
  let lone = -1; await print({}, (i, n) => { if (lone < 0) lone = n; return i; });
  const unit = await print({}, (i, n) => ({ ...bare(i), unit: n === lone ? 'zzz' : '' })); assert.ok(unit.has('Qf') && unit.has('zzz'), 'a unit keeps the column');
  assert.ok((await print({ ...split }, bare)).has('Qg'));
  const both = await print({ ...split, tableHeadingJoin: 'specimen,flag' }, bare); assert.ok(!both.has('Qf') && !both.has('Qg'));
  console.log('ok  Reference is left out when no test has a reference or a unit, and kept when one has a unit');
  db.db.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 }); console.log('report column tests passed'); app.exit(0);
}).catch(fail);
