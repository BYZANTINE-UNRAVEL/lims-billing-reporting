/** Word paste only. Normal editor copy/paste and typed HTML are left unchanged. */

export const PASTE_DEFAULT_FONT_FAMILY = 'Roboto';
export const PASTE_DEFAULT_FONT_SIZE_PT = 9;

export type NarrativePasteFont = { fontFamily?: string | null; fontSize?: number | string | null };

function pasteFont(opts?: NarrativePasteFont) {
  const family = String(opts?.fontFamily || PASTE_DEFAULT_FONT_FAMILY).replace(/['"]/g, '').trim()
    || PASTE_DEFAULT_FONT_FAMILY;
  const size = Number(opts?.fontSize);
  return {
    family,
    size: Number.isFinite(size) ? Math.max(7, Math.min(32, Math.round(size))) : PASTE_DEFAULT_FONT_SIZE_PT,
  };
}

export function isMicrosoftWordHtml(html: string): boolean {
  return /(?:class\s*=\s*["']?Mso|\bmso-[a-z-]+|xmlns:o=|<o:p\b|Word\.Document)/i.test(String(html || ''));
}

const STYLE_KEEP = new Set([
  'font-size', 'font-weight', 'font-style', 'font-family', 'text-align', 'color',
  'background', 'background-color', 'line-height', 'width', 'text-decoration',
  'border', 'border-width', 'border-style', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'vertical-align'
]);

const WORD_BLOCK_TAGS = /^(p|div|li|h[1-6]|blockquote|pre)$/i;

function collapsePastedTextWhitespace(html: string): string {
  return String(html || '').replace(/(<pre\b[^>]*>[\s\S]*?<\/pre>)|([^<]+)/gi, (all, pre, text) => {
    if (pre) return pre;
    return String(text || '')
      .replace(/&nbsp;/gi, '\u00A0')
      .replace(/&#160;/gi, '\u00A0')
      .replace(/[\t\r\n\f]+/g, ' ')
      .replace(/ {2,}/g, ' ')
      .replace(/\u00A0/g, '&nbsp;');
  });
}

/** PDF and Word use points. Keep pt; convert px so the editor matches print size. */
export function cssFontSizeToPt(value: string): string {
  const raw = String(value || '').trim();
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return raw;
  if (/em|%|ex|ch|rem/i.test(raw)) return raw;
  const pt = /px/i.test(raw) ? n * 0.75 : n;
  const rounded = Math.round(pt * 10) / 10;
  return `${rounded}pt`;
}

function cssLengthToPt(value: string): string {
  const raw = String(value || '').trim();
  if (!raw || /auto|inherit|initial|unset|normal/i.test(raw)) return raw;
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return raw;
  if (/em|%|ex|ch|rem/i.test(raw)) return raw;
  let pt = n;
  if (/px/i.test(raw)) pt = n * 0.75;
  else if (/cm/i.test(raw)) pt = n * (72 / 2.54);
  else if (/mm/i.test(raw)) pt = n * (72 / 25.4);
  else if (/in/i.test(raw)) pt = n * 72;
  const rounded = Math.round(pt * 10) / 10;
  return `${rounded}pt`;
}

function parseStyleDecls(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(style || '').split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const key = part.slice(0, i).trim().toLowerCase();
    const val = part.slice(i + 1).trim();
    if (!key || !val) continue;
    out[key] = val;
  }
  return out;
}

function expandMarginInMap(map: Record<string, string>): void {
  if (!map['margin']) return;
  const parts = String(map['margin']).trim().split(/\s+/).filter(Boolean);
  let top = '';
  let right = '';
  let bottom = '';
  let left = '';
  if (parts.length === 1) top = right = bottom = left = parts[0];
  else if (parts.length === 2) {
    top = bottom = parts[0];
    right = left = parts[1];
  } else if (parts.length === 3) {
    top = parts[0];
    right = left = parts[1];
    bottom = parts[2];
  } else if (parts.length >= 4) {
    top = parts[0];
    right = parts[1];
    bottom = parts[2];
    left = parts[3];
  }
  if (map['margin-top'] == null && top) map['margin-top'] = top;
  if (map['margin-right'] == null && right) map['margin-right'] = right;
  if (map['margin-bottom'] == null && bottom) map['margin-bottom'] = bottom;
  if (map['margin-left'] == null && left) map['margin-left'] = left;
  delete map['margin'];
}

function serializeStyleDecls(map: Record<string, string>): string {
  return Object.entries(map).filter(([, val]) => val).map(([key, val]) => `${key}: ${val}`).join('; ');
}

function htmlAttr(attrs: string, name: string): string {
  const re = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = String(attrs || '').match(re);
  return m ? String(m[2] ?? m[3] ?? m[4] ?? '') : '';
}

function cleanWordStyle(style: string, opts?: NarrativePasteFont): string {
  const { family, size } = pasteFont(opts);
  const map = parseStyleDecls(style);
  expandMarginInMap(map);
  const out: string[] = [];
  for (const [key, rawVal] of Object.entries(map)) {
    if (!key || key.startsWith('mso-') || !STYLE_KEEP.has(key)) continue;
    let val = rawVal;
    if (key === 'font-size') val = `${size}pt`;
    if (/^margin-(top|right|bottom|left)$/.test(key) || /^padding-(top|right|bottom|left)$/.test(key)) {
      val = cssLengthToPt(val);
    }
    if (key === 'line-height' && /%/.test(val)) {
      const n = parseFloat(val);
      if (Number.isFinite(n) && n > 0) val = String(Math.round(n) / 100);
    }
    if (key === 'font-family') val = family;
    if (!val) continue;
    out.push(`${key}: ${val}`);
  }
  if (!out.some((part) => part.startsWith('font-family:'))) out.push(`font-family: ${family}`);
  if (!out.some((part) => part.startsWith('font-size:'))) out.push(`font-size: ${size}pt`);
  return out.join('; ');
}

type WordSheetRule = { tag: string; className: string; decls: Record<string, string> };

function parseWordStylesheet(css: string): WordSheetRule[] {
  const rules: WordSheetRule[] = [];
  const text = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const selectorBlob = String(match[1] || '').trim();
    if (!selectorBlob || selectorBlob.startsWith('@')) continue;
    const decls = parseStyleDecls(match[2] || '');
    if (!Object.keys(decls).length) continue;
    for (const rawSel of selectorBlob.split(',')) {
      const sel = rawSel.trim().replace(/\s+/g, ' ');
      if (!sel || sel.startsWith('@') || /[:[>+~]/.test(sel)) continue;
      const parsed = sel.match(/^([a-z][a-z0-9]*)?(?:\.([a-z][a-z0-9_-]*))?$/i);
      if (!parsed || (!parsed[1] && !parsed[2])) continue;
      const tag = String(parsed[1] || '').toLowerCase();
      if (tag && !WORD_BLOCK_TAGS.test(tag)) continue;
      rules.push({ tag, className: String(parsed[2] || '').toLowerCase(), decls });
    }
  }
  return rules;
}

function lookupWordSheet(rules: WordSheetRule[], tag: string, className: string): Record<string, string> {
  const merged: Record<string, string> = {};
  const classes = String(className || '').toLowerCase().split(/\s+/).filter(Boolean);
  for (const rule of rules) {
    if (rule.tag === tag && !rule.className) Object.assign(merged, rule.decls);
  }
  for (const rule of rules) {
    if (!rule.tag && classes.includes(rule.className)) Object.assign(merged, rule.decls);
  }
  for (const rule of rules) {
    if (rule.tag === tag && classes.includes(rule.className)) Object.assign(merged, rule.decls);
  }
  return merged;
}

function isEmptyNarrativeBlockInner(inner: string): boolean {
  return !String(inner || '')
    .replace(/&nbsp;|&#160;|&ensp;|&emsp;/gi, ' ')
    .replace(/<br\s*\/?>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, '');
}

/** Empty Word spacer paragraphs must not keep space-after; extra Enter uses one line only. */
function stripEmptyBlockMargins(html: string): string {
  return String(html || '').replace(/<(p|div)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (full, tag, attrs = '', inner) => {
    if (!isEmptyNarrativeBlockInner(inner)) return full;
    let nextAttrs = String(attrs || '');
    if (/\sstyle\s*=/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (_m, quoted) => {
        const raw = String(quoted || '').replace(/^['"]|['"]$/g, '');
        const map = parseStyleDecls(raw);
        expandMarginInMap(map);
        delete map['margin-top'];
        delete map['margin-bottom'];
        delete map['margin'];
        const next = serializeStyleDecls(map);
        return next ? ` style="${next.replace(/"/g, '')}"` : '';
      });
    }
    return `<${tag}${nextAttrs}>${inner}</${tag}>`;
  });
}

function bakeWordClassStyles(html: string, rules: WordSheetRule[], opts?: NarrativePasteFont): string {
  if (!rules.length) return html;
  return String(html || '').replace(/<(p|div|li|h[1-6]|blockquote|pre)(\s[^>]*)?>/gi, (full, tag: string, rawAttrs?: string) => {
    const attrs = rawAttrs || '';
    const className = htmlAttr(attrs, 'class');
    const inline = htmlAttr(attrs, 'style');
    const fromSheet = lookupWordSheet(rules, String(tag || '').toLowerCase(), className);
    if (!Object.keys(fromSheet).length && !inline) return full;
    const merged = cleanWordStyle(serializeStyleDecls({ ...fromSheet, ...parseStyleDecls(inline) }), opts);
    let nextAttrs = attrs.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, '');
    if (merged) nextAttrs += ` style="${merged.replace(/"/g, '')}"`;
    return `<${tag}${nextAttrs}>`;
  });
}

export function pastedNarrativeHtmlFragment(html: string): string {
  const raw = String(html || '');
  const start = raw.indexOf('<!--StartFragment-->');
  const end = raw.indexOf('<!--EndFragment-->');
  if (start >= 0 && end > start) return raw.slice(start + '<!--StartFragment-->'.length, end).trim();
  const body = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (body) return body[1].trim();
  return raw.trim();
}

function rewriteWordFontTags(html: string, opts?: NarrativePasteFont): string {
  const { family } = pasteFont(opts);
  return String(html || '').replace(/<font\b([^>]*)>/gi, (_full, rawAttrs: string) => {
    let attrs = String(rawAttrs || '');
    if (/\sface\s*=/i.test(attrs)) {
      attrs = attrs.replace(/\sface\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, ` face="${family}"`);
    } else {
      attrs += ` face="${family}"`;
    }
    return `<font${attrs}>`;
  });
}

export function preparePastedNarrativeHtml(html: string, opts?: NarrativePasteFont): string {
  const raw = String(html || '');
  if (!raw) return raw;
  if (isMicrosoftWordHtml(raw)) return normalizePastedNarrativeHtml(raw, opts);
  return pastedNarrativeHtmlFragment(raw);
}

export function normalizePastedNarrativeHtml(html: string, opts?: NarrativePasteFont): string {
  const raw = String(html || '');
  if (!raw || !isMicrosoftWordHtml(raw)) return pastedNarrativeHtmlFragment(raw);
  const sheets: string[] = [];
  // Word wraps its stylesheet in <!-- --> inside <style>; read it before comments are stripped,
  // otherwise MsoNormal spacing / line-height (e.g. 8pt after, 107%) is lost.
  let s = raw
    .replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, css) => {
      sheets.push(String(css || '').replace(/<!--|-->/g, ''));
      return '';
    })
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<xml\b[\s\S]*?<\/xml>/gi, '')
    .replace(/<\/?o:p[^>]*>/gi, '')
    .replace(/<\/?w:[^>]*>/gi, '')
    .replace(/<\/?v:[^>]*>/gi, '');
  // Word list bullets are U+00B7 drawn in the Symbol font; once the font becomes the report font it shrinks
  // to a tiny middle dot. Use a real bullet so editor and PDF look like Word.
  s = s.replace(/(<span\b[^>]*mso-list:\s*Ignore[^>]*>)(\s*)·/gi, '$1$2•');
  s = collapsePastedTextWhitespace(s);
  s = bakeWordClassStyles(s, parseWordStylesheet(sheets.join('\n')), opts);
  s = stripEmptyBlockMargins(s);
  s = s.replace(/\sstyle\s*=\s*"([^"]*)"/gi, (_m, style) => {
    const next = cleanWordStyle(style, opts);
    return next ? ` style="${next}"` : '';
  });
  s = s.replace(/\sstyle\s*=\s*'([^']*)'/gi, (_m, style) => {
    const next = cleanWordStyle(style, opts);
    return next ? ` style="${next}"` : '';
  });
  s = s.replace(/\sclass\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\slang\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s(?:mso-[a-z0-9-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = rewriteWordFontTags(s, opts);
  return pastedNarrativeHtmlFragment(s);
}
