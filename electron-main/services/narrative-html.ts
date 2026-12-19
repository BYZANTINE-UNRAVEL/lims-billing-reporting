/** Shared narrative HTML helpers used by PDF flattening and regression tests. */

/** Collapse Word/HTML source wrapping in text nodes. Real <br> tags stay as breaks. */
export function collapseNarrativeHtmlTextWhitespace(html: string): string {
  return String(html || '').replace(/(<pre\b[^>]*>[\s\S]*?<\/pre>)|([^<]+)/gi, (all, pre, text) => {
    if (pre) return pre;
    return String(text || '').replace(/[ \t\r\n\f]+/g, ' ');
  });
}

/** Word list fallback: keep wrapping font/size; print a real bullet (U+2022, present in every bundled font) for Word's Symbol glyph. */
export function unwrapWordListMarkers(html: string): string {
  return String(html || '').replace(
    // Browser-saved form `<!--[if !supportLists]-->` and Word's raw `<![if !supportLists]>`.
    /<!(?:--)?\[if\s*!supportLists\](?:--)?>([\s\S]*?)<!(?:--)?\[endif\](?:--)?>/gi,
    (_all, inner) => {
      let next = String(inner || '').replace(/&nbsp;/gi, '\u00A0');
      if (/<[^>]+>/.test(next)) {
        next = next.replace(/>(\s*)(?:[·•●▪.]|\u00B7)/, '>$1•');
      } else {
        next = next.replace(/^(\s*)(?:[·•●▪.]|\u00B7)/, '$1•');
      }
      return next;
    }
  );
}

const CLOSES_OPEN_P = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'ul', 'ol', 'blockquote', 'pre', 'hr', 'dl', 'section', 'article', 'header', 'footer', 'figure', 'address', 'center']);
const P_SCOPE_BOUNDARY = new Set(['td', 'th', 'caption', 'table', 'button', 'object', 'marquee', 'applet', 'html']);
const FORMATTING_TAGS = new Set(['a', 'b', 'big', 'code', 'em', 'font', 'i', 's', 'small', 'strike', 'strong', 'tt', 'u']);
const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'col', 'wbr', 'area', 'base', 'source']);

/**
 * Apply the browser's paragraph rules to saved HTML so the PDF reads it the way the editor shows it:
 * a block start tag closes an open <p>, and a stray </p> becomes an empty paragraph. Older reports saved
 * `<p><p>pasted</p>…</p>` (Word paste inside a line); the PDF otherwise used the outer paragraph's spacing.
 * Well-formed HTML passes through unchanged.
 */
export function normalizeNestedParagraphs(html: string): string {
  const src = String(html || '');
  if (!/<p\b[^>]*>[\s\S]*?<(p|div|h[1-6]|table|ul|ol|blockquote|pre|hr)\b/i.test(src) && !/<\/p>/i.test(src)) return src;
  const tokens = src.split(/(<!--[\s\S]*?-->|<[^>]+>)/);
  const stack: Array<{ tag: string; token: string }> = [];
  const out: string[] = [];
  const pInScope = () => {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].tag === 'p') return i;
      if (P_SCOPE_BOUNDARY.has(stack[i].tag)) return -1;
    }
    return -1;
  };
  /** Pops down to (and including) index; returns formatting elements that were open inside, outermost first. */
  const closeTo = (index: number) => {
    const reopen: Array<{ tag: string; token: string }> = [];
    while (stack.length > index) {
      const el = stack.pop()!;
      out.push(`</${el.tag}>`);
      if (FORMATTING_TAGS.has(el.tag)) reopen.unshift(el);
    }
    return reopen;
  };
  for (const token of tokens) {
    if (!token) continue;
    const m = token.match(/^<\s*(\/)?\s*([a-z][a-z0-9]*)\b[^>]*?(\/)?\s*>$/i);
    if (!m || token.startsWith('<!--')) { out.push(token); continue; }
    const closing = !!m[1];
    const tag = m[2].toLowerCase();
    if (!closing) {
      let reopen: Array<{ tag: string; token: string }> = [];
      if (CLOSES_OPEN_P.has(tag)) {
        const at = pInScope();
        if (at >= 0) reopen = closeTo(at);
      }
      out.push(token);
      const isVoid = VOID_TAGS.has(tag) || !!m[3];
      if (!isVoid) stack.push({ tag, token });
      // Browser "reconstructs" bold/italic/font etc. that were open in the closed paragraph.
      if (!isVoid && reopen.length) for (const el of reopen) { out.push(el.token); stack.push(el); }
      continue;
    }
    if (tag === 'p') {
      const at = pInScope();
      if (at >= 0) { closeTo(at); continue; }
      out.push('<p></p>');
      continue;
    }
    let at = -1;
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) { at = i; break; }
    if (at >= 0) closeTo(at);
    // unmatched end tags are dropped, as the browser does
  }
  closeTo(0);
  return out.join('');
}

