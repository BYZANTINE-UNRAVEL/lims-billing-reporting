/**
 * History-on-report PDF helpers (charts/SVG + re-exports of shared parsers).
 * Pure parse/serialize live in shared/history-on-report.ts.
 */

export {
  MAX_HISTORY_ON_REPORT_TESTS,
  type HistoryOnReportConfig,
  parseHistoryOnReportJson,
  serializeHistoryOnReportJson,
  parseHistoryChartLinkSelections,
  parseHistoryChartLinkIds,
  normalizeHistoryChartLinksJson
} from '../shared/history-on-report';

import type { HistoryOnReportConfig } from '../shared/history-on-report';

export type HistoryChartPoint = {
  label: string;
  value: number;
  raw: string;
  isCurrent?: boolean;
};

export type HistoryChartSeries = {
  id: string;
  label: string;
  color: string;
  points: HistoryChartPoint[];
};

const SERIES_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2'];

export function historySeriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

/**
 * Same rules as billing parseResultNumeric:
 * plain N / &lt;N / &gt;N → number + mode. Anything else → null.
 */
export function parseHistoryNumeric(value: any): { mode: 'EQ' | 'LT' | 'GT'; n: number } | null {
  const raw = String(value ?? '').replace(/,/g, '').trim();
  if (!raw) return null;
  const ineq = raw.match(/^([<>])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
  if (ineq) {
    const n = Number(ineq[2]);
    if (!Number.isFinite(n)) return null;
    return { mode: ineq[1] === '<' ? 'LT' : 'GT', n };
  }
  const eq = raw.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
  if (eq) {
    const n = Number(eq[1]);
    if (!Number.isFinite(n)) return null;
    return { mode: 'EQ', n };
  }
  return null;
}

/** Stripped threshold number (for stats). */
export function parseNumericResult(value: any): number | null {
  return parseHistoryNumeric(value)?.n ?? null;
}

/**
 * Plot position: &lt;N just below N, &gt;N just above N, plain N exact.
 * Step ~1.5% of |n| (min 0.05) so the marker clearly sits off the threshold.
 */
export function plotNumericResult(value: any): number | null {
  const parsed = parseHistoryNumeric(value);
  if (!parsed) return null;
  if (parsed.mode === 'EQ') return parsed.n;
  const step = Math.max(Math.abs(parsed.n) * 0.015, 0.05);
  return parsed.mode === 'LT' ? parsed.n - step : parsed.n + step;
}

export function filterHistoryRowsForReport(rows: any[], cfg: HistoryOnReportConfig, currentReportId = 0): any[] {
  // This visit / sample only — no prior visits on the PDF page.
  if (cfg?.mode === 'CURRENT') return [];
  const list = Array.isArray(rows) ? [...rows] : [];
  const filtered = list.filter((row: any) => {
    if (!currentReportId) return true;
    return Math.abs(+row?.report_id || 0) !== Math.abs(currentReportId);
  });
  let next = filtered;
  if (cfg.selectedReportIds?.length) {
    const want = new Set(cfg.selectedReportIds.map((x) => Math.abs(+x || 0)));
    next = filtered.filter((row: any) => want.has(Math.abs(+row?.report_id || 0)));
  } else if (cfg.mode === 'MONTHS') {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - (cfg.months || 6));
    const cutMs = cutoff.getTime();
    next = filtered.filter((row: any) => {
      const raw = String(row?.bill_date || row?.created_at || '').trim();
      if (!raw) return true;
      const d = new Date(raw.includes('T') || raw.includes(' ') ? raw : raw + 'T00:00:00');
      if (Number.isNaN(d.getTime())) return true;
      return d.getTime() >= cutMs;
    });
  }
  // History API returns newest-first; keep that order, then cap.
  const cap = cfg.mode === 'COUNT' ? (cfg.count || 5) : 10;
  return next.slice(0, Math.min(10, Math.max(1, cap)));
}

export function historyStats(values: number[]): { min: number; max: number; avg: number; delta: number | null } | null {
  if (!values.length) return null;
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const avg = sum / values.length;
  const delta = values.length >= 2 ? values[values.length - 1] - values[values.length - 2] : null;
  return { min, max, avg, delta };
}

