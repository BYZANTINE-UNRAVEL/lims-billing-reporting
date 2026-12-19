const assert = require('node:assert/strict');
const {
  flattenNarrativePlainHtml,
  collapseNarrativeHtmlTextWhitespace,
  headingFontDelta,
  splitNarrativeHeadingChunks,
  splitNarrativeFlowBlocks,
  dominantNarrativeLineHeight,
  narrativeTableColumnWidths,
  imageTagAlignment,
  cssMarginSides,
  takeCaptionedImageCells,
  splitLastNarrativeIntro,
  countNarrativeBlankLines,
} = require('../dist-electron/services/narrative-html.js');

const sample = '<h1>Adequacy: Adequate.</h1><div>Impression: To be typed.</div><div>hhdjdj</div>';
const chunks = splitNarrativeHeadingChunks(sample);
assert.equal(chunks[0], '<h1>Adequacy: Adequate.</h1>');
assert.match(chunks[1], /Impression/);
assert.equal(headingFontDelta('h1'), 6);
assert.equal(headingFontDelta('h2'), 5);
assert.equal(headingFontDelta('p'), 0);

const bodyFont = 10;
const h1Size = Math.max(bodyFont, bodyFont + headingFontDelta('h1'));
assert.equal(h1Size, 16, 'H1 must print larger than body text');

const doubleBreak = flattenNarrativePlainHtml('<div>line one<br></div><div>line two<br></div>');
assert.equal((doubleBreak.match(/<br\s*\/?>/gi) || []).length, 1, 'Enter once should become a single line break');

const stamped = '<div style="line-height:1">Bio-Rad</div><div style="line-height:1">CISTRON</div>';
assert.equal(dominantNarrativeLineHeight(stamped, 1.15), 1);
assert.equal(dominantNarrativeLineHeight('<p>plain</p>', 1.15), 1.15);

assert.deepEqual(narrativeTableColumnWidths(4, [16, 20, 18, 22]), ['auto', '*', 'auto', '*']);
assert.deepEqual(narrativeTableColumnWidths(2, [18, 80]), ['auto', '*']);
assert.deepEqual(narrativeTableColumnWidths(5, [20, 20, 20, 20, 8]), ['*', '*', '*', '*', '*']);

const wordWrap = collapseNarrativeHtmlTextWhitespace('<span>The\nequipment identified above was inspected and its functional performance was\nverified using the applicable manufacturer procedures.</span>');
assert.equal(wordWrap, '<span>The equipment identified above was inspected and its functional performance was verified using the applicable manufacturer procedures.</span>');
const wordFlat = flattenNarrativePlainHtml('<p class="MsoNormal"><span>Calibration\n  Date</span></p>');
assert.match(wordFlat, /Calibration Date/);
assert.doesNotMatch(wordFlat, /Calibration\s*\n\s*Date/);

const preKeep = collapseNarrativeHtmlTextWhitespace('<pre>line one\nline two</pre>');
assert.match(preKeep, /line one\nline two/);

const typedBreaks = flattenNarrativePlainHtml('<div style="line-height:1">Bio-Rad</div><div style="line-height:1">CISTRON</div>');
assert.equal((typedBreaks.match(/<br\s*\/?>/gi) || []).length, 1, 'typed Enter between two lines stays one break');

const letterBlocks = splitNarrativeFlowBlocks(
  '<div style="text-align:right">Date: 18<sup>th</sup> MAY 2026</div><div>To</div><div>The Medical Superintendent</div>'
);
assert.match(letterBlocks[0], /text-align:\s*right/i);
assert.match(letterBlocks[0], /Date:/);
assert.match(letterBlocks[1], />To</);
assert.match(letterBlocks[2], /Medical Superintendent/);

const nestedLetter = splitNarrativeFlowBlocks(
  '<div><div style="text-align:right">Date</div><div style="text-align:center">Subject: LIMS</div><div>To</div></div>'
);
assert.match(nestedLetter[0], /text-align:\s*right/i);
assert.match(nestedLetter[1], /text-align:\s*center/i);
assert.match(nestedLetter[2], />To</);

assert.equal(imageTagAlignment('<img data-align="center" src="x">'), 'center');
assert.equal(imageTagAlignment('<img class="narrative-img align-center" src="x">'), 'center');
assert.equal(imageTagAlignment('<img style="width:220px;height:auto;display:block;margin:0 auto 8px" src="x">'), 'center');
assert.equal(imageTagAlignment('<img class="align-right" style="margin:0 0 8px auto" src="x">'), 'right');
assert.equal(imageTagAlignment('<img style="width:160px;margin:0 0 8px auto" src="x">'), 'right');
assert.equal(imageTagAlignment('<img style="width:180px;margin:0 8px 8px 0" src="x">'), '');

