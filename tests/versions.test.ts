import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_VERSION_BYTES, shouldKeepVersion } from '../lib/vfs/version-rules';

const now = new Date('2026-12-24T12:00:00Z');
const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000);
const content = (over = {}) => ({ size: 100, savedAt: minutesAgo(0.1), savedBy: 'ana', createdAt: minutesAgo(600), ...over });

test('autosaves of one editing session are not kept', () => {
  assert.equal(shouldKeepVersion(content(), minutesAgo(2), 'ana', now), false);
  assert.equal(shouldKeepVersion(content({ createdAt: minutesAgo(3) }), null, 'ana', now), false);
});

test('content is kept after a pause, and every few minutes in a long session', () => {
  assert.equal(shouldKeepVersion(content({ savedAt: minutesAgo(5) }), minutesAgo(6), 'ana', now), true);
  assert.equal(shouldKeepVersion(content(), minutesAgo(10), 'ana', now), true);
  assert.equal(shouldKeepVersion(content({ createdAt: minutesAgo(11) }), null, 'ana', now), true);
});

test('content is kept when someone else takes over', () => {
  assert.equal(shouldKeepVersion(content(), minutesAgo(1), 'ben', now), true);
  // Files from before authors were recorded
  assert.equal(shouldKeepVersion(content({ savedBy: null }), null, 'ana', now), true);
});

test('empty and very large contents are not kept', () => {
  assert.equal(shouldKeepVersion(content({ size: 0 }), null, 'ben', now), false);
  assert.equal(shouldKeepVersion(content({ size: MAX_VERSION_BYTES + 1 }), null, 'ben', now), false);
});