export function flattenNarrativePlainHtml(html: string): string {
  return collapseNarrativeHtmlTextWhitespace(unwrapWordListMarkers(String(html || '')))
    .replace(/<\/?figure\b[^>]*>/gi, '')
    .replace(/<(p|div)([^>]*)>(?:\s|&nbsp;|<br\b[^>]*>)*<\/\1>/gi, '<br>')
    .replace(/<br\b[^>]*>\s*<\/(p|div|h[1-6]|blockquote|pre)>/gi, '</$1>')
    .replace(/<(p|div|h[1-6]|blockquote|pre)([^>]*)>/gi, '<span$2>')
    .replace(/<\/(p|div|h[1-6]|blockquote|pre)>/gi, '</span><br>')
    .replace(/(?:<br\b[^>]*>\s*)+$/gi, '');
}

/** How many extra Enter lines an empty paragraph should print. */
export function countNarrativeBlankLines(html: string): number {
  const brs = (String(html || '').match(/<br\b[^>]*>/gi) || []).length;
  return Math.max(1, brs);
}

function expandCssBox(value: string): [string, string, string, string] {
  const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    const v = parts[0] || '';
    return [v, v, v, v];
  }
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  return [parts[0], parts[1], parts[2], parts[3]];
}

/** Resolve CSS margin shorthand + longhands. Missing sides stay undefined. */
export function cssMarginSides(css: Record<string, string>): { top?: string; right?: string; bottom?: string; left?: string } {
  const out: { top?: string; right?: string; bottom?: string; left?: string } = {};
  if (css['margin']) {
    const [top, right, bottom, left] = expandCssBox(css['margin']);
    if (top) out.top = top;
    if (right) out.right = right;
    if (bottom) out.bottom = bottom;
    if (left) out.left = left;
  }
  if (css['margin-top']) out.top = css['margin-top'];
  if (css['margin-right']) out.right = css['margin-right'];
  if (css['margin-bottom']) out.bottom = css['margin-bottom'];
  if (css['margin-left']) out.left = css['margin-left'];
  return out;
}

