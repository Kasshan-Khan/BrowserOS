// Spreadsheet formulas: text → tokens → a tree → a value. No eval(): only the
// functions and operators below exist.

export class SheetError {
  constructor(readonly code: '#VALUE!' | '#DIV/0!' | '#REF!' | '#NAME?' | '#N/A' | '#NUM!' | '#CYCLE!' | '#ERROR!') {}
}
export type Value = number | string | boolean | null | SheetError;

export interface Ref { row: number; col: number }

// ─── Cell names ───────────────────────────────────────────────────────────────

export function columnName(col: number): string {
  let name = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export const cellName = ({ row, col }: Ref) => `${columnName(col)}${row + 1}`;

const REF = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})$/;

export function parseRef(text: string): (Ref & { fixedCol: boolean; fixedRow: boolean }) | null {
  const m = REF.exec(text);
  if (!m) return null;
  const col = [...m[2].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  return { row: Number(m[4]) - 1, col, fixedCol: m[1] === '$', fixedRow: m[3] === '$' };
}

// ─── Tokens ───────────────────────────────────────────────────────────────────

type TokenType = 'number' | 'text' | 'ref' | 'name' | 'function' | 'error' | 'op' | 'space';
interface Token { type: TokenType; text: string }

const TOKENS: Array<[TokenType, RegExp]> = [
  ['space', /\s+/y],
  ['text', /"(?:[^"]|"")*"/y],
  ['error', /#(?:REF!|VALUE!|DIV\/0!|NAME\?|N\/A|NUM!)/y],
  ['ref', /\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?![\w.(])/y],
  ['number', /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y],
  ['function', /[A-Za-z][\w.]*(?=\s*\()/y],
  ['name', /[A-Za-z_][\w.]*/y],
  ['op', /<=|>=|<>|[-+*/^&=<>%(),:;]/y],
];

export function tokenize(formula: string): Token[] | null {
  const tokens: Token[] = [];
  let at = 0;
  next: while (at < formula.length) {
    for (const [type, pattern] of TOKENS) {
      pattern.lastIndex = at;
      const m = pattern.exec(formula);
      if (!m) continue;
      tokens.push({ type, text: m[0] });
      at = pattern.lastIndex;
      continue next;
    }
    return null;
  }
  return tokens;
}

// ─── The tree ─────────────────────────────────────────────────────────────────

export type Node =
  | { kind: 'value'; value: Value }
  | { kind: 'cell'; ref: Ref }
  | { kind: 'range'; from: Ref; to: Ref }
  | { kind: 'call'; name: string; args: Node[] }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'unary'; op: '-' | '+' | '%'; of: Node };

const PRECEDENCE: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 6 };
const MAX_DEPTH = 100;

/** The tree for a formula without its "=", or an error when it makes no sense. */
export function parseFormula(formula: string): Node | SheetError {
  const all = tokenize(formula);
  if (!all) return new SheetError('#ERROR!');
  const tokens = all.filter((t) => t.type !== 'space');
  let at = 0;
  let depth = 0;
  const peek = () => tokens[at]?.text;
  const fail = (): never => { throw new SheetError('#ERROR!'); };
  const expect = (text: string) => { if (tokens[at++]?.text !== text) fail(); };

  function expression(min: number): Node {
    if (++depth > MAX_DEPTH) fail();
    let left = operand();
    for (;;) {
      const op = peek();
      if (op === '%') { at++; left = { kind: 'unary', op, of: left }; continue; }
      const level = tokens[at]?.type === 'op' ? PRECEDENCE[op] : undefined;
      if (!level || level < min) break;
      at++;
      left = { kind: 'binary', op, left, right: expression(level + 1) };
    }
    depth--;
    return left;
  }

  function operand(): Node {
    const token = tokens[at++];
    if (!token) return fail();
    switch (token.type) {
      case 'number': return { kind: 'value', value: Number(token.text) };
      case 'text': return { kind: 'value', value: token.text.slice(1, -1).replace(/""/g, '"') };
      case 'error': return { kind: 'value', value: new SheetError(token.text as SheetError['code']) };
      case 'ref': {
        const from = parseRef(token.text)!;
        if (peek() !== ':') return { kind: 'cell', ref: { row: from.row, col: from.col } };
        at++;
        const to = tokens[at++];
        if (to?.type === 'error') return { kind: 'value', value: new SheetError('#REF!') };
        if (to?.type !== 'ref') return fail();
        const end = parseRef(to.text)!;
        return {
          kind: 'range',
          from: { row: Math.min(from.row, end.row), col: Math.min(from.col, end.col) },
          to: { row: Math.max(from.row, end.row), col: Math.max(from.col, end.col) },
        };
      }
      case 'function': {
        const args: Node[] = [];
        expect('(');
        if (peek() === ')') at++;
        else for (;;) {
          args.push(peek() === ',' || peek() === ')' ? { kind: 'value', value: null } : expression(0));
          const separator = tokens[at++]?.text;
          if (separator === ')') break;
          if (separator !== ',' && separator !== ';') fail();
        }
        return { kind: 'call', name: token.text.toUpperCase(), args };
      }
      case 'name': {
        const name = token.text.toUpperCase();
        return { kind: 'value', value: name === 'TRUE' ? true : name === 'FALSE' ? false : new SheetError('#NAME?') };
      }
      default:
        if (token.text === '(') {
          const inner = expression(0);
          expect(')');
          return inner;
        }
        // -2^2 is 4 in spreadsheets: the sign belongs to the number
        if (token.text === '-' || token.text === '+') {
          if (++depth > MAX_DEPTH) fail();
          const of = operand();
          depth--;
          return { kind: 'unary', op: token.text, of };
        }
        return fail();
    }
  }

  try {
    const tree = expression(0);
    return at === tokens.length ? tree : new SheetError('#ERROR!');
  } catch (err) {
    if (err instanceof SheetError) return err;
    throw err;
  }
}

