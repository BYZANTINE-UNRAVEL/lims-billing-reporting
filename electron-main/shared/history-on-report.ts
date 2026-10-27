/**
 * Shared pure helpers for history-on-PDF + chart-link selections.
 * Used by Electron PDF/DB and Angular Report Typing (single source of truth).
 *
 * Default visit/history mode when omitted: CURRENT (this visit) — matches UI product default.
 */

export const MAX_HISTORY_ON_REPORT_TESTS = 50;

export type HistoryOnReportConfig = {
  enabled: boolean;
  displayMode: 'CHART' | 'TABLE';
  /** CURRENT = this visit/sample only (no prior visits). */
  mode: 'COUNT' | 'MONTHS' | 'CURRENT';
  count: number;
  months: number;
  selectedReportIds?: number[];
};

export type HistoryChartLinkSelection = {
  id: number;
  visitScope: 'HISTORY' | 'CURRENT';
};

/** Alias used by Angular util / drafts (selectedReportIds always present when enabled). */
export type HistoryOnReportParsed = HistoryOnReportConfig & { selectedReportIds: number[] };

export function parseHistoryOnReportConfig(raw: any): HistoryOnReportParsed | null {
  if (raw == null || raw === '') return null;
  let obj: any = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    try { obj = JSON.parse(text); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object') return null;
  const enabled = obj.enabled === true || obj.enabled === 1 || obj.enabled === '1';
  if (!enabled) return null;
  const displayMode = String(obj.displayMode || obj.display_mode || 'CHART').toUpperCase() === 'TABLE' ? 'TABLE' : 'CHART';
  // Locked default: CURRENT (this visit) when mode omitted — matches Report Typing drafts.
  const modeRaw = String(obj.mode || 'CURRENT').toUpperCase();
  const mode: 'COUNT' | 'MONTHS' | 'CURRENT' =
    modeRaw === 'CURRENT' || modeRaw === 'THIS_VISIT' || modeRaw === 'SAMPLE'
      ? 'CURRENT'
      : (modeRaw === 'MONTHS' ? 'MONTHS' : 'COUNT');
  let count = Math.round(+obj.count || 5);
  if (!Number.isFinite(count) || count < 1) count = 5;
  count = Math.min(10, Math.max(1, count));
  let months = Math.round(+obj.months || 6);
  if (![3, 6, 12].includes(months)) months = 6;
  const selectedReportIds = Array.isArray(obj.selectedReportIds)
    ? obj.selectedReportIds.map((x: any) => +x || 0).filter((x: number) => x !== 0).slice(0, 10)
    : [];
  return { enabled: true, displayMode, mode, count, months, selectedReportIds };
}

/** Electron-facing name (same parser). */
export function parseHistoryOnReportJson(raw: any): HistoryOnReportConfig | null {
  return parseHistoryOnReportConfig(raw);
}

export function serializeHistoryOnReportJson(cfg: HistoryOnReportConfig | null | undefined): string {
  if (!cfg?.enabled) return '';
  return JSON.stringify({
    enabled: true,
    displayMode: cfg.displayMode === 'TABLE' ? 'TABLE' : 'CHART',
    mode: cfg.mode === 'CURRENT' ? 'CURRENT' : (cfg.mode === 'MONTHS' ? 'MONTHS' : 'COUNT'),
    count: Math.min(10, Math.max(1, +cfg.count || 5)),
    months: [3, 6, 12].includes(+cfg.months) ? +cfg.months : 6,
    selectedReportIds: Array.isArray(cfg.selectedReportIds)
      ? cfg.selectedReportIds.map((x) => +x || 0).filter((x) => x !== 0).slice(0, 10)
      : undefined
  });
}

export function parseHistoryChartLinkSelections(raw: any): HistoryChartLinkSelection[] {
  if (raw == null || raw === '') return [];
  let obj: any = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try { obj = JSON.parse(text); } catch { return []; }
  }
  const list = Array.isArray(obj)
    ? obj
    : (Array.isArray(obj?.enabledGroupIds) ? obj.enabledGroupIds
      : (Array.isArray(obj?.groupIds) ? obj.groupIds
        : (Array.isArray(obj?.links) ? obj.links : [])));
  const seen = new Set<number>();
  const out: HistoryChartLinkSelection[] = [];
  for (const x of list) {
    const id = typeof x === 'object' && x != null ? (+x.id || +x.groupId || 0) : (+x || 0);
    if (id <= 0 || seen.has(id)) continue;
    seen.add(id);
    const scopeRaw = typeof x === 'object' && x != null
      ? String(x.visitScope || x.scope || x.mode || '').toUpperCase()
      : '';
    // Default: this visit only (user can switch to previous visits).
    const visitScope: 'HISTORY' | 'CURRENT' =
      scopeRaw === 'HISTORY' || scopeRaw === 'PREVIOUS' || scopeRaw === 'COUNT' || scopeRaw === 'MONTHS'
        ? 'HISTORY'
        : 'CURRENT';
    out.push({ id, visitScope });
    if (out.length >= 50) break;
  }
  return out;
}

export function parseHistoryChartLinkIds(raw: any): number[] {
  return parseHistoryChartLinkSelections(raw).map((x) => x.id);
}

export function normalizeHistoryChartLinksJson(raw: any): string {
  return JSON.stringify(parseHistoryChartLinkSelections(raw));
}
