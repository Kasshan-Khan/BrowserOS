import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDrawing, serializeDrawing, simplify, straighten, type Shape } from '../lib/draw/drawing';

const shapes: Shape[] = [
  { kind: 'pen', color: '#1e1e2e', size: 4, points: [1, 2, 3, 4, 5, 6] },
  { kind: 'box', color: '#d20f39', size: 2, points: [0, 0, 10, 10], fill: true },
  { kind: 'text', color: '#d20f39', size: 2, points: [5, 5], text: 'Héllo "x"' },
];

test('a drawing is read as it was saved', () => {
  assert.deepEqual(parseDrawing(serializeDrawing(shapes)), shapes);
  assert.deepEqual(parseDrawing(''), []);
});

test('other files are not drawings, and damaged shapes are left out', () => {
  for (const text of ['hello', '{}', '[]', 'null', '{"type":"browseros-drawing"}']) assert.equal(parseDrawing(text), null, text);
  const bad = [null, { ...shapes[0], points: [1] }, { ...shapes[0], points: [1, null] }, { ...shapes[0], color: 'url(x)' }, { ...shapes[0], size: 1e9 }, { ...shapes[1], points: [1, 2] }, { ...shapes[2], text: 5 }, { ...shapes[0], kind: 'x' }];
  assert.deepEqual(parseDrawing(serializeDrawing([...bad, shapes[0]] as Shape[])), [shapes[0]]);
});

test('lines keep their corners and lose the points between them', () => {
  const straight = Array.from({ length: 100 }, (_, i) => [i, i]).flat();
  assert.deepEqual(simplify(straight), [0, 0, 99, 99]);
  assert.deepEqual(simplify([0, 0, 50, 0.2, 100, 0, 100, 50, 100, 100]), [0, 0, 100, 0, 100, 100]);
  assert.deepEqual(simplify([3, 3]), [3, 3]);
  const circle = Array.from({ length: 5000 }, (_, i) => [Math.cos(i / 796) * 300, Math.sin(i / 796) * 300]).flat();
  const less = simplify(circle);
  assert.ok(less.length > 40 && less.length < 200, String(less.length));
});

test('Shift makes squares and straight lines', () => {
  assert.deepEqual(straighten('box', [0, 0, 10, -4]), [0, 0, 10, -10]);
  assert.deepEqual(straighten('line', [0, 0, 100, 8]), [0, 0, 100, 0]);
  assert.deepEqual(straighten('arrow', [10, 10, 60, 55]).map((n) => Math.abs(n - 10)).slice(2).every((n, _, all) => n === all[0]), true);
});