export function dominantNarrativeLineHeight(html: string, fallback: number): number {
  const values = Array.from(String(html || '').matchAll(/line-height\s*:\s*([0-9.]+)/gi))
    .map((match) => Number(match[1]))
    .filter((n) => Number.isFinite(n) && n >= 0.8 && n <= 2.5)
    .map((n) => Math.round(n * 100) / 100);
  if (!values.length) return fallback;
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

export function narrativeTableColumnWidths(colCount: number, maxChars: number[]): Array<'auto' | '*'> {
  const cols = Math.max(0, colCount);
  if (cols <= 0) return [];
  const lens = Array.from({ length: cols }, (_, i) => Math.max(0, Number(maxChars[i]) || 0));
  if (cols === 2 && lens[0] <= 40) return ['auto', '*'];
  if (cols === 4 && lens[0] <= 32 && lens[2] <= 32) return ['auto', '*', 'auto', '*'];
  return Array.from({ length: cols }, () => '*');
}

/** CSS padding shorthand + longhands as raw side strings (top, right, bottom, left). */
export function cssPaddingSides(css: Record<string, string>): [string, string, string, string] {
  const out: [string, string, string, string] = css['padding'] ? expandCssBox(css['padding']) : ['', '', '', ''];
  if (css['padding-top']) out[0] = css['padding-top'];
  if (css['padding-right']) out[1] = css['padding-right'];
  if (css['padding-bottom']) out[2] = css['padding-bottom'];
  if (css['padding-left']) out[3] = css['padding-left'];
  return out;
}

const VISIBLE_BORDER_STYLE = /\b(solid|dashed|dotted|double|groove|ridge|inset|outset)\b/i;

/**
 * Which sides of a cell draw a border, from CSS (Word puts borders on each cell).
 * Returns [left, top, right, bottom], or null when the cell declares no border at all.
 */
export function cssBorderSides(css: Record<string, string>): [boolean, boolean, boolean, boolean] | null {
  const keys = Object.keys(css).filter((k) => /^border(-(top|right|bottom|left))?(-(style|width))?$/.test(k));
  if (!keys.length) return null;
  const sides = ['left', 'top', 'right', 'bottom'] as const;
  const style: Record<string, string> = { left: 'none', top: 'none', right: 'none', bottom: 'none' };
  const zero: Record<string, boolean> = { left: false, top: false, right: false, bottom: false };
  const isZeroWidth = (v: string) => /^(0|0\.0+)(pt|px|cm|mm|in)?$/.test(String(v).trim());
  const applyShorthand = (side: string, value: string) => {
    const v = String(value || '').trim();
    const m = v.match(VISIBLE_BORDER_STYLE);
    style[side] = m ? m[1].toLowerCase() : (/\b(none|hidden)\b/i.test(v) || isZeroWidth(v) ? 'none' : style[side]);
    const width = v.split(/\s+/).find((part) => /^[0-9.]+(pt|px|cm|mm|in)?$/.test(part));
    zero[side] = width ? isZeroWidth(width) : false;
  };
  // Shorthands first, then longhands override — same order CSS resolves them in a single declaration list.
  if (css['border']) sides.forEach((side) => applyShorthand(side, css['border']));
  if (css['border-style']) {
    const parts = css['border-style'].trim().split(/\s+/);
    const box = parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]] : parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]] : parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]] : parts;
    const [t, r, b, l] = box;
    Object.assign(style, { top: t, right: r, bottom: b, left: l });
  }
  if (css['border-width']) {
    const all = css['border-width'].trim().split(/\s+/);
    if (all.length === 1) sides.forEach((side) => (zero[side] = isZeroWidth(all[0])));
  }
  const styleSet: Record<string, boolean> = { left: false, top: false, right: false, bottom: false };
  if (css['border'] || css['border-style']) sides.forEach((side) => (styleSet[side] = true));
  for (const side of sides) {
    if (css[`border-${side}`]) { applyShorthand(side, css[`border-${side}`]); styleSet[side] = true; }
    if (css[`border-${side}-style`]) { style[side] = css[`border-${side}-style`].trim().toLowerCase(); styleSet[side] = true; }
    if (css[`border-${side}-width`]) zero[side] = isZeroWidth(css[`border-${side}-width`]);
  }
  // Older saved Word pastes were re-serialised by Chrome into e.g. `border-bottom-width:1pt; border-bottom-color:windowtext`
  // with no style. The intent is a line (the PDF always drew one), so keep it rather than leave gaps in the grid.
  const widthOnly = (side: string) => !styleSet[side] && !zero[side]
    && !!(css[`border-${side}-width`] || css['border-width']) && !!(css[`border-${side}-color`] || css['border-color']);
  return sides.map((side) => (VISIBLE_BORDER_STYLE.test(style[side]) && !zero[side]) || widthOnly(side)) as [boolean, boolean, boolean, boolean];
}

/** Border colour declared on a cell (Word uses `windowtext` for black). Undefined when none is given. */
export function cssBorderColor(css: Record<string, string>): string | undefined {
  const raw = ['border', 'border-top', 'border-left', 'border-bottom', 'border-right', 'border-color']
    .map((k) => css[k]).filter(Boolean).join(' ');
  if (!raw) return undefined;
  if (/\bwindowtext\b/i.test(raw)) return '#000000';
  const hex = raw.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/i);
  if (hex) return hex[0].length === 4 ? '#' + hex[0].slice(1).split('').map((c) => c + c).join('') : hex[0];
  const rgb = raw.match(/rgb\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);
  if (rgb) return '#' + rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('');
  const named: Record<string, string> = { black: '#000000', gray: '#808080', grey: '#808080', silver: '#c0c0c0', white: '#ffffff', red: '#ff0000', blue: '#0000ff', navy: '#000080' };
  const word = raw.toLowerCase().split(/\s+/).find((w) => named[w]);
  return word ? named[word] : undefined;
}

