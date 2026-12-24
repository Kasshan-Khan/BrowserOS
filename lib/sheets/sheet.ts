import { adjustFormula, compareValues, evaluate, formatValue, parseFormula, parseLiteral, references, SheetError, type Node, type Ref, type Value } from './formula';

export type Rows = string[][];

export const MAX_ROWS = 10_000;
export const MAX_COLS = 200;

/** Calculates the values of a table; one is made anew for every change. */
export class Calculator {
  private values = new Map<string, Value>();
  private trees = new Map<string, Node | SheetError>();
  readonly size: { rows: number; cols: number };

  constructor(private rows: Rows) {
    this.size = { rows: rows.length, cols: rows.reduce((max, r) => Math.max(max, r.length), 0) };
  }

  private raw({ row, col }: Ref): string { return this.rows[row]?.[col] ?? ''; }

  private tree(ref: Ref, key: string): Node | SheetError {
    let tree = this.trees.get(key);
    if (!tree) this.trees.set(key, (tree = parseFormula(this.raw(ref).slice(1))));
    return tree;
  }

  /**
   * First calculates everything the cell needs, with a list instead of
   * recursion: a column of 10,000 running totals is a chain that long.
   */
  value(ref: Ref): Value {
    const key = (r: Ref) => `${r.row},${r.col}`;
    const known = this.values.get(key(ref));
    if (known !== undefined) return known;

    const open = new Set<string>(); // being calculated: meeting one again is a cycle
    const todo: Array<{ ref: Ref; ready: boolean }> = [{ ref, ready: false }];
    while (todo.length > 0) {
      const item = todo[todo.length - 1];
      const k = key(item.ref);
      if (!item.ready && this.values.has(k)) { todo.pop(); continue; }
      const raw = this.raw(item.ref);
      if (!raw.startsWith('=') || raw.length === 1) {
        this.values.set(k, parseLiteral(raw));
        todo.pop();
        continue;
      }
      const tree = this.tree(item.ref, k);
      if (tree instanceof SheetError) {
        this.values.set(k, tree);
        todo.pop();
        continue;
      }
      if (item.ready) {
        open.delete(k);
        if (!this.values.has(k)) this.values.set(k, evaluate(tree, (r) => this.values.get(key(r)) ?? null, this.size));
        todo.pop();
        continue;
      }
      item.ready = true;
      open.add(k);
      for (const { from, to } of references(tree)) {
        for (let row = from.row; row <= Math.min(to.row, this.size.rows - 1); row++) {
          for (let col = from.col; col <= Math.min(to.col, this.size.cols - 1); col++) {
            const need = key({ row, col });
            if (open.has(need)) this.values.set(k, new SheetError('#CYCLE!'));
            else if (!this.values.has(need)) todo.push({ ref: { row, col }, ready: false });
          }
        }
      }
    }
    return this.values.get(key(ref)) ?? null;
  }

  text(ref: Ref): string { return formatValue(this.value(ref)); }
}

// ─── Changes; each returns a new table and leaves the old one as it is ────────

export function setCells(rows: Rows, changes: Array<Ref & { text: string }>): Rows {
  const next = [...rows];
  const copied = new Set<number>();
  for (const { row, col, text } of changes) {
    if (row >= MAX_ROWS || col >= MAX_COLS) continue;
    while (next.length <= row) { copied.add(next.length); next.push([]); }
    if (!copied.has(row)) { next[row] = [...next[row]]; copied.add(row); }
    const line = next[row];
    while (line.length <= col) line.push('');
    line[col] = text;
  }
  return next;
}

export function insertAt(rows: Rows, axis: 'row' | 'col', index: number, count = 1): Rows {
  const adjusted = rows.map((r) => r.map((c) => adjustFormula(c, axis, index, count)));
  if (axis === 'row') {
    if (index < adjusted.length) adjusted.splice(index, 0, ...Array.from({ length: count }, () => []));
    return adjusted.slice(0, MAX_ROWS);
  }
  return adjusted.map((r) => (index < r.length ? [...r.slice(0, index), ...Array<string>(count).fill(''), ...r.slice(index)] : r).slice(0, MAX_COLS));
}

export function deleteAt(rows: Rows, axis: 'row' | 'col', index: number, count = 1): Rows {
  const adjusted = rows.map((r) => r.map((c) => adjustFormula(c, axis, index, -count)));
  if (axis === 'row') {
    adjusted.splice(index, count);
    return adjusted;
  }
  return adjusted.map((r) => r.filter((_, col) => col < index || col >= index + count));
}

/** Whether the first row names the columns: only text, with numbers somewhere below. */
export function hasHeading(rows: Rows): boolean {
  const calc = new Calculator(rows);
  const isText = (c: string, col: number) => !c || typeof calc.value({ row: 0, col }) === 'string';
  return !!rows[0]?.some(Boolean) && rows[0].every(isText) &&
    rows.slice(1).some((r, i) => r.some((c, col) => c && typeof calc.value({ row: i + 1, col }) === 'number'));
}

/** Sorts whole rows by one column, empty cells last. */
export function sortRows(rows: Rows, col: number, descending: boolean, keepFirst: boolean): Rows {
  const calc = new Calculator(rows);
  const head = keepFirst ? rows.slice(0, 1) : [];
  const body = rows.slice(head.length).map((row, i) => ({ row, value: calc.value({ row: i + head.length, col }) }));
  const isEmpty = (v: Value) => v === null || v === '' || v instanceof SheetError;
  body.sort((a, b) => {
    if (isEmpty(a.value) || isEmpty(b.value)) return Number(isEmpty(a.value)) - Number(isEmpty(b.value));
    return compareValues(a.value, b.value) * (descending ? -1 : 1);
  });
  return [...head, ...body.map((b) => b.row)];
}
