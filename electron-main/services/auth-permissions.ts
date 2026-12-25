/**
 * What a role can be given (modelled on LIMS Web 2.0 "Roles & access"), and which permission each IPC channel needs.
 * A permission is "<feature>:<action>". Admins skip all checks. A channel that is not listed is for admins only.
 */
export interface CatalogAction { key: string; label: string; }
export interface CatalogFeature { key: string; label: string; tabs: string[]; actions: CatalogAction[]; }
export interface CatalogModule { label: string; features: CatalogFeature[]; }

const a = (key: string, label: string): CatalogAction => ({ key, label });
const crud = (what: string) => [a('view', `See ${what}`), a('create', `Add ${what}`), a('edit', `Edit ${what}`), a('delete', `Delete ${what}`)];

export const PERMISSION_CATALOG: CatalogModule[] = [
  { label: 'Billing', features: [
    { key: 'bills', label: 'Bills', tabs: ['billing', 'statements'], actions: [...crud('bills'), a('cancel', 'Cancel bills')] },
    { key: 'payments', label: 'Payments / receipts', tabs: [], actions: [a('create', 'Take payments'), a('delete', 'Delete receipts')] },
    // The key and tab id are older than the Bills page and are kept because saved roles store them.
    { key: 'statements', label: 'Bills list', tabs: ['statements'], actions: [a('view', 'See the bills list'), a('export', 'Export PDF / Excel / CSV')] },
    { key: 'patients', label: 'Patients', tabs: ['patients'], actions: [a('view', 'See patients'), a('create', 'Add patients'), a('edit', 'Edit patients'), a('delete', 'Remove unused patients')] },
    { key: 'consultants', label: 'Consultants', tabs: ['consultants'], actions: crud('consultants') },
    { key: 'commissions', label: 'Commissions', tabs: ['commissions'], actions: [a('view', 'See commissions'), a('edit', 'Change commission rules and amounts'), a('settle', 'Settle commissions')] },
    { key: 'analytics', label: 'Analytics', tabs: ['analytics'], actions: [a('view', 'See and export analytics')] },
    { key: 'billingSettings', label: 'Billing settings', tabs: ['billingSettings'], actions: [a('view', 'See billing settings'), a('edit', 'Change billing settings')] }
  ] },
  { label: 'Lab', features: [
    { key: 'collection', label: 'Lab workflow (collection)', tabs: ['collection'], actions: [a('view', 'See collection'), a('edit', 'Collect and dispatch samples'), a('delete', 'Reject / remove samples')] },
    { key: 'reports', label: 'Reports', tabs: ['reports'], actions: [a('view', 'See reports'), a('edit', 'Type and edit results'), a('delete', 'Cancel / delete reports'), a('approve', 'Approve'), a('sendBack', 'Send back / reopen'), a('deliver', 'Print / send')] },
    { key: 'reportSettings', label: 'Report settings', tabs: ['reportSettings'], actions: [a('view', 'See report settings'), a('edit', 'Change report settings')] }
  ] },
  { label: 'Masters', features: [
    { key: 'tests', label: 'Tests, profiles & history charts', tabs: ['masters'], actions: crud('tests and profiles') },
    { key: 'lists', label: 'Departments, units & specimens', tabs: ['masters'], actions: crud('entries') },
    { key: 'equipment', label: 'Equipment & analyser codes', tabs: ['masters'], actions: crud('equipment') }
  ] }
];

const FEATURES = PERMISSION_CATALOG.flatMap(m => m.features);
const VALID = new Set(FEATURES.flatMap(f => f.actions.map(x => `${f.key}:${x.key}`)));

/** Drops unknown keys. Any action on a page includes seeing that page. */
export function normalizePermissions(raw: any): string[] {
  let list = raw;
  if (typeof raw === 'string') { try { list = JSON.parse(raw || '[]'); } catch { list = []; } }
  const out = new Set<string>();
  for (const value of Array.isArray(list) ? list : []) {
    const key = String(value || '');
    if (!VALID.has(key)) continue;
    out.add(key);
    const view = `${key.split(':')[0]}:view`;
    if (VALID.has(view)) out.add(view);
  }
  return [...VALID].filter(key => out.has(key));
}