export type NarrativeCellBox = { widthPt: number | null; colspan: number };

/** Column widths (pt) declared on cells, e.g. by Word. First row with an explicit width on every cell and no colspan wins. */
export function declaredTableColumnWidthsPt(rows: NarrativeCellBox[][], cols: number): number[] | null {
  if (cols <= 0) return null;
  for (const row of rows) {
    if (row.length !== cols) continue;
    if (row.some((cell) => cell.colspan > 1 || !(Number(cell.widthPt) > 0))) continue;
    return row.map((cell) => Number(cell.widthPt));
  }
  return null;
}

/**
 * Word cell widths include cell padding; pdfmake widths exclude it.
 * Shrinks proportionally when wider than the available width, never stretches.
 */
export function fitDeclaredTableWidths(outerPt: number[], padXPt: number[], availablePt: number, lineWidthPt = 0.5, minContentPt: number[] = []): { widths: number[]; totalPt: number } {
  const lines = lineWidthPt * (outerPt.length + 1);
  const sum = outerPt.reduce((acc, w) => acc + w, 0);
  const room = Math.max(1, availablePt - lines);
  const scale = sum > room ? room / sum : 1;
  const pads = outerPt.map((_, i) => Math.max(0, padXPt[i] || 0));
  const outer = outerPt.map((w) => w * scale);
  // Like a browser: a column never gets narrower than its longest word; take the space from columns that have slack.
  const mins = outer.map((_, i) => Math.max(0, Number(minContentPt[i]) || 0) + pads[i]);
  const deficit = outer.reduce((acc, w, i) => acc + Math.max(0, mins[i] - w), 0);
  if (deficit > 0) {
    const slack = outer.map((w, i) => Math.max(0, w - mins[i]));
    const slackSum = slack.reduce((acc, s) => acc + s, 0);
    const grow = Math.max(0, outer.reduce((acc, w) => acc + w, 0) + deficit - room);
    const take = Math.min(slackSum, grow);
    for (let i = 0; i < outer.length; i++) {
      if (outer[i] < mins[i]) outer[i] = mins[i];
      else if (slackSum > 0) outer[i] -= take * (slack[i] / slackSum);
    }
  }
  const widths = outer.map((w, i) => Math.max(8, w - pads[i]));
  const totalPt = widths.reduce((acc, w, i) => acc + w + Math.max(0, padXPt[i] || 0), 0) + lines;
  return { widths, totalPt };
}

/** Rough width of the longest unbreakable word (pt). Generous on purpose: wide fonts like Montserrat bold. */
export function longestWordWidthPt(text: string, fontSizePt: number, bold = false): number {
  const words = String(text || '').split(/[\s ]+/).filter(Boolean);
  if (!words.length) return 0;
  const longest = Math.max(...words.map((w) => w.length));
  return longest * Math.max(4, fontSizePt || 10) * (bold ? 0.66 : 0.6);
}

export function headingFontDelta(tag: string): number {
  const t = String(tag || '').toLowerCase();
  if (t === 'h1') return 6;
  if (t === 'h2') return 5;
  if (t === 'h3') return 4;
  if (/^h[4-6]$/.test(t)) return 3;
  return 0;
}

const FLOW_BLOCK_RE = /<\s*(p|div|h[1-6]|blockquote|pre)\b[^>]*>/i;

function nextFlowOpen(html: string, from: number): { index: number; tag: string; open: string } | null {
  const re = /<\s*(p|div|h[1-6]|blockquote|pre)\b[^>]*>/gi;
  re.lastIndex = from;
  const match = re.exec(html);
  if (!match) return null;
  return { index: match.index, tag: String(match[1] || '').toLowerCase(), open: match[0] };
}

