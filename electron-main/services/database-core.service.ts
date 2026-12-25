import { Actor, currentActor } from './actor-context';
import { isSecretSettingKey } from './auth-permissions';
import Database from 'better-sqlite3-multiple-ciphers';
import { copyDatabase, isEncryptedFile, keyOpens, openDatabase } from './data-file';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { QuickReportingBarcodeService } from './quick-reporting-barcode.service';

export abstract class DatabaseCoreService {
  protected abstract ensureReportDeliverySchema(): void;
  protected abstract ensureCollectionSchema(): void;
  protected abstract seedInventoryItemVersions(): void;
  protected abstract normalizeReferenceGender(value: any): string;
  protected abstract validateProfileItems(profileId: number, items: any[]): string[];
  protected abstract normalizeDateOnly(value: any, fallback?: string): string;
  db: Database.Database;
  dataDir: string;
  reportsDir: string;
  dbPath: string;
  protected quickBarcode?: QuickReportingBarcodeService;

  /** Inclusive day cap for user-facing from/to list filters (leap year). */
  protected static readonly MAX_FILTER_DATE_RANGE_DAYS = 366;

  /**
   * Reject open-ended or multi-year filter ranges when both from and to are set.
   * Sentinel all-time defaults (1900 / 2999) used by internal open queries are skipped.
   */
  protected assertFilterDateRange(from?: any, to?: any, opts?: { required?: boolean }) {
    const f = String(from ?? '').trim().slice(0, 10);
    const t = String(to ?? '').trim().slice(0, 10);
    if (!f || !t) {
      if (opts?.required) throw new Error('From and To dates are required.');
      return;
    }
    if (f <= '1900-01-01' || t >= '2999-01-01') return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) {
      throw new Error('Invalid From / To date.');
    }
    if (f > t) throw new Error('From date must be on or before To date.');
    const a = new Date(f + 'T00:00:00');
    const b = new Date(t + 'T00:00:00');
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) {
      throw new Error('Invalid From / To date.');
    }
    const days = Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
    if (days > DatabaseCoreService.MAX_FILTER_DATE_RANGE_DAYS) {
      throw new Error(`Date range cannot exceed ${DatabaseCoreService.MAX_FILTER_DATE_RANGE_DAYS} days (1 year). Narrow the From / To dates.`);
    }
  }

  protected static pathConfigFile() { return path.join(app.getPath('userData'), 'lims-paths.json'); }

  protected static readPathConfig(): any {
    try { return JSON.parse(fs.readFileSync(DatabaseCoreService.pathConfigFile(), 'utf8')); } catch { return {}; }
  }

  static writePathConfig(config: any) {
    const file = DatabaseCoreService.pathConfigFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config || {}, null, 2));
    return config || {};
  }

  static configuredDataDir() {
    const cfg = DatabaseCoreService.readPathConfig();
    const configured = String(cfg.dataDir || '').trim();
    return configured || path.join(app.getPath('userData'), 'data');
  }

  constructor() {
    this.dataDir = DatabaseCoreService.configuredDataDir();
    this.reportsDir = path.join(app.getPath('userData'), 'reports');
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.reportsDir, { recursive: true });
    this.dbPath = path.join(this.dataDir, 'lims.sqlite3');
    this.db = null as any;
    this.reopenDatabaseConnection();
  }

  public closeDatabaseConnection() {
    if (!this.db?.open) return;
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    this.quickBarcode = undefined;
    this.db.close();
  }

  /**
   * Finds the data key for an encrypted database in this folder (set by main.ts). Returns null when this computer
   * cannot open it without the lab's recovery code or a vendor unlock file.
   */
  static dataKey: (dataDir: string) => Buffer | null = () => null;
  /** Key of the open database; null while it is not encrypted. */
  key: Buffer | null = null;
  /** The database is encrypted and this computer has no key for it yet: nothing can be read until it is unlocked. */
  locked = false;

  get encrypted() { return !!this.key; }

  /** Opens the database with this key (null = plain). Throws if the key does not fit. */
  public unlock(key: Buffer | null) {
    this.closeDatabaseConnection();
    this.key = key;
    this.reopenDatabaseConnection();
    if (this.locked) throw new Error('This key does not open the LIMS data in this folder.');
  }

  /** A copy of the open database (encrypted with the same key when the database is encrypted). */
  public copyTo(dest: string) { copyDatabase(this.db, dest); }

  public reopenDatabaseConnection() {
    if (this.db?.open) return;
    const encrypted = fs.existsSync(this.dbPath) && isEncryptedFile(this.dbPath);
    if (encrypted) {
      const key = this.key && keyOpens(this.dbPath, this.key) ? this.key : DatabaseCoreService.dataKey(this.dataDir);
      if (!key || !keyOpens(this.dbPath, key)) {
        this.locked = true;
        this.key = null;
        this.db = null as any;
        return;
      }
      this.key = key;
    } else {
      this.key = null;
    }
    this.locked = false;
    this.db = openDatabase(this.dbPath, this.key);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
    this.ensureAuthSchema();
    this.quickBarcode = new QuickReportingBarcodeService(this.db, () => this.nowIst());
    this.quickBarcode.ensureSchema();
    this.seedDefaults();
  }

  protected nowIst() {
    // App-wide working date/time (Settings → Use manual date/time).
    // Frontend DateTimeSettingsService already respected this; Electron timestamps did not.
    try {
      const enabled = String(this.getSetting('app.time.override.enabled', 'false') || '').trim().toLowerCase();
      const raw = String(this.getSetting('app.time.override.value', '') || '').trim();
      if (['true', '1', 'yes', 'on'].includes(enabled) && raw) {
        const normalized = raw.replace('T', ' ').replace(/\//g, '-').trim();
        const m = normalized.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
        if (m) return `${m[1]} ${m[2]}:${m[3]}:${m[4] || '00'}`;
      }
    } catch { /* settings may not exist during early migrate */ }
    return new Date(Date.now() + 330 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  }

  /** Real clock time (IST), not affected by "Use manual date/time": used for logins, stamps and edit history. */
  public realIstTimestamp() { return new Date(Date.now() + 330 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19); }

  public currentIstTimestamp() { return this.nowIst(); }

  protected quickBarcodeSvc(): QuickReportingBarcodeService {
    if (!this.quickBarcode) {
      this.quickBarcode = new QuickReportingBarcodeService(this.db, () => this.nowIst());
      this.quickBarcode.ensureSchema();
    }
    return this.quickBarcode;
  }

  protected toBool01(value:any): number {
    if (value === true || value === 1) return 1;
    const text = String(value ?? '').trim().toLowerCase();
    return ['1','true','yes','y','on','enabled'].includes(text) ? 1 : 0;
  }

  public isLoginEnabled(): boolean { return this.getSetting('auth.loginEnabled', 'false') === 'true'; }

  /** Users, roles, created/edited stamps and the extra audit columns for the optional app login. */
  protected ensureAuthSchema() {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS app_roles(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL DEFAULT '', permissions_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS app_users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL DEFAULT '', mobile TEXT NOT NULL DEFAULT '', is_admin INTEGER NOT NULL DEFAULT 0, role_id INTEGER, password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, failed_count INTEGER NOT NULL DEFAULT 0, failed_since INTEGER, locked_until INTEGER, last_login_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS record_stamps(entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL, created_by_id INTEGER, created_by_name TEXT, created_at TEXT, updated_by_id INTEGER, updated_by_name TEXT, updated_at TEXT, PRIMARY KEY(entity_type, entity_id));
`);
    this.ensureColumn('audit_logs', 'user_id', 'INTEGER');
    this.ensureColumn('audit_logs', 'user_name', 'TEXT');
    this.ensureColumn('audit_logs', 'entity_type', 'TEXT');
    this.ensureColumn('audit_logs', 'entity_id', 'INTEGER');
    this.ensureColumn('audit_logs', 'entity_label', 'TEXT');
    this.ensureColumn('audit_logs', 'changes_json', 'TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id)');
    this.scrubSecretsFromAuditLog();
  }

  /** Older versions logged every setting value on save, the Gmail app password included. Blank those once. */
  private scrubSecretsFromAuditLog() {
    if (this.getSetting('audit.secretsScrubbed', '') === '1') return;
    const rows = this.db.prepare("SELECT id, details FROM audit_logs WHERE action='settings.save' AND details LIKE '{%'").all() as any[];
    this.db.pragma('secure_delete = ON');
    try {
      this.db.transaction(() => {
        const update = this.db.prepare('UPDATE audit_logs SET details=? WHERE id=?');
        for (const row of rows) {
          let values: any = null;
          try { values = JSON.parse(row.details); } catch { update.run('', row.id); continue; }
          const secrets = Object.keys(values || {}).filter(key => isSecretSettingKey(key) && values[key]);
          if (!secrets.length) continue;
          secrets.forEach(key => { values[key] = ''; });
          update.run(JSON.stringify(values), row.id);
        }
        this.setSetting('audit.secretsScrubbed', '1');
      })();
    } finally { this.db.pragma('secure_delete = OFF'); }
  }

  protected migrate() {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, priority INTEGER NOT NULL DEFAULT 0, page_break_after INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS units(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS tests(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, name TEXT NOT NULL, display_name TEXT, department_id INTEGER, unit_id INTEGER, price REAL NOT NULL DEFAULT 0, normal_range TEXT, method TEXT, priority INTEGER NOT NULL DEFAULT 0, side_header TEXT, active INTEGER NOT NULL DEFAULT 1, billable INTEGER NOT NULL DEFAULT 1, active_for_reporting INTEGER NOT NULL DEFAULT 1, highlight_parameter INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(department_id) REFERENCES departments(id), FOREIGN KEY(unit_id) REFERENCES units(id));
CREATE TABLE IF NOT EXISTS profiles(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, name TEXT NOT NULL, display_name TEXT, department_id INTEGER NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, running_cost REAL NOT NULL DEFAULT 0, running_cost_mode TEXT NOT NULL DEFAULT 'AUTO', priority INTEGER NOT NULL DEFAULT 0, side_header TEXT, active INTEGER NOT NULL DEFAULT 1, billable INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS profile_tests(profile_id INTEGER NOT NULL, test_id INTEGER NOT NULL, priority INTEGER NOT NULL DEFAULT 0, side_header TEXT, PRIMARY KEY(profile_id,test_id), FOREIGN KEY(profile_id) REFERENCES profiles(id) ON DELETE CASCADE, FOREIGN KEY(test_id) REFERENCES tests(id));
CREATE TABLE IF NOT EXISTS profile_items(id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL, item_type TEXT NOT NULL DEFAULT 'TEST', test_id INTEGER, child_profile_id INTEGER, header_text TEXT, priority INTEGER NOT NULL DEFAULT 0, side_header TEXT, display_profile_name INTEGER NOT NULL DEFAULT 1, FOREIGN KEY(profile_id) REFERENCES profiles(id) ON DELETE CASCADE, FOREIGN KEY(test_id) REFERENCES tests(id), FOREIGN KEY(child_profile_id) REFERENCES profiles(id));
CREATE TABLE IF NOT EXISTS patients(id INTEGER PRIMARY KEY AUTOINCREMENT, patient_no TEXT NOT NULL UNIQUE, title TEXT, name TEXT NOT NULL, dob TEXT, age TEXT, age_value INTEGER, age_unit TEXT NOT NULL DEFAULT 'YEARS', gender TEXT, relation_type TEXT, guardian_name TEXT, guardian_mobile TEXT, age_split INTEGER NOT NULL DEFAULT 1, mobile TEXT, email TEXT, address TEXT, history TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS consultants(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT, email TEXT, clinic TEXT, active INTEGER NOT NULL DEFAULT 1, default_commission_type TEXT NOT NULL DEFAULT 'PERCENT', default_commission_value REAL NOT NULL DEFAULT 0, default_commission_profile_id INTEGER);
CREATE TABLE IF NOT EXISTS consultant_commissions(id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, commission_type TEXT NOT NULL, commission_value REAL NOT NULL DEFAULT 0, FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS consultant_commission_profiles(id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER NOT NULL, profile_name TEXT NOT NULL, description TEXT, commission_type TEXT NOT NULL DEFAULT 'PERCENT', commission_value REAL NOT NULL DEFAULT 0, calculation_base TEXT NOT NULL DEFAULT 'GROSS', extra_deduction_type TEXT NOT NULL DEFAULT 'NONE', extra_deduction_value REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS consultant_commission_rules(id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, action TEXT NOT NULL DEFAULT 'USE_PROFILE', commission_profile_id INTEGER, FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE, FOREIGN KEY(commission_profile_id) REFERENCES consultant_commission_profiles(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS bills(id INTEGER PRIMARY KEY AUTOINCREMENT, bill_no TEXT NOT NULL UNIQUE, patient_id INTEGER NOT NULL, consultant_id INTEGER, bill_date TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), subtotal REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, discount_type TEXT NOT NULL DEFAULT 'VALUE', discount_value REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, due REAL NOT NULL DEFAULT 0, payment_mode TEXT NOT NULL DEFAULT 'Cash', round_mode TEXT NOT NULL DEFAULT 'NONE', round_off REAL NOT NULL DEFAULT 0, cash_received REAL NOT NULL DEFAULT 0, cash_return REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'BILLED', notes TEXT, FOREIGN KEY(patient_id) REFERENCES patients(id), FOREIGN KEY(consultant_id) REFERENCES consultants(id));
CREATE TABLE IF NOT EXISTS bill_items(id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, name TEXT NOT NULL, department_name TEXT, quantity INTEGER NOT NULL DEFAULT 1, price REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 0, side_header TEXT, discount_type TEXT NOT NULL DEFAULT 'VALUE', discount_value REAL NOT NULL DEFAULT 0, discount_amount REAL NOT NULL DEFAULT 0, net_amount REAL NOT NULL DEFAULT 0, running_cost REAL NOT NULL DEFAULT 0, extra_deduction REAL NOT NULL DEFAULT 0, commission_amount REAL NOT NULL DEFAULT 0, profit_amount REAL NOT NULL DEFAULT 0, commission_profile_name TEXT, commission_rule_source TEXT, FOREIGN KEY(bill_id) REFERENCES bills(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY AUTOINCREMENT, receipt_no TEXT NOT NULL UNIQUE, bill_id INTEGER NOT NULL, amount REAL NOT NULL, payment_mode TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(bill_id) REFERENCES bills(id));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'DRAFT', typed_by TEXT, approved_by TEXT, remarks TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(bill_id) REFERENCES bills(id));
CREATE TABLE IF NOT EXISTS report_items(id INTEGER PRIMARY KEY AUTOINCREMENT, report_id INTEGER NOT NULL, test_id INTEGER, test_name TEXT NOT NULL, department_name TEXT, side_header TEXT, result_value TEXT, unit TEXT, normal_range TEXT, method TEXT, priority INTEGER NOT NULL DEFAULT 0, highlight_parameter INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(report_id) REFERENCES reports(id) ON DELETE CASCADE, FOREIGN KEY(test_id) REFERENCES tests(id));
CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, details TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE INDEX IF NOT EXISTS idx_patients_name_mobile ON patients(name, mobile);
CREATE INDEX IF NOT EXISTS idx_bills_date ON bills(bill_date);
CREATE INDEX IF NOT EXISTS idx_bills_date_status ON bills(bill_date, status);
CREATE INDEX IF NOT EXISTS idx_bills_patient ON bills(patient_id);
CREATE INDEX IF NOT EXISTS idx_bill_items_bill ON bill_items(bill_id, item_type, item_id);
CREATE INDEX IF NOT EXISTS idx_report_status ON reports(status);
`);
    this.ensureBillingSchema();
    this.ensureEquipmentIntegrationSchema();
  }

  protected ensureBillingSchema() {
    this.ensureBillingDiscountColumns();
    this.ensurePatientDemographicColumns();
    this.ensureCancellationSchema();
    this.ensureReportDeliverySchema();
    this.ensureNumberSequenceSchema();
    this.ensureAdvancedTestMasterSchema();
    this.ensureHistoryChartGroupSchema();
    this.ensureCommissionSchema();
    this.ensureOperationsSchema();
    this.ensureCollectionSchema();
    this.ensureMultiReportSchema();
    this.ensureQuickReportingSchema();
    try { this.db.exec(`CREATE INDEX IF NOT EXISTS idx_bills_date_status ON bills(bill_date, status)`); } catch {}
  }


  protected ensureQuickReportingSchema() {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS quick_reports(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_no TEXT,
  bill_id INTEGER NOT NULL,
  patient_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'FINISHED',
  typed_by TEXT,
  approved_by TEXT,
  remarks TEXT,
  show_profile_name_on_report INTEGER NOT NULL DEFAULT 1,
  show_sub_header_on_report INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  cancelled_at TEXT,
  cancel_reason TEXT,
  FOREIGN KEY(bill_id) REFERENCES bills(id) ON DELETE CASCADE,
  FOREIGN KEY(patient_id) REFERENCES patients(id)
);
CREATE TABLE IF NOT EXISTS quick_report_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quick_report_id INTEGER NOT NULL,
  bill_id INTEGER NOT NULL,
  bill_item_id INTEGER NOT NULL,
  item_key TEXT NOT NULL,
  test_id INTEGER,
  test_name TEXT NOT NULL,
  department_name TEXT,
  side_header TEXT,
  result_value TEXT,
  unit TEXT,
  normal_range TEXT,
  method TEXT,
  priority REAL NOT NULL DEFAULT 0,
  highlight_parameter INTEGER NOT NULL DEFAULT 0,
  heading_kind TEXT,
  source_profile_id INTEGER,
  source_profile_name TEXT,
  flag_status TEXT,
  is_critical INTEGER NOT NULL DEFAULT 0,
  critical_message TEXT,
  formula_status TEXT,
  final_result_source TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  FOREIGN KEY(quick_report_id) REFERENCES quick_reports(id) ON DELETE CASCADE,
  FOREIGN KEY(bill_id) REFERENCES bills(id) ON DELETE CASCADE,
  FOREIGN KEY(test_id) REFERENCES tests(id)
);
CREATE INDEX IF NOT EXISTS idx_quick_reports_bill_status ON quick_reports(bill_id,status);
CREATE INDEX IF NOT EXISTS idx_quick_report_items_key ON quick_report_items(item_key);
CREATE INDEX IF NOT EXISTS idx_quick_report_items_report ON quick_report_items(quick_report_id);
CREATE INDEX IF NOT EXISTS idx_quick_report_items_bill_test ON quick_report_items(bill_id, test_id);
`);
    this.ensureColumn('quick_report_items', 'specimen_type_id', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'specimen_name', 'TEXT');
    this.ensureColumn('quick_report_items', 'sample_id', 'TEXT');
    this.ensureColumn('quick_report_items', 'barcode', 'TEXT');
    this.ensureColumn('quick_report_items', 'collection_type', 'TEXT');
    this.ensureColumn('quick_report_items', 'collect_timing', "TEXT NOT NULL DEFAULT 'NOW'");
    this.ensureColumn('quick_report_items', 'expected_collect_at', 'TEXT');
    this.ensureColumn('quick_report_items', 'collection_date', 'TEXT');
    this.ensureColumn('quick_report_items', 'collection_time', 'TEXT');
    this.ensureColumn('quick_report_items', 'collection_datetime', 'TEXT');
    this.ensureColumn('quick_report_items', 'barcode_generated', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'barcode_generated_at', 'TEXT');
    // Persist per-report ordering from Quick Reporting. Master priority remains unchanged.
    this.ensureColumn('quick_report_items', 'report_order_override', 'REAL');
    this.ensureColumn('quick_report_items', 'group_order_override', 'REAL');
    this.ensureColumn('quick_report_items', 'department_order_override', 'REAL');
    this.ensureColumn('quick_report_items', 'report_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'group_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'department_order_overridden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('quick_report_items', 'recheck_remarks', 'TEXT');
    // 1 = include in finished PDF; 0 = keep values on the finished report but hide from print.
    this.ensureColumn('quick_report_items', 'selected_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('quick_report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('quick_report_items', 'flag_source', "TEXT NOT NULL DEFAULT 'AUTO'");
    this.ensureColumn('quick_report_items', 'flag_display', "TEXT NOT NULL DEFAULT 'ARROW'");
    this.ensureColumn('quick_reports', 'profile_remarks_json', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn('quick_reports', 'interpretation_overrides_json', "TEXT NOT NULL DEFAULT '{}'");
    // 1 = print history-on-report pages for configured tests; 0 = suppress for whole report.
    this.ensureColumn('quick_reports', 'history_pages_on_report', 'INTEGER NOT NULL DEFAULT 1');
    // JSON array of Masters Chart Link group ids enabled for this report's PDF (empty = none).
    this.ensureColumn('quick_reports', 'history_chart_links_json', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('quick_reports', 'collected_at_override', 'TEXT');
    this.ensureColumn('quick_reports', 'collected_time_source', "TEXT NOT NULL DEFAULT 'COLLECTED'");
    this.ensureColumn('quick_reports', 'reported_at_override', 'TEXT');
    this.ensureColumn('quick_reports', 'reported_time_source', "TEXT NOT NULL DEFAULT 'CREATED'");
    this.quickBarcode?.ensureSchema();
  }


  protected ensureMultiReportSchema() {
    // Reports are no longer one row per bill. Collection creates real report
    // records per physical collection workflow: one in-house report, and one
    // outsource report per vendor/scope. The old bill-level report is kept only
    // as a hidden COLLECTION_STAGING workspace for Pending Collection selection.
    const cols = this.db.prepare("PRAGMA table_info(reports)").all() as any[];
    const has = (name:string) => cols.some(c => c.name === name);
    const add = (name:string, type:string) => { if (!has(name)) this.db.exec(`ALTER TABLE reports ADD COLUMN ${name} ${type}`); };

    // If an older database has reports.bill_id UNIQUE, rebuild the table so
    // many reports can belong to the same bill.
    const indexes = this.db.prepare("PRAGMA index_list(reports)").all() as any[];
    const uniqueBillIndex = indexes.find((idx:any) => +idx.unique === 1 && (this.db.prepare(`PRAGMA index_info(${idx.name})`).all() as any[]).some((x:any)=>x.name === 'bill_id'));
    if (uniqueBillIndex) {
      this.db.pragma('foreign_keys = OFF');
      try {
        const migrateReports = this.db.transaction(() => {
          this.db.exec(`DROP TABLE IF EXISTS reports_multi_tmp`);
          this.db.exec(`
            CREATE TABLE reports_multi_tmp(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              bill_id INTEGER NOT NULL,
              status TEXT NOT NULL DEFAULT 'DRAFT',
              typed_by TEXT,
              approved_by TEXT,
              remarks TEXT,
              created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
              updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
              pdf_exported_at TEXT,
              printed_at TEXT,
              emailed_at TEXT,
              smsed_at TEXT,
              delivery_status TEXT,
              show_profile_name_on_report INTEGER NOT NULL DEFAULT 1,
              show_sub_header_on_report INTEGER NOT NULL DEFAULT 1,
              report_scope TEXT NOT NULL DEFAULT 'COLLECTION',
              source_collection_id INTEGER,
              workflow_key TEXT,
              queue_vendor_id INTEGER,
              report_title TEXT,
              FOREIGN KEY(bill_id) REFERENCES bills(id)
            );
            INSERT OR IGNORE INTO reports_multi_tmp(id,bill_id,status,typed_by,approved_by,remarks,created_at,updated_at,pdf_exported_at,printed_at,emailed_at,smsed_at,delivery_status,show_profile_name_on_report,show_sub_header_on_report,report_scope,source_collection_id,workflow_key,queue_vendor_id,report_title)
            SELECT id,bill_id,status,typed_by,approved_by,remarks,created_at,updated_at,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='pdf_exported_at') THEN pdf_exported_at ELSE NULL END,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='printed_at') THEN printed_at ELSE NULL END,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='emailed_at') THEN emailed_at ELSE NULL END,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='smsed_at') THEN smsed_at ELSE NULL END,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='delivery_status') THEN delivery_status ELSE NULL END,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='show_profile_name_on_report') THEN show_profile_name_on_report ELSE 1 END,
              CASE WHEN EXISTS(SELECT 1 FROM pragma_table_info('reports') WHERE name='show_sub_header_on_report') THEN show_sub_header_on_report ELSE 1 END,
              CASE WHEN status='COLLECTION_STAGING' THEN 'STAGING' ELSE 'COLLECTION' END,
              NULL,NULL,NULL,NULL
            FROM reports;
            DROP TABLE reports;
            ALTER TABLE reports_multi_tmp RENAME TO reports;
          `);
        });
        migrateReports();
      } finally {
        this.db.pragma('foreign_keys = ON');
      }
    }

    add('report_scope', "TEXT NOT NULL DEFAULT 'COLLECTION'");
    add('source_collection_id', 'INTEGER');
    add('workflow_key', 'TEXT');
    add('queue_vendor_id', 'INTEGER');
    add('report_title', 'TEXT');
    add('parent_report_id', 'INTEGER');
    add('report_kind', "TEXT NOT NULL DEFAULT 'NORMAL'");
    add('recheck_sequence', 'INTEGER NOT NULL DEFAULT 0');
    add('recheck_mode', "TEXT NOT NULL DEFAULT 'NONE'");
    add('profile_remarks_json', "TEXT NOT NULL DEFAULT '{}'");
    add('interpretation_overrides_json', "TEXT NOT NULL DEFAULT '{}'");
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_reports_bill_scope ON reports(bill_id,report_scope,status);
                  CREATE INDEX IF NOT EXISTS idx_reports_collection_scope ON reports(source_collection_id,workflow_key,queue_vendor_id);
                  CREATE INDEX IF NOT EXISTS idx_reports_parent_recheck ON reports(parent_report_id,report_kind,status);`);
    this.db.prepare("UPDATE reports SET report_scope='STAGING', status='COLLECTION_STAGING' WHERE report_scope IS NULL AND status='COLLECTION_STAGING'").run();
  }


  protected ensureCommissionSchema() {
    this.ensureColumn('tests', 'running_cost', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'outsourced_test', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'vendor_cost', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'commission_allowed', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('consultants', 'default_commission_profile_id', 'INTEGER');
    this.ensureColumn('consultants', 'email', 'TEXT');
    this.ensureReferrerColumns();
    this.db.exec(`CREATE TABLE IF NOT EXISTS consultant_commission_profiles(id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER NOT NULL, profile_name TEXT NOT NULL, description TEXT, commission_type TEXT NOT NULL DEFAULT 'PERCENT', commission_value REAL NOT NULL DEFAULT 0, calculation_base TEXT NOT NULL DEFAULT 'GROSS', extra_deduction_type TEXT NOT NULL DEFAULT 'NONE', extra_deduction_value REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS consultant_commission_rules(id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, action TEXT NOT NULL DEFAULT 'USE_PROFILE', commission_profile_id INTEGER, FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE, FOREIGN KEY(commission_profile_id) REFERENCES consultant_commission_profiles(id) ON DELETE SET NULL);`);
    this.ensureColumn('bill_items', 'running_cost', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bill_items', 'extra_deduction', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bill_items', 'commission_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bill_items', 'profit_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bill_items', 'commission_profile_name', 'TEXT');
    this.ensureColumn('bill_items', 'commission_rule_source', 'TEXT');
    this.ensureColumn('bill_items', 'commission_status', "TEXT NOT NULL DEFAULT 'GENERATED'");
    ["min_commission REAL NOT NULL DEFAULT 0","max_commission REAL NOT NULL DEFAULT 0","round_mode TEXT NOT NULL DEFAULT 'NONE'","discount_basis TEXT NOT NULL DEFAULT 'AFTER_DISCOUNT'","fixed_apply_mode TEXT NOT NULL DEFAULT 'PER_ITEM'","effective_from TEXT","effective_to TEXT","status TEXT NOT NULL DEFAULT 'GENERATED'","commission_mode TEXT NOT NULL DEFAULT 'ITEM'","profile_key TEXT","supersedes_profile_id INTEGER","commission_technique TEXT","formula_expression TEXT"].forEach(def => { const [name] = def.split(' '); this.ensureColumn('consultant_commission_profiles', name, def.substring(name.length + 1)); });
    this.ensureColumn('bill_items', 'commission_approved_at', 'TEXT');
    this.ensureColumn('bill_items', 'commission_paid_at', 'TEXT');
    this.ensureColumn('bill_items', 'commission_hold_reason', 'TEXT');
    this.ensureColumn('bill_items', 'commission_settlement_id', 'INTEGER');
    this.ensureColumn('bill_items', 'commission_formula', 'TEXT');
    this.ensureColumn('bill_items', 'commission_formula_values', 'TEXT');
    this.ensureColumn('bill_items', 'commission_group_id', 'INTEGER');
    this.ensureColumn('bill_items', 'commission_rule_version', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('bill_items', 'bill_discount_share', 'REAL NOT NULL DEFAULT 0');
    this.db.exec(`CREATE TABLE IF NOT EXISTS commission_groups(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT,
      description TEXT,
      calculation_type TEXT NOT NULL DEFAULT 'PERCENT_NET',
      rate REAL NOT NULL DEFAULT 0,
      fixed_amount REAL NOT NULL DEFAULT 0,
      formula_type TEXT NOT NULL DEFAULT 'PREDEFINED',
      formula_expression TEXT,
      discount_basis TEXT NOT NULL DEFAULT 'AFTER_DISCOUNT',
      profile_mode TEXT NOT NULL DEFAULT 'PROFILE_ONLY',
      min_commission REAL NOT NULL DEFAULT 0,
      max_commission REAL NOT NULL DEFAULT 0,
      effective_from TEXT,
      effective_to TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes'))
    );
    CREATE TABLE IF NOT EXISTS commission_group_items(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      item_type TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      UNIQUE(group_id,item_type,item_id),
      FOREIGN KEY(group_id) REFERENCES commission_groups(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS consultant_commission_group_assignments(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consultant_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      priority INTEGER NOT NULL DEFAULT 100,
      custom_formula TEXT,
      custom_rate REAL,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(consultant_id,group_id),
      FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE,
      FOREIGN KEY(group_id) REFERENCES commission_groups(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_commission_group_item ON commission_group_items(item_type,item_id);
    CREATE INDEX IF NOT EXISTS idx_consultant_group ON consultant_commission_group_assignments(consultant_id,active,priority);`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS commission_settlements(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_no TEXT NOT NULL UNIQUE,
      consultant_id INTEGER NOT NULL,
      settlement_date TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
      amount REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      reference_no TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
      FOREIGN KEY(consultant_id) REFERENCES consultants(id)
    );
    CREATE TABLE IF NOT EXISTS commission_settlement_items(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_id INTEGER NOT NULL,
      bill_item_id INTEGER NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      FOREIGN KEY(settlement_id) REFERENCES commission_settlements(id) ON DELETE CASCADE,
      FOREIGN KEY(bill_item_id) REFERENCES bill_items(id)
    );
    CREATE INDEX IF NOT EXISTS idx_bill_items_commission_status ON bill_items(commission_status);
    CREATE INDEX IF NOT EXISTS idx_commission_settlement_consultant ON commission_settlements(consultant_id, settlement_date);
    CREATE TABLE IF NOT EXISTS commission_rule_history(id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, commission_profile_id INTEGER NOT NULL, used_until TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS commission_adjustments(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consultant_id INTEGER NOT NULL,
      bill_id INTEGER, bill_no TEXT, bill_item_id INTEGER, item_name TEXT, settlement_id INTEGER,
      amount REAL NOT NULL DEFAULT 0,
      remaining REAL NOT NULL DEFAULT 0,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS commission_settlement_adjustments(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_id INTEGER NOT NULL,
      adjustment_id INTEGER NOT NULL,
      amount REAL NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_commission_adjustments ON commission_adjustments(consultant_id,status);`);
    // amount is what was paid out: gross_amount less adjustment_amount and tds_amount. Older rows have gross_amount 0.
    for (const col of ['gross_amount', 'adjustment_amount', 'tds_percent', 'tds_amount']) this.ensureColumn('commission_settlements', col, 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('commission_settlements', 'status', "TEXT NOT NULL DEFAULT 'PAID'");
    this.ensureColumn('commission_settlements', 'voided_at', 'TEXT');
    this.ensureColumn('commission_settlements', 'void_reason', 'TEXT');
    this.ensureColumn('consultant_commission_rules', 'custom_type', 'TEXT');
    this.ensureColumn('consultant_commission_rules', 'custom_value', 'REAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS consultant_item_rates(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consultant_id INTEGER NOT NULL,
      item_type TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      selling_rate REAL,
      cpt TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
      UNIQUE(consultant_id, item_type, item_id),
      FOREIGN KEY(consultant_id) REFERENCES consultants(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_item_rates ON consultant_item_rates(consultant_id, item_type, item_id);`);
    this.ensureColumn('consultant_item_rates', 'cpt', 'TEXT');
    this.ensureColumn('consultant_item_rates', 'selling_rate', 'REAL');
    // Clear accrued commission on bills that still have dues (rule: earn only when fully settled).
    this.db.prepare(`UPDATE bill_items
      SET commission_amount=0,
          profit_amount=ROUND(MAX(0, COALESCE(net_amount,0) - COALESCE(bill_discount_share,0) - COALESCE(running_cost,0) - COALESCE(extra_deduction,0)), 2),
          commission_rule_source=CASE
            WHEN TRIM(COALESCE(commission_profile_name,''))<>'' OR TRIM(COALESCE(commission_rule_source,''))<>''
            THEN 'Awaiting full bill settlement'
            ELSE commission_rule_source
          END
      WHERE COALESCE(commission_amount,0)>0
        AND UPPER(COALESCE(commission_status,'GENERATED')) NOT IN ('PAID','CANCELLED','REVERSAL_PENDING')
        AND bill_id IN (SELECT id FROM bills WHERE COALESCE(due,0)>0 AND UPPER(COALESCE(status,''))<>'CANCELLED')`).run();
  }

  /** Referrers are doctors, hospitals or referral laboratories, all kept in `consultants`. */
  protected ensureReferrerColumns() {
    this.ensureColumn('consultants', 'kind', "TEXT NOT NULL DEFAULT 'CONSULTANT'");
    this.ensureColumn('consultants', 'code', 'TEXT');
    this.ensureColumn('consultants', 'landline', 'TEXT');
    this.ensureColumn('consultants', 'address', 'TEXT');
    this.ensureColumn('consultants', 'hospital_id', 'INTEGER');
    this.ensureColumn('consultants', 'commission_model', "TEXT NOT NULL DEFAULT 'HOSPITAL'");
    // The hospital's doctor on the bill, and who earns when that is not the referrer itself (0 = nobody).
    this.ensureColumn('bills', 'doctor_id', 'INTEGER');
    this.ensureColumn('bills', 'commission_owner_id', 'INTEGER');
  }

  protected normalizeReferrerKind(value: any): 'CONSULTANT' | 'INSTITUTION' | 'LABORATORY' {
    const v = String(value || '').toUpperCase();
    return v === 'INSTITUTION' || v === 'LABORATORY' ? v : 'CONSULTANT';
  }

  /** Who earns commission on a bill: its referrer, or the hospital's doctor when the hospital is set up that way. */
  protected commissionOwnerFor(consultantId: any, doctorId: any): number | null {
    const id = Number(consultantId || 0);
    if (!id) return null;
    this.ensureReferrerColumns();
    const row = this.db.prepare('SELECT kind,commission_model FROM consultants WHERE id=?').get(id) as any;
    return row?.kind === 'INSTITUTION' && row.commission_model === 'DOCTOR' ? Number(doctorId || 0) : id;
  }

  /** The referrer earning commission on bill `b`. */
  protected static readonly OWNER_SQL = 'COALESCE(b.commission_owner_id,b.consultant_id)';

  listConsultantItemRates(consultantId: number) {
    this.ensureCommissionSchema();
    const id = Number(consultantId || 0);
    if (!id) return [];
    return this.db.prepare(`SELECT cir.*,
        CASE WHEN cir.item_type='TEST' THEN COALESCE(t.display_name,t.name) ELSE COALESCE(p.display_name,p.name) END item_name,
        CASE WHEN cir.item_type='TEST' THEN t.code ELSE p.code END item_code,
        CASE WHEN cir.item_type='TEST' THEN COALESCE(t.price,0) ELSE COALESCE(p.price,0) END master_price
      FROM consultant_item_rates cir
      LEFT JOIN tests t ON cir.item_type='TEST' AND t.id=cir.item_id
      LEFT JOIN profiles p ON cir.item_type='PROFILE' AND p.id=cir.item_id
      WHERE cir.consultant_id=?
      ORDER BY item_name`).all(id);
  }

  saveConsultantItemRates(payload: any = {}) {
    this.ensureCommissionSchema();
    const consultantId = Number(payload.consultant_id || 0);
    if (!consultantId) throw new Error('Consultant is required.');
    const consultant = this.db.prepare('SELECT id FROM consultants WHERE id=?').get(consultantId) as any;
    if (!consultant) throw new Error('Consultant not found.');
    const rates = Array.isArray(payload.rates) ? payload.rates : [];
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM consultant_item_rates WHERE consultant_id=?').run(consultantId);
      const ins = this.db.prepare(`INSERT INTO consultant_item_rates(consultant_id,item_type,item_id,selling_rate,cpt,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?)`);
      for (const r of rates) {
        const itemType = String(r.item_type || '').toUpperCase();
        const itemId = Number(r.item_id || 0);
        if ((itemType !== 'TEST' && itemType !== 'PROFILE') || !itemId) continue;
        const rateRaw = r.selling_rate;
        const hasRate = rateRaw !== null && rateRaw !== undefined && String(rateRaw).trim() !== '';
        const sellingRate = hasRate ? Math.max(0, Number(rateRaw) || 0) : null;
        const cpt = String(r.cpt || '').trim() || null;
        if (sellingRate === null && !cpt) continue;
        ins.run(consultantId, itemType, itemId, sellingRate, cpt, now, now);
      }
      if (Array.isArray(payload.commissions)) this.replaceItemCommissions(consultantId, payload.commissions);
    });
    tx();
    this.audit('commission.item-rates.save', JSON.stringify({ consultantId, count: rates.length }));
    return this.listConsultantItemRates(consultantId);
  }

  /** Commission set for single tests or profiles: a % of the line after its own discount, or an amount for each quantity. */
  protected replaceItemCommissions(consultantId: number, rows: any[]) {
    const wanted = new Map<string, { type: string; value: number }>();
    for (const r of rows) {
      const itemType = String(r.item_type || '').toUpperCase(), itemId = Number(r.item_id || 0);
      if ((itemType !== 'TEST' && itemType !== 'PROFILE') || !itemId || r.value === null || r.value === undefined || String(r.value).trim() === '') continue;
      const type = String(r.type || '').toUpperCase() === 'AMOUNT' ? 'AMOUNT' : 'PERCENT', value = Number(r.value);
      if (!Number.isFinite(value) || value < 0) throw new Error('Commission must be zero or more.');
      if (type === 'PERCENT' && value > 100) throw new Error('A percentage commission cannot be over 100%.');
      wanted.set(`${itemType}:${itemId}`, { type, value });
    }
    const existing = this.db.prepare('SELECT * FROM consultant_commission_rules WHERE consultant_id=? ORDER BY id').all(consultantId) as any[];
    const set = this.db.prepare('UPDATE consultant_commission_rules SET custom_type=?,custom_value=?,action=? WHERE id=?');
    for (const rule of existing) {
      const key = `${String(rule.item_type).toUpperCase()}:${rule.item_id}`, w = wanted.get(key);
      if (w) { set.run(w.type, w.value, rule.commission_profile_id ? 'USE_PROFILE' : 'CUSTOM', rule.id); wanted.delete(key); }
      else if (rule.custom_value !== null && rule.custom_value !== undefined) {
        if (rule.action === 'CUSTOM') this.db.prepare('DELETE FROM consultant_commission_rules WHERE id=?').run(rule.id);
        else set.run(null, null, rule.action, rule.id);
      }
    }
    const ins = this.db.prepare("INSERT INTO consultant_commission_rules(consultant_id,item_type,item_id,action,custom_type,custom_value) VALUES(?,?,?,'CUSTOM',?,?)");
    for (const [key, w] of wanted) { const [type, id] = key.split(':'); ins.run(consultantId, type, Number(id), w.type, w.value); }
  }

  /** Resolve consultant selling rate for a billed item; null = use master. */
  resolveConsultantSellingRate(consultantId: number, itemType: string, itemId: number): number | null {
    this.ensureCommissionSchema();
    const cid = Number(consultantId || 0);
    const type = String(itemType || '').toUpperCase();
    const id = Number(itemId || 0);
    if (!cid || !id || (type !== 'TEST' && type !== 'PROFILE')) return null;
    const exact = this.db.prepare(`SELECT selling_rate FROM consultant_item_rates
      WHERE consultant_id=? AND item_type=? AND item_id=?`).get(cid, type, id) as any;
    if (exact && exact.selling_rate !== null && exact.selling_rate !== undefined) {
      return Math.max(0, Number(exact.selling_rate) || 0);
    }
    // Duplicate catalog names (e.g. two "Blood Sugar Random") — reuse rate from same-name sibling.
    const nameSql = type === 'PROFILE'
      ? `SELECT lower(trim(COALESCE(display_name, name, ''))) n FROM profiles WHERE id=?`
      : `SELECT lower(trim(COALESCE(display_name, name, ''))) n FROM tests WHERE id=?`;
    const nameRow = this.db.prepare(nameSql).get(id) as any;
    const name = String(nameRow?.n || '').trim();
    if (!name) return null;
    const siblingSql = type === 'PROFILE'
      ? `SELECT cir.selling_rate FROM consultant_item_rates cir
           JOIN profiles p ON p.id=cir.item_id
          WHERE cir.consultant_id=? AND cir.item_type='PROFILE' AND cir.item_id<>?
            AND cir.selling_rate IS NOT NULL
            AND lower(trim(COALESCE(p.display_name, p.name, '')))=?`
      : `SELECT cir.selling_rate FROM consultant_item_rates cir
           JOIN tests t ON t.id=cir.item_id
          WHERE cir.consultant_id=? AND cir.item_type='TEST' AND cir.item_id<>?
            AND cir.selling_rate IS NOT NULL
            AND lower(trim(COALESCE(t.display_name, t.name, '')))=?`;
    const siblings = this.db.prepare(siblingSql).all(cid, id, name) as any[];
    if (!siblings.length) return null;
    const rates = siblings.map(s => Math.max(0, Number(s.selling_rate) || 0));
    const first = rates[0];
    if (rates.every(r => Math.abs(r - first) < 0.009)) return first;
    return null;
  }

  protected masterCatalogPrice(itemType: string, itemId: number): number {
    const type = String(itemType || '').toUpperCase();
    const id = Number(itemId || 0);
    if (!id) return 0;
    if (type === 'PROFILE') {
      const row = this.db.prepare('SELECT COALESCE(price,0) price FROM profiles WHERE id=?').get(id) as any;
      return Math.max(0, Number(row?.price) || 0);
    }
    const row = this.db.prepare('SELECT COALESCE(price,0) price FROM tests WHERE id=?').get(id) as any;
    return Math.max(0, Number(row?.price) || 0);
  }

  /** Active group covering this item for the consultant (one-plan check). */
  protected findConsultantGroupPlanForItem(consultantId: number, itemType: string, itemId: number, excludeGroupId = 0): any {
    return this.db.prepare(`SELECT g.id group_id, g.name group_name
      FROM consultant_commission_group_assignments a
      JOIN commission_groups g ON g.id=a.group_id
      JOIN commission_group_items gi ON gi.group_id=g.id
      WHERE a.consultant_id=? AND a.active=1 AND g.active=1
        AND gi.item_type=? AND gi.item_id=?
        AND (?=0 OR g.id<>?)
      LIMIT 1`).get(consultantId, String(itemType || '').toUpperCase(), Number(itemId || 0), excludeGroupId, excludeGroupId) as any;
  }

  /** Item already in another active group (global uniqueness across groups). */
  protected findOtherGroupForItem(itemType: string, itemId: number, excludeGroupId = 0): any {
    return this.db.prepare(`SELECT g.id group_id, g.name group_name
      FROM commission_group_items gi
      JOIN commission_groups g ON g.id=gi.group_id
      WHERE gi.item_type=? AND gi.item_id=? AND g.active=1 AND (?=0 OR g.id<>?)
      LIMIT 1`).get(String(itemType || '').toUpperCase(), Number(itemId || 0), excludeGroupId, excludeGroupId) as any;
  }

  protected findConsultantExceptionForItem(consultantId: number, itemType: string, itemId: number): any {
    return this.db.prepare(`SELECT id, action FROM consultant_commission_rules
      WHERE consultant_id=? AND item_type=? AND item_id=? LIMIT 1`)
      .get(consultantId, String(itemType || '').toUpperCase(), Number(itemId || 0)) as any;
  }


  protected ensureOperationsSchema() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS vendors(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT, address TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS inventory_items(id INTEGER PRIMARY KEY AUTOINCREMENT, item_code TEXT, item_name TEXT NOT NULL, category TEXT, unit TEXT, reorder_level REAL NOT NULL DEFAULT 0, current_stock REAL NOT NULL DEFAULT 0, average_cost REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS purchases(id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_no TEXT, vendor_id INTEGER, purchase_date TEXT NOT NULL DEFAULT (date('now','+330 minutes')), invoice_no TEXT, subtotal REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, due REAL NOT NULL DEFAULT 0, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(vendor_id) REFERENCES vendors(id));
CREATE TABLE IF NOT EXISTS purchase_items(id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_id INTEGER NOT NULL, inventory_item_id INTEGER NOT NULL, batch_no TEXT, expiry_date TEXT, quantity REAL NOT NULL DEFAULT 0, rate REAL NOT NULL DEFAULT 0, amount REAL NOT NULL DEFAULT 0, FOREIGN KEY(purchase_id) REFERENCES purchases(id) ON DELETE CASCADE, FOREIGN KEY(inventory_item_id) REFERENCES inventory_items(id));
CREATE TABLE IF NOT EXISTS inventory_movements(id INTEGER PRIMARY KEY AUTOINCREMENT, inventory_item_id INTEGER NOT NULL, movement_type TEXT NOT NULL, quantity REAL NOT NULL DEFAULT 0, rate REAL NOT NULL DEFAULT 0, amount REAL NOT NULL DEFAULT 0, reference_type TEXT, reference_id INTEGER, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(inventory_item_id) REFERENCES inventory_items(id));
CREATE TABLE IF NOT EXISTS test_reagent_consumption(id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, inventory_item_id INTEGER NOT NULL, quantity_per_test REAL NOT NULL DEFAULT 0, wastage_percent REAL NOT NULL DEFAULT 0, cost_per_test REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, UNIQUE(test_id, inventory_item_id), FOREIGN KEY(test_id) REFERENCES tests(id) ON DELETE CASCADE, FOREIGN KEY(inventory_item_id) REFERENCES inventory_items(id));
CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY AUTOINCREMENT, expense_date TEXT NOT NULL DEFAULT (date('now','+330 minutes')), category TEXT NOT NULL, description TEXT, amount REAL NOT NULL DEFAULT 0, payment_mode TEXT NOT NULL DEFAULT 'Cash', paid_to TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY AUTOINCREMENT, payment_date TEXT NOT NULL DEFAULT (date('now','+330 minutes')), party_type TEXT NOT NULL DEFAULT 'VENDOR', party_id INTEGER, party_name TEXT, amount REAL NOT NULL DEFAULT 0, payment_mode TEXT NOT NULL DEFAULT 'Cash', reference_no TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS payment_allocations(id INTEGER PRIMARY KEY AUTOINCREMENT, payment_id INTEGER NOT NULL, purchase_id INTEGER, bill_id INTEGER, allocated_amount REAL NOT NULL DEFAULT 0, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(payment_id) REFERENCES payments(id) ON DELETE CASCADE, FOREIGN KEY(purchase_id) REFERENCES purchases(id));
CREATE TABLE IF NOT EXISTS outsource_vendors(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT, address TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS outsource_test_rates(id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, outsource_vendor_id INTEGER NOT NULL, vendor_rate REAL NOT NULL DEFAULT 0, billing_rate REAL NOT NULL DEFAULT 0, commission_allowed INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, UNIQUE(test_id,outsource_vendor_id), FOREIGN KEY(test_id) REFERENCES tests(id), FOREIGN KEY(outsource_vendor_id) REFERENCES outsource_vendors(id));
CREATE TABLE IF NOT EXISTS outsource_cases(id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER, test_id INTEGER NOT NULL, outsource_vendor_id INTEGER NOT NULL, sent_date TEXT NOT NULL DEFAULT (date('now','+330 minutes')), expected_date TEXT, received_date TEXT, status TEXT NOT NULL DEFAULT 'SENT', vendor_cost REAL NOT NULL DEFAULT 0, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(bill_id) REFERENCES bills(id), FOREIGN KEY(test_id) REFERENCES tests(id), FOREIGN KEY(outsource_vendor_id) REFERENCES outsource_vendors(id));`);
    this.ensureColumn('vendors', 'gstin', 'TEXT');
    this.db.exec(`CREATE TABLE IF NOT EXISTS inventory_batches(id INTEGER PRIMARY KEY AUTOINCREMENT, inventory_item_id INTEGER NOT NULL, batch_no TEXT NOT NULL, expiry_date TEXT, quantity REAL NOT NULL DEFAULT 0, rate REAL NOT NULL DEFAULT 0, amount REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), UNIQUE(inventory_item_id,batch_no), FOREIGN KEY(inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE);`);
    this.ensureColumn('inventory_items', 'hsn_code', 'TEXT');
    this.ensureColumn('inventory_items', 'gst_percent', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('inventory_items', 'batch_expiry_required', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('inventory_items', 'maintain_batch', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('inventory_items', 'maintain_expiry', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('inventory_items', 'pack_size', 'REAL NOT NULL DEFAULT 1');
    this.ensureColumn('inventory_items', 'pack_unit', 'TEXT');
    this.ensureColumn('inventory_items', 'purchase_unit', 'TEXT');
    this.ensureColumn('inventory_items', 'brand', 'TEXT');
    this.ensureColumn('inventory_items', 'effective_from', 'TEXT');
    this.ensureColumn('inventory_items', 'effective_to', 'TEXT');
    this.db.exec(`CREATE TABLE IF NOT EXISTS operation_units(id INTEGER PRIMARY KEY AUTOINCREMENT, unit_name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS operation_brands(id INTEGER PRIMARY KEY AUTOINCREMENT, brand_name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS operation_hsns(id INTEGER PRIMARY KEY AUTOINCREMENT, hsn_code TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS inventory_item_versions(id INTEGER PRIMARY KEY AUTOINCREMENT, inventory_item_id INTEGER NOT NULL, effective_from TEXT NOT NULL, effective_to TEXT, item_code TEXT, item_name TEXT NOT NULL, brand TEXT, category TEXT, unit TEXT, pack_unit TEXT, purchase_unit TEXT, pack_size REAL NOT NULL DEFAULT 1, hsn_code TEXT, gst_percent REAL NOT NULL DEFAULT 0, batch_expiry_required INTEGER NOT NULL DEFAULT 0, maintain_batch INTEGER NOT NULL DEFAULT 0, maintain_expiry INTEGER NOT NULL DEFAULT 0, reorder_level REAL NOT NULL DEFAULT 0, average_cost REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE);`);
    this.db.prepare('UPDATE inventory_items SET maintain_batch=1, maintain_expiry=1 WHERE batch_expiry_required=1 AND maintain_batch=0 AND maintain_expiry=0').run();
    this.seedInventoryItemVersions();
    this.ensureColumn('purchase_items', 'hsn_code', 'TEXT');
    this.ensureColumn('purchase_items', 'gst_percent', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'discount_type', "TEXT NOT NULL DEFAULT 'PERCENT'");
    this.ensureColumn('purchase_items', 'discount_value', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'final_rate', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'taxable_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'tax_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'line_total', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('purchase_items', 'item_code_snapshot', 'TEXT');
    this.ensureColumn('purchase_items', 'item_name_snapshot', 'TEXT');
    this.ensureColumn('purchase_items', 'brand_snapshot', 'TEXT');
    this.ensureColumn('purchase_items', 'unit_snapshot', 'TEXT');
    this.ensureColumn('purchase_items', 'inventory_version_id', 'INTEGER');
    this.ensureColumn('purchase_items', 'pack_size_snapshot', 'REAL NOT NULL DEFAULT 1');
    this.ensureColumn('purchase_items', 'pack_unit_snapshot', 'TEXT');
    this.ensureColumn('purchase_items', 'purchase_unit_snapshot', 'TEXT');
    this.ensureColumn('purchase_items', 'batch_splits_json', 'TEXT');
    this.ensureColumn('test_reagent_consumption', 'consumption_method', "TEXT NOT NULL DEFAULT 'QTY_PER_TEST'");
    this.ensureColumn('test_reagent_consumption', 'qty_unit', 'TEXT');
    this.ensureColumn('test_reagent_consumption', 'tests_per_pack', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('test_reagent_consumption', 'include_control', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('test_reagent_consumption', 'control_tests_count', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('test_reagent_consumption', 'control_frequency', "TEXT NOT NULL DEFAULT 'DAY'");
    this.ensureColumn('test_reagent_consumption', 'expected_tests_count', 'REAL NOT NULL DEFAULT 1');
    this.ensureColumn('test_reagent_consumption', 'expected_tests_frequency', "TEXT NOT NULL DEFAULT 'DAY'");
    this.ensureColumn('inventory_movements', 'batch_no', 'TEXT');
    this.ensureColumn('inventory_movements', 'expiry_date', 'TEXT');
    this.ensureColumn('inventory_movements', 'effective_date', 'TEXT');
    this.ensureColumn('purchases', 'effective_purchase_date', 'TEXT');
  }


  protected ensureAdvancedTestMasterSchema() {
    this.ensureColumn('tests', 'display_name', 'TEXT');
    this.ensureColumn('tests', 'running_cost', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'outsourced_test', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'vendor_cost', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'commission_allowed', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('tests', 'result_data_type', "TEXT NOT NULL DEFAULT 'NUMBER'");
    this.ensureColumn('tests', 'input_control_type', "TEXT NOT NULL DEFAULT 'TEXTBOX'");
    this.ensureColumn('tests', 'result_mode', "TEXT NOT NULL DEFAULT 'DIRECT'");
    this.ensureColumn('tests', 'billing_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'report_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'search_keywords', 'TEXT');
    this.ensureColumn('tests', 'method_id', 'INTEGER');
    this.ensureColumn('tests', 'decimal_places', 'INTEGER NOT NULL DEFAULT 2');
    this.ensureColumn('tests', 'rounding_mode', "TEXT NOT NULL DEFAULT 'NEAREST'");
    this.ensureColumn('tests', 'number_format', "TEXT NOT NULL DEFAULT 'NONE'");
    this.ensureColumn('tests', 'predefined_formula_key', 'TEXT');
    this.ensureColumn('tests', 'output_operator', "TEXT NOT NULL DEFAULT '+'");
    this.ensureColumn('tests', 'output_constant', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'interpretation_enabled', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'interpretation_text', 'TEXT');
    this.ensureColumn('tests', 'active_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('tests', 'highlight_parameter', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'start_new_page', 'INTEGER NOT NULL DEFAULT 0');
    // Chosen in Masters: the report prints no unit / no reference for this test.
    this.ensureColumn('tests', 'no_unit', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'no_reference', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('departments', 'page_break_after', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('tests', 'collection_rule', "TEXT NOT NULL DEFAULT 'NORMAL'");
    this.ensureColumn('tests', 'fasting_hours', 'INTEGER NOT NULL DEFAULT 8');
    this.ensureColumn('tests', 'collection_gap_minutes', 'INTEGER NOT NULL DEFAULT 120');
    this.ensureColumn('tests', 'collection_dependency', "TEXT NOT NULL DEFAULT 'NONE'");
    this.ensureColumn('tests', 'same_specimen_allowed', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('tests', 'collection_instruction', 'TEXT');
    this.ensureColumn('report_items', 'highlight_parameter', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('report_items', 'heading_kind', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('report_items', 'source_profile_id', 'INTEGER');
    this.ensureColumn('report_items', 'source_profile_name', 'TEXT');
    this.ensureColumn('report_items', 'flag_status', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('report_items', 'flag_source', "TEXT NOT NULL DEFAULT 'AUTO'");
    this.ensureColumn('report_items', 'flag_display', "TEXT NOT NULL DEFAULT 'ARROW'");
    this.ensureColumn('report_items', 'is_critical', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('report_items', 'critical_message', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('report_items', 'formula_status', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('report_items', 'result_status', "TEXT NOT NULL DEFAULT 'PENDING'");
    this.ensureColumn('report_items', 'selected_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('report_items', 'report_order_override', 'REAL');
    this.ensureColumn('report_items', 'group_order_override', 'REAL');
    this.ensureColumn('report_items', 'history_on_report_json', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('report_items', 'recheck_mode', "TEXT NOT NULL DEFAULT 'NONE'");
    this.ensureColumn('report_items', 'recheck_status', "TEXT NOT NULL DEFAULT 'NONE'");
    this.ensureColumn('report_items', 'recheck_requested_at', 'TEXT');
    this.ensureColumn('report_items', 'recheck_remarks', 'TEXT');
    this.ensureColumn('report_items', 'recheck_vendor_id', 'INTEGER');
    this.ensureColumn('report_items', 'recheck_reverted_at', 'TEXT');
    this.ensureColumn('report_items', 'recheck_prev_collection_status', 'TEXT');
    this.ensureColumn('report_items', 'recheck_prev_collection_mode', 'TEXT');
    this.ensureColumn('report_items', 'recheck_prev_final_result_source', 'TEXT');
    this.ensureColumn('profiles', 'display_name', 'TEXT');
    this.ensureColumn('profiles', 'active_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('profiles', 'report_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'interpretation_enabled', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'interpretation_text', 'TEXT');
    this.ensureColumn('profiles', 'department_id', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'show_profile_name', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('profiles', 'start_new_page', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'break_page_after', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'ordering_mode', "TEXT NOT NULL DEFAULT 'MANUAL'");
    this.ensureProfileBuilderSchema();
    this.db.exec(`
CREATE TABLE IF NOT EXISTS specimen_types(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, code TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS test_specimen_mappings(id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, specimen_type_id INTEGER NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, display_order INTEGER NOT NULL DEFAULT 1000, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), UNIQUE(test_id, specimen_type_id), FOREIGN KEY(test_id) REFERENCES tests(id) ON DELETE CASCADE, FOREIGN KEY(specimen_type_id) REFERENCES specimen_types(id));
CREATE TABLE IF NOT EXISTS test_methods(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')));
CREATE TABLE IF NOT EXISTS test_result_options(id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, option_value TEXT NOT NULL, option_label TEXT, display_order INTEGER NOT NULL DEFAULT 1000, is_default INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), UNIQUE(test_id, option_value), FOREIGN KEY(test_id) REFERENCES tests(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS test_reference_ranges(id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, gender TEXT NOT NULL DEFAULT 'ALL', age_min REAL, age_max REAL, age_unit TEXT NOT NULL DEFAULT 'YEARS', lower_limit REAL, upper_limit REAL, reference_text TEXT, flag_enabled INTEGER NOT NULL DEFAULT 1, critical_low REAL, critical_high REAL, display_order INTEGER NOT NULL DEFAULT 1000, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(test_id) REFERENCES tests(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS test_formulas(id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, formula_expression TEXT NOT NULL, rounding_decimals INTEGER NOT NULL DEFAULT 2, allow_manual_override INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(test_id) REFERENCES tests(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS test_formula_variables(id INTEGER PRIMARY KEY AUTOINCREMENT, formula_id INTEGER NOT NULL, variable_key TEXT NOT NULL, source_test_id INTEGER NOT NULL, UNIQUE(formula_id, variable_key), FOREIGN KEY(formula_id) REFERENCES test_formulas(id) ON DELETE CASCADE, FOREIGN KEY(source_test_id) REFERENCES tests(id));
CREATE INDEX IF NOT EXISTS idx_tests_report_order ON tests(department_id, report_order, name);
CREATE INDEX IF NOT EXISTS idx_tests_billing_order ON tests(department_id, billing_order, name);
`);
    this.ensureColumn('test_formulas', 'predefined_formula_key', 'TEXT');
    this.ensureColumn('test_formulas', 'rounding_mode', "TEXT NOT NULL DEFAULT 'NEAREST'");
    this.db.prepare(`UPDATE tests SET input_control_type='OPTION'
      WHERE UPPER(REPLACE(COALESCE(input_control_type,''),'-','_')) IN ('DROPDOWN','RADIO','CHECKBOX','SELECT','OPTION_SELECT','SEARCH_SELECT','SEARCHSELECT')`).run();
    // Calculated results must be editable in typing — migrate legacy readonly control type.
    this.db.prepare(`UPDATE tests SET input_control_type='CALCULATED_EDITABLE'
      WHERE UPPER(REPLACE(COALESCE(input_control_type,''),'-','_')) IN ('CALCULATED_READONLY','CALCULATED','CALCULATED_RO')`).run();
    this.db.prepare(`UPDATE tests SET input_control_type='CALCULATED_EDITABLE'
      WHERE UPPER(COALESCE(result_mode,''))='CALCULATED'
        AND UPPER(REPLACE(COALESCE(input_control_type,''),'-','_')) NOT IN ('CALCULATED_EDITABLE','TEXTBOX','NUMERIC')`).run();
    this.db.prepare(`UPDATE test_formulas SET allow_manual_override=1 WHERE COALESCE(allow_manual_override,0)=0`).run();
    this.backfillTestOrders();
  }

  protected backfillTestOrders() {
    const rows = this.db.prepare('SELECT id, department_id, priority, billing_order, report_order FROM tests ORDER BY COALESCE(department_id,0), priority, name').all() as any[];
    const counters = new Map<string, number>();
    const update = this.db.prepare('UPDATE tests SET billing_order=?, report_order=? WHERE id=?');
    for (const row of rows) {
      const dept = String(row.department_id || 0);
      const next = counters.get(dept) || 1000;
      counters.set(dept, next + 1000);
      const billing = +row.billing_order > 0 ? +row.billing_order : (+row.priority > 0 ? +row.priority * 1000 : next);
      const report = +row.report_order > 0 ? +row.report_order : (+row.priority > 0 ? +row.priority * 1000 : next);
      if (!(+row.billing_order > 0) || !(+row.report_order > 0)) update.run(billing, report, row.id);
    }
  }

  protected nextTestOrder(departmentId: any, column: 'billing_order' | 'report_order') {
    const row = this.db.prepare(`SELECT MAX(${column}) max_order FROM tests WHERE COALESCE(department_id,0)=COALESCE(?,0)`).get(departmentId || null) as any;
    const current = +row?.max_order || 0;
    return current > 0 ? current + 1000 : 1000;
  }

  protected ensureHistoryChartGroupSchema() {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS test_history_chart_groups(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes'))
);
CREATE TABLE IF NOT EXISTS test_history_chart_group_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  test_id INTEGER NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 1000,
  is_primary INTEGER NOT NULL DEFAULT 0,
  series_label TEXT,
  UNIQUE(group_id, test_id),
  FOREIGN KEY(group_id) REFERENCES test_history_chart_groups(id) ON DELETE CASCADE,
  FOREIGN KEY(test_id) REFERENCES tests(id)
);
CREATE INDEX IF NOT EXISTS idx_thcgi_test ON test_history_chart_group_items(test_id);
CREATE INDEX IF NOT EXISTS idx_thcgi_group_order ON test_history_chart_group_items(group_id, display_order);
`);
  }

  listHistoryChartGroups(activeOnly = false) {
    this.ensureHistoryChartGroupSchema();
    const where = activeOnly ? 'WHERE COALESCE(g.active,1)=1' : '';
    const groups = this.db.prepare(`SELECT g.* FROM test_history_chart_groups g ${where} ORDER BY lower(g.name), g.id`).all() as any[];
    return groups.map((g: any) => this.hydrateHistoryChartGroup(g));
  }

  getHistoryChartGroup(id: number) {
    this.ensureHistoryChartGroupSchema();
    const gid = +id || 0;
    if (!gid) return null;
    const g = this.db.prepare('SELECT * FROM test_history_chart_groups WHERE id=?').get(gid) as any;
    return g ? this.hydrateHistoryChartGroup(g) : null;
  }

  /** Active group that includes this test, if any (prefer primary membership). */
  findHistoryChartGroupForTest(testId: number) {
    this.ensureHistoryChartGroupSchema();
    const tid = +testId || 0;
    if (!tid) return null;
    const row = this.db.prepare(`
      SELECT g.* FROM test_history_chart_group_items i
      JOIN test_history_chart_groups g ON g.id=i.group_id
      WHERE i.test_id=? AND COALESCE(g.active,1)=1
      ORDER BY COALESCE(i.is_primary,0) DESC, g.id
      LIMIT 1`).get(tid) as any;
    return row ? this.hydrateHistoryChartGroup(row) : null;
  }

  protected hydrateHistoryChartGroup(g: any) {
    const items = this.db.prepare(`
      SELECT i.id, i.group_id, i.test_id, i.display_order, i.is_primary, i.series_label,
        t.code test_code, t.name test_name, t.display_name test_display_name,
        u.name unit_name, COALESCE(t.active,1) test_active
      FROM test_history_chart_group_items i
      JOIN tests t ON t.id=i.test_id
      LEFT JOIN units u ON u.id=t.unit_id
      WHERE i.group_id=?
      ORDER BY i.display_order, i.id`).all(+g.id) as any[];
    return {
      ...g,
      active: +g.active !== 0,
      items: items.map((x: any) => ({
        id: +x.id,
        group_id: +x.group_id,
        test_id: +x.test_id,
        display_order: +x.display_order || 0,
        is_primary: +x.is_primary === 1,
        series_label: String(x.series_label || '').trim(),
        test_code: x.test_code || '',
        test_name: x.test_display_name || x.test_name || '',
        unit_name: x.unit_name || '',
        test_active: +x.test_active !== 0
      }))
    };
  }

  saveHistoryChartGroup(payload: any = {}) {
    this.ensureHistoryChartGroupSchema();
    const name = this.normalizeName(payload.name || '');
    if (!name) throw new Error('Chart link group name is required.');
    let code = this.normalizeName(payload.code || '').toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if (!code) {
      code = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'CHART_GROUP';
    }
    const active = payload.active === false || payload.active === 0 ? 0 : 1;
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const seen = new Set<number>();
    const items: any[] = [];
    for (const raw of rawItems) {
      const testId = +raw.test_id || +raw.id || 0;
      if (!testId || seen.has(testId)) continue;
      const test = this.db.prepare('SELECT id, active FROM tests WHERE id=?').get(testId) as any;
      if (!test?.id) throw new Error(`Test #${testId} was not found.`);
      if (+test.active === 0) throw new Error('All selected tests must be active.');
      seen.add(testId);
      items.push({
        test_id: testId,
        display_order: +raw.display_order || (items.length + 1) * 1000,
        is_primary: !!raw.is_primary,
        series_label: this.normalizeName(raw.series_label || '')
      });
    }
    if (items.length < 2) throw new Error('Select at least two tests for a linked chart group.');
    const primaryCount = items.filter((x) => x.is_primary).length;
    if (primaryCount === 0) items[0].is_primary = true;
    else if (primaryCount > 1) {
      let kept = false;
      for (const it of items) {
        if (it.is_primary && !kept) { kept = true; continue; }
        it.is_primary = false;
      }
    }
    const id = +payload.id || 0;
    const dup = this.db.prepare('SELECT id FROM test_history_chart_groups WHERE lower(code)=lower(?) AND id<>? LIMIT 1').get(code, id || 0) as any;
    if (dup?.id) throw new Error(`Chart link code ${code} already exists.`);
    const now = this.nowIst();
    const tx = this.db.transaction(() => {
      let groupId = id;
      if (groupId) {
        const existing = this.db.prepare('SELECT id FROM test_history_chart_groups WHERE id=?').get(groupId) as any;
        if (!existing?.id) throw new Error('Chart link group not found.');
        this.db.prepare('UPDATE test_history_chart_groups SET code=?, name=?, active=?, updated_at=? WHERE id=?')
          .run(code, name, active, now, groupId);
        this.db.prepare('DELETE FROM test_history_chart_group_items WHERE group_id=?').run(groupId);
      } else {
        groupId = Number(this.db.prepare(
          'INSERT INTO test_history_chart_groups(code,name,active,created_at,updated_at) VALUES(?,?,?,?,?)'
        ).run(code, name, active, now, now).lastInsertRowid);
      }
      const insert = this.db.prepare(
        'INSERT INTO test_history_chart_group_items(group_id,test_id,display_order,is_primary,series_label) VALUES(?,?,?,?,?)'
      );
      items.forEach((it, idx) => {
        insert.run(groupId, it.test_id, it.display_order || (idx + 1) * 1000, it.is_primary ? 1 : 0, it.series_label || null);
      });
      this.audit('masters.history_chart_group.save', `${groupId}:${code}`);
      return groupId;
    });
    return this.getHistoryChartGroup(tx());
  }

  deleteHistoryChartGroup(id: number) {
    this.ensureHistoryChartGroupSchema();
    const gid = +id || 0;
    if (!gid) throw new Error('Group id is required.');
    const row = this.db.prepare('SELECT id, code FROM test_history_chart_groups WHERE id=?').get(gid) as any;
    if (!row?.id) throw new Error('Chart link group not found.');
    this.db.prepare('DELETE FROM test_history_chart_group_items WHERE group_id=?').run(gid);
    this.db.prepare('DELETE FROM test_history_chart_groups WHERE id=?').run(gid);
    this.audit('masters.history_chart_group.delete', `${gid}:${row.code || ''}`);
    return { deleted: true, id: gid };
  }

  /** Soft-deactivate (preferred for lab config that may be referenced). */
  setHistoryChartGroupActive(id: number, active: boolean) {
    this.ensureHistoryChartGroupSchema();
    const gid = +id || 0;
    if (!gid) throw new Error('Group id is required.');
    const now = this.nowIst();
    const info = this.db.prepare('UPDATE test_history_chart_groups SET active=?, updated_at=? WHERE id=?')
      .run(active ? 1 : 0, now, gid);
    if (!info.changes) throw new Error('Chart link group not found.');
    return this.getHistoryChartGroup(gid);
  }

  protected normalizeName(value: string) {
    return String(value || '').trim().replace(/\s+/g, ' ');
  }

  protected richTextPlainText(value: any): string {
    return String(value || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#39;/gi, "'")
      .replace(/&quot;/gi, '"')
      .trim();
  }

  protected hasRichInterpretation(value: any): boolean {
    return !!this.richTextPlainText(value);
  }

  protected findOrCreateMethodId(methodName: string) {
    const name = this.normalizeName(methodName);
    if (!name) return null;
    const existing = this.db.prepare('SELECT id FROM test_methods WHERE lower(name)=lower(?)').get(name) as any;
    if (existing?.id) return existing.id;
    return Number(this.db.prepare('INSERT INTO test_methods(name,is_active,created_at,updated_at) VALUES(?,?,?,?)').run(name, 1, this.nowIst(), this.nowIst()).lastInsertRowid);
  }

  protected ensureNumberSequenceSchema() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS number_sequences(
      kind TEXT PRIMARY KEY,
      next_number INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes'))
    );`);
    this.ensureNumberSequence('patient', 'patients', 'patient_no');
    this.ensureNumberSequence('invoice', 'bills', 'bill_no');
    this.ensureNumberSequence('receipt', 'receipts', 'receipt_no');
  }

  protected ensureNumberSequence(kind: string, table: string, col: string) {
    const existingMax = this.maxExistingNumberForKind(kind, table, col);
    const requiredNext = existingMax + 1;
    const row = this.db.prepare('SELECT next_number FROM number_sequences WHERE kind=?').get(kind) as any;
    if (!row) {
      this.db.prepare('INSERT INTO number_sequences(kind,next_number) VALUES(?,?)').run(kind, requiredNext);
      return;
    }
    if ((+row.next_number || 1) < requiredNext) {
      this.db.prepare('UPDATE number_sequences SET next_number=?,updated_at=? WHERE kind=?').run(requiredNext, this.nowIst(), kind);
    }
  }

  /** Force sequence to max(existing)+1 — can lower after deletes (e.g. drop unused patients). */
  protected resyncNumberSequence(kind: string, table: string, col: string) {
    this.ensureNumberSequenceSchema();
    const existingMax = this.maxExistingNumberForKind(kind, table, col);
    const requiredNext = Math.max(1, existingMax + 1);
    const row = this.db.prepare('SELECT next_number FROM number_sequences WHERE kind=?').get(kind) as any;
    if (!row) {
      this.db.prepare('INSERT INTO number_sequences(kind,next_number) VALUES(?,?)').run(kind, requiredNext);
      return requiredNext;
    }
    this.db.prepare('UPDATE number_sequences SET next_number=?,updated_at=? WHERE kind=?').run(requiredNext, this.nowIst(), kind);
    return requiredNext;
  }

  protected maxExistingNumberForKind(kind: string, table: string, col: string) {
    const prefix = this.getSetting(`${kind}.prefix`, kind === 'invoice' ? 'B' : kind === 'patient' ? 'P' : 'R');
    const suffix = this.getSetting(`${kind}.suffix`, '');
    const rows = this.db.prepare(`SELECT ${col} value FROM ${table}`).all() as any[];
    let max = 0;
    for (const row of rows) {
      const value = String(row.value || '');
      if (prefix && !value.startsWith(prefix)) continue;
      if (suffix && !value.endsWith(suffix)) continue;
      const start = prefix.length;
      const end = suffix ? value.length - suffix.length : value.length;
      const numericPart = value.slice(start, end);
      if (!/^\d+$/.test(numericPart)) continue;
      max = Math.max(max, Number(numericPart));
    }
    return max;
  }

  protected ensurePatientDemographicColumns() {
    this.ensureColumn('patients', 'title', 'TEXT');
    this.ensureColumn('patients', 'dob', 'TEXT');
    this.ensureColumn('patients', 'age_value', 'INTEGER');
    this.ensureColumn('patients', 'age_unit', "TEXT NOT NULL DEFAULT 'YEARS'");
    this.ensureColumn('patients', 'relation_type', 'TEXT');
    this.ensureColumn('patients', 'guardian_name', 'TEXT');
    this.ensureColumn('patients', 'guardian_mobile', 'TEXT');
    this.ensureColumn('patients', 'age_split', 'INTEGER NOT NULL DEFAULT 1');
  }

  protected ensureCancellationSchema() {
    this.ensureColumn('bills', 'cancelled_at', 'TEXT');
    this.ensureColumn('bills', 'cancel_reason', 'TEXT');
    this.ensureColumn('bills', 'refund_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bills', 'refund_mode', "TEXT NOT NULL DEFAULT ''");
    this.db.exec(`CREATE TABLE IF NOT EXISTS refunds(id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL, amount REAL NOT NULL, mode TEXT NOT NULL, reason TEXT, refunded_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')), FOREIGN KEY(bill_id) REFERENCES bills(id));`);
  }

  protected ensureBillingDiscountColumns() {
    this.ensureColumn('bills', 'discount_type', "TEXT NOT NULL DEFAULT 'VALUE'");
    this.ensureColumn('bills', 'discount_value', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bills', 'round_mode', "TEXT NOT NULL DEFAULT 'NONE'");
    this.ensureColumn('bills', 'round_off', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bills', 'cash_received', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bills', 'cash_return', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bills', 'patient_snapshot_json', 'TEXT');
    this.ensureColumn('bill_items', 'discount_type', "TEXT NOT NULL DEFAULT 'VALUE'");
    this.ensureColumn('bill_items', 'discount_value', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bill_items', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('bill_items', 'net_amount', 'REAL NOT NULL DEFAULT 0');
  }

  protected ensureColumn(table: string, column: string, definition: string) {
    const exists = (this.db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some(c => c.name === column);
    if (!exists) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }


  protected ensureProfileBuilderSchema() {
    if ((this as any)._profileBuilderSchemaReady) return;
    this.db.exec(`CREATE TABLE IF NOT EXISTS profile_items(id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL, item_type TEXT NOT NULL DEFAULT 'TEST', test_id INTEGER, child_profile_id INTEGER, header_text TEXT, priority INTEGER NOT NULL DEFAULT 0, side_header TEXT, display_profile_name INTEGER NOT NULL DEFAULT 1, FOREIGN KEY(profile_id) REFERENCES profiles(id) ON DELETE CASCADE, FOREIGN KEY(test_id) REFERENCES tests(id), FOREIGN KEY(child_profile_id) REFERENCES profiles(id));`);
    this.ensureColumn('profiles', 'display_name', 'TEXT');
    this.ensureColumn('profiles', 'active_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('profiles', 'report_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'interpretation_enabled', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'interpretation_text', 'TEXT');
    this.ensureColumn('profiles', 'department_id', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'show_profile_name', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('profiles', 'ordering_mode', "TEXT NOT NULL DEFAULT 'MANUAL'");
    this.ensureColumn('profiles', 'active_for_reporting', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('profiles', 'billing_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'report_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'search_keywords', 'TEXT');
    this.ensureColumn('profiles', 'interpretation_enabled', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'interpretation_text', 'TEXT');
    this.ensureColumn('profiles', 'running_cost', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('profiles', 'running_cost_mode', "TEXT NOT NULL DEFAULT 'AUTO'");
    this.db.exec(`
CREATE INDEX IF NOT EXISTS idx_profile_items_profile_id ON profile_items(profile_id);
CREATE INDEX IF NOT EXISTS idx_profile_items_profile_type ON profile_items(profile_id, item_type);
CREATE INDEX IF NOT EXISTS idx_profiles_list_order ON profiles(billing_order, report_order, priority, name);
CREATE INDEX IF NOT EXISTS idx_profiles_active_billable ON profiles(active, billable, active_for_reporting);
`);
    // One-time legacy migration — never COUNT whole tables on every Masters page click.
    try {
      const migrated = String(this.getSetting('schema.profile_items_migrated', '') || '');
      if (migrated !== '1') {
        const itemCount = Number((this.db.prepare('SELECT COUNT(*) count FROM profile_items').get() as any)?.count || 0);
        let legacyCount = 0;
        try { legacyCount = Number((this.db.prepare('SELECT COUNT(*) count FROM profile_tests').get() as any)?.count || 0); } catch { legacyCount = 0; }
        if (!itemCount && legacyCount) {
          this.db.prepare(`INSERT INTO profile_items(profile_id,item_type,test_id,priority,side_header,display_profile_name)
            SELECT profile_id,'TEST',test_id,priority,side_header,1 FROM profile_tests`).run();
        }
        this.setSetting('schema.profile_items_migrated', '1');
      }
    } catch {}
    (this as any)._profileBuilderSchemaReady = true;
  }

  protected seedDefaults() {
    const defaults: Record<string, string> = {
      'org.name': 'Your Lab Name', 'org.address': 'Lab address', 'org.phone': '', 'org.email': '',
      'report.footer': 'This report is electronically generated.', 'report.background': 'off',
      'backup.path': path.join(app.getPath('documents'), 'LIMS-Professional-Backups'),
      'backup.enabled': 'true',
      'backup.intervalMinutes': '60',
      'backup.onClose': 'true',
      'backup.onStart': 'false',
      'theme': 'dark',
      'patient.prefix': 'P', 'patient.suffix': '', 'patient.padding': '6',
      'invoice.prefix': 'B', 'invoice.suffix': '', 'invoice.padding': '6',
      'receipt.prefix': 'R', 'receipt.suffix': '', 'receipt.padding': '6',
      'patient.honorifics': 'Mr.,Mrs.,Ms.,Miss,Mx.,Baby,Baby Boy,Baby Girl,Master,Kumari,Child,Dr.,Prof.,Rev.,Sr.,Br.,Elder,Baby of',
      'patient.relationTypes': 'Father of,Mother of,Daughter of,Son of,Baby of,Child of,Parent,Guardian,Spouse,Self,Other',
      'patient.requiredFields': 'name',
      'patient.fieldsCaps': 'off',
      'billing.requiredFields': 'items',
      'billing.pdf.logoEnabled': 'false', 'billing.pdf.logoPath': '',
      'billing.pdf.logoPlacement': 'left', 'billing.pdf.logoWidth': '48', 'billing.pdf.logoHeight': '48',
      'billing.pdf.centreName': '', 'billing.pdf.subtitle': 'DIAGNOSTIC CENTRE',
      'billing.pdf.address': '', 'billing.pdf.phone': '', 'billing.pdf.email': '',
      'billing.pdf.invoiceTitle': 'BILL / INVOICE',
      'billing.pdf.footerText': 'This bill is electronically generated.',
      'billing.pdf.thankYouText': 'Thank you for choosing us',
      'billing.pdf.authorisedLabel': 'Authorised Signatory',
      'billing.pdf.fontFamily': 'Roboto', 'billing.pdf.centreNameSize': '24',
      'billing.pdf.subtitleSize': '9', 'billing.pdf.bodySize': '8.8',
      'billing.pdf.patientSize': '9', 'billing.pdf.tableHeaderSize': '8.5',
      'billing.pdf.tableBodySize': '8.5', 'billing.pdf.totalsSize': '9',
      'billing.pdf.footerSize': '8', 'billing.pdf.primaryColor': '#0b3a70',
      'billing.pdf.accentColor': '#0f68b7', 'billing.pdf.textColor': '#0f172a',
      'billing.pdf.borderColor': '#d6e3f2', 'billing.pdf.alternateRowColor': '#f8fbff',
      'billing.pdf.showPhone': 'true', 'billing.pdf.showEmail': 'true',
      'billing.pdf.showAddress': 'true', 'billing.pdf.showPatientAddress': 'true',
      'billing.pdf.showConsultant': 'true', 'billing.pdf.showItemDiscount': 'true',
      'billing.pdf.showAuthorisedSignature': 'true', 'billing.pdf.showThankYou': 'true',
      'analyzer.api.enabled': 'true',
      'analyzer.api.host': '127.0.0.1',
      'analyzer.api.port': '5055',
      'analyzer.api.basePath': '/api/analyzer',
      'analyzer.api.publicUrl': 'http://127.0.0.1:5055/api/analyzer',
      'analyzer.api.logPath': path.join(app.getPath('documents'), 'LIMS-Analyzer-API-Logs'),
      'email.fromName': '',
      'email.fromAddress': '',
      'email.appPassword': '',
      'email.subjectTemplate': 'Lab report {{bill_no}}',
      'email.bodyTemplate': 'Dear {{patient_name}},\n\nYour lab report is ready. Please find the PDF attached.\n\nBill: {{bill_no}}\nInstitution: {{institution_name}}\n\nRegards\n{{lab_name}}',
      'email.recipientDefault': 'patient'
    };
    Object.entries(defaults).forEach(([k, v]) => { if (this.getSetting(k, '') === '') this.setSetting(k, v); });
    if (((this.db.prepare('SELECT COUNT(*) c FROM departments').get() as any).c) === 0) {
      ['HEMATOLOGY','BIOCHEMISTRY','SEROLOGY','URINE','MICROBIOLOGY'].forEach((name, i) => this.saveDepartment({ name, priority: i + 1, active: 1 }));
      ['mg/dL','g/dL','%','cells/cumm','IU/L','mmol/L','10^3/uL','10^6/uL'].forEach(name => this.saveUnit({ name, active: 1 }));
    }
    this.seedSampleBillingMasters();
    try {
      this.seedComprehensiveLabMasters();
    } catch (e: any) {
      console.error('seedComprehensiveLabMasters failed:', e?.message || e);
      this.audit('masters.seed.comprehensive.fail', String(e?.message || e));
    }
  }

  protected seedSampleBillingMasters() {
    const testCount = (this.db.prepare('SELECT COUNT(*) c FROM tests').get() as any).c;
    if (testCount > 0) return;
    const dept = (name: string) => (this.db.prepare('SELECT id FROM departments WHERE name=?').get(name) as any)?.id || null;
    const unit = (name: string) => (this.db.prepare('SELECT id FROM units WHERE name=?').get(name) as any)?.id || null;
    const samples = [
      { code:'HB', name:'Hemoglobin', department_id:dept('HEMATOLOGY'), unit_id:unit('g/dL'), price:120, normal_range:'Male 13-17 / Female 12-15', method:'Photometry', priority:1, side_header:'' },
      { code:'WBC', name:'Total WBC Count', department_id:dept('HEMATOLOGY'), unit_id:unit('cells/cumm'), price:120, normal_range:'4000 - 11000', method:'Automated count', priority:2, side_header:'' },
      { code:'RBC', name:'RBC Count', department_id:dept('HEMATOLOGY'), unit_id:unit('10^6/uL'), price:120, normal_range:'4.5 - 5.5', method:'Automated count', priority:3, side_header:'' },
      { code:'PLT', name:'Platelet Count', department_id:dept('HEMATOLOGY'), unit_id:unit('10^3/uL'), price:120, normal_range:'150 - 450', method:'Automated count', priority:4, side_header:'' },
      { code:'GLU', name:'Blood Sugar Random', department_id:dept('BIOCHEMISTRY'), unit_id:unit('mg/dL'), price:100, normal_range:'70 - 140', method:'GOD-POD', priority:1, side_header:'' },
      { code:'UREA', name:'Urea', department_id:dept('BIOCHEMISTRY'), unit_id:unit('mg/dL'), price:150, normal_range:'15 - 40', method:'Urease', priority:2, side_header:'' },
      { code:'CREA', name:'Creatinine', department_id:dept('BIOCHEMISTRY'), unit_id:unit('mg/dL'), price:150, normal_range:'0.6 - 1.3', method:'Jaffe', priority:3, side_header:'' },
      { code:'SGOT', name:'SGOT / AST', department_id:dept('BIOCHEMISTRY'), unit_id:unit('IU/L'), price:180, normal_range:'Up to 40', method:'IFCC', priority:4, side_header:'' },
      { code:'SGPT', name:'SGPT / ALT', department_id:dept('BIOCHEMISTRY'), unit_id:unit('IU/L'), price:180, normal_range:'Up to 40', method:'IFCC', priority:5, side_header:'' }
    ];
    samples.forEach(t => this.saveTest({ ...t, active: 1, billable: 1 }));
    const testId = (code: string) => (this.db.prepare('SELECT id FROM tests WHERE code=?').get(code) as any)?.id;
    this.saveProfile({ code:'CBC', name:'Complete Blood Count', price:450, priority:1, side_header:'CBC', active:1, billable:1, items:[{ item_type:'HEADER', priority:1, side_header:'CBC' }, ...['HB','WBC','RBC','PLT'].map((code, i)=>({ item_type:'TEST', test_id:testId(code), priority:i+2, side_header:'' }))] });
    this.saveProfile({ code:'RFT', name:'Renal Function Test', price:350, priority:2, side_header:'Renal Function', active:1, billable:1, items:[{ item_type:'HEADER', priority:1, side_header:'Renal Function' }, ...['UREA','CREA'].map((code, i)=>({ item_type:'TEST', test_id:testId(code), priority:i+2, side_header:'' }))] });
    this.saveProfile({ code:'LFT', name:'Liver Function Test Basic', price:450, priority:3, side_header:'Liver Function', active:1, billable:1, items:[{ item_type:'HEADER', priority:1, side_header:'Liver Function' }, ...['SGOT','SGPT'].map((code, i)=>({ item_type:'TEST', test_id:testId(code), priority:i+2, side_header:'' }))] });
  }


  protected seedComprehensiveLabMasters() {
    const seedKey = 'seed.comprehensiveLabMasters.v1';
    if (this.getSetting(seedKey, '') === 'DONE') return;

    const ensureDepartment = (name: string, priority: number, code: string) => {
      const existing = this.db.prepare('SELECT id FROM departments WHERE lower(name)=lower(?) LIMIT 1').get(name) as any;
      if (existing?.id) return existing.id;
      const deptCode = String(code || name).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) || `D${priority}`;
      const hasCode = (this.db.prepare(`PRAGMA table_info(departments)`).all() as any[]).some(c => c.name === 'code');
      if (hasCode) {
        const byCode = this.db.prepare('SELECT id FROM departments WHERE upper(trim(code))=upper(?) LIMIT 1').get(deptCode) as any;
        if (byCode?.id) return byCode.id;
        this.db.prepare('INSERT INTO departments(name,code,priority,active) VALUES(?,?,?,1)').run(name, deptCode, priority);
      } else {
        this.db.prepare('INSERT INTO departments(name,priority,active) VALUES(?,?,1)').run(name, priority);
      }
      return (this.db.prepare('SELECT id FROM departments WHERE lower(name)=lower(?) LIMIT 1').get(name) as any)?.id;
    };
    const ensureUnit = (name: string) => {
      const existing = this.db.prepare('SELECT id FROM units WHERE lower(name)=lower(?) LIMIT 1').get(name) as any;
      if (existing?.id) return existing.id;
      this.db.prepare('INSERT INTO units(name,active) VALUES(?,1)').run(name);
      return (this.db.prepare('SELECT id FROM units WHERE lower(name)=lower(?) LIMIT 1').get(name) as any)?.id;
    };
    const ensureSpecimen = (name: string, code: string) => {
      const existing = this.db.prepare('SELECT id FROM specimen_types WHERE lower(name)=lower(?) LIMIT 1').get(name) as any;
      if (existing?.id) return existing.id;
      this.db.prepare('INSERT INTO specimen_types(name,code,is_active,created_at,updated_at) VALUES(?,?,?,?,?)').run(name, code, 1, this.nowIst(), this.nowIst());
      return (this.db.prepare('SELECT id FROM specimen_types WHERE lower(name)=lower(?) LIMIT 1').get(name) as any)?.id;
    };
    const dept: Record<string, number> = {
      HEM: ensureDepartment('HEMATOLOGY', 1, 'HEM'),
      BIO: ensureDepartment('BIOCHEMISTRY', 2, 'BIO'),
      SER: ensureDepartment('SEROLOGY', 3, 'SER'),
      URI: ensureDepartment('URINE', 4, 'URI'),
      MIC: ensureDepartment('MICROBIOLOGY', 5, 'MIC'),
      IMM: ensureDepartment('IMMUNOLOGY', 6, 'IMM'),
      COAG: ensureDepartment('COAGULATION', 7, 'COAG')
    };
    const unit: Record<string, number> = {};
    ['mg/dL','g/dL','%','cells/cumm','IU/L','U/L','mmol/L','mEq/L','10^3/uL','10^6/uL','/HPF','/LPF','Ratio','seconds','INR','uIU/mL','ng/mL','pg/mL','U/mL','Index','mg/L','mL/min/1.73m2'].forEach(u => unit[u] = ensureUnit(u));
    const spec: Record<string, number> = {
      serum: ensureSpecimen('Serum', 'SER'),
      sst: ensureSpecimen('SST / Gel Serum', 'SST'),
      plasma: ensureSpecimen('Plasma', 'PLA'),
      fluoride: ensureSpecimen('Fluoride Plasma', 'FLU'),
      edta: ensureSpecimen('EDTA Whole Blood', 'EDTA'),
      whole: ensureSpecimen('Whole Blood', 'WB'),
      cit32: ensureSpecimen('Citrate 3.2% Plasma', 'CIT32'),
      cit38: ensureSpecimen('Citrate 3.8% Plasma', 'CIT38'),
      heparin: ensureSpecimen('Heparin Plasma', 'HEP'),
      urine: ensureSpecimen('Urine', 'URI'),
      stool: ensureSpecimen('Stool', 'STL'),
      swab: ensureSpecimen('Swab', 'SWB'),
      nasal: ensureSpecimen('Nasal Swab', 'NSW'),
      throat: ensureSpecimen('Throat Swab', 'TSW')
    };
    const existingTestId = (code: string) => (this.db.prepare('SELECT id FROM tests WHERE lower(code)=lower(?) LIMIT 1').get(code) as any)?.id || 0;
    const testId = (code: string) => existingTestId(code);
    const ref = (low: any, high: any, text: string, criticalLow: any = null, criticalHigh: any = null) => ({ gender:'ALL', lower_limit: low, upper_limit: high, reference_text: text, critical_low: criticalLow, critical_high: criticalHigh, flag_enabled: 1, is_active: 1 });
    const opt = (...values: string[]) => values.map((v, i) => ({ option_value: v, option_label: v, display_order: (i + 1) * 1000, is_active: 1 }));
    const save = (t: any) => {
      const id = existingTestId(t.code);
      const payload = { id, active: 1, billable: 1, active_for_reporting: t.active_for_reporting === false ? 0 : 1, commission_allowed: t.commission_allowed === false ? 0 : 1, result_data_type: 'NUMBER', input_control_type: 'TEXTBOX', result_mode: 'DIRECT', decimal_places: 2, rounding_mode: 'NEAREST', number_format: 'NONE', same_specimen_allowed: true, ...t };
      this.saveTest(payload);
      return existingTestId(t.code);
    };

    const tests: any[] = [
      { code:'HB', name:'Hemoglobin', department_id:dept.HEM, unit_id:unit['g/dL'], price:120, method:'Photometry', priority:1, report_order:1000, normal_range:'Male 13-17 / Female 12-15', reference_ranges:[ref(12,17,'Male 13-17 / Female 12-15',7,20)], specimen_ids:[spec.edta], decimal_places:1, highlight_parameter:1, search_keywords:'hb haemoglobin hemoglobin cbc' },
      { code:'HCT', name:'Packed Cell Volume / Hematocrit', display_name:'PCV / Hematocrit', department_id:dept.HEM, unit_id:unit['%'], price:100, method:'Calculated', priority:2, report_order:2000, normal_range:'36 - 50', reference_ranges:[ref(36,50,'36 - 50 %')], specimen_ids:[spec.edta], decimal_places:1 },
      { code:'RBC', name:'RBC Count', department_id:dept.HEM, unit_id:unit['10^6/uL'], price:120, method:'Automated count', priority:3, report_order:3000, normal_range:'4.0 - 5.5', reference_ranges:[ref(4,5.5,'4.0 - 5.5')], specimen_ids:[spec.edta], decimal_places:2 },
      { code:'WBC', name:'Total WBC Count', department_id:dept.HEM, unit_id:unit['cells/cumm'], price:120, method:'Automated count', priority:4, report_order:4000, normal_range:'4000 - 11000', reference_ranges:[ref(4000,11000,'4000 - 11000',2000,30000)], specimen_ids:[spec.edta], decimal_places:0, highlight_parameter:1 },
      { code:'PLT', name:'Platelet Count', department_id:dept.HEM, unit_id:unit['10^3/uL'], price:120, method:'Automated count', priority:5, report_order:5000, normal_range:'150 - 450', reference_ranges:[ref(150,450,'150 - 450',50,1000)], specimen_ids:[spec.edta], decimal_places:0, highlight_parameter:1 },
      { code:'MCV', name:'MCV', department_id:dept.HEM, unit_id:unit['pg/mL'], price:80, method:'Calculated', priority:6, report_order:6000, normal_range:'80 - 100', reference_ranges:[ref(80,100,'80 - 100 fL')], specimen_ids:[spec.edta], decimal_places:1 },
      { code:'MCH', name:'MCH', department_id:dept.HEM, unit_id:unit['pg/mL'], price:80, method:'Calculated', priority:7, report_order:7000, normal_range:'27 - 33', reference_ranges:[ref(27,33,'27 - 33 pg')], specimen_ids:[spec.edta], decimal_places:1 },
      { code:'MCHC', name:'MCHC', department_id:dept.HEM, unit_id:unit['g/dL'], price:80, method:'Calculated', priority:8, report_order:8000, normal_range:'32 - 36', reference_ranges:[ref(32,36,'32 - 36 g/dL')], specimen_ids:[spec.edta], decimal_places:1 },
      { code:'RDW', name:'RDW-CV', department_id:dept.HEM, unit_id:unit['%'], price:80, method:'Automated count', priority:9, report_order:9000, normal_range:'11.5 - 14.5', reference_ranges:[ref(11.5,14.5,'11.5 - 14.5 %')], specimen_ids:[spec.edta], decimal_places:1 },
      { code:'NEUT', name:'Neutrophils', department_id:dept.HEM, unit_id:unit['%'], price:80, method:'Differential count', priority:10, report_order:10000, normal_range:'40 - 75', reference_ranges:[ref(40,75,'40 - 75 %')], specimen_ids:[spec.edta], decimal_places:0 },
      { code:'LYMPH', name:'Lymphocytes', department_id:dept.HEM, unit_id:unit['%'], price:80, method:'Differential count', priority:11, report_order:11000, normal_range:'20 - 45', reference_ranges:[ref(20,45,'20 - 45 %')], specimen_ids:[spec.edta], decimal_places:0 },
      { code:'EOS', name:'Eosinophils', department_id:dept.HEM, unit_id:unit['%'], price:80, method:'Differential count', priority:12, report_order:12000, normal_range:'1 - 6', reference_ranges:[ref(1,6,'1 - 6 %')], specimen_ids:[spec.edta], decimal_places:0 },
      { code:'MONO', name:'Monocytes', department_id:dept.HEM, unit_id:unit['%'], price:80, method:'Differential count', priority:13, report_order:13000, normal_range:'2 - 10', reference_ranges:[ref(2,10,'2 - 10 %')], specimen_ids:[spec.edta], decimal_places:0 },
      { code:'BASO', name:'Basophils', department_id:dept.HEM, unit_id:unit['%'], price:80, method:'Differential count', priority:14, report_order:14000, normal_range:'0 - 1', reference_ranges:[ref(0,1,'0 - 1 %')], specimen_ids:[spec.edta], decimal_places:0 },
      { code:'ESR', name:'ESR', display_name:'Erythrocyte Sedimentation Rate', department_id:dept.HEM, unit_id:unit['mmol/L'], price:120, method:'Westergren', priority:15, report_order:15000, normal_range:'Male 0-15 / Female 0-20', reference_ranges:[ref(null,20,'Male 0-15 / Female 0-20 mm/hr')], specimen_ids:[spec.cit32, spec.edta], decimal_places:0, search_keywords:'esr westergren' },

      { code:'GLU_F', name:'Blood Sugar Fasting', department_id:dept.BIO, unit_id:unit['mg/dL'], price:100, method:'GOD-POD', priority:1, report_order:101000, normal_range:'70 - 100', reference_ranges:[ref(70,100,'70 - 100')], specimen_ids:[spec.fluoride, spec.serum], decimal_places:0, collection_rule:'FASTING', fasting_hours:8, collection_instruction:'Collect after 8-12 hours fasting.', highlight_parameter:1, search_keywords:'fbs fasting glucose sugar' },
      { code:'GLU_PP', name:'Blood Sugar Post Prandial', display_name:'Blood Sugar PP', department_id:dept.BIO, unit_id:unit['mg/dL'], price:100, method:'GOD-POD', priority:2, report_order:102000, normal_range:'Less than 140', reference_ranges:[ref(null,140,'Less than 140')], specimen_ids:[spec.fluoride, spec.serum], decimal_places:0, collection_rule:'POST_PRANDIAL', collection_gap_minutes:120, collection_dependency:'MEAL_TIME', same_specimen_allowed:false, collection_instruction:'Collect 2 hours after meal.', highlight_parameter:1, search_keywords:'ppbs post prandial glucose sugar' },
      { code:'GLU_R', name:'Blood Sugar Random', department_id:dept.BIO, unit_id:unit['mg/dL'], price:100, method:'GOD-POD', priority:3, report_order:103000, normal_range:'70 - 140', reference_ranges:[ref(70,140,'70 - 140')], specimen_ids:[spec.fluoride, spec.serum], decimal_places:0, search_keywords:'rbs random glucose sugar' },
      { code:'HBA1C', name:'HbA1c', display_name:'Glycated Hemoglobin', department_id:dept.BIO, unit_id:unit['%'], price:450, method:'HPLC / Immunoturbidimetry', priority:4, report_order:104000, normal_range:'Less than 5.7', reference_ranges:[ref(null,5.7,'Normal <5.7, Prediabetes 5.7-6.4, Diabetes >=6.5')], specimen_ids:[spec.edta], decimal_places:1, highlight_parameter:1, search_keywords:'hba1c glycosylated glycated diabetes' },

      { code:'UREA', name:'Urea', department_id:dept.BIO, unit_id:unit['mg/dL'], price:150, method:'Urease', priority:20, report_order:120000, normal_range:'15 - 40', reference_ranges:[ref(15,40,'15 - 40')], specimen_ids:[spec.serum, spec.heparin], decimal_places:1, highlight_parameter:1 },
      { code:'CREA', name:'Creatinine', department_id:dept.BIO, unit_id:unit['mg/dL'], price:150, method:'Jaffe / Enzymatic', priority:21, report_order:121000, normal_range:'0.6 - 1.3', reference_ranges:[ref(0.6,1.3,'0.6 - 1.3',0.3,5)], specimen_ids:[spec.serum, spec.heparin], decimal_places:2, highlight_parameter:1 },
      { code:'UA', name:'Uric Acid', department_id:dept.BIO, unit_id:unit['mg/dL'], price:180, method:'Uricase', priority:22, report_order:122000, normal_range:'3.5 - 7.2', reference_ranges:[ref(3.5,7.2,'3.5 - 7.2')], specimen_ids:[spec.serum], decimal_places:1 },
      { code:'BUN', name:'Blood Urea Nitrogen', department_id:dept.BIO, unit_id:unit['mg/dL'], price:100, method:'Calculated', priority:23, report_order:123000, normal_range:'7 - 20', reference_ranges:[ref(7,20,'7 - 20')], specimen_ids:[spec.serum], decimal_places:1, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'UREA / 2.14', formula_variables:[{variable_key:'UREA', source_test_id:0}], allow_manual_override:true },
      { code:'EGFR', name:'eGFR', display_name:'eGFR (CKD-EPI)', department_id:dept.BIO, unit_id:unit['mL/min/1.73m2'], price:0, method:'Calculated', priority:24, report_order:124000, normal_range:'> 90', reference_ranges:[ref(90,null,'> 90')], specimen_ids:[spec.serum], decimal_places:0, predefined_formula_key:'EGFR_CKD_EPI', collection_instruction:'Use creatinine with patient age and gender. Other/unknown gender can use male fallback if configured.', search_keywords:'egfr ckd epi creatinine' },
      { code:'NA', name:'Sodium', department_id:dept.BIO, unit_id:unit['mEq/L'], price:150, method:'ISE', priority:25, report_order:125000, normal_range:'135 - 145', reference_ranges:[ref(135,145,'135 - 145',120,160)], specimen_ids:[spec.serum, spec.heparin], decimal_places:1, highlight_parameter:1 },
      { code:'K', name:'Potassium', department_id:dept.BIO, unit_id:unit['mEq/L'], price:150, method:'ISE', priority:26, report_order:126000, normal_range:'3.5 - 5.1', reference_ranges:[ref(3.5,5.1,'3.5 - 5.1',2.5,6.5)], specimen_ids:[spec.serum, spec.heparin], decimal_places:1, highlight_parameter:1 },
      { code:'CL', name:'Chloride', department_id:dept.BIO, unit_id:unit['mEq/L'], price:150, method:'ISE', priority:27, report_order:127000, normal_range:'98 - 107', reference_ranges:[ref(98,107,'98 - 107')], specimen_ids:[spec.serum, spec.heparin], decimal_places:1 },
      { code:'CA', name:'Calcium', department_id:dept.BIO, unit_id:unit['mg/dL'], price:180, method:'Arsenazo III', priority:28, report_order:128000, normal_range:'8.6 - 10.2', reference_ranges:[ref(8.6,10.2,'8.6 - 10.2')], specimen_ids:[spec.serum], decimal_places:1 },
      { code:'PHOS', name:'Phosphorus', department_id:dept.BIO, unit_id:unit['mg/dL'], price:180, method:'UV', priority:29, report_order:129000, normal_range:'2.5 - 4.5', reference_ranges:[ref(2.5,4.5,'2.5 - 4.5')], specimen_ids:[spec.serum], decimal_places:1 },

      { code:'TC', name:'Total Cholesterol', department_id:dept.BIO, unit_id:unit['mg/dL'], price:180, method:'CHOD-PAP', priority:40, report_order:140000, normal_range:'Desirable < 200', reference_ranges:[ref(null,200,'Desirable < 200')], specimen_ids:[spec.serum], decimal_places:0, collection_rule:'FASTING', fasting_hours:8, highlight_parameter:1 },
      { code:'TG', name:'Triglycerides', department_id:dept.BIO, unit_id:unit['mg/dL'], price:180, method:'GPO-PAP', priority:41, report_order:141000, normal_range:'Normal < 150', reference_ranges:[ref(null,150,'Normal < 150')], specimen_ids:[spec.serum], decimal_places:0, collection_rule:'FASTING', fasting_hours:8, highlight_parameter:1 },
      { code:'HDL', name:'HDL Cholesterol', department_id:dept.BIO, unit_id:unit['mg/dL'], price:220, method:'Direct', priority:42, report_order:142000, normal_range:'> 40', reference_ranges:[ref(40,null,'> 40')], specimen_ids:[spec.serum], decimal_places:0, collection_rule:'FASTING', fasting_hours:8, highlight_parameter:1 },
      { code:'LDL', name:'LDL Cholesterol', department_id:dept.BIO, unit_id:unit['mg/dL'], price:0, method:'Calculated - Friedewald', priority:43, report_order:143000, normal_range:'Optimal < 100', reference_ranges:[ref(null,100,'Optimal < 100')], specimen_ids:[spec.serum], decimal_places:0, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'TC - HDL - (TG / 5)', formula_variables:[{variable_key:'TC', source_test_id:0},{variable_key:'HDL', source_test_id:0},{variable_key:'TG', source_test_id:0}], allow_manual_override:true, highlight_parameter:1 },
      { code:'VLDL', name:'VLDL Cholesterol', department_id:dept.BIO, unit_id:unit['mg/dL'], price:0, method:'Calculated', priority:44, report_order:144000, normal_range:'5 - 40', reference_ranges:[ref(5,40,'5 - 40')], specimen_ids:[spec.serum], decimal_places:0, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'TG / 5', formula_variables:[{variable_key:'TG', source_test_id:0}], allow_manual_override:true },
      { code:'NONHDL', name:'Non-HDL Cholesterol', department_id:dept.BIO, unit_id:unit['mg/dL'], price:0, method:'Calculated', priority:45, report_order:145000, normal_range:'< 130', reference_ranges:[ref(null,130,'< 130')], specimen_ids:[spec.serum], decimal_places:0, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'TC - HDL', formula_variables:[{variable_key:'TC', source_test_id:0},{variable_key:'HDL', source_test_id:0}], allow_manual_override:true },
      { code:'TC_HDL', name:'Total Cholesterol / HDL Ratio', department_id:dept.BIO, unit_id:unit['Ratio'], price:0, method:'Calculated', priority:46, report_order:146000, normal_range:'< 5.0', reference_ranges:[ref(null,5,'< 5.0')], specimen_ids:[spec.serum], decimal_places:2, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'TC / HDL', formula_variables:[{variable_key:'TC', source_test_id:0},{variable_key:'HDL', source_test_id:0}], allow_manual_override:true },

      { code:'TBIL', name:'Bilirubin Total', department_id:dept.BIO, unit_id:unit['mg/dL'], price:160, method:'Diazo', priority:60, report_order:160000, normal_range:'0.2 - 1.2', reference_ranges:[ref(0.2,1.2,'0.2 - 1.2')], specimen_ids:[spec.serum], decimal_places:2, highlight_parameter:1 },
      { code:'DBIL', name:'Bilirubin Direct', department_id:dept.BIO, unit_id:unit['mg/dL'], price:160, method:'Diazo', priority:61, report_order:161000, normal_range:'0.0 - 0.3', reference_ranges:[ref(0,0.3,'0.0 - 0.3')], specimen_ids:[spec.serum], decimal_places:2 },
      { code:'IBIL', name:'Bilirubin Indirect', department_id:dept.BIO, unit_id:unit['mg/dL'], price:0, method:'Calculated', priority:62, report_order:162000, normal_range:'0.2 - 0.9', reference_ranges:[ref(0.2,0.9,'0.2 - 0.9')], specimen_ids:[spec.serum], decimal_places:2, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'TBIL - DBIL', formula_variables:[{variable_key:'TBIL', source_test_id:0},{variable_key:'DBIL', source_test_id:0}], allow_manual_override:true },
      { code:'SGOT', name:'SGOT / AST', department_id:dept.BIO, unit_id:unit['U/L'], price:180, method:'IFCC', priority:63, report_order:163000, normal_range:'Up to 40', reference_ranges:[ref(null,40,'Up to 40')], specimen_ids:[spec.serum], decimal_places:0, highlight_parameter:1 },
      { code:'SGPT', name:'SGPT / ALT', department_id:dept.BIO, unit_id:unit['U/L'], price:180, method:'IFCC', priority:64, report_order:164000, normal_range:'Up to 40', reference_ranges:[ref(null,40,'Up to 40')], specimen_ids:[spec.serum], decimal_places:0, highlight_parameter:1 },
      { code:'ALP', name:'Alkaline Phosphatase', department_id:dept.BIO, unit_id:unit['U/L'], price:180, method:'IFCC', priority:65, report_order:165000, normal_range:'40 - 129', reference_ranges:[ref(40,129,'40 - 129')], specimen_ids:[spec.serum], decimal_places:0 },
      { code:'GGT', name:'Gamma GT', display_name:'GGT', department_id:dept.BIO, unit_id:unit['U/L'], price:220, method:'IFCC', priority:66, report_order:166000, normal_range:'Up to 55', reference_ranges:[ref(null,55,'Up to 55')], specimen_ids:[spec.serum], decimal_places:0 },
      { code:'TPROT', name:'Total Protein', department_id:dept.BIO, unit_id:unit['g/dL'], price:160, method:'Biuret', priority:67, report_order:167000, normal_range:'6.4 - 8.3', reference_ranges:[ref(6.4,8.3,'6.4 - 8.3')], specimen_ids:[spec.serum], decimal_places:1 },
      { code:'ALB', name:'Albumin', department_id:dept.BIO, unit_id:unit['g/dL'], price:160, method:'BCG', priority:68, report_order:168000, normal_range:'3.5 - 5.2', reference_ranges:[ref(3.5,5.2,'3.5 - 5.2')], specimen_ids:[spec.serum], decimal_places:1 },
      { code:'GLOB', name:'Globulin', department_id:dept.BIO, unit_id:unit['g/dL'], price:0, method:'Calculated', priority:69, report_order:169000, normal_range:'2.0 - 3.5', reference_ranges:[ref(2,3.5,'2.0 - 3.5')], specimen_ids:[spec.serum], decimal_places:1, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'TPROT - ALB', formula_variables:[{variable_key:'TPROT', source_test_id:0},{variable_key:'ALB', source_test_id:0}], allow_manual_override:true },
      { code:'AGRATIO', name:'A/G Ratio', department_id:dept.BIO, unit_id:unit['Ratio'], price:0, method:'Calculated', priority:70, report_order:170000, normal_range:'1.0 - 2.2', reference_ranges:[ref(1,2.2,'1.0 - 2.2')], specimen_ids:[spec.serum], decimal_places:2, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression:'ALB / GLOB', formula_variables:[{variable_key:'ALB', source_test_id:0},{variable_key:'GLOB', source_test_id:0}], allow_manual_override:true },

      { code:'TSH', name:'TSH', department_id:dept.IMM, unit_id:unit['uIU/mL'], price:350, method:'CLIA / ELISA', priority:1, report_order:301000, normal_range:'0.35 - 5.5', reference_ranges:[ref(0.35,5.5,'0.35 - 5.5')], specimen_ids:[spec.serum], decimal_places:2, highlight_parameter:1 },
      { code:'T3', name:'T3', department_id:dept.IMM, unit_id:unit['ng/mL'], price:300, method:'CLIA / ELISA', priority:2, report_order:302000, normal_range:'0.8 - 2.0', reference_ranges:[ref(0.8,2,'0.8 - 2.0')], specimen_ids:[spec.serum], decimal_places:2 },
      { code:'T4', name:'T4', department_id:dept.IMM, unit_id:unit['ug/dL'] || ensureUnit('ug/dL'), price:300, method:'CLIA / ELISA', priority:3, report_order:303000, normal_range:'5.0 - 12.0', reference_ranges:[ref(5,12,'5.0 - 12.0')], specimen_ids:[spec.serum], decimal_places:2 },
      { code:'FT3', name:'Free T3', department_id:dept.IMM, unit_id:unit['pg/mL'], price:350, method:'CLIA / ELISA', priority:4, report_order:304000, normal_range:'2.3 - 4.2', reference_ranges:[ref(2.3,4.2,'2.3 - 4.2')], specimen_ids:[spec.serum], decimal_places:2 },
      { code:'FT4', name:'Free T4', department_id:dept.IMM, unit_id:unit['ng/mL'], price:350, method:'CLIA / ELISA', priority:5, report_order:305000, normal_range:'0.8 - 1.8', reference_ranges:[ref(0.8,1.8,'0.8 - 1.8')], specimen_ids:[spec.serum], decimal_places:2 },

      { code:'UR_COLOR', name:'Urine Colour', department_id:dept.URI, unit_id:null, price:20, method:'Physical examination', priority:1, report_order:401000, normal_range:'Pale yellow', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Pale yellow','Yellow','Dark yellow','Amber','Red','Brown'), decimal_places:0 },
      { code:'UR_APP', name:'Urine Appearance', department_id:dept.URI, unit_id:null, price:20, method:'Physical examination', priority:2, report_order:402000, normal_range:'Clear', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Clear','Slightly turbid','Turbid'), decimal_places:0 },
      { code:'UR_PH', name:'Urine Reaction / pH', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:3, report_order:403000, normal_range:'5.0 - 8.0', reference_ranges:[ref(5,8,'5.0 - 8.0')], specimen_ids:[spec.urine], decimal_places:1 },
      { code:'UR_SG', name:'Specific Gravity', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick / Refractometer', priority:4, report_order:404000, normal_range:'1.005 - 1.030', reference_ranges:[ref(1.005,1.03,'1.005 - 1.030')], specimen_ids:[spec.urine], decimal_places:3 },
      { code:'UR_PRO', name:'Urine Protein', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:5, report_order:405000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Trace','+','++','+++','++++'), decimal_places:0, highlight_parameter:1 },
      { code:'UR_GLU', name:'Urine Glucose', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:6, report_order:406000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Trace','+','++','+++','++++'), decimal_places:0, highlight_parameter:1 },
      { code:'UR_KET', name:'Urine Ketone', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:7, report_order:407000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Trace','+','++','+++'), decimal_places:0 },
      { code:'UR_BIL', name:'Urine Bilirubin', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:8, report_order:408000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive'), decimal_places:0 },
      { code:'UR_UBG', name:'Urobilinogen', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:9, report_order:409000, normal_range:'Normal', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Normal','Increased','Decreased'), decimal_places:0 },
      { code:'UR_NIT', name:'Nitrite', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:10, report_order:410000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive'), decimal_places:0 },
      { code:'UR_LEU', name:'Leukocyte Esterase', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:11, report_order:411000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Trace','+','++','+++'), decimal_places:0 },
      { code:'UR_BLOOD', name:'Occult Blood', department_id:dept.URI, unit_id:null, price:20, method:'Dipstick', priority:12, report_order:412000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Trace','+','++','+++'), decimal_places:0 },
      { code:'UR_PUS', name:'Pus Cells', department_id:dept.URI, unit_id:unit['/HPF'], price:30, method:'Microscopy', priority:13, report_order:413000, normal_range:'0 - 5 /HPF', reference_ranges:[ref(0,5,'0 - 5 /HPF')], specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'TEXTBOX', decimal_places:0, highlight_parameter:1 },
      { code:'UR_RBC', name:'RBCs in Urine', department_id:dept.URI, unit_id:unit['/HPF'], price:30, method:'Microscopy', priority:14, report_order:414000, normal_range:'0 - 2 /HPF', reference_ranges:[ref(0,2,'0 - 2 /HPF')], specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'TEXTBOX', decimal_places:0, highlight_parameter:1 },
      { code:'UR_EPI', name:'Epithelial Cells', department_id:dept.URI, unit_id:unit['/HPF'], price:30, method:'Microscopy', priority:15, report_order:415000, normal_range:'Few', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Nil','Few','Moderate','Plenty'), decimal_places:0 },
      { code:'UR_CAST', name:'Casts', department_id:dept.URI, unit_id:null, price:30, method:'Microscopy', priority:16, report_order:416000, normal_range:'Nil', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'TEXTBOX', options:opt('Nil','Hyaline','Granular','RBC cast','WBC cast'), decimal_places:0 },
      { code:'UR_CRYS', name:'Crystals', department_id:dept.URI, unit_id:null, price:30, method:'Microscopy', priority:17, report_order:417000, normal_range:'Nil', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'TEXTBOX', options:opt('Nil','Calcium oxalate','Uric acid','Triple phosphate','Amorphous'), decimal_places:0 },
      { code:'UR_BACT', name:'Bacteria', department_id:dept.URI, unit_id:null, price:30, method:'Microscopy', priority:18, report_order:418000, normal_range:'Nil', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Nil','Occasional','Few','Moderate','Plenty'), decimal_places:0 },

      { code:'DENGUE_NS1', name:'Dengue NS1 Antigen', department_id:dept.SER, unit_id:null, price:450, method:'Rapid card', priority:1, report_order:501000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), highlight_parameter:1 },
      { code:'DENGUE_IGM', name:'Dengue IgM', department_id:dept.SER, unit_id:null, price:450, method:'Rapid card', priority:2, report_order:502000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), highlight_parameter:1 },
      { code:'DENGUE_IGG', name:'Dengue IgG', department_id:dept.SER, unit_id:null, price:450, method:'Rapid card', priority:3, report_order:503000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid') },
      { code:'MP_PF', name:'Malaria Parasite P. falciparum', display_name:'Malaria Pf', department_id:dept.SER, unit_id:null, price:300, method:'Rapid card', priority:4, report_order:504000, normal_range:'Negative', specimen_ids:[spec.edta, spec.whole], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), highlight_parameter:1 },
      { code:'MP_PV', name:'Malaria Parasite P. vivax', display_name:'Malaria Pv', department_id:dept.SER, unit_id:null, price:300, method:'Rapid card', priority:5, report_order:505000, normal_range:'Negative', specimen_ids:[spec.edta, spec.whole], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), highlight_parameter:1 },
      { code:'HBSAG', name:'HBsAg', department_id:dept.SER, unit_id:null, price:350, method:'Rapid card', priority:6, report_order:506000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), highlight_parameter:1 },
      { code:'HCV', name:'Anti HCV', department_id:dept.SER, unit_id:null, price:500, method:'Rapid card', priority:7, report_order:507000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid') },
      { code:'HIV', name:'HIV I & II', department_id:dept.SER, unit_id:null, price:500, method:'Rapid card', priority:8, report_order:508000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid') },
      { code:'UPT', name:'Urine Pregnancy Test', department_id:dept.SER, unit_id:null, price:150, method:'Rapid card', priority:9, report_order:509000, normal_range:'Negative', specimen_ids:[spec.urine], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), search_keywords:'upt urine pregnancy card' },
      { code:'CRP_Q', name:'CRP Qualitative', department_id:dept.SER, unit_id:null, price:250, method:'Latex / Rapid', priority:10, report_order:510000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive') },
      { code:'CRP', name:'CRP Quantitative', department_id:dept.SER, unit_id:unit['mg/L'], price:450, method:'Turbidimetry', priority:11, report_order:511000, normal_range:'< 6', reference_ranges:[ref(null,6,'< 6')], specimen_ids:[spec.serum], decimal_places:1 },
      { code:'RA_Q', name:'RA Factor Qualitative', department_id:dept.SER, unit_id:null, price:250, method:'Latex', priority:12, report_order:512000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive') },
      { code:'ASO_Q', name:'ASO Qualitative', department_id:dept.SER, unit_id:null, price:250, method:'Latex', priority:13, report_order:513000, normal_range:'Negative', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive') },
      { code:'TROP_I', name:'Troponin I', department_id:dept.SER, unit_id:null, price:800, method:'Rapid card', priority:14, report_order:514000, normal_range:'Negative', specimen_ids:[spec.serum, spec.heparin], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('Negative','Positive','Invalid'), highlight_parameter:1 },
      { code:'WIDAL_TO', name:'Widal TO', department_id:dept.SER, unit_id:null, price:120, method:'Slide / Tube agglutination', priority:15, report_order:515000, normal_range:'< 1:80', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('<1:20','1:20','1:40','1:80','1:160','1:320') },
      { code:'WIDAL_TH', name:'Widal TH', department_id:dept.SER, unit_id:null, price:120, method:'Slide / Tube agglutination', priority:16, report_order:516000, normal_range:'< 1:80', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('<1:20','1:20','1:40','1:80','1:160','1:320') },
      { code:'WIDAL_AH', name:'Widal AH', department_id:dept.SER, unit_id:null, price:120, method:'Slide / Tube agglutination', priority:17, report_order:517000, normal_range:'< 1:80', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('<1:20','1:20','1:40','1:80','1:160','1:320') },
      { code:'WIDAL_BH', name:'Widal BH', department_id:dept.SER, unit_id:null, price:120, method:'Slide / Tube agglutination', priority:18, report_order:518000, normal_range:'< 1:80', specimen_ids:[spec.serum], result_data_type:'TEXT', input_control_type:'OPTION', options:opt('<1:20','1:20','1:40','1:80','1:160','1:320') },

      { code:'PT', name:'Prothrombin Time', department_id:dept.COAG, unit_id:unit['seconds'], price:250, method:'Coagulation', priority:1, report_order:601000, normal_range:'11 - 15', reference_ranges:[ref(11,15,'11 - 15 sec')], specimen_ids:[spec.cit32, spec.cit38], decimal_places:1, highlight_parameter:1 },
      { code:'INR', name:'INR', department_id:dept.COAG, unit_id:unit['INR'], price:0, method:'Calculated / Instrument', priority:2, report_order:602000, normal_range:'0.8 - 1.2', reference_ranges:[ref(0.8,1.2,'0.8 - 1.2')], specimen_ids:[spec.cit32, spec.cit38], decimal_places:2, highlight_parameter:1 },
      { code:'APTT', name:'APTT', department_id:dept.COAG, unit_id:unit['seconds'], price:300, method:'Coagulation', priority:3, report_order:603000, normal_range:'25 - 35', reference_ranges:[ref(25,35,'25 - 35 sec')], specimen_ids:[spec.cit32], decimal_places:1 }
    ];

    tests.forEach(save);
    const formulaUpdates: any[] = [
      ['BUN', 'UREA / 2.14', [['UREA','UREA']]],
      ['LDL', 'TC - HDL - (TG / 5)', [['TC','TC'],['HDL','HDL'],['TG','TG']]],
      ['VLDL', 'TG / 5', [['TG','TG']]],
      ['NONHDL', 'TC - HDL', [['TC','TC'],['HDL','HDL']]],
      ['TC_HDL', 'TC / HDL', [['TC','TC'],['HDL','HDL']]],
      ['IBIL', 'TBIL - DBIL', [['TBIL','TBIL'],['DBIL','DBIL']]],
      ['GLOB', 'TPROT - ALB', [['TPROT','TPROT'],['ALB','ALB']]],
      ['AGRATIO', 'ALB / GLOB', [['ALB','ALB'],['GLOB','GLOB']]]
    ];
    formulaUpdates.forEach(([code, expr, vars]) => {
      const row = this.db.prepare('SELECT * FROM tests WHERE code=?').get(code) as any;
      if (!row?.id) return;
      this.saveTest({ ...row, id: row.id, active: 1, billable: row.billable !== 0, active_for_reporting: 1, result_data_type:'CALCULATED', result_mode:'CALCULATED', formula_expression: expr, formula_variables: (vars as any[]).map(([key, src]) => ({ variable_key:key, source_test_id:testId(src) })).filter(v => v.source_test_id), allow_manual_override: true, specimen_ids: (this.db.prepare('SELECT specimen_type_id FROM test_specimen_mappings WHERE test_id=? ORDER BY display_order').all(row.id) as any[]).map(x => x.specimen_type_id) });
    });

    const profileId = (code: string) => (this.db.prepare('SELECT id FROM profiles WHERE lower(code)=lower(?) LIMIT 1').get(code) as any)?.id || 0;
    const upsertProfile = (p: any) => {
      const id = profileId(p.code);
      const items = (p.items || []).map((it: any, i: number) => {
        const priority = it.priority || (i + 1) * 1000;
        if (it.item_type === 'HEADER') return { item_type:'HEADER', header_text:it.header_text || it.side_header || '', side_header:it.side_header || it.header_text || '', priority };
        if (it.item_type === 'PROFILE') return { item_type:'PROFILE', profile_id:profileId(it.code), child_profile_id:profileId(it.code), display_profile_name: it.display_profile_name !== false, priority };
        return { item_type:'TEST', test_id:testId(it.code), priority };
      }).filter((it:any) => it.item_type === 'HEADER' || it.test_id || it.profile_id || it.child_profile_id);
      this.saveProfile({ id, code:p.code, name:p.name, display_name:p.display_name || p.name, department_id:p.department_id || 0, price:p.price || 0, priority:p.priority || 0, billing_order:p.billing_order || p.priority || 0, report_order:p.report_order || p.priority || 0, side_header:p.side_header || p.name, active:1, billable:1, active_for_reporting:1, show_profile_name:p.show_profile_name !== false, ordering_mode:'MANUAL', search_keywords:p.search_keywords || '', interpretation_enabled: !!p.interpretation_enabled, interpretation_text:p.interpretation_text || '', items });
    };
    const header = (text:string, priority:number) => ({ item_type:'HEADER', side_header:text, header_text:text, priority });
    const titem = (code:string, priority:number) => ({ item_type:'TEST', code, priority });
    const pitem = (code:string, priority:number) => ({ item_type:'PROFILE', code, priority, display_profile_name:true });

    upsertProfile({ code:'CBC', name:'Complete Blood Count', department_id:dept.HEM, price:450, priority:1000, side_header:'CBC', items:[header('CBC',1000), ...['HB','RBC','HCT','WBC','NEUT','LYMPH','EOS','MONO','BASO','PLT','MCV','MCH','MCHC','RDW'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'LIPID', name:'Lipid Profile', department_id:dept.BIO, price:700, priority:2000, side_header:'Lipid Profile', items:[header('Lipid Profile',1000), ...['TC','TG','HDL','LDL','VLDL','NONHDL','TC_HDL'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'LFT', name:'Liver Function Test', department_id:dept.BIO, price:750, priority:3000, side_header:'Liver Function', items:[header('Bilirubin',1000), ...['TBIL','DBIL','IBIL'].map((c,i)=>titem(c,(i+2)*1000)), header('Enzymes',6000), ...['SGOT','SGPT','ALP','GGT'].map((c,i)=>titem(c,(i+7)*1000)), header('Proteins',12000), ...['TPROT','ALB','GLOB','AGRATIO'].map((c,i)=>titem(c,(i+13)*1000))] });
    upsertProfile({ code:'RFT', name:'Renal Function Test', department_id:dept.BIO, price:650, priority:4000, side_header:'Renal Function', items:[header('Renal Function',1000), ...['UREA','BUN','CREA','EGFR','UA'].map((c,i)=>titem(c,(i+2)*1000)), header('Electrolytes / Minerals',9000), ...['NA','K','CL','CA','PHOS'].map((c,i)=>titem(c,(i+10)*1000))] });
    upsertProfile({ code:'ELECTROLYTES', name:'Electrolytes', department_id:dept.BIO, price:400, priority:4500, side_header:'Electrolytes', items:[header('Electrolytes',1000), ...['NA','K','CL'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'DIABETES', name:'Diabetes Profile', department_id:dept.BIO, price:600, priority:5000, side_header:'Diabetes', items:[header('Glucose',1000), ...['GLU_F','GLU_PP','GLU_R','HBA1C'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'THYROID', name:'Thyroid Profile', department_id:dept.IMM, price:700, priority:6000, side_header:'Thyroid', items:[header('Thyroid Profile',1000), ...['T3','T4','TSH'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'TFT_FULL', name:'Thyroid Profile Full', department_id:dept.IMM, price:1000, priority:6500, side_header:'Thyroid', items:[header('Thyroid Profile',1000), ...['T3','T4','TSH','FT3','FT4'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'URINE_ROUTINE', name:'Urine Routine', department_id:dept.URI, price:250, priority:7000, side_header:'Urine Routine', items:[header('Physical Examination',1000), ...['UR_COLOR','UR_APP','UR_PH','UR_SG'].map((c,i)=>titem(c,(i+2)*1000)), header('Chemical Examination',8000), ...['UR_PRO','UR_GLU','UR_KET','UR_BIL','UR_UBG','UR_NIT','UR_LEU','UR_BLOOD'].map((c,i)=>titem(c,(i+9)*1000))] });
    upsertProfile({ code:'URINE_COMPLETE', name:'Urine Complete Examination', department_id:dept.URI, price:350, priority:7500, side_header:'Urine Complete', items:[pitem('URINE_ROUTINE',1000), header('Microscopy',20000), ...['UR_PUS','UR_RBC','UR_EPI','UR_CAST','UR_CRYS','UR_BACT'].map((c,i)=>titem(c,(i+21)*1000))] });
    upsertProfile({ code:'RAPID_CARDS', name:'Rapid Cards / Serology', department_id:dept.SER, price:0, priority:8000, side_header:'Rapid Cards', items:[header('Dengue',1000), ...['DENGUE_NS1','DENGUE_IGM','DENGUE_IGG'].map((c,i)=>titem(c,(i+2)*1000)), header('Malaria',6000), ...['MP_PF','MP_PV'].map((c,i)=>titem(c,(i+7)*1000)), header('Infectious Screening',10000), ...['HBSAG','HCV','HIV','UPT','TROP_I'].map((c,i)=>titem(c,(i+11)*1000))] });
    upsertProfile({ code:'WIDAL', name:'Widal Test', department_id:dept.SER, price:300, priority:8500, side_header:'Widal', items:[header('Widal',1000), ...['WIDAL_TO','WIDAL_TH','WIDAL_AH','WIDAL_BH'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'COAG_BASIC', name:'Coagulation Profile Basic', department_id:dept.COAG, price:500, priority:9000, side_header:'Coagulation', items:[header('Coagulation',1000), ...['PT','INR','APTT'].map((c,i)=>titem(c,(i+2)*1000))] });
    upsertProfile({ code:'FEVER_BASIC', name:'Fever Profile Basic', department_id:0, price:1200, priority:9500, side_header:'Fever Profile', items:[pitem('CBC',1000), header('Inflammation / Rapid Tests',30000), ...['CRP_Q','DENGUE_NS1','MP_PF','MP_PV','WIDAL_TO','WIDAL_TH'].map((c,i)=>titem(c,(i+31)*1000))] });
    upsertProfile({ code:'HEALTH_BASIC', name:'Basic Health Checkup', department_id:0, price:2500, priority:10000, side_header:'Health Checkup', items:[pitem('CBC',1000), pitem('DIABETES',2000), pitem('LIPID',3000), pitem('LFT',4000), pitem('RFT',5000), pitem('URINE_COMPLETE',6000)] });

    this.setSetting(seedKey, 'DONE');
    this.audit('masters.seed.comprehensive', 'Seeded comprehensive test masters and profiles: CBC, Lipid, LFT, RFT, Urine, Rapid Cards, Diabetes, Thyroid, Coagulation, Fever, Health Checkup.');
  }

  getSetting(key: string, fallback = '') { return (this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as any)?.value ?? fallback; }
  setSetting(key: string, value: string) { const now = this.nowIst(); this.db.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=?').run(key, value, now, now); }
  getSettings() { const rows = this.db.prepare('SELECT key,value FROM settings').all() as any[]; return Object.fromEntries(rows.filter(r => !String(r.key).startsWith('auth.')).map(r => [r.key, r.value])); }
  protected isQuickReportingEnabled(): boolean { return String(this.getSetting('quickReporting.enabled', 'false')).toLowerCase() === 'true'; }
  protected quickReportingEnabledSql(): string { return "COALESCE((SELECT value FROM settings WHERE key='quickReporting.enabled'),'false')='true'"; }
  saveSettings(s: any) {
    // App login has its own checks (AuthService): its settings are never written from here.
    const entries = Object.entries(s).filter(([k]) => !k.startsWith('auth.'));
    const changed = entries.filter(([k,v]) => this.getSetting(k, '') !== String(v ?? '')).map(([k]) => k);
    entries.forEach(([k,v]) => this.setSetting(k, String(v ?? '')));
    const exportPath = String((s || {})['report.export.path'] || '').trim();
    if (exportPath) {
      try { fs.mkdirSync(exportPath, { recursive: true }); this.reportsDir = exportPath; } catch {}
    }
    // Names only: values can hold secrets such as the Gmail app password.
    this.audit('settings.save', JSON.stringify({ changed }));
    return this.getSettings();
  }

  listDepartments(activeOnly = false) {
    if (activeOnly) {
      return this.db.prepare('SELECT * FROM departments WHERE COALESCE(active,1)=1 ORDER BY priority,name').all();
    }
    return this.db.prepare('SELECT * FROM departments ORDER BY priority,name').all();
  }

  saveDepartment(d: any) {
    const id = Number(d.id || 0);
    const name = String(d?.name || '').trim();
    if (!name) {
      const err: any = new Error('Department name is required.');
      err.code = 'DEPARTMENT_NAME_REQUIRED';
      throw err;
    }
    const pageBreakAfter = d.page_break_after ? 1 : 0;
    const active = d.active === false || d.active === 0 || d.active === '0' ? 0 : 1;
    const priority = +d.priority || 0;
    const hasCode = (this.db.prepare(`PRAGMA table_info(departments)`).all() as any[]).some(c => c.name === 'code');
    const deptCode = String(d.code || name).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) || `D${priority || 1}`;

    const clash = this.db.prepare(
      id
        ? 'SELECT id FROM departments WHERE lower(trim(name))=lower(?) AND id<>? LIMIT 1'
        : 'SELECT id FROM departments WHERE lower(trim(name))=lower(?) LIMIT 1'
    ).get(...(id ? [name, id] : [name])) as any;
    if (clash?.id) {
      const err: any = new Error(`Another department already uses the name "${name}".`);
      err.code = 'DEPARTMENT_NAME_EXISTS';
      throw err;
    }

    let oldName = '';
    if (id) {
      const existing = this.db.prepare('SELECT * FROM departments WHERE id=?').get(id) as any;
      if (!existing?.id) {
        const err: any = new Error('Department not found.');
        err.code = 'DEPARTMENT_NOT_FOUND';
        throw err;
      }
      oldName = String(existing.name || '').trim();
      if (hasCode) {
        this.db.prepare('UPDATE departments SET name=?,code=?,priority=?,page_break_after=?,active=? WHERE id=?')
          .run(name, deptCode || existing.code || name, priority, pageBreakAfter, active, id);
      } else {
        this.db.prepare('UPDATE departments SET name=?,priority=?,page_break_after=?,active=? WHERE id=?')
          .run(name, priority, pageBreakAfter, active, id);
      }
    } else if (hasCode) {
      this.db.prepare('INSERT INTO departments(name,code,priority,page_break_after,active) VALUES(?,?,?,?,?)')
        .run(name, deptCode, priority, pageBreakAfter, active);
    } else {
      this.db.prepare('INSERT INTO departments(name,priority,page_break_after,active) VALUES(?,?,?,?)')
        .run(name, priority, pageBreakAfter, active);
    }

    let scopeResult: any = null;
    const renamed = !!id && !!oldName && oldName.toLowerCase() !== name.toLowerCase();
    if (renamed && (d.apply_scope || d.update_billing || d.update_reporting)) {
      scopeResult = this.applyDepartmentRenameScope(oldName, name, d);
    }

    this.audit('department.save', JSON.stringify({ id: id || null, name, oldName: oldName || null, scope: scopeResult }));
    const departments = this.listDepartments();
    return scopeResult ? { departments, scope: scopeResult, renamed: true, old_name: oldName, name } : departments;
  }

  protected applyDepartmentRenameScope(oldName: string, newName: string, options: any = {}) {
    const mode = String(options.update_scope || options.rename_scope || 'future').trim();
    const applyFrom = String(options.apply_from || '').trim();
    const updateBilling = !!(options.update_billing ?? options.apply_billing);
    const updateReporting = !!(options.update_reporting ?? options.apply_reporting);
    let billing = 0;
    let reporting = 0;

    if (mode === 'future' || (!updateBilling && !updateReporting)) {
      return { mode: 'future', billing: 0, reporting: 0, updated: 0 };
    }
    if (mode === 'fromDate' && !applyFrom) {
      const err: any = new Error('Select Apply from date for department rename scope.');
      err.code = 'DEPARTMENT_APPLY_FROM_REQUIRED';
      throw err;
    }

    const billDateFilter = mode === 'all'
      ? ''
      : ' AND bill_id IN (SELECT id FROM bills WHERE date(substr(COALESCE(bill_date,\'\'),1,10)) >= date(?))';
    const billParams = mode === 'all' ? [newName, oldName] : [newName, oldName, applyFrom];

    if (updateBilling) {
      billing = this.db.prepare(
        `UPDATE bill_items SET department_name=? WHERE TRIM(COALESCE(department_name,''))=?${billDateFilter}`
      ).run(...billParams).changes;
    }

    if (updateReporting) {
      const reportDateFilter = mode === 'all'
        ? ''
        : ' AND report_id IN (SELECT r.id FROM reports r JOIN bills b ON b.id=r.bill_id WHERE date(substr(COALESCE(b.bill_date,\'\'),1,10)) >= date(?))';
      const quickDateFilter = mode === 'all'
        ? ''
        : ' AND quick_report_id IN (SELECT qr.id FROM quick_reports qr JOIN bills b ON b.id=qr.bill_id WHERE date(substr(COALESCE(b.bill_date,\'\'),1,10)) >= date(?))';
      const reportParams = mode === 'all' ? [newName, oldName] : [newName, oldName, applyFrom];
      reporting += this.db.prepare(
        `UPDATE report_items SET department_name=? WHERE TRIM(COALESCE(department_name,''))=?${reportDateFilter}`
      ).run(...reportParams).changes;
      reporting += this.db.prepare(
        `UPDATE quick_report_items SET department_name=? WHERE TRIM(COALESCE(department_name,''))=?${quickDateFilter}`
      ).run(...reportParams).changes;
    }

    return { mode, apply_from: applyFrom || null, billing, reporting, updated: billing + reporting };
  }

  protected getDepartmentDeleteBlockers(departmentId: number) {
    const id = +departmentId;
    if (!id) return [{ label: 'Invalid department', count: 1 }];
    const dept = this.db.prepare('SELECT name FROM departments WHERE id=?').get(id) as any;
    const name = String(dept?.name || '').trim();
    const blockers = [
      { label: 'Test Master', count: this.countRows('SELECT COUNT(*) count FROM tests WHERE department_id=?', id) },
      { label: 'Profile Master', count: this.countRows('SELECT COUNT(*) count FROM profiles WHERE department_id=?', id) },
    ];
    if (name) {
      blockers.push(
        { label: 'Billing items', count: this.countRows('SELECT COUNT(*) count FROM bill_items WHERE TRIM(COALESCE(department_name,\'\'))=?', name) },
        { label: 'Saved / quick reports', count: this.countRows('SELECT COUNT(*) count FROM report_items WHERE TRIM(COALESCE(department_name,\'\'))=?', name) + this.countRows('SELECT COUNT(*) count FROM quick_report_items WHERE TRIM(COALESCE(department_name,\'\'))=?', name) }
      );
    }
    return blockers.filter(x => x.count > 0);
  }

  deleteDepartment(id: number) {
    const departmentId = +id;
    const blockers = this.getDepartmentDeleteBlockers(departmentId);
    if (blockers.length) {
      const details = blockers.map(x => `${x.label}: ${x.count}`).join(', ');
      const err: any = new Error(`Cannot delete this department because it is already used. Deactivate it instead for future work. ${details}`);
      err.code = 'DEPARTMENT_IN_USE_CANNOT_DELETE';
      err.details = blockers;
      throw err;
    }
    this.db.prepare('DELETE FROM departments WHERE id=?').run(departmentId);
    this.audit('department.delete', JSON.stringify({ id: departmentId }));
    return this.listDepartments();
  }

  listUnits() { return this.db.prepare('SELECT * FROM units ORDER BY name').all(); }
  saveUnit(u: any) { const id = Number(u.id || 0); if (id) this.db.prepare('UPDATE units SET name=?,active=? WHERE id=?').run(u.name, u.active?1:0, id); else this.db.prepare('INSERT INTO units(name,active) VALUES(?,?)').run(u.name, u.active?1:0); return this.listUnits(); }

  listSpecimenTypes() { return this.db.prepare('SELECT * FROM specimen_types ORDER BY name').all(); }
  saveSpecimenType(s: any) {
    const name = this.normalizeName(s.name), id = Number(s.id || 0);
    if (!name) return this.listSpecimenTypes();
    const same = this.db.prepare('SELECT id FROM specimen_types WHERE lower(name)=lower(?) AND id<>?').get(name, id) as any;
    const active = s.is_active === false || s.is_active === 0 ? 0 : 1;
    if (id) {
      if (same) throw new Error(`There is already a specimen called ${name}.`);
      this.db.prepare('UPDATE specimen_types SET name=?,code=?,is_active=?,updated_at=? WHERE id=?').run(name, s.code || '', active, this.nowIst(), id);
    } else if (!same) {
      this.db.prepare('INSERT INTO specimen_types(name,code,is_active,created_at,updated_at) VALUES(?,?,?,?,?)').run(name, s.code || '', active, this.nowIst(), this.nowIst());
    }
    return this.listSpecimenTypes();
  }
  listTestMethods() { return this.db.prepare('SELECT * FROM test_methods ORDER BY name').all(); }


  protected ensureEquipmentIntegrationSchema() {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS equipment_master(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipment_name TEXT NOT NULL,
  equipment_code TEXT NOT NULL UNIQUE,
  equipment_identifier TEXT,
  equipment_type TEXT,
  manufacturer TEXT,
  model TEXT,
  order_request_type TEXT NOT NULL DEFAULT 'HTTP_GET_SAMPLE_ID',
  result_receive_type TEXT NOT NULL DEFAULT 'HTTP_POST',
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes'))
);
CREATE TABLE IF NOT EXISTS equipment_test_mappings(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipment_id INTEGER NOT NULL,
  test_id INTEGER NOT NULL,
  test_name TEXT,
  analyzer_code TEXT NOT NULL,
  lis_code TEXT,
  decimal_places INTEGER,
  rounding_mode TEXT NOT NULL DEFAULT 'NEAREST',
  transform_operator TEXT NOT NULL DEFAULT 'NONE',
  transform_value REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 1000,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  UNIQUE(equipment_id, test_id),
  FOREIGN KEY(equipment_id) REFERENCES equipment_master(id) ON DELETE CASCADE,
  FOREIGN KEY(test_id) REFERENCES tests(id)
);
`);
    this.ensureColumn('equipment_master', 'equipment_identifier', 'TEXT');
    this.ensureColumn('equipment_master', 'notes', 'TEXT');
    this.ensureColumn('equipment_test_mappings', 'notes', 'TEXT');
    this.ensureEquipmentMappingDuplicateCodesAllowed();
    this.db.exec(`
CREATE INDEX IF NOT EXISTS idx_equipment_test_map_equipment ON equipment_test_mappings(equipment_id, is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_equipment_test_map_analyzer ON equipment_test_mappings(equipment_id, analyzer_code);
`);
    this.ensureAnalyzerRuntimeSchema();
  }

  protected ensureEquipmentMappingDuplicateCodesAllowed() {
    const row = this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='equipment_test_mappings'").get() as any;
    const compactSql = String(row?.sql || '').toUpperCase().replace(/\s+/g, '');
    const hasAnalyzerUnique = compactSql.includes('UNIQUE(EQUIPMENT_ID,ANALYZER_CODE)');
    const hasLisUnique = compactSql.includes('UNIQUE(EQUIPMENT_ID,LIS_CODE)');
    if (!hasAnalyzerUnique && !hasLisUnique) return;

    const migrate = this.db.transaction(() => {
      this.db.exec(`
CREATE TABLE equipment_test_mappings_allow_duplicates(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipment_id INTEGER NOT NULL,
  test_id INTEGER NOT NULL,
  test_name TEXT,
  analyzer_code TEXT NOT NULL,
  lis_code TEXT,
  decimal_places INTEGER,
  rounding_mode TEXT NOT NULL DEFAULT 'NEAREST',
  transform_operator TEXT NOT NULL DEFAULT 'NONE',
  transform_value REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 1000,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','+330 minutes')),
  UNIQUE(equipment_id, test_id),
  FOREIGN KEY(equipment_id) REFERENCES equipment_master(id) ON DELETE CASCADE,
  FOREIGN KEY(test_id) REFERENCES tests(id)
);
INSERT INTO equipment_test_mappings_allow_duplicates(
  id,equipment_id,test_id,test_name,analyzer_code,lis_code,decimal_places,rounding_mode,
  transform_operator,transform_value,is_active,sort_order,notes,created_at,updated_at
)
SELECT id,equipment_id,test_id,test_name,analyzer_code,lis_code,decimal_places,rounding_mode,
  transform_operator,transform_value,is_active,sort_order,notes,created_at,updated_at
FROM equipment_test_mappings;
DROP TABLE equipment_test_mappings;
ALTER TABLE equipment_test_mappings_allow_duplicates RENAME TO equipment_test_mappings;
`);
    });

    this.db.pragma('foreign_keys = OFF');
    try { migrate(); }
    finally { this.db.pragma('foreign_keys = ON'); }
  }

  protected ensureAnalyzerRuntimeSchema() {
    try { this.quickBarcodeSvc().ensureSchema(); } catch {}
    const barcodeCols: Array<[string, string]> = [
      ['result_value', 'TEXT'],
      ['raw_result_value', 'TEXT'],
      ['transformed_result_value', 'TEXT'],
      ['result_updated_at', 'TEXT'],
      ['result_updated_date', 'TEXT'],
      ['result_updated_time', 'TEXT'],
      ['result_source', 'TEXT'],
      ['result_equipment_id', 'INTEGER'],
      ['result_analyzer_code', 'TEXT']
    ];
    for (const [name, type] of barcodeCols) this.ensureColumn('quick_reporting_barcode_items', name, type);
    const itemCols: Array<[string, string]> = [
      ['raw_result_value', 'TEXT'],
      ['transformed_result_value', 'TEXT'],
      ['result_updated_at', 'TEXT'],
      ['result_updated_date', 'TEXT'],
      ['result_updated_time', 'TEXT'],
      ['result_source', 'TEXT'],
      ['result_equipment_id', 'INTEGER'],
      ['result_analyzer_code', 'TEXT']
    ];
    for (const [name, type] of itemCols) {
      this.ensureColumn('quick_report_items', name, type);
      this.ensureColumn('report_items', name, type);
    }
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_qb_analyzer_sample ON quick_reporting_barcode_items(sample_id,test_id);
                  CREATE INDEX IF NOT EXISTS idx_qri_analyzer_sample ON quick_report_items(sample_id,test_id);
                  CREATE INDEX IF NOT EXISTS idx_report_items_analyzer_specimen ON report_items(specimen_id,test_id);`);
  }

  listEquipmentMasters(activeOnly = false) {
    this.ensureEquipmentIntegrationSchema();
    const rows = this.db.prepare(`SELECT * FROM equipment_master ${activeOnly ? 'WHERE is_active=1' : ''} ORDER BY is_active DESC, equipment_name COLLATE NOCASE`).all() as any[];
    const mappings = this.db.prepare(`SELECT m.*, t.code test_code, t.name current_test_name, t.display_name current_display_name, d.name department_name, u.name unit_name
      FROM equipment_test_mappings m
      LEFT JOIN tests t ON t.id=m.test_id
      LEFT JOIN departments d ON d.id=t.department_id
      LEFT JOIN units u ON u.id=t.unit_id
      ORDER BY m.equipment_id, m.sort_order, COALESCE(t.name, m.test_name)`).all() as any[];
    return rows.map(e => ({
      ...e,
      active: !!e.is_active,
      mappings: mappings.filter(m => +m.equipment_id === +e.id).map(m => ({
        ...m,
        is_active: m.is_active !== 0,
        active: m.is_active !== 0,
        test_name: m.current_display_name || m.current_test_name || m.test_name || '',
        unit_name: m.unit_name || ''
      }))
    }));
  }

  saveEquipmentMaster(payload: any) {
    this.ensureEquipmentIntegrationSchema();
    const tx = this.db.transaction(() => {
      const id = +payload.id || 0;
      const name = this.normalizeName(payload.equipment_name || payload.name || '');
      const code = this.normalizeName(payload.equipment_code || payload.code || '').toUpperCase();
      if (!name) throw new Error('Equipment name is required.');
      if (!code) throw new Error('Equipment code is required.');
      const duplicate = this.db.prepare('SELECT id FROM equipment_master WHERE lower(equipment_code)=lower(?) AND id<>? LIMIT 1').get(code, id || 0) as any;
      if (duplicate?.id) throw new Error(`Equipment code ${code} already exists.`);
      const orderType = ['NONE','HTTP_GET_SAMPLE_ID','ASTM_QUERY','HL7_ORDER'].includes(String(payload.order_request_type || '').toUpperCase()) ? String(payload.order_request_type).toUpperCase() : 'HTTP_GET_SAMPLE_ID';
      const resultType = ['NONE','HTTP_POST','ASTM_RESULT','HL7_RESULT','MANUAL_IMPORT'].includes(String(payload.result_receive_type || '').toUpperCase()) ? String(payload.result_receive_type).toUpperCase() : 'HTTP_POST';
      const now = this.nowIst();
      let equipmentId = id;
      const vals = [
        name,
        code,
        this.normalizeName(payload.equipment_identifier || payload.equipment_no || payload.equipmentId || ''),
        this.normalizeName(payload.equipment_type || ''),
        this.normalizeName(payload.manufacturer || ''),
        this.normalizeName(payload.model || ''),
        orderType,
        resultType,
        payload.is_active === false || payload.active === false ? 0 : 1,
        String(payload.notes || '').trim(),
        now
      ];
      if (equipmentId) {
        this.db.prepare(`UPDATE equipment_master SET equipment_name=?,equipment_code=?,equipment_identifier=?,equipment_type=?,manufacturer=?,model=?,order_request_type=?,result_receive_type=?,is_active=?,notes=?,updated_at=? WHERE id=?`).run(...vals, equipmentId);
      } else {
        equipmentId = Number(this.db.prepare(`INSERT INTO equipment_master(equipment_name,equipment_code,equipment_identifier,equipment_type,manufacturer,model,order_request_type,result_receive_type,is_active,notes,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(...vals).lastInsertRowid);
      }

      this.db.prepare('DELETE FROM equipment_test_mappings WHERE equipment_id=?').run(equipmentId);
      const rows = Array.isArray(payload.mappings) ? payload.mappings : [];
      const usedTests = new Set<number>();
      rows.forEach((row: any, index: number) => {
        const testId = +row.test_id || +row.testId || 0;
        const analyzerCode = this.normalizeName(row.analyzer_code || row.analyzerCode || '').toUpperCase();
        const lisCode = this.normalizeName(row.lis_code || row.lisCode || analyzerCode).toUpperCase();
        if (!testId || !analyzerCode) return;
        if (usedTests.has(testId)) throw new Error('Same test mapped more than once for this equipment.');
        usedTests.add(testId);
        const test = this.db.prepare('SELECT name, display_name, decimal_places, rounding_mode FROM tests WHERE id=?').get(testId) as any;
        const roundingModeRaw = String(row.rounding_mode || '').toUpperCase().replace(/[\s-]+/g, '_');
        const roundingMode = ['NO_TRANSFORM','NOTRANSFORM','NONE','NEAREST','UP','DOWN'].includes(roundingModeRaw)
          ? (roundingModeRaw === 'NOTRANSFORM' ? 'NO_TRANSFORM' : roundingModeRaw)
          : 'NEAREST';
        const operator = ['NONE','+','-','*','/'].includes(String(row.transform_operator || 'NONE').toUpperCase()) ? String(row.transform_operator || 'NONE').toUpperCase() : 'NONE';
        const decimalsRaw = row.decimal_places === '' || row.decimal_places === null || row.decimal_places === undefined ? null : Math.max(0, Math.min(6, Number(row.decimal_places) || 0));
        this.db.prepare(`INSERT INTO equipment_test_mappings(equipment_id,test_id,test_name,analyzer_code,lis_code,decimal_places,rounding_mode,transform_operator,transform_value,is_active,sort_order,notes,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          equipmentId,
          testId,
          this.normalizeName(row.test_name || test?.display_name || test?.name || ''),
          analyzerCode,
          lisCode,
          decimalsRaw,
          roundingMode,
          operator,
          operator === 'NONE' ? null : (Number.isFinite(Number(row.transform_value)) ? Number(row.transform_value) : 0),
          row.is_active === false || row.active === false ? 0 : 1,
          +row.sort_order || (index + 1) * 1000,
          String(row.notes || '').trim(),
          now
        );
      });
      return equipmentId;
    });
    tx();
    return this.listEquipmentMasters();
  }

  deleteEquipmentMaster(id: number) {
    this.ensureEquipmentIntegrationSchema();
    if (!+id) return this.listEquipmentMasters();
    const row = this.db.prepare('SELECT id,is_active,equipment_name FROM equipment_master WHERE id=? LIMIT 1').get(+id) as any;
    if (row?.is_active) throw new Error('Active equipment cannot be deleted. Make it inactive first.');
    this.db.prepare('DELETE FROM equipment_master WHERE id=?').run(+id);
    return this.listEquipmentMasters();
  }

  getEquipmentMappingForRequest(equipmentId: number, activeOnly = true) {
    this.ensureEquipmentIntegrationSchema();
    const filter = activeOnly ? 'AND e.is_active=1 AND m.is_active=1' : '';
    return this.db.prepare(`SELECT e.id equipment_id, e.equipment_name, e.equipment_code, e.order_request_type, e.result_receive_type,
      m.*, t.code test_code, t.name test_name_master, t.display_name test_display_name, u.name unit_name
      FROM equipment_master e
      JOIN equipment_test_mappings m ON m.equipment_id=e.id
      JOIN tests t ON t.id=m.test_id
      LEFT JOIN units u ON u.id=t.unit_id
      WHERE e.id=? ${filter}
      ORDER BY m.sort_order, t.name`).all(+equipmentId) as any[];
  }


  getAnalyzerApiSettings() {
    const host = String(this.getSetting('analyzer.api.host', '127.0.0.1') || '127.0.0.1').trim() || '127.0.0.1';
    const port = Math.max(1, Math.min(65535, Number(this.getSetting('analyzer.api.port', '5055')) || 5055));
    let basePath = String(this.getSetting('analyzer.api.basePath', '/api/analyzer') || '/api/analyzer').trim() || '/api/analyzer';
    if (!basePath.startsWith('/')) basePath = '/' + basePath;
    basePath = basePath.replace(/\/+$/, '');
    const publicUrl = String(this.getSetting('analyzer.api.publicUrl', `http://${host}:${port}${basePath}`) || '').trim() || `http://${host}:${port}${basePath}`;
    const logPath = String(this.getSetting('analyzer.api.logPath', path.join(app.getPath('documents'), 'LIMS-Analyzer-API-Logs')) || '').trim() || path.join(app.getPath('documents'), 'LIMS-Analyzer-API-Logs');
    return {
      enabled: String(this.getSetting('analyzer.api.enabled', 'true')).toLowerCase() !== 'false',
      host,
      port,
      basePath,
      publicUrl,
      logPath
    };
  }

  analyzerEquipmentSummary(equipmentId: number) {
    this.ensureEquipmentIntegrationSchema();
    return this.db.prepare('SELECT id,equipment_name,equipment_code,equipment_identifier,is_active,order_request_type,result_receive_type FROM equipment_master WHERE id=?').get(+equipmentId) as any;
  }

  protected analyzerNormalizeCode(value: any) { return String(value ?? '').trim().toUpperCase(); }

  protected analyzerPatientName(row: any) {
    return [row?.title, row?.patient_name].map(x => String(x || '').trim()).filter(Boolean).join(' ').trim();
  }

  protected analyzerOrderRowsFromBarcode(sampleId: string) {
    return this.db.prepare(`SELECT qbi.*, b.bill_no, b.bill_date, p.id patient_id, p.patient_no, p.title, p.name patient_name, p.age, p.age_value, p.age_unit, p.gender, p.mobile, p.email, p.dob, c.name ref_by,
        t.code test_code, t.name test_name_master, t.display_name test_display_name, u.name unit_name
      FROM quick_reporting_barcode_items qbi
      JOIN bills b ON b.id=qbi.bill_id
      JOIN patients p ON p.id=b.patient_id
      LEFT JOIN consultants c ON c.id=b.consultant_id
      JOIN tests t ON t.id=qbi.test_id
      LEFT JOIN units u ON u.id=t.unit_id
      WHERE TRIM(COALESCE(qbi.sample_id,''))=? AND COALESCE(qbi.barcode_generated,0)=1 AND qbi.test_id IS NOT NULL
      ORDER BY qbi.bill_id, qbi.collection_datetime, qbi.item_key`).all(sampleId) as any[];
  }

  protected analyzerOrderRowsFromQuickReport(sampleId: string) {
    return this.db.prepare(`SELECT qri.*, qr.report_no, qr.status report_status, b.bill_no, b.bill_date, p.id patient_id, p.patient_no, p.title, p.name patient_name, p.age, p.age_value, p.age_unit, p.gender, p.mobile, p.email, p.dob, c.name ref_by,
        t.code test_code, t.name test_name_master, t.display_name test_display_name, u.name unit_name
      FROM quick_report_items qri
      JOIN quick_reports qr ON qr.id=qri.quick_report_id
      JOIN bills b ON b.id=qri.bill_id
      JOIN patients p ON p.id=b.patient_id
      LEFT JOIN consultants c ON c.id=b.consultant_id
      JOIN tests t ON t.id=qri.test_id
      LEFT JOIN units u ON u.id=t.unit_id
      WHERE TRIM(COALESCE(qri.sample_id,''))=? AND qri.test_id IS NOT NULL
      ORDER BY qri.bill_id, qri.collection_datetime, qri.item_key`).all(sampleId) as any[];
  }

  getAnalyzerOrder(sampleIdInput: any, equipmentIdInput: any) {
    this.ensureEquipmentIntegrationSchema();
    const sampleId = String(sampleIdInput ?? '').trim();
    const equipmentId = Number(equipmentIdInput || 0);
    if (!sampleId) return { status:false, message:'sampleId is required.', sampleId:'', equipmentId, patient:null, collection:null, tests:[] };
    if (!equipmentId) return { status:false, message:'equipmentId is required.', sampleId, equipmentId, patient:null, collection:null, tests:[] };

    const equipment = this.analyzerEquipmentSummary(equipmentId);
    if (!equipment?.id) return { status:false, message:`Equipment ${equipmentId} was not found.`, sampleId, equipmentId, patient:null, collection:null, tests:[] };
    if (+equipment.is_active !== 1) return { status:false, message:`Equipment ${equipment.equipment_name || equipmentId} is inactive.`, sampleId, equipmentId, patient:null, collection:null, tests:[] };
    if (String(equipment.order_request_type || '').toUpperCase() === 'NONE') return { status:false, message:`Order request is disabled for ${equipment.equipment_name || equipmentId}.`, sampleId, equipmentId, patient:null, collection:null, tests:[] };

    const mappings = this.getEquipmentMappingForRequest(equipmentId, true) as any[];
    const byTestId = new Map<number, any>();
    mappings.forEach((m:any) => byTestId.set(+m.test_id, m));
    const rows = this.analyzerOrderRowsFromBarcode(sampleId);
    const fallbackRows = rows.length ? [] : this.analyzerOrderRowsFromQuickReport(sampleId);
    const sourceRows = rows.length ? rows : fallbackRows;
    if (!sourceRows.length) return { status:false, message:`No order found for sampleId ${sampleId}.`, equipmentId, equipment, sampleId, patient:null, collection:null, tests:[] };

    const matched = sourceRows.filter((r:any) => byTestId.has(+r.test_id));
    const first = matched[0] || sourceRows[0];
    const patient = first ? {
      billId: +first.bill_id || 0,
      billNo: first.bill_no || '',
      billDate: first.bill_date || '',
      patientId: +first.patient_id || 0,
      patientNo: first.patient_no || '',
      name: this.analyzerPatientName(first),
      age: String(first.age || '').trim() || [first.age_value, first.age_unit].filter(Boolean).join(' '),
      ageValue: first.age_value ?? null,
      ageUnit: first.age_unit || '',
      gender: first.gender || '',
      mobileNo: first.mobile || '',
      email: first.email || '',
      dateOfBirth: first.dob || '',
      refBy: first.ref_by || ''
    } : null;
    const collection = first ? {
      specimenTypeId: +first.specimen_type_id || 0,
      specimenName: first.specimen_name || '',
      collectionType: first.collection_type || '',
      collectTiming: first.collect_timing || 'NOW',
      expectedCollectAt: first.expected_collect_at || '',
      collectionDate: first.collection_date || '',
      collectionTime: first.collection_time || '',
      collectionDateTime: first.collection_datetime || ''
    } : null;
    const tests = matched.map((r:any) => {
      const m = byTestId.get(+r.test_id) || {};
      return {
        itemKey: r.item_key || '',
        billItemId: +r.bill_item_id || 0,
        testId: +r.test_id || 0,
        testName: m.test_display_name || m.test_name_master || r.test_display_name || r.test_name_master || r.test_name || '',
        testCode: r.test_code || m.test_code || '',
        sampleId,
        specimenName: r.specimen_name || '',
        analyzerCode: m.analyzer_code || '',
        lisCode: m.lis_code || m.analyzer_code || '',
        unit: r.unit_name || m.unit_name || '',
        sortOrder: +m.sort_order || 0
      };
    });
    return {
      status: tests.length > 0,
      message: tests.length ? 'Order found' : 'Order found, but no active tests are mapped for this equipment.',
      equipmentId,
      equipment: { id:+equipment.id, name:equipment.equipment_name, code:equipment.equipment_code, identifier:equipment.equipment_identifier || '' },
      sampleId,
      patient,
      collection,
      tests,
      reportDetails: {
        sampleId,
        patientName: patient?.name || '',
        age: patient?.age || '',
        sex: patient?.gender || '',
        gender: patient?.gender || '',
        uhId: patient?.patientNo || '',
        refBy: patient?.refBy || '',
        billDate: patient?.billDate || '',
        lisTests: tests.map((t:any) => ({ sampleNo: sampleId, sampleId, analyzerCode: t.analyzerCode, lisId: t.lisCode, lisCode: t.lisCode, testId: t.testId, testName: t.testName, unit: t.unit }))
      }
    };
  }

  protected analyzerApplyTransform(rawValue: any, mapping: any) {
    const rawText = String(rawValue ?? '').trim();
    const n = Number(rawText);
    if (!rawText || !Number.isFinite(n)) return rawText;
    const op = String(mapping?.transform_operator || 'NONE').toUpperCase();
    const v = Number(mapping?.transform_value);
    let out = n;
    if (op === '+' && Number.isFinite(v)) out = n + v;
    else if (op === '-' && Number.isFinite(v)) out = n - v;
    else if (op === '*' && Number.isFinite(v)) out = n * v;
    else if (op === '/' && Number.isFinite(v) && v !== 0) out = n / v;
    const decimals = mapping?.decimal_places === null || mapping?.decimal_places === undefined || mapping?.decimal_places === '' ? null : Math.max(0, Math.min(6, Number(mapping.decimal_places) || 0));
    const mode = String(mapping?.rounding_mode || 'NEAREST').toUpperCase().replace(/[\s-]+/g, '_');
    if (mode === 'NO_TRANSFORM' || mode === 'NOTRANSFORM') return rawText;
    if (decimals === null || mode === 'NONE') return String(out);
    const factor = Math.pow(10, decimals);
    if (mode === 'UP') out = Math.ceil(out * factor) / factor;
    else if (mode === 'DOWN') out = Math.floor(out * factor) / factor;
    else out = Math.round(out * factor) / factor;
    return out.toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  }

  protected analyzerResultTimestamp(input: any) {
    const raw = String(input || '').trim();
    let dt: Date | null = null;
    if (raw) {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) dt = parsed;
    }
    if (!dt) return this.nowIst();
    return new Date(dt.getTime() + 330 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  }

  saveAnalyzerResults(payload: any) {
    this.ensureEquipmentIntegrationSchema();
    const equipmentId = Number(payload?.equipmentId || payload?.equipment_id || payload?.machineId || payload?.machine_id || 0);
    const sampleId = String(payload?.sampleId || payload?.sample_id || payload?.sampleNo || payload?.sample_no || '').trim();
    if (!equipmentId) return { status:false, message:'equipmentId is required.', equipmentId, sampleId, updatedCount:0, failedCount:0, details:[] };
    if (!sampleId) return { status:false, message:'sampleId is required.', equipmentId, sampleId, updatedCount:0, failedCount:0, details:[] };
    const equipment = this.analyzerEquipmentSummary(equipmentId);
    if (!equipment?.id) return { status:false, message:`Equipment ${equipmentId} was not found.`, equipmentId, sampleId, updatedCount:0, failedCount:0, details:[] };
    if (+equipment.is_active !== 1) return { status:false, message:`Equipment ${equipment.equipment_name || equipmentId} is inactive.`, equipmentId, sampleId, updatedCount:0, failedCount:0, details:[] };
    if (String(equipment.result_receive_type || '').toUpperCase() === 'NONE') return { status:false, message:`Result posting is disabled for ${equipment.equipment_name || equipmentId}.`, equipmentId, sampleId, updatedCount:0, failedCount:0, details:[] };

    const incomingRows = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload) ? payload : [payload];
    const mappings = this.getEquipmentMappingForRequest(equipmentId, true) as any[];
    const byAnalyzer = new Map<string, any>();
    mappings.forEach((m:any) => {
      byAnalyzer.set(this.analyzerNormalizeCode(m.analyzer_code), m);
      if (m.lis_code) byAnalyzer.set(this.analyzerNormalizeCode(m.lis_code), m);
    });
    const now = this.analyzerResultTimestamp(payload?.resultDateTime || payload?.result_datetime || payload?.resultTime || payload?.result_time);
    const [datePart, timePart] = now.split(' ');
    const updateQb = this.db.prepare(`UPDATE quick_reporting_barcode_items SET result_value=?, raw_result_value=?, transformed_result_value=?, result_updated_at=?, result_updated_date=?, result_updated_time=?, result_source='ANALYZER', result_equipment_id=?, result_analyzer_code=?, updated_at=? WHERE TRIM(COALESCE(sample_id,''))=? AND test_id=?`);
    // Never overwrite finished/approved reports or manually typed values.
    const updateQr = this.db.prepare(`UPDATE quick_report_items SET result_value=?, raw_result_value=?, transformed_result_value=?, result_updated_at=?, result_updated_date=?, result_updated_time=?, result_source='ANALYZER', result_equipment_id=?, result_analyzer_code=?, final_result_source='ANALYZER'
      WHERE TRIM(COALESCE(sample_id,''))=? AND test_id=?
        AND quick_report_id IN (
          SELECT id FROM quick_reports WHERE UPPER(COALESCE(status,'FINISHED')) NOT IN ('FINISHED','APPROVED','CANCELLED')
        )
        AND (
          TRIM(COALESCE(result_value,''))=''
          OR UPPER(COALESCE(final_result_source,result_source,'')) IN ('','ANALYZER')
        )`);
    const updateRi = this.db.prepare(`UPDATE report_items SET result_value=?, raw_result_value=?, transformed_result_value=?, result_updated_at=?, result_updated_date=?, result_updated_time=?, result_source='ANALYZER', result_equipment_id=?, result_analyzer_code=?, final_result_source='ANALYZER', result_status='RESULT_ENTERED'
      WHERE TRIM(COALESCE(specimen_id,''))=? AND test_id=?
        AND report_id IN (
          SELECT id FROM reports WHERE UPPER(COALESCE(status,'')) NOT IN ('APPROVED','APPROVED_CANCELLED','CANCELLED','FINISHED')
        )
        AND (
          TRIM(COALESCE(result_value,''))=''
          OR UPPER(COALESCE(final_result_source,result_source,'')) IN ('','ANALYZER')
        )`);
    const details:any[] = [];
    const tx = this.db.transaction(() => {
      for (const row of incomingRows) {
        const analyzerCode = this.analyzerNormalizeCode(row?.analyzerCode || row?.analyzer_code || row?.lisCode || row?.lis_code || row?.code);
        const rawValue = row?.result ?? row?.value ?? row?.resultValue ?? row?.result_value ?? '';
        if (!analyzerCode) { details.push({ status:'failed', reason:'Missing analyzerCode', rawValue }); continue; }
        const mapping = byAnalyzer.get(analyzerCode);
        if (!mapping?.test_id) { details.push({ analyzerCode, rawValue, status:'failed', reason:'Analyzer code is not active/mapped for this equipment.' }); continue; }
        const resultTime = this.analyzerResultTimestamp(row?.resultDateTime || row?.result_datetime || row?.resultTime || row?.result_time || now);
        const [dPart, tPart] = resultTime.split(' ');
        const savedValue = this.analyzerApplyTransform(rawValue, mapping);
        const qbr:any = updateQb.run(savedValue, String(rawValue ?? ''), savedValue, resultTime, dPart || datePart, tPart || timePart, equipmentId, analyzerCode, resultTime, sampleId, +mapping.test_id);
        const qrr:any = updateQr.run(savedValue, String(rawValue ?? ''), savedValue, resultTime, dPart || datePart, tPart || timePart, equipmentId, analyzerCode, sampleId, +mapping.test_id);
        const rir:any = updateRi.run(savedValue, String(rawValue ?? ''), savedValue, resultTime, dPart || datePart, tPart || timePart, equipmentId, analyzerCode, sampleId, +mapping.test_id);
        const changed = Number(qbr?.changes || 0) + Number(qrr?.changes || 0) + Number(rir?.changes || 0);
        details.push({ analyzerCode, testId:+mapping.test_id, testName:mapping.test_display_name || mapping.test_name_master || mapping.test_name || '', rawValue:String(rawValue ?? ''), savedValue, resultUpdatedAt:resultTime, status: changed > 0 ? 'updated' : 'failed', reason: changed > 0 ? '' : 'Mapped test was not found for this sampleId (or report is finished/manual).', updatedRows: changed });
      }
    });
    tx();
    const updatedCount = details.filter(x => x.status === 'updated').length;
    return { status: updatedCount > 0, message: updatedCount > 0 ? 'Results processed' : 'No results updated', equipmentId, equipment: { id:+equipment.id, name:equipment.equipment_name, code:equipment.equipment_code }, sampleId, updatedCount, failedCount: details.length - updatedCount, details };
  }

  listTests(activeOnly = false) {
    const rows = this.db.prepare(`SELECT t.*, d.name department_name, u.name unit_name, m.name method_name,
      COALESCE(NULLIF(t.billing_order,0), t.priority * 1000, 1000) billing_order,
      COALESCE(NULLIF(t.report_order,0), t.priority * 1000, 1000) report_order
      FROM tests t
      LEFT JOIN departments d ON d.id=t.department_id
      LEFT JOIN units u ON u.id=t.unit_id
      LEFT JOIN test_methods m ON m.id=t.method_id
      ${activeOnly?'WHERE t.active=1 AND t.billable=1':''}
      ORDER BY d.priority, COALESCE(NULLIF(t.report_order,0), t.priority * 1000, 1000), t.name`).all() as any[];
    const specimens = this.db.prepare('SELECT m.test_id, s.id, s.name, m.is_default FROM test_specimen_mappings m JOIN specimen_types s ON s.id=m.specimen_type_id ORDER BY m.display_order,s.name').all() as any[];
    const options = this.db.prepare('SELECT * FROM test_result_options ORDER BY display_order, option_label, option_value').all() as any[];
    const refs = this.db.prepare('SELECT * FROM test_reference_ranges ORDER BY display_order, gender').all() as any[];
    const formulas = this.db.prepare('SELECT * FROM test_formulas WHERE is_active=1 ORDER BY id DESC').all() as any[];
    const formulaVars = this.db.prepare(`SELECT v.*, t.name source_test_name, t.code source_test_code
      FROM test_formula_variables v
      LEFT JOIN tests t ON t.id=v.source_test_id
      ORDER BY v.id`).all() as any[];
    return rows.map(t => {
      const formula = formulas.find(f => +f.test_id === +t.id) || null;
      return {
        ...t,
        method: t.method_name || t.method || '',
        side_header: '',
        specimen_ids: specimens.filter(s => +s.test_id === +t.id).map(s => s.id),
        specimen_names: specimens.filter(s => +s.test_id === +t.id).map(s => s.name).join(', '),
        options: options.filter(o => +o.test_id === +t.id),
        reference_ranges: refs.filter(r => +r.test_id === +t.id),
        formula: formula ? { ...formula, variables: formulaVars.filter(v => +v.formula_id === +formula.id) } : null
      };
    });
  }

  /** Single test with full edit graph — never used for list screens. */
  getTest(id: number) {
    const testId = Number(id || 0);
    if (!testId) return null;
    const t = this.db.prepare(`SELECT t.*, d.name department_name, u.name unit_name, m.name method_name,
      COALESCE(NULLIF(t.billing_order,0), t.priority * 1000, 1000) billing_order,
      COALESCE(NULLIF(t.report_order,0), t.priority * 1000, 1000) report_order
      FROM tests t
      LEFT JOIN departments d ON d.id=t.department_id
      LEFT JOIN units u ON u.id=t.unit_id
      LEFT JOIN test_methods m ON m.id=t.method_id
      WHERE t.id=?`).get(testId) as any;
    if (!t) return null;
    const specimens = this.db.prepare(`SELECT m.test_id, s.id, s.name, m.is_default
      FROM test_specimen_mappings m JOIN specimen_types s ON s.id=m.specimen_type_id
      WHERE m.test_id=? ORDER BY m.display_order,s.name`).all(testId) as any[];
    const options = this.db.prepare('SELECT * FROM test_result_options WHERE test_id=? ORDER BY display_order, option_label, option_value').all(testId) as any[];
    const refs = this.db.prepare('SELECT * FROM test_reference_ranges WHERE test_id=? ORDER BY display_order, gender').all(testId) as any[];
    const formula = this.db.prepare('SELECT * FROM test_formulas WHERE test_id=? AND is_active=1 ORDER BY id DESC LIMIT 1').get(testId) as any;
    const formulaVars = formula
      ? this.db.prepare(`SELECT v.*, t.name source_test_name, t.code source_test_code
          FROM test_formula_variables v LEFT JOIN tests t ON t.id=v.source_test_id
          WHERE v.formula_id=? ORDER BY v.id`).all(+formula.id) as any[]
      : [];
    return {
      ...t,
      method: t.method_name || t.method || '',
      side_header: '',
      specimen_ids: specimens.map(s => s.id),
      specimen_names: specimens.map(s => s.name).join(', '),
      options,
      reference_ranges: refs,
      formula: formula ? { ...formula, variables: formulaVars } : null
    };
  }

  /** Paged Masters test list — scalar rows only (no options/refs/formulas). */
  searchMastersTests(filters: any = {}) {
    const q = String(filters?.q || filters?.search || '').trim();
    const pageSize = [25, 50, 100].includes(+filters?.pageSize) ? +filters.pageSize : 50;
    const page = Math.max(1, Math.floor(+filters?.page || 1));
    const offset = (page - 1) * pageSize;
    const state = String(filters?.state || 'ACTIVE').toUpperCase();
    const status = String(filters?.status || 'ALL').toUpperCase();
    const departmentId = Number(filters?.departmentId || 0) || 0;
    const escapeLike = (s: string) => s.replace(/([%_\\])/g, '\\$1');
    const like = `%${escapeLike(q.toLowerCase())}%`;

    const where: string[] = [];
    const args: any[] = [];
    if (state === 'ACTIVE') where.push('COALESCE(t.active,1)=1');
    else if (state === 'DEACTIVATED') where.push('COALESCE(t.active,1)=0');
    if (status === 'BILLABLE') where.push('COALESCE(t.billable,1)=1');
    else if (status === 'NON_BILLABLE') where.push('COALESCE(t.billable,1)=0');
    if (departmentId > 0) { where.push('t.department_id=?'); args.push(departmentId); }
    if (q) {
      where.push(`(
        lower(COALESCE(t.name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(t.display_name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(t.code,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(t.search_keywords,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(d.name,'')) LIKE ? ESCAPE '\\'
      )`);
      args.push(like, like, like, like, like);
    }
    const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';

    const activeCount = +((this.db.prepare(`SELECT COUNT(*) c FROM tests t WHERE COALESCE(t.active,1)=1`).get() as any)?.c || 0);
    const deactivatedCount = +((this.db.prepare(`SELECT COUNT(*) c FROM tests t WHERE COALESCE(t.active,1)=0`).get() as any)?.c || 0);

    const deptArgs: any[] = [];
    const deptWhere: string[] = ['COALESCE(t.active,1)=1'];
    if (status === 'BILLABLE') deptWhere.push('COALESCE(t.billable,1)=1');
    else if (status === 'NON_BILLABLE') deptWhere.push('COALESCE(t.billable,1)=0');
    if (q) {
      deptWhere.push(`(
        lower(COALESCE(t.name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(t.display_name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(t.code,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(t.search_keywords,'')) LIKE ? ESCAPE '\\'
      )`);
      deptArgs.push(like, like, like, like);
    }
    const byDepartmentRows = this.db.prepare(`SELECT t.department_id id, COUNT(*) c
      FROM tests t
      WHERE ${deptWhere.join(' AND ')} AND COALESCE(t.department_id,0)>0
      GROUP BY t.department_id`).all(...deptArgs) as any[];
    const byDepartment: Record<string, number> = {};
    for (const row of byDepartmentRows) byDepartment[String(row.id)] = +row.c || 0;
    const activeFilteredTotal = +((this.db.prepare(`SELECT COUNT(*) c FROM tests t WHERE ${deptWhere.join(' AND ')}`).get(...deptArgs) as any)?.c || 0);

    const total = +((this.db.prepare(`SELECT COUNT(*) c
      FROM tests t LEFT JOIN departments d ON d.id=t.department_id${whereSql}`).get(...args) as any)?.c || 0);

    const rows = this.db.prepare(`SELECT t.id, t.code, t.name, t.display_name, t.department_id, t.unit_id, t.price,
      t.active, t.billable, t.active_for_reporting, t.result_data_type, t.input_control_type, t.result_mode,
      t.priority, t.method,
      COALESCE(NULLIF(t.billing_order,0), t.priority * 1000, 1000) billing_order,
      COALESCE(NULLIF(t.report_order,0), t.priority * 1000, 1000) report_order,
      d.name department_name, u.name unit_name, m.name method_name,
      (SELECT GROUP_CONCAT(s.name, ', ') FROM test_specimen_mappings sm
        JOIN specimen_types s ON s.id=sm.specimen_type_id WHERE sm.test_id=t.id) specimen_names
      FROM tests t
      LEFT JOIN departments d ON d.id=t.department_id
      LEFT JOIN units u ON u.id=t.unit_id
      LEFT JOIN test_methods m ON m.id=t.method_id
      ${whereSql}
      ORDER BY COALESCE(d.priority,9999), COALESCE(NULLIF(t.report_order,0), t.priority * 1000, 1000), t.name
      LIMIT ? OFFSET ?`).all(...args, pageSize, offset) as any[];

    return {
      rows: rows.map((t: any) => ({
        ...t,
        method: t.method_name || t.method || '',
        specimen_names: t.specimen_names || '',
        active: !!t.active,
        billable: !!t.billable,
        active_for_reporting: t.active_for_reporting !== 0
      })),
      total,
      page,
      pageSize,
      counts: {
        ACTIVE: activeCount,
        DEACTIVATED: deactivatedCount,
        filtered: total,
        activeFiltered: activeFilteredTotal,
        byDepartment
      }
    };
  }

  /** Lightweight catalog for Billing search — never returns full master graphs. */
  searchBillingCatalog(filters: any = {}) {
    const q = String(filters?.q || filters?.search || '').trim();
    const limit = Math.min(80, Math.max(1, Number(filters?.limit || 40) || 40));
    const recentKeys = Array.isArray(filters?.recentKeys) ? filters.recentKeys.map((k: any) => String(k || '')).filter(Boolean).slice(0, 20) : [];
    const escapeLike = (s: string) => s.replace(/([%_\\])/g, '\\$1');
    const qLower = q.toLowerCase();

    const mapTest = (t: any) => ({
      id: +t.id,
      code: t.code || '',
      name: t.name || '',
      display_name: t.display_name || t.name || '',
      price: +t.price || 0,
      running_cost: +t.running_cost || 0,
      department_name: t.department_name || '',
      unit_name: t.unit_name || '',
      billing_order: +t.billing_order || +t.priority || 0,
      report_order: +t.report_order || +t.priority || 0,
      priority: +t.priority || 0,
      side_header: '',
      active: 1,
      billable: 1,
      search_keywords: t.search_keywords || '',
      itemType: 'TEST' as const,
      typeLabel: 'Test',
      key: `TEST:${t.id}`,
      meta: `${t.code || 'Test'} · ${t.department_name || 'General'}${t.unit_name ? ' · ' + t.unit_name : ''}`,
      shortName: String(t.display_name || t.name || '').slice(0, 18)
    });
    const mapProfile = (p: any) => ({
      id: +p.id,
      code: p.code || '',
      name: p.name || '',
      display_name: p.display_name || p.name || '',
      price: +p.price || 0,
      running_cost: +p.running_cost || 0,
      department_name: p.department_name || 'Mixed',
      billing_order: +p.billing_order || +p.priority || 0,
      report_order: +p.report_order || +p.priority || 0,
      priority: +p.priority || 0,
      side_header: p.side_header || '',
      active: 1,
      billable: 1,
      search_keywords: p.search_keywords || '',
      tests: [],
      itemType: 'PROFILE' as const,
      typeLabel: 'Profile',
      key: `PROFILE:${p.id}`,
      meta: `${p.code || p.side_header || 'Profile'}`,
      shortName: String(p.display_name || p.name || '').slice(0, 18)
    });

    const matchesQuery = (row: any) => {
      if (!qLower) return true;
      const hay = [
        row?.name, row?.display_name, row?.code, row?.search_keywords, row?.department_name, row?.meta
      ].map((x: any) => String(x || '').toLowerCase()).join(' ');
      return qLower.split(/\s+/).filter(Boolean).every((term) => hay.includes(term));
    };

    const relevance = (row: any) => {
      const name = String(row?.display_name || row?.name || '').toLowerCase();
      const code = String(row?.code || '').toLowerCase();
      let score = 0;
      if (name === qLower || code === qLower) score += 500;
      if (name.startsWith(qLower)) score += 200;
      if (code.startsWith(qLower)) score += 180;
      if (name.includes(qLower)) score += 80;
      if (code.includes(qLower)) score += 60;
      if (String(row?.search_keywords || '').toLowerCase().includes(qLower)) score += 40;
      // Prefer real masters over stress-seed rows when scores tie.
      if (String(row?.code || '').toUpperCase().startsWith('STRESS-')) score -= 30;
      return score;
    };

    const loadRecent = (requireMatch: boolean) => {
      const recent: any[] = [];
      for (const key of recentKeys) {
        const [type, idRaw] = String(key).split(':');
        const id = Number(idRaw || 0);
        if (!id) continue;
        if (String(type).toUpperCase() === 'PROFILE') {
          const row = this.db.prepare(`SELECT p.*, CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name
            FROM profiles p LEFT JOIN departments d ON d.id=p.department_id
            WHERE p.id=? AND COALESCE(p.active,1)=1 AND COALESCE(p.billable,1)=1`).get(id) as any;
          if (row) {
            const mapped = { ...mapProfile(row), reason: 'Recent' };
            if (!requireMatch || matchesQuery(mapped)) recent.push(mapped);
          }
        } else {
          const row = this.db.prepare(`SELECT t.*, d.name department_name, u.name unit_name
            FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id
            WHERE t.id=? AND COALESCE(t.active,1)=1 AND COALESCE(t.billable,1)=1`).get(id) as any;
          if (row) {
            const mapped = { ...mapTest(row), reason: 'Recent' };
            if (!requireMatch || matchesQuery(mapped)) recent.push(mapped);
          }
        }
      }
      return recent;
    };

    if (q.length >= 2) {
      // Fetch a wider SQL pool, then rank/filter in JS so LIMIT isn't filled by unrelated billing_order rows.
      const sqlLimit = Math.min(200, Math.max(limit * 4, 80));
      const likeLower = `%${escapeLike(qLower)}%`;
      const profiles = this.db.prepare(`SELECT p.*, CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name
        FROM profiles p LEFT JOIN departments d ON d.id=p.department_id
        WHERE COALESCE(p.active,1)=1 AND COALESCE(p.billable,1)=1
          AND (
            lower(COALESCE(p.name,'')) LIKE ? ESCAPE '\\'
            OR lower(COALESCE(p.display_name,'')) LIKE ? ESCAPE '\\'
            OR lower(COALESCE(p.code,'')) LIKE ? ESCAPE '\\'
            OR lower(COALESCE(p.search_keywords,'')) LIKE ? ESCAPE '\\'
          )
        LIMIT ?`).all(likeLower, likeLower, likeLower, likeLower, sqlLimit) as any[];
      const tests = this.db.prepare(`SELECT t.*, d.name department_name, u.name unit_name
        FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id
        WHERE COALESCE(t.active,1)=1 AND COALESCE(t.billable,1)=1
          AND (
            lower(COALESCE(t.name,'')) LIKE ? ESCAPE '\\'
            OR lower(COALESCE(t.display_name,'')) LIKE ? ESCAPE '\\'
            OR lower(COALESCE(t.code,'')) LIKE ? ESCAPE '\\'
            OR lower(COALESCE(t.search_keywords,'')) LIKE ? ESCAPE '\\'
          )
        LIMIT ?`).all(likeLower, likeLower, likeLower, likeLower, sqlLimit) as any[];

      const recent = loadRecent(true);
      const seen = new Set(recent.map((r) => r.key));
      const matched = [...profiles.map(mapProfile), ...tests.map(mapTest)]
        .filter((row) => matchesQuery(row) && !seen.has(row.key))
        .map((row) => ({ ...row, _score: relevance(row) }))
        .sort((a, b) => b._score - a._score || String(a.name).localeCompare(String(b.name)));

      const out = [
        ...recent.map((r) => ({ ...r, _score: relevance(r) + 20 })),
        ...matched
      ]
        .sort((a, b) => b._score - a._score || String(a.name).localeCompare(String(b.name)))
        .slice(0, limit)
        .map(({ _score, ...row }) => row);
      return out;
    }

    // Empty / short query: recent + small popular set (prefer non-STRESS masters).
    const out = loadRecent(false);
    const seen = new Set(out.map((r) => r.key));
    const addRows = (rows: any[], maxAdd: number) => {
      let added = 0;
      for (const row of rows) {
        if (seen.has(row.key)) continue;
        out.push(row);
        seen.add(row.key);
        added += 1;
        if (added >= maxAdd) break;
      }
    };
    const profiles = this.db.prepare(`SELECT p.*, CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name
      FROM profiles p LEFT JOIN departments d ON d.id=p.department_id
      WHERE COALESCE(p.active,1)=1 AND COALESCE(p.billable,1)=1
      ORDER BY CASE WHEN p.code LIKE 'STRESS-%' THEN 1 ELSE 0 END, COALESCE(NULLIF(p.billing_order,0), p.priority), p.name
      LIMIT 12`).all() as any[];
    const tests = this.db.prepare(`SELECT t.*, d.name department_name, u.name unit_name
      FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id
      WHERE COALESCE(t.active,1)=1 AND COALESCE(t.billable,1)=1
      ORDER BY CASE WHEN t.code LIKE 'STRESS-%' THEN 1 ELSE 0 END, COALESCE(NULLIF(t.billing_order,0), t.priority), t.name
      LIMIT 12`).all() as any[];
    addRows(profiles.map((p) => ({ ...mapProfile(p), reason: 'Suggested' })), 4);
    addRows(tests.map((t) => ({ ...mapTest(t), reason: 'Suggested' })), 5);
    return out.slice(0, limit);
  }

  getBillingCatalogItem(type: string, id: number) {
    const kind = String(type || '').toUpperCase();
    const itemId = Number(id || 0);
    if (!itemId) return null;
    if (kind === 'PROFILE') {
      const row = this.db.prepare(`SELECT p.*, CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name
        FROM profiles p LEFT JOIN departments d ON d.id=p.department_id WHERE p.id=?`).get(itemId) as any;
      return row ? { ...row, itemType: 'PROFILE', key: `PROFILE:${row.id}` } : null;
    }
    const row = this.db.prepare(`SELECT t.*, d.name department_name, u.name unit_name
      FROM tests t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN units u ON u.id=t.unit_id WHERE t.id=?`).get(itemId) as any;
    return row ? { ...row, itemType: 'TEST', key: `TEST:${row.id}` } : null;
  }

  saveTest(t: any) {
    this.ensureAdvancedTestMasterSchema();
    const tx = this.db.transaction(() => {
      const id=+t.id||0;
      const code = this.normalizeName(t.code || '').toUpperCase();
      if (!code) throw new Error('Test code is required.');
      const duplicateCode = this.db.prepare('SELECT id FROM tests WHERE lower(code)=lower(?) AND id<>? LIMIT 1').get(code, id || 0) as any;
      if (duplicateCode?.id) throw new Error(`Test code ${code} already exists. Please use a unique code.`);
      const departmentId = t.department_id || null;
      const billingOrder = +t.billing_order || (id ? (+t.priority ? +t.priority * 1000 : 0) : this.nextTestOrder(departmentId, 'billing_order'));
      const reportOrder = +t.report_order || (id ? (+t.priority ? +t.priority * 1000 : 0) : this.nextTestOrder(departmentId, 'report_order'));
      const priority = Math.max(1, Math.round((reportOrder || billingOrder || 1000) / 1000));
      const methodId = this.findOrCreateMethodId(t.method || t.method_name || '');
      const displayName = this.normalizeName(t.display_name || t.report_name || t.name || '');
      const normalRangeText = this.normalizeName(this.defaultReferenceTextFromPayload(t));
      const noUnit = this.toBool01(t.no_unit) === 1;
      const decimalPlaces = Math.max(0, Math.min(6, Number(t.decimal_places ?? t.rounding_decimals ?? 2) || 0));
      const roundingModeRaw = String(t.rounding_mode || '').toUpperCase().replace(/[\s-]+/g, '_');
      const roundingMode = ['NO_TRANSFORM','NOTRANSFORM','NONE','NEAREST','UP','DOWN'].includes(roundingModeRaw)
        ? (roundingModeRaw === 'NOTRANSFORM' ? 'NO_TRANSFORM' : roundingModeRaw)
        : 'NEAREST';
      const numberFormat = ['NONE','INDIAN','WESTERN'].includes(String(t.number_format || '').toUpperCase()) ? String(t.number_format).toUpperCase() : 'NONE';
      const outputOperator = ['+','-','*','/'].includes(String(t.output_operator || '+')) ? String(t.output_operator || '+') : '+';
      const outputConstant = Number.isFinite(Number(t.output_constant)) ? Number(t.output_constant) : 0;
      const predefinedFormulaKey = this.normalizeName(t.predefined_formula_key || t.formula?.predefined_formula_key || '');
      const collectionRuleRaw = String(t.collection_rule || 'NORMAL').toUpperCase();
      const collectionRule = ['NORMAL','FASTING','POST_PRANDIAL','TIMED_INTERVAL'].includes(collectionRuleRaw) ? collectionRuleRaw : 'NORMAL';
      const fastingHours = Math.max(0, Math.min(24, Number(t.fasting_hours ?? 8) || 0));
      const collectionGapMinutes = Math.max(0, Math.min(1440, Number(t.collection_gap_minutes ?? (collectionRule === 'POST_PRANDIAL' ? 120 : 0)) || 0));
      const collectionDependencyRaw = String(t.collection_dependency || (collectionRule === 'POST_PRANDIAL' ? 'MEAL_TIME' : 'NONE')).toUpperCase();
      const collectionDependency = ['NONE','MEAL_TIME','FASTING_SAMPLE','PREVIOUS_SAMPLE'].includes(collectionDependencyRaw) ? collectionDependencyRaw : 'NONE';
      const sameSpecimenAllowed = t.same_specimen_allowed === false ? 0 : 1;
      const collectionInstruction = this.normalizeName(t.collection_instruction || '');
      const interpretationText = String(t.interpretation_text ?? t.interpretation_html ?? t.interpretation ?? '');
      const interpretationEnabled = this.toBool01(t.interpretation_enabled);
      const inputControlRaw = String(t.input_control_type || 'TEXTBOX').trim().toUpperCase().replace(/[- ]+/g, '_');
      let inputControlType = ['DROPDOWN','RADIO','CHECKBOX','SELECT','OPTION_SELECT','SEARCH_SELECT','SEARCHSELECT'].includes(inputControlRaw) ? 'OPTION' : inputControlRaw;
      if (['CALCULATED_READONLY','CALCULATED','CALCULATED_RO'].includes(inputControlType)
        || String(t.result_mode || '').toUpperCase() === 'CALCULATED'
        || String(t.result_data_type || '').toUpperCase() === 'CALCULATED') {
        if (['CALCULATED_READONLY','CALCULATED','CALCULATED_RO',''].includes(inputControlType) || inputControlType.includes('CALCULATED')) {
          inputControlType = 'CALCULATED_EDITABLE';
        }
      }
      const vals = [
        code, t.name, displayName, departmentId, noUnit ? null : t.unit_id||null, +t.price||0, +t.running_cost||0, t.outsourced_test ? 1 : 0, +t.vendor_cost || 0, t.commission_allowed === false ? 0 : 1, normalRangeText, t.method||'', priority, '', t.active?1:0, t.billable?1:0, t.active_for_reporting === false ? 0 : 1, t.highlight_parameter ? 1 : 0,
        t.result_data_type || 'NUMBER', inputControlType, t.result_mode || 'DIRECT', billingOrder || this.nextTestOrder(departmentId, 'billing_order'), reportOrder || this.nextTestOrder(departmentId, 'report_order'), t.search_keywords || '', methodId,
        decimalPlaces, roundingMode, numberFormat, predefinedFormulaKey, outputOperator, outputConstant, interpretationEnabled, interpretationText, collectionRule, fastingHours, collectionGapMinutes, collectionDependency, sameSpecimenAllowed, collectionInstruction
      ];
      let testId = id;
      if(id) this.db.prepare('UPDATE tests SET code=?,name=?,display_name=?,department_id=?,unit_id=?,price=?,running_cost=?,outsourced_test=?,vendor_cost=?,commission_allowed=?,normal_range=?,method=?,priority=?,side_header=?,active=?,billable=?,active_for_reporting=?,highlight_parameter=?,result_data_type=?,input_control_type=?,result_mode=?,billing_order=?,report_order=?,search_keywords=?,method_id=?,decimal_places=?,rounding_mode=?,number_format=?,predefined_formula_key=?,output_operator=?,output_constant=?,interpretation_enabled=?,interpretation_text=?,collection_rule=?,fasting_hours=?,collection_gap_minutes=?,collection_dependency=?,same_specimen_allowed=?,collection_instruction=? WHERE id=?').run(...vals,id);
      else testId = Number(this.db.prepare('INSERT INTO tests(code,name,display_name,department_id,unit_id,price,running_cost,outsourced_test,vendor_cost,commission_allowed,normal_range,method,priority,side_header,active,billable,active_for_reporting,highlight_parameter,result_data_type,input_control_type,result_mode,billing_order,report_order,search_keywords,method_id,decimal_places,rounding_mode,number_format,predefined_formula_key,output_operator,output_constant,interpretation_enabled,interpretation_text,collection_rule,fasting_hours,collection_gap_minutes,collection_dependency,same_specimen_allowed,collection_instruction) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid);

      this.db.prepare('DELETE FROM test_specimen_mappings WHERE test_id=?').run(testId);
      (t.specimen_ids || []).filter((x:any)=>+x).forEach((specimenId:any, i:number) => this.db.prepare('INSERT OR IGNORE INTO test_specimen_mappings(test_id,specimen_type_id,is_default,display_order) VALUES(?,?,?,?)').run(testId, +specimenId, i===0 ? 1 : 0, (i+1)*1000));

      this.db.prepare('DELETE FROM test_result_options WHERE test_id=?').run(testId);
      const hasOptionsText = Object.prototype.hasOwnProperty.call(t, 'options_text');
      const optionRows = hasOptionsText
        ? String(t.options_text || '').split('\n').map((x:string)=>({ option_value:x.trim(), option_label:x.trim() })).filter((x:any)=>x.option_value)
        : (Array.isArray(t.options) ? t.options : []);
      optionRows.filter((o:any)=>this.normalizeName(o.option_value || o.option_label)).forEach((o:any, i:number) => {
        const value = this.normalizeName(o.option_value || o.option_label);
        this.db.prepare('INSERT OR IGNORE INTO test_result_options(test_id,option_value,option_label,display_order,is_default,is_active) VALUES(?,?,?,?,?,?)').run(testId, value, o.option_label || value, +o.display_order || (i+1)*1000, o.is_default ? 1 : 0, o.is_active === false ? 0 : 1);
      });

      this.db.prepare('DELETE FROM test_reference_ranges WHERE test_id=?').run(testId);
      const refs = this.referenceRangesForSave(t);
      refs.filter((r:any)=>r && (r.reference_text || r.lower_limit !== undefined || r.upper_limit !== undefined)).forEach((r:any, i:number) => {
        this.db.prepare('INSERT INTO test_reference_ranges(test_id,gender,age_min,age_max,age_unit,lower_limit,upper_limit,reference_text,flag_enabled,critical_low,critical_high,display_order,is_active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(testId, this.normalizeReferenceGender(r.gender || 'ALL'), r.age_min ?? null, r.age_max ?? null, r.age_unit || 'YEARS', r.lower_limit === '' ? null : r.lower_limit ?? null, r.upper_limit === '' ? null : r.upper_limit ?? null, r.reference_text || '', r.flag_enabled === false ? 0 : 1, r.critical_low ?? null, r.critical_high ?? null, +r.display_order || (i+1)*1000, r.is_active === false ? 0 : 1);
      });

      const oldFormulaIds = (this.db.prepare('SELECT id FROM test_formulas WHERE test_id=?').all(testId) as any[]).map(x => +x.id);
      oldFormulaIds.forEach(fid => this.db.prepare('DELETE FROM test_formula_variables WHERE formula_id=?').run(fid));
      this.db.prepare('DELETE FROM test_formulas WHERE test_id=?').run(testId);
      if ((t.result_mode === 'CALCULATED' || t.result_data_type === 'CALCULATED') && this.normalizeName(t.formula_expression || t.formula?.formula_expression)) {
        // Calculated fields are always manually editable in report typing.
        const formulaId = Number(this.db.prepare('INSERT INTO test_formulas(test_id,formula_expression,rounding_decimals,allow_manual_override,is_active,created_at,updated_at,predefined_formula_key,rounding_mode) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(testId, this.normalizeName(t.formula_expression || t.formula?.formula_expression), decimalPlaces, 1, 1, this.nowIst(), this.nowIst(), predefinedFormulaKey, roundingMode).lastInsertRowid);
        const variables = Array.isArray(t.formula_variables) ? t.formula_variables : [];
        variables.filter((v:any) => this.normalizeName(v.variable_key) && +v.source_test_id).forEach((v:any) => {
          this.db.prepare('INSERT OR IGNORE INTO test_formula_variables(formula_id,variable_key,source_test_id) VALUES(?,?,?)')
            .run(formulaId, this.normalizeName(v.variable_key).toUpperCase(), +v.source_test_id);
        });
      }

      const targets = t.update_targets || {};
      if (id && targets.billing && targets.billingDate) {
        const departmentName = (this.db.prepare('SELECT name FROM departments WHERE id=?').get(departmentId) as any)?.name || '';
        this.db.prepare(`UPDATE bill_items
          SET name=?, department_name=?, price=?, total=quantity*?, net_amount=MAX((quantity*?) - discount_amount, 0), priority=?
          WHERE item_type='TEST' AND item_id=? AND bill_id IN (SELECT id FROM bills WHERE date(bill_date) >= date(?))`)
          .run(displayName || t.name || '', departmentName, +t.price || 0, +t.price || 0, +t.price || 0, priority, testId, targets.billingDate);
        this.audit('test.propagate.billing', `${code} from ${targets.billingDate}`);
      }
      if (id && targets.profiles && targets.profileDate) {
        this.db.prepare('UPDATE profile_tests SET priority=COALESCE(NULLIF(priority,0), ?) WHERE test_id=?').run(priority, testId);
        this.audit('test.propagate.profiles', `${code} from ${targets.profileDate}`);
      }
      this.db.prepare('UPDATE tests SET start_new_page=?,no_unit=?,no_reference=? WHERE id=?').run(t.start_new_page ? 1 : 0, noUnit ? 1 : 0, this.noReferenceChosen(t) ? 1 : 0, testId);
      if (id) this.audit('test.update', `${code}`); else this.audit('test.create', `${code}`);
    });
    tx();
    return this.listTests();
  }

  protected normalizedReferenceMode(t: any) {
    return String(t?.reference_mode || t?.referenceMode || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }

  /** "No reference" in Masters. An explicit mode wins over a no_reference flag left from the loaded row. */
  protected noReferenceChosen(t: any) {
    const mode = this.normalizedReferenceMode(t);
    return mode ? mode === 'NONE' : this.toBool01(t?.no_reference) === 1;
  }

  protected isSingleReferenceMode(t: any) {
    const mode = this.normalizedReferenceMode(t);
    return mode === 'SINGLE' || mode === 'GENERAL' || mode === 'ALL' || mode === 'NORMAL' || mode === 'COMMON';
  }

  protected isAgeBasedReferenceMode(t: any) {
    const mode = this.normalizedReferenceMode(t);
    if (mode === 'AGE_BASED' || mode === 'AGE' || mode.includes('AGE_BASED')) return true;
    const rows = Array.isArray(t?.reference_ranges) ? t.reference_ranges : [];
    return rows.some((r: any) =>
      (r?.age_min !== null && r?.age_min !== undefined && r?.age_min !== '')
      || (r?.age_max !== null && r?.age_max !== undefined && r?.age_max !== '')
    );
  }

  protected usesMaleFemaleReferencePayload(t: any) {
    if (this.isSingleReferenceMode(t) || this.isAgeBasedReferenceMode(t)) return false;
    const mode = this.normalizedReferenceMode(t);
    const hasMode = mode.includes('MALE') && mode.includes('FEMALE');
    if (hasMode) return true;

    // Backward compatibility for older UI payloads that did not send reference_mode.
    // Do not use this fallback when the user explicitly selected Single/General mode.
    const hasMale = String(t?.male_reference_text || '').trim() !== '' || t?.male_lower !== undefined || t?.male_upper !== undefined;
    const hasFemale = String(t?.female_reference_text || '').trim() !== '' || t?.female_lower !== undefined || t?.female_upper !== undefined;
    return hasMale || hasFemale;
  }

  protected defaultReferenceTextFromPayload(t: any) {
    if (this.noReferenceChosen(t)) return '';
    if (this.isAgeBasedReferenceMode(t)) {
      const rows = Array.isArray(t.reference_ranges) ? t.reference_ranges : [];
      const texts = rows.map((r: any) => String(r?.reference_text || '').trim()).filter(Boolean);
      if (texts.length) return texts.join('\n');
      return t.reference_text || t.normal_range || 'Age-based reference';
    }
    if (this.usesMaleFemaleReferencePayload(t)) {
      return t.reference_text || t.normal_range || t.male_reference_text || t.female_reference_text || '';
    }
    return t.reference_text || t.normal_range || t.male_reference_text || t.female_reference_text || '';
  }

  protected normalizeAgeUnitForSave(value: any) {
    const u = String(value || 'YEARS').trim().toUpperCase();
    if (u.startsWith('DAY')) return 'DAYS';
    if (u.startsWith('WEEK')) return 'WEEKS';
    if (u.startsWith('MONTH')) return 'MONTHS';
    return 'YEARS';
  }

  protected referenceRangesForSave(t: any) {
    if (this.noReferenceChosen(t)) return [];
    if (this.usesMaleFemaleReferencePayload(t)) return this.buildReferenceRangesFromPayload({ ...t, reference_ranges: undefined });

    if (this.isAgeBasedReferenceMode(t)) {
      const flagsOn = t.flag_enabled !== false;
      const incoming = Array.isArray(t.reference_ranges) ? t.reference_ranges : [];
      const seen = new Set<string>();
      const rows: any[] = [];
      for (let i = 0; i < incoming.length; i++) {
        const r = incoming[i] || {};
        const gender = this.normalizeReferenceGender(r.gender || 'ALL');
        const age_unit = this.normalizeAgeUnitForSave(r.age_unit);
        const age_min = r.age_min === '' || r.age_min === null || r.age_min === undefined ? null : Number(r.age_min);
        const age_max = r.age_max === '' || r.age_max === null || r.age_max === undefined ? null : Number(r.age_max);
        if (age_min === null || age_max === null || !Number.isFinite(age_min) || !Number.isFinite(age_max)) {
          throw new Error(`Age-based rule ${i + 1}: age min and max are required.`);
        }
        if (age_min > age_max) throw new Error(`Age-based rule ${i + 1}: age min cannot exceed age max.`);
        const key = `${gender}|${age_unit}|${age_min}|${age_max}`;
        if (seen.has(key)) throw new Error('Duplicate age + gender reference rule. Each gender/age range/unit must be unique.');
        seen.add(key);
        rows.push({
          gender,
          age_min,
          age_max,
          age_unit,
          lower_limit: r.lower_limit === '' ? null : r.lower_limit ?? null,
          upper_limit: r.upper_limit === '' ? null : r.upper_limit ?? null,
          reference_text: String(r.reference_text || '').trim(),
          flag_enabled: flagsOn && r.flag_enabled !== false,
          critical_low: flagsOn ? (r.critical_low ?? null) : null,
          critical_high: flagsOn ? (r.critical_high ?? null) : null,
          display_order: +r.display_order || (i + 1) * 1000,
          is_active: r.is_active === false ? 0 : 1
        });
      }
      if (!rows.length) throw new Error('Age-based reference mode requires at least one rule.');
      return rows;
    }

    const incoming = Array.isArray(t.reference_ranges) ? t.reference_ranges.map((r:any) => ({ ...r, gender: this.normalizeReferenceGender(r.gender || 'ALL') })) : [];
    const isPlainAll = (r:any) => this.normalizeReferenceGender(r.gender || 'ALL') === 'ALL'
      && (r.age_min === null || r.age_min === undefined || r.age_min === '')
      && (r.age_max === null || r.age_max === undefined || r.age_max === '');
    const existingAll = incoming.find(isPlainAll) || {};
    const hasTopReference = Object.prototype.hasOwnProperty.call(t, 'reference_text') || Object.prototype.hasOwnProperty.call(t, 'normal_range') || Object.prototype.hasOwnProperty.call(t, 'ref_lower') || Object.prototype.hasOwnProperty.call(t, 'ref_upper');
    const primary = {
      gender: 'ALL',
      age_min: null,
      age_max: null,
      age_unit: 'YEARS',
      lower_limit: t.ref_lower ?? existingAll?.lower_limit ?? null,
      upper_limit: t.ref_upper ?? existingAll?.upper_limit ?? null,
      reference_text: String(t.reference_text ?? t.normal_range ?? existingAll?.reference_text ?? '').trim(),
      flag_enabled: t.flag_enabled !== false,
      critical_low: t.critical_low ?? existingAll?.critical_low ?? null,
      critical_high: t.critical_high ?? existingAll?.critical_high ?? null,
      display_order: 1000,
      is_active: 1
    };

    // When the user explicitly changes Male/Female mode back to Single/General,
    // never keep stale MALE/FEMALE reference rows from the form payload.
    if (this.isSingleReferenceMode(t)) return [primary];

    if (!incoming.length) return [primary];

    const plainIndex = incoming.findIndex(isPlainAll);
    if (plainIndex >= 0) {
      incoming[plainIndex] = { ...incoming[plainIndex], ...primary, display_order: incoming[plainIndex].display_order ?? primary.display_order };
    } else if (hasTopReference && (primary.reference_text || primary.lower_limit !== null || primary.upper_limit !== null)) {
      incoming.unshift(primary);
    }
    return incoming;
  }

  protected buildReferenceRangesFromPayload(t: any) {
    if (this.usesMaleFemaleReferencePayload(t)) {
      const rows:any[] = [];
      const generalText = String(t.reference_text || '').trim();
      if (generalText || t.ref_lower !== undefined || t.ref_upper !== undefined) {
        rows.push({ gender:'ALL', lower_limit:t.ref_lower, upper_limit:t.ref_upper, reference_text:generalText || t.normal_range || '', flag_enabled:t.flag_enabled !== false, critical_low:t.critical_low, critical_high:t.critical_high, display_order:1000 });
      }
      const flagsOn = t.flag_enabled !== false;
      rows.push(
        { gender:'MALE', lower_limit:t.male_lower, upper_limit:t.male_upper, reference_text:t.male_reference_text || '', flag_enabled:flagsOn, critical_low:flagsOn ? t.male_critical_low : null, critical_high:flagsOn ? t.male_critical_high : null, display_order:2000 },
        { gender:'FEMALE', lower_limit:t.female_lower, upper_limit:t.female_upper, reference_text:t.female_reference_text || '', flag_enabled:flagsOn, critical_low:flagsOn ? t.female_critical_low : null, critical_high:flagsOn ? t.female_critical_high : null, display_order:3000 }
      );
      return rows;
    }
    return [{ gender:'ALL', lower_limit:t.ref_lower, upper_limit:t.ref_upper, reference_text:t.reference_text || t.normal_range || '', flag_enabled:t.flag_enabled !== false, critical_low:t.critical_low, critical_high:t.critical_high, display_order:1000 }];
  }


  protected countRows(sql: string, ...params: any[]) {
    const row = this.db.prepare(sql).get(...params) as any;
    return +(row?.count || 0);
  }

  protected getTestDeleteBlockers(testId: number) {
    const blockers = [
      { label: 'Profile Master', count: this.countRows("SELECT COUNT(*) count FROM profile_items WHERE item_type='TEST' AND test_id=?", testId) + this.countRows('SELECT COUNT(*) count FROM profile_tests WHERE test_id=?', testId) },
      { label: 'Billing / bill items', count: this.countRows("SELECT COUNT(*) count FROM bill_items WHERE item_type='TEST' AND item_id=?", testId) },
      { label: 'Report Typing / saved reports', count: this.countRows('SELECT COUNT(*) count FROM quick_report_items WHERE test_id=?', testId) + this.countRows('SELECT COUNT(*) count FROM report_items WHERE test_id=?', testId) },
      { label: 'Specimen collection', count: this.countRows('SELECT COUNT(*) count FROM specimen_collection_tests WHERE test_id=?', testId) },
      { label: 'Other calculated test formulas', count: this.countRows("SELECT COUNT(*) count FROM test_formula_variables v JOIN test_formulas f ON f.id=v.formula_id WHERE v.source_test_id=? AND f.test_id<>?", testId, testId) }
    ].filter(x => x.count > 0);
    return blockers;
  }

  deleteTest(id: number) {
    const testId = +id;
    const blockers = this.getTestDeleteBlockers(testId);
    if (blockers.length) {
      const details = blockers.map(x => `${x.label}: ${x.count}`).join(', ');
      const err:any = new Error(`Cannot delete this test because it is already mapped/used. Remove the mapping first. ${details}`);
      err.code = 'TEST_MAPPED_CANNOT_DELETE';
      err.details = blockers;
      throw err;
    }
    const tx = this.db.transaction(() => {
      const formulaIds = (this.db.prepare('SELECT id FROM test_formulas WHERE test_id=?').all(testId) as any[]).map(x => +x.id);
      formulaIds.forEach(fid => this.db.prepare('DELETE FROM test_formula_variables WHERE formula_id=?').run(fid));
      this.db.prepare('DELETE FROM test_formulas WHERE test_id=?').run(testId);
      this.db.prepare('DELETE FROM test_reference_ranges WHERE test_id=?').run(testId);
      this.db.prepare('DELETE FROM test_result_options WHERE test_id=?').run(testId);
      this.db.prepare('DELETE FROM test_specimen_mappings WHERE test_id=?').run(testId);
      this.db.prepare('DELETE FROM test_reagent_consumption WHERE test_id=?').run(testId);
      this.db.prepare('DELETE FROM tests WHERE id=?').run(testId);
    });
    tx();
    this.audit('test.delete', JSON.stringify({ id:testId }));
    return this.listTests();
  }

  /** Changes only the price or the Active switch from the Masters list; ranges, options, specimens and formula stay as they are. */
  setMasterField(kind: 'test' | 'profile', x: any) {
    if (kind === 'profile') this.ensureProfileBuilderSchema();
    const table = kind === 'profile' ? 'profiles' : 'tests', id = +x?.id || 0;
    if (!this.db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id)) throw new Error('This item is no longer in the list. Please refresh.');
    if (x.price !== undefined) {
      const price = Math.round(Number(x.price) * 100) / 100;
      if (x.price === null || x.price === '' || !Number.isFinite(price) || price < 0) throw new Error('Enter a price of 0 or more.');
      this.db.prepare(`UPDATE ${table} SET price=? WHERE id=?`).run(price, id);
      this.audit(`${kind}.price`, JSON.stringify({ id, price }));
      return { ok: true, id, price };
    }
    const on = x.active ? 1 : 0;
    this.db.prepare(`UPDATE ${table} SET active=?, billable=?, active_for_reporting=? WHERE id=?`).run(on, on, on, id);
    this.audit(`${kind}.${on ? 'activate' : 'deactivate'}`, JSON.stringify({ id }));
    return { ok: true, id, active: !!on };
  }

  /**
   * Rows of a Masters list in their new order. The list can be one page or a search result, so the moved rows share out the
   * places they already held in the whole group (a department's tests, or all profiles), which is then numbered 1000, 2000, 3000...
   * Billing order is not touched.
   */
  private reorderMasterRows(table: 'tests' | 'profiles', items: any[], where = '', args: any[] = []) {
    const order = table === 'tests' ? 'COALESCE(NULLIF(report_order,0), priority * 1000, 1000)' : 'COALESCE(NULLIF(report_order,0), NULLIF(billing_order,0), priority)';
    const group = (this.db.prepare(`SELECT id FROM ${table} ${where} ORDER BY ${order}, name, id`).all(...args) as any[]).map(x => +x.id);
    const known = new Set(group), moved = [...new Set((items || []).map((x:any) => +x?.id))].filter(id => known.has(id)), movedSet = new Set(moved);
    let next = 0;
    const write = this.db.prepare(`UPDATE ${table} SET report_order=?, priority=? WHERE id=? AND (report_order IS NOT ? OR priority IS NOT ?)`);
    this.db.transaction(() => group.forEach((id, i) => {
      const row = movedSet.has(id) ? moved[next++] : id;
      write.run((i + 1) * 1000, i + 1, row, (i + 1) * 1000, i + 1);
    }))();
    return { ok: true, updated: moved.length };
  }

  reorderTests(items: any[]) {
    const ids = (items || []).map((x:any) => +x?.id).filter((id:number) => id > 0);
    if (!ids.length) return { ok: true, updated: 0 };
    const departments = this.db.prepare(`SELECT DISTINCT COALESCE(department_id,0) id FROM tests WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as any[];
    if (departments.length > 1) throw new Error('Tests can only be moved within their own department. To change the department, edit the test.');
    const result = this.reorderMasterRows('tests', items, 'WHERE COALESCE(department_id,0)=?', [+departments[0]?.id || 0]);
    this.audit('test.reorder', JSON.stringify(ids));
    return result;
  }

  reorderDepartments(items: any[]) {
    const tx = this.db.transaction(() => {
      const stmt = this.db.prepare('UPDATE departments SET priority=? WHERE id=?');
      (items || []).forEach((x:any, i:number) => {
        const id = +x.id;
        if (!Number.isFinite(id) || id <= 0) return;
        const priority = +x.priority || ((i + 1) * 1000);
        stmt.run(priority, id);
      });
    });
    tx();
    this.audit('department.reorder', JSON.stringify(items || []));
    return this.listDepartments();
  }

  reorderProfiles(items: any[]) {
    this.ensureProfileBuilderSchema();
    const result = this.reorderMasterRows('profiles', items);
    this.audit('profile.reorder', JSON.stringify((items || []).map((x:any) => +x?.id)));
    return result;
  }

  listProfiles(activeOnly = false) {
    this.ensureProfileBuilderSchema();
    const profiles = this.db.prepare(`SELECT p.*, CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name FROM profiles p LEFT JOIN departments d ON d.id=p.department_id ${activeOnly?'WHERE p.active=1 AND p.billable=1':''} ORDER BY COALESCE(NULLIF(p.billing_order,0), NULLIF(p.report_order,0), p.priority), p.name`).all() as any[];
    const itemStmt = this.db.prepare(`SELECT pi.*, pi.child_profile_id profile_id_ref, t.name test_name, p.name profile_name, p.display_name profile_display_name
      FROM profile_items pi
      LEFT JOIN tests t ON t.id=pi.test_id
      LEFT JOIN profiles p ON p.id=pi.child_profile_id
      WHERE pi.profile_id=?
      ORDER BY pi.priority, pi.id`);
    return profiles.map(p => {
      const items = itemStmt.all(p.id) as any[];
      const normalized = items.map(x => ({...x, item_type: String(x.item_type || 'TEST').toUpperCase(), profile_id: x.child_profile_id, display_profile_name: x.display_profile_name !== 0}));
      const autoRunningCost = this.profileRunningCost(+p.id, new Set<number>(), true);
      const runningCostMode = String(p.running_cost_mode || 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
      const effectiveRunningCost = runningCostMode === 'MANUAL' ? Math.max(0, +p.running_cost || 0) : autoRunningCost;
      return {...p, display_name: p.display_name || p.name || '', department_id:+p.department_id || 0, department_name:p.department_name || 'Mixed', running_cost:+effectiveRunningCost.toFixed(2), manual_running_cost:Math.max(0, +p.running_cost || 0), auto_running_cost:autoRunningCost, running_cost_mode:runningCostMode, active_for_reporting: p.active_for_reporting !== 0, show_profile_name: p.show_profile_name !== 0, ordering_mode: p.ordering_mode || 'MANUAL', billing_order: p.billing_order || p.priority || 0, report_order: p.report_order || p.priority || 0, search_keywords: p.search_keywords || '', interpretation_enabled: p.interpretation_enabled === 1, interpretation_text: p.interpretation_text || '', break_page_after: Number(p.break_page_after || p.start_new_page || 0) === 1, start_new_page:false, items: normalized, tests: normalized.filter(x => x.item_type === 'TEST').map(x => ({ test_id:x.test_id, priority:x.priority, side_header:'', test_name:x.test_name }))};
    });
  }

  /** Single profile with full items graph for Masters edit. */
  getProfile(id: number) {
    this.ensureProfileBuilderSchema();
    const profileId = Number(id || 0);
    if (!profileId) return null;
    const p = this.db.prepare(`SELECT p.*, CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name
      FROM profiles p LEFT JOIN departments d ON d.id=p.department_id WHERE p.id=?`).get(profileId) as any;
    if (!p) return null;
    const items = this.db.prepare(`SELECT pi.*, pi.child_profile_id profile_id_ref, t.name test_name, t.code test_code,
      pr.name profile_name, pr.display_name profile_display_name
      FROM profile_items pi
      LEFT JOIN tests t ON t.id=pi.test_id
      LEFT JOIN profiles pr ON pr.id=pi.child_profile_id
      WHERE pi.profile_id=?
      ORDER BY pi.priority, pi.id`).all(profileId) as any[];
    const normalized = items.map((x: any) => ({
      ...x,
      item_type: String(x.item_type || 'TEST').toUpperCase(),
      profile_id: x.child_profile_id,
      display_profile_name: x.display_profile_name !== 0
    }));
    const autoRunningCost = this.profileRunningCost(profileId, new Set<number>(), true);
    const runningCostMode = String(p.running_cost_mode || 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
    const effectiveRunningCost = runningCostMode === 'MANUAL' ? Math.max(0, +p.running_cost || 0) : autoRunningCost;
    return {
      ...p,
      display_name: p.display_name || p.name || '',
      department_id: +p.department_id || 0,
      department_name: p.department_name || 'Mixed',
      running_cost: +effectiveRunningCost.toFixed(2),
      manual_running_cost: Math.max(0, +p.running_cost || 0),
      auto_running_cost: autoRunningCost,
      running_cost_mode: runningCostMode,
      active_for_reporting: p.active_for_reporting !== 0,
      show_profile_name: p.show_profile_name !== 0,
      ordering_mode: p.ordering_mode || 'MANUAL',
      billing_order: p.billing_order || p.priority || 0,
      report_order: p.report_order || p.priority || 0,
      search_keywords: p.search_keywords || '',
      interpretation_enabled: p.interpretation_enabled === 1,
      interpretation_text: p.interpretation_text || '',
      break_page_after: Number(p.break_page_after || p.start_new_page || 0) === 1,
      start_new_page: false,
      item_count: normalized.length,
      items: normalized,
      tests: normalized.filter((x: any) => x.item_type === 'TEST').map((x: any) => ({
        test_id: x.test_id, priority: x.priority, side_header: '', test_name: x.test_name
      }))
    };
  }

  /** Paged Masters profile list — no item hydration / running-cost walks. */
  searchMastersProfiles(filters: any = {}) {
    this.ensureProfileBuilderSchema();
    const q = String(filters?.q || filters?.search || '').trim();
    const pageSize = [25, 50, 100].includes(+filters?.pageSize) ? +filters.pageSize : 50;
    const page = Math.max(1, Math.floor(+filters?.page || 1));
    const offset = (page - 1) * pageSize;
    const status = String(filters?.status || 'ALL').toUpperCase();
    const escapeLike = (s: string) => s.replace(/([%_\\])/g, '\\$1');
    const like = `%${escapeLike(q.toLowerCase())}%`;

    const where: string[] = [];
    const args: any[] = [];
    const state = String(filters?.state || '').toUpperCase();
    if (state === 'ACTIVE') where.push('COALESCE(p.active,1)=1');
    else if (state === 'DEACTIVATED') where.push('COALESCE(p.active,1)=0');
    if (status === 'ACTIVE') where.push('COALESCE(p.active,1)=1');
    else if (status === 'INACTIVE') where.push('COALESCE(p.active,1)=0');
    else if (status === 'BILLABLE') where.push('COALESCE(p.billable,1)=1');
    else if (status === 'NON_BILLABLE') where.push('COALESCE(p.billable,1)=0');
    else if (status === 'REPORTING') where.push('COALESCE(p.active_for_reporting,1)=1');
    if (q) {
      where.push(`(
        lower(COALESCE(p.name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(p.display_name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(p.code,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(p.search_keywords,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(p.side_header,'')) LIKE ? ESCAPE '\\'
        OR lower(CASE WHEN COALESCE(p.department_id,0)=0 THEN 'mixed' ELSE COALESCE(d.name,'') END) LIKE ? ESCAPE '\\'
      )`);
      args.push(like, like, like, like, like, like);
    }
    const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    // The order the list is moved in (reorderProfiles), which is also the order on reports.
    const orderSql = `ORDER BY COALESCE(NULLIF(p.report_order,0), NULLIF(p.billing_order,0), p.priority), p.name, p.id`;
    const off = +((this.db.prepare('SELECT COUNT(*) c FROM profiles WHERE COALESCE(active,1)=0').get() as any)?.c || 0);
    const stateCounts = { ACTIVE: +((this.db.prepare('SELECT COUNT(*) c FROM profiles').get() as any)?.c || 0) - off, DEACTIVATED: off };

    const total = +((this.db.prepare(`SELECT COUNT(*) c
      FROM profiles p LEFT JOIN departments d ON d.id=p.department_id${whereSql}`).get(...args) as any)?.c || 0);

    // Page IDs first (no per-row profile_items scans), then batch counts for this page only.
    const idRows = this.db.prepare(`SELECT p.id
      FROM profiles p
      LEFT JOIN departments d ON d.id=p.department_id
      ${whereSql}
      ${orderSql}
      LIMIT ? OFFSET ?`).all(...args, pageSize, offset) as any[];
    const ids = idRows.map((r: any) => Number(r.id)).filter((id: number) => Number.isFinite(id) && id > 0);
    if (!ids.length) {
      return { rows: [], total, page, pageSize, counts: { ...stateCounts, filtered: total } };
    }

    const placeholders = ids.map(() => '?').join(',');
    const countMap = new Map<number, { item_count: number; test_item_count: number; profile_item_count: number; header_item_count: number }>();
    const countRows = this.db.prepare(`SELECT profile_id,
        COUNT(*) item_count,
        SUM(CASE WHEN UPPER(COALESCE(item_type,'TEST'))='TEST' THEN 1 ELSE 0 END) test_item_count,
        SUM(CASE WHEN UPPER(COALESCE(item_type,''))='PROFILE' THEN 1 ELSE 0 END) profile_item_count,
        SUM(CASE WHEN UPPER(COALESCE(item_type,''))='HEADER' THEN 1 ELSE 0 END) header_item_count
      FROM profile_items
      WHERE profile_id IN (${placeholders})
      GROUP BY profile_id`).all(...ids) as any[];
    for (const row of countRows) {
      countMap.set(Number(row.profile_id), {
        item_count: Number(row.item_count || 0),
        test_item_count: Number(row.test_item_count || 0),
        profile_item_count: Number(row.profile_item_count || 0),
        header_item_count: Number(row.header_item_count || 0)
      });
    }

    const rows = this.db.prepare(`SELECT p.id, p.code, p.name, p.display_name, p.department_id, p.price, p.active, p.billable,
      p.active_for_reporting, p.show_profile_name, p.ordering_mode, p.priority, p.side_header, p.search_keywords,
      COALESCE(NULLIF(p.billing_order,0), NULLIF(p.report_order,0), p.priority, 0) billing_order,
      COALESCE(NULLIF(p.report_order,0), NULLIF(p.billing_order,0), p.priority, 0) report_order,
      CASE WHEN COALESCE(p.department_id,0)=0 THEN 'Mixed' ELSE COALESCE(d.name,'Mixed') END department_name
      FROM profiles p
      LEFT JOIN departments d ON d.id=p.department_id
      WHERE p.id IN (${placeholders})`).all(...ids) as any[];

    const byId = new Map(rows.map((p: any) => [Number(p.id), p]));
    const ordered = ids.map((id: number) => byId.get(id)).filter(Boolean);

    return {
      rows: ordered.map((p: any) => {
        const counts = countMap.get(Number(p.id)) || { item_count: 0, test_item_count: 0, profile_item_count: 0, header_item_count: 0 };
        const tests = counts.test_item_count;
        const profiles = counts.profile_item_count;
        const headers = counts.header_item_count;
        const parts = [
          tests ? `${tests} test${tests === 1 ? '' : 's'}` : '',
          profiles ? `${profiles} profile${profiles === 1 ? '' : 's'}` : '',
          headers ? `${headers} header${headers === 1 ? '' : 's'}` : ''
        ].filter(Boolean);
        return {
          ...p,
          active: !!p.active,
          billable: !!p.billable,
          active_for_reporting: p.active_for_reporting !== 0,
          show_profile_name: p.show_profile_name !== 0,
          item_count: counts.item_count,
          summary: parts.join(' · ') || 'Empty',
          items: [],
          tests: []
        };
      }),
      total,
      page,
      pageSize,
      counts: { ...stateCounts, filtered: total }
    };
  }

  saveProfile(p: any) {
    this.ensureProfileBuilderSchema();
    const plannedItems = Array.isArray(p.items) && p.items.length ? p.items : (p.tests||[]).map((x:any)=>({ item_type:'TEST', test_id:x.test_id, priority:x.priority, side_header:x.side_header }));
    const conflictList = this.validateProfileItems(+p.id || 0, plannedItems);
    if (conflictList.length && !p.confirm_conflicts) throw new Error('Profile conflicts found: ' + conflictList.join(' | '));
    let savedId = +p.id || 0;
    const tx = this.db.transaction(() => {
      const runningCostMode = String(p.running_cost_mode || 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
      const manualRunningCost = Math.max(0, +p.running_cost || +p.manual_running_cost || 0);
      const interpretationText = String(p.interpretation_text ?? p.interpretation_html ?? p.interpretation ?? '');
      const interpretationEnabled = this.toBool01(p.interpretation_enabled);
      const vals=[p.code||'',p.name,p.display_name || p.name || '',+p.department_id||0,+p.price||0,manualRunningCost,runningCostMode,+p.priority||0,p.side_header||'',p.active?1:0,p.billable?1:0,p.active_for_reporting === false || p.active_for_reporting === 0 ? 0 : 1,p.show_profile_name === false || p.show_profile_name === 0 ? 0 : 1,p.ordering_mode || 'MANUAL',+p.billing_order||+p.priority||0,+p.report_order||+p.priority||0,p.search_keywords||'',interpretationEnabled,interpretationText];
      let id=+p.id||0;
      if(id) this.db.prepare('UPDATE profiles SET code=?,name=?,display_name=?,department_id=?,price=?,running_cost=?,running_cost_mode=?,priority=?,side_header=?,active=?,billable=?,active_for_reporting=?,show_profile_name=?,ordering_mode=?,billing_order=?,report_order=?,search_keywords=?,interpretation_enabled=?,interpretation_text=? WHERE id=?').run(...vals,id);
      else id=Number(this.db.prepare('INSERT INTO profiles(code,name,display_name,department_id,price,running_cost,running_cost_mode,priority,side_header,active,billable,active_for_reporting,show_profile_name,ordering_mode,billing_order,report_order,search_keywords,interpretation_enabled,interpretation_text) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid);
      savedId = id;
      this.db.prepare('DELETE FROM profile_items WHERE profile_id=?').run(id);
      this.db.prepare('DELETE FROM profile_tests WHERE profile_id=?').run(id);
      const sourceItems = plannedItems;
      const itemInsert = this.db.prepare('INSERT INTO profile_items(profile_id,item_type,test_id,child_profile_id,header_text,priority,side_header,display_profile_name) VALUES(?,?,?,?,?,?,?,?)');
      const legacyInsert = this.db.prepare('INSERT OR REPLACE INTO profile_tests(profile_id,test_id,priority,side_header) VALUES(?,?,?,?)');
      sourceItems.forEach((x:any,i:number) => {
        const type = String(x.item_type || 'TEST').toUpperCase();
        const priority = +x.priority || i+1;
        const sideHeader = type === 'HEADER' ? (x.side_header || x.header_text || '') : '';
        if(type === 'PROFILE') {
          const childId = +x.profile_id || +x.child_profile_id || 0;
          if(childId && childId !== id) itemInsert.run(id,'PROFILE',null,childId,null,priority,'',x.display_profile_name === false || x.display_profile_name === 0 ? 0 : 1);
        } else if(type === 'HEADER') {
          itemInsert.run(id,'HEADER',null,null,sideHeader,priority,sideHeader,1);
        } else {
          const testId = +x.test_id || 0;
          if(testId) { itemInsert.run(id,'TEST',testId,null,null,priority,'',1); legacyInsert.run(id,testId,priority,''); }
        }
      });
      this.db.prepare('UPDATE profiles SET break_page_after=?, start_new_page=0 WHERE id=?').run(p.break_page_after || p.start_new_page ? 1 : 0, id);
      if(+p.id && p.update_pending_bills) {
        const targets = p.update_targets || {};
        const fromDate = this.normalizeDateOnly(targets.billingFromDate || targets.billingDate || targets.fromDate || '', '');
        const toDate = this.normalizeDateOnly(targets.billingToDate || targets.billingDate || targets.toDate || fromDate, '');
        if(!fromDate || !toDate) throw new Error('Pending bill date range is required for profile billing propagation.');
        const departmentName = (this.db.prepare('SELECT name FROM departments WHERE id=?').get(+p.department_id || 0) as any)?.name || '';
        const profileName = this.normalizeName(p.display_name || p.name || '');
        const profilePrice = +p.price || 0;
        const profilePriority = +p.billing_order || +p.report_order || +p.priority || 0;
        const profileSideHeader = this.normalizeName(p.side_header || p.display_name || p.name || '');
        const info = this.db.prepare(`UPDATE bill_items
          SET name=?, department_name=?, price=?, total=quantity*?, net_amount=MAX((quantity*?) - discount_amount, 0), priority=?, side_header=?
          WHERE item_type='PROFILE' AND item_id=?
            AND bill_id IN (SELECT id FROM bills WHERE date(bill_date) BETWEEN date(?) AND date(?))
            AND bill_id NOT IN (SELECT bill_id FROM reports WHERE COALESCE(status,'')='APPROVED')
            AND bill_id NOT IN (SELECT bill_id FROM quick_reports WHERE COALESCE(status,'') IN ('FINISHED','APPROVED'))`)
          .run(profileName, departmentName, profilePrice, profilePrice, profilePrice, profilePriority, profileSideHeader, id, fromDate, toDate);
        this.audit('profile.propagate.pending_bills', JSON.stringify({ profile_id:id, code:p.code || '', name:profileName, fromDate, toDate, changed:info.changes }));
      }
    });
    tx();
    // Never return listProfiles() — full graph hydration freezes Masters on large DBs.
    return { ok: true, id: savedId };
  }


  deleteProfile(id: number) {
    this.ensureProfileBuilderSchema();
    const profileId = +id;
    if (!Number.isFinite(profileId) || profileId <= 0) throw new Error('Invalid profile id.');

    const billCount = Number((this.db.prepare("SELECT COUNT(*) c FROM bill_items WHERE item_type='PROFILE' AND item_id=?").get(profileId) as any)?.c || 0);
    const nestedParentCount = Number((this.db.prepare('SELECT COUNT(*) c FROM profile_items WHERE child_profile_id=?').get(profileId) as any)?.c || 0);
    const reportItemCount = (() => {
      try {
        return Number((this.db.prepare('SELECT COUNT(*) c FROM report_items WHERE source_profile_id=?').get(profileId) as any)?.c || 0);
      } catch {
        return 0;
      }
    })();
    const quickItemCount = (() => {
      try {
        return Number((this.db.prepare('SELECT COUNT(*) c FROM quick_report_items WHERE source_profile_id=?').get(profileId) as any)?.c || 0);
      } catch {
        return 0;
      }
    })();
    const used = billCount > 0 || nestedParentCount > 0 || reportItemCount > 0 || quickItemCount > 0;

    if (used) {
      this.db.prepare('UPDATE profiles SET active=0, billable=0, active_for_reporting=0 WHERE id=?').run(profileId);
      this.audit('profile.deactivate', JSON.stringify({ id: profileId, billCount, nestedParentCount, reportItemCount, quickItemCount }));
      return { action: 'deactivated', id: profileId };
    }
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM profile_items WHERE profile_id=?').run(profileId);
      this.db.prepare('DELETE FROM profile_items WHERE child_profile_id=?').run(profileId);
      try { this.db.prepare('DELETE FROM profile_tests WHERE profile_id=?').run(profileId); } catch {}
      this.db.prepare('DELETE FROM profiles WHERE id=?').run(profileId);
    });
    tx();
    this.audit('profile.delete.unused', JSON.stringify({ id: profileId }));
    // Never return listProfiles() — full graph hydration freezes Masters on large DBs.
    return { action: 'deleted', id: profileId };
  }

  listPatients(q: string | { q?: string; searchField?: string } = '') {
    const result = this.searchPatients(typeof q === 'string' ? { q } : (q || {}));
    return result.rows;
  }

  /** Paged patient search — never returns unbounded patient tables. */
  searchPatients(filters: any = {}) {
    const q = String(filters?.q || filters?.search || '').trim();
    const field = String(filters?.searchField || filters?.search_field || '').toUpperCase();
    const pageSize = Math.min(100, Math.max(1, Number(filters?.pageSize || filters?.limit || 50) || 50));
    const page = Math.max(1, Math.floor(+filters?.page || 1));
    const offset = (page - 1) * pageSize;
    const escapeLike = (s: string) => s.replace(/([%_\\])/g, '\\$1');
    const like = `%${escapeLike(q.toLowerCase())}%`;

    let whereSql = '';
    const args: any[] = [];
    if (q) {
      if (field === 'NAME') {
        whereSql = ` WHERE lower(COALESCE(p.name,'')) LIKE ? ESCAPE '\\' OR lower(COALESCE(p.title,'')) LIKE ? ESCAPE '\\'`;
        args.push(like, like);
      } else if (field === 'MOBILE') {
        whereSql = ` WHERE lower(COALESCE(p.mobile,'')) LIKE ? ESCAPE '\\'`;
        args.push(like);
      } else if (field === 'PATIENT_ID') {
        whereSql = ` WHERE lower(COALESCE(p.patient_no,'')) LIKE ? ESCAPE '\\'`;
        args.push(like);
      } else {
        whereSql = ` WHERE (
          lower(COALESCE(p.name,'')) LIKE ? ESCAPE '\\'
          OR lower(COALESCE(p.mobile,'')) LIKE ? ESCAPE '\\'
          OR lower(COALESCE(p.patient_no,'')) LIKE ? ESCAPE '\\'
          OR lower(COALESCE(p.title,'')) LIKE ? ESCAPE '\\'
          OR lower(COALESCE(p.guardian_name,'')) LIKE ? ESCAPE '\\'
        )`;
        args.push(like, like, like, like, like);
      }
    }

    const total = +((this.db.prepare(`SELECT COUNT(*) c FROM patients p${whereSql}`).get(...args) as any)?.c || 0);
    const rows = this.db.prepare(`SELECT p.* FROM patients p${whereSql}
      ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(...args, pageSize, offset) as any[];
    return { rows, total, page, pageSize };
  }

  /** Patients with no bill and no quick report — safe to drop. */
  unusedPatientsSqlWhere() {
    return `NOT EXISTS (SELECT 1 FROM bills b WHERE b.patient_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM quick_reports qr WHERE qr.patient_id = p.id)`;
  }

  previewUnusedPatients(limit = 25) {
    const where = this.unusedPatientsSqlWhere();
    const count = Number(((this.db.prepare(`SELECT COUNT(*) c FROM patients p WHERE ${where}`).get() as any)?.c) || 0);
    const sampleLimit = Math.max(1, Math.min(100, +limit || 25));
    const sample = this.db.prepare(`SELECT p.id, p.patient_no, p.name, p.mobile, p.created_at
      FROM patients p WHERE ${where}
      ORDER BY p.id DESC LIMIT ?`).all(sampleLimit) as any[];
    const totalPatients = Number(((this.db.prepare('SELECT COUNT(*) c FROM patients').get() as any)?.c) || 0);
    return { count, totalPatients, sample };
  }

  dropUnusedPatients() {
    const where = this.unusedPatientsSqlWhere();
    const preview = this.previewUnusedPatients(5);
    if (!preview.count) return { ok: true, deleted: 0, totalPatients: preview.totalPatients };
    const tx = this.db.transaction(() => {
      const info = this.db.prepare(`DELETE FROM patients WHERE id IN (
        SELECT p.id FROM patients p WHERE ${where}
      )`).run();
      const deleted = Number(info?.changes || 0);
      const nextNumber = this.resyncNumberSequence('patient', 'patients', 'patient_no');
      const prefix = this.getSetting('patient.prefix', 'P');
      const suffix = this.getSetting('patient.suffix', '');
      const padding = Math.max(1, Number(this.getSetting('patient.padding', '6')) || 6);
      const nextPatientNo = `${prefix}${String(nextNumber).padStart(padding, '0')}${suffix}`;
      this.audit('patients.drop.unused', JSON.stringify({ deleted, totalBefore: preview.totalPatients, nextPatientNo }));
      return {
        ok: true,
        deleted,
        totalPatients: Math.max(0, preview.totalPatients - deleted),
        nextPatientNo
      };
    });
    return tx();
  }

  /** Prefer age_value + age_unit; honor age_split / rich stored age (months/days). */
  protected formatPatientAgeDisplay(p: any): string {
    if (!p) return '';
    const split = p.age_split === true || p.age_split === 1 || p.age_split === '1' || p.age_split === 'true';
    const unitLabel = (unit: string, value: number) => {
      const u = unit === 'DAYS' ? 'day' : unit === 'MONTHS' ? 'month' : unit === 'WEEKS' ? 'week' : 'year';
      return `${u}${Number(value) === 1 ? '' : 's'}`;
    };
    const stored = String(p.age || '').trim();
    const storedIsRich = !!stored && /month|day|week/i.test(stored);
    const storedIsZeroYearsOnly = /^0\s*years?$/i.test(stored);

    if (split) {
      let years = p.age_years;
      let months = p.age_months;
      let days = p.age_days;
      const hasParts = [years, months, days].some(v => v !== undefined && v !== null && v !== '');
      if ((!hasParts || (Number(years || 0) === 0 && Number(months || 0) === 0 && Number(days || 0) === 0)) && p.dob) {
        const dob = new Date(String(p.dob).slice(0, 10) + 'T00:00:00');
        const today = new Date();
        if (!Number.isNaN(dob.getTime()) && dob <= today) {
          let y = today.getFullYear() - dob.getFullYear();
          let m = today.getMonth() - dob.getMonth();
          let d = today.getDate() - dob.getDate();
          if (d < 0) { m--; d += new Date(today.getFullYear(), today.getMonth(), 0).getDate(); }
          if (m < 0) { y--; m += 12; }
          years = Math.max(0, y); months = Math.max(0, m); days = Math.max(0, d);
        }
      }
      if (years === undefined || years === null || years === '') years = p.age_value;
      years = Number(years || 0) || 0;
      months = Math.min(11, Math.max(0, Number(months || 0) || 0));
      days = Math.min(31, Math.max(0, Number(days || 0) || 0));
      const bits: string[] = [];
      if (years > 0) bits.push(`${years} ${unitLabel('YEARS', years)}`);
      if (months > 0) bits.push(`${months} ${unitLabel('MONTHS', months)}`);
      if (days > 0) bits.push(`${days} ${unitLabel('DAYS', days)}`);
      if (bits.length) return bits.join(' ');
      if (storedIsRich) return stored;
      if (stored && !storedIsZeroYearsOnly) return stored;
      return `0 ${unitLabel('YEARS', 0)}`;
    }

    if (storedIsRich) return stored;
    const raw = p.age_value;
    if (raw !== '' && raw !== undefined && raw !== null && Number.isFinite(+raw)) {
      const n = +raw;
      const unit = String(p.age_unit || 'YEARS').toUpperCase();
      return `${n} ${unitLabel(unit, n)}`;
    }
    return stored;
  }

  /** Compact patient identity stored on each bill so update-scope can freeze or rewrite history. */
  protected buildPatientSnapshot(p: any) {
    if (!p) return null;
    this.applyPatientFieldsCaps(p);
    const ageValue = p.age_value === '' || p.age_value === undefined || p.age_value === null ? null : +p.age_value;
    const ageUnit = String(p.age_unit || 'YEARS').toUpperCase();
    const age = this.formatPatientAgeDisplay({
      ...p,
      age_value: ageValue,
      age_unit: ageUnit,
      age_years: p.age_years ?? ageValue,
      age_months: p.age_months,
      age_days: p.age_days,
      age_split: p.age_split
    }) || String(p.age || '').trim();
    return {
      patient_no: String(p.patient_no || '').trim(),
      title: String(p.title || '').trim(),
      name: String(p.name || p.patient_name || '').trim(),
      dob: String(p.dob || '').trim(),
      age,
      age_value: ageValue,
      age_unit: ageUnit,
      age_years: p.age_years ?? ageValue,
      age_months: p.age_months == null || p.age_months === '' ? null : +p.age_months,
      age_days: p.age_days == null || p.age_days === '' ? null : +p.age_days,
      gender: String(p.gender || '').trim(),
      relation_type: String(p.relation_type || '').trim(),
      guardian_name: String(p.guardian_name || '').trim(),
      guardian_mobile: String(p.guardian_mobile || '').trim(),
      age_split: p.age_split ? 1 : 0,
      mobile: String(p.mobile || '').trim(),
      email: String(p.email || '').trim(),
      address: String(p.address || '').trim(),
      history: String(p.history || '').trim()
    };
  }

  protected parsePatientSnapshot(raw: any) {
    if (!raw) return null;
    if (typeof raw === 'object') return raw;
    try {
      const parsed = JSON.parse(String(raw));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
  }

  protected setBillPatientSnapshot(billId: number, snapshot: any) {
    if (!billId || !snapshot) return;
    this.ensureBillingSchema();
    this.db.prepare('UPDATE bills SET patient_snapshot_json=? WHERE id=?').run(JSON.stringify(snapshot), +billId);
  }

  /** Prefer frozen bill snapshot for prints/lists; fall back to live joined patient fields. */
  protected applyPatientSnapshotToRow(row: any) {
    if (!row) return row;
    const snap = this.parsePatientSnapshot(row.patient_snapshot_json);
    const base = snap ? {
      ...row,
      patient_no: snap.patient_no || row.patient_no || '',
      title: snap.title || row.patient_title || row.title || '',
      patient_title: snap.title || row.patient_title || row.title || '',
      name: snap.name || row.patient_name || row.name || '',
      patient_name: snap.name || row.patient_name || row.name || '',
      dob: snap.dob ?? row.dob ?? '',
      age: snap.age ?? row.age ?? '',
      age_value: snap.age_value ?? row.age_value ?? null,
      age_unit: snap.age_unit || row.age_unit || 'YEARS',
      age_years: snap.age_years ?? row.age_years ?? snap.age_value ?? row.age_value ?? null,
      age_months: snap.age_months ?? row.age_months ?? null,
      age_days: snap.age_days ?? row.age_days ?? null,
      gender: snap.gender ?? row.gender ?? '',
      relation_type: snap.relation_type ?? row.relation_type ?? '',
      guardian_name: snap.guardian_name ?? row.guardian_name ?? '',
      guardian_mobile: snap.guardian_mobile ?? row.guardian_mobile ?? '',
      age_split: snap.age_split ?? row.age_split ?? 1,
      mobile: snap.mobile ?? row.mobile ?? row.patient_mobile ?? '',
      patient_mobile: snap.mobile ?? row.patient_mobile ?? row.mobile ?? '',
      email: snap.email ?? row.email ?? row.patient_email ?? '',
      patient_email: snap.email ?? row.patient_email ?? row.email ?? '',
      address: snap.address ?? row.address ?? '',
      history: snap.history ?? row.history ?? ''
    } : { ...row };
    // Always rebuild display age from value+unit so stale "29 years" text cannot win.
    base.age = this.formatPatientAgeDisplay(base) || base.age || '';
    return base;
  }

  /** Push current master identity onto every bill snapshot for this patient (Details save / all-history). */
  protected refreshAllBillPatientSnapshots(patientId: number, snapshot: any) {
    if (!patientId || !snapshot) return 0;
    this.ensureBillingSchema();
    const bills = this.db.prepare('SELECT id FROM bills WHERE patient_id=?').all(+patientId) as any[];
    const stmt = this.db.prepare('UPDATE bills SET patient_snapshot_json=? WHERE id=?');
    const json = JSON.stringify(snapshot);
    for (const bill of bills) stmt.run(json, +bill.id);
    return bills.length;
  }

  protected billIsPendingForPatientScope(bill: any) {
    if (!bill?.id) return false;
    if (String(bill.status || '').toUpperCase() === 'CANCELLED') return false;
    if ((+bill.due || 0) > 0) return true;
    const openReport = this.db.prepare(`SELECT 1 AS ok FROM reports WHERE bill_id=? AND UPPER(COALESCE(status,'')) NOT IN ('APPROVED','CANCELLED') LIMIT 1`).get(+bill.id) as any;
    if (openReport) return true;
    try {
      const openQuick = this.db.prepare(`SELECT 1 AS ok FROM quick_reports WHERE bill_id=? AND UPPER(COALESCE(status,'FINISHED')) NOT IN ('FINISHED','APPROVED','CANCELLED') LIMIT 1`).get(+bill.id) as any;
      if (openQuick) return true;
    } catch { /* quick schema may be absent in some paths */ }
    return false;
  }

  protected billMatchesPatientUpdateScope(bill: any, mode: string, applyFrom: string) {
    const m = String(mode || 'future').toLowerCase().replace(/[\s-]+/g, '');
    if (m === 'all' || m === 'allhistory') return true;
    if (m === 'future' || m === 'futureonly') return false;
    if (m === 'pending' || m === 'pendingonly') return this.billIsPendingForPatientScope(bill);
    if (m === 'fromdate' || m === 'from_selected_date') {
      const from = String(applyFrom || '').trim().slice(0, 10);
      if (!from) return false;
      const billDate = String(bill.bill_date || '').trim().slice(0, 10);
      return !!billDate && billDate >= from;
    }
    return false;
  }

  /**
   * Apply controlled patient update across historical bills.
   * - Always updates patient master (caller).
   * - In-scope bills (billing and/or reporting) get the NEW snapshot.
   * - Out-of-scope bills without a snapshot are frozen to the OLD identity so reprints stay stable.
   */
  protected applyPatientUpdateScope(patientId: number, payload: any, beforePatient: any) {
    this.ensureBillingSchema();
    const mode = String(payload?.update_scope || 'future').toLowerCase();
    const applyFrom = String(payload?.apply_from || '').slice(0, 10);
    const updateBilling = !(payload?.update_billing === false || payload?.update_billing === 0 || payload?.update_billing === 'false');
    const updateReporting = !(payload?.update_reporting === false || payload?.update_reporting === 0 || payload?.update_reporting === 'false');
    const reason = String(payload?.update_reason || '').trim();
    const beforeSnap = this.buildPatientSnapshot(beforePatient);
    const afterRow = this.db.prepare('SELECT * FROM patients WHERE id=?').get(+patientId) as any;
    const afterSnap = this.buildPatientSnapshot(afterRow);
    if (!afterSnap) return { mode, updated: 0, frozen: 0, skipped: 0 };

    const bills = this.db.prepare(`SELECT id, bill_no, bill_date, due, status, paid, total, patient_snapshot_json
      FROM bills WHERE patient_id=? ORDER BY id`).all(+patientId) as any[];

    let updated = 0;
    let frozen = 0;
    let skipped = 0;
    const touchDocuments = updateBilling || updateReporting;

    for (const bill of bills) {
      const inScope = this.billMatchesPatientUpdateScope(bill, mode, applyFrom);
      if (inScope && touchDocuments) {
        this.setBillPatientSnapshot(+bill.id, afterSnap);
        updated += 1;
      } else if (!this.parsePatientSnapshot(bill.patient_snapshot_json) && beforeSnap) {
        // Freeze historical identity so live master edits do not rewrite old prints.
        this.setBillPatientSnapshot(+bill.id, beforeSnap);
        frozen += 1;
      } else {
        skipped += 1;
      }
    }

    this.audit('patient.update.scope', JSON.stringify({
      patientId: +patientId,
      patient_no: afterSnap.patient_no,
      mode,
      apply_from: applyFrom,
      update_billing: updateBilling,
      update_reporting: updateReporting,
      reason,
      bills_total: bills.length,
      bills_updated: updated,
      bills_frozen: frozen,
      bills_skipped: skipped
    }));
    return { mode, updated, frozen, skipped, total: bills.length, updateBilling, updateReporting };
  }

  /** When patient.fieldsCaps=upper, force uppercase on patient text fields (not age/mobile/email/dob). */
  protected applyPatientFieldsCaps(p: any) {
    if (!p) return p;
    const mode = String(this.getSetting('patient.fieldsCaps', 'off') || 'off').trim().toLowerCase();
    if (mode !== 'upper' && mode !== 'uppercase' && mode !== 'caps' && mode !== 'true' && mode !== '1' && mode !== 'on') {
      return p;
    }
    const up = (v: any) => {
      const s = String(v ?? '').trim();
      return s ? s.toUpperCase() : String(v ?? '');
    };
    p.title = up(p.title);
    p.name = up(p.name);
    p.relation_type = up(p.relation_type);
    p.guardian_name = up(p.guardian_name);
    p.address = up(p.address);
    p.history = up(p.history);
    p.gender = up(p.gender);
    return p;
  }

  savePatient(p: any) {
    this.ensureBillingSchema();
    this.applyPatientFieldsCaps(p);
    const id = +p.id || 0;
    const before = id ? (this.db.prepare('SELECT * FROM patients WHERE id=?').get(id) as any) : null;
    const no = p.patient_no || this.nextConfiguredNo('patient', 'patients', 'patient_no');
    const ageValue = p.age_value === '' || p.age_value === undefined || p.age_value === null ? null : +p.age_value;
    const ageUnit = String(p.age_unit || 'YEARS').toUpperCase() || 'YEARS';
    // Always rebuild display age from value(+split parts) — do not keep a stale string.
    const age = this.formatPatientAgeDisplay({
      age_value: ageValue,
      age_unit: ageUnit,
      age: p.age,
      age_split: p.age_split,
      age_years: p.age_years ?? ageValue,
      age_months: p.age_months,
      age_days: p.age_days,
      dob: p.dob
    }) || String(p.age || '').trim();
    const vals = [no, p.title || '', p.name, p.dob || '', age, ageValue, ageUnit, p.gender || '', p.relation_type || '', p.guardian_name || '', p.guardian_mobile || '', p.age_split ? 1 : 0, p.mobile || '', p.email || '', p.address || '', p.history || ''];
    const now = this.nowIst();
    let patientId = id;
    if (id) {
      this.db.prepare('UPDATE patients SET patient_no=?,title=?,name=?,dob=?,age=?,age_value=?,age_unit=?,gender=?,relation_type=?,guardian_name=?,guardian_mobile=?,age_split=?,mobile=?,email=?,address=?,history=?,updated_at=? WHERE id=?').run(...vals, now, id);
    } else {
      patientId = Number(this.db.prepare('INSERT INTO patients(patient_no,title,name,dob,age,age_value,age_unit,gender,relation_type,guardian_name,guardian_mobile,age_split,mobile,email,address,history,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...vals, now, now).lastInsertRowid);
    }

    const applyScope = p.apply_scope === true || p.apply_scope === 1 || p.apply_scope === 'true' || p.apply_scope === '1';
    if (applyScope && patientId) {
      const scopeResult = this.applyPatientUpdateScope(patientId, p, before || {
        patient_no: no, title: p.title, name: p.name, dob: p.dob, age, age_value: ageValue, age_unit: ageUnit,
        gender: p.gender, relation_type: p.relation_type, guardian_name: p.guardian_name, guardian_mobile: p.guardian_mobile,
        age_split: p.age_split, mobile: p.mobile, email: p.email, address: p.address, history: p.history
      });
      this._lastPatientScopeResult = scopeResult;
    } else if (id) {
      // Details save: keep historical prints in sync with master (previous live-join behavior).
      const snap = this.buildPatientSnapshot({
        patient_no: no, title: p.title, name: p.name, dob: p.dob, age, age_value: ageValue, age_unit: ageUnit,
        gender: p.gender, relation_type: p.relation_type, guardian_name: p.guardian_name, guardian_mobile: p.guardian_mobile,
        age_split: p.age_split, mobile: p.mobile, email: p.email, address: p.address, history: p.history
      });
      const refreshed = this.refreshAllBillPatientSnapshots(patientId, snap);
      this.audit('patient.update', JSON.stringify({ patient_no: no, snapshots_refreshed: refreshed }));
    } else {
      this.audit('patient.create', `${no}`);
    }
    return patientId;
  }

  protected _lastPatientScopeResult: any = null;
  lastPatientScopeResult() { return this._lastPatientScopeResult; }

  listConsultants() {
    // Heavy full graph — prefer searchConsultants / getConsultant for list UIs.
    this.ensureCommissionSchema();
    const rows = this.db.prepare('SELECT * FROM consultants ORDER BY name').all() as any[];
    return rows.map((c: any) => this.hydrateConsultant(c));
  }

  /** Paged light consultant rows — no commission profiles/rules graphs. */
  searchConsultants(filters: any = {}) {
    this.ensureCommissionSchema();
    const q = String(filters?.q || filters?.search || '').trim();
    const status = String(filters?.status || '').toUpperCase();
    const activeOnly = filters?.activeOnly === true || filters?.activeOnly === 1 || filters?.activeOnly === '1'
      || status === 'ACTIVE';
    const archivedOnly = status === 'ARCHIVED' || status === 'INACTIVE';
    const pageSize = Math.min(100, Math.max(1, Number(filters?.pageSize || filters?.limit || 50) || 50));
    const page = Math.max(1, Math.floor(+filters?.page || 1));
    const offset = (page - 1) * pageSize;
    const escapeLike = (s: string) => s.replace(/([%_\\])/g, '\\$1');
    const like = `%${escapeLike(q.toLowerCase())}%`;

    const where: string[] = [];
    const args: any[] = [];
    if (filters?.kind && filters.kind !== 'ALL') { where.push('c.kind=?'); args.push(this.normalizeReferrerKind(filters.kind)); }
    if (+filters?.hospital_id) { where.push('c.hospital_id=?'); args.push(+filters.hospital_id); }
    if (activeOnly) where.push('COALESCE(c.active,1)=1');
    else if (archivedOnly) where.push('COALESCE(c.active,1)=0');
    if (q) {
      where.push(`(
        lower(COALESCE(c.name,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(c.phone,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(c.email,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(c.clinic,'')) LIKE ? ESCAPE '\\'
        OR lower(COALESCE(c.code,'')) LIKE ? ESCAPE '\\'
      )`);
      args.push(like, like, like, like, like);
    }
    const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = +((this.db.prepare(`SELECT COUNT(*) c FROM consultants c${whereSql}`).get(...args) as any)?.c || 0);
    const rows = this.db.prepare(`SELECT c.id, c.name, c.phone, c.email, c.clinic, c.active, c.kind, c.code, c.landline, c.address, c.hospital_id, c.commission_model,
      c.default_commission_type, c.default_commission_value, c.default_commission_profile_id,
      (SELECT COUNT(*) FROM consultant_commission_profiles p
        WHERE p.consultant_id=c.id AND COALESCE(p.active,1)<>0
          AND (p.effective_from IS NULL OR TRIM(p.effective_from)='' OR date(p.effective_from)<=date('now','localtime'))
          AND (p.effective_to IS NULL OR TRIM(p.effective_to)='' OR date(p.effective_to)>=date('now','localtime'))
      ) AS commission_profile_count,
      (SELECT COUNT(*) FROM consultant_commission_rules r WHERE r.consultant_id=c.id) AS commission_rule_count
      FROM consultants c${whereSql}
      ORDER BY c.name LIMIT ? OFFSET ?`).all(...args, pageSize, offset) as any[];
    return {
      rows: rows.map((c: any) => ({
        ...c,
        active: c.active !== 0 && c.active !== false,
        commission_profile_count: Number(c.commission_profile_count || 0),
        commission_rule_count: Number(c.commission_rule_count || 0),
        commission_profiles: [],
        commission_rules: [],
        commission_groups: [],
        commission_group_ids: []
      })),
      total,
      page,
      pageSize
    };
  }

  getConsultant(id: number) {
    this.ensureCommissionSchema();
    const consultantId = Number(id || 0);
    if (!consultantId) return null;
    const row = this.db.prepare('SELECT * FROM consultants WHERE id=?').get(consultantId) as any;
    return row ? this.hydrateConsultant(row) : null;
  }

  protected hydrateConsultant(c: any) {
    const profiles = this.db.prepare('SELECT * FROM consultant_commission_profiles WHERE consultant_id=? ORDER BY is_default DESC, id').all(+c.id) as any[];
    const rules = this.db.prepare(`SELECT r.*, cp.profile_name commission_profile_name
      FROM consultant_commission_rules r
      LEFT JOIN consultant_commission_profiles cp ON cp.id=r.commission_profile_id
      WHERE r.consultant_id=?
      ORDER BY r.id`).all(+c.id) as any[];
    const assignments = this.db.prepare(`SELECT a.consultant_id,a.group_id,a.priority,g.name group_name,g.calculation_type,g.rate,g.fixed_amount
      FROM consultant_commission_group_assignments a
      JOIN commission_groups g ON g.id=a.group_id
      WHERE a.consultant_id=? AND a.active=1
      ORDER BY a.priority,a.id`).all(+c.id) as any[];
    return {
      ...c,
      active: c.active !== 0 && c.active !== false,
      commission_profiles: profiles.map(p => {
        const technique = this.deriveCommissionTechnique(p);
        return { ...p, technique, commission_technique: technique, active: p.active !== 0, is_default: p.is_default === 1 };
      }),
      commission_rules: rules,
      commission_groups: assignments,
      commission_group_ids: assignments.map(a => +a.group_id)
    };
  }

  saveConsultant(c: any) {
    this.ensureCommissionSchema();
    const vals=[c.name,c.phone||'',c.email||'',c.clinic||'',c.active?1:0,c.default_commission_type||'PERCENT',+c.default_commission_value||0,c.default_commission_profile_id || null];
    let id=+c.id||0;
    const old = id ? this.db.prepare('SELECT * FROM consultants WHERE id=?').get(id) as any : null;
    const kind = this.normalizeReferrerKind(c.kind ?? old?.kind);
    const hospitalId = kind === 'CONSULTANT' ? +(c.hospital_id ?? old?.hospital_id ?? 0) || null : null;
    if (hospitalId) {
      const hospital = this.db.prepare("SELECT name FROM consultants WHERE id=? AND kind='INSTITUTION'").get(hospitalId) as any;
      if (!hospital) throw new Error('Choose an institution from the list.');
      vals[3] = hospital.name;
    }
    const tx = this.db.transaction(() => {
      if(id) this.db.prepare('UPDATE consultants SET name=?,phone=?,email=?,clinic=?,active=?,default_commission_type=?,default_commission_value=?,default_commission_profile_id=? WHERE id=?').run(...vals,id);
      else id = Number(this.db.prepare('INSERT INTO consultants(name,phone,email,clinic,active,default_commission_type,default_commission_value,default_commission_profile_id) VALUES(?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid);
      this.db.prepare('UPDATE consultants SET kind=?,code=?,landline=?,address=?,hospital_id=?,commission_model=? WHERE id=?')
        .run(kind, old?.code || this.nextReferrerCode(kind), c.landline ?? old?.landline ?? '', c.address ?? old?.address ?? '', hospitalId,
          kind === 'INSTITUTION' && String(c.commission_model ?? old?.commission_model) === 'DOCTOR' ? 'DOCTOR' : 'HOSPITAL', id);
      if (kind === 'INSTITUTION') this.db.prepare('UPDATE consultants SET clinic=? WHERE hospital_id=?').run(c.name, id);
      if (Array.isArray(c.commission_profiles)) {
        this.db.prepare('DELETE FROM consultant_commission_rules WHERE consultant_id=?').run(id);
        this.db.prepare('DELETE FROM consultant_commission_profiles WHERE consultant_id=?').run(id);
        const profileIdMap = new Map<any, number>();
        const profileInsert = this.db.prepare('INSERT INTO consultant_commission_profiles(consultant_id,profile_name,description,commission_type,commission_value,calculation_base,extra_deduction_type,extra_deduction_value,min_commission,max_commission,round_mode,discount_basis,fixed_apply_mode,effective_from,effective_to,status,active,is_default,commission_mode,commission_technique,formula_expression) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
        for (const raw of c.commission_profiles) {
          const p = this.applyCommissionTechniqueToProfile(raw);
          const name = this.normalizeName(p.profile_name || p.name || 'Commission Profile');
          const newId = Number(profileInsert.run(id, name, p.description || '', this.normalizeCommissionType(p.commission_type), +p.commission_value || 0, this.normalizeCalculationBase(p.calculation_base), this.normalizeDeductionType(p.extra_deduction_type), +p.extra_deduction_value || 0, Math.max(0,+p.min_commission||0), Math.max(0,+p.max_commission||0), this.normalizeCommissionRoundMode(p.round_mode), this.normalizeDiscountBasis(p.discount_basis), this.normalizeFixedApplyMode(p.fixed_apply_mode), p.effective_from || null, p.effective_to || null, this.normalizeCommissionStatus(p.status), p.active === false ? 0 : 1, p.is_default ? 1 : 0, this.normalizeCommissionMode(p.commission_mode), this.normalizeCommissionTechnique(p.technique || p.commission_technique) || 'PERCENT_NET', String(p.formula_expression || '').trim() || null).lastInsertRowid);
          profileIdMap.set(raw.id || raw.temp_id || name, newId);
          profileIdMap.set(String(raw.id || raw.temp_id || name), newId);
          profileIdMap.set(raw.temp_id || String(raw.id || name), newId);
          if (p.is_default) {
            this.db.prepare('UPDATE consultants SET default_commission_profile_id=?, default_commission_type=?, default_commission_value=? WHERE id=?')
              .run(newId, this.normalizeCommissionType(p.commission_type), +p.commission_value || 0, id);
          }
        }
        const defaultProfile = this.db.prepare('SELECT id FROM consultant_commission_profiles WHERE consultant_id=? AND is_default=1 ORDER BY id LIMIT 1').get(id) as any;
        if (!defaultProfile?.id) {
          const first = this.db.prepare('SELECT id FROM consultant_commission_profiles WHERE consultant_id=? ORDER BY id LIMIT 1').get(id) as any;
          if (first?.id) this.db.prepare('UPDATE consultant_commission_profiles SET is_default=1 WHERE id=?').run(first.id);
          if (first?.id) this.db.prepare('UPDATE consultants SET default_commission_profile_id=? WHERE id=?').run(first.id, id);
        }
        const ruleInsert = this.db.prepare('INSERT INTO consultant_commission_rules(consultant_id,item_type,item_id,action,commission_profile_id) VALUES(?,?,?,?,?)');
        for (const r of (c.commission_rules || [])) {
          const action = String(r.action || 'USE_PROFILE').toUpperCase() === 'NO_COMMISSION' ? 'NO_COMMISSION' : 'USE_PROFILE';
          const profileRef = r.commission_profile_id || r.profile_temp_id || r.commission_profile_name;
          const commissionProfileId = action === 'NO_COMMISSION' ? null : (profileIdMap.get(profileRef) || Number(profileRef) || null);
          if (r.item_id && (String(r.item_type || '').toUpperCase() === 'TEST' || String(r.item_type || '').toUpperCase() === 'PROFILE')) ruleInsert.run(id, String(r.item_type).toUpperCase(), +r.item_id, action, commissionProfileId);
        }
      }
      // Persist selected predefined groups for this referrer (checkbox list on Consultants page).
      if (Array.isArray(c.commission_group_ids) || Array.isArray(c.commission_groups)) {
        const groupIds = Array.isArray(c.commission_group_ids)
          ? c.commission_group_ids.map((x:any)=>Number(x)).filter((x:number)=>x>0)
          : (c.commission_groups || []).map((g:any)=>Number(g.group_id || g.id)).filter((x:number)=>x>0);
        this.db.prepare('DELETE FROM consultant_commission_group_assignments WHERE consultant_id=?').run(id);
        const ins = this.db.prepare('INSERT INTO consultant_commission_group_assignments(consultant_id,group_id,priority,active) VALUES(?,?,?,1)');
        groupIds.forEach((groupId:number, idx:number) => ins.run(id, groupId, (idx + 1) * 10));
      }
    });
    tx();
    return this.searchConsultants({ page: 1, pageSize: 50 }).rows;
  }

  /** CON-2026-0001 for doctors, INS- for hospitals, LAB- for laboratories. */
  protected nextReferrerCode(kind: string) {
    const stem = `${kind === 'INSTITUTION' ? 'INS' : kind === 'LABORATORY' ? 'LAB' : 'CON'}-${this.nowIst().slice(0, 4)}-`;
    const last = this.db.prepare('SELECT MAX(CAST(SUBSTR(code,?) AS INTEGER)) FROM consultants WHERE code LIKE ?').pluck().get(stem.length + 1, `${stem}%`);
    return stem + String(Number(last || 0) + 1).padStart(4, '0');
  }

  deleteConsultant(id: number) {
    this.ensureCommissionSchema();
    const consultantId = Number(id || 0);
    if (!consultantId) throw new Error('Invalid consultant.');
    const consultant = this.db.prepare('SELECT * FROM consultants WHERE id=?').get(consultantId) as any;
    const lightList = () => this.searchConsultants({ page: 1, pageSize: 50 }).rows;
    if (!consultant) return { action: 'missing', consultants: lightList() };

    const billCount = Number((this.db.prepare('SELECT COUNT(*) count FROM bills WHERE ? IN (consultant_id,doctor_id,commission_owner_id)').get(consultantId) as any)?.count || 0);
    const hasAuditReferences = billCount > 0;

    if (hasAuditReferences) {
      this.db.prepare('UPDATE consultants SET active=0 WHERE id=?').run(consultantId);
      this.audit('consultant.archive', JSON.stringify({ id: consultantId, name: consultant.name, billCount }));
      return { action: 'archived', consultants: lightList() };
    }

    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM consultant_commission_rules WHERE consultant_id=?').run(consultantId);
      this.db.prepare('DELETE FROM consultant_commission_profiles WHERE consultant_id=?').run(consultantId);
      this.db.prepare('DELETE FROM consultant_commissions WHERE consultant_id=?').run(consultantId);
      this.db.prepare('UPDATE consultants SET hospital_id=NULL WHERE hospital_id=?').run(consultantId);
      this.db.prepare('DELETE FROM consultants WHERE id=?').run(consultantId);
    });
    tx();
    this.audit('consultant.delete', JSON.stringify({ id: consultantId, name: consultant.name }));
    return { action: 'deleted', consultants: lightList() };
  }

  protected normalizeCommissionType(value:any) {
    const v = String(value || 'PERCENT').toUpperCase();
    return ['NONE','PERCENT','FIXED'].includes(v) ? v : 'PERCENT';
  }
  protected normalizeCalculationBase(value:any) {
    const v = String(value || 'GROSS').toUpperCase();
    return ['GROSS','NET_AFTER_COST','NET_AFTER_COST_DEDUCTION'].includes(v) ? v : 'GROSS';
  }
  protected normalizeDeductionType(value:any) {
    const v = String(value || 'NONE').toUpperCase();
    return ['NONE','AMOUNT','PERCENT'].includes(v) ? v : 'NONE';
  }

  /** First-class per-referrer technique catalog. */
  protected normalizeCommissionTechnique(value:any) {
    const v = String(value || '').toUpperCase().trim();
    if ([
      'PERCENT_NET',           // per item after item disc − bill total disc (default)
      'PERCENT_NET_NO_BILL',   // per item after item disc, ignore bill disc
      'PERCENT_GROSS',         // per item before item disc
      'PERCENT_PROFIT',
      'FIXED_PER_ITEM',        // legacy alias of FIXED_AFTER_DISCOUNT
      'FIXED_BEFORE_DISCOUNT', // direct ₹ before discount (full amount)
      'FIXED_AFTER_DISCOUNT',  // direct ₹ after discount (scaled by net/gross)
      'FIXED_PER_QTY',
      'PERCENT_BILL',          // net bill after disc
      'PERCENT_BILL_BEFORE',   // net bill before total disc
      'FIXED_BILL',
      'CUSTOM_FORMULA', 'FORMULA',
      'NONE'
    ].includes(v)) {
      if (v === 'FORMULA') return 'CUSTOM_FORMULA';
      if (v === 'FIXED_PER_ITEM') return 'FIXED_AFTER_DISCOUNT';
      return v;
    }
    return '';
  }

  protected normalizeCommissionMode(value:any) {
    const v = String(value || 'ITEM').toUpperCase();
    return v === 'BILL' ? 'BILL' : 'ITEM';
  }

  protected deriveCommissionTechnique(profile:any): string {
    const explicit = this.normalizeCommissionTechnique(profile?.technique || profile?.commission_technique);
    if (explicit) return explicit;
    if (String(profile?.formula_expression || '').trim()) return 'CUSTOM_FORMULA';
    const mode = this.normalizeCommissionMode(profile?.commission_mode);
    const type = this.normalizeCommissionType(profile?.commission_type);
    if (mode === 'BILL') {
      if (type === 'FIXED') return 'FIXED_BILL';
      if (type === 'NONE') return 'NONE';
      return this.normalizeDiscountBasis(profile?.discount_basis) === 'BEFORE_DISCOUNT' ? 'PERCENT_BILL_BEFORE' : 'PERCENT_BILL';
    }
    if (type === 'NONE') return 'NONE';
    if (type === 'FIXED') {
      if (this.normalizeFixedApplyMode(profile?.fixed_apply_mode) === 'PER_QUANTITY') return 'FIXED_PER_QTY';
      return this.normalizeDiscountBasis(profile?.discount_basis) === 'BEFORE_DISCOUNT' ? 'FIXED_BEFORE_DISCOUNT' : 'FIXED_AFTER_DISCOUNT';
    }
    const base = this.normalizeCalculationBase(profile?.calculation_base);
    if (base === 'NET_AFTER_COST' || base === 'NET_AFTER_COST_DEDUCTION') return 'PERCENT_PROFIT';
    if (this.normalizeDiscountBasis(profile?.discount_basis) === 'BEFORE_DISCOUNT') return 'PERCENT_GROSS';
    return 'PERCENT_NET';
  }

  /** Map catalog technique → stored profile fields used by computeItemCommission. */
  protected applyCommissionTechniqueToProfile(profile:any): any {
    const p = { ...(profile || {}) };
    const technique = this.normalizeCommissionTechnique(p.technique || p.commission_technique) || this.deriveCommissionTechnique(p);
    p.technique = technique;
    p.commission_technique = technique;
    switch (technique) {
      case 'NONE':
        p.commission_mode = 'ITEM';
        p.commission_type = 'NONE';
        p.commission_value = 0;
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_ITEM';
        p.formula_expression = '';
        break;
      case 'CUSTOM_FORMULA': {
        const formula = String(p.formula_expression || p.formula || '').trim();
        if (!formula) throw new Error('Custom formula expression is required.');
        const checked = this.validateCommissionFormula({ formula });
        if (!checked.valid) throw new Error(checked.error || 'Invalid custom formula.');
        p.commission_mode = 'ITEM';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_ITEM';
        p.formula_expression = formula;
        break;
      }
      case 'FIXED_BEFORE_DISCOUNT':
        p.commission_mode = 'ITEM';
        p.commission_type = 'FIXED';
        p.fixed_apply_mode = 'PER_ITEM';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'BEFORE_DISCOUNT';
        p.formula_expression = '';
        break;
      case 'FIXED_AFTER_DISCOUNT':
      case 'FIXED_PER_ITEM':
        p.commission_mode = 'ITEM';
        p.commission_type = 'FIXED';
        p.fixed_apply_mode = 'PER_ITEM';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.technique = 'FIXED_AFTER_DISCOUNT';
        p.commission_technique = 'FIXED_AFTER_DISCOUNT';
        p.formula_expression = '';
        break;
      case 'FIXED_PER_QTY':
        p.commission_mode = 'ITEM';
        p.commission_type = 'FIXED';
        p.fixed_apply_mode = 'PER_QUANTITY';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.formula_expression = '';
        break;
      case 'PERCENT_GROSS':
        p.commission_mode = 'ITEM';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'BEFORE_DISCOUNT';
        p.fixed_apply_mode = 'PER_ITEM';
        p.formula_expression = '';
        break;
      case 'PERCENT_NET_NO_BILL':
        p.commission_mode = 'ITEM';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_ITEM';
        p.formula_expression = '';
        break;
      case 'PERCENT_PROFIT':
        p.commission_mode = 'ITEM';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'NET_AFTER_COST';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_ITEM';
        p.formula_expression = '';
        break;
      case 'PERCENT_BILL':
        p.commission_mode = 'BILL';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_BILL';
        p.formula_expression = '';
        break;
      case 'PERCENT_BILL_BEFORE':
        p.commission_mode = 'BILL';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'BEFORE_DISCOUNT';
        p.fixed_apply_mode = 'PER_BILL';
        p.formula_expression = '';
        break;
      case 'FIXED_BILL':
        p.commission_mode = 'BILL';
        p.commission_type = 'FIXED';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_BILL';
        p.formula_expression = '';
        break;
      case 'PERCENT_NET':
      default:
        p.commission_mode = 'ITEM';
        p.commission_type = 'PERCENT';
        p.calculation_base = 'GROSS';
        p.discount_basis = 'AFTER_DISCOUNT';
        p.fixed_apply_mode = 'PER_ITEM';
        p.technique = 'PERCENT_NET';
        p.commission_technique = 'PERCENT_NET';
        p.formula_expression = '';
        break;
    }
    p.commission_mode = this.normalizeCommissionMode(p.commission_mode);
    return p;
  }

  protected profileEffectiveOnDate(profile:any, billDate:any) {
    const day = String(billDate || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
    const from = String(profile?.effective_from || '').trim().slice(0, 10);
    const to = String(profile?.effective_to || '').trim().slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }

  protected findInPeriodDefaultProfile(consultantId:number, billDate:any) {
    const rows = this.db.prepare(`SELECT * FROM consultant_commission_profiles
      WHERE consultant_id=? AND active=1 AND COALESCE(is_default,0)=1
      ORDER BY effective_from DESC, id DESC`).all(consultantId) as any[];
    return rows.find((p:any) => this.profileEffectiveOnDate(p, billDate)) || null;
  }

  /** For a bill dated before the test's current profile starts: the profile the test had then, else the default of that date. */
  protected findEarlierAssignedProfile(consultantId:number, itemType:string, itemId:number, currentProfileId:number, billDate:any) {
    const day = String(billDate || '').trim().slice(0, 10);
    const current = this.db.prepare('SELECT effective_from FROM consultant_commission_profiles WHERE id=?').get(currentProfileId) as any;
    if (!day || !current || day >= String(current.effective_from || '').slice(0, 10)) return null;
    const earlier = this.db.prepare(`SELECT p.* FROM commission_rule_history h JOIN consultant_commission_profiles p ON p.id=h.commission_profile_id
      WHERE h.consultant_id=? AND h.item_type=? AND h.item_id=? AND h.used_until>? ORDER BY h.used_until, h.id DESC`).all(consultantId, itemType, itemId, day) as any[];
    return earlier.find((p:any) => this.profileEffectiveOnDate(p, day)) || this.findInPeriodDefaultProfile(consultantId, day);
  }

  protected findInPeriodProfileById(profileId:number, billDate:any) {
    if (!profileId) return null;
    const p = this.db.prepare('SELECT * FROM consultant_commission_profiles WHERE id=? AND active=1').get(profileId) as any;
    if (!p || !this.profileEffectiveOnDate(p, billDate)) return null;
    return p;
  }

  protected normalizeCommissionRoundMode(value:any) {
    const v = String(value || 'NONE').toUpperCase();
    return ['NONE','RUPEE','NEAREST_5','NEAREST_10','FLOOR','CEIL'].includes(v) ? v : 'NONE';
  }
  protected normalizeDiscountBasis(value:any) {
    const v = String(value || 'AFTER_DISCOUNT').toUpperCase();
    return ['BEFORE_DISCOUNT','AFTER_DISCOUNT'].includes(v) ? v : 'AFTER_DISCOUNT';
  }
  protected normalizeFixedApplyMode(value:any) {
    const v = String(value || 'PER_ITEM').toUpperCase();
    return ['PER_ITEM','PER_BILL','PER_QUANTITY'].includes(v) ? v : 'PER_ITEM';
  }
  protected normalizeCommissionStatus(value:any) {
    const v = String(value || 'GENERATED').toUpperCase();
    return ['GENERATED','APPROVED','PAID','HELD','CANCELLED'].includes(v) ? v : 'GENERATED';
  }
  protected isProfileEffective(profile:any, onDate = new Date()) {
    const from = String(profile?.effective_from || '').trim();
    const to = String(profile?.effective_to || '').trim();
    const day = onDate.toISOString().slice(0,10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }
  protected applyCommissionRounding(value:number, mode:any) {
    const v = Math.max(0, Number(value) || 0);
    switch (this.normalizeCommissionRoundMode(mode)) {
      case 'RUPEE': return Math.round(v);
      case 'NEAREST_5': return Math.round(v / 5) * 5;
      case 'NEAREST_10': return Math.round(v / 10) * 10;
      case 'FLOOR': return Math.floor(v);
      case 'CEIL': return Math.ceil(v);
      default: return v;
    }
  }

  protected testRunningCost(testId:number): number {
    const row = this.db.prepare('SELECT running_cost,outsourced_test,vendor_cost FROM tests WHERE id=?').get(testId) as any;
    if (Number(row?.outsourced_test) === 1 && (+row?.vendor_cost || 0) > 0) return Math.max(0, +row.vendor_cost || 0);
    return Math.max(0, +row?.running_cost || 0);
  }

  protected profileRunningCost(profileId:number, seen: Set<number> = new Set<number>(), forceAuto: boolean = false): number {
    if (!profileId || seen.has(profileId)) return 0;
    const profile = this.db.prepare('SELECT running_cost,running_cost_mode FROM profiles WHERE id=?').get(profileId) as any;
    if (!forceAuto && String(profile?.running_cost_mode || 'AUTO').toUpperCase() === 'MANUAL') return +Math.max(0, +profile.running_cost || 0).toFixed(2);
    const next = new Set(seen); next.add(profileId);
    const items = this.db.prepare('SELECT * FROM profile_items WHERE profile_id=? ORDER BY priority,id').all(profileId) as any[];
    if (items.length) {
      return +items.reduce((sum:number, it:any): number => {
        const type = String(it.item_type || 'TEST').toUpperCase();
        if (type === 'TEST') return sum + this.testRunningCost(+it.test_id || 0);
        if (type === 'PROFILE') return sum + this.profileRunningCost(+it.child_profile_id || 0, next);
        return sum;
      }, 0).toFixed(2);
    }
    const legacy = this.db.prepare('SELECT test_id FROM profile_tests WHERE profile_id=?').all(profileId) as any[];
    return +legacy.reduce((sum:number, x:any) => sum + this.testRunningCost(+x.test_id || 0), 0).toFixed(2);
  }

  protected resolveItemRunningCost(item:any): number {
    const type = String(item.item_type || '').toUpperCase();
    if (type === 'PROFILE') return this.profileRunningCost(+item.item_id || 0);
    return this.testRunningCost(+item.item_id || 0);
  }

  protected commissionAllowedForItem(item:any): boolean {
    const type = String(item.item_type || '').toUpperCase();
    if (type !== 'TEST') return true;
    const row = this.db.prepare('SELECT outsourced_test,commission_allowed FROM tests WHERE id=?').get(+item.item_id || 0) as any;
    return !(Number(row?.outsourced_test) === 1 && Number(row?.commission_allowed) === 0);
  }

  protected commissionFormulaVariables(item:any, netAmount:number, runningCost:number, beforeDiscountAmount:number) {
    const quantity = Math.max(1, Number(item?.quantity || 1));
    const gross = Math.max(0, Number(beforeDiscountAmount || netAmount || 0));
    const sellingPrice = Math.max(0, Number(item?.price || 0)) || gross; // for one; the other amounts are for the whole line
    const net = Math.max(0, Number(netAmount || 0));
    const discount = Math.max(0, gross - net);
    const profit = Math.max(0, net - Math.max(0, Number(runningCost || 0)));
    return { SELLING_PRICE:sellingPrice, NET_AMOUNT:net, TEST_COST:Math.max(0,Number(runningCost||0)), PROFIT:profit, DISCOUNT:discount, QUANTITY:quantity, COLLECTED_AMOUNT:net, DUE_AMOUNT:0 };
  }

  protected evaluateCommissionFormula(expression:string, variables:Record<string,number>): number {
    const source=String(expression||'').trim().toUpperCase();
    if(!source) throw new Error('Formula is empty.');
    const allowedVars=new Set(['SELLING_PRICE','NET_AMOUNT','TEST_COST','PROFIT','DISCOUNT','QUANTITY','COLLECTED_AMOUNT','DUE_AMOUNT']);
    const tokens:string[]=[];
    const rx=/\s*(\d+(?:\.\d+)?|[A-Z_][A-Z0-9_]*|[()+\-*/,])\s*/gy;
    let pos=0;
    while(pos<source.length){rx.lastIndex=pos;const m=rx.exec(source);if(!m||m.index!==pos)throw new Error(`Unsupported formula token near: ${source.slice(pos,pos+12)}`);tokens.push(m[1]);pos=rx.lastIndex;}
    let i=0;
    const peek=()=>tokens[i];
    const take=()=>tokens[i++];
    const parseExpression=():number=>{let v=parseTerm();while(peek()==='+'||peek()==='-'){const op=take();const r=parseTerm();v=op==='+'?v+r:v-r;}return v;};
    const parseTerm=():number=>{let v=parseUnary();while(peek()==='*'||peek()==='/'){const op=take();const r=parseUnary();if(op==='/'&&Math.abs(r)<1e-12)throw new Error('Division by zero.');v=op==='*'?v*r:v/r;}return v;};
    const parseUnary=():number=>{if(peek()==='+'){take();return parseUnary();}if(peek()==='-'){take();return -parseUnary();}return parsePrimary();};
    const parsePrimary=():number=>{
      const t=take(); if(t===undefined)throw new Error('Unexpected end of formula.');
      if(/^\d/.test(t))return Number(t);
      if(t==='('){const v=parseExpression();if(take()!==')')throw new Error('Missing closing bracket.');return v;}
      if(/^[A-Z_]/.test(t)){
        if(peek()==='('){take();const args:number[]=[];if(peek()!==')'){args.push(parseExpression());while(peek()===','){take();args.push(parseExpression());}}if(take()!==')')throw new Error('Missing closing bracket.');
          if(t==='MIN'&&args.length>=1)return Math.min(...args);if(t==='MAX'&&args.length>=1)return Math.max(...args);if(t==='ABS'&&args.length===1)return Math.abs(args[0]);if(t==='ROUND'&&args.length===1)return Math.round(args[0]);throw new Error(`Unsupported function or argument count: ${t}`);
        }
        if(!allowedVars.has(t))throw new Error(`Unknown formula variable: ${t}`);return Number(variables[t]||0);
      }
      throw new Error(`Unexpected token: ${t}`);
    };
    const result=parseExpression();if(i!==tokens.length)throw new Error(`Unexpected token: ${tokens[i]}`);if(!Number.isFinite(result))throw new Error('Formula produced an invalid number.');return Math.max(0,result);
  }

  validateCommissionFormula(payload:any={}) {
    try {
      const vars={SELLING_PRICE:1000,NET_AMOUNT:900,TEST_COST:400,PROFIT:500,DISCOUNT:100,QUANTITY:1,COLLECTED_AMOUNT:900,DUE_AMOUNT:0,...(payload.variables||{})};
      const result=this.evaluateCommissionFormula(String(payload.formula||''),vars);
      return {valid:true,result:+result.toFixed(2),variables:vars};
    } catch(e:any) { return {valid:false,error:e?.message||String(e)}; }
  }

  listCommissionGroups() {
    this.ensureCommissionSchema();
    const groups=this.db.prepare('SELECT * FROM commission_groups ORDER BY active DESC,name COLLATE NOCASE').all() as any[];
    const itemStmt=this.db.prepare(`SELECT cgi.*,CASE WHEN cgi.item_type='TEST' THEN COALESCE(t.display_name,t.name) ELSE COALESCE(p.display_name,p.name) END item_name FROM commission_group_items cgi LEFT JOIN tests t ON cgi.item_type='TEST' AND t.id=cgi.item_id LEFT JOIN profiles p ON cgi.item_type='PROFILE' AND p.id=cgi.item_id WHERE cgi.group_id=? ORDER BY item_name`);
    const consultantStmt=this.db.prepare('SELECT consultant_id FROM consultant_commission_group_assignments WHERE group_id=? AND active=1 ORDER BY consultant_id');
    return groups.map(g=>({...g,items:itemStmt.all(g.id),consultant_ids:(consultantStmt.all(g.id) as any[]).map(x=>Number(x.consultant_id))}));
  }

  saveCommissionGroup(payload:any) {
    this.ensureCommissionSchema();
    const name=String(payload?.name||'').trim(); if(!name) throw new Error('Group name is required.');
    const formula=String(payload.formula_expression||'').trim();
    if(String(payload.calculation_type||'').toUpperCase()==='FORMULA') {
      const checked=this.validateCommissionFormula({formula}); if(!checked.valid) throw new Error(checked.error);
    }
    const groupId = Number(payload.id || 0);
    const items = (payload.items || []).map((it: any) => ({
      item_type: String(it.item_type || 'TEST').toUpperCase(),
      item_id: Number(it.item_id || it.id || 0)
    })).filter((it: any) => (it.item_type === 'TEST' || it.item_type === 'PROFILE') && it.item_id);
    for (const it of items) {
      const other = this.findOtherGroupForItem(it.item_type, it.item_id, groupId);
      if (other) {
        throw new Error(`Item already belongs to commission group "${other.group_name}". Remove it from that group before adding it here.`);
      }
    }
    const consultantIds: number[] | null = Array.isArray(payload.consultant_ids)
      ? [...new Set((payload.consultant_ids as any[]).map((x: any) => Number(x)).filter((n: number) => !!n))]
      : null;
    if (consultantIds) {
      for (const consultantId of consultantIds) {
        for (const it of items) {
          const exc = this.findConsultantExceptionForItem(consultantId, it.item_type, it.item_id);
          if (exc) {
            throw new Error(`Consultant already has an item exception for this test/profile. Remove the exception first before assigning the group.`);
          }
          const otherPlan = this.findConsultantGroupPlanForItem(consultantId, it.item_type, it.item_id, groupId);
          if (otherPlan) {
            throw new Error(`Consultant already has group plan "${otherPlan.group_name}" for this item. Remove that assignment first.`);
          }
        }
      }
    }
    const tx=this.db.transaction(()=>{
      let id=groupId; const now=this.nowIst();
      const vals=[name,String(payload.code||''),String(payload.description||''),String(payload.calculation_type||'PERCENT_NET').toUpperCase(),Number(payload.rate||0),Number(payload.fixed_amount||0),String(payload.formula_type||'PREDEFINED').toUpperCase(),formula,String(payload.discount_basis||'AFTER_DISCOUNT').toUpperCase(),String(payload.profile_mode||'PROFILE_ONLY').toUpperCase(),Number(payload.min_commission||0),Number(payload.max_commission||0),payload.effective_from||null,payload.effective_to||null,payload.active===false?0:1,now];
      if(id) { this.db.prepare('UPDATE commission_groups SET name=?,code=?,description=?,calculation_type=?,rate=?,fixed_amount=?,formula_type=?,formula_expression=?,discount_basis=?,profile_mode=?,min_commission=?,max_commission=?,effective_from=?,effective_to=?,active=?,version=version+1,updated_at=? WHERE id=?').run(...vals,id); }
      else id=Number(this.db.prepare('INSERT INTO commission_groups(name,code,description,calculation_type,rate,fixed_amount,formula_type,formula_expression,discount_basis,profile_mode,min_commission,max_commission,effective_from,effective_to,active,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid);
      this.db.prepare('DELETE FROM commission_group_items WHERE group_id=?').run(id);
      const ins=this.db.prepare('INSERT OR IGNORE INTO commission_group_items(group_id,item_type,item_id) VALUES(?,?,?)');
      for(const it of items) ins.run(id, it.item_type, it.item_id);
      if(consultantIds) {
        this.db.prepare('DELETE FROM consultant_commission_group_assignments WHERE group_id=?').run(id);
        const assign=this.db.prepare('INSERT OR IGNORE INTO consultant_commission_group_assignments(consultant_id,group_id,priority,active) VALUES(?,?,?,1)');
        for(const consultantId of consultantIds) assign.run(Number(consultantId),id,Number(payload.priority||100));
      }
      this.audit('commission.group.save',JSON.stringify({id,name,itemCount:items.length,consultants:(consultantIds||[]).length}));
      return id;
    });
    const id=tx(); return {id,groups:this.listCommissionGroups()};
  }

  deleteCommissionGroup(id:number) {
    this.ensureCommissionSchema();
    const used=(this.db.prepare('SELECT COUNT(*) c FROM consultant_commission_group_assignments WHERE group_id=?').get(id) as any)?.c||0;
    if(used) this.db.prepare('UPDATE commission_groups SET active=0,updated_at=? WHERE id=?').run(this.nowIst(),id);
    else this.db.prepare('DELETE FROM commission_groups WHERE id=?').run(id);
    this.audit('commission.group.delete',JSON.stringify({id,archived:!!used}));
    return this.listCommissionGroups();
  }

  listConsultantGroupAssignments(consultantId:number) {
    this.ensureCommissionSchema();
    return this.db.prepare(`SELECT a.*,g.name group_name,g.calculation_type,g.rate,g.formula_expression FROM consultant_commission_group_assignments a JOIN commission_groups g ON g.id=a.group_id WHERE a.consultant_id=? ORDER BY a.priority,a.id`).all(consultantId);
  }

  saveConsultantGroupAssignments(payload:any) {
    this.ensureCommissionSchema(); const consultantId=Number(payload.consultant_id||0); if(!consultantId) throw new Error('Consultant is required.');
    const tx=this.db.transaction(()=>{this.db.prepare('DELETE FROM consultant_commission_group_assignments WHERE consultant_id=?').run(consultantId); const ins=this.db.prepare('INSERT INTO consultant_commission_group_assignments(consultant_id,group_id,priority,custom_formula,custom_rate,active) VALUES(?,?,?,?,?,?)'); for(const a of payload.assignments||[]) ins.run(consultantId,Number(a.group_id),Number(a.priority||100),a.custom_formula||null,a.custom_rate===null||a.custom_rate===undefined?null:Number(a.custom_rate),a.active===false?0:1);}); tx();
    this.audit('commission.consultant-groups.save',JSON.stringify({consultantId,count:(payload.assignments||[]).length})); return this.listConsultantGroupAssignments(consultantId);
  }

  protected resolveCommissionGroup(consultantId:number,itemType:string,itemId:number,billDate:any):any {
    return this.db.prepare(`SELECT g.*,a.custom_formula,a.custom_rate,a.priority FROM consultant_commission_group_assignments a JOIN commission_groups g ON g.id=a.group_id JOIN commission_group_items gi ON gi.group_id=g.id WHERE a.consultant_id=? AND a.active=1 AND g.active=1 AND gi.item_type=? AND gi.item_id=? AND (g.effective_from IS NULL OR date(g.effective_from)<=date(?)) AND (g.effective_to IS NULL OR date(g.effective_to)>=date(?)) ORDER BY a.priority ASC,a.id ASC LIMIT 1`).get(consultantId,itemType,itemId,billDate,billDate) as any;
  }

  protected computeItemCommission(consultantId:number, item:any, netAmount:number, runningCost:number, beforeDiscountAmount?:any, billDate?:any, itemNetOnly?:number): any {
    // netAmount = after item disc and after allocated bill disc (default base)
    // itemNetOnly = after item disc only (used by PERCENT_NET_NO_BILL)
    let effectiveNetAmount = Math.max(0, +netAmount || 0);
    const lineNet = effectiveNetAmount;
    const rawBeforeDiscountAmount = beforeDiscountAmount === undefined || beforeDiscountAmount === null ? effectiveNetAmount : Number(beforeDiscountAmount);
    const preDiscountAmount = Math.max(effectiveNetAmount, Number.isFinite(rawBeforeDiscountAmount) ? rawBeforeDiscountAmount : effectiveNetAmount);
    const onDate = billDate || new Date().toISOString().slice(0, 10);
    if (!this.commissionAllowedForItem(item)) return { commission_amount:0, extra_deduction:0, profit_amount:+(effectiveNetAmount-runningCost).toFixed(2), commission_profile_name:'No commission', commission_rule_source:'Outsourced disallowed', commission_status:'CANCELLED' };
    if (!consultantId) return { commission_amount:0, extra_deduction:0, profit_amount:+(effectiveNetAmount-runningCost).toFixed(2), commission_profile_name:'', commission_rule_source:'No consultant', commission_status:'GENERATED' };
    const itemType = String(item.item_type || '').toUpperCase();
    const rule = this.db.prepare('SELECT * FROM consultant_commission_rules WHERE consultant_id=? AND item_type=? AND item_id=? ORDER BY id DESC LIMIT 1').get(consultantId, itemType, +item.item_id || 0) as any;
    if (rule && String(rule.action || '').toUpperCase() === 'NO_COMMISSION') return { commission_amount:0, extra_deduction:0, profit_amount:+(effectiveNetAmount-runningCost).toFixed(2), commission_profile_name:'No commission', commission_rule_source:'Item exception', commission_status:'CANCELLED' };
    let profile:any = null;
    let group:any = null;
    if (rule?.commission_profile_id) profile = this.findInPeriodProfileById(+rule.commission_profile_id, onDate);
    if (rule && rule.custom_value !== null && rule.custom_value !== undefined) {
      const value = Math.max(0, Number(rule.custom_value) || 0), isAmount = String(rule.custom_type || '').toUpperCase() === 'AMOUNT';
      let commission = isAmount ? value * Math.max(1, +item.quantity || 1) : Math.max(0, +(itemNetOnly ?? lineNet) || 0) * value / 100;
      if (profile) {
        if (commission > 0) commission = Math.max(commission, +profile.min_commission || 0);
        if (+profile.max_commission > 0) commission = Math.min(commission, +profile.max_commission);
        commission = this.applyCommissionRounding(commission, profile.round_mode);
      }
      commission = +commission.toFixed(2);
      return { commission_amount:commission, extra_deduction:0, profit_amount:+(lineNet-runningCost-commission).toFixed(2), commission_profile_name:profile?.profile_name || (isAmount ? `₹${value} per item` : `${value}%`), commission_rule_source:'Item rate', commission_status:'GENERATED' };
    }
    if (!profile && !rule) group = this.resolveCommissionGroup(consultantId,itemType,+item.item_id||0,onDate);
    // A test with no profile earns nothing. A bill older than the test's profile uses what applied on its date.
    if (!profile && !group && rule?.commission_profile_id) profile = this.findEarlierAssignedProfile(consultantId, itemType, +item.item_id || 0, +rule.commission_profile_id, onDate);
    // No silent legacy default — unconfigured / out of period => 0
    if (!profile && !group) return { commission_amount:0, extra_deduction:0, profit_amount:+(effectiveNetAmount-runningCost).toFixed(2), commission_profile_name:'', commission_rule_source:'No active profile', commission_status:'GENERATED' };
    if (profile && this.normalizeCommissionMode(profile.commission_mode) === 'BILL') {
      // Bill-level profiles are applied in prepareBillPayload; per-item path yields 0 here.
      return { commission_amount:0, extra_deduction:0, profit_amount:+(effectiveNetAmount-runningCost).toFixed(2), commission_profile_name:profile.profile_name || '', commission_rule_source:'Bill mode pending allocation', commission_status:'GENERATED', _bill_mode_profile: profile };
    }
    if (profile) {
      const technique = this.deriveCommissionTechnique(profile);
      // Per item after item discount, do NOT subtract bill total discount
      if (technique === 'PERCENT_NET_NO_BILL' && itemNetOnly !== undefined && itemNetOnly !== null) {
        effectiveNetAmount = Math.max(0, +itemNetOnly || 0);
      }
      if (technique === 'CUSTOM_FORMULA') {
        const formula = String(profile.formula_expression || '').trim();
        const vars = this.commissionFormulaVariables(item, effectiveNetAmount, runningCost, preDiscountAmount);
        let commission = 0;
        try {
          commission = Math.max(0, +this.evaluateCommissionFormula(formula, vars).toFixed(2));
        } catch {
          commission = 0;
        }
        const min = Math.max(0, +profile.min_commission || 0);
        const max = Math.max(0, +profile.max_commission || 0);
        if (commission > 0 && min > 0) commission = Math.max(commission, min);
        if (max > 0) commission = Math.min(commission, max);
        commission = this.applyCommissionRounding(commission, profile.round_mode);
        return {
          commission_amount: +commission.toFixed(2),
          extra_deduction: 0,
          profit_amount: +(effectiveNetAmount - runningCost - commission).toFixed(2),
          commission_profile_name: profile.profile_name || '',
          commission_rule_source: rule ? 'Item override formula' : 'Custom formula',
          commission_status: this.normalizeCommissionStatus(profile.status),
          commission_formula: formula,
          commission_formula_values: JSON.stringify(vars)
        };
      }
    }
    if (group) {
      const vars=this.commissionFormulaVariables(item,effectiveNetAmount,runningCost,preDiscountAmount);
      const kind=String(group.calculation_type||'PERCENT_NET').toUpperCase();
      let commission=0; let formula='';
      if(kind==='FORMULA') { formula=String(group.custom_formula||group.formula_expression||''); try { commission=this.evaluateCommissionFormula(formula,vars); } catch { commission=0; } }
      else if(kind==='PERCENT_PROFIT') commission=Math.max(0,vars.PROFIT)*Number(group.custom_rate??group.rate??0)/100;
      else if(kind==='PERCENT_GROSS') commission=preDiscountAmount*Number(group.custom_rate??group.rate??0)/100;
      else if(kind==='FIXED') commission=Number(group.custom_rate??(group.fixed_amount||group.rate||0))*Math.max(1,vars.QUANTITY);
      else commission=vars.NET_AMOUNT*Number(group.custom_rate??group.rate??0)/100;
      if(Number(group.min_commission||0)>0&&commission>0) commission=Math.max(commission,Number(group.min_commission));
      if(Number(group.max_commission||0)>0) commission=Math.min(commission,Number(group.max_commission));
      commission=Math.max(0,+commission.toFixed(2));
      return {commission_amount:commission,extra_deduction:0,profit_amount:+(effectiveNetAmount-runningCost-commission).toFixed(2),commission_profile_name:group.name||'',commission_rule_source:'Commission group',commission_status:'GENERATED',commission_formula:formula,commission_formula_values:JSON.stringify(vars),commission_group_id:group.id,commission_rule_version:Number(group.version||1)};
    }
    const discountBasis = this.normalizeDiscountBasis(profile.discount_basis);
    const commissionAmountBase = discountBasis === 'BEFORE_DISCOUNT' ? preDiscountAmount : effectiveNetAmount;
    const baseMode = this.normalizeCalculationBase(profile.calculation_base);
    const deductionType = this.normalizeDeductionType(profile.extra_deduction_type);
    const extraDeduction = deductionType === 'PERCENT' ? Math.max(0, commissionAmountBase * (+profile.extra_deduction_value || 0) / 100) : deductionType === 'AMOUNT' ? Math.max(0, +profile.extra_deduction_value || 0) : 0;
    // % after test cost = NET_AFTER_COST on selling/net base
    const commissionBase = Math.max(0, commissionAmountBase - (baseMode === 'GROSS' ? 0 : runningCost) - (baseMode === 'NET_AFTER_COST_DEDUCTION' ? extraDeduction : 0));
    const type = this.normalizeCommissionType(profile.commission_type);
    let commission = 0;
    const technique = this.deriveCommissionTechnique(profile);
    if (technique === 'FIXED_AFTER_DISCOUNT' || technique === 'FIXED_PER_ITEM') {
      // Full commission = billed item rate after discount (line net after item + bill disc share).
      commission = Math.max(0, effectiveNetAmount);
    } else if (technique === 'FIXED_BEFORE_DISCOUNT') {
      // Full commission = billed item rate before discount (gross line amount).
      commission = Math.max(0, preDiscountAmount);
    } else if (type === 'FIXED') {
      const applyMode = this.normalizeFixedApplyMode(profile.fixed_apply_mode);
      const qty = Math.max(1, +item.quantity || 1);
      commission = Math.max(0, +profile.commission_value || 0) * (applyMode === 'PER_QUANTITY' ? qty : 1);
    } else if (type === 'PERCENT') {
      commission = Math.max(0, commissionBase * (+profile.commission_value || 0) / 100);
    }
    const min = Math.max(0, +profile.min_commission || 0);
    const max = Math.max(0, +profile.max_commission || 0);
    if (commission > 0 && min > 0) commission = Math.max(commission, min);
    if (max > 0) commission = Math.min(commission, max);
    commission = this.applyCommissionRounding(commission, profile.round_mode);
    const totalExtra = baseMode === 'NET_AFTER_COST_DEDUCTION' ? extraDeduction : 0;
    return { commission_amount:+commission.toFixed(2), extra_deduction:+totalExtra.toFixed(2), profit_amount:+(lineNet - runningCost - totalExtra - commission).toFixed(2), commission_profile_name:profile.profile_name || '', commission_rule_source: rule ? 'Item override' : 'Default profile', commission_status:this.normalizeCommissionStatus(profile.status) };
  }

  listCommissionEntries(filters:any = {}) {
    this.ensureCommissionSchema();
    const from = String(filters.from || filters.fromDate || '').trim();
    const to = String(filters.to || filters.toDate || '').trim();
    this.assertFilterDateRange(from, to);
    const consultantId = Number(filters.consultant_id || filters.consultantId || 0);
    const status = String(filters.status || 'ALL').toUpperCase();
    const search = String(filters.search || '').trim();
    const billStatus = String(filters.bill_status || 'ACTIVE').toUpperCase();
    const paymentStatus = String(filters.payment_status || 'ALL').toUpperCase();
    const includeZero = !!filters.include_zero;
    const params:any[] = [];
    const where:string[] = includeZero ? ['1=1'] : ['(COALESCE(bi.commission_amount,0) > 0 OR COALESCE(b.total,0) = 0)'];
    if (from) { where.push("b.bill_date >= ?"); params.push(from); }
    if (to) { where.push("b.bill_date < date(?,'+1 day')"); params.push(to); }
    if (consultantId) { where.push(`${DatabaseCoreService.OWNER_SQL}=?`); params.push(consultantId); }
    if (billStatus === 'ACTIVE') where.push("UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')");
    else if (billStatus === 'CANCELLED') where.push("UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED')");
    if (paymentStatus !== 'ALL') {
      where.push(`UPPER(CASE WHEN COALESCE(b.due,0)<=0 THEN 'PAID' WHEN COALESCE(b.paid,0)>0 THEN 'PARTIAL' ELSE 'DUE' END)=?`);
      params.push(paymentStatus);
    }
    if (status === 'UNSETTLED') {
      where.push("UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')");
      where.push("UPPER(COALESCE(bi.commission_status,'GENERATED')) IN ('GENERATED','APPROVED')");
    } else if (status !== 'ALL') {
      if (status === 'CANCELLED') where.push("UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED')");
      else { where.push("UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')"); where.push('UPPER(COALESCE(bi.commission_status,\'GENERATED\'))=?'); params.push(status); }
    }
    if (search) {
      const q = `%${search}%`;
      where.push('(b.bill_no LIKE ? OR p.name LIKE ? OR c.name LIKE ? OR bi.name LIKE ?)');
      params.push(q,q,q,q);
    }
    const billIds = Array.isArray(filters.bill_ids) ? filters.bill_ids.map((x:any)=>Number(x)).filter(Boolean) : [];
    if (billIds.length) {
      where.push(`b.id IN (${billIds.map(()=>'?').join(',')})`);
      params.push(...billIds);
    }
    const itemIds = Array.isArray(filters.item_ids) ? filters.item_ids.map((x:any)=>Number(x)).filter(Boolean) : [];
    if (itemIds.length) {
      where.push(`bi.id IN (${itemIds.map(()=>'?').join(',')})`);
      params.push(...itemIds);
    }
    const whereSql = where.join(' AND ');
    const fromSql = `FROM bill_items bi
      JOIN bills b ON b.id=bi.bill_id
      LEFT JOIN consultants c ON c.id=${DatabaseCoreService.OWNER_SQL}
      LEFT JOIN patients p ON p.id=b.patient_id
      WHERE ${whereSql}`;

    const wantsPage = filters.page != null || filters.pageSize != null || filters.limit != null;
    const pageSize = wantsPage
      ? Math.min(100, Math.max(1, Number(filters.pageSize || filters.limit || 25) || 25))
      : 0;
    const page = wantsPage ? Math.max(1, Math.floor(+filters.page || 1)) : 1;
    const offset = wantsPage ? (page - 1) * pageSize : 0;

    const simple = this.db.prepare(`SELECT
        COUNT(bi.id) records,
        COUNT(DISTINCT bi.bill_id) billCount,
        COUNT(DISTINCT ${DatabaseCoreService.OWNER_SQL}) consultantCount,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED') THEN 0 ELSE COALESCE(bi.commission_amount,0) END), 2) commission,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED') AND UPPER(COALESCE(bi.commission_status,'GENERATED'))='GENERATED' THEN COALESCE(bi.commission_amount,0) ELSE 0 END), 2) generated,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED') AND UPPER(COALESCE(bi.commission_status,'GENERATED'))='APPROVED' THEN COALESCE(bi.commission_amount,0) ELSE 0 END), 2) approved,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED') AND UPPER(COALESCE(bi.commission_status,'GENERATED'))='HELD' THEN COALESCE(bi.commission_amount,0) ELSE 0 END), 2) held,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED') AND UPPER(COALESCE(bi.commission_status,'GENERATED'))='PAID' THEN COALESCE(bi.commission_amount,0) ELSE 0 END), 2) paid,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED') OR UPPER(COALESCE(bi.commission_status,'GENERATED'))='CANCELLED' THEN COALESCE(bi.commission_amount,0) ELSE 0 END), 2) cancelled
      ${fromSql}`).get(...params) as any;
    const billMoney = this.db.prepare(`SELECT
        ROUND(COALESCE(SUM(bx.total),0),2) billed, ROUND(COALESCE(SUM(bx.discount),0),2) discount
      FROM bills bx
      WHERE bx.id IN (SELECT DISTINCT bi.bill_id ${fromSql})`).get(...params) as any;
    const totals: any = {
      records: Number(simple?.records || 0),
      billCount: Number(simple?.billCount || 0),
      consultantCount: Number(simple?.consultantCount || 0),
      commission: Number(simple?.commission || 0),
      generated: Number(simple?.generated || 0),
      approved: Number(simple?.approved || 0),
      held: Number(simple?.held || 0),
      paid: Number(simple?.paid || 0),
      cancelled: Number(simple?.cancelled || 0),
      billed: Number(billMoney?.billed || 0),
      discount: Number(billMoney?.discount || 0)
    };

    const selectSql = `SELECT bi.id,bi.bill_id,bi.item_type,bi.item_id,bi.name item_name,bi.quantity,bi.price,
      bi.discount_type,bi.discount_value,bi.discount_amount,bi.bill_discount_share,bi.net_amount,
      bi.running_cost,bi.extra_deduction,bi.commission_amount,bi.profit_amount,bi.commission_profile_name,bi.commission_rule_source,
      bi.commission_formula,bi.commission_formula_values,bi.commission_group_id,
      CASE WHEN UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED') THEN 'CANCELLED' ELSE UPPER(COALESCE(bi.commission_status,'GENERATED')) END commission_status,
      bi.commission_approved_at,bi.commission_paid_at,bi.commission_hold_reason,bi.commission_settlement_id,
      b.bill_no,b.bill_date,b.total bill_total,b.subtotal bill_subtotal,b.discount bill_discount,b.paid bill_paid,b.due bill_due,b.status bill_status,
      UPPER(CASE WHEN COALESCE(b.due,0)<=0 THEN 'PAID' WHEN COALESCE(b.paid,0)>0 THEN 'PARTIAL' ELSE 'DUE' END) payment_status,
      c.id consultant_id,c.name consultant_name,c.clinic consultant_clinic,p.name patient_name
      ${fromSql}
      ORDER BY datetime(b.bill_date) DESC, b.id DESC, bi.id`;

    const rows = wantsPage
      ? (this.db.prepare(`${selectSql} LIMIT ? OFFSET ?`).all(...params, pageSize, offset) as any[])
      : (this.db.prepare(selectSql).all(...params) as any[]);

    Object.keys(totals).forEach(k => { if (typeof totals[k] === 'number') totals[k] = +Number(totals[k]).toFixed(2); });
    if (wantsPage) {
      return { rows, totals, total: totals.records, page, pageSize };
    }
    return { rows, totals };
  }

  /**
   * Calculate and persist commission for fully paid bills in the statement period.
   * Skips lines already PAID / CANCELLED / REVERSAL_PENDING.
   * With pendingOnly, calculates only lines that have no commission worked out yet and leaves every other line as it is.
   */
  generateCommissionsForStatementPeriod(filters: any = {}, pendingOnly = false) {
    this.ensureCommissionSchema();
    const from = String(filters.from || filters.fromDate || '').trim().slice(0, 10);
    const to = String(filters.to || filters.toDate || '').trim().slice(0, 10);
    if (!from || !to) throw new Error('Statement period (from / to) is required to calculate commission.');
    const consultantId = Number(filters.consultant_id || filters.consultantId || 0);
    const params: any[] = [from, to];
    const where = [
      "UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')",
      'COALESCE(b.due,0) <= 0',
      'date(b.bill_date) >= date(?)',
      'date(b.bill_date) <= date(?)',
      `COALESCE(${DatabaseCoreService.OWNER_SQL},0) > 0`
    ];
    if (consultantId) {
      where.push(`${DatabaseCoreService.OWNER_SQL}=?`);
      params.push(consultantId);
    }
    if (pendingOnly) where.push(`EXISTS (SELECT 1 FROM bill_items bi WHERE bi.bill_id=b.id AND ${DatabaseCoreService.PENDING_COMMISSION_SQL})`);
    const bills = this.db.prepare(`SELECT b.* FROM bills b WHERE ${where.join(' AND ')} ORDER BY b.id`).all(...params) as any[];
    const pendingLines = this.db.prepare(`SELECT bi.id FROM bill_items bi WHERE bi.bill_id=? AND ${DatabaseCoreService.PENDING_COMMISSION_SQL}`).pluck();
    const added = { bills: 0, amount: 0 };
    const upd = this.db.prepare(`UPDATE bill_items SET
      running_cost=?, extra_deduction=?, commission_amount=?, profit_amount=?,
      bill_discount_share=?, commission_profile_name=?, commission_rule_source=?,
      commission_formula=?, commission_formula_values=?, commission_group_id=?, commission_rule_version=?,
      commission_status='GENERATED'
      WHERE id=? AND UPPER(COALESCE(commission_status,'GENERATED')) NOT IN ('PAID','CANCELLED','REVERSAL_PENDING','APPROVED','HELD')`);
    const tx = this.db.transaction(() => {
      let updated = 0;
      for (const bill of bills) {
        const items = this.db.prepare('SELECT * FROM bill_items WHERE bill_id=? ORDER BY id').all(bill.id) as any[];
        if (!items.length) continue;
        const pending = pendingOnly ? new Set(pendingLines.all(bill.id).map(Number)) : null;
        let billAmount = 0;
        const prepared = this.prepareBillPayload({
          id: bill.id,
          consultant_id: bill.consultant_id,
          commission_owner_id: bill.commission_owner_id ?? bill.consultant_id,
          bill_date: String(bill.bill_date || '').slice(0, 10),
          discount_type: bill.discount_type,
          discount_value: bill.discount_value,
          discount: bill.discount,
          round_mode: bill.round_mode || 'NONE',
          payment_mode: bill.payment_mode || 'Cash',
          paid: +bill.total || 0,
          cash_received: 0,
          notes: bill.notes || '',
          computeCommission: true,
          items: items.map((i: any) => ({
            item_type: i.item_type,
            item_id: i.item_id,
            name: i.name,
            department_name: i.department_name,
            quantity: i.quantity,
            price: i.price,
            priority: i.priority,
            side_header: i.side_header,
            discount_type: i.discount_type,
            discount_value: i.discount_value,
            commission_status: i.commission_status
          }))
        });
        items.forEach((row: any, idx: number) => {
          const calc = prepared.preparedItems[idx];
          if (!calc || (pending && !pending.has(Number(row.id)))) return;
          // Locked lines keep prior amounts; SQL also refuses PAID / APPROVED / HELD / REVERSAL.
          if (calc._commission_locked || this.isCommissionRecalcLockedStatus(row.commission_status)) return;
          const info = upd.run(
            +calc.running_cost || 0,
            +calc.extra_deduction || 0,
            +calc.commission_amount || 0,
            +calc.profit_amount || 0,
            +calc.bill_discount_share || 0,
            calc.commission_profile_name || '',
            calc.commission_rule_source || '',
            calc.commission_formula || '',
            calc.commission_formula_values || '',
            calc.commission_group_id || null,
            calc.commission_rule_version || 1,
            row.id
          );
          updated += info.changes || 0;
          if (info.changes) billAmount += +calc.commission_amount || 0;
        });
        if (billAmount > 0) { added.bills += 1; added.amount = +(added.amount + billAmount).toFixed(2); }
      }
      return updated;
    });
    const updated = tx();
    if (!pendingOnly || added.bills) {
      this.audit('commission.statement.generate', JSON.stringify({ from, to, consultantId, bills: bills.length, updated, ...(pendingOnly ? { added } : {}) }));
    }
    return { bills: bills.length, updated, added };
  }

  /** Lines with no commission worked out yet: the bill was paid after the statement was made, or no profile applied then. */
  protected static readonly PENDING_COMMISSION_SQL = `(UPPER(COALESCE(bi.commission_status,'GENERATED'))='GENERATED'
    AND COALESCE(bi.commission_amount,0)=0
    AND TRIM(COALESCE(bi.commission_rule_source,'')) IN ('','Pending statement generation','No active profile','Awaiting full bill settlement'))`;

  /** Whether a commission statement already exists for consultant + period (fully paid bills). */
  commissionStatementPeriodInfo(filters: any = {}) {
    this.ensureCommissionSchema();
    const from = String(filters.from || filters.fromDate || '').trim().slice(0, 10);
    const to = String(filters.to || filters.toDate || '').trim().slice(0, 10);
    if (!from || !to) throw new Error('Statement period (from / to) is required.');
    const consultantId = Number(filters.consultant_id || filters.consultantId || 0);
    if (!consultantId) throw new Error('Consultant is required.');
    const row = this.db.prepare(`
      SELECT
        COUNT(DISTINCT b.id) bill_count,
        COUNT(bi.id) line_count,
        SUM(CASE WHEN TRIM(COALESCE(bi.commission_profile_name,''))<>''
                   OR (TRIM(COALESCE(bi.commission_rule_source,''))<>''
                       AND TRIM(COALESCE(bi.commission_rule_source,'')) NOT IN ('Pending statement generation','No consultant','No active profile'))
                   OR COALESCE(bi.commission_amount,0) > 0
                   OR UPPER(COALESCE(bi.commission_status,'GENERATED')) IN ('APPROVED','HELD','PAID')
                 THEN 1 ELSE 0 END) generated_lines,
        SUM(CASE WHEN UPPER(COALESCE(bi.commission_status,'GENERATED'))='PAID' THEN 1 ELSE 0 END) paid_lines,
        SUM(CASE WHEN UPPER(COALESCE(bi.commission_status,'GENERATED')) IN ('GENERATED','APPROVED','HELD') THEN 1 ELSE 0 END) resettable_lines,
        ROUND(SUM(CASE WHEN UPPER(COALESCE(bi.commission_status,'GENERATED'))<>'CANCELLED'
                       THEN COALESCE(bi.commission_amount,0) ELSE 0 END), 2) commission_total
      FROM bills b
      JOIN bill_items bi ON bi.bill_id=b.id
      WHERE UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')
        AND COALESCE(b.due,0) <= 0
        AND date(b.bill_date) >= date(?)
        AND date(b.bill_date) <= date(?)
        AND ${DatabaseCoreService.OWNER_SQL}=?
    `).get(from, to, consultantId) as any;
    const generatedLines = Number(row?.generated_lines || 0);
    const paidLines = Number(row?.paid_lines || 0);
    const resettableLines = Number(row?.resettable_lines || 0);
    return {
      exists: generatedLines > 0,
      from,
      to,
      consultant_id: consultantId,
      bill_count: Number(row?.bill_count || 0),
      line_count: Number(row?.line_count || 0),
      generated_lines: generatedLines,
      paid_lines: paidLines,
      resettable_lines: resettableLines,
      commission_total: Number(row?.commission_total || 0),
      can_reset: resettableLines > 0,
      fully_paid_locked: paidLines > 0 && resettableLines === 0 && generatedLines > 0,
      to_take_back: this.openAdjustments(consultantId).reduce((sum, x) => +(sum + x.remaining).toFixed(2), 0)
    };
  }

  /** Clear unsettled commission for a period so it can be regenerated. Paid lines stay locked. */
  resetCommissionStatementPeriod(filters: any = {}) {
    this.ensureCommissionSchema();
    const info = this.commissionStatementPeriodInfo(filters);
    if (!info.exists) return { ...info, reset: 0 };
    if (!info.can_reset) {
      throw new Error('This period is fully settled (paid). Paid commission cannot be reset from here.');
    }
    const from = info.from;
    const to = info.to;
    const consultantId = info.consultant_id;
    const result = this.db.prepare(`
      UPDATE bill_items
      SET commission_amount=0,
          profit_amount=ROUND(MAX(0, COALESCE(net_amount,0) - COALESCE(bill_discount_share,0) - COALESCE(running_cost,0)), 2),
          extra_deduction=0,
          bill_discount_share=0,
          commission_profile_name='',
          commission_rule_source='',
          commission_formula='',
          commission_formula_values='',
          commission_group_id=NULL,
          commission_rule_version=1,
          commission_status='GENERATED'
      WHERE id IN (
        SELECT bi.id FROM bill_items bi
        JOIN bills b ON b.id=bi.bill_id
        WHERE UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')
          AND COALESCE(b.due,0) <= 0
          AND date(b.bill_date) >= date(?)
          AND date(b.bill_date) <= date(?)
          AND ${DatabaseCoreService.OWNER_SQL}=?
          AND UPPER(COALESCE(bi.commission_status,'GENERATED')) NOT IN ('PAID','CANCELLED','REVERSAL_PENDING')
      )
    `).run(from, to, consultantId);
    this.audit('commission.statement.reset', JSON.stringify({ from, to, consultantId, reset: result.changes || 0 }));
    return { ...this.commissionStatementPeriodInfo(filters), reset: result.changes || 0 };
  }

  /** Bill-grouped commission statement for review/settle/export.
   *  First load (or regenerate=true) calculates the whole period. Opening an existing statement only adds
   *  lines that were never calculated, such as bills paid since; approvals, holds and overrides stay. */
  listCommissionStatementBills(filters:any = {}) {
    this.ensureCommissionSchema();
    this.assertFilterDateRange(filters?.from || filters?.fromDate, filters?.to || filters?.toDate, { required: true });
    const statementFilters = {
      ...filters,
      status: filters.status || 'UNSETTLED',
      bill_status: filters.bill_status || 'ACTIVE',
      // Statement is for fully cleared bills unless UI asks otherwise.
      payment_status: filters.payment_status && filters.payment_status !== 'ALL'
        ? filters.payment_status
        : 'PAID'
    };
    const period = Number(statementFilters.consultant_id || 0)
      ? this.commissionStatementPeriodInfo(statementFilters)
      : { exists: false };
    const regenerate = statementFilters.regenerate === true || statementFilters.regenerate === 1;
    const skipGenerate = statementFilters.skipGenerate === true || statementFilters.skipGenerate === 1;
    if (regenerate) {
      this.generateCommissionsForStatementPeriod(statementFilters);
    } else if (!skipGenerate && !period.exists) {
      this.generateCommissionsForStatementPeriod(statementFilters);
    }
    const added = !regenerate && !skipGenerate && period.exists
      ? this.generateCommissionsForStatementPeriod(statementFilters, true).added
      : null;

    const wantsPage = statementFilters.page != null || statementFilters.pageSize != null || statementFilters.limit != null;
    const pageSize = wantsPage
      ? Math.min(100, Math.max(1, Number(statementFilters.pageSize || statementFilters.limit || 50) || 50))
      : 0;
    const page = wantsPage ? Math.max(1, Math.floor(+statementFilters.page || 1)) : 1;
    const offset = wantsPage ? (page - 1) * pageSize : 0;

    // Totals for whole period (no row hydrate).
    const totalsData = this.listCommissionEntries({
      ...statementFilters,
      page: 1,
      pageSize: 1
    });
    const billTotal = Number(totalsData.totals?.billCount || 0);

    // Distinct bill ids for this page only.
    const from = String(statementFilters.from || statementFilters.fromDate || '').trim();
    const to = String(statementFilters.to || statementFilters.toDate || '').trim();
    const consultantId = Number(statementFilters.consultant_id || statementFilters.consultantId || 0);
    const status = String(statementFilters.status || 'UNSETTLED').toUpperCase();
    const search = String(statementFilters.search || '').trim();
    const billStatus = String(statementFilters.bill_status || 'ACTIVE').toUpperCase();
    const paymentStatus = String(statementFilters.payment_status || 'PAID').toUpperCase();
    const includeZero = !!statementFilters.include_zero;
    const idParams: any[] = [];
    const idWhere: string[] = includeZero ? ['1=1'] : ['(COALESCE(bi.commission_amount,0) > 0 OR COALESCE(b.total,0) = 0)'];
    if (from) { idWhere.push("b.bill_date >= ?"); idParams.push(from); }
    if (to) { idWhere.push("b.bill_date < date(?,'+1 day')"); idParams.push(to); }
    if (consultantId) { idWhere.push(`${DatabaseCoreService.OWNER_SQL}=?`); idParams.push(consultantId); }
    if (billStatus === 'ACTIVE') idWhere.push("UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')");
    else if (billStatus === 'CANCELLED') idWhere.push("UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED')");
    if (paymentStatus !== 'ALL') {
      idWhere.push(`UPPER(CASE WHEN COALESCE(b.due,0)<=0 THEN 'PAID' WHEN COALESCE(b.paid,0)>0 THEN 'PARTIAL' ELSE 'DUE' END)=?`);
      idParams.push(paymentStatus);
    }
    if (status === 'UNSETTLED') {
      idWhere.push("UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')");
      idWhere.push("UPPER(COALESCE(bi.commission_status,'GENERATED')) IN ('GENERATED','APPROVED')");
    } else if (status !== 'ALL') {
      if (status === 'CANCELLED') idWhere.push("UPPER(COALESCE(b.status,'')) IN ('CANCELLED','CANCELED')");
      else {
        idWhere.push("UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')");
        idWhere.push("UPPER(COALESCE(bi.commission_status,'GENERATED'))=?");
        idParams.push(status);
      }
    }
    if (search) {
      const q = `%${search}%`;
      idWhere.push('(b.bill_no LIKE ? OR p.name LIKE ? OR c.name LIKE ? OR bi.name LIKE ?)');
      idParams.push(q, q, q, q);
    }
    const idSql = `SELECT DISTINCT b.id
      FROM bill_items bi
      JOIN bills b ON b.id=bi.bill_id
      LEFT JOIN consultants c ON c.id=${DatabaseCoreService.OWNER_SQL}
      LEFT JOIN patients p ON p.id=b.patient_id
      WHERE ${idWhere.join(' AND ')}
      ORDER BY datetime(b.bill_date) DESC, b.id DESC`;
    const pageBillIds = (wantsPage
      ? this.db.prepare(`${idSql} LIMIT ? OFFSET ?`).all(...idParams, pageSize, offset)
      : this.db.prepare(idSql).all(...idParams)
    ).map((r: any) => Number(r.id)).filter(Boolean);

    const data = pageBillIds.length
      ? this.listCommissionEntries({ ...statementFilters, bill_ids: pageBillIds })
      : { rows: [], totals: totalsData.totals };

    const map = new Map<number, any>();
    for (const r of data.rows) {
      const billId = Number(r.bill_id);
      if (!map.has(billId)) {
        map.set(billId, {
          bill_id: billId,
          bill_no: r.bill_no,
          bill_date: r.bill_date,
          patient_name: r.patient_name,
          consultant_id: r.consultant_id,
          consultant_name: r.consultant_name,
          consultant_clinic: r.consultant_clinic,
          bill_total: +Number(r.bill_total || 0).toFixed(2),
          bill_subtotal: +Number(r.bill_subtotal || 0).toFixed(2),
          bill_discount: +Number(r.bill_discount || 0).toFixed(2),
          bill_paid: +Number(r.bill_paid || 0).toFixed(2),
          bill_due: +Number(r.bill_due || 0).toFixed(2),
          bill_status: r.bill_status,
          payment_status: r.payment_status,
          commission_total: 0,
          net_total: 0,
          item_count: 0,
          method_summary: '',
          statuses: new Set<string>(),
          items: [] as any[]
        });
      }
      const bill = map.get(billId);
      const item = {
        ...r,
        engine_commission: +Number(r.commission_amount || 0).toFixed(2),
        override_commission: null as number | null,
        payable_commission: +Number(r.commission_amount || 0).toFixed(2)
      };
      bill.items.push(item);
      bill.item_count += 1;
      bill.commission_total += item.payable_commission;
      bill.net_total += +Number(r.net_amount || 0);
      bill.statuses.add(String(r.commission_status || 'GENERATED'));
    }
    const bills = pageBillIds.map(id => map.get(id)).filter(Boolean).map((b: any) => {
      const methods = [...new Set(b.items.map((i:any) => i.commission_profile_name || i.commission_rule_source || '').filter(Boolean))];
      const statuses = [...b.statuses];
      let commission_status = 'GENERATED';
      if (statuses.every(s => s === 'PAID')) commission_status = 'PAID';
      else if (statuses.every(s => s === 'CANCELLED')) commission_status = 'CANCELLED';
      else if (statuses.some(s => s === 'HELD')) commission_status = 'HELD';
      else if (statuses.some(s => s === 'APPROVED') && !statuses.some(s => s === 'GENERATED')) commission_status = 'APPROVED';
      else if (statuses.some(s => s === 'GENERATED')) commission_status = 'GENERATED';
      else commission_status = statuses[0] || 'GENERATED';
      return {
        ...b,
        statuses,
        commission_status,
        commission_total: +Number(b.commission_total).toFixed(2),
        net_total: +Number(b.net_total).toFixed(2),
        method_summary: methods.slice(0, 3).join(' · ') || '—'
      };
    });
    return {
      bills,
      added,
      total: billTotal,
      page: wantsPage ? page : 1,
      pageSize: wantsPage ? pageSize : billTotal,
      period: Number(statementFilters.consultant_id || 0)
        ? this.commissionStatementPeriodInfo(statementFilters)
        : null,
      totals: {
        ...totalsData.totals,
        billCount: billTotal,
        commission: +Number(totalsData.totals?.commission || 0).toFixed(2),
        billed: +Number(totalsData.totals?.billed || 0).toFixed(2),
        discount: +Number(totalsData.totals?.discount || 0).toFixed(2)
      }
    };
  }

  applyCommissionOverrides(payload:any = {}) {
    this.ensureCommissionSchema();
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (!items.length) return { updated: 0 };
    const reason = String(payload.reason || 'Statement override').trim();
    const tx = this.db.transaction(() => {
      let updated = 0;
      const get = this.db.prepare(`SELECT id,net_amount,bill_discount_share,running_cost,commission_status FROM bill_items WHERE id=?`);
      const upd = this.db.prepare(`UPDATE bill_items SET commission_amount=?, profit_amount=?
        WHERE id=? AND UPPER(COALESCE(commission_status,'GENERATED')) NOT IN ('PAID','CANCELLED','REVERSAL_PENDING')`);
      for (const it of items) {
        const id = Number(it.bill_item_id || it.id || 0);
        if (!id) continue;
        const row = get.get(id) as any;
        if (!row) continue;
        const amount = Math.max(0, +Number(it.commission_amount ?? it.override_commission ?? 0).toFixed(2));
        const lineNet = Math.max(0, Number(row.net_amount || 0) - Number(row.bill_discount_share || 0));
        const profit = +(lineNet - Number(row.running_cost || 0) - amount).toFixed(2);
        const info = upd.run(amount, profit, id);
        if (info.changes) updated += 1;
      }
      this.audit('commission.override', JSON.stringify({ updated, reason, count: items.length }));
      return updated;
    });
    return { updated: tx() };
  }

  /** Auto-approve selected unsettled lines (optional overrides), then settle. */
  settleCommissionStatement(payload:any = {}) {
    this.ensureCommissionSchema();
    const ids = Array.from(new Set((payload.ids || []).map((x:any)=>Number(x)).filter(Boolean)));
    if (!ids.length) throw new Error('Select at least one commission line to settle.');
    if (Array.isArray(payload.overrides) && payload.overrides.length && payload.persist_overrides) {
      this.applyCommissionOverrides({ items: payload.overrides, reason: payload.override_reason || 'Settled with statement override' });
    }
    // If overrides are statement-only, settlement amount uses override values via temporary map.
    const overrideMap = new Map<number, number>();
    for (const o of (payload.overrides || [])) {
      const id = Number(o.bill_item_id || o.id || 0);
      if (id) overrideMap.set(id, Math.max(0, +Number(o.commission_amount ?? o.override_commission ?? 0).toFixed(2)));
    }

    const placeholders = ids.map(()=>'?').join(',');
    const rows = this.db.prepare(`SELECT bi.id,bi.commission_amount,bi.commission_status,${DatabaseCoreService.OWNER_SQL} consultant_id,b.bill_no,b.status bill_status
      FROM bill_items bi JOIN bills b ON b.id=bi.bill_id
      WHERE bi.id IN (${placeholders})`).all(...ids) as any[];
    if (!rows.length) throw new Error('No commission entries found.');
    const eligible = rows.filter(r => {
      const st = String(r.commission_status || 'GENERATED').toUpperCase();
      const billSt = String(r.bill_status || '').toUpperCase();
      return ['GENERATED','APPROVED','HELD'].includes(st) && !['CANCELLED','CANCELED'].includes(billSt);
    });
    if (!eligible.length) throw new Error('No unsettled commission entries available.');
    const consultantIds = new Set(eligible.map(r => Number(r.consultant_id || 0)));
    if (consultantIds.size !== 1 || consultantIds.has(0)) throw new Error('A settlement can contain entries for one consultant only.');
    const consultantId = Number(eligible[0].consultant_id);
    const approveIds = eligible.filter(r => String(r.commission_status || '').toUpperCase() !== 'APPROVED').map(r => Number(r.id));
    if (approveIds.length) {
      this.updateCommissionStatus({ ids: approveIds, status: 'APPROVED' });
    }

    // Re-read approved rows and settle with optional statement-only override amounts.
    const approved = this.db.prepare(`SELECT bi.id,bi.commission_amount,${DatabaseCoreService.OWNER_SQL} consultant_id
      FROM bill_items bi JOIN bills b ON b.id=bi.bill_id
      WHERE bi.id IN (${eligible.map(()=>'?').join(',')}) AND UPPER(COALESCE(bi.commission_status,'GENERATED'))='APPROVED'
        AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')`).all(...eligible.map(r=>r.id)) as any[];
    if (!approved.length) throw new Error('No approved commission entries are available for settlement.');

    if (payload.persist_overrides) overrideMap.clear(); // already saved on the bill lines above
    const lines = approved.map(r => ({ id: Number(r.id), amount: overrideMap.get(Number(r.id)) ?? Number(r.commission_amount || 0) }));
    return this.paySettlement(consultantId, lines, payload);
  }

  protected openAdjustments(consultantId: number) {
    return this.db.prepare("SELECT id,remaining FROM commission_adjustments WHERE consultant_id=? AND status='OPEN' AND remaining>0 ORDER BY id").all(consultantId) as { id: number; remaining: number }[];
  }

  /** Marks the lines paid. Commission to take back comes off first (oldest first), then TDS on what is left. */
  protected paySettlement(consultantId: number, lines: { id: number; amount: number }[], payload: any = {}) {
    const tdsPercent = Number(payload.tds_percent || 0);
    if (!Number.isFinite(tdsPercent) || tdsPercent < 0 || tdsPercent > 100) throw new Error('TDS must be between 0 and 100%.');
    return this.db.transaction(() => {
      const gross = +lines.reduce((sum, x) => sum + x.amount, 0).toFixed(2);
      let left = gross;
      const applied: { id: number; amount: number; remaining: number }[] = [];
      for (const adj of this.openAdjustments(consultantId)) {
        const take = +Math.min(adj.remaining, left).toFixed(2);
        if (take <= 0) break;
        applied.push({ id: adj.id, amount: take, remaining: +(adj.remaining - take).toFixed(2) });
        left = +(left - take).toFixed(2);
      }
      const adjustment = +(gross - left).toFixed(2), tds = +(left * tdsPercent / 100).toFixed(2), amount = +(left - tds).toFixed(2);
      const now = this.nowIst(), base = `CS-${now.replace(/[^0-9]/g,'').slice(0,14)}`;
      let settlementNo = base, n = 1;
      while (this.db.prepare('SELECT 1 FROM commission_settlements WHERE settlement_no=?').get(settlementNo)) settlementNo = `${base}-${n++}`;
      const settlementId = Number(this.db.prepare(`INSERT INTO commission_settlements(settlement_no,consultant_id,settlement_date,amount,gross_amount,adjustment_amount,tds_percent,tds_amount,payment_mode,reference_no,notes)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(settlementNo, consultantId, now, amount, gross, adjustment, tdsPercent, tds,
        String(payload.payment_mode || 'Cash'), String(payload.reference_no || ''), String(payload.notes || '')).lastInsertRowid);
      const item = this.db.prepare('INSERT INTO commission_settlement_items(settlement_id,bill_item_id,amount) VALUES(?,?,?)');
      const paid = this.db.prepare("UPDATE bill_items SET commission_status='PAID',commission_paid_at=?,commission_settlement_id=? WHERE id=?");
      for (const x of lines) { item.run(settlementId, x.id, +x.amount.toFixed(2)); paid.run(now, settlementId, x.id); }
      const link = this.db.prepare('INSERT INTO commission_settlement_adjustments(settlement_id,adjustment_id,amount) VALUES(?,?,?)');
      const adjust = this.db.prepare('UPDATE commission_adjustments SET remaining=?,status=? WHERE id=?');
      for (const x of applied) { link.run(settlementId, x.id, x.amount); adjust.run(x.remaining, x.remaining > 0 ? 'OPEN' : 'CLOSED', x.id); }
      this.audit('commission.settlement.create', JSON.stringify({ settlementId, settlementNo, consultantId, gross, adjustment, tds, amount, ids: lines.map(x => x.id) }));
      return { settlementId, settlementNo, amount, gross, adjustment, tds };
    })();
  }

  /** Commission already paid on a cancelled bill: recorded so the referrer's next payment takes it back. */
  protected takeBackPaidCommission(bill: any, reason: string) {
    this.ensureCommissionSchema();
    const rows = this.db.prepare(`SELECT bi.id,bi.name,bi.commission_settlement_id,cs.consultant_id,
        COALESCE((SELECT csi.amount FROM commission_settlement_items csi WHERE csi.settlement_id=cs.id AND csi.bill_item_id=bi.id),bi.commission_amount) amount
      FROM bill_items bi JOIN commission_settlements cs ON cs.id=bi.commission_settlement_id
      WHERE bi.bill_id=? AND UPPER(COALESCE(bi.commission_status,''))='PAID'`).all(bill.id) as any[];
    const ins = this.db.prepare('INSERT INTO commission_adjustments(consultant_id,bill_id,bill_no,bill_item_id,item_name,settlement_id,amount,remaining,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
    for (const r of rows) if (r.amount > 0) ins.run(r.consultant_id, bill.id, bill.bill_no, r.id, r.name, r.commission_settlement_id, r.amount, r.amount, reason, this.nowIst());
  }

  /** Cancels a payment made by mistake: its lines can be paid again, and what it took back is owed again. */
  voidCommissionSettlement(settlementId: number, payload: any = {}) {
    this.ensureCommissionSchema();
    const id = Number(settlementId || 0), reason = String(payload?.reason || '').trim();
    if (!reason) throw new Error('Give a reason for voiding this settlement.');
    this.db.transaction(() => {
      const s = this.db.prepare('SELECT * FROM commission_settlements WHERE id=?').get(id) as any;
      if (!s) throw new Error('Settlement not found.');
      if (s.status === 'VOID') throw new Error('This settlement is already void.');
      const later = this.db.prepare(`SELECT DISTINCT cs.settlement_no FROM commission_adjustments a
        JOIN commission_settlement_adjustments l ON l.adjustment_id=a.id JOIN commission_settlements cs ON cs.id=l.settlement_id
        WHERE a.settlement_id=? AND a.status<>'DROPPED' AND cs.status<>'VOID'`).pluck().all(id);
      if (later.length) throw new Error(`Later settlement ${later.join(', ')} already took back part of this one. Void that first.`);
      this.db.prepare("UPDATE commission_adjustments SET status='DROPPED',remaining=0 WHERE settlement_id=?").run(id);
      this.db.prepare(`UPDATE commission_adjustments SET status='OPEN',
          remaining=ROUND(remaining+(SELECT SUM(l.amount) FROM commission_settlement_adjustments l WHERE l.settlement_id=? AND l.adjustment_id=commission_adjustments.id),2)
        WHERE status<>'DROPPED' AND id IN (SELECT adjustment_id FROM commission_settlement_adjustments WHERE settlement_id=?)`).run(id, id);
      this.db.prepare("UPDATE bill_items SET commission_status='APPROVED',commission_paid_at=NULL,commission_settlement_id=NULL WHERE commission_settlement_id=? AND commission_status='PAID'").run(id);
      this.db.prepare("UPDATE bill_items SET commission_status='CANCELLED',commission_amount=0,commission_settlement_id=NULL WHERE commission_settlement_id=? AND commission_status='REVERSAL_PENDING'").run(id);
      this.db.prepare("UPDATE commission_settlements SET status='VOID',voided_at=?,void_reason=? WHERE id=?").run(this.nowIst(), reason, id);
      this.audit('commission.settlement.void', JSON.stringify({ settlementId: id, settlementNo: s.settlement_no, reason }));
    })();
    return { ok: true, settlementId: id };
  }

  updateCommissionStatus(payload:any = {}) {
    this.ensureCommissionSchema();
    const ids = Array.from(new Set((payload.ids || []).map((x:any)=>Number(x)).filter(Boolean)));
    if (!ids.length) throw new Error('Select at least one commission entry.');
    const status = String(payload.status || '').toUpperCase();
    if (!['GENERATED','APPROVED','HELD'].includes(status)) throw new Error('Invalid commission status.');
    const placeholders = ids.map(()=>'?').join(',');
    const now = this.nowIst();
    const reason = status === 'HELD' ? String(payload.reason || '').trim() : '';
    // Only open workflow statuses may change. Never revive PAID / REVERSAL_PENDING / CANCELLED.
    this.db.prepare(`UPDATE bill_items SET commission_status=?, commission_approved_at=?, commission_hold_reason=?
      WHERE id IN (${placeholders}) AND COALESCE(commission_amount,0)>0
        AND UPPER(COALESCE(commission_status,'GENERATED')) IN ('GENERATED','APPROVED','HELD')`)
      .run(status, status === 'APPROVED' ? now : null, reason || null, ...ids);
    this.audit('commission.status', JSON.stringify({ids,status,reason}));
    return this.listCommissionEntries(payload.filters || {});
  }

  createCommissionSettlement(payload:any = {}) {
    this.ensureCommissionSchema();
    const ids = Array.from(new Set((payload.ids || []).map((x:any)=>Number(x)).filter(Boolean)));
    if (!ids.length) throw new Error('Select approved commission entries to settle.');
    const placeholders = ids.map(()=>'?').join(',');
    const rows = this.db.prepare(`SELECT bi.id,bi.commission_amount,${DatabaseCoreService.OWNER_SQL} consultant_id,b.bill_no
      FROM bill_items bi JOIN bills b ON b.id=bi.bill_id
      WHERE bi.id IN (${placeholders}) AND UPPER(COALESCE(bi.commission_status,'GENERATED'))='APPROVED'
        AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED')`).all(...ids) as any[];
    if (!rows.length) throw new Error('No approved commission entries are available for settlement.');
    const consultantIds = new Set(rows.map(r=>Number(r.consultant_id || 0)));
    if (consultantIds.size !== 1 || consultantIds.has(0)) throw new Error('A settlement can contain entries for one consultant only.');
    const consultantId = Number(rows[0].consultant_id);
    return this.paySettlement(consultantId, rows.map(r => ({ id: Number(r.id), amount: Number(r.commission_amount || 0) })), payload);
  }

  listCommissionSettlements(filters:any = {}) {
    this.ensureCommissionSchema();
    const from=String(filters.from||''), to=String(filters.to||'');
    this.assertFilterDateRange(from, to);
    const params:any[]=[]; const where:string[]=['1=1'];
    if(from){where.push('date(cs.settlement_date)>=date(?)');params.push(from);} if(to){where.push('date(cs.settlement_date)<=date(?)');params.push(to);}
    return this.db.prepare(`SELECT cs.*,c.name consultant_name,COUNT(csi.id) item_count
      FROM commission_settlements cs JOIN consultants c ON c.id=cs.consultant_id
      LEFT JOIN commission_settlement_items csi ON csi.settlement_id=cs.id
      WHERE ${where.join(' AND ')} GROUP BY cs.id ORDER BY datetime(cs.settlement_date) DESC,cs.id DESC`).all(...params);
  }

  protected isProtectedCommissionStatus(status:any) {
    const v = String(status || '').toUpperCase();
    return v === 'APPROVED' || v === 'HELD' || v === 'PAID' || v === 'REVERSAL_PENDING';
  }

  /** Statuses that must not receive a fresh commission recompute / bill-mode share. */
  protected isCommissionRecalcLockedStatus(status:any) {
    const v = String(status || '').toUpperCase();
    return this.isProtectedCommissionStatus(v) || v === 'CANCELLED';
  }

  getCommissionSettlement(settlementId:number) {
    this.ensureCommissionSchema();
    const id = Number(settlementId || 0);
    if (!id) throw new Error('Settlement id is required.');
    const header = this.db.prepare(`SELECT cs.*, c.name consultant_name, c.phone consultant_phone, c.clinic consultant_clinic
      FROM commission_settlements cs
      JOIN consultants c ON c.id=cs.consultant_id
      WHERE cs.id=?`).get(id) as any;
    if (!header) throw new Error('Settlement not found.');
    const items = this.db.prepare(`SELECT csi.id, csi.amount, bi.id bill_item_id, bi.name item_name, bi.item_type, bi.quantity,
        bi.net_amount, bi.running_cost, bi.profit_amount, bi.commission_profile_name, bi.commission_rule_source,
        bi.commission_status, b.bill_no, b.bill_date, p.name patient_name
      FROM commission_settlement_items csi
      JOIN bill_items bi ON bi.id=csi.bill_item_id
      JOIN bills b ON b.id=bi.bill_id
      LEFT JOIN patients p ON p.id=b.patient_id
      WHERE csi.settlement_id=?
      ORDER BY datetime(b.bill_date), b.bill_no, bi.id`).all(id) as any[];
    return { ...header, items, item_count: items.length };
  }

  /**
   * Commission reports for PDF/Excel export.
   * report_type: CONSULTANT_SUMMARY | BILL_DETAILS | PENDING | HELD | SETTLEMENT_HISTORY | CANCELLED_REVERSAL | PROFIT
   */
  getCommissionReport(filters: any = {}) {
    this.ensureCommissionSchema();
    const reportType = String(filters.report_type || filters.type || 'CONSULTANT_SUMMARY').toUpperCase();
    const from = String(filters.from || filters.fromDate || '').trim();
    const to = String(filters.to || filters.toDate || '').trim();
    const consultantId = Number(filters.consultant_id || filters.consultantId || 0);
    const periodLabel = [from || '...', to || '...'].join(' to ');

    if (reportType === 'SETTLEMENT_HISTORY') {
      const settlements = this.listCommissionSettlements({ from, to });
      const filtered = consultantId
        ? settlements.filter((s: any) => Number(s.consultant_id) === consultantId)
        : settlements;
      const totalAmount = +filtered.reduce((s: number, r: any) => s + (r.status === 'VOID' ? 0 : Number(r.amount || 0)), 0).toFixed(2);
      return {
        report_type: reportType,
        title: 'Paid Settlement History',
        period: periodLabel,
        columns: ['Settlement No', 'Date', 'Consultant', 'Items', 'Mode', 'Reference', 'Amount'],
        rows: filtered.map((s: any) => ({
          settlement_no: s.settlement_no + (s.status === 'VOID' ? ' (VOID)' : ''),
          settlement_date: s.settlement_date,
          consultant_name: s.consultant_name,
          item_count: s.item_count,
          payment_mode: s.payment_mode,
          reference_no: s.reference_no || '',
          amount: +Number(s.amount || 0).toFixed(2)
        })),
        totals: { records: filtered.length, amount: totalAmount }
      };
    }

    const statusMap: Record<string, string> = {
      PENDING: 'GENERATED',
      HELD: 'HELD',
      BILL_DETAILS: 'ALL',
      CONSULTANT_SUMMARY: 'ALL',
      PROFIT: 'ALL',
      CANCELLED_REVERSAL: 'CANCELLED_REVERSAL'
    };

    let entries: any;
    if (reportType === 'CANCELLED_REVERSAL') {
      const cancelled = this.listCommissionEntries({ from, to, consultant_id: consultantId, status: 'CANCELLED', search: filters.search });
      const reversal = this.listCommissionEntries({ from, to, consultant_id: consultantId, status: 'REVERSAL_PENDING', search: filters.search });
      entries = {
        rows: [...(cancelled.rows || []), ...(reversal.rows || [])],
        totals: {
          records: (cancelled.rows?.length || 0) + (reversal.rows?.length || 0),
          cancelled: cancelled.totals?.cancelled || 0,
          reversal_pending: reversal.totals?.reversal_pending || 0,
          commission: +((cancelled.totals?.cancelled || 0) + (reversal.totals?.reversal_pending || 0)).toFixed(2)
        }
      };
    } else {
      const status = statusMap[reportType] || 'ALL';
      entries = this.listCommissionEntries({
        from, to, consultant_id: consultantId, status, search: filters.search
      });
      if (['CONSULTANT_SUMMARY', 'BILL_DETAILS', 'PROFIT'].includes(reportType)) {
        entries = {
          ...entries,
          rows: (entries.rows || []).filter((r: any) => {
            const st = String(r.commission_status || '').toUpperCase();
            return st !== 'CANCELLED' && st !== 'REVERSAL_PENDING';
          })
        };
        const commission = +entries.rows.reduce((s: number, r: any) => s + Number(r.commission_amount || 0), 0).toFixed(2);
        entries.totals = { ...entries.totals, records: entries.rows.length, commission };
      }
    }

    const rows = entries.rows || [];

    if (reportType === 'CONSULTANT_SUMMARY') {
      const map = new Map<string, any>();
      for (const r of rows) {
        const key = String(r.consultant_id || 0);
        const cur = map.get(key) || {
          consultant_id: r.consultant_id || 0,
          consultant_name: r.consultant_name || 'No consultant',
          clinic: r.consultant_clinic || '',
          entries: 0,
          bills: new Set<number>(),
          net_amount: 0,
          running_cost: 0,
          commission_amount: 0,
          profit_amount: 0,
          generated: 0,
          approved: 0,
          held: 0,
          paid: 0
        };
        cur.entries += 1;
        cur.bills.add(Number(r.bill_id));
        cur.net_amount += Number(r.net_amount || 0);
        cur.running_cost += Number(r.running_cost || 0);
        cur.commission_amount += Number(r.commission_amount || 0);
        cur.profit_amount += Number(r.profit_amount || 0);
        const st = String(r.commission_status || 'GENERATED').toLowerCase();
        if (st in cur) cur[st] += Number(r.commission_amount || 0);
        map.set(key, cur);
      }
      const summaryRows = Array.from(map.values()).map((r: any) => ({
        consultant_name: r.consultant_name,
        clinic: r.clinic,
        entries: r.entries,
        bill_count: r.bills.size,
        net_amount: +r.net_amount.toFixed(2),
        running_cost: +r.running_cost.toFixed(2),
        commission_amount: +r.commission_amount.toFixed(2),
        profit_amount: +r.profit_amount.toFixed(2),
        generated: +r.generated.toFixed(2),
        approved: +r.approved.toFixed(2),
        held: +r.held.toFixed(2),
        paid: +r.paid.toFixed(2)
      })).sort((a, b) => a.consultant_name.localeCompare(b.consultant_name));
      return {
        report_type: reportType,
        title: 'Consultant-wise Commission Summary',
        period: periodLabel,
        columns: ['Consultant', 'Clinic', 'Entries', 'Bills', 'Net', 'Running Cost', 'Commission', 'Profit', 'Pending', 'Approved', 'Held', 'Paid'],
        rows: summaryRows,
        totals: {
          records: summaryRows.length,
          commission: +summaryRows.reduce((s: number, r: any) => s + r.commission_amount, 0).toFixed(2),
          net_amount: +summaryRows.reduce((s: number, r: any) => s + r.net_amount, 0).toFixed(2),
          running_cost: +summaryRows.reduce((s: number, r: any) => s + r.running_cost, 0).toFixed(2),
          profit_amount: +summaryRows.reduce((s: number, r: any) => s + r.profit_amount, 0).toFixed(2)
        }
      };
    }

    if (reportType === 'BILL_DETAILS') {
      const map = new Map<number, any>();
      for (const r of rows) {
        const billId = Number(r.bill_id);
        const cur = map.get(billId) || {
          bill_id: billId,
          bill_no: r.bill_no,
          bill_date: r.bill_date,
          patient_name: r.patient_name || '',
          consultant_name: r.consultant_name || 'No consultant',
          items: 0,
          net_amount: 0,
          running_cost: 0,
          commission_amount: 0,
          profit_amount: 0
        };
        cur.items += 1;
        cur.net_amount += Number(r.net_amount || 0);
        cur.running_cost += Number(r.running_cost || 0);
        cur.commission_amount += Number(r.commission_amount || 0);
        cur.profit_amount += Number(r.profit_amount || 0);
        map.set(billId, cur);
      }
      const billRows = Array.from(map.values()).map((r: any) => ({
        ...r,
        net_amount: +r.net_amount.toFixed(2),
        running_cost: +r.running_cost.toFixed(2),
        commission_amount: +r.commission_amount.toFixed(2),
        profit_amount: +r.profit_amount.toFixed(2)
      }));
      return {
        report_type: reportType,
        title: 'Bill-wise Commission Details',
        period: periodLabel,
        columns: ['Bill No', 'Date', 'Patient', 'Consultant', 'Items', 'Net', 'Running Cost', 'Commission', 'Profit'],
        rows: billRows,
        detail_rows: rows,
        totals: {
          records: billRows.length,
          commission: +billRows.reduce((s: number, r: any) => s + r.commission_amount, 0).toFixed(2),
          net_amount: +billRows.reduce((s: number, r: any) => s + r.net_amount, 0).toFixed(2),
          profit_amount: +billRows.reduce((s: number, r: any) => s + r.profit_amount, 0).toFixed(2)
        }
      };
    }

    const titles: Record<string, string> = {
      PENDING: 'Pending Approval Commission List',
      HELD: 'Held Commission List',
      CANCELLED_REVERSAL: 'Cancelled / Reversal Pending Commission',
      PROFIT: 'Profit Report (with Commission Deduction)'
    };

    const detailRows = rows.map((r: any) => ({
      bill_no: r.bill_no,
      bill_date: r.bill_date,
      patient_name: r.patient_name || '',
      consultant_name: r.consultant_name || 'No consultant',
      item_name: r.item_name,
      item_type: r.item_type,
      net_amount: +Number(r.net_amount || 0).toFixed(2),
      running_cost: +Number(r.running_cost || 0).toFixed(2),
      commission_amount: +Number(r.commission_amount || 0).toFixed(2),
      profit_amount: +Number(r.profit_amount || 0).toFixed(2),
      commission_rule_source: r.commission_rule_source || '',
      commission_profile_name: r.commission_profile_name || '',
      commission_status: r.commission_status,
      hold_reason: r.commission_hold_reason || ''
    }));

    return {
      report_type: reportType,
      title: titles[reportType] || 'Commission Report',
      period: periodLabel,
      columns: reportType === 'PROFIT'
        ? ['Bill No', 'Date', 'Patient', 'Consultant', 'Item', 'Net', 'Running Cost', 'Commission', 'Profit', 'Status']
        : ['Bill No', 'Date', 'Patient', 'Consultant', 'Item', 'Net', 'Commission', 'Rule', 'Status'],
      rows: detailRows,
      totals: {
        records: detailRows.length,
        commission: +detailRows.reduce((s: number, r: any) => s + r.commission_amount, 0).toFixed(2),
        net_amount: +detailRows.reduce((s: number, r: any) => s + r.net_amount, 0).toFixed(2),
        running_cost: +detailRows.reduce((s: number, r: any) => s + r.running_cost, 0).toFixed(2),
        profit_amount: +detailRows.reduce((s: number, r: any) => s + r.profit_amount, 0).toFixed(2)
      }
    };
  }

  calculateBillCommission(payload:any) {
    this.ensureCommissionSchema();
    // Live billing preview only — does not persist. Statement generation persists for the period.
    const prepared = this.prepareBillPayload({
      ...payload,
      bill_date: payload.bill_date || new Date().toISOString().slice(0, 10),
      paid: payload.paid || 0,
      cash_received: payload.cash_received || 0,
      payment_mode: payload.payment_mode || 'Cash',
      round_mode: payload.round_mode || 'NONE',
      computeCommission: !!payload.computeCommission
    });
    const items = prepared.preparedItems;
    return {
      items,
      running_cost_total:+items.reduce((s:number,i:any)=>s+(+i.running_cost||0),0).toFixed(2),
      extra_deduction_total:+items.reduce((s:number,i:any)=>s+(+i.extra_deduction||0),0).toFixed(2),
      commission_total:+items.reduce((s:number,i:any)=>s+(+i.commission_amount||0),0).toFixed(2),
      profit_total:+items.reduce((s:number,i:any)=>s+(+i.profit_amount||0),0).toFixed(2)
    };
  }

  protected prepareBillPayload(payload: any) {
    const items = (payload.items || []);
    const computeCommission = payload.computeCommission === true;
    const consultantId = +payload.consultant_id || 0;
    // Prices come from the referrer; the commission may belong to the hospital's doctor.
    const ownerId = payload.commission_owner_id === null || payload.commission_owner_id === undefined
      ? Number(this.commissionOwnerFor(consultantId, payload.doctor_id) || 0) : +payload.commission_owner_id || 0;
    const billId = +payload.id || 0;
    // On bill edit, consume one protected prior per matching line so paid/held/approved
    // rows are not reallocated and duplicate catalog keys do not clone one lock onto many lines.
    const lockQueues = new Map<string, any[]>();
    if (billId && computeCommission) {
      try {
        const priorRows = this.db.prepare(`SELECT id, item_type, item_id, running_cost, extra_deduction,
          commission_amount, profit_amount, commission_profile_name, commission_rule_source, commission_status,
          commission_approved_at, commission_paid_at, commission_hold_reason, commission_settlement_id,
          commission_formula, commission_formula_values, commission_group_id, commission_rule_version
          FROM bill_items WHERE bill_id=? ORDER BY id`).all(billId) as any[];
        for (const row of priorRows) {
          if (!this.isProtectedCommissionStatus(row.commission_status)) continue;
          const key = `${String(row.item_type || '').toUpperCase()}:${Number(row.item_id || 0)}`;
          const list = lockQueues.get(key) || [];
          list.push(row);
          lockQueues.set(key, list);
        }
      } catch { /* bill_items may be unavailable during early schema boots */ }
    }
    const preparedItems = items.map((i:any) => {
      const qty = +i.quantity || 1;
      let price = +i.price || 0;
      if (consultantId) {
        const custom = this.resolveConsultantSellingRate(consultantId, i.item_type, i.item_id);
        if (custom !== null) {
          const master = this.masterCatalogPrice(i.item_type, i.item_id);
          // Use consultant selling rate when line is empty or still at master catalog price.
          if (!price || price <= 0 || Math.abs(price - master) < 0.009) price = custom;
        }
      }
      const gross = price * qty;
      const discountType = i.discount_type === 'PERCENT' ? 'PERCENT' : 'VALUE';
      const discountValue = Math.max(0, +i.discount_value || 0);
      const discountAmount = Math.min(gross, discountType === 'PERCENT' ? gross * discountValue / 100 : discountValue);
      const netAmount = Math.max(0, gross - discountAmount);
      return {...i, quantity: qty, price, gross, discount_type: discountType, discount_value: discountValue, discount_amount: discountAmount, total: netAmount, net_amount: netAmount};
    });
    const billDate = String(payload.bill_date || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
    const subtotal = preparedItems.reduce((sum:number, i:any) => sum + (+i.gross || 0), 0);
    const itemsNetTotal = preparedItems.reduce((sum:number, i:any) => sum + (+i.net_amount || 0), 0);
    const discountType = payload.discount_type === 'PERCENT' ? 'PERCENT' : 'VALUE';
    const rawDiscountValue = payload.discount_value !== undefined && payload.discount_value !== null && payload.discount_value !== '' ? payload.discount_value : payload.discount;
    const discountValue = Math.max(0, Number(rawDiscountValue) || 0);
    const finalDiscount = Math.min(itemsNetTotal, discountType === 'PERCENT' ? itemsNetTotal * discountValue / 100 : discountValue);
    const beforeRound = Math.max(0, itemsNetTotal - finalDiscount);
    const roundMode = payload.round_mode || 'NONE';
    const roundedTotal = roundMode === 'NEAREST' ? Math.round(beforeRound) : roundMode === 'UP' ? Math.ceil(beforeRound) : roundMode === 'DOWN' ? Math.floor(beforeRound) : beforeRound;
    const roundOff = +(roundedTotal - beforeRound).toFixed(2);
    preparedItems.forEach((i:any) => {
      const share = itemsNetTotal > 0 ? finalDiscount * ((+i.net_amount || 0) / itemsNetTotal) : 0;
      const itemNet = Math.max(0, +i.net_amount || 0);
      const commissionNetAmount = Math.max(0, itemNet - share);
      const runningCost = this.resolveItemRunningCost(i) * (+i.quantity || 1);
      i.running_cost = +runningCost.toFixed(2);
      i._line_net = commissionNetAmount;
      i.bill_discount_share = +share.toFixed(2);
      if (!computeCommission) {
        i.commission_amount = 0;
        i.extra_deduction = 0;
        i.profit_amount = +(commissionNetAmount - runningCost).toFixed(2);
        i.commission_profile_name = '';
        i.commission_rule_source = 'Pending statement generation';
        i.commission_status = i.commission_status || 'GENERATED';
        return;
      }
      const key = `${String(i.item_type || '').toUpperCase()}:${Number(i.item_id || 0)}`;
      const lock = lockQueues.get(key)?.shift() || null;
      if (lock) {
        i.running_cost = +lock.running_cost || 0;
        i.extra_deduction = +lock.extra_deduction || 0;
        i.commission_amount = +lock.commission_amount || 0;
        i.profit_amount = +(commissionNetAmount - (+i.running_cost || 0) - (+i.extra_deduction || 0) - (+i.commission_amount || 0)).toFixed(2);
        i.commission_profile_name = lock.commission_profile_name || '';
        i.commission_rule_source = lock.commission_rule_source || '';
        i.commission_status = lock.commission_status || 'APPROVED';
        i.commission_approved_at = lock.commission_approved_at || null;
        i.commission_paid_at = lock.commission_paid_at || null;
        i.commission_hold_reason = lock.commission_hold_reason || null;
        i.commission_settlement_id = lock.commission_settlement_id || null;
        i.commission_formula = lock.commission_formula || '';
        i.commission_formula_values = lock.commission_formula_values || '';
        i.commission_group_id = lock.commission_group_id || null;
        i.commission_rule_version = lock.commission_rule_version || 1;
        i._commission_locked = true;
        i._prior_bill_item_id = +lock.id || 0;
        i._alloc_bill = false;
        return;
      }
      const calc = this.computeItemCommission(ownerId, i, commissionNetAmount, runningCost, +i.gross || itemNet, billDate, itemNet);
      Object.assign(i, calc);
      i._alloc_bill = (calc as any)._bill_mode_profile || null;
      delete i._bill_mode_profile;
    });
    // A profile paid per bill gives one amount, shared over the lines that use it by their value.
    const billProfiles = new Map<number, any>();
    for (const i of preparedItems) if (i._alloc_bill) billProfiles.set(+i._alloc_bill.id, i._alloc_bill);
    for (const [profileId, billProfile] of billProfiles) {
      const beforeDiscount = this.deriveCommissionTechnique(billProfile) === 'PERCENT_BILL_BEFORE';
      const lines = preparedItems.filter((i:any) => +(i._alloc_bill?.id || 0) === profileId && !i._commission_locked && !this.isCommissionRecalcLockedStatus(i.commission_status));
      const net = (i:any) => +i._line_net || 0;
      const weight = (i:any) => beforeDiscount ? Math.max(0, +i.gross || 0) : net(i);
      const base = +lines.reduce((sum:number, i:any) => sum + weight(i), 0).toFixed(2);
      const value = Math.max(0, +billProfile.commission_value || 0), type = this.normalizeCommissionType(billProfile.commission_type);
      let billCommission = base <= 0 || type === 'NONE' ? 0 : type === 'FIXED' ? value : base * value / 100;
      if (billCommission > 0) billCommission = Math.max(billCommission, +billProfile.min_commission || 0);
      if (+billProfile.max_commission > 0) billCommission = Math.min(billCommission, +billProfile.max_commission);
      billCommission = +this.applyCommissionRounding(billCommission, billProfile.round_mode).toFixed(2);
      let allocated = 0;
      lines.forEach((i:any, idx:number) => {
        const share = billCommission <= 0 ? 0 : idx === lines.length - 1
          ? Math.max(0, +(billCommission - allocated).toFixed(2)) : +(billCommission * weight(i) / base).toFixed(2);
        allocated = +(allocated + share).toFixed(2);
        i.commission_amount = share;
        i.commission_profile_name = billProfile.profile_name || 'Bill commission';
        i.commission_rule_source = beforeDiscount ? 'Bill before discount (excl. exceptions)' : 'Bill default (excl. exceptions)';
        i.profit_amount = +(net(i) - (+i.running_cost || 0) - share).toFixed(2);
      });
    }
    preparedItems.forEach((i:any) => { delete i._alloc_bill; delete i._line_net; });
    const total = +roundedTotal.toFixed(2);
    const cashReceived = +payload.cash_received || 0;
    const paidInput = +payload.paid || 0;
    const paid = payload.payment_mode === 'Cash' && cashReceived > 0 ? Math.min(cashReceived, total) : Math.min(paidInput, total);
    const cashReturn = payload.payment_mode === 'Cash' ? Math.max(0, cashReceived - total) : 0;
    const due = Math.max(0, +(total - paid).toFixed(2));
    return { preparedItems, subtotal, discountType, discountValue, finalDiscount, total, paid, due, paymentMode: payload.payment_mode || 'Cash', roundMode, roundOff, cashReceived, cashReturn, notes: payload.notes || '' };
  }

  /**
   * Default profiles that an earlier version switched off when a new default replaced them, so older bills found no
   * profile. Only reads. Listed only when the saved dates match what that version wrote (one or two days before the new one).
   */
  listDefaultProfileRepairs() {
    this.ensureCommissionSchema();
    const rows = this.db.prepare(`SELECT old.id, old.consultant_id, c.name consultant_name, old.profile_name,
        date(old.effective_from) effective_from, date(old.effective_to) effective_to,
        next.profile_name next_profile_name, date(next.effective_from) next_from, date(next.effective_from,'-1 day') repaired_to
      FROM consultant_commission_profiles old
      JOIN consultants c ON c.id=old.consultant_id
      JOIN consultant_commission_profiles next ON next.id=(
        SELECT MAX(n.id) FROM consultant_commission_profiles n
        WHERE n.supersedes_profile_id=old.id AND n.consultant_id=old.consultant_id AND n.id>old.id
          AND (COALESCE(n.is_default,0)=1 OR n.profile_key='default:'||n.consultant_id))
      WHERE old.active=1 AND COALESCE(old.is_default,0)=0
        AND date(old.effective_from)<date(next.effective_from)
        AND date(old.effective_to) IN (date(next.effective_from,'-1 day'), MAX(date(old.effective_from),date(next.effective_from,'-2 days')))
      ORDER BY c.name, old.effective_from, old.id`).all() as any[];
    const waiting = this.db.prepare(`SELECT COUNT(DISTINCT b.id) FROM bills b JOIN bill_items bi ON bi.bill_id=b.id
      WHERE ${DatabaseCoreService.OWNER_SQL}=? AND UPPER(COALESCE(b.status,'')) NOT IN ('CANCELLED','CANCELED') AND COALESCE(b.due,0)<=0
        AND date(b.bill_date)>=? AND date(b.bill_date)<=? AND ${DatabaseCoreService.PENDING_COMMISSION_SQL}`).pluck();
    return rows.map(r => ({ ...r, waiting_bills: Number(waiting.get(r.consultant_id, r.effective_from, r.repaired_to)) }));
  }

  /** Makes the chosen profiles the default again for their own dates. No bill or commission amount is changed here. */
  repairDefaultProfiles(ids: any[] = []) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(Number));
    const chosen = this.listDefaultProfileRepairs().filter(r => wanted.has(Number(r.id)));
    if (!chosen.length) throw new Error('Select at least one profile to repair.');
    const upd = this.db.prepare('UPDATE consultant_commission_profiles SET is_default=1, effective_to=? WHERE id=?');
    this.db.transaction(() => {
      for (const r of chosen) upd.run(r.repaired_to, r.id);
      this.audit('commission.default.repair', JSON.stringify(chosen.map(r => ({ id: r.id, consultantId: r.consultant_id, was_to: r.effective_to, to: r.repaired_to }))));
    })();
    return { repaired: chosen.length };
  }

  /** Versioned commission config save (does not wipe history). */
  saveConsultantCommissionConfig(payload:any = {}) {
    this.ensureCommissionSchema();
    const consultantId = Number(payload.consultant_id || 0);
    if (!consultantId) throw new Error('Consultant is required.');
    const consultant = this.db.prepare('SELECT id FROM consultants WHERE id=?').get(consultantId) as any;
    if (!consultant) throw new Error('Consultant not found.');

    const tx = this.db.transaction(() => {
      const closeId = Number(payload.close_profile_id || 0);
      const newFrom = String(payload.effective_from || '').trim().slice(0, 10);
      if (closeId && newFrom) {
        const prev = this.db.prepare('SELECT * FROM consultant_commission_profiles WHERE id=? AND consultant_id=?').get(closeId, consultantId) as any;
        if (prev) {
          // Whole days in UTC, so the old profile ends the day before the new one starts in every time zone.
          const d = new Date(newFrom + 'T00:00:00Z');
          d.setUTCDate(d.getUTCDate() - 1);
          const dayBefore = d.toISOString().slice(0, 10);
          const from = String(prev.effective_from || '').slice(0, 10);
          const to = String(prev.effective_to || '').slice(0, 10);
          const closeTo = to && to < dayBefore ? to : dayBefore;
          // It stays the default for bills dated in its own period, unless the new one replaces that period entirely.
          const replaced = !!from && closeTo < from;
          this.db.prepare('UPDATE consultant_commission_profiles SET effective_to=?, is_default=? WHERE id=?')
            .run(replaced ? from : closeTo, !replaced && prev.is_default ? 1 : 0, closeId);
        }
      }

      const profileIdMap = new Map<any, number>();
      // Keep existing profiles in map for rule refs
      const existing = this.db.prepare('SELECT id, profile_name FROM consultant_commission_profiles WHERE consultant_id=?').all(consultantId) as any[];
      for (const p of existing) {
        profileIdMap.set(p.id, p.id);
        profileIdMap.set(String(p.id), p.id);
        profileIdMap.set(p.profile_name, p.id);
      }

      const insert = this.db.prepare(`INSERT INTO consultant_commission_profiles(
        consultant_id,profile_name,description,commission_type,commission_value,calculation_base,
        extra_deduction_type,extra_deduction_value,min_commission,max_commission,round_mode,discount_basis,
        fixed_apply_mode,effective_from,effective_to,status,active,is_default,commission_mode,profile_key,supersedes_profile_id,commission_technique,formula_expression
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

      for (const raw of (payload.new_profiles || [])) {
        const p = this.applyCommissionTechniqueToProfile(raw);
        if (!String(p.effective_from || '').trim()) throw new Error('Effective from date is required for commission profiles.');
        const name = this.normalizeName(p.profile_name || p.name || 'Commission Profile');
        const key = String(p.profile_key || (p.is_default ? `default:${consultantId}` : `exc:${name}`)).trim();
        const newId = Number(insert.run(
          consultantId, name, p.description || '',
          this.normalizeCommissionType(p.commission_type), +p.commission_value || 0,
          this.normalizeCalculationBase(p.calculation_base),
          this.normalizeDeductionType(p.extra_deduction_type), +p.extra_deduction_value || 0,
          Math.max(0,+p.min_commission||0), Math.max(0,+p.max_commission||0),
          this.normalizeCommissionRoundMode(p.round_mode), this.normalizeDiscountBasis(p.discount_basis),
          this.normalizeFixedApplyMode(p.fixed_apply_mode),
          String(p.effective_from).slice(0,10), p.effective_to ? String(p.effective_to).slice(0,10) : null,
          this.normalizeCommissionStatus(p.status), p.active === false ? 0 : 1, p.is_default ? 1 : 0,
          this.normalizeCommissionMode(p.commission_mode), key, p.supersedes_profile_id || closeId || null,
          this.normalizeCommissionTechnique(p.technique || p.commission_technique) || 'PERCENT_NET',
          String(p.formula_expression || '').trim() || null
        ).lastInsertRowid);
        profileIdMap.set(raw.temp_id || raw.id || name, newId);
        profileIdMap.set(String(raw.temp_id || raw.id || name), newId);
        if (p.is_default) {
          // Other defaults end the day before; only those starting on or after this one's first day are replaced entirely.
          const start = String(p.effective_from).slice(0,10);
          this.db.prepare(`UPDATE consultant_commission_profiles SET
              is_default=CASE WHEN COALESCE(effective_from,'')<? THEN 1 ELSE 0 END,
              effective_to=CASE WHEN COALESCE(effective_from,'')<? THEN date(?,'-1 day') ELSE effective_to END
            WHERE consultant_id=? AND id<>? AND COALESCE(is_default,0)=1 AND (effective_to IS NULL OR effective_to='' OR effective_to>=?)`)
            .run(start, start, start, consultantId, newId, start);
          this.db.prepare('UPDATE consultants SET default_commission_profile_id=?, default_commission_type=?, default_commission_value=? WHERE id=?')
            .run(newId, this.normalizeCommissionType(p.commission_type), +p.commission_value || 0, consultantId);
        }
      }

      if (Array.isArray(payload.commission_rules)) {
        const incoming = payload.commission_rules
          .map((r: any) => ({
            item_type: String(r.item_type || '').toUpperCase(),
            item_id: Number(r.item_id || 0),
            action: String(r.action || 'USE_PROFILE').toUpperCase() === 'NO_COMMISSION' ? 'NO_COMMISSION' : 'USE_PROFILE',
            profileRef: r.commission_profile_id || r.profile_temp_id || r.commission_profile_name,
            isReplace: !!r._is_replace
          }))
          .filter((r: any) => (r.item_type === 'TEST' || r.item_type === 'PROFILE') && r.item_id);
        const seen = new Set<string>();
        const existingRules = this.db.prepare('SELECT item_type,item_id FROM consultant_commission_rules WHERE consultant_id=?').all(consultantId) as any[];
        const existingKeys = new Set(existingRules.map((r: any) => `${String(r.item_type).toUpperCase()}:${Number(r.item_id)}`));
        for (const r of incoming) {
          const key = `${r.item_type}:${r.item_id}`;
          if (seen.has(key)) throw new Error('Each item can have only one commission plan for this consultant.');
          seen.add(key);
          const groupPlan = this.findConsultantGroupPlanForItem(consultantId, r.item_type, r.item_id);
          if (groupPlan) {
            throw new Error(`Item already belongs to group plan "${groupPlan.group_name}". Remove it from that group before adding an exception.`);
          }
          if (r.isReplace && existingKeys.has(key)) {
            throw new Error('Remove the existing exception first before applying a new commission plan for this item.');
          }
        }
        // Commission set for single tests stays when the profile assignments are saved.
        const customs = (this.db.prepare('SELECT * FROM consultant_commission_rules WHERE consultant_id=? AND custom_value IS NOT NULL').all(consultantId) as any[])
          .filter(o => !incoming.some((r: any) => r.action === 'NO_COMMISSION' && r.item_type === String(o.item_type).toUpperCase() && r.item_id === Number(o.item_id)));
        const before = new Map((this.db.prepare('SELECT item_type,item_id,commission_profile_id FROM consultant_commission_rules WHERE consultant_id=? AND commission_profile_id IS NOT NULL ORDER BY id').all(consultantId) as any[])
          .map(o => [`${String(o.item_type).toUpperCase()}:${Number(o.item_id)}`, Number(o.commission_profile_id)]));
        const startOf = this.db.prepare("SELECT substr(COALESCE(effective_from,''),1,10) FROM consultant_commission_profiles WHERE id=?").pluck();
        const remember = this.db.prepare('INSERT INTO commission_rule_history(consultant_id,item_type,item_id,commission_profile_id,used_until) VALUES(?,?,?,?,?)');
        this.db.prepare('DELETE FROM consultant_commission_rules WHERE consultant_id=?').run(consultantId);
        const ruleInsert = this.db.prepare('INSERT INTO consultant_commission_rules(consultant_id,item_type,item_id,action,commission_profile_id) VALUES(?,?,?,?,?)');
        for (const r of incoming) {
          const commissionProfileId = r.action === 'NO_COMMISSION'
            ? null
            : (profileIdMap.get(r.profileRef) || profileIdMap.get(String(r.profileRef)) || Number(r.profileRef) || null);
          ruleInsert.run(consultantId, r.item_type, r.item_id, r.action, commissionProfileId);
          const was = before.get(`${r.item_type}:${r.item_id}`), start = commissionProfileId ? String(startOf.get(commissionProfileId) || '') : '';
          if (was && start && was !== commissionProfileId) remember.run(consultantId, r.item_type, r.item_id, was, start);
        }
        if (customs.length) this.replaceItemCommissions(consultantId, customs.map(o => ({ item_type: o.item_type, item_id: o.item_id, type: o.custom_type, value: o.custom_value })));
      }

      const removeIds = [...new Set((payload.remove_profile_ids || []).map((x: any) => Number(x)).filter((id: number) => id > 0))];
      if (removeIds.length) {
        const owned = this.db.prepare('SELECT id, profile_name FROM consultant_commission_profiles WHERE id=? AND consultant_id=?');
        const stillUsed = this.db.prepare('SELECT COUNT(*) c FROM consultant_commission_rules WHERE consultant_id=? AND commission_profile_id=?');
        const del = this.db.prepare('DELETE FROM consultant_commission_profiles WHERE id=? AND consultant_id=?');
        for (const id of removeIds) {
          const row = owned.get(id, consultantId) as any;
          if (!row) continue;
          const used = Number((stillUsed.get(consultantId, id) as any)?.c || 0);
          if (used) throw new Error(`“${row.profile_name}” is still assigned to items. Clear those assignments before deleting it.`);
          // A replaced profile still pays bills dated before its replacement, so it is only hidden.
          if (this.db.prepare('SELECT 1 FROM commission_rule_history WHERE commission_profile_id=? LIMIT 1').get(id)) this.db.prepare('UPDATE consultant_commission_profiles SET active=0 WHERE id=?').run(id);
          else del.run(id, consultantId);
        }
        this.db.prepare(`UPDATE consultants SET default_commission_profile_id=NULL
          WHERE id=? AND default_commission_profile_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM consultant_commission_profiles p
            WHERE p.id=consultants.default_commission_profile_id AND p.consultant_id=consultants.id
          )`).run(consultantId);
      }
    });
    tx();
    this.audit('commission.config.save', JSON.stringify({ consultantId }));
    return this.getConsultant(consultantId);
  }


  /** One log row. With app login on it also carries the user; edit history rows add the record and its changes. */
  audit(action:string, details='', extra: { actor?: Actor; entityType?: string; entityId?: number; entityLabel?: string; changes?: any[] } = {}) {
    const actor = extra.actor || currentActor() || (this.isLoginEnabled() ? { id: null, name: 'System' } : null);
    const tracked = !!extra.entityType || action.startsWith('auth.');
    this.db.prepare('INSERT INTO audit_logs(action,details,created_at,user_id,user_name,entity_type,entity_id,entity_label,changes_json) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(action, details, tracked ? this.realIstTimestamp() : this.nowIst(), actor?.id ?? null, actor?.name ?? null,
        extra.entityType ?? null, extra.entityId ?? null, extra.entityLabel ?? null, extra.changes?.length ? JSON.stringify(extra.changes) : null);
  }
  protected nextConfiguredNo(kind:string, table:string, col:string) {
    this.ensureNumberSequence(kind, table, col);
    const prefix = this.getSetting(`${kind}.prefix`, kind === 'invoice' ? 'B' : kind === 'patient' ? 'P' : 'R');
    const suffix = this.getSetting(`${kind}.suffix`, '');
    const padding = Math.max(1, Number(this.getSetting(`${kind}.padding`, '6')) || 6);
    let next = (this.db.prepare('SELECT next_number FROM number_sequences WHERE kind=?').get(kind) as any)?.next_number || 1;
    for (let attempt = 0; attempt < 100000; attempt++) {
      const candidate = `${prefix}${String(next).padStart(padding,'0')}${suffix}`;
      this.db.prepare('UPDATE number_sequences SET next_number=?,updated_at=? WHERE kind=?').run(next + 1, this.nowIst(), kind);
      const exists = (this.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${col}=?`).get(candidate) as any).c > 0;
      if (!exists) return candidate;
      next++;
    }
    throw new Error(`Unable to generate unique ${kind} number. Please check numbering settings.`);
  }


}
