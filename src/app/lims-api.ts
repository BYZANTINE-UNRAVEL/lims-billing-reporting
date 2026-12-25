/** Optional app login: the signed-in user, as the main process reports it. */
export interface AuthUser {
  id: number; username: string; display_name: string; mobile: string; is_admin: boolean;
  role_id: number | null; role_name: string; active: boolean; permissions: string[]; tabs: string[];
  last_login_at?: string; paused?: boolean;
}
export interface AuthStatus { enabled: boolean; user: AuthUser | null; has_admin: boolean; org_name: string; backup_on_close: boolean; }
export interface AuthRole { id: number; name: string; description: string; permissions: string[]; users: number; }
export interface RoleCatalog { catalog: Array<{ label: string; features: Array<{ key: string; label: string; actions: Array<{ key: string; label: string }> }> }>; roles: AuthRole[]; }
export interface RecordStamp { created_by_name?: string; created_at?: string; updated_by_name?: string; updated_at?: string; }
export interface HistoryRow {
  id: number; at: string; user: string; what: string; text: string; type: string; type_label: string; entity_id: number; label: string;
  changes: Array<{ f: string; a?: string; b?: string; t?: string }>;
}

export interface LimsApi {
  licenceStatus(): Promise<LicenceStatus>;
  licenceActivate(text: string): Promise<LicenceStatus>;
  licenceLoadFile(): Promise<LicenceStatus | null>;
  dataStatus(): Promise<DataStatus>;
  dataPrepare(): Promise<{ code: string }>;
  dataEncrypt(confirm: string): Promise<{ tables: number; rows: number; plain_backup: string; plain_backups: number; backup_dir: string }>;
  dataNewCode(confirm: string): Promise<DataStatus>;
  dataUnlockCode(code: string): Promise<DataStatus>;
  dataUnlockFile(): Promise<DataStatus | null>;
  dataSaveCode(code: string): Promise<{ path: string } | null>;
  dataShowRecoveryFile(): Promise<boolean>;
  authStatus(): Promise<AuthStatus>;
  authLogin(payload: { username: string; password: string }): Promise<AuthUser>;
  authLogout(): Promise<any>;
  authEnable(payload: any): Promise<{ user: AuthUser; recovery_code: string }>;
  authDisable(payload: { password: string }): Promise<any>;
  authRecover(payload: { username: string; code: string; new_password: string }): Promise<{ recovery_code: string }>;
  authNewRecoveryCode(payload: { password: string }): Promise<{ recovery_code: string }>;
  authChangePassword(payload: { current_password: string; new_password: string }): Promise<any>;
  authUsers(): Promise<AuthUser[]>;
  authSaveUser(payload: any): Promise<AuthUser[]>;
  authResetPassword(payload: { id: number; new_password: string }): Promise<any>;
  authRoles(): Promise<RoleCatalog>;
  authSaveRole(payload: any): Promise<RoleCatalog>;
  authDeleteRole(id: number): Promise<RoleCatalog>;
  /** The main process ended the session (user switched off, backup restored). */
  onAuthChanged(callback: (message: string) => void): () => void;
  onLicenceChanged?(callback: () => void): () => void;
  onHistoryChanged(callback: (refs: Array<{ type: string; id: number }>) => void): () => void;
  historyStamps(type: string, ids: number[]): Promise<Record<number, RecordStamp>>;
  historyList(type: string, id: number): Promise<HistoryRow[]>;
  historyActivity(filters?: any): Promise<{ rows: HistoryRow[]; total: number; page: number; pageSize: number }>;
  dashboard(): Promise<any>;
  getSettings(): Promise<Record<string, string>>;
  saveSettings(settings: Record<string, any>): Promise<Record<string, string>>;
  getSetting?(key: string, fallback?: string): Promise<string>;
  setSetting?(key: string, value: string): Promise<any>;
  chooseReportBackgroundImage?(): Promise<{path: string} | null>;
  listDepartments(activeOnly?: boolean): Promise<any[]>;
  saveDepartment(item: any): Promise<any[]>;
  deleteDepartment?(id: number): Promise<any[]>;
  reorderDepartments?(items: any[]): Promise<any[]>;
  listUnits(): Promise<any[]>;
  saveUnit(item: any): Promise<any[]>;
  listTests(activeOnly?: boolean): Promise<any[]>;
  searchMastersTests?(filters?: {
    q?: string; search?: string; state?: string; status?: string; departmentId?: number | string;
    page?: number; pageSize?: number;
  }): Promise<{ rows: any[]; total: number; page: number; pageSize: number; counts?: any }>;
  getTest?(id: number): Promise<any | null>;
  searchBillingCatalog?(filters?: { q?: string; search?: string; limit?: number; recentKeys?: string[] }): Promise<any[]>;
  getBillingCatalogItem?(type: string, id: number): Promise<any | null>;
  saveTest(item: any): Promise<any[]>;
  deleteTest?(id: number): Promise<any[]>;
  setTestField?(x: { id: number; price?: number; active?: boolean }): Promise<any>;
  setProfileField?(x: { id: number; price?: number; active?: boolean }): Promise<any>;
  reorderTests?(items: any[]): Promise<any>;
  listSpecimens(): Promise<any[]>;
  saveSpecimen(item: any): Promise<any[]>;
  listMethods(): Promise<any[]>;
  listProfiles(activeOnly?: boolean): Promise<any[]>;
  searchMastersProfiles?(filters?: {
    q?: string; search?: string; state?: string; status?: string; page?: number; pageSize?: number;
  }): Promise<{ rows: any[]; total: number; page: number; pageSize: number; counts?: any }>;
  getProfile?(id: number): Promise<any | null>;
  saveProfile(item: any): Promise<any[]>;
  reorderProfiles?(items: any[]): Promise<any>;
  deleteProfile?(id: number): Promise<any[]>;
  listHistoryChartGroups?(activeOnly?: boolean): Promise<any[]>;
  getHistoryChartGroup?(id: number): Promise<any | null>;
  findHistoryChartGroupForTest?(testId: number): Promise<any | null>;
  saveHistoryChartGroup?(item: any): Promise<any>;
  deleteHistoryChartGroup?(id: number): Promise<{ deleted: boolean; id: number }>;
  setHistoryChartGroupActive?(id: number, active: boolean): Promise<any>;
  listEquipment?(activeOnly?: boolean): Promise<any[]>;
  saveEquipment?(item: any): Promise<any[]>;
  deleteEquipment?(id: number): Promise<any[]>;
  listConsultants(): Promise<any[]>;
  searchConsultants?(filters?: {
    q?: string; search?: string; activeOnly?: boolean | number | string;
    status?: string; page?: number; pageSize?: number; limit?: number; kind?: string; hospital_id?: number;
  }): Promise<{ rows: any[]; total: number; page: number; pageSize: number }>;
  getConsultant?(id: number): Promise<any | null>;
  saveConsultant(item: any): Promise<any[]>;
  deleteConsultant?(id: number): Promise<{action: string; consultants: any[]}>;
  calculateCommission?(payload: any): Promise<any>;
  saveConsultantCommissionConfig?(payload: any): Promise<any>;
  listConsultantItemRates?(consultantId: number): Promise<any[]>;
  saveConsultantItemRates?(payload: any): Promise<any[]>;
  listCommissions?(filters?: any): Promise<{rows:any[]; totals:any; total?: number; page?: number; pageSize?: number}>;
  listDefaultProfileRepairs?(): Promise<any[]>;
  repairDefaultProfiles?(ids: number[]): Promise<{ repaired: number; backup: string }>;
  listCommissionStatement?(filters?: any): Promise<{bills:any[]; added?: {bills:number; amount:number} | null; totals:any; period?: any; total?: number; page?: number; pageSize?: number}>;
  commissionStatementPeriodInfo?(filters?: any): Promise<any>;
  resetCommissionStatementPeriod?(filters?: any): Promise<any>;
  applyCommissionOverrides?(payload: any): Promise<{updated:number}>;
  settleCommissionStatement?(payload: any): Promise<{settlementId:number; settlementNo:string; amount:number}>;
  updateCommissionStatus?(payload: any): Promise<any>;
  settleCommissions?(payload: any): Promise<any>;
  listCommissionSettlements?(filters?: any): Promise<any[]>;
  voidCommissionSettlement?(id: number, payload: any): Promise<any>;
  getCommissionSettlement?(id: number): Promise<any>;
  commissionStatementExcel?(payload?: any): Promise<string>;
  commissionStatementPdf?(payload?: any): Promise<string>;
  commissionSettlementPdf?(id: number, open?: boolean): Promise<string>;
  commissionSettlementExcel?(id: number, open?: boolean): Promise<string>;
  listCommissionGroups?(): Promise<any[]>;
  saveCommissionGroup?(payload:any): Promise<any>;
  deleteCommissionGroup?(id:number): Promise<any[]>;
  validateCommissionFormula?(payload:any): Promise<any>;
  listConsultantCommissionGroups?(consultantId:number): Promise<any[]>;
  saveConsultantCommissionGroups?(payload:any): Promise<any[]>;
  operationsDashboard?(): Promise<any>;
  listVendors?(): Promise<any[]>;
  saveVendor?(item: any): Promise<any[]>;
  listInventoryItems?(): Promise<any[]>;
  listOperationUnits?(): Promise<any[]>;
  listOperationBrands?(): Promise<any[]>;
  listOperationHsns?(): Promise<any[]>;
  listInventoryItemVersions?(itemId: number): Promise<any[]>;
  listInventoryBatches?(itemId: number): Promise<any[]>;
  saveInventoryItem?(item: any): Promise<any[]>;
  savePurchase?(payload: any): Promise<any>;
  listPurchases?(filters?: any): Promise<any[]>;
  listPurchaseItemHistory?(itemId: number): Promise<any[]>;
  listReagentConsumption?(testId?: number): Promise<any[]>;
  saveReagentConsumption?(item: any): Promise<any[]>;
  deleteReagentConsumption?(id: number): Promise<any[]>;
  saveExpense?(item: any): Promise<any[]>;
  listExpenses?(filters?: any): Promise<any[]>;
  savePayment?(item: any): Promise<any[]>;
  listPayments?(filters?: any): Promise<any[]>;
  listOutsourceVendors?(): Promise<any[]>;
  saveOutsourceVendor?(item: any): Promise<any[]>;
  listOutsourceRates?(): Promise<any[]>;
  saveOutsourceRate?(item: any): Promise<any[]>;
  saveOutsourceCase?(item: any): Promise<any[]>;
  listOutsourceCases?(filters?: any): Promise<any[]>;

