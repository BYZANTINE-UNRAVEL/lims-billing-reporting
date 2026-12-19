/**
 * `dontBreakRows` keeps result rows whole, but pdfmake silently drops a row taller than the page.
 * Rows whose first cell has `breakableRow: true` (long interpretations) opt out and flow onto the next page;
 * every other row keeps pdfmake's own behaviour. Loaded once for the process.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const TableProcessor = require('pdfmake/src/tableProcessor');

const proto = TableProcessor?.prototype;
if (proto && typeof proto.beginRow === 'function' && !proto.__breakableRows) {
  const canBreak = (self: any, rowIndex: number) => self.dontBreakRows && rowIndex > 0
    && rowIndex >= (self.rowsWithoutPageBreak || 0)
    && self.tableNode?.table?.body?.[rowIndex]?.[0]?.breakableRow === true;
  const beginRow = proto.beginRow;
  const endRow = proto.endRow;
  // pdfmake also reads dontBreakRows while laying out the cells, so the opt-out spans beginRow..endRow.
  proto.beginRow = function (this: any, rowIndex: number, ...rest: any[]) {
    if (canBreak(this, rowIndex)) {
      this.dontBreakRows = false;
      this.__breakingRow = true;
    }
    return beginRow.call(this, rowIndex, ...rest);
  };
  proto.endRow = function (this: any, rowIndex: number, ...rest: any[]) {
    const result = endRow.call(this, rowIndex, ...rest);
    if (this.__breakingRow) {
      this.dontBreakRows = true;
      this.__breakingRow = false;
    }
    return result;
  };
  proto.__breakableRows = true;
}

export {};
