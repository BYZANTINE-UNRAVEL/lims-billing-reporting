import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LICENCE_PUBLIC_KEY } from './licence-public-key';
import { machineId, recheckMachineId, useMachineIdCache } from './machine-id';

export type LicenceState = 'unlicensed' | 'active' | 'grace' | 'view_only';
export interface LicenceStatus {
  state: LicenceState; machine_id: string; lab: string; edition: string; issued: string;
  expiry: string | null; days_left: number | null; grace_days_left: number | null; warning: string; problem: string;
}
interface Payload { v: number; lab: string; machines: string[]; issued: string; expiry: string | null; edition: string; }

const DAY = 86400000;
export const WARN_DAYS = 30;
export const GRACE_DAYS = 7;
const PREFIX = 'LIMS-LICENCE-1.';
const fromB64u = (text: string) => Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Channels that work without any licence: the activation screen itself and closing the app. */
const ALWAYS = new Set(['licence:status', 'licence:activate', 'licence:load-file', 'app:set-dirty', 'app:prepare-shutdown', 'app:close-decision']);
/**
 * After the licence has run out these stop, because they add or change lab data. Everything else (looking, printing,
 * exporting, backing up, and signing in, including password recovery) keeps working, so old data stays reachable.
 * Listed by exact name: a new channel that changes data must be added here.
 */
export const WRITE_CHANNELS = new Set([
  'settings:save-all', 'settings:set-one', 'paths:set-data-dir', 'backup:restore', 'backup:import', 'debug:reset-workflow-data',
  'masters:department:save', 'masters:department:delete', 'masters:departments:reorder', 'masters:unit:save',
  'masters:test:set', 'masters:profile:set', 'masters:test:save', 'masters:test:delete', 'masters:tests:reorder', 'masters:specimen:save',
  'masters:profile:save', 'masters:profile:delete', 'masters:profiles:reorder', 'masters:equipment:save', 'masters:equipment:delete',
  'masters:history-chart-group:save', 'masters:history-chart-group:delete', 'masters:history-chart-group:set-active',
  'consultants:save', 'consultants:delete', 'consultants:commission-config:save', 'consultants:item-rates:save',
  'commissions:statement:reset', 'commissions:overrides:apply', 'commissions:statement:settle', 'commissions:status', 'commissions:settle',
  'commissions:groups:save', 'commissions:groups:delete', 'commissions:consultant-groups:save',
  'operations:vendors:save', 'operations:inventory:save', 'operations:purchases:save', 'operations:reagents:save', 'operations:reagents:delete',
  'operations:expenses:save', 'operations:payments:save', 'operations:outsource-vendors:save', 'operations:outsource-rates:save', 'operations:outsource-cases:save',
  'collection:accept-request', 'collection:cancel-accepted-request', 'collection:save', 'collection:dispatch-status', 'collection:vendor-result',
  'collection:reject', 'collection:delete-rejected', 'collection:recollect', 'collection:reopen-approved-report',
  'patients:save', 'patients:drop-unused',
  'billing:create', 'billing:update', 'billing:cancel', 'billing:delete', 'receipts:add', 'receipts:delete',
  'reports:save', 'reports:remove-pending', 'reports:reject', 'reports:reopen-approved-correction', 'reports:request-recheck', 'reports:revert-recheck',
  'reports:quick-cancel', 'reports:quick-delete', 'reports:set-item-history-on-report', 'reports:set-history-pages-on-report', 'reports:set-history-chart-links',
  'quick-reporting-barcode:generate', 'quick-reporting-barcode:reset'
]);
/** A computer clock this far behind the latest time LIMS has seen is treated as set back on purpose. */
const CLOCK_SLACK = 2 * DAY;

/**
 * Offline licence for this computer. A licence is text signed by the vendor; this app only holds the public key,
 * so it can check a licence but nobody can make one from the app. Customer data is never deleted or locked away.
 */
export class LicenceService {
  private payload: Payload | null = null;
  private problem = '';
  private readonly file: string;
  private readonly clockFile: string;
  private cached: { at: number; value: LicenceStatus } | null = null;

  constructor(dir: string, private publicKey: string = LICENCE_PUBLIC_KEY, private now: () => number = () => Date.now()) {
    this.file = path.join(dir, 'licence.lic');
    this.clockFile = path.join(dir, 'licence-clock.dat');
    useMachineIdCache(path.join(dir, 'machine-id.json'));
    this.load();
  }

  /** Confirms the computer's id in the background after start. True when it changed and the licence was checked again. */
  async recheckComputer(): Promise<boolean> {
    const changed = await recheckMachineId();
    if (changed) this.load();
    return changed;
  }

  private load() {
    this.cached = null;
    this.payload = null; this.problem = '';
    let text = '';
    try { text = fs.readFileSync(this.file, 'utf8'); } catch { return; }
    try { this.payload = this.check(text); } catch (err: any) { this.problem = String(err?.message || err); }
  }

