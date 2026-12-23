/** Narrative editor options and value normalisers. Defaults match the Interpretation style in Report Settings. */
export const DEFAULT_NARRATIVE_HEIGHT_PX = 280;
export const DEFAULT_NARRATIVE_LINE_HEIGHT = 1.15;
export const DEFAULT_NARRATIVE_LETTER_SPACING_PX = 0;
export const DEFAULT_NARRATIVE_FONT_FAMILY = 'Roboto';
export const DEFAULT_NARRATIVE_FONT_SIZE = 9;

export const NARRATIVE_LINE_BREAKS = ['normal', 'anywhere', 'preserve'] as const;
export type NarrativeLineBreak = (typeof NARRATIVE_LINE_BREAKS)[number];

export const NARRATIVE_WORD_BREAKS = ['normal', 'break-all', 'keep-all'] as const;
export type NarrativeWordBreak = (typeof NARRATIVE_WORD_BREAKS)[number];

export const NARRATIVE_LINE_HEIGHT_OPTIONS = [
  { value: 1, label: '1.0' },
  { value: 1.05, label: '1.05' },
  { value: 1.1, label: '1.10' },
  { value: 1.15, label: '1.15' },
  { value: 1.3, label: '1.30' },
  { value: 1.45, label: '1.45' },
  { value: 1.6, label: '1.60' },
  { value: 1.8, label: '1.80' },
  { value: 2, label: '2.00' },
];

export const NARRATIVE_LINE_BREAK_OPTIONS: Array<{ value: NarrativeLineBreak; label: string }> = [
  { value: 'normal', label: 'Normal wrap' },
  { value: 'anywhere', label: 'Break anywhere' },
  { value: 'preserve', label: 'Preserve typed breaks' },
];

export const NARRATIVE_WORD_BREAK_OPTIONS: Array<{ value: NarrativeWordBreak; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'break-all', label: 'Break all' },
  { value: 'keep-all', label: 'Keep all' },
];

/** Same bundled families as Report Settings / pdfmake. */
export const BUNDLED_REPORT_FONTS = [
  { value: 'Roboto', label: 'Roboto' },
  { value: 'Inter', label: 'Inter' },
  { value: 'Lato', label: 'Lato' },
  { value: 'NotoSans', label: 'Noto Sans' },
  { value: 'NotoSerif', label: 'Noto Serif' },
  { value: 'Poppins', label: 'Poppins' },
  { value: 'Montserrat', label: 'Montserrat' },
  { value: 'OpenSans', label: 'Open Sans' },
  { value: 'NunitoSans', label: 'Nunito Sans' },
  { value: 'SourceSans3', label: 'Source Sans 3' },
  { value: 'Merriweather', label: 'Merriweather' },
  { value: 'LibreBaskerville', label: 'Libre Baskerville' },
  { value: 'Lora', label: 'Lora' },
  { value: 'Calibri', label: 'Calibri' },
  { value: 'NotoSansTamil', label: 'Noto Sans Tamil' },
  { value: 'NotoSansDevanagari', label: 'Noto Sans Devanagari' },
  { value: 'NotoSansMalayalam', label: 'Noto Sans Malayalam' },
  { value: 'NotoSansKannada', label: 'Noto Sans Kannada' },
  { value: 'NotoSansTelugu', label: 'Noto Sans Telugu' },
  { value: 'NotoSansBengali', label: 'Noto Sans Bengali' },
] as const;

export const NARRATIVE_FONT_SIZES = [7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32];

