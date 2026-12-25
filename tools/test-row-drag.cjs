// Order numbers used when tests, cards and departments are dragged in Report Typing, and the print order they give.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript');
const src = fs.readFileSync(path.join(__dirname, '../src/app/features/reports/row-drag.ts'), 'utf8');
const context = { exports: {}, window: {}, document: {} };
vm.runInNewContext(ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
const { movedOrder, distinctRanks, wholeRanks, stackedTops, nearestPlace } = context.exports;
const same = (a, b, note) => assert.deepEqual([...a], b, note);

same(movedOrder([true, true, true, true], 0, 2), [1, 2, 0, 3]);
same(movedOrder([false, true, true, false, true], 0, 2), [0, 2, 4, 3, 1], 'side headers keep their place');
same(distinctRanks([1, 1, 1]), [1, 1.001, 1.002], 'tests that share a number can still be moved');
same(distinctRanks([30, 10, 20]), [10, 20, 30]);
same(wholeRanks([0, 0, 5000]), [1, 2, 5000], 'cards: whole numbers, never 0');
same(wholeRanks([9999, 9999]), [9999, 10000]);
same(stackedTops([1, 2, 0], [30, 50, 20]), [70, 0, 50]);
assert.equal(nearestPlace([0, 40, 80], 55), 1);

const { ReportContentService } = require('../dist-electron/services/report-content.service.js');
const printed = rows => { const items = rows.map(x => ({ ...x })); ReportContentService.prototype.remapDenseSingleOverridesForPdf.call({}, items); return items.sort((a, b) => a.report_order_override - b.report_order_override || a.id - b.id).map(x => x.id).join(); };
const single = (id, order, master) => ({ id, test_id: id, department_name: 'Bio', report_order_override: order, master_report_order: master, report_order_overridden: 1 });
assert.equal(printed([single(1, 1.002, 1), single(2, 1, 1), single(3, 1.001, 1)]), '2,3,1', 'moved tests that share a Masters number print as typed');
assert.equal(printed([single(1, 20, 1000), single(2, 10, 2000), single(3, 3000, 3000)]), '2,1,3', 'older 10/20/30 orders still print as before');
console.log('row drag tests passed');