const plain = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const leftPhotoParts = [
  { kind: 'html', html: '<p><b>Images — alignment, size, and captions must match typing</b></p><p><br></p><p>The following photograph is left-aligned. It must stay on the left of the PDF page, at the same width as typing, and must not drop to a placeholder.</p>' },
  { kind: 'image', html: '<img data-align="left" width="180" src="x">' },
];
assert.equal(takeCaptionedImageCells(leftPhotoParts, 0, plain), null, 'heading + sentence before a photo is not a caption');

const grossParts = [
  { kind: 'html', html: '<p style="text-align:center"><b>Gross</b></p><p style="text-align:center"><b>Microscopy</b></p>' },
  { kind: 'image', html: '<img width="200" src="g">' },
  { kind: 'image', html: '<img width="200" src="m">' },
];
const grossCells = takeCaptionedImageCells(grossParts, 0, plain);
assert.equal(grossCells.cells.length, 2);
assert.match(grossCells.cells[0].caption, /Gross/);
assert.match(grossCells.cells[1].caption, /Microscopy/);

const introSplit = splitLastNarrativeIntro(leftPhotoParts[0].html);
assert.match(introSplit.lead, /Images/);
assert.match(introSplit.intro, /left-aligned/);
assert.doesNotMatch(introSplit.intro, /Images/);

assert.deepEqual(cssMarginSides({ margin: '0cm 0cm 8pt 0cm' }), {
  top: '0cm',
  right: '0cm',
  bottom: '8pt',
  left: '0cm',
});
assert.deepEqual(cssMarginSides({ margin: '0cm 0cm 8pt 0cm', 'margin-bottom': '0cm' }), {
  top: '0cm',
  right: '0cm',
  bottom: '0cm',
  left: '0cm',
});
assert.deepEqual(cssMarginSides({ 'margin-bottom': '8.0pt' }), { bottom: '8.0pt' });

const extraEnters = splitNarrativeFlowBlocks('<p>a</p><p><br></p><p><br></p><p>b</p>');
assert.equal(extraEnters.length, 4, 'extra Enter paragraphs must stay as their own flow blocks');
assert.match(extraEnters[1], /<br/i);
assert.match(extraEnters[2], /<br/i);

const tripleBreak = flattenNarrativePlainHtml('<p>a<br><br><br>b</p>');
assert.equal((tripleBreak.match(/<br\s*\/?>/gi) || []).length, 3, 'extra Enter brs inside a paragraph must not be capped');

assert.equal(countNarrativeBlankLines('<p></p>'), 1);
assert.equal(countNarrativeBlankLines('<p><br></p>'), 1);
assert.equal(countNarrativeBlankLines('<p><br><br></p>'), 2);
assert.equal(countNarrativeBlankLines('<p>&nbsp;</p>'), 1);

console.log('narrative-html tests passed');

// Word tables: keep declared column widths (Word width includes cell padding).
{
  const { declaredTableColumnWidthsPt, fitDeclaredTableWidths, cssPaddingSides, longestWordWidthPt } = require('../dist-electron/services/narrative-html.js');
  const row = (ws) => ws.map((w) => ({ widthPt: w, colspan: 1 }));
  assert.deepEqual(declaredTableColumnWidthsPt([row([127.55, 127.55])], 2), [127.55, 127.55]);
  assert.equal(declaredTableColumnWidthsPt([row([127.55, null])], 2), null, 'missing width -> fallback heuristics');
  assert.equal(declaredTableColumnWidthsPt([[{ widthPt: 200, colspan: 2 }]], 2), null, 'colspan row cannot define columns');
  const fit = fitDeclaredTableWidths([100, 100], [10, 10], 535, 0.5);
  assert.deepEqual(fit.widths, [90, 90], 'narrow table keeps Word widths');
  const shrink = fitDeclaredTableWidths([400, 400], [10, 10], 401.5, 0.5);
  assert.ok(Math.abs(shrink.totalPt - 401.5) < 0.01, 'wide table shrinks to page');
  const minFit = fitDeclaredTableWidths([300, 45], [10, 10], 345.5, 0.5, [0, 44]);
  assert.ok(minFit.widths[1] >= 44 && Math.abs(minFit.totalPt - 345.5) < 0.01, 'narrow column grows to fit its longest word');
  assert.deepEqual(cssPaddingSides({ padding: '4.5pt 5.0pt', 'padding-left': '7pt' }), ['4.5pt', '5.0pt', '4.5pt', '7pt']);
  assert.ok(longestWordWidthPt('Status', 11, true) > 35);
  console.log('word table width tests passed');
}