/** Every cell a formula reads. */
export function* references(node: Node): Generator<{ from: Ref; to: Ref }> {
  if (node.kind === 'cell') yield { from: node.ref, to: node.ref };
  else if (node.kind === 'range') yield node;
  else if (node.kind === 'call') for (const arg of node.args) yield* references(arg);
  else if (node.kind === 'binary') { yield* references(node.left); yield* references(node.right); }
  else if (node.kind === 'unary') yield* references(node.of);
}

// ─── Values ───────────────────────────────────────────────────────────────────

const NUMBER = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:[eE][+-]?\d+)?%?$/;

/** What a cell without a formula holds: "1,200", "5%" and "-3.5" are numbers. */
export function parseLiteral(text: string): Value {
  if (text === '') return null;
  const t = text.trim();
  if (/\d/.test(t) && NUMBER.test(t)) {
    const n = Number(t.replace(/,/g, '').replace('%', ''));
    if (Number.isFinite(n)) return t.endsWith('%') ? n / 100 : n;
  }
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  return text;
}

/** How a result is shown; 0.1+0.2 is 0.3 here. */
export function formatValue(value: Value): string {
  if (value === null) return '';
  if (value instanceof SheetError) return value.code;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return typeof value === 'number' ? String(Number(value.toPrecision(12))) : value;
}

function toNumber(value: Value): number {
  if (value instanceof SheetError) throw value;
  if (value === null) return 0;
  const parsed = typeof value === 'string' ? parseLiteral(value) : value;
  if (typeof parsed === 'boolean') return parsed ? 1 : 0;
  if (typeof parsed !== 'number') throw new SheetError('#VALUE!');
  return parsed;
}

function toText(value: Value): string {
  if (value instanceof SheetError) throw value;
  return formatValue(value);
}

function toBoolean(value: Value): boolean {
  if (typeof value === 'string' && !/^(true|false)$/i.test(value)) throw new SheetError('#VALUE!');
  return typeof value === 'string' ? /^true$/i.test(value) : toNumber(value) !== 0;
}

/** Below 0, 0 or above 0. Numbers come before text, text before TRUE and FALSE. */
export function compareValues(a: Value, b: Value): number {
  if (a instanceof SheetError) throw a;
  if (b instanceof SheetError) throw b;
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const rank = (v: Value) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'string') return a.localeCompare(b as string, undefined, { sensitivity: 'accent' });
  return Number(a) - Number(b);
}

// ─── Functions ────────────────────────────────────────────────────────────────

/** An argument: one value, or the rows of a range. */
type Arg = { value: Value } | { rows: Value[][] };

const single = (arg: Arg | undefined): Value => (!arg ? null : 'value' in arg ? arg.value : arg.rows[0]?.[0] ?? null);
const cells = (arg: Arg): Value[] => ('value' in arg ? [arg.value] : arg.rows.flat());

