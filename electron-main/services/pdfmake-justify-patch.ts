/**
 * pdfmake's justify spreads the extra line space across every inline on the line. Inlines are split not only
 * at spaces but also after hyphens and wherever the style changes inside a word, so justified text printed
 * "grey- white", "H 2 O" and "20 th". Browsers (and Word) only widen real word gaps; do the same here.
 * Loaded once for the process; other alignments use pdfmake's own code.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ElementWriter = require('pdfmake/src/elementWriter');

const proto = ElementWriter?.prototype;
if (proto && typeof proto.alignLine === 'function' && !proto.__wordGapJustify) {
  const original = proto.alignLine;
  proto.alignLine = function alignLineWordGaps(this: any, line: any) {
    const inlines: any[] = line?.inlines || [];
    const alignment = inlines[0]?.alignment;
    if (alignment !== 'justify' || line.newLineForced || line.lastLineInParagraph || inlines.length < 2) {
      return original.call(this, line);
    }
    const width = this.context.availableWidth;
    const extraTotal = width - line.getWidth();
    const gaps: boolean[] = inlines.map((inline, i) => i > 0
      && (/\s$/.test(String(inlines[i - 1]?.text ?? '')) || /^\s/.test(String(inline?.text ?? ''))));
    const gapCount = gaps.filter(Boolean).length;
    if (!gapCount || !(extraTotal > 0)) return; // one long word: leave it left-aligned, like a browser
    const extra = extraTotal / gapCount;
    let shift = 0;
    for (let i = 1; i < inlines.length; i++) {
      if (gaps[i]) {
        shift += extra;
        inlines[i].justifyShift = extra;
      }
      inlines[i].x += shift;
    }
  };
  proto.__wordGapJustify = true;
}

export {};