export function allowedTabs(permissions: string[]): string[] {
  const have = new Set(permissions);
  return [...new Set(FEATURES.filter(f => have.has(`${f.key}:view`)).flatMap(f => f.tabs))];
}

export function permissionLabel(key: string): string {
  const [feature, action] = key.split(':');
  const f = FEATURES.find(x => x.key === feature);
  const label = f?.actions.find(x => x.key === action)?.label;
  return f && label ? `${f.label}: ${label}` : key;
}

/** Roles offered when login is switched on for the first time. They can be changed or deleted like any other role. */
export const STARTER_ROLES: Array<{ name: string; description: string; permissions: string[] }> = [
  { name: 'Billing', description: 'Bills, payments and patients', permissions: ['bills:view', 'bills:create', 'bills:edit', 'payments:create', 'statements:view', 'statements:export', 'patients:view', 'patients:create', 'patients:edit', 'consultants:view', 'consultants:create', 'reports:view', 'reports:deliver'] },
  { name: 'Lab', description: 'Sample collection and typing results', permissions: ['collection:view', 'collection:edit', 'reports:view', 'reports:edit', 'reports:deliver', 'patients:view'] },
  { name: 'Approver', description: 'Typing, approving and sending back reports', permissions: ['collection:view', 'collection:edit', 'collection:delete', 'reports:view', 'reports:edit', 'reports:delete', 'reports:approve', 'reports:sendBack', 'reports:deliver', 'patients:view', 'tests:view'] }
];

/** 'ANY' = every signed-in user, 'ADMIN' = admins only, otherwise one of the listed permissions. */
export type Need = 'ANY' | 'ADMIN' | string[];

/** Work without a signed-in user: the login screen itself and closing the app. */
export const PUBLIC_CHANNELS = new Set([
  'auth:status', 'auth:login', 'auth:enable', 'auth:recover',
  'app:set-dirty', 'app:prepare-shutdown', 'app:close-decision',
  // The computer licence comes before sign-in; a licence only works if the vendor signed it for this computer.
  'licence:status', 'licence:activate', 'licence:load-file',
  // Locked data is opened before anyone can sign in (the user accounts are inside it); only the recovery code or a
  // vendor unlock file for this computer opens it.
  'data:status', 'data:unlock-code', 'data:unlock-file', 'data:show-recovery-file'
]);

const id = (x: any) => Number(x?.id || 0) > 0;
const REPORT_READ = ['reports:view', 'patients:view', 'collection:view'];
const BILL_READ = ['bills:view', 'statements:view', 'patients:view'];

