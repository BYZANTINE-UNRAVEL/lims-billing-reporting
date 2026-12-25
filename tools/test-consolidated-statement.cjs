// Consolidated statement PDF on a throwaway database. After `npm run build:electron`: npx electron tools/test-consolidated-statement.cjs
const { app } = require('electron');
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lims-cons-'));
process.env.LIMS_E2E = '1'; app.setPath('userData', path.join(ROOT, 'user')); app.setPath('documents', path.join(ROOT, 'documents'));
const fail = e => { console.error('FAILED', e); app.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
app.whenReady().then(async () => {
  const D = f => require(path.join(__dirname, '..', 'dist-electron', 'services', f));
  const db = new (D('database.service.js').DatabaseService)(), reports = new (D('report.service.js').ReportService)(db), sql = db.db;
  assert.ok(db.dbPath.startsWith(ROOT));
  const patient = sql.prepare("INSERT INTO patients(patient_no,name) VALUES('T1','Test Only')").run().lastInsertRowid;
  const doctor = () => sql.prepare("INSERT INTO consultants(name) VALUES('Doctor Same')").run().lastInsertRowid;
  const a = doctor(), b = doctor(); let n = 0;
  const bill = (c, day, total, paid, status = 'BILLED') => sql.prepare('INSERT INTO bills(bill_no,patient_id,consultant_id,bill_date,subtotal,total,paid,due,status) VALUES(?,?,?,?,?,?,?,?,?)').run('T' + ++n, patient, c, day, total, total, paid, Math.max(0, total - paid), status);
  bill(a, '2026-05-02 23:59:00', 100, 100); bill(a, '2026-05-01 09:00:00', 1000, 600); bill(a, '2026-05-01 18:00:00', 500, 500);
  bill(a, '2026-05-01 19:00:00', 9000, 0, 'CANCELLED'); bill(b, '2026-05-01 10:00:00', 70, 0); bill(null, '2026-05-01 10:00:00', 30, 30);
  const filters = { from: '2026-05-01', to: '2026-05-02' };
  const data = db.billsRegister({ ...filters, all: true }), groups = reports.consolidatedBills(data.rows);
  assert.deepEqual(groups.map(g => [g.day, g.referrer, g.bills, g.total, g.paid, g.due, g.cancelled]).sort((x, y) => y[3] - x[3]), [
    ['2026-05-01', 'Doctor Same', 2, 1500, 1100, 400, 1], ['2026-05-02', 'Doctor Same', 1, 100, 100, 0, 0], ['2026-05-01', 'Doctor Same', 1, 70, 0, 70, 0], ['2026-05-01', 'Walk-in', 1, 30, 30, 0, 0]]);
  for (const k of ['total', 'paid', 'due']) assert.equal(groups.reduce((t, g) => t + g[k], 0), data.shownTotals[k], k + ' matches the Bills page');
  const file = await reports.createConsolidatedStatementPdf(filters);
  const { PDFDocument } = require('pdf-lib');
  assert.equal((await PDFDocument.load(fs.readFileSync(file))).getPageCount(), 1);
  if (process.argv[2] === '--keep') fs.copyFileSync(file, process.argv[3]);
  await assert.rejects(reports.createConsolidatedStatementPdf({ from: '2020-01-01', to: '2020-01-02' }), /no bills/);
  sql.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 });
  console.log('consolidated statement tests passed'); app.exit(0);
}).catch(fail);
