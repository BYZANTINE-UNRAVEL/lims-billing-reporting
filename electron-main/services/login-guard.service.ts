import type { DatabaseService } from './database.service';
import type { AuthService, SessionUser } from './auth.service';
import type { HistoryService, Ref } from './history.service';
import { PUBLIC_CHANNELS, Need, channelNeed, isSecretSettingKey, permissionLabel, settingNeed } from './auth-permissions';
import { actorContext } from './actor-context';

interface Plan { refs?: Ref[]; bills?: number[]; creates?: string[]; verb?: string; note?: string; }

/** What each saving channel can change. Channels not listed here leave no history row. */
type PlanFn = (args: any[], h: HistoryService) => Plan;
const num = (x: any) => Number(x) || 0;
const master = (type: string): PlanFn => ([x]) => ({ refs: [{ type, id: num(x?.id) }], creates: num(x?.id) ? [] : [type], verb: 'Edited' });
const removed = (type: string): PlanFn => ([id]) => ({ refs: [{ type, id: num(id) }], verb: 'Deactivated' });
const onReport = (verb: string, note: (args: any[]) => any = () => ''): PlanFn => (args, h) => {
  const x = args[0];
  const id = typeof x === 'object' && x ? num(x.reportId || x.report_id || x.id) : num(x);
  return { bills: h.billsOfReport(id), creates: ['report', 'quick_report'], verb, note: note(args) };
};
const onCollection = (verb: string, note: (args: any[]) => any = () => ''): PlanFn => (args, h) =>
  ({ bills: h.billsOfCollection(num(args[0])), creates: ['report'], verb, note: note(args) });
const reasonOf = (x: any) => (x && typeof x === 'object' ? x.reason || x.remarks || '' : x || '');

