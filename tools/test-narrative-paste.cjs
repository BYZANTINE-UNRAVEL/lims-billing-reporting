'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const src = fs.readFileSync(path.join(__dirname, '../src/app/shared/narrative-paste-html.ts'), 'utf8');
const { outputText } = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const context = { exports: {}, module: { exports: {} } };
context.module.exports = context.exports;
vm.runInNewContext(outputText, context);
const { normalizePastedNarrativeHtml, isMicrosoftWordHtml, preparePastedNarrativeHtml } = context.exports;

const typed = '<div>To</div><div>The Medical Superintendent</div>';
assert.equal(normalizePastedNarrativeHtml(typed), typed, 'typed HTML must stay untouched');
assert.equal(isMicrosoftWordHtml(typed), false);

const word = `
<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<style>
p.MsoNormal, li.MsoNormal, div.MsoNormal {
  margin-top:0cm;
  margin-right:0cm;
  margin-bottom:8.0pt;
  margin-left:0cm;
  line-height:107%;
  font-size:11.0pt;
  font-family:"Calibri",sans-serif;
}
</style>
</head>
<body>
<p class=MsoNormal>To</p>
<p class=MsoNormal style="margin-bottom:0cm">The Medical Superintendent</p>
<p class=MsoNormal>Subject: LIMS</p>
</body>
</html>`;

assert.equal(isMicrosoftWordHtml(word), true);
const baked = normalizePastedNarrativeHtml(word);
assert.match(baked, /margin-bottom:\s*8pt/i, 'Word Normal style space-after must be inlined');
assert.match(baked, /margin-bottom:\s*0pt/i, 'inline no-spacing must win over MsoNormal');
assert.match(baked, /font-size:\s*9pt/i);
assert.match(baked, /font-family:\s*Roboto/i);
assert.doesNotMatch(baked, /Calibri/i);
assert.match(baked, /line-height:\s*1\.07/);
assert.doesNotMatch(baked, /MsoNormal/);
assert.doesNotMatch(baked, /<style/i);
assert.doesNotMatch(baked, /^<span style="font-family/i, 'Word paste must keep p/div blocks, not wrap in a span');

const first = baked.match(/<p[^>]*>To<\/p>/i)?.[0] || '';
const second = baked.match(/<p[^>]*>The Medical Superintendent<\/p>/i)?.[0] || '';
assert.match(first, /margin-bottom:\s*8pt/i);
assert.match(second, /margin-bottom:\s*0pt/i);

const inlineOnly = '<p class="MsoNormal" style="margin:0cm 0cm 8.0pt 0cm">Hello</p>';
const inlineBaked = normalizePastedNarrativeHtml(inlineOnly);
assert.match(inlineBaked, /margin-bottom:\s*8pt/i);
assert.match(inlineBaked, /margin-top:\s*0pt/i);

const fragment = preparePastedNarrativeHtml(
  '<html><body><!--StartFragment--><p style="text-align:justify;font-size:9pt">Hello</p><p><br></p><!--EndFragment--></body></html>'
);
assert.equal(fragment, '<p style="text-align:justify;font-size:9pt">Hello</p><p><br></p>');
assert.doesNotMatch(fragment, /<html|<body|StartFragment/i);

const extraSpaces = normalizePastedNarrativeHtml(`
<html xmlns:o="urn:schemas-microsoft-com:office:office">
<body>
<p class=MsoNormal>Name:&nbsp;&nbsp;&nbsp;Hemanathan</p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
</body>
</html>`);
assert.match(extraSpaces, /Name:&nbsp;&nbsp;&nbsp;Hemanathan/);
assert.match(extraSpaces, /<p[^>]*>&nbsp;<\/p>/);

console.log('narrative-paste tests passed');

// Word stylesheet lives inside <!-- --> in <style>; it must survive so MsoNormal spacing is kept.
{
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style><!--
 p.MsoNormal, li.MsoNormal, div.MsoNormal {margin-top:0cm; margin-bottom:8.0pt; line-height:107%; font-size:11.0pt;}
--></style></head><body><!--StartFragment--><p class=MsoNormal>To,<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp; </span></span></span><![endif]>Item</p><!--EndFragment--></body></html>`;
  const out = normalizePastedNarrativeHtml(word, { fontFamily: 'Roboto', fontSize: 11 });
  assert.match(out, /<p style="[^"]*margin-bottom: 8pt[^"]*line-height: 1\.07/, 'MsoNormal spacing from Word stylesheet kept');
  assert.match(out, /•/, 'Word Symbol bullet becomes a real bullet');
  console.log('word stylesheet paste tests passed');
}
