import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartData, ticks } from '@/lib/sheets/chart';
import { Calculator } from '@/lib/sheets/sheet';
import { parseCsv } from '@/lib/sheets/csv';

const chart = (csv: string, kind: 'columns' | 'line' = 'columns') => {
  const calc = new Calculator(parseCsv(csv));
  return chartData(calc, { top: 0, left: 0, bottom: 9999, right: 199 }, kind);
};

test('names come from the first row and column', () => {
  assert.deepEqual(chart('Month,Sales,Costs\nJan,10,7\nFeb,=B2*2,\nMar,oops,9'), {
    axis: 'Month', categories: ['Jan', 'Feb', 'Mar'],
    series: [{ name: 'Sales', values: [10, 20, null] }, { name: 'Costs', values: [7, null, 9] }],
    leftOut: { rows: 0, columns: 0 },
  });
});

test('years are names, other numbers are values', () => {
  const years = chart('Year,People\n2020,5\n2021,8\n2022,6')!;
  assert.deepEqual([years.categories, years.series.length], [['2020', '2021', '2022'], 1]);
  const pairs = chart('3,5\n9,8\n4,6')!;
  assert.deepEqual([pairs.categories, pairs.series.map((s) => s.name)], [['1', '2', '3'], ['Column A', 'Column B']]);
  assert.deepEqual(chart('5\n8\n6')!.series, [{ name: 'Column A', values: [5, 8, 6] }]);
  assert.deepEqual(chart('Score\n5\n8')!.series, [{ name: 'Score', values: [5, 8] }]);
});

test('nothing to show, and too much of it', () => {
  assert.equal(chart(''), null);
  assert.equal(chart('a,b\nc,d'), null);
  const wide = chart(`${Array.from({ length: 12 }, (_, i) => `c${i}`).join(',')}\n${'1,'.repeat(11)}1`)!;
  assert.deepEqual([wide.series.length, wide.leftOut.columns], [8, 4]);
  const long = Array.from({ length: 100 }, (_, i) => (i * 7) % 13).join('\n');
  assert.deepEqual([chart(long)!.categories.length, chart(long)!.leftOut.rows, chart(long, 'line')!.categories.length], [60, 40, 100]);
});

test('axes have round numbers around all values', () => {
  assert.deepEqual(ticks([3, 47], true), [0, 10, 20, 30, 40, 50]);
  assert.deepEqual(ticks([-12, 30], true), [-20, -10, 0, 10, 20, 30]);
  assert.deepEqual(ticks([1000, 1040], false), [1000, 1010, 1020, 1030, 1040]);
  assert.deepEqual(ticks([0.1, 0.3], true), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(ticks([5], true), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(ticks([0], true), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(ticks([-5], false), [-5, -4, -3, -2, -1, 0]);
});
