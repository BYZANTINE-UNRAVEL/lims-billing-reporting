const assert = require('node:assert/strict');
const { resultSpanPlan, normalizeResultSpanMode } = require('../dist-electron/shared/result-span.js');

const cols = ['test', 'result', 'unit', 'reference'];
const plan = (mode, unit, ref, join = true, columns = cols) => resultSpanPlan(mode, join, columns, columns.indexOf('result'),
  c => c === 'unit' ? !unit : c === 'reference' ? !ref : false, { unitEmpty: !unit, refEmpty: !ref });

assert.deepEqual(plan('both', '', ''), { span: 3, joinUnit: false });
assert.deepEqual(plan('both', '', '10 - 20'), { span: 1, joinUnit: false });
assert.deepEqual(plan('both', 'mg/dL', ''), { span: 1, joinUnit: false });
assert.deepEqual(plan('unit', '', '10 - 20'), { span: 2, joinUnit: false });
assert.deepEqual(plan('unit', 'mg/dL', ''), { span: 1, joinUnit: false });
assert.deepEqual(plan('reference', 'mg/dL', ''), { span: 3, joinUnit: true });
assert.deepEqual(plan('reference', 'mg/dL', '', false), { span: 1, joinUnit: false });
assert.deepEqual(plan('reference', 'mg/dL', '', true, ['test', 'result', 'reference', 'unit']), { span: 2, joinUnit: false });
assert.deepEqual(plan('either', '', '10 - 20'), { span: 2, joinUnit: false });
assert.deepEqual(plan('either', 'mg/dL', ''), { span: 3, joinUnit: true });
assert.deepEqual(plan('either', 'mg/dL', '10 - 20'), { span: 1, joinUnit: false });
assert.deepEqual(plan('off', '', ''), { span: 1, joinUnit: false });
assert.deepEqual(plan('both', '', '', true, ['test', 'unit']), { span: 1, joinUnit: false });
assert.equal(normalizeResultSpanMode(undefined), 'both');
assert.equal(normalizeResultSpanMode('EITHER'), 'either');
assert.equal(normalizeResultSpanMode('junk'), 'both');
console.log('result span tests passed');