  /** Throws a plain-language reason when the licence cannot be used on this computer. */
  check(raw: string): Payload {
    const text = String(raw || '').replace(/\s+/g, '');
    if (!text) throw new Error('Paste the licence text or load the licence file first.');
    const parts = text.startsWith(PREFIX) ? text.slice(PREFIX.length).split('.') : [];
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('This is not a LIMS licence. Copy the whole licence text, from LIMS-LICENCE to the end.');
    let ok = false;
    try { ok = crypto.verify(null, Buffer.from(parts[0]), crypto.createPublicKey(this.publicKey), fromB64u(parts[1])); } catch { ok = false; }
    if (!ok) throw new Error('This licence is not valid. It may have been changed or copied incompletely. Ask your software vendor for a new one.');
    let p: Payload;
    try { p = JSON.parse(fromB64u(parts[0]).toString('utf8')); } catch { throw new Error('This licence could not be read. Ask your software vendor for a new one.'); }
    if (p?.v !== 1 || !Array.isArray(p.machines)) throw new Error('This licence needs a newer version of LIMS.');
    const id = machineId();
    if (!p.machines.map(m => String(m).toUpperCase()).includes(id)) throw new Error(`This licence is for a different computer. Send this computer's Machine ID (${id}) to your software vendor.`);
    return p;
  }

  activate(raw: string): LicenceStatus {
    const text = String(raw || '').replace(/\s+/g, '');
    this.check(text);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, text + '\n');
    this.load();
    return this.status();
  }

  activateFromFile(file: string): LicenceStatus {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 20000) throw new Error('This file is not a LIMS licence.');
    return this.activate(fs.readFileSync(file, 'utf8'));
  }

  /**
   * Latest time this app has ever seen here. Setting the Windows clock back cannot bring an expired licence back:
   * the date used never goes below that time, however far back the clock is set. (If a lab's clock was once set wrongly
   * far ahead, the vendor tells them to delete licence-clock.dat; see the vendor tool's README.)
   */
  private clockNow(): { now: number; behind: boolean } {
    const real = this.now();
    let seen = 0;
    try { seen = Number(fs.readFileSync(this.clockFile, 'utf8')) || 0; } catch { /* first run */ }
    const effective = Math.max(real, seen);
    if (effective > seen + 60000) { try { fs.writeFileSync(this.clockFile, String(effective)); } catch { /* read-only folder */ } }
    return { now: effective, behind: seen - real > CLOCK_SLACK };
  }

  /** Asked on every request, so the answer is kept for a few seconds. */
  status(): LicenceStatus {
    if (this.cached && Math.abs(Date.now() - this.cached.at) < 15000) return this.cached.value;
    const value = this.compute();
    this.cached = { at: Date.now(), value };
    return value;
  }

  private compute(): LicenceStatus {
    let id = '';
    try { id = machineId(); } catch (err: any) { return { state: 'unlicensed', machine_id: '', lab: '', edition: '', issued: '', expiry: null, days_left: null, grace_days_left: null, warning: '', problem: String(err?.message || err) }; }
    const p = this.payload;
    const base = { machine_id: id, lab: p?.lab || '', edition: p?.edition || '', issued: p?.issued || '', expiry: p?.expiry || null };
    if (!p) return { ...base, state: 'unlicensed', days_left: null, grace_days_left: null, warning: '', problem: this.problem };
    if (!p.expiry) return { ...base, state: 'active', days_left: null, grace_days_left: null, warning: '', problem: '' };
    // Valid through the whole expiry day, local time.
    const end = new Date(`${p.expiry}T23:59:59.999`).getTime();
    const clock = this.clockNow();
    const now = clock.now;
    // A date before the licence was issued, or well before a time LIMS has already seen, means the clock was set back.
    const issued = new Date(`${p.issued}T00:00:00`).getTime();
    if (clock.behind || this.now() < issued - CLOCK_SLACK) return { ...base, state: 'view_only', days_left: 0, grace_days_left: 0, problem: '',
      warning: `This computer's date is wrong (it is set to ${new Date(this.now()).toISOString().slice(0, 10)}, earlier than LIMS has already seen). Set the correct date and time in Windows, then restart LIMS. Until then existing data can be seen, printed and backed up, but not changed.` };
    const daysLeft = Math.ceil((end - now) / DAY);
    if (now <= end) {
      const warning = daysLeft <= WARN_DAYS ? `Your LIMS licence ends on ${p.expiry} (${daysLeft <= 1 ? 'today' : `${daysLeft} days left`}). Ask your software vendor for a new licence.` : '';
      return { ...base, state: 'active', days_left: daysLeft, grace_days_left: null, warning, problem: '' };
    }
    const graceLeft = Math.ceil((end + GRACE_DAYS * DAY - now) / DAY);
    if (graceLeft > 0) return { ...base, state: 'grace', days_left: 0, grace_days_left: graceLeft, problem: '',
      warning: `Your LIMS licence ended on ${p.expiry}. LIMS keeps working for ${graceLeft} more day${graceLeft === 1 ? '' : 's'}, then it will only show, print and back up existing data.` };
    return { ...base, state: 'view_only', days_left: 0, grace_days_left: 0, problem: '',
      warning: `Your LIMS licence ended on ${p.expiry}. You can still see, print and back up existing bills and reports, but nothing can be added or changed until a new licence is entered.` };
  }

  /** Called before every request from the screens. Hiding the activation screen is not enough to get past this. */
  guard(channel: string) {
    if (ALWAYS.has(channel)) return;
    const state = this.status().state;
    if (state === 'unlicensed') throw new Error('LIMS is not activated on this computer.');
    if (state === 'view_only' && WRITE_CHANNELS.has(channel)) throw new Error('The LIMS licence has ended. Existing data can be seen, printed and backed up, but not changed. Use "Enter new licence" in the licence notice.');
  }

  /** Analyzer results arrive over the local API, not from the screens. */
  allowsAnalyzer(saving: boolean): boolean {
    const state = this.status().state;
    return state === 'active' || state === 'grace' || (state === 'view_only' && !saving);
  }
}