function shortDateLabel(value: any): string {
  const raw = String(value || '').trim();
  if (!raw) return '—';
  const d = new Date(raw.includes('T') || raw.includes(' ') ? raw : raw + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

export function buildHistoryChartPoints(priorRows: any[], currentItem: any): HistoryChartPoint[] {
  // priorRows are newest-first; chart left→right oldest→newest, then current.
  const chronological = [...priorRows].reverse();
  const points: HistoryChartPoint[] = [];
  for (const row of chronological) {
    const n = plotNumericResult(row?.result_value);
    if (n == null) continue;
    points.push({
      label: shortDateLabel(row?.bill_date || row?.created_at),
      value: n,
      raw: String(row?.result_value ?? '').trim(),
      isCurrent: false
    });
  }
  const curr = plotNumericResult(currentItem?.result_value);
  if (curr != null) {
    points.push({
      label: 'Current',
      value: curr,
      raw: String(currentItem?.result_value ?? '').trim(),
      isCurrent: true
    });
  }
  return points;
}

/** Align multiple test series onto shared visit slots (by bill_date then report_id). */
export function buildAlignedHistorySeries(
  members: Array<{ id: string; label: string; priorRows: any[]; currentItem: any }>
): { labels: string[]; series: HistoryChartSeries[] } {
  type SlotKey = string;
  const slotMeta = new Map<SlotKey, { label: string; sort: string }>();
  const markSlot = (row: any, isCurrent = false) => {
    if (isCurrent) {
      const key = 'CURRENT';
      if (!slotMeta.has(key)) slotMeta.set(key, { label: 'Current', sort: '9999-99-99|CURRENT' });
      return key;
    }
    const billDate = String(row?.bill_date || row?.created_at || '').slice(0, 10);
    const reportId = Math.abs(+row?.report_id || 0);
    const key = `${billDate}|${reportId || billDate}`;
    if (!slotMeta.has(key)) {
      slotMeta.set(key, {
        label: shortDateLabel(row?.bill_date || row?.created_at),
        sort: `${billDate}|${String(reportId).padStart(10, '0')}`
      });
    }
    return key;
  };

  const seriesMaps: Array<{ id: string; label: string; color: string; values: Map<SlotKey, HistoryChartPoint> }> = [];
  members.forEach((m, idx) => {
    const values = new Map<SlotKey, HistoryChartPoint>();
    const chronological = [...(m.priorRows || [])].reverse();
    for (const row of chronological) {
      const n = plotNumericResult(row?.result_value);
      if (n == null) continue;
      const key = markSlot(row, false);
      values.set(key, {
        label: shortDateLabel(row?.bill_date || row?.created_at),
        value: n,
        raw: String(row?.result_value ?? '').trim(),
        isCurrent: false
      });
    }
    const curr = plotNumericResult(m.currentItem?.result_value);
    if (curr != null) {
      const key = markSlot(null, true);
      values.set(key, {
        label: 'Current',
        value: curr,
        raw: String(m.currentItem?.result_value ?? '').trim(),
        isCurrent: true
      });
    }
    seriesMaps.push({
      id: m.id,
      label: m.label,
      color: historySeriesColor(idx),
      values
    });
  });

  const labels = [...slotMeta.entries()]
    .sort((a, b) => a[1].sort.localeCompare(b[1].sort))
    .map(([key, meta]) => ({ key, label: meta.label }));

  const series: HistoryChartSeries[] = seriesMaps.map((s) => ({
    id: s.id,
    label: s.label,
    color: s.color,
    points: labels.map(({ key, label }) => {
      const hit = s.values.get(key);
      return hit
        ? { ...hit, label }
        : { label, value: Number.NaN, raw: '', isCurrent: key === 'CURRENT' };
    })
  }));

  return { labels: labels.map((x) => x.label), series };
}

/** Logical chart size (pdfmake scales the SVG to the requested width). */
const CHART_W = 720;
const CHART_H = 320;

function escapeXml(value: any): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatAxis(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 100) return n.toFixed(0);
  if (abs >= 10) return n.toFixed(1);
  if (abs >= 1) return n.toFixed(2);
  return n.toFixed(3);
}

export type HistoryTrendChartSvg = { svg: string; width: number; height: number };

/**
 * Vector chart for pdfmake (`svg` node) — same path as drawn flag arrows.
 * Text stays sharp at any zoom/print; no canvas raster fonts.
 */
export function renderHistoryTrendChartSvg(
  points: HistoryChartPoint[],
  opts?: { unit?: string; title?: string }
): HistoryTrendChartSvg | null {
  if (!points || points.length < 2) return null;
  return renderHistoryMultiSeriesChartSvg(
    [{ id: 'single', label: opts?.title || 'Result', color: '#2563eb', points }],
    opts
  );
}

/**
 * Multi-polyline SVG for linked tests (FBS+PPBS / GTT). NaN points are gaps (no marker/line through).
 */
export function renderHistoryMultiSeriesChartSvg(
  series: HistoryChartSeries[],
  opts?: { unit?: string; title?: string }
): HistoryTrendChartSvg | null {
  const usable = (series || []).filter((s) => (s.points || []).some((p) => Number.isFinite(p.value)));
  if (!usable.length) return null;
  const slotCount = Math.max(...usable.map((s) => s.points.length));
  if (slotCount < 2) return null;
  try {
    const width = CHART_W;
    const height = CHART_H + (usable.length > 1 ? 28 : 0);
    const padL = 56;
    const padR = 24;
    const padT = 30;
    const padB = usable.length > 1 ? 72 : 50;
    const allValues = usable.flatMap((s) => s.points.map((p) => p.value).filter((v) => Number.isFinite(v)));
    if (allValues.length < 2) return null;
    let min = Math.min(...allValues);
    let max = Math.max(...allValues);
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const span = max - min || 1;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const xs = Array.from({ length: slotCount }, (_, i) =>
      padL + (slotCount === 1 ? plotW / 2 : (plotW * i) / (slotCount - 1))
    );
    const labels = usable[0].points.map((p) => p.label);

    const parts: string[] = [];
    parts.push(`<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`);

    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      parts.push(`<line x1="${padL}" y1="${y.toFixed(2)}" x2="${width - padR}" y2="${y.toFixed(2)}" stroke="#f1f5f9" stroke-width="1"/>`);
      const v = max - (span * i) / 4;
      parts.push(
        `<text x="${padL - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" font-family="Helvetica" font-size="12" fill="#475569">${escapeXml(formatAxis(v))}</text>`
      );
    }

    for (const s of usable) {
      const ys = s.points.map((p) =>
        Number.isFinite(p.value) ? padT + plotH - ((p.value - min) / span) * plotH : Number.NaN
      );
      // Draw contiguous segments so missing visits don't invent fake lines.
      let segment: string[] = [];
      const flush = () => {
        if (segment.length >= 2) {
          parts.push(
            `<polyline fill="none" stroke="${escapeXml(s.color)}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${segment.join(' ')}"/>`
          );
        }
        segment = [];
      };
      ys.forEach((y, i) => {
        if (!Number.isFinite(y)) { flush(); return; }
        segment.push(`${xs[i].toFixed(2)},${y.toFixed(2)}`);
      });
      flush();

      s.points.forEach((p, i) => {
        const y = ys[i];
        if (!Number.isFinite(y)) return;
        const r = p.isCurrent ? 5.5 : 4;
        const fill = p.isCurrent ? '#dc2626' : s.color;
        parts.push(
          `<circle cx="${xs[i].toFixed(2)}" cy="${y.toFixed(2)}" r="${r}" fill="${fill}" stroke="#ffffff" stroke-width="1.5"/>`
        );
      });
    }

    const skip = slotCount > 10 ? 2 : 1;
    labels.forEach((label, i) => {
      const isCurrent = label === 'Current';
      if (i % skip !== 0 && !isCurrent && i !== slotCount - 1) return;
      const fill = isCurrent ? '#dc2626' : '#334155';
      parts.push(
        `<text x="${xs[i].toFixed(2)}" y="${height - padB + 22}" text-anchor="middle" font-family="Helvetica" font-size="11" fill="${fill}">${escapeXml(label)}</text>`
      );
    });

    if (opts?.unit) {
      parts.push(
        `<text x="${padL}" y="18" text-anchor="start" font-family="Helvetica" font-size="11" fill="#64748b">${escapeXml(opts.unit)}</text>`
      );
    }

    if (usable.length > 1) {
      let lx = padL;
      const ly = height - 18;
      for (const s of usable) {
        parts.push(`<rect x="${lx}" y="${ly - 8}" width="10" height="10" rx="2" fill="${escapeXml(s.color)}"/>`);
        parts.push(
          `<text x="${lx + 14}" y="${ly}" text-anchor="start" font-family="Helvetica" font-size="11" fill="#334155">${escapeXml(s.label)}</text>`
        );
        lx += 14 + Math.min(140, 8 * String(s.label || '').length) + 16;
      }
    }

    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      parts.join('') +
      `</svg>`;
    return { svg, width, height };
  } catch (err) {
    console.error('[ReportHistoryChart] multi-series svg render failed', err);
    return null;
  }
}

