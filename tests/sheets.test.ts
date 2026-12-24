import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, toCsv } from '../lib/sheets/csv';
import { adjustFormula, cellName, columnName, parseRef, shiftFormula } from '../lib/sheets/formula';
import { Calculator, deleteAt, hasHeading, insertAt, setCells, sortRows } from '../lib/sheets/sheet';

/** The result of a formula in a cell next to the given table. */
const result = (formula: string, rows: string[][] = []) => {
  const row = rows.length;
  return new Calculator([...rows, [formula]]).text({ row, col: 0 });
};
const check = (cases: Record<string, string>, rows?: string[][]) => {
  for (const [formula, expected] of Object.entries(cases)) assert.equal(result(formula, rows), expected, formula);
};

test('CSV survives commas, quotes, line breaks and spaces', () => {
  const rows = [['name', 'note'], ['a,b', 'say "hi"'], ['two\nlines', ' spaces '], [], ['=A1&","', '1']];
  assert.deepEqual(parseCsv(toCsv(rows)), [['name', 'note'], ['a,b', 'say "hi"'], ['two\nlines', ' spaces '], [''], ['=A1&","', '1']]);
  assert.deepEqual(parseCsv('\ufeffa,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t"x\ty"', '\t'), [['a', 'b'], ['1', 'x\ty']]);
  assert.deepEqual(parseCsv('5" pipe,x'), [['5" pipe', 'x']]);
  assert.equal(toCsv([['a', '', ''], ['', ''], []]), 'a\n');
  assert.equal(toCsv([]), '');
});

test('cells have names', () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
  for (const col of [0, 25, 26, 700, 5000]) assert.equal(parseRef(cellName({ row: 4, col }))?.col, col);
  assert.equal(parseRef('A0'), null);
});

test('operators follow the usual order', () => {
  check({
    '=1+2*3': '7', '=(1+2)*3': '9', '=2^3^1': '8', '=-2^2': '4', '=10-4-3': '3', '=8/4/2': '1', '=50%*10': '5', '=1-50%': '0.5',
    '=0.1+0.2': '0.3', '=1/3': '0.333333333333', '="a"&1+1': 'a2', '=1=1': 'TRUE', '="A"="a"': 'TRUE', '=2>=3': 'FALSE', '=1<>2': 'TRUE', '="say ""hi"""': 'say "hi"',
  });
});

test('references and functions read the table', () => {
  const rows = [['apples', '3', '1.5'], ['pears', '10', '2'], ['apples', '7', ''], ['total', '', 'x']];
  check({
    '=B1*C1': '4.5', '=$B$2+b1': '13', '=SUM(B1:B4)': '20', '=SUM(B:B)': '#ERROR!', '=AVERAGE(C1:C4)': '1.75', '=MAX(B1:C4)': '10', '=MIN(B1:B3,-1)': '-1',
    '=COUNT(A1:C4)': '5', '=COUNTA(A1:C4)': '10', '=COUNTIF(A1:A4,"apples")': '2', '=COUNTIF(B1:B4,">5")': '2', '=COUNTIF(A1:A4,"*a*s")': '3', '=COUNTIF(A1:A4,"?????")': '2', '=COUNTIF(A1:A4,"<>*s")': '1',
    '=SUMIF(A1:A4,"APPLES",B1:B4)': '10', '=AVERAGEIF(A1:A3,"pears",B1:B3)': '10', '=VLOOKUP("pears",A1:C3,3)': '2', '=VLOOKUP("figs",A1:C3,3)': '#N/A',
    '=IF(B1>5,"many","few")': 'few', '=IF(B1<5,B2)': '10', '=IFERROR(1/0,"none")': 'none', '=AND(B1>1,B2>1)': 'TRUE', '=OR(B1>5,FALSE)': 'FALSE', '=NOT(TRUE)': 'FALSE',
    '=MEDIAN(B1:B3)': '7', '=Z99+1': '1', '=Z99': '', '=SUM(B1:B999999)': '20', '=SUM(A1:A5)': '#CYCLE!',
  }, rows);
});

test('text, rounding and dates', () => {
  check({
    '=UPPER("ab")&LOWER("CD")': 'ABcd', '=LEN("héllo🎉")': '6', '=LEFT("hello",2)&RIGHT("hello",1)&MID("hello",2,3)': 'heoell', '=RIGHT("abc",0)': '', '=TRIM("  a   b ")': 'a b',
    '=ROUND(1.005,2)': '1.01', '=ROUND(-2.5,0)': '-3', '=ROUND(1234,-2)': '1200', '=ROUNDUP(1.01,1)': '1.1', '=ROUNDDOWN(-1.99,1)': '-1.9', '=MOD(-1,3)': '2', '=INT(-1.5)': '-2',
    '=DAYS("2026-03-01","2026-02-01")': '28', '=YEAR("2026-12-24")': '2026', '=CONCAT("a",1,TRUE)': 'a1TRUE',
  });
  assert.match(result('=TODAY()'), /^\d{4}-\d\d-\d\d$/);
});

