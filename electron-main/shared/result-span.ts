/** When the printed result also takes the empty Unit / Reference cells after it. */
export type ResultSpanMode = 'off' | 'both' | 'unit' | 'reference' | 'either';
export const RESULT_SPAN_MODES: ResultSpanMode[] = ['off', 'both', 'unit', 'reference', 'either'];

/** Unknown or missing value = 'both' (only when the unit and the reference are both empty). */
export function normalizeResultSpanMode(value: unknown): ResultSpanMode {
  const v = String(value ?? '').trim().toLowerCase();
  return (RESULT_SPAN_MODES as string[]).includes(v) ? v as ResultSpanMode : 'both';
}

/**
 * How many cells a result takes (itself plus the empty cells right after it), and whether the unit joins the value.
 * The value can only run into cells that follow it, so with Result | Unit | Reference and no reference, the
 * Reference cell is reached only when the unit joins the value (or the unit is empty too).
 */
export function resultSpanPlan(
  mode: ResultSpanMode,
  joinUnitAllowed: boolean,
  cols: string[],
  resultAt: number,
  emptyAt: (col: string) => boolean,
  state: { unitEmpty: boolean; refEmpty: boolean }
): { span: number; joinUnit: boolean } {
  const { unitEmpty, refEmpty } = state;
  const applies = mode === 'both' ? unitEmpty && refEmpty
    : mode === 'unit' ? unitEmpty
    : mode === 'reference' ? refEmpty
    : mode === 'either' ? unitEmpty || refEmpty
    : false;
  if (resultAt < 0 || !applies) return { span: 1, joinUnit: false };
  const count = (empty: (col: string) => boolean) => {
    let span = 1;
    while (resultAt + span < cols.length && empty(cols[resultAt + span])) span++;
    return span;
  };
  const unitAt = cols.indexOf('unit');
  if (joinUnitAllowed && (mode === 'reference' || mode === 'either') && refEmpty && !unitEmpty && unitAt > resultAt) {
    const joined = count(col => col === 'unit' || emptyAt(col));
    // Only worth it when the value then reaches past the Unit cell.
    if (resultAt + joined - 1 > unitAt) return { span: joined, joinUnit: true };
  }
  return { span: count(emptyAt), joinUnit: false };
}