const PLANS: Record<string, PlanFn> = {
  'billing:create': ([x]) => ({ refs: [{ type: 'patient', id: num(x?.patient?.id) }], creates: ['bill', 'patient', 'report'], verb: 'Edited' }),
  'billing:update': ([x]) => ({ refs: [{ type: 'bill', id: num(x?.id) }, { type: 'patient', id: num(x?.patient?.id) }], creates: ['patient', 'report'], verb: 'Edited' }),
  'billing:cancel': ([id]) => ({ refs: [{ type: 'bill', id: num(id) }], bills: [num(id)], verb: 'Cancelled' }),
  'billing:delete': ([id]) => ({ refs: [{ type: 'bill', id: num(id) }], bills: [num(id)] }),
  'receipts:add': ([id]) => ({ refs: [{ type: 'bill', id: num(id) }], verb: 'Payment taken' }),
  'receipts:delete': ([id]) => ({ refs: [{ type: 'bill', id: num(id) }], verb: 'Receipt deleted' }),
  'patients:save': master('patient'),

  'reports:save': onReport('save-report', ([x]) => x?.correction_reason || x?.correction_remarks),
  'reports:remove-pending': onReport('Removed from pending', ([, x]) => reasonOf(x)),
  'reports:reject': onReport('Sent back', ([, x]) => reasonOf(x)),
  'reports:reopen-approved-correction': onReport('Reopened', ([, x]) => reasonOf(x)),
  'reports:request-recheck': onReport('Recheck requested', ([x]) => reasonOf(x)),
  'reports:revert-recheck': onReport('Recheck withdrawn', ([x]) => reasonOf(x)),
  'reports:quick-cancel': onReport('Cancelled', ([, x]) => reasonOf(x)),
  'reports:quick-delete': onReport('Cancelled', ([, x]) => reasonOf(x)),
  'reports:set-item-history-on-report': onReport('Edited'),
  'reports:set-history-pages-on-report': onReport('Edited'),
  'reports:set-history-chart-links': onReport('Edited'),

  'collection:save': ([x]) => ({ bills: [num(x?.bill_id)], creates: ['report'], verb: 'Sample collected' }),
  'collection:vendor-result': onCollection('Outsource result received'),
  'collection:reject': onCollection('Sample rejected', ([, x]) => reasonOf(x)),
  'collection:delete-rejected': onCollection('Rejected sample removed'),
  'collection:recollect': onCollection('Recollection requested'),
  'collection:reopen-approved-report': ([ref, reason], h) => ({
    bills: [...h.billsOfReport(num(ref?.report_id || ref?.reportId || (typeof ref === 'object' ? 0 : ref))), ...h.billsOfCollection(num(ref?.collection_id || ref?.collectionId))],
    creates: ['report'], verb: 'Reopened', note: reasonOf(reason)
  }),

  'masters:department:save': master('department'), 'masters:department:delete': removed('department'),
  'masters:unit:save': master('unit'), 'masters:specimen:save': master('specimen'),
  'masters:test:set': master('test'), 'masters:profile:set': master('profile'),
  'masters:test:save': master('test'), 'masters:test:delete': removed('test'),
  'masters:profile:save': master('profile'), 'masters:profile:delete': removed('profile'),
  'masters:equipment:save': master('equipment'), 'masters:equipment:delete': removed('equipment'),
  'masters:history-chart-group:save': master('history_chart'), 'masters:history-chart-group:delete': removed('history_chart'),
  'masters:history-chart-group:set-active': ([id]) => ({ refs: [{ type: 'history_chart', id: num(id) }], verb: 'Edited' }),
  'consultants:save': master('consultant'), 'consultants:delete': removed('consultant'),
  'consultants:commission-config:save': ([x]) => ({ refs: [{ type: 'consultant', id: num(x?.consultant_id || x?.consultantId || x?.id) }], verb: 'Commission edited' }),
  'consultants:item-rates:save': ([x]) => ({ refs: [{ type: 'consultant', id: num(x?.consultant_id || x?.consultantId || x?.id) }], verb: 'Rates edited' }),
  'commissions:consultant-groups:save': ([x]) => ({ refs: [{ type: 'consultant', id: num(x?.consultant_id || x?.consultantId || x?.id) }], verb: 'Commission edited' }),
  'commissions:groups:save': master('commission_group'), 'commissions:groups:delete': removed('commission_group'),
  'operations:vendors:save': master('vendor'), 'operations:outsource-vendors:save': master('outsource_vendor'), 'operations:inventory:save': master('inventory_item'),
  'operations:outsource-rates:save': ([x], h) => ({ refs: [{ type: 'outsource_rate', id: h.outsourceRateId(x) }], creates: ['outsource_rate'], verb: 'Edited' })
};

/** Wraps every IPC call while app login is on: who is asking, may they, and what did they change. */
export class LoginGuard {
  constructor(
    private db: DatabaseService, private auth: AuthService, private history: HistoryService,
    private events: { failed: (message: string, error: any) => void; changed: (refs: Ref[]) => void; signedOut: (message: string) => void }
  ) {}

  run(channel: string, args: any[], work: () => any): any {
    // First: closing the app uses these after the database is already closed, so nothing may be read before them.
    if (PUBLIC_CHANNELS.has(channel)) return work();
    if (!this.auth.enabled()) {
      if (channel.startsWith('history:') || channel.startsWith('auth:')) throw new Error('App login is switched off.');
      return work();
    }
    const user = this.auth.current();
    // The exit backup also runs from the login screen.
    if (channel === 'backup:create' && (!user || !user.is_admin)) {
      if (!['on-close', 'on-start'].includes(String(args[0] || ''))) this.check(user, 'ADMIN');
      return work();
    }
    this.check(user, channelNeed(channel, args));
    this.checkPayload(user!, channel, args);
    return actorContext.run({ id: user!.id, name: user!.display_name }, () => this.recorded(PLANS[channel]?.(args, this.history), work));
  }