const CHANNELS: Record<string, Need | ((args: any[]) => Need)> = {
  'auth:logout': 'ANY', 'auth:change-password': 'ANY',
  'history:stamps': 'ANY',
  'history:list': ([type]) => type === 'bill' ? BILL_READ : type === 'report' || type === 'quick_report' ? REPORT_READ : type === 'commission_group' ? ['commissions:view'] : 'ANY',
  'dashboard': 'ANY', 'settings:get-all': 'ANY', 'settings:get-one': 'ANY',
  // Which keys a non-admin may change is checked per key (settingNeed).
  'settings:save-all': 'ANY', 'settings:set-one': 'ANY',
  'report:choose-image': ['reportSettings:edit', 'billingSettings:edit'],
  'paths:data-dir': 'ANY', 'paths:reports-dir': 'ANY', 'paths:open': 'ANY', 'paths:choose-dir': 'ANY',
  'print:html-pdf-open': 'ANY', 'clipboard:copy-file': 'ANY', 'whatsapp:open-contact': 'ANY',
  'analyzer-api:status': 'ANY',

  'masters:departments': 'ANY', 'masters:units': 'ANY', 'masters:tests': 'ANY', 'masters:tests:search': 'ANY', 'masters:test:get': 'ANY',
  'masters:billing-catalog:search': 'ANY', 'masters:billing-catalog:get': 'ANY', 'masters:specimens': 'ANY', 'masters:methods': 'ANY',
  'masters:profiles': 'ANY', 'masters:profiles:search': 'ANY', 'masters:profile:get': 'ANY', 'masters:equipment:list': 'ANY',
  'masters:history-chart-groups': 'ANY', 'masters:history-chart-group:get': 'ANY', 'masters:history-chart-group:for-test': 'ANY',
  'masters:department:save': ([x]) => [id(x) ? 'lists:edit' : 'lists:create'],
  'masters:department:delete': ['lists:delete'], 'masters:departments:reorder': ['lists:edit'],
  'masters:unit:save': ([x]) => [id(x) ? 'lists:edit' : 'lists:create'],
  'masters:specimen:save': ([x]) => [id(x) ? 'lists:edit' : 'lists:create'],
  'masters:test:save': ([x]) => [id(x) ? 'tests:edit' : 'tests:create'],
  'masters:test:set': ['tests:edit'], 'masters:profile:set': ['tests:edit'],
  'masters:test:delete': ['tests:delete'], 'masters:tests:reorder': ['tests:edit'],
  'masters:profile:save': ([x]) => [id(x) ? 'tests:edit' : 'tests:create'],
  'masters:profile:delete': ['tests:delete'], 'masters:profiles:reorder': ['tests:edit'],
  'masters:history-chart-group:save': ([x]) => [id(x) ? 'tests:edit' : 'tests:create'],
  'masters:history-chart-group:set-active': ['tests:edit'], 'masters:history-chart-group:delete': ['tests:delete'],
  'masters:equipment:save': ([x]) => [id(x) ? 'equipment:edit' : 'equipment:create'], 'masters:equipment:delete': ['equipment:delete'],

  'consultants:list': 'ANY', 'consultants:search': 'ANY', 'consultants:get': 'ANY', 'consultants:item-rates:list': 'ANY', 'consultants:commission:calculate': 'ANY',
  'consultants:save': ([x]) => [id(x) ? 'consultants:edit' : 'consultants:create'], 'consultants:delete': ['consultants:delete'],
  'consultants:commission-config:save': ['commissions:edit'], 'consultants:item-rates:save': ['commissions:edit'],
  'commissions:default-repair:list': ['commissions:view'], 'commissions:default-repair:apply': ['commissions:edit'],
  'commissions:list': ['commissions:view'], 'commissions:statement:list': ['commissions:view'], 'commissions:statement:period-info': ['commissions:view'],
  'commissions:settlements': ['commissions:view'], 'commissions:settlement:get': ['commissions:view'],
  'commissions:statement:excel': ['commissions:view'], 'commissions:statement:pdf': ['commissions:view'], 'commissions:settlement:pdf': ['commissions:view'], 'commissions:settlement:excel': ['commissions:view'],
  'commissions:groups:list': ['commissions:view', 'consultants:view'], 'commissions:formula:validate': ['commissions:view'], 'commissions:consultant-groups:list': ['commissions:view', 'consultants:view'],
  'commissions:statement:reset': ['commissions:edit'], 'commissions:overrides:apply': ['commissions:edit'], 'commissions:groups:save': ['commissions:edit'],
  'commissions:groups:delete': ['commissions:edit'], 'commissions:consultant-groups:save': ['commissions:edit'],
  'commissions:statement:settle': ['commissions:settle'], 'commissions:status': ['commissions:settle'], 'commissions:settle': ['commissions:settle'], 'commissions:settlement:void': ['commissions:settle'],

  'operations:vendors:list': 'ANY', 'operations:outsource-vendors:list': 'ANY', 'operations:outsource-rates:list': 'ANY', 'operations:outsource-cases:list': ['collection:view'],

  'collection:pending': ['collection:view'], 'collection:accepted-pending': ['collection:view'], 'collection:bill': ['collection:view'], 'collection:list': ['collection:view'], 'collection:logs': ['collection:view'],
  'collection:accept-request': ['collection:edit'], 'collection:cancel-accepted-request': ['collection:edit'], 'collection:save': ['collection:edit'],
  'collection:dispatch-status': ['collection:edit'], 'collection:vendor-result': ['collection:edit'], 'collection:recollect': ['collection:edit', 'collection:delete'],
  'collection:reject': ['collection:delete'], 'collection:delete-rejected': ['collection:delete'], 'collection:reopen-approved-report': ['reports:sendBack'],

  'patients:list': 'ANY', 'patients:search': 'ANY', 'patients:history': ['patients:view', 'reports:view', 'bills:view'],
  'patients:save': ([x]) => [id(x) ? 'patients:edit' : 'patients:create'], 'patients:unused-preview': 'ANY', 'patients:drop-unused': ['patients:delete'],

  'billing:create': ['bills:create'], 'billing:update': ['bills:edit'], 'billing:cancel': ['bills:cancel'], 'billing:delete': ['bills:delete'],
  'billing:list': BILL_READ, 'billing:get': [...BILL_READ, 'reports:view'], 'billing:pdf': BILL_READ, 'billing:whatsapp': BILL_READ,
  'receipts:add': ['payments:create'], 'receipts:delete': ['payments:delete'], 'receipts:pdf': BILL_READ,
  'billing:register': ['statements:view', 'bills:view'], 'billing:register:export': ['statements:export'], 'billing:pdf:joined': BILL_READ,
  'billing:analytics': ['analytics:view'], 'billing:analytics-details': ['analytics:view'],
  'analytics:pdf-open': ['analytics:view'], 'analytics:xlsx-open': ['analytics:view'], 'analytics:xlsx-export-all': ['analytics:view'],

  'reports:list': REPORT_READ, 'reports:get': REPORT_READ, 'reports:logs': REPORT_READ, 'reports:pdf-data': REPORT_READ,
  'reports:item-history': REPORT_READ, 'reports:items-last-previous': REPORT_READ, 'quick-reporting-barcode:state': REPORT_READ,
  'reports:settings-preview-pdf-data': ['reportSettings:view'],
  // reports:save also needs "approve" / "send back" depending on the report's state (checked in main.ts).
  'reports:save': ['reports:edit', 'reports:approve'],
  'reports:set-item-history-on-report': ['reports:edit', 'reports:approve'], 'reports:set-history-pages-on-report': ['reports:edit', 'reports:approve'], 'reports:set-history-chart-links': ['reports:edit', 'reports:approve'],
  'reports:request-recheck': ['reports:edit', 'reports:approve'], 'reports:revert-recheck': ['reports:approve', 'reports:sendBack'],
  'reports:reject': ['reports:sendBack'], 'reports:reopen-approved-correction': ['reports:sendBack'],
  'reports:remove-pending': ['reports:delete'], 'reports:quick-cancel': ['reports:delete'], 'reports:quick-delete': ['reports:delete'],
  'quick-reporting-barcode:generate': ['collection:edit', 'reports:edit'], 'quick-reporting-barcode:reset': ['collection:edit', 'reports:edit'],
  'reports:pdf': ['reports:deliver'], 'reports:excel': ['reports:deliver'], 'reports:print': ['reports:deliver'],
  'reports:approved-pdf-export': ['reports:deliver'], 'reports:approved-print': ['reports:deliver'], 'reports:approved-email': ['reports:deliver'],
  'reports:approved-whatsapp': ['reports:deliver'], 'reports:approved-sms': ['reports:deliver'], 'email:compose-defaults': ['reports:deliver']
};

export function channelNeed(channel: string, args: any[]): Need {
  const rule = CHANNELS[channel];
  if (!rule) return 'ADMIN';
  return typeof rule === 'function' ? rule(args) : rule;
}

const SECRET_KEY = /password|passwd|secret|token|api[_-]?key|credential/i;
export function isSecretSettingKey(key: string) { return SECRET_KEY.test(String(key || '')); }

/** Which permission a non-admin needs to change one setting. */
export function settingNeed(key: string): Need {
  if (key.startsWith('auth.') || isSecretSettingKey(key)) return 'ADMIN';
  // "+ Add" beside a list on the billing screen.
  if (['patient.honorifics', 'patient.relationTypes', 'billing.registrationTypes'].includes(key)) return ['bills:create', 'bills:edit', 'billingSettings:edit'];
  if (key === 'report.export.path') return 'ADMIN';
  if (/^(report|signature|signatures)\./.test(key)) return ['reportSettings:edit'];
  if (/^(bill|billing|invoice|receipt)\./.test(key)) return ['billingSettings:edit'];
  return 'ADMIN';
}