/** Numbers of all arguments; text in a range is skipped, like in every spreadsheet. */
function numbers(args: Arg[]): number[] {
  const found: number[] = [];
  for (const arg of args) {
    if ('value' in arg) { if (arg.value !== null) found.push(toNumber(arg.value)); continue; }
    for (const row of arg.rows) for (const v of row) {
      if (v instanceof SheetError) throw v;
      if (typeof v === 'number') found.push(v);
    }
  }
  return found;
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** "*" stands for any text, "?" for one character. Not a regular expression: some patterns would take forever. */
function matchesWildcards(value: string, pattern: string): boolean {
  let [v, p, star, resume] = [0, 0, -1, 0];
  while (v < value.length) {
    if (pattern[p] === '*') { star = p++; resume = v; }
    else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === value[v])) { v++; p++; }
    else if (star >= 0) { p = star + 1; v = ++resume; } // let the last "*" take one more
    else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

/** ">5", "<>done", "app*" or a plain value, as in COUNTIF. */
function criterion(value: Value): (v: Value) => boolean {
  if (typeof value !== 'string') return (v) => v !== null && compareValues(v, value) === 0;
  const [, op, rest] = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(value)!;
  const wanted = parseLiteral(rest);
  if (!op || op === '=' || op === '<>') {
    let equal: (v: Value) => boolean;
    if (typeof wanted === 'string' && /[*?]/.test(wanted)) {
      equal = (v) => typeof v === 'string' && matchesWildcards(v.toLowerCase(), wanted.toLowerCase());
    } else equal = (v) => (wanted === null ? v === null || v === '' : v !== null && compareValues(v, wanted) === 0);
    return op === '<>' ? (v) => !equal(v) : equal;
  }
  return (v) => {
    if (typeof v !== typeof wanted) return false;
    const c = compareValues(v, wanted);
    return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  };
}

/** The values next to the cells that match, for SUMIF and AVERAGEIF. */
function matching([range, wanted, values]: Arg[]): number[] {
  if (!range || !wanted) throw new SheetError('#N/A');
  const matches = criterion(single(wanted));
  const from = values ? cells(values) : cells(range);
  return cells(range).flatMap((v, i) => {
    if (v instanceof SheetError || !matches(v)) return [];
    const found = from[i] ?? null;
    if (found instanceof SheetError) throw found;
    return typeof found === 'number' ? [found] : [];
  });
}

function rounded(args: Arg[], how: (n: number) => number): number {
  const n = toNumber(single(args[0]));
  const digits = Math.trunc(toNumber(single(args[1])));
  if (Math.abs(digits) > 15) return n;
  // Shifts the decimal point in the text, so that 1.005 is not 1.00499999…
  const shift = (x: number, by: number) => { const [m, e = '0'] = String(x).split('e'); return Number(`${m}e${Number(e) + by}`); };
  return Math.sign(n) * shift(how(shift(Math.abs(n), digits)), -digits);
}

const DAY_MS = 86_400_000;
const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function toDate(value: Value): number {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(toText(value));
  if (!m) throw new SheetError('#VALUE!');
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

const nonEmpty = (list: number[]) => { if (list.length === 0) throw new SheetError('#DIV/0!'); return list; };
const text = (args: Arg[], i: number) => toText(single(args[i]));
const number = (args: Arg[], i: number, otherwise = 0) => (args[i] ? toNumber(single(args[i])) : otherwise);
function count(args: Arg[], i: number, otherwise: number) {
  const n = Math.trunc(number(args, i, otherwise));
  if (n < 0) throw new SheetError('#VALUE!');
  return n;
}

const FUNCTIONS: Record<string, (args: Arg[]) => Value> = {
  SUM: (a) => sum(numbers(a)),
  PRODUCT: (a) => numbers(a).reduce((x, y) => x * y, 1),
  AVERAGE: (a) => { const n = nonEmpty(numbers(a)); return sum(n) / n.length; },
  MEDIAN: (a) => {
    const n = nonEmpty(numbers(a)).sort((x, y) => x - y);
    const mid = n.length >> 1;
    return n.length % 2 ? n[mid] : (n[mid - 1] + n[mid]) / 2;
  },
  MIN: (a) => numbers(a).reduce((x, y) => Math.min(x, y), Infinity).valueOf(),
  MAX: (a) => numbers(a).reduce((x, y) => Math.max(x, y), -Infinity).valueOf(),
  COUNT: (a) => a.flatMap(cells).filter((v) => typeof v === 'number').length,
  COUNTA: (a) => a.flatMap(cells).filter((v) => v !== null && v !== '').length,
  COUNTBLANK: (a) => a.flatMap(cells).filter((v) => v === null || v === '').length,
  COUNTIF: ([range, wanted]) => {
    if (!range || !wanted) throw new SheetError('#N/A');
    const matches = criterion(single(wanted));
    return cells(range).filter((v) => !(v instanceof SheetError) && matches(v)).length;
  },
  SUMIF: (a) => sum(matching(a)),
  AVERAGEIF: (a) => { const n = nonEmpty(matching(a)); return sum(n) / n.length; },
  AND: (a) => a.flatMap(cells).filter((v) => v !== null).every(toBoolean),
  OR: (a) => a.flatMap(cells).filter((v) => v !== null).some(toBoolean),
  NOT: (a) => !toBoolean(single(a[0])),
  ABS: (a) => Math.abs(number(a, 0)),
  INT: (a) => Math.floor(number(a, 0)),
  ROUND: (a) => rounded(a, Math.round),
  ROUNDUP: (a) => rounded(a, Math.ceil),
  ROUNDDOWN: (a) => rounded(a, Math.floor),
  SQRT: (a) => Math.sqrt(number(a, 0)),
  POWER: (a) => number(a, 0) ** number(a, 1),
  MOD: (a) => {
    const [n, by] = [number(a, 0), number(a, 1)];
    if (by === 0) throw new SheetError('#DIV/0!');
    return n - by * Math.floor(n / by);
  },
  PI: () => Math.PI,
  LEN: (a) => Array.from(text(a, 0)).length,
  UPPER: (a) => text(a, 0).toUpperCase(),
  LOWER: (a) => text(a, 0).toLowerCase(),
  TRIM: (a) => text(a, 0).trim().replace(/\s+/g, ' '),
  LEFT: (a) => Array.from(text(a, 0)).slice(0, count(a, 1, 1)).join(''),
  RIGHT: (a) => { const n = count(a, 1, 1); return n === 0 ? '' : Array.from(text(a, 0)).slice(-n).join(''); },
  MID: (a) => { const from = Math.max(1, count(a, 1, 1)); return Array.from(text(a, 0)).slice(from - 1, from - 1 + count(a, 2, 1)).join(''); },
  CONCAT: (a) => a.flatMap(cells).map(toText).join(''),
  TODAY: () => isoDate(new Date()),
  DAYS: (a) => Math.round((toDate(single(a[0])) - toDate(single(a[1]))) / DAY_MS),
  YEAR: (a) => new Date(toDate(single(a[0]))).getUTCFullYear(),
  MONTH: (a) => new Date(toDate(single(a[0]))).getUTCMonth() + 1,
  DAY: (a) => new Date(toDate(single(a[0]))).getUTCDate(),
  VLOOKUP: ([wanted, table, column, sorted]) => {
    if (!table || !('rows' in table)) throw new SheetError('#N/A');
    const key = single(wanted);
    if (key instanceof SheetError) throw key;
    const col = Math.trunc(toNumber(single(column))) - 1;
    if (col < 0 || col >= (table.rows[0]?.length ?? 0)) throw new SheetError('#REF!');
    // With TRUE as the last argument: the last row that is not above the key
    const nearest = sorted ? toBoolean(single(sorted)) : false;
    let found: Value[] | undefined;
    for (const row of table.rows) {
      if (row[0] === null || row[0] instanceof SheetError) continue;
      const c = compareValues(row[0], key);
      if (c === 0) { found = row; if (!nearest) break; }
      else if (nearest && c < 0) found = row;
    }
    if (!found) throw new SheetError('#N/A');
    return found[col];
  },
};
FUNCTIONS.CONCATENATE = FUNCTIONS.CONCAT;
FUNCTIONS.AVG = FUNCTIONS.AVERAGE;

export const FUNCTION_NAMES = [...Object.keys(FUNCTIONS), 'IF', 'IFERROR'].sort();

// ─── Evaluation ───────────────────────────────────────────────────────────────

export function evaluate(node: Node, read: (ref: Ref) => Value, size: { rows: number; cols: number }): Value {
  /** The cells of a range that exist: A1:A1000000 is not a million lookups. */
  function argument(n: Node): Arg {
    if (n.kind !== 'range') return { value: run(n) };
    const rows: Value[][] = [];
    const lastRow = Math.max(n.from.row, Math.min(n.to.row, size.rows - 1));
    const lastCol = Math.min(n.to.col, Math.max(n.from.col, size.cols - 1));
    for (let row = n.from.row; row <= lastRow; row++) {
      const line: Value[] = [];
      for (let col = n.from.col; col <= lastCol; col++) line.push(read({ row, col }));
      rows.push(line);
    }
    return { rows };
  }

  function run(n: Node): Value {
    switch (n.kind) {
      case 'value':
        if (n.value instanceof SheetError) throw n.value;
        return n.value;
      case 'cell': {
        const value = read(n.ref);
        if (value instanceof SheetError) throw value;
        return value;
      }
      case 'range': throw new SheetError('#VALUE!'); // a range is not one value
      case 'unary': {
        const value = toNumber(run(n.of));
        return n.op === '-' ? -value : n.op === '%' ? value / 100 : value;
      }
      case 'binary': {
        const [a, b] = [run(n.left), run(n.right)];
        switch (n.op) {
          case '&': return toText(a) + toText(b);
          case '=': return compareValues(a, b) === 0;
          case '<>': return compareValues(a, b) !== 0;
          case '<': return compareValues(a, b) < 0;
          case '>': return compareValues(a, b) > 0;
          case '<=': return compareValues(a, b) <= 0;
          case '>=': return compareValues(a, b) >= 0;
        }
        const [x, y] = [toNumber(a), toNumber(b)];
        if (n.op === '/' && y === 0) throw new SheetError('#DIV/0!');
        return n.op === '+' ? x + y : n.op === '-' ? x - y : n.op === '*' ? x * y : n.op === '/' ? x / y : x ** y;
      }
      case 'call': {
        // These two do not need all of their arguments
        if (n.name === 'IF') {
          if (n.args.length < 2) throw new SheetError('#N/A');
          if (toBoolean(run(n.args[0]))) return run(n.args[1]);
          return n.args[2] ? run(n.args[2]) : false;
        }
        if (n.name === 'IFERROR') {
          try { return run(n.args[0] ?? { kind: 'value', value: null }); } catch (err) {
            if (!(err instanceof SheetError)) throw err;
            return n.args[1] ? run(n.args[1]) : null;
          }
        }
        const fn = Object.hasOwn(FUNCTIONS, n.name) ? FUNCTIONS[n.name] : null;
        if (!fn) throw new SheetError('#NAME?');
        return fn(n.args.map(argument));
      }
    }
  }

  try {
    const value = run(node);
    if (typeof value !== 'number' || Number.isFinite(value)) return value;
    // MIN and MAX of nothing are 0
    return node.kind === 'call' && (node.name === 'MIN' || node.name === 'MAX') ? 0 : new SheetError('#NUM!');
  } catch (err) {
    if (err instanceof SheetError) return err;
    throw err;
  }
}

// ─── Changing references ──────────────────────────────────────────────────────

function mapReferences(text: string, change: (tokens: Token[], at: number) => { text: string; used: number } | null): string {
  if (!text.startsWith('=')) return text;
  const tokens = tokenize(text.slice(1));
  if (!tokens) return text;
  let result = '=';
  for (let i = 0; i < tokens.length; i++) {
    const changed = tokens[i].type === 'ref' ? change(tokens, i) : null;
    result += changed ? changed.text : tokens[i].text;
    if (changed) i += changed.used - 1;
  }
  return result;
}

const refText = (r: { row: number; col: number; fixedCol: boolean; fixedRow: boolean }) =>
  r.row < 0 || r.col < 0 ? '#REF!' : `${r.fixedCol ? '$' : ''}${columnName(r.col)}${r.fixedRow ? '$' : ''}${r.row + 1}`;

/** A formula copied to another cell: its references move along, except those with "$". */
export function shiftFormula(text: string, rows: number, cols: number): string {
  return mapReferences(text, (tokens, at) => {
    const ref = parseRef(tokens[at].text)!;
    return { used: 1, text: refText({ ...ref, row: ref.fixedRow ? ref.row : ref.row + rows, col: ref.fixedCol ? ref.col : ref.col + cols }) };
  });
}

/** A formula after rows or columns were inserted (count > 0) or deleted (count < 0) at an index. */
export function adjustFormula(text: string, axis: 'row' | 'col', index: number, count: number): string {
  const lost = -count; // number of deleted ones
  const isLost = (n: number) => count < 0 && n >= index && n < index + lost;
  const moved = (n: number) => (n < index ? n : n + count);
  return mapReferences(text, (tokens, at) => {
    const from = parseRef(tokens[at].text)!;
    const to = tokens[at + 1]?.text === ':' && tokens[at + 2]?.type === 'ref' ? parseRef(tokens[at + 2].text)! : null;
    if (!to) return { used: 1, text: isLost(from[axis]) ? '#REF!' : refText({ ...from, [axis]: moved(from[axis]) }) };
    // A range gets smaller when part of it is deleted
    const [first, last] = from[axis] <= to[axis] ? [from, to] : [to, from];
    const start = isLost(first[axis]) ? index : moved(first[axis]);
    const end = isLost(last[axis]) ? index - 1 : moved(last[axis]);
    return { used: 3, text: start > end ? '#REF!' : `${refText({ ...first, [axis]: start })}:${refText({ ...last, [axis]: end })}` };
  });
}