export type VisitBarDatum = {
  id?: string;
  label: string;
  value: number;
  raw?: string;
  color?: string;
};

/**
 * Vertical bar chart for "This visit" linked tests (compare FBS vs PP etc. on one sample).
 * Used instead of a trend line when there are no prior visits.
 */
export function renderHistoryVisitBarChartSvg(
  bars: VisitBarDatum[],
  opts?: { unit?: string; title?: string }
): HistoryTrendChartSvg | null {
  const usable = (bars || [])
    .map((b, i) => ({
      label: String(b.label || `Test ${i + 1}`).trim() || `Test ${i + 1}`,
      value: +b.value,
      raw: b.raw != null ? String(b.raw) : formatAxis(+b.value),
      color: b.color || historySeriesColor(i)
    }))
    .filter((b) => Number.isFinite(b.value));
  if (usable.length < 1) return null;
  try {
    const width = CHART_W;
    const height = CHART_H;
    const padL = 56;
    const padR = 24;
    const padT = 30;
    const padB = 58;
    let min = 0;
    let max = Math.max(...usable.map((b) => b.value));
    if (usable.some((b) => b.value < 0)) {
      min = Math.min(0, ...usable.map((b) => b.value));
    }
    if (min === max) {
      max = min + 1;
    }
    // Small headroom so bars don't kiss the top.
    const span = (max - min) || 1;
    max = min + span * 1.08;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const gap = Math.max(12, Math.min(28, plotW / (usable.length * 4)));
    const barW = Math.max(28, Math.min(90, (plotW - gap * (usable.length + 1)) / usable.length));
    const totalBars = usable.length * barW + (usable.length + 1) * gap;
    const startX = padL + Math.max(0, (plotW - totalBars) / 2) + gap;

    const yFor = (v: number) => padT + plotH - ((v - min) / (max - min || 1)) * plotH;
    const zeroY = yFor(0);

    const parts: string[] = [];
    parts.push(`<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`);

    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      parts.push(`<line x1="${padL}" y1="${y.toFixed(2)}" x2="${width - padR}" y2="${y.toFixed(2)}" stroke="#f1f5f9" stroke-width="1"/>`);
      const v = max - ((max - min) * i) / 4;
      parts.push(
        `<text x="${padL - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" font-family="Helvetica" font-size="12" fill="#475569">${escapeXml(formatAxis(v))}</text>`
      );
    }
    // Zero baseline when negatives exist.
    if (min < 0 && max > 0) {
      parts.push(`<line x1="${padL}" y1="${zeroY.toFixed(2)}" x2="${width - padR}" y2="${zeroY.toFixed(2)}" stroke="#cbd5e1" stroke-width="1.2"/>`);
    }

    usable.forEach((b, i) => {
      const x = startX + i * (barW + gap);
      const yTop = yFor(Math.max(b.value, 0));
      const yBot = yFor(Math.min(b.value, 0));
      const h = Math.max(2, yBot - yTop);
      parts.push(
        `<rect x="${x.toFixed(2)}" y="${yTop.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="4" fill="${escapeXml(b.color)}"/>`
      );
      const valueY = b.value >= 0 ? yTop - 8 : yBot + 14;
      parts.push(
        `<text x="${(x + barW / 2).toFixed(2)}" y="${valueY.toFixed(2)}" text-anchor="middle" font-family="Helvetica" font-size="12" font-weight="700" fill="#0f172a">${escapeXml(b.raw)}</text>`
      );
      const label = b.label.length > 18 ? b.label.slice(0, 16) + '…' : b.label;
      parts.push(
        `<text x="${(x + barW / 2).toFixed(2)}" y="${height - padB + 22}" text-anchor="middle" font-family="Helvetica" font-size="11" fill="#334155">${escapeXml(label)}</text>`
      );
    });

    if (opts?.unit) {
      parts.push(
        `<text x="${padL}" y="18" text-anchor="start" font-family="Helvetica" font-size="11" fill="#64748b">${escapeXml(opts.unit)}</text>`
      );
    }

    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      parts.join('') +
      `</svg>`;
    return { svg, width, height };
  } catch (err) {
    console.error('[ReportHistoryChart] visit bar svg render failed', err);
    return null;
  }
}