function findMatchingClose(html: string, tag: string, innerStart: number): number {
  const openRe = new RegExp(`<\\s*${tag}\\b[^>]*>`, 'gi');
  const closeRe = new RegExp(`<\\/\\s*${tag}\\s*>`, 'gi');
  let depth = 1;
  let i = innerStart;
  while (i < html.length && depth > 0) {
    openRe.lastIndex = i;
    closeRe.lastIndex = i;
    const open = openRe.exec(html);
    const close = closeRe.exec(html);
    if (!close) return -1;
    if (open && open.index < close.index) {
      depth += 1;
      i = open.index + open[0].length;
      continue;
    }
    depth -= 1;
    i = close.index + close[0].length;
    if (depth === 0) return i;
  }
  return -1;
}

function stripNestedFlowBlocks(inner: string): string {
  let i = 0;
  let acc = '';
  const source = String(inner || '');
  while (i < source.length) {
    const open = nextFlowOpen(source, i);
    if (!open) {
      acc += source.slice(i);
      break;
    }
    acc += source.slice(i, open.index);
    const closeAt = findMatchingClose(source, open.tag, open.index + open.open.length);
    if (closeAt < 0) {
      acc += source.slice(open.index);
      break;
    }
    i = closeAt;
  }
  return acc;
}

