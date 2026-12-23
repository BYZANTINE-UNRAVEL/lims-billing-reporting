// Licence rules, checked with a throwaway key pair and folder (the vendor's real private key is never needed here).
const assert = require('node:assert/strict');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ME = 'AAAAA-BBBBB-CCCCC-DDDDD', OTHER = 'ZZZZZ-YYYYY-XXXXX-WWWWW';
process.env.LIMS_E2E = '1'; process.env.LIMS_E2E_MACHINE = ME;
const { LicenceService, WRITE_CHANNELS } = require('../dist-electron/services/licence.service.js');
const { formatMachineId } = require('../dist-electron/services/machine-id.js');

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const keys = crypto.generateKeyPairSync('ed25519'), otherKeys = crypto.generateKeyPairSync('ed25519');
const pub = keys.publicKey.export({ type: 'spki', format: 'pem' });
const issue = (over = {}, key = keys.privateKey) => {
  const body = b64u(JSON.stringify({ v: 1, lab: 'Test Lab', machines: [ME], issued: '2026-01-01', expiry: null, edition: 'Standard', ...over }));
  return `LIMS-LICENCE-1.${body}.${b64u(crypto.sign(null, Buffer.from(body), key))}`;
};
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lims-lic-'));
const at = iso => () => new Date(iso).getTime();
const svc = (d, now) => new LicenceService(d, pub, now);

assert.match(formatMachineId(crypto.createHash('sha256').update('x').digest()), /^[A-Z2-7]{5}(-[A-Z2-7]{5}){3}$/);

// No licence: activation only.
let d = dir(), s = svc(d);
assert.equal(s.status().state, 'unlicensed'); assert.equal(s.status().machine_id, ME);
assert.throws(() => s.guard('billing:list'), /not activated/); assert.throws(() => s.guard('auth:status'), /not activated/);
for (const ch of ['licence:status', 'licence:activate', 'app:close-decision', 'app:prepare-shutdown']) s.guard(ch);
assert.equal(s.allowsAnalyzer(false), false); assert.equal(s.allowsAnalyzer(true), false);

// Refused licences leave the computer unlicensed.
assert.throws(() => s.activate(issue({ machines: [OTHER] })), /different computer/);
const good = issue();
const [head, body, sig] = good.split('.');
const edited = `${head}.${b64u(JSON.stringify({ v: 1, lab: 'Test Lab', machines: [ME], issued: '2026-01-01', expiry: null, edition: 'Pro' }))}.${sig}`;
assert.throws(() => s.activate(edited), /not valid/);
assert.throws(() => s.activate(issue({ machines: [OTHER] }).split('.').slice(0, 2).join('.') + '.' + sig), /not valid/);
assert.throws(() => s.activate(issue({}, otherKeys.privateKey)), /not valid/);
assert.throws(() => s.activate('hello'), /not a LIMS licence/); assert.throws(() => s.activate(''), /Paste/);
assert.throws(() => s.activate(good.slice(0, -6)), /not valid/);
assert.equal(svc(d).status().state, 'unlicensed');

// Valid licence unlocks and survives a restart; pasted with line breaks and spaces is fine.
assert.equal(s.activate(good.replace(/(.{40})/g, '$1\n  ')).state, 'active');
s.guard('billing:create'); assert.equal(svc(d).status().state, 'active'); assert.equal(svc(d).status().lab, 'Test Lab');
assert.equal(svc(d).allowsAnalyzer(true), true);
// A licence file edited on disk, or copied from another computer, stops working.
fs.writeFileSync(path.join(d, 'licence.lic'), edited); assert.equal(svc(d).status().state, 'unlicensed');
fs.writeFileSync(path.join(d, 'licence.lic'), issue({ machines: [OTHER] })); assert.match(svc(d).status().problem, /different computer/);
// One licence for several computers.
assert.equal(svc(dir()).activate(issue({ machines: [OTHER, ME.toLowerCase()] })).state, 'active');

