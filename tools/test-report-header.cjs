// The patient details on printed reports: long text wraps inside the page and the header grows so no row is lost.
// After `npm run build:electron`: npx electron tools/test-report-header.cjs   (uses a throwaway database only)
process.env.TZ = 'Asia/Kolkata';
const { app } = require('electron');
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lims-header-'));
process.env.LIMS_E2E = '1'; app.setPath('userData', path.join(ROOT, 'user')); app.setPath('documents', path.join(ROOT, 'documents'));
const fail = e => { console.error('FAILED', e); app.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
app.whenReady().then(async () => {
  const D = f => require(path.join(__dirname, '..', 'dist-electron', 'services', f));
  const db = new (D('database.service.js').DatabaseService)(); assert.ok(db.dbPath.startsWith(ROOT)); db.ensureBillingSchema();
  const reports = new (D('report.service.js').ReportService)(db), base = db.getSettings(), sample = reports.buildReportSettingsPreviewReport;
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), K = 'report.simple.';
  const print = async (doctor, settings = {}, { name = 'Patient One', times = 1, options = {}, keep } = {}) => {
    db.saveSettings({ ...base, ...Object.fromEntries(Object.entries(settings).map(([k, v]) => [K + k, v])) });
    reports.buildReportSettingsPreviewReport = function (mode) {
      const r = sample.call(this, mode), items = r.items;
      return { ...r, patient_name: name, consultant_name: doctor, ref_by: '', referred_by: '', items: Array.from({ length: times }, (_, n) => items.map(i => ({ ...i, id: (i.id || 0) + n * 1000, test_id: i.test_id ? i.test_id + n * 1000 : i.test_id, test_name: i.test_name }))).flat() };
    };
    const out = await reports.createReportSettingsPreviewPdf('profile', false, options), file = typeof out === 'string' ? out : out.path;
    if (keep && process.argv[2]) fs.copyFileSync(file, path.join(process.argv[2], keep + '.pdf'));
    const drawn = fs.readFileSync(file).toString('latin1').split(/stream\r?\n/).map(s => { try { return zlib.inflateSync(Buffer.from(s, 'latin1')).toString('latin1'); } catch { return ''; } }).join('\n');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise, pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), [, , width, height] = page.view;
      const words = (await page.getTextContent()).items.filter(i => i.str.trim()).map(i => ({ text: i.str, x: i.transform[4], right: i.transform[4] + i.width, y: height - i.transform[5] }));
      const lines = new Map(); for (const w of words) lines.set(Math.round(w.y), (lines.get(Math.round(w.y)) || '') + w.text.replace(/\s/g, ''));
      const at = text => [...lines].find(([, line]) => line.includes(text.replace(/\s/g, '')))?.[0];
      pages.push({ width, height, words, at, text: words.map(w => w.text).join('').replace(/\s/g, '') });
    }
    pages.marks = drawn.split('3.77 w').length - 1;
    return pages;
  };
  // pdfmake writes the header after the body, so the patient rows are the words between the address and the footer.
  const headerRows = p => { const from = p.words.findIndex(w => w.text.includes('Adiramapattinam')) + 1; assert.ok(from > 0, 'address found'); return p.words.slice(from).filter(w => w.y < p.height * 0.8); };
  const bodyTop = p => Math.min(...p.words.slice(0, p.words.findIndex(w => w.text.includes('Subramaniyar'))).filter(w => !/^(96|C\/1,?)/.test(w.text)).map(w => w.y));
  const complete = (pages, doctor) => pages.forEach((p, n) => {
    for (const want of ['Gender', 'CollectedOn', 'ReportedOn', doctor.replace(/\s/g, '')]) assert.ok(p.text.includes(want), `page ${n + 1} is missing ${want}`);
    for (const w of p.words) assert.ok(w.right <= p.width && w.x >= 0, `${w.text} runs off page ${n + 1}`);
assert.ok(bodyTop(p) - Math.max(...headerRows(p).map(w => w.y)) > 8, `results start below the header on page ${n + 1}`);
  });
  const LONG = 'Dr. Ramakrishna Prasad Venkatasubramanian, MD (General Medicine), Government Hospital', WORD = 'DrRamakrishnaPrasadVenkatasubramanianGovernmentHospitalAdiramapattinam';

  const self = await print('', {}, { keep: 'self' }), short = await print('Dr. Ramakrishna Prasad'), long = await print(LONG, {}, { keep: 'long' });
  assert.ok(self[0].text.includes('Self')); complete(self, 'Self'); complete(short, 'Dr. Ramakrishna Prasad'); complete(long, LONG);
  const title = p => bodyTop(p[0]);
  assert.equal(title(self), title(short), 'a header that fits stays the height set in the design'); assert.ok(title(long) > title(self));
  console.log('ok  the header keeps its design height, and grows only when its text does not fit');

  const name = 'MUTHUKUMARASWAMYVENKATASUBRAMANIANRAMAKRISHNANPRASAD', narrow = { patientLeftColumnPercent: '35', patientColumnGapPercent: '5', patientRightColumnPercent: '30', patientLeftLabelValueGapMm: '20', patientRightLabelValueGapMm: '25' };
  for (const set of [{}, { patientRightColumnAlignment: 'left' }, { patientRightColumnAlignment: 'center' }, { pageSize: 'A5' }, narrow]) for (const doctor of [LONG, WORD]) complete(await print(doctor, set, { name }), doctor);
  console.log('ok  long names wrap inside the page in every layout, with no row lost');

  const lined = { hrLinesConfig: 'after-patient|2|3.77|#111111|0' };
  for (const doctor of ['', LONG, WORD]) { const p = await print(doctor, lined, { name }); assert.equal(p.marks, p.length, 'the line under the patient details prints on every page'); }
  console.log('ok  the line under the patient details always prints');

  const many = await print(WORD, {}, { name, times: 2, keep: 'pages' }); assert.ok(many.length > 1); complete(many, WORD);
  const few = await print('', {}, { times: 2 }), results = p => p.map(x => x.text).join('').split('Hemoglobin').length; assert.equal(results(many), results(few));
  console.log(`ok  every page of a ${many.length}-page report has the full header, and no result is lost`);

  const plain = await print(WORD, {}, { name, options: { show_header: false } }); assert.ok(!plain[0].text.includes('ReportedOn'));
  assert.equal(plain[0].words[0].y, (await print('', {}, { options: { show_header: false } }))[0].words[0].y);
  console.log('ok  printing without a header is unchanged');
  db.db.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 }); console.log('report header tests passed'); app.exit(0);
}).catch(fail);