function isPrintableNarrativeHtml(html: string): boolean {
  return !!(String(html || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim() || /<(br|img|h[1-6]|blockquote|pre)\b/i.test(html));
}

/** Split letter/body HTML so each p/div keeps its own align/indent in PDF. */
export function splitNarrativeFlowBlocks(html: string): string[] {
  const out: string[] = [];
  const emitLoose = (raw: string) => {
    if (isPrintableNarrativeHtml(raw)) out.push(raw);
  };
  const walk = (source: string) => {
    let i = 0;
    const s = String(source || '');
    while (i < s.length) {
      const open = nextFlowOpen(s, i);
      if (!open) {
        emitLoose(s.slice(i));
        break;
      }
      if (open.index > i) emitLoose(s.slice(i, open.index));
      const innerStart = open.index + open.open.length;
      const closeAt = findMatchingClose(s, open.tag, innerStart);
      if (closeAt < 0) {
        // Wrapper left open because the content was cut at a table/list/image (e.g. Word's section <div> or
        // an editor <div> line around a table). Step inside it so each paragraph keeps its own spacing.
        const rest = s.slice(innerStart);
        if (FLOW_BLOCK_RE.test(rest)) walk(rest);
        else emitLoose(s.slice(open.index));
        break;
      }
      const full = s.slice(open.index, closeAt);
      const inner = s.slice(innerStart, closeAt).replace(new RegExp(`<\\/\\s*${open.tag}\\s*>\\s*$`, 'i'), '');
      if (FLOW_BLOCK_RE.test(inner) && !isPrintableNarrativeHtml(stripNestedFlowBlocks(inner))) {
        walk(inner);
      } else {
        out.push(full);
      }
      i = closeAt;
    }
  };
  walk(html);
  return out.length ? out : (String(html || '').trim() ? [String(html)] : []);
}

export function splitNarrativeHeadingChunks(html: string): string[] {
  const source = String(html || '');
  const re = /<(h[1-6]|blockquote|pre)\b[^>]*>[\s\S]*?<\/\1>/gi;
  const chunks: string[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (match.index > last) chunks.push(source.slice(last, match.index));
    chunks.push(match[0]);
    last = re.lastIndex;
  }
  if (last < source.length) chunks.push(source.slice(last));
  return chunks.filter((chunk) => String(chunk || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim() || /<(br|img|h[1-6]|blockquote|pre)\b/i.test(chunk));
}

export function splitNarrativeCaptionBlocks(html: string): string[] {
  const source = String(html || '').replace(/<\/?figure\b[^>]*>/gi, '').trim();
  if (!source) return [];
  const re = /<(p|div|h[1-6]|blockquote)([^>]*)>[\s\S]*?<\/\1>/gi;
  const blocks: string[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const before = source.slice(last, match.index).trim();
    if (before) blocks.push(before);
    blocks.push(match[0]);
    last = re.lastIndex;
  }
  const rest = source.slice(last).trim();
  if (rest) blocks.push(rest);
  return (blocks.length ? blocks : [source]).filter((block) => String(block || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim());
}

export function isShortNarrativeCaption(html: string, plainText: string): boolean {
  if (/<(table|ul|ol|img|hr)\b/i.test(html)) return false;
  const text = String(plainText || '').replace(/\s+/g, ' ').trim();
  return !!text && text.length <= 80;
}

export function captionAlignment(html: string): 'left' | 'center' | 'right' | 'justify' {
  const raw = String(html || '');
  const style = String(raw.match(/text-align\s*:\s*(left|center|right|justify)/i)?.[1] || '').toLowerCase();
  const attr = String(raw.match(/\balign\s*=\s*['"]?(left|center|right|justify)/i)?.[1] || '').toLowerCase();
  const cls = String(raw.match(/\bql-align-(left|center|right|justify)\b/i)?.[1] || '').toLowerCase();
  const value = style || attr || cls;
  if (value === 'center' || value === 'right' || value === 'justify' || value === 'left') return value;
  return 'left';
}

export function imageTagAlignment(tag: string): 'left' | 'center' | 'right' | '' {
  const raw = String(tag || '');
  const data = String(raw.match(/data-align\s*=\s*['"]?(left|center|right)/i)?.[1] || '').toLowerCase();
  if (data === 'left' || data === 'center' || data === 'right') return data;
  if (/\balign-center\b/i.test(raw)) return 'center';
  if (/\balign-right\b/i.test(raw)) return 'right';
  const attr = String(raw.match(/\balign\s*=\s*['"]?(left|center|right)/i)?.[1] || '').toLowerCase();
  if (attr === 'center' || attr === 'right' || attr === 'left') return attr;
  const margin = String(raw.match(/margin\s*:\s*([^;"]+)/i)?.[1] || '').trim();
  const parts = margin.split(/\s+/).filter(Boolean);
  if (parts.length === 2 && /^0|0px|0pt$/i.test(parts[0]) && /auto/i.test(parts[1])) return 'center';
  if (parts.length === 3 && /auto/i.test(parts[1])) return 'center';
  if (parts.length === 4 && /auto/i.test(parts[1]) && /auto/i.test(parts[3])) return 'center';
  if (parts.length === 4 && /auto/i.test(parts[3]) && !/auto/i.test(parts[1])) return 'right';
  if (/margin-left\s*:\s*auto/i.test(raw) && /margin-right\s*:\s*auto/i.test(raw)) return 'center';
  if (/margin-left\s*:\s*auto/i.test(raw)) return 'right';
  return '';
}

export function takeCaptionedImageCells(
  parts: Array<{ kind: string; html: string }>,
  start: number,
  plainText: (html: string) => string,
): { cells: Array<{ caption: string; image: string }>; next: number } | null {
  const cells: Array<{ caption: string; image: string }> = [];
  let i = start;
  const skipBlank = () => {
    while (i < parts.length && parts[i].kind === 'html' && !String(plainText(parts[i].html) || '').trim()) i += 1;
  };
  const peekImages = (from: number) => {
    let j = from;
    while (j < parts.length && parts[j].kind === 'html' && !String(plainText(parts[j].html) || '').trim()) j += 1;
    const imgs: string[] = [];
    while (j < parts.length && parts[j].kind === 'image') {
      imgs.push(parts[j].html);
      j += 1;
      while (j < parts.length && parts[j].kind === 'html' && !String(plainText(parts[j].html) || '').trim()) j += 1;
    }
    return { imgs, next: j };
  };

  skipBlank();
  while (i < parts.length) {
    const part = parts[i];
    if (part.kind !== 'html' || !String(plainText(part.html) || '').trim()) break;
    const blocks = splitNarrativeCaptionBlocks(part.html).filter((block) => String(plainText(block) || '').trim());
    if (!blocks.length || !blocks.every((cap) => isShortNarrativeCaption(cap, plainText(cap)))) break;
    const caps = blocks;
    const peeked = peekImages(i + 1);
    if (!peeked.imgs.length) break;
    if (caps.length === peeked.imgs.length) {
      caps.forEach((caption, index) => cells.push({ caption, image: peeked.imgs[index] }));
      i = peeked.next;
      continue;
    }
    if (caps.length === 1 && peeked.imgs.length > 1) {
      const words = String(plainText(caps[0]) || '').trim().split(/\s+/).filter(Boolean);
      if (words.length === peeked.imgs.length && words.every((word) => word.length <= 40)) {
        words.forEach((word, index) => cells.push({
          caption: `<div style="text-align:center">${word.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`,
          image: peeked.imgs[index],
        }));
        i = peeked.next;
        continue;
      }
    }
    if (caps.length === 1 && peeked.imgs.length === 1) {
      cells.push({ caption: caps[0], image: peeked.imgs[0] });
      i = peeked.next;
      continue;
    }
    break;
  }
  if (!cells.length) return null;
  return { cells, next: i };
}

/** Keep only the last paragraph with a following image; earlier lines stay full width. */
export function splitLastNarrativeIntro(html: string): { lead: string; intro: string } {
  const blocks = splitNarrativeFlowBlocks(html);
  let last = -1;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (String(blocks[i] || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim()) {
      last = i;
      break;
    }
  }
  if (last <= 0) return { lead: '', intro: String(html || '') };
  return { lead: blocks.slice(0, last).join(''), intro: blocks.slice(last).join('') };
}

/** The whole <ul>/<ol> starting at `from`, including nested lists. An unclosed list runs to the end. */
export function balancedListHtml(html: string, from: number): string {
  const re = /<(\/)?(ul|ol)\b[^>]*>/gi;
  re.lastIndex = from;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    depth += match[1] ? -1 : 1;
    if (depth === 0) return html.slice(from, re.lastIndex);
  }
  return html.slice(from);
}

/** Direct items of a list. A list placed straight inside another list is returned as its own entry. */
export function splitListItems(listHtml: string): Array<{ kind: 'item' | 'list'; attrs: string; html: string }> {
  const out: Array<{ kind: 'item' | 'list'; attrs: string; html: string }> = [];
  const inner = String(listHtml || '').replace(/^\s*<(ul|ol)\b[^>]*>/i, '').replace(/<\/(ul|ol)\s*>\s*$/i, '');
  const re = /<(\/)?(li|ul|ol)\b([^>]*)>/gi;
  let open: { attrs: string; start: number } | null = null;
  const close = (end: number) => {
    if (open) out.push({ kind: 'item', attrs: open.attrs, html: inner.slice(open.start, end) });
    open = null;
  };
  let match: RegExpExecArray | null;
  while ((match = re.exec(inner))) {
    const tag = match[2].toLowerCase();
    if (tag === 'li') {
      close(match.index);
      if (!match[1]) open = { attrs: match[3] || '', start: re.lastIndex };
      continue;
    }
    if (match[1]) continue;
    const nested = balancedListHtml(inner, match.index);
    if (!open) out.push({ kind: 'list', attrs: '', html: nested });
    re.lastIndex = match.index + nested.length;
  }
  close(inner.length);
  return out;
}

/** Text, nested lists, tables and images of one list item, in reading order. */
export function splitListItemParts(itemHtml: string): Array<{ kind: 'html' | 'list' | 'table' | 'image'; html: string }> {
  const source = String(itemHtml || '');
  const out: Array<{ kind: 'html' | 'list' | 'table' | 'image'; html: string }> = [];
  const re = /<table\b[^>]*>[\s\S]*?<\/table>|<(?:ul|ol)\b[^>]*>|<img\b[^>]*>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (match.index > last) out.push({ kind: 'html', html: source.slice(last, match.index) });
    const isList = /^<(ul|ol)/i.test(match[0]);
    const block = isList ? balancedListHtml(source, match.index) : match[0];
    out.push({ kind: isList ? 'list' : /^<table/i.test(block) ? 'table' : 'image', html: block });
    last = match.index + block.length;
    re.lastIndex = last;
  }
  if (last < source.length) out.push({ kind: 'html', html: source.slice(last) });
  return out;
}