// Expiry: warning from 30 days before, 7 days of full use after, then view / print / back up only.
d = dir(); const lic = issue({ expiry: '2026-06-30' });
svc(d, at('2026-05-01T10:00:00')).activate(lic);
let st = svc(d, at('2026-05-01T10:00:00')).status(); assert.equal(st.state, 'active'); assert.equal(st.warning, '');
st = svc(d, at('2026-06-10T10:00:00')).status(); assert.equal(st.state, 'active'); assert.match(st.warning, /21 days left/);
st = svc(d, at('2026-06-30T22:00:00')).status(); assert.equal(st.state, 'active');
st = svc(d, at('2026-07-03T10:00:00')).status(); assert.equal(st.state, 'grace'); assert.equal(st.grace_days_left, 5);
svc(d, at('2026-07-03T10:00:00')).guard('billing:create');
s = svc(d, at('2026-07-08T10:00:00')); assert.equal(s.status().state, 'view_only');
for (const ch of ['billing:list', 'billing:get', 'reports:get', 'reports:pdf', 'reports:approved-print', 'reports:print', 'billing:pdf', 'billing:register:export', 'backup:create', 'backup:list', 'auth:status', 'auth:login', 'settings:get-all', 'patients:history', 'licence:activate',
  // Read-only screens whose names look like changes, and the ways back into a locked sign-in.
  'collection:accepted-pending', 'commissions:settlements', 'commissions:settlement:get', 'commissions:settlement:pdf', 'commissions:settlement:excel',
  'auth:recover', 'auth:change-password', 'auth:user:reset-password', 'auth:user:save', 'analyzer-api:status', 'analyzer-api:restart']) s.guard(ch);
for (const ch of ['billing:create', 'billing:update', 'billing:cancel', 'receipts:add', 'reports:save', 'reports:quick-cancel', 'reports:request-recheck', 'collection:save', 'collection:accept-request', 'patients:save', 'masters:test:save', 'masters:tests:reorder', 'settings:save-all', 'settings:set-one', 'backup:restore', 'paths:set-data-dir', 'commissions:status', 'commissions:settle', 'quick-reporting-barcode:generate', 'debug:reset-workflow-data'])
  assert.throws(() => s.guard(ch), /licence has ended/, ch);
// Every listed data-changing channel is a real one (a typo would silently leave it open).
const registered = new Set([...fs.readFileSync(path.join(__dirname, '..', 'electron-main', 'main.ts'), 'utf8').matchAll(/safeIpcHandle\('([^']+)'/g)].map(m => m[1]));
for (const ch of WRITE_CHANNELS) assert.ok(registered.has(ch), `not a channel: ${ch}`);
assert.equal(s.allowsAnalyzer(false), true); assert.equal(s.allowsAnalyzer(true), false);

// Setting the Windows clock back does not bring the licence back, by a little or by years.
st = svc(d, at('2026-06-01T10:00:00')).status(); assert.equal(st.state, 'view_only'); assert.match(st.warning, /date is wrong/);
assert.equal(svc(d, at('2024-01-01T10:00:00')).status().state, 'view_only');
// A new licence does, once the clock is right.
assert.equal(svc(d, at('2026-07-08T10:00:00')).activate(issue({ expiry: '2027-06-30' })).state, 'active');
// The case found in review: expired, then the clock set back more than 400 days.
d = dir(); svc(d, at('2027-03-01T10:00:00')).activate(issue({ expiry: '2026-12-31' }));
assert.equal(svc(d, at('2027-03-01T10:00:00')).status().state, 'view_only');
assert.equal(svc(d, at('2025-06-01T10:00:00')).status().state, 'view_only');
// Even with licence-clock.dat deleted, a date before the licence was issued is refused.
fs.unlinkSync(path.join(d, 'licence-clock.dat'));
assert.equal(svc(d, at('2025-06-01T10:00:00')).status().state, 'view_only');
// A clock a day or two behind (time zones, a slow battery) is not treated as tampering.
d = dir(); svc(d, at('2026-05-10T10:00:00')).activate(issue({ expiry: '2026-12-31' }));
assert.equal(svc(d, at('2026-05-09T10:00:00')).status().state, 'active');
// A clock that was once wrongly far ahead: the vendor has the lab delete licence-clock.dat.
d = dir(); svc(d, at('2031-01-01T00:00:00')).activate(issue({ expiry: '2026-12-31' }));
assert.equal(svc(d, at('2026-06-01T00:00:00')).status().state, 'view_only');
fs.unlinkSync(path.join(d, 'licence-clock.dat'));
assert.equal(svc(d, at('2026-06-01T00:00:00')).status().state, 'active');

// The test Machine ID is refused inside Electron unless running unpackaged (checked by reading the code path).
assert.match(fs.readFileSync(path.join(__dirname, '..', 'electron-main', 'services', 'machine-id.ts'), 'utf8'), /isPackaged === false/);
console.log('licence tests passed');
