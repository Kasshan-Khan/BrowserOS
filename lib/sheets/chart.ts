import { columnName, type Ref } from './formula';
import type { Calculator } from './sheet';

// What a chart of some cells shows. Pure functions, tested.

export type ChartKind = 'columns' | 'bars' | 'line';
export interface Range { top: number; bottom: number; left: number; right: number }

export interface ChartData {
  /** What the names along the axis are; empty when the table does not say */
  axis: string;
  categories: string[];
  series: Array<{ name: string; values: Array<number | null> }>;
  /** Rows or columns that are in the range but not in the chart */
  leftOut: { rows: number; columns: number };
}

export const MAX_SERIES = 8; // more colors cannot be told apart
export const MAX_POINTS: Record<ChartKind, number> = { columns: 60, bars: 200, line: 2000 };

/** Reads a chart from cells: names in the first column and row, where there are any. */
export function chartData(calc: Calculator, range: Range, kind: ChartKind): ChartData | null {
  const bottom = Math.min(range.bottom, calc.size.rows - 1);
  const right = Math.min(range.right, calc.size.cols - 1);
  const number = (ref: Ref) => { const v = calc.value(ref); return typeof v === 'number' && Number.isFinite(v) ? v : null; };
  const rowsFrom = (top: number) => Array.from({ length: Math.max(0, bottom - top + 1) }, (_, i) => top + i);
  const columns = Array.from({ length: Math.max(0, right - range.left + 1) }, (_, i) => range.left + i);
  if (columns.length === 0 || bottom < range.top) return null;

  // A heading: text above numbers
  const isHeading = columns.some((col) => number({ row: range.top, col }) === null && calc.text({ row: range.top, col }) !== '' &&
    rowsFrom(range.top + 1).some((row) => number({ row, col }) !== null)) &&
    columns.slice(1).every((col) => number({ row: range.top, col }) === null);
  const first = range.top + (isHeading ? 1 : 0);
  const rows = rowsFrom(first).filter((row) => columns.some((col) => calc.text({ row, col }) !== ''));

  // Names: a first column with text, or with evenly rising whole numbers like years
  const start = rows.map((row) => number({ row, col: range.left }));
  const step = start.length > 2 ? (start[1] ?? 0) - (start[0] ?? 0) : 0;
  const counts = step > 0 && start.every((n, i) => n !== null && Number.isInteger(n) && (i === 0 || n - start[i - 1]! === step));
  const named = columns.length > 1 && (counts || start.some((n, i) => n === null && calc.text({ row: rows[i], col: range.left }) !== ''));

  const withNumbers = columns.slice(named ? 1 : 0).filter((col) => rows.some((row) => number({ row, col }) !== null));
  if (rows.length === 0 || withNumbers.length === 0) return null;
  const shownRows = rows.slice(0, MAX_POINTS[kind]);
  const shownColumns = withNumbers.slice(0, MAX_SERIES);
  return {
    axis: named && isHeading ? calc.text({ row: range.top, col: range.left }) : '',
    categories: shownRows.map((row) => (named ? calc.text({ row, col: range.left }) : String(row + 1))),
    series: shownColumns.map((col) => ({
      name: (isHeading && calc.text({ row: range.top, col })) || `Column ${columnName(col)}`,
      values: shownRows.map((row) => number({ row, col })),
    })),
    leftOut: { rows: rows.length - shownRows.length, columns: withNumbers.length - shownColumns.length },
  };
}

/** Round numbers for an axis that covers all values; bars always start at zero. */
export function ticks(values: number[], withZero: boolean, wanted = 5): number[] {
  let min = Math.min(...values, ...(withZero ? [0] : []));
  let max = Math.max(...values, ...(withZero ? [0] : []));
  if (min === max) { if (min > 0) min = 0; else if (max < 0) max = 0; else max = 1; }
  const rough = (max - min) / wanted;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999) ?? 10 * power;
  const from = Math.floor(min / step + 1e-9);
  const to = Math.ceil(max / step - 1e-9);
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}
