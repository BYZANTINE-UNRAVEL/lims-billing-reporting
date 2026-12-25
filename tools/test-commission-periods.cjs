// Default-profile dates and late-paid bills in commission statements, on a throwaway database only.
// Run after `npm run build:electron`: npx electron tools/test-commission-periods.cjs
process.env.TZ = 'Asia/Kolkata';
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lims-comm-'));
process.env.LIMS_E2E = '1';
app.setPath('userData', path.join(ROOT, 'user')); app.setPath('documents', path.join(ROOT, 'documents'));
const fail = e => { console.error('FAILED', e); app.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);

app.whenReady().then(() => {
  const { DatabaseService } = require(path.join(__dirname, '..', 'dist-electron', 'services', 'database.service.js'));
  const db = new DatabaseService(), sql = db.db;
  assert.ok(db.dbPath.startsWith(ROOT), 'uses the throwaway folder');
  db.ensureCommissionSchema();
  const step = name => console.log('ok  ' + name);
  const patient = Number(sql.prepare("INSERT INTO patients(patient_no,name) VALUES('T1','Test Only')").run().lastInsertRowid);
  const doctor = name => Number(sql.prepare('INSERT INTO consultants(name) VALUES(?)').run(name).lastInsertRowid);
  let no = 0;
  const bill = (consultant, date, due = 0, prices = [1000]) => {
    const total = prices.reduce((a, b) => a + b, 0);
    const id = Number(sql.prepare('INSERT INTO bills(bill_no,patient_id,consultant_id,bill_date,subtotal,total,paid,due) VALUES(?,?,?,?,?,?,?,?)').run('T' + ++no, patient, consultant, date + ' 10:00:00', total, total, total - due, due).lastInsertRowid);
    for (const [i, price] of prices.entries()) sql.prepare("INSERT INTO bill_items(bill_id,item_type,item_id,name,price,total,net_amount,commission_rule_source,commission_status) VALUES(?,'TEST',?,?,?,?,?,'Pending statement generation','GENERATED')").run(id, 900001 + i, 'Item ' + i, price, price, price);
    return id;
  };
  const lines = id => sql.prepare('SELECT * FROM bill_items WHERE bill_id=? ORDER BY id').all(id);
  const paid = id => lines(id).map(x => x.commission_amount);
  const pay = id => sql.prepare('UPDATE bills SET paid=total,due=0 WHERE id=?').run(id);
  // Every test uses the doctor's newest profile; a test with no profile earns nothing.
  const profile = (consultant, from, value, close) => {
    const id = addProfile(consultant, from, value, close);
    sql.prepare('DELETE FROM consultant_commission_rules WHERE consultant_id=?').run(consultant);
    for (const item of [900001, 900002]) sql.prepare("INSERT INTO consultant_commission_rules(consultant_id,item_type,item_id,action,commission_profile_id) VALUES(?,'TEST',?,'USE_PROFILE',?)").run(consultant, item, id);
    return id;
  };
  const addProfile = (consultant, from, value, close) => db.saveConsultantCommissionConfig({ consultant_id: consultant, close_profile_id: close, effective_from: from, new_profiles: [{ profile_name: 'P' + value, is_default: true, technique: 'PERCENT_NET', commission_value: value, effective_from: from }] })
    .commission_profiles.find(p => p.profile_name === 'P' + value).id;
  const row = id => sql.prepare('SELECT effective_from f,effective_to t,is_default d FROM consultant_commission_profiles WHERE id=?').get(id);
  const open = (consultant, extra) => db.listCommissionStatementBills({ consultant_id: consultant, from: '2026-05-01', to: '2026-05-31', status: 'ALL', ...extra });

  // Changing the default profile
  const a = doctor('Doctor A');
  const old = profile(a, '2026-05-01', 10), next = profile(a, '2026-05-10', 20, old);
  assert.deepEqual(row(old), { f: '2026-05-01', t: '2026-05-09', d: 1 });
  assert.deepEqual(row(next), { f: '2026-05-10', t: null, d: 1 });
  const byDay = ['2026-05-08', '2026-05-09', '2026-05-10'].map(d => bill(a, d));
  open(a);
  assert.deepEqual(byDay.map(id => paid(id)[0]), [100, 100, 200]);
  step('a new default profile leaves no gap, and earlier bills keep the old rate');

  const again = profile(a, '2026-05-10', 30, next);
  assert.equal(row(next).d, 0); assert.equal(row(again).d, 1);
  assert.equal(db.findInPeriodDefaultProfile(a, '2026-05-10').id, again);
  assert.equal(db.findInPeriodDefaultProfile(a, '2026-05-09').id, old);
  const c = doctor('Doctor C'), late = profile(c, '2026-05-10', 10), early = profile(c, '2026-05-01', 20, late);
  assert.equal(db.findInPeriodDefaultProfile(c, '2026-05-10').id, early);
  step('a profile replaced from its first day or earlier is no longer the default');

  const d = doctor('Doctor D'), jan = profile(d, '2026-01-01', 10), mar = profile(d, '2026-03-01', 20, jan), feb = profile(d, '2026-02-01', 30, mar);
  assert.deepEqual(['2026-01-15', '2026-02-15', '2026-03-15'].map(x => db.findInPeriodDefaultProfile(d, x).id), [jan, feb, feb]);
  step('a backdated default keeps the profile before it for its own dates');

  // Profiles switched off by the earlier version
  const e = doctor('Doctor E');
  const e1 = profile(e, '2026-05-01', 10), e2 = profile(e, '2026-05-10', 20, e1), e3 = profile(e, '2026-05-11', 40, e2), e4 = profile(e, '2026-05-20', 50, e3);
  assert.deepEqual(db.listDefaultProfileRepairs(), [], 'nothing to repair after saves by this version');
  const damage = sql.prepare('UPDATE consultant_commission_profiles SET is_default=0,effective_to=? WHERE id=?');
  damage.run('2026-05-08', e1); damage.run('2026-05-10', e2); damage.run('2026-05-15', e3); // e3: dates the old version never wrote
  const eBills = ['2026-05-08', '2026-05-09', '2026-05-10', '2026-05-20'].map(x => bill(e, x));
  open(e); assert.deepEqual(eBills.map(x => paid(x)[0]), [0, 0, 0, 500], 'the damage: older bills earn nothing');
  const all = () => JSON.stringify([sql.prepare('SELECT * FROM consultant_commission_profiles').all(), sql.prepare('SELECT * FROM bill_items').all()]);
  const untouched = all(), found = db.listDefaultProfileRepairs();
  assert.equal(all(), untouched, 'listing changes nothing');
  assert.deepEqual(found.map(r => [r.id, r.effective_to, r.repaired_to, r.waiting_bills]), [[e1, '2026-05-08', '2026-05-09', 2], [e2, '2026-05-10', '2026-05-10', 1]]);
  assert.throws(() => db.repairDefaultProfiles([e3, e4]), /Select at least one/); assert.equal(all(), untouched);
  const bills = JSON.stringify(sql.prepare('SELECT * FROM bill_items').all());
  assert.deepEqual(db.repairDefaultProfiles([e1]), { repaired: 1 });
  assert.deepEqual([row(e1), row(e2).d], [{ f: '2026-05-01', t: '2026-05-09', d: 1 }, 0], 'only the ticked profile');
  db.repairDefaultProfiles([e2]);
  assert.equal(JSON.stringify(sql.prepare('SELECT * FROM bill_items').all()), bills, 'repair changes no amounts');
  assert.deepEqual(db.listDefaultProfileRepairs(), []);
  assert.deepEqual(open(e).added, { bills: 3, amount: 400 });
  assert.deepEqual(eBills.map(x => paid(x)[0]), [100, 100, 200, 500]);
  step('repair lists only matching profiles, changes only ticked ones, and the missing commission is then added');

  // Bills paid after the statement was made
  const b = doctor('Doctor B'); const first = profile(b, '2026-05-01', 10);
  const done = bill(b, '2026-05-02'), approved = bill(b, '2026-05-03'), held = bill(b, '2026-05-04'), changed = bill(b, '2026-05-05'), zeroed = bill(b, '2026-05-06'), settled = bill(b, '2026-05-07');
  const unpaid = bill(b, '2026-05-08', 400, [1000, 500]), stillDue = bill(b, '2026-05-09', 1);
  assert.equal(open(b).added, null);
  const id = x => lines(x)[0].id;
  db.updateCommissionStatus({ ids: [id(approved)], status: 'APPROVED' });
  db.updateCommissionStatus({ ids: [id(held)], status: 'HELD', reason: 'check' });
  db.applyCommissionOverrides({ items: [{ id: id(changed), commission_amount: 77 }, { id: id(zeroed), commission_amount: 0 }] });
  db.settleCommissionStatement({ ids: [id(settled)] });
  sql.prepare('UPDATE consultant_commission_profiles SET commission_value=50 WHERE id=?').run(first); // the rate changed since
  pay(unpaid);
  const rest = [done, approved, held, changed, zeroed, settled, stillDue], before = JSON.stringify(rest.map(lines));
  assert.equal(open(b, { skipGenerate: true }).added, null);
  assert.deepEqual(paid(unpaid), [0, 0], 'paging and exports never calculate');
  const opened = open(b);
  assert.deepEqual(opened.added, { bills: 1, amount: 750 });
  assert.ok(opened.bills.some(x => x.bill_id === unpaid));
  assert.deepEqual(paid(unpaid), [500, 250]);
  assert.equal(JSON.stringify(rest.map(lines)), before);
  step('a late-paid bill is added; settled, approved, held, changed and unpaid lines are untouched');

  assert.deepEqual(open(b).added, { bills: 0, amount: 0 });
  assert.deepEqual(paid(unpaid), [500, 250]);
  step('opening again adds nothing twice');

  sql.prepare('UPDATE bills SET due=100,paid=total-100 WHERE id=?').run(done); db.ensureCommissionSchema();
  sql.prepare("UPDATE bill_items SET commission_amount=0,commission_rule_source='Awaiting full bill settlement' WHERE bill_id=?").run(done);
  pay(done);
  assert.deepEqual(open(b).added, { bills: 1, amount: 500 });
  step('a bill that became unpaid and was paid again gets its commission back');

  sql.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 });
  console.log('commission period tests passed'); app.exit(0);
}).catch(fail);
