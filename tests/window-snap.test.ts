import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zoneAt, zoneRect, type SnapZone } from '../lib/window-snap';

test('the edges and corners of the screen are snap zones, the middle is not', () => {
  const at = (x: number, y: number) => zoneAt(x, y, 1280, 752);
  assert.equal(at(640, 400), null);
  assert.equal(at(0, 400), 'left');
  assert.equal(at(1279, 400), 'right');
  assert.equal(at(0, 10), 'top-left');
  assert.equal(at(1279, 740), 'bottom-right');
  assert.equal(at(640, 0), 'max');
  assert.equal(at(640, 751), null);
});

test('halves and quarters fill the screen without gaps or overlap', () => {
  const area = (zones: SnapZone[]) => zones.map((z) => zoneRect(z, 1281, 753)).reduce((sum, r) => sum + r.width * r.height, 0);
  assert.equal(area(['left', 'right']), 1281 * 753);
  assert.equal(area(['top-left', 'top-right', 'bottom-left', 'bottom-right']), 1281 * 753);
  assert.deepEqual(zoneRect('right', 1281, 753), { x: 640, y: 0, width: 641, height: 753 });
});