  /** Analyzer results arrive over the local API, without a signed-in user. */
  runAnalyzer(payload: any, work: () => any): any {
    if (!this.auth.enabled()) return work();
    const sample = String(payload?.sampleId || payload?.sample_id || payload?.sampleNo || payload?.sample_no || '').trim();
    return actorContext.run({ id: null, name: 'Analyzer' }, () => this.recorded({ bills: this.history.billsOfSample(sample), verb: 'Analyzer results' }, work));
  }

  private recorded(plan: Plan | undefined, work: () => any): any {
    if (!plan) return work();
    let watch: ReturnType<HistoryService['begin']> | null = null;
    try { watch = this.history.begin(plan.refs || [], plan.bills || [], plan.creates || []); }
    catch (error) { this.events.failed('history snapshot failed', error); }
    // Database work is synchronous, so it is finished here even when the handler returns a promise.
    const result = work();
    // The user's save already went through: a history problem is logged and never undoes it.
    try {
      const changed = watch ? this.history.finish(watch, plan.verb || 'Edited', String(plan.note || '').trim()) : [];
      if (changed.length) this.events.changed(changed);
    } catch (error) { this.events.failed('history write failed', error); }
    return result;
  }

  private allowed(user: SessionUser, need: Need): boolean {
    if (user.is_admin || need === 'ANY') return true;
    return need !== 'ADMIN' && need.some(p => user.permissions.includes(p));
  }

  private check(user: SessionUser | null, need: Need) {
    if (!user) {
      this.events.signedOut('Please sign in again.');
      throw new Error('Please sign in to continue.');
    }
    if (this.allowed(user, need)) return;
    throw new Error(need === 'ADMIN' || need === 'ANY' ? 'Only an admin can do this.' : `Your role does not allow this (${permissionLabel(need[0])}). Ask an admin.`);
  }

  /** Rules that depend on what is being saved, and names filled from the login. */
  private checkPayload(user: SessionUser, channel: string, args: any[]) {
    if (channel === 'settings:save-all') {
      for (const [key, value] of Object.entries(args[0] || {})) {
        if (this.db.getSetting(key, '') !== String(value ?? '') && !this.allowed(user, settingNeed(key))) {
          // Screens send the whole list back; a secret this user never received is simply not theirs to change.
          if (isSecretSettingKey(key) || key.startsWith('auth.')) { delete args[0][key]; continue; }
          throw new Error(`Your role does not allow changing this setting (${key}). Ask an admin.`);
        }
      }
    }
    if (channel === 'settings:set-one') {
      const key = String(args[0] || '');
      if (key.startsWith('auth.')) throw new Error('This setting cannot be changed here.');
      this.check(user, settingNeed(key));
    }
    if (channel === 'reports:save') {
      const payload = args[0] || {};
      const status = String(payload.status || '').toUpperCase();
      const quick = this.db.getSetting('quickReporting.enabled', 'false').toLowerCase() === 'true';
      if (!quick) {
        // Quick Reporting finishes a report on save, so typing is enough there.
        const id = num(payload.id);
        const itemIds = (payload.items || []).filter((i: any) => i?.selected_for_entry === true).map((i: any) => num(i.id));
        if (status === 'APPROVED') this.check(user, ['reports:approve']);
        else {
          this.check(user, ['reports:edit']);
          if (this.history.hasApprovedItems(id, itemIds)) this.check(user, ['reports:sendBack', 'reports:approve']);
        }
      }
      if (!String(payload.typed_by || '').trim()) payload.typed_by = user.display_name;
      if (status === 'APPROVED' && !String(payload.approved_by || '').trim()) payload.approved_by = user.display_name;
    }
  }

  /** Settings as a screen may see them: passwords and keys only for admins. */
  visibleSettings(settings: Record<string, string>): Record<string, string> {
    if (!this.auth.enabled() || this.auth.current()?.is_admin) return settings;
    return Object.fromEntries(Object.entries(settings).filter(([key]) => !isSecretSettingKey(key)));
  }
}