test('"1,200", "5%" and "TRUE" are values, other text is not', () => {
  const rows = [['1,200', '5%', 'TRUE', '12,34', '1.2.3', '-', '2026-01-05']];
  check({ '=A1+0': '1200', '=B1*100': '5', '=IF(C1,1,2)': '1', '=D1+0': '#VALUE!', '=COUNT(A1:G1)': '2' }, rows);
  assert.equal(new Calculator(rows).text({ row: 0, col: 6 }), '2026-01-05');
});

test('mistakes give an error in the cell, never an exception', () => {
  check({
    '=1/0': '#DIV/0!', '=A': '#NAME?', '=NOPE(1)': '#NAME?', '=constructor(1)': '#NAME?', '=toString()': '#NAME?', '=1+': '#ERROR!', '=(1': '#ERROR!', '=)': '#ERROR!', '=SUM(1,': '#ERROR!',
    '="open': '#ERROR!', '=1 2': '#ERROR!', '="a"+1': '#VALUE!', '=SQRT(-1)': '#NUM!', '=B1:C2': '#VALUE!', '=#REF!+1': '#REF!', '=VLOOKUP()': '#N/A', '=AVERAGE()': '#DIV/0!', '=9^999': '#NUM!',
    '=LEFT("a",-1)': '#VALUE!', '=': '=', '=MAX()': '0',
  });
  assert.equal(result(`=${'('.repeat(5000)}1`), '#ERROR!');
  assert.equal(result(`=${'-'.repeat(5000)}1`), '#ERROR!');
});

test('cycles are found, long chains are not one', () => {
  const calc = new Calculator([['=B1', '=C1', '=A1', '=A1+1'], ['=A2'], ['=SUM(A1:A4)']]);
  for (const ref of [{ row: 0, col: 0 }, { row: 0, col: 3 }, { row: 1, col: 0 }, { row: 2, col: 0 }]) assert.equal(calc.text(ref), '#CYCLE!');
  // The answer does not depend on which cell is asked first
  const again = new Calculator([['=B1', '=C1', '=A1', '=A1+1']]);
  assert.equal(again.text({ row: 0, col: 3 }), '#CYCLE!');
  assert.equal(again.text({ row: 0, col: 1 }), '#CYCLE!');

  const chain = Array.from({ length: 10_000 }, (_, i) => [i === 0 ? '1' : `=A${i}+1`]);
  assert.equal(new Calculator(chain).text({ row: 9999, col: 0 }), '10000');
});

test('copied formulas move along, "$" keeps them', () => {
  assert.equal(shiftFormula('=A1+$A1+A$1+$A$1', 2, 1), '=B3+$A3+B$1+$A$1');
  assert.equal(shiftFormula('=SUM(A1:B2)&"A1"', 1, 0), '=SUM(A2:B3)&"A1"');
  assert.equal(shiftFormula('=A1', -1, 0), '=#REF!');
  assert.equal(shiftFormula('A1', 5, 5), 'A1');
  assert.equal(shiftFormula('=LOG10(A1)', 1, 0), '=LOG10(A2)');
});

test('formulas follow inserted and deleted rows and columns', () => {
  assert.equal(adjustFormula('=A5+A1', 'row', 2, 1), '=A6+A1');
  assert.equal(adjustFormula('=SUM(A1:A5)', 'row', 2, -2), '=SUM(A1:A3)');
  assert.equal(adjustFormula('=SUM(A3:A4)', 'row', 2, -2), '=SUM(#REF!)');
  assert.equal(adjustFormula('=SUM(A3:A9)', 'row', 0, -4), '=SUM(A1:A5)');
  assert.equal(adjustFormula('=B1', 'col', 1, -1), '=#REF!');
  const rows = [['1'], ['2'], ['=SUM(A1:A2)']];
  assert.deepEqual(insertAt(rows, 'row', 1), [['1'], [], ['2'], ['=SUM(A1:A3)']]);
  assert.deepEqual(deleteAt(rows, 'row', 0), [['2'], ['=SUM(A1:A1)']]);
  assert.deepEqual(insertAt([['a', 'b']], 'col', 1), [['a', '', 'b']]);
  assert.deepEqual(rows, [['1'], ['2'], ['=SUM(A1:A2)']]); // the table before is still there, for undo
});

test('editing and sorting', () => {
  const rows = [['name', 'n'], ['b', '10'], ['a', ''], ['c', '9']];
  assert.deepEqual(setCells([['a']], [{ row: 1, col: 1, text: 'x' }]), [['a'], ['', 'x']]);
  assert.deepEqual(sortRows(rows, 1, false, true).map((r) => r[0]), ['name', 'c', 'b', 'a']);
  assert.deepEqual(sortRows(rows, 1, true, true).map((r) => r[0]), ['name', 'b', 'c', 'a']);
  assert.equal(hasHeading(rows), true);
  assert.equal(hasHeading(rows.slice(1)), false);
  assert.equal(hasHeading([['a'], ['b']]), false);
  assert.equal(hasHeading([]), false);
  assert.deepEqual(sortRows(rows.slice(1), 0, false, false).map((r) => r[0]), ['a', 'b', 'c']);
});