export function normalizeBundledReportFont(value: any, fallback = 'Roboto'): string {
  const first = String(value || '').split(',')[0];
  const n = first.toLowerCase().replace(/[\s_-]+/g, '').replace(/['"]/g, '').trim();
  const aliases: Record<string, string> = {
    roboto: 'Roboto', helvetica: 'Roboto', arial: 'Roboto', calibri: 'Calibri', segoeui: 'Roboto', tahoma: 'Roboto', verdana: 'Roboto', sansserif: 'Roboto', sans: 'Roboto',
    cambria: 'NotoSerif', georgia: 'NotoSerif', times: 'NotoSerif', timesnewroman: 'NotoSerif', serif: 'NotoSerif',
    courier: 'Roboto', couriernew: 'Roboto', monospace: 'Roboto',
    inter: 'Inter', lato: 'Lato',
    notosans: 'NotoSans', noto: 'NotoSans',
    notoserif: 'NotoSerif',
    poppins: 'Poppins', montserrat: 'Montserrat',
    opensans: 'OpenSans', nunito: 'NunitoSans', nunitosans: 'NunitoSans',
    sourcesans: 'SourceSans3', sourcesans3: 'SourceSans3',
    merriweather: 'Merriweather', librebaskerville: 'LibreBaskerville', baskerville: 'LibreBaskerville', lora: 'Lora',
    notosanstamil: 'NotoSansTamil', tamil: 'NotoSansTamil',
    notosansdevanagari: 'NotoSansDevanagari', devanagari: 'NotoSansDevanagari', hindi: 'NotoSansDevanagari',
    notosansmalayalam: 'NotoSansMalayalam', malayalam: 'NotoSansMalayalam',
    notosanskannada: 'NotoSansKannada', kannada: 'NotoSansKannada',
    notosanstelugu: 'NotoSansTelugu', telugu: 'NotoSansTelugu',
    notosansbengali: 'NotoSansBengali', bengali: 'NotoSansBengali',
  };
  return aliases[n] || fallback;
}

export function normalizeNarrativeFontSize(value: any, fallback = DEFAULT_NARRATIVE_FONT_SIZE): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(7, Math.min(32, Math.round(n)));
}

export function nearestNarrativeFontSize(pt: number, fallback = DEFAULT_NARRATIVE_FONT_SIZE): number {
  const target = Number.isFinite(pt) ? pt : fallback;
  return NARRATIVE_FONT_SIZES.reduce(
    (best, n) => Math.abs(n - target) < Math.abs(best - target) ? n : best,
    fallback
  );
}

export function narrativeEditorCssFontFamily(value: any): string {
  const family = normalizeBundledReportFont(value, DEFAULT_NARRATIVE_FONT_FAMILY);
  return `${family}, Roboto, "Segoe UI", sans-serif`;
}

export function normalizeNarrativeHeightPx(value: any, fallback = DEFAULT_NARRATIVE_HEIGHT_PX): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(120, Math.min(800, Math.round(n)));
}

export function normalizeNarrativeLineHeight(value: any, fallback = DEFAULT_NARRATIVE_LINE_HEIGHT): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0.8 || n > 3) return fallback;
  return Math.round(n * 100) / 100;
}

export function normalizeNarrativeLineBreak(value: any, fallback: NarrativeLineBreak = 'normal'): NarrativeLineBreak {
  const raw = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  if ((NARRATIVE_LINE_BREAKS as readonly string[]).includes(raw)) return raw as NarrativeLineBreak;
  if (raw === 'pre-wrap' || raw === 'prewrap' || raw === 'preserve-breaks') return 'preserve';
  if (raw === 'break-word' || raw === 'break-anywhere') return 'anywhere';
  return fallback;
}

export function normalizeNarrativeWordBreak(value: any, fallback: NarrativeWordBreak = 'normal'): NarrativeWordBreak {
  const raw = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  if ((NARRATIVE_WORD_BREAKS as readonly string[]).includes(raw)) return raw as NarrativeWordBreak;
  if (raw === 'breakall' || raw === 'break') return 'break-all';
  if (raw === 'keepall' || raw === 'keep') return 'keep-all';
  return fallback;
}

export function normalizeNarrativeLetterSpacingPx(value: any, fallback = DEFAULT_NARRATIVE_LETTER_SPACING_PX): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(5, Math.round(n * 10) / 10));
}