  listCollectionPending?(): Promise<any[]>;
  listAcceptedCollectionPending?(): Promise<any[]>;
  acceptCollectionRequest?(billId: number): Promise<any>;
  cancelAcceptedCollectionRequest?(billId: number): Promise<any>;
  getCollectionBill?(billId: number): Promise<any>;
  saveCollection?(payload: any): Promise<any>;
  listCollections?(filters?: any): Promise<any[]>;
  listCollectionLogs?(filters?: any): Promise<any[]>;
  updateCollectionDispatchStatus?(collectionId: number, status: string): Promise<any>;
  receiveOutsourceVendorResult?(collectionId: number, payload: any): Promise<any>;
  rejectCollection?(collectionId: number, reason: string): Promise<any>;
  deleteRejectedCollection?(collectionId: number): Promise<any>;
  recollectCollection?(collectionId: number): Promise<any>;
  reopenApprovedReportFromCollection?(ref: any, reason: string): Promise<any>;
  listPatients(q?: string | { q?: string; searchField?: string }): Promise<any[]>;
  searchPatients?(filters?: {
    q?: string; search?: string; searchField?: string; search_field?: string;
    page?: number; pageSize?: number; limit?: number;
  }): Promise<{ rows: any[]; total: number; page: number; pageSize: number }>;
  savePatient(item: any): Promise<number>;
  patientHistory(id: number): Promise<any>;
  previewUnusedPatients?(): Promise<{ count: number; totalPatients: number; sample: any[] }>;
  dropUnusedPatients?(): Promise<{ ok: boolean; deleted: number; totalPatients: number }>;
  createBill(payload: any): Promise<any>;
  updateBill(payload: any): Promise<any>;
  listBills(filters?: any): Promise<any[]>;
  analytics?(filters?: any): Promise<any>;
  analyticsDetails?(filters?: any): Promise<{ rows: any[]; total?: number; page?: number; pageSize?: number; aggregate?: string }>;
  analyticsPdfOpen?(payload: any): Promise<string>;
  analyticsXlsxOpen?(payload: any): Promise<string | { file: string; cancelled: boolean }>;
  analyticsXlsxExportAll?(payload: any): Promise<{ file: string; cancelled: boolean; total: number; exported: number }>;
  onAnalyticsExportProgress?(callback: (progress: { fetched: number; total: number; message: string }) => void): () => void;
  getBill(id: number): Promise<any>;
  cancelBill?(billId: number, payload: any): Promise<any>;
  deleteBill?(billId: number): Promise<any>;
  addReceipt(billId: number, amount: number, mode: string): Promise<string>;
  deleteReceipt?(billId: number, receiptId: number): Promise<any>;
  listReports(statusOrFilters?: any, filters?: {
    status?: string; from?: string; to?: string; page?: number; pageSize?: number; all?: boolean;
    search?: string; searchField?: string; searchExact?: boolean; view?: string;
  }): Promise<{ rows: any[]; total: number; page: number; pageSize: number; counts?: Record<string, number> } | any[]>;
  listReportLogs?(filters?: any): Promise<any[]>;
  getReport(id: number): Promise<any>;
  saveReport(payload: any): Promise<any>;
  removePendingReport?(reportId: number, payload?: any): Promise<any>;
  rejectReport?(reportId: number, payload: any): Promise<any>;
  reopenApprovedReportForCorrection?(reportId: number, payload: any): Promise<any>;
  requestReportRecheck?(payload: any): Promise<any>;
  revertReportRecheck?(payload: any): Promise<any>;
  quickCancelReport?(reportId: number, reason?: string): Promise<any>;
  quickDeleteReport?(reportId: number, reason?: string): Promise<any>;
  reportPdf(id: number, withBackground?: boolean): Promise<string>;
  reportPdfData?(id: number, withBackground?: boolean): Promise<{file: string; dataUrl: string}>;
  reportExcel(id: number): Promise<string>;
  printReport(id: number, withBackground?: boolean): Promise<string>;
  onReportProgress?(callback: (progress:any) => void): () => void;
  approvedReportPdfExport?(id: number, options?: any): Promise<string>;
  approvedReportPrint?(id: number, options?: any): Promise<string>;
  approvedReportEmail?(id: number, options?: any): Promise<any>;
  emailComposeDefaults?(id: number): Promise<any>;
  emailTest?(payload?: any): Promise<{ ok: boolean; to: string }>;
  approvedReportWhatsapp?(id: number, options?: any): Promise<any>;
  openWhatsAppContact?(mobile: string, options?: { file?: string; filePath?: string }): Promise<{ ok: boolean; mobile: string; clipboardCopied?: boolean; clipboardMode?: string }>;
  billWhatsApp?(billId: number, options?: any): Promise<any>;
  copyFileToClipboard?(filePath: string): Promise<{ ok: boolean; mode: string; error?: string }>;
  onWhatsAppHandoffProgress?(callback: (progress: any) => void): () => void;
  approvedReportSms?(id: number, options?: any): Promise<any>;
  reportItemHistory?(patientId: number, testId: number, currentReportId?: number, limit?: number, reportSource?: string): Promise<any[]>;
  reportItemsLastPrevious?(patientId: number, testIds: number[], currentReportId?: number, reportSource?: string): Promise<any[]>;
  setReportItemHistoryOnReport?(payload: { reportId?: number; itemId: number; config?: any; history_on_report_json?: any }): Promise<any>;
  setReportHistoryPagesOnReport?(payload: { reportId?: number; id?: number; enabled?: boolean | number; history_pages_on_report?: boolean | number }): Promise<any>;
  setReportHistoryChartLinks?(payload: { reportId?: number; id?: number; history_chart_links_json?: any; enabledGroupIds?: number[]; groupIds?: number[] }): Promise<any>;
  billPdf(billId: number, includeReceipts?: boolean): Promise<string>;
  receiptPdf(billId: number, receiptId?: number): Promise<string>;
  billsRegister(filters?: any): Promise<any>;
  billsRegisterExport(filters: any, format: 'pdf' | 'excel' | 'csv' | 'consolidated'): Promise<string>;
  billsPdf(billIds: number[], includeReceipts?: boolean): Promise<string>;
  createBackup(reason?: string): Promise<any>;
  listBackups(): Promise<any[]>;
  /** Opens a file picker and copies the chosen database into the backup folder; null when cancelled. */
  importBackup(): Promise<any | null>;
  validateBackup(filePath: string): Promise<any>;
  restoreBackup(filePath: string, unlock?: { code?: string; unlockFile?: boolean }): Promise<any>;
  /** testFolderOnly: refuse unless the app runs on a temporary test folder (automated tests). */
  resetWorkflowData?(opts?: { testFolderOnly?: boolean }): Promise<any>;
  getDataDir(): Promise<string>;
  getReportsDir(): Promise<string>;
  chooseDirectory?(title?: string): Promise<{path: string} | null>;
  setDataDir?(dir: string): Promise<{dataDir: string; restartRequired: boolean; copied?: boolean; usedExisting?: boolean; message?: string}>;
  openPath(path: string): Promise<string>;
  analyzerApiStatus?(): Promise<any>;
  restartAnalyzerApi?(): Promise<any>;
  setDirty?(dirty: boolean): Promise<boolean>;
  onCloseRequest?(callback: () => void): () => void;
  onAlreadyRunning?(callback: (payload?: { title?: string; message?: string; details?: string }) => void): () => void;
  onShutdownProgress?(callback: (progress: any) => void): () => void;
  prepareShutdown?(): Promise<any>;
  closeDecision?(allowClose: boolean): Promise<void>;
}

declare global {
  interface Window { limsApi: LimsApi; }
}

export interface DataStatus {
  state: 'plain' | 'encrypted' | 'locked'; key_id: string; machine_id: string; has_recovery_code: boolean; vendor_recovery: boolean;
  data_dir: string; recovery_file: string; backup_dir: string; plain_backups: number;
}

export interface LicenceStatus {
  state: 'unlicensed' | 'active' | 'grace' | 'view_only'; machine_id: string; lab: string; edition: string; issued: string;
  expiry: string | null; days_left: number | null; grace_days_left: number | null; warning: string; problem: string;
}