// Word cell borders: follow each cell's own CSS.
{
  const { cssBorderSides, cssBorderColor } = require('../dist-electron/services/narrative-html.js');
  assert.equal(cssBorderSides({ padding: '0' }), null, 'no border declared');
  assert.deepEqual(cssBorderSides({ border: 'solid windowtext 1.0pt', 'border-left': 'none' }), [false, true, true, true]);
  assert.deepEqual(cssBorderSides({ border: 'none' }), [false, false, false, false], 'Word layout table cell');
  assert.deepEqual(cssBorderSides({ 'border-width': '1pt', 'border-top-style': 'solid', 'border-left-style': 'solid' }), [true, true, false, false]);
  assert.equal(cssBorderColor({ border: 'solid windowtext 1.0pt' }), '#000000');
  console.log('cell border tests passed');
}
{
  const { cssBorderSides } = require('../dist-electron/services/narrative-html.js');
  assert.deepEqual(cssBorderSides({ 'border-top': '1pt solid windowtext', 'border-bottom-width': '1pt', 'border-bottom-color': 'windowtext', 'border-left': 'none' }), [false, true, false, true], 'width+colour without style still draws (legacy saved pastes)');
  console.log('legacy border tests passed');
}

// Older saved reports: Word paste nested inside the editor's <p>; read it the way the browser does.
{
  const { normalizeNestedParagraphs, unwrapWordListMarkers } = require('../dist-electron/services/narrative-html.js');
  const ok = '<p style="a">One</p><table><tr><td><p>x</p></td></tr></table><ul><li>i</li></ul>';
  assert.equal(normalizeNestedParagraphs(ok), ok, 'well-formed HTML unchanged');
  assert.equal(
    normalizeNestedParagraphs('<p style="m0"><p style="mb8">To,</p> <p style="mb8">Lab</p></p>'),
    '<p style="m0"></p><p style="mb8">To,</p> <p style="mb8">Lab</p><p></p>',
    'nested paragraphs split like the browser parser'
  );
  assert.equal(normalizeNestedParagraphs('<p>a<b>bold<p>next</p></b></p>'), '<p>a<b>bold</b></p><p><b>next</b></p><p></p>', 'bold carried into the next paragraph like the browser');
  assert.match(unwrapWordListMarkers('<!--[if !supportLists]--><span>·<span>&nbsp;</span></span><!--[endif]-->'), /•/, 'Word bullet prints as a real bullet');
  console.log('nested paragraph + bullet tests passed');
}

// Content cut at a table can leave a wrapper <div> unclosed; inner paragraphs must keep their own spacing.
{
  const blocks = splitNarrativeFlowBlocks('<div style="x"> <p style="margin-bottom: 8pt">Caption</p> ');
  assert.equal(blocks.length, 1);
  assert.match(blocks[0], /^<p style="margin-bottom: 8pt">Caption<\/p>/, 'unclosed wrapper is stepped into');
  console.log('unclosed wrapper tests passed');
}

// Word writes line breaks as <br style="...">; a Shift+Enter blank line is two breaks and prints two lines.
{
  assert.equal(countNarrativeBlankLines('<p><span><br style="font-size: 11pt"> <!--[if !supportLineBreakNewLine]--><br style="font-size: 11pt"> <!--[endif]--></span></p>'), 2);
  assert.equal(countNarrativeBlankLines('<p><br></p>'), 1);
  assert.equal(flattenNarrativePlainHtml('<p>a<br style="x"></p>'), '<span>a</span>', 'trailing styled br is dropped like a plain one');
  console.log('styled line break tests passed');
}

{
  const { balancedListHtml, splitListItems, splitListItemParts } = require('../dist-electron/services/narrative-html.js');
  const nested = '<ul><li>a<ol><li>b</li></ol></li><ul><li>c</li></ul><li>d<img src="x"></li></ul>';
  assert.equal(balancedListHtml(nested + '<p>after</p>', 0), nested);
  assert.deepEqual(splitListItems(nested).map((x) => x.kind), ['item', 'list', 'item']);
  assert.deepEqual(splitListItemParts('a<ol><li>b</li></ol>').map((x) => x.kind), ['html', 'list']);
  assert.deepEqual(splitListItemParts('d<img src="x">').map((x) => x.kind), ['html', 'image']);
  console.log('nested list tests passed');
}
