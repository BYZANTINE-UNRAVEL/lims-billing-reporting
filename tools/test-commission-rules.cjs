// Commission amounts, taking back, TDS, void, referrer types and sending tests back, on a throwaway database only.
// After `npm run build:electron`: npx electron tools/test-commission-rules.cjs
process.env.TZ = 'Asia/Kolkata';
const { app } = require('electron');
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lims-rules-'));
process.env.LIMS_E2E = '1'; app.setPath('userData', path.join(ROOT, 'user')); app.setPath('documents', path.join(ROOT, 'documents'));
const fail = e => { console.error('FAILED', e); app.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
app.whenReady().then(async () => {
  const D = f => require(path.join(__dirname, '..', 'dist-electron', 'services', f));
  const db = new (D('database.service.js').DatabaseService)(), sql = db.db;
  assert.ok(db.dbPath.startsWith(ROOT)); db.ensureBillingSchema();
  const step = name => console.log('ok  ' + name), one = (q, ...a) => sql.prepare(q).get(...a);
  const patient = Number(sql.prepare("INSERT INTO patients(patient_no,name) VALUES('T1','Test Only')").run().lastInsertRowid);
  const refer = x => { const name = x.name; db.saveConsultant({ active: 1, ...x }); return one('SELECT id FROM consultants WHERE name=?', name).id; };
  const profile = (c, p) => db.saveConsultantCommissionConfig({ consultant_id: c, effective_from: '2026-05-01', new_profiles: [{ temp_id: 'p', profile_name: p.technique + (p.name || ''), is_default: true, effective_from: '2026-05-01', ...p }] });
  const assign = (c, ...ids) => db.saveConsultantCommissionConfig({ consultant_id: c, commission_rules: ids.map(id => ({ item_type: 'TEST', item_id: id, commission_profile_id: one('SELECT MAX(id) id FROM consultant_commission_profiles WHERE consultant_id=? AND active=1', c).id })) });
  const calc = (c, items, bill = {}) => db.prepareBillPayload({ consultant_id: c, bill_date: '2026-05-05', computeCommission: true, items, ...bill }).preparedItems;
  const amounts = (...a) => calc(...a).map(i => i.commission_amount);
  const line = (id, price, quantity = 1, discount_value = 0) => ({ item_type: 'TEST', item_id: id, name: 'T' + id, price, quantity, discount_type: 'VALUE', discount_value });
  const lines = [line(900001, 100, 2, 20), line(900002, 300, 1, 0)], off = { discount_type: 'VALUE', discount_value: 48 }; // nets 180 and 300, bill discount 18 and 30
  let n = 0;
  const pay = (p, items = lines, bill = off) => { const c = refer({ name: 'Doctor ' + ++n }); profile(c, p); assert.deepEqual(amounts(c, items, bill), items.map(() => 0), 'no profile assigned'); assign(c, 900001, 900002); return amounts(c, items, bill); };
  assert.deepEqual(pay({ technique: 'PERCENT_NET', commission_value: 10 }), [16.2, 27]);
  assert.deepEqual(pay({ technique: 'PERCENT_NET_NO_BILL', commission_value: 10 }), [18, 30]);
  assert.deepEqual(pay({ technique: 'PERCENT_GROSS', commission_value: 10 }), [20, 30]);
  assert.deepEqual(pay({ technique: 'FIXED_PER_QTY', commission_value: 10 }), [20, 10]);
  assert.deepEqual(pay({ technique: 'PERCENT_BILL_BEFORE', commission_value: 10 }), [20, 30]);
  assert.deepEqual(pay({ technique: 'FIXED_BILL', commission_value: 50 }), [18.75, 31.25]);
  assert.deepEqual(pay({ technique: 'CUSTOM_FORMULA', formula_expression: 'SELLING_PRICE*QUANTITY/10' }), [20, 30]);
  step('each calculation method');

  const own = refer({ name: 'Own rates' }); profile(own, { technique: 'PERCENT_NET', commission_value: 10 }); assign(own, 900001, 900002);
  db.saveConsultantItemRates({ consultant_id: own, rates: [], commissions: [{ item_type: 'TEST', item_id: 900001, type: 'PERCENT', value: 50 }, { item_type: 'TEST', item_id: 900002, type: 'AMOUNT', value: 7 }] });
  assert.deepEqual(amounts(own, lines, off), [90, 7]);
  assign(own, 900001, 900002);
  assert.deepEqual(amounts(own, lines, off), [90, 7], 'kept when the profile screen is saved');
  db.saveConsultantItemRates({ consultant_id: own, rates: [] }); assert.deepEqual(amounts(own, lines, off), [90, 7], 'kept when only rates are sent');
  assert.throws(() => db.saveConsultantItemRates({ consultant_id: own, rates: [], commissions: [{ item_type: 'TEST', item_id: 1, type: 'PERCENT', value: 101 }] }), /over 100/);
  db.saveConsultantItemRates({ consultant_id: own, rates: [], commissions: [] }); assert.deepEqual(amounts(own, lines, off), [16.2, 27]);
  step('commission set for single tests');

  const two = refer({ name: 'Two plans' }); profile(two, { technique: 'PERCENT_BILL', commission_value: 10, name: 'a' });
  const other = db.saveConsultantCommissionConfig({ consultant_id: two, effective_from: '2026-05-01', new_profiles: [{ temp_id: 'x', profile_name: 'Fixed', technique: 'FIXED_BILL', commission_value: 40, effective_from: '2026-05-01' }], commission_rules: [{ item_type: 'TEST', item_id: 900001, commission_profile_id: one('SELECT MAX(id) id FROM consultant_commission_profiles WHERE consultant_id=?', two).id }, { item_type: 'TEST', item_id: 900002, profile_temp_id: 'x' }] });
  assert.ok(other); assert.deepEqual(amounts(two, lines, off), [16.2, 40]);
  step('two per-bill plans on one bill');

  // A rate change: older bills keep the old rate, even when the old profile is removed from the list
  const dated = refer({ name: 'Dated' }), on = d => amounts(dated, [line(900001, 100)], { bill_date: d });
  profile(dated, { technique: 'PERCENT_NET', commission_value: 10 }); assign(dated, 900001);
  const firstPlan = one('SELECT MAX(id) id FROM consultant_commission_profiles WHERE consultant_id=?', dated).id;
  const change = (value, from, remove) => db.saveConsultantCommissionConfig({ consultant_id: dated, remove_profile_ids: remove, new_profiles: [{ temp_id: 'n', profile_name: 'P' + value, technique: 'PERCENT_NET', commission_value: value, effective_from: from }], commission_rules: [{ item_type: 'TEST', item_id: 900001, profile_temp_id: 'n' }] });
  change(20, '2026-05-10', [firstPlan]); change(30, '2026-05-20');
  assert.deepEqual(['2026-04-30', '2026-05-09', '2026-05-10', '2026-05-19', '2026-05-20'].map(d => on(d)[0]), [0, 10, 20, 20, 30]);
  assert.ok(!db.getConsultant(dated).commission_profiles.some(p => p.active && p.id === firstPlan));
  db.saveConsultantCommissionConfig({ consultant_id: dated, commission_rules: [] }); assert.deepEqual(on('2026-05-09'), [0], 'unassigned earns nothing');
  step('a test with no profile earns nothing, and older bills keep the rate of their date');

  // Hospitals, their doctors and labs
  const hospital = refer({ name: 'City Hospital', kind: 'INSTITUTION', commission_model: 'DOCTOR' }), lab = refer({ name: 'Other Lab', kind: 'LABORATORY' });
  const doctor = refer({ name: 'Dr Ward', kind: 'CONSULTANT', hospital_id: hospital });
  const year = db.nowIst().slice(0, 4);
  assert.deepEqual([hospital, lab].map(id => one('SELECT code FROM consultants WHERE id=?', id).code), [`INS-${year}-0001`, `LAB-${year}-0001`]);
  assert.equal(db.getConsultant(doctor).clinic, 'City Hospital');
  assert.deepEqual(db.searchConsultants({ hospital_id: hospital }).rows.map(r => r.id), [doctor]);
  assert.deepEqual(db.searchConsultants({ kind: 'LABORATORY' }).rows.map(r => r.id), [lab]);
  profile(hospital, { technique: 'PERCENT_NET', commission_value: 10 }); profile(doctor, { technique: 'PERCENT_NET', commission_value: 25 });
  const test = (name, price) => Number(sql.prepare('INSERT INTO tests(name,price) VALUES(?,?)').run(name, price).lastInsertRowid), T = test('Sample test', 200), U = test('Second test', 100);
  assign(hospital, T, U); assign(doctor, T, U);
  db.saveConsultantItemRates({ consultant_id: hospital, rates: [{ item_type: 'TEST', item_id: T, selling_rate: 150 }] });
  let seq = 0;
  const newBill = (c, d, extra = {}) => db.createBill({ patient: { name: 'Patient ' + ++seq, gender: 'Male', age: '30' }, consultant_id: c, doctor_id: d, bill_date: '2026-05-05 10:00', items: [{ item_type: 'TEST', item_id: T, name: 'Sample test', price: 200, quantity: 1 }], ...extra });
  const settleAll = id => sql.prepare('UPDATE bills SET paid=total,due=0 WHERE id=?').run(id);
  const open = c => db.listCommissionStatementBills({ consultant_id: c, from: '2026-05-01', to: '2026-05-31', status: 'ALL' });
  const viaDoctor = newBill(hospital, doctor), nobody = newBill(hospital, null); [viaDoctor, nobody].forEach(b => settleAll(b.id));
  assert.equal(viaDoctor.total, 150, "the hospital's price"); assert.equal(viaDoctor.doctor_name, 'Dr Ward');
  assert.deepEqual(open(doctor).bills.map(b => [b.bill_id, b.commission_total, b.consultant_name]), [[viaDoctor.id, 37.5, 'Dr Ward']]);
  assert.equal(open(hospital).bills.length, 0);
  db.saveConsultant({ id: hospital, name: 'City Hospital', active: 1, commission_model: 'HOSPITAL' });
  const later = newBill(hospital, doctor); settleAll(later.id);
  assert.deepEqual(open(hospital).bills.map(b => [b.bill_id, b.commission_total]), [[later.id, 15]]);
  assert.equal(open(doctor).bills.length, 1, 'earlier bills keep who earned');
  assert.equal(db.deleteConsultant(doctor).action, 'archived');
  step('a hospital bill uses its price, and pays the hospital or its doctor');

  // Payments
  const payee = refer({ name: 'Payee' }); profile(payee, { technique: 'PERCENT_NET', commission_value: 50 }); assign(payee, T, U);
  const [b1, b2, b3] = [1, 2, 3].map(() => { const b = newBill(payee, null); settleAll(b.id); return b.id; });
  open(payee);
  const item = id => one('SELECT * FROM bill_items WHERE bill_id=?', id), adj = () => sql.prepare('SELECT amount,remaining,status FROM commission_adjustments ORDER BY id').all();
  const s1 = db.settleCommissionStatement({ ids: [item(b1).id], tds_percent: 10 });
  assert.deepEqual([s1.gross, s1.adjustment, s1.tds, s1.amount], [100, 0, 10, 90]);
  const edit = { id: b1, patient: { ...one('SELECT * FROM patients WHERE id=(SELECT patient_id FROM bills WHERE id=?)', b1) }, items: [{ item_type: 'TEST', item_id: T, name: 'Sample test', price: 200, quantity: 1 }] };
  sql.prepare('DELETE FROM report_items WHERE report_id IN (SELECT id FROM reports WHERE bill_id=?)').run(b1); // no lab work yet, so only the payment stops the change
  assert.throws(() => db.updateBill({ ...edit, consultant_id: lab }), /already paid/);
  db.cancelBill(b1, { refund_amount: 200, reason: 'Wrong patient' });
  assert.equal(item(b1).commission_status, 'REVERSAL_PENDING'); assert.deepEqual(adj(), [{ amount: 100, remaining: 100, status: 'OPEN' }]);
  db.applyCommissionOverrides({ items: [{ id: item(b2).id, commission_amount: 60 }] });
  assert.equal(open(payee).period.to_take_back, 100);
  const s2 = db.settleCommissionStatement({ ids: [item(b2).id], tds_percent: 10 });
  assert.deepEqual([s2.gross, s2.adjustment, s2.tds, s2.amount], [60, 60, 0, 0]);
  const s3 = db.settleCommissionStatement({ ids: [item(b3).id], tds_percent: 10 });
  assert.deepEqual([s3.gross, s3.adjustment, s3.tds, s3.amount], [100, 40, 6, 54]); assert.deepEqual(adj(), [{ amount: 100, remaining: 0, status: 'CLOSED' }]);
  step('paid commission of a cancelled bill comes off the next payments, then TDS');
  const { ReportService } = D('report.service.js'), pdf = await new ReportService(db).createCommissionSettlementPdf(s3.settlementId);
  assert.ok(fs.statSync(pdf).size > 5000); if (process.argv[2] === '--keep') fs.copyFileSync(pdf, process.argv[3]);

  assert.throws(() => db.voidCommissionSettlement(s3.settlementId, {}), /reason/);
  assert.throws(() => db.voidCommissionSettlement(s1.settlementId, { reason: 'x' }), /already took back/);
  db.voidCommissionSettlement(s3.settlementId, { reason: 'Wrong amount' });
  assert.deepEqual(adj(), [{ amount: 100, remaining: 40, status: 'OPEN' }]); assert.equal(item(b3).commission_status, 'APPROVED');
  assert.throws(() => db.voidCommissionSettlement(s3.settlementId, { reason: 'again' }), /already void/);
  db.voidCommissionSettlement(s2.settlementId, { reason: 'x' }); db.voidCommissionSettlement(s1.settlementId, { reason: 'x' });
  assert.deepEqual(adj(), [{ amount: 100, remaining: 0, status: 'DROPPED' }]);
  assert.deepEqual([item(b1).commission_status, item(b1).commission_amount], ['CANCELLED', 0]);
  assert.equal(db.settleCommissionStatement({ ids: [item(b3).id] }).amount, 100);
  step('voiding a payment puts everything back');

  // Sending back only some tests
  const rb = newBill(null, null, { items: [T, U].map(id => ({ item_type: 'TEST', item_id: id, name: 'T' + id, price: 100, quantity: 1 })) });
  const report = one('SELECT id FROM reports WHERE bill_id=?', rb.id).id;
  sql.prepare("UPDATE reports SET report_scope='COLLECTION' WHERE id=?").run(report); // as after the samples are collected
  const items = () => sql.prepare('SELECT id,result_value,result_status,sent_back_reason FROM report_items WHERE report_id=? AND test_id IS NOT NULL ORDER BY id').all(report);
  db.ensureColumn('report_items', 'sent_back_reason', "TEXT NOT NULL DEFAULT ''");
  const enter = () => sql.prepare("UPDATE report_items SET result_value='5',result_status='ENTERED',collection_status='COLLECTED' WHERE report_id=? AND test_id IS NOT NULL").run(report);
  enter(); const [x, y] = items();
  assert.throws(() => db.rejectReport(report, { reason: 'r', report_item_ids: [] }), /Tick at least one/);
  db.rejectReport(report, { mode: 'ENTRY', reason: 'Repeat to confirm', report_item_ids: [x.id] });
  assert.deepEqual(items().map(i => [i.result_value, i.result_status, i.sent_back_reason]), [['', 'PENDING', 'Repeat to confirm'], ['5', 'ENTERED', '']]);
  assert.ok(db.getReport(report).items.some(i => i.sent_back_reason === 'Repeat to confirm'));
  enter(); db.rejectReport(report, { mode: 'RECOLLECTION', reason: 'Clotted', report_item_ids: [y.id] });
  assert.deepEqual(items().map(i => [i.result_value, i.result_status]), [['5', 'ENTERED'], ['', 'PENDING']]);
  enter(); db.rejectReport(report, { mode: 'ENTRY', reason: 'All' }); assert.ok(items().every(i => i.result_value === ''));
  step('sending back only the ticked tests');

  // The printed report
  const { ReportService: Printer } = D('report.service.js'), printer = new Printer(db), seen = [], text = printer.safeText;
  printer.safeText = function (v, d) { const out = text.call(this, v, d); seen.push(out); return out; };
  enter(); sql.prepare("UPDATE report_items SET result_status='APPROVED' WHERE report_id=?").run(report); sql.prepare("UPDATE reports SET status='APPROVED' WHERE id=?").run(report);
  const printed = await printer.createReportPdf(report); assert.ok(seen.includes('Self'), 'a walk-in prints Self');
  if (process.argv[2] === '--keep') fs.copyFileSync(typeof printed === 'string' ? printed : printed.path, process.argv[4]);
  step('a walk-in prints as Self on the report');

  sql.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 });
  console.log('commission rule tests passed'); app.exit(0);
}).catch(fail);
