import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { computeTextChange } from '../lib/collab/text-diff';
import { encodeTextAsUpdate, isValidCollabSessionId, isValidUpdate, textFromUpdate } from '../lib/collab/store';

function applyChange(text: string, before: string, after: string): string {
  const change = computeTextChange(before, after);
  if (!change) return text;
  return text.slice(0, change.index) + change.insert + text.slice(change.index + change.deleteCount);
}

test('computeTextChange describes typing, deleting and replacing', () => {
  assert.equal(computeTextChange('abc', 'abc'), null);
  assert.deepEqual(computeTextChange('abc', 'abXc'), { index: 2, deleteCount: 0, insert: 'X' });
  assert.deepEqual(computeTextChange('abc', 'ac'), { index: 1, deleteCount: 1, insert: '' });
  assert.deepEqual(computeTextChange('hello world', 'hello there'), { index: 6, deleteCount: 5, insert: 'there' });
  assert.deepEqual(computeTextChange('', 'new'), { index: 0, deleteCount: 0, insert: 'new' });
  assert.deepEqual(computeTextChange('aaa', 'aaaa'), { index: 3, deleteCount: 0, insert: 'a' });
});

test('computeTextChange round-trips random edits', () => {
  const alphabet = 'ab \n😀é';
  let seed = 42;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const randomText = (len: number) => Array.from({ length: len }, () => alphabet[rand(alphabet.length)]).join('');

  for (let i = 0; i < 2000; i++) {
    const before = randomText(rand(12));
    const at = rand(before.length + 1);
    const del = rand(before.length - at + 1);
    const after = before.slice(0, at) + randomText(rand(4)) + before.slice(at + del);
    assert.equal(applyChange(before, before, after), after);
  }
});

test('computeTextChange never splits an emoji', () => {
  const change = computeTextChange('a😀', 'a😃');
  assert.ok(change);
  assert.equal(change.index, 1);
  assert.equal(change.deleteCount, 2);
  assert.equal(change.insert, '😃');
});

test('seeded document round-trips its text', () => {
  const text = 'line one\nline two 😀';
  assert.equal(textFromUpdate(encodeTextAsUpdate(text)), text);
  assert.equal(textFromUpdate(encodeTextAsUpdate('')), '');
  assert.equal(isValidUpdate(encodeTextAsUpdate(text)), true);
});

test('malformed updates are rejected', () => {
  assert.equal(isValidUpdate(new Uint8Array([255, 255, 255, 255, 1, 2, 3])), false);
});

test('session id validation', () => {
  assert.equal(isValidCollabSessionId('clx1abc-cly2def-1734300000000'), true);
  assert.equal(isValidCollabSessionId('a:b'), false);
  assert.equal(isValidCollabSessionId('*'), false);
  assert.equal(isValidCollabSessionId(''), false);
  assert.equal(isValidCollabSessionId(42), false);
  assert.equal(isValidCollabSessionId('x'.repeat(201)), false);
});

// The core bug this replaces: two people typing at once used to overwrite
// each other's text (last full-document write won).
test('concurrent edits from two editors are both kept', () => {
  const seed = encodeTextAsUpdate('Hello world');

  const alice = new Y.Doc();
  const bob = new Y.Doc();
  Y.applyUpdate(alice, seed);
  Y.applyUpdate(bob, seed);

  const edit = (doc: Y.Doc, after: string) => {
    const ytext = doc.getText('content');
    const change = computeTextChange(ytext.toString(), after);
    if (!change) return null;
    let update: Uint8Array | null = null;
    const capture = (u: Uint8Array) => { update = u; };
    doc.on('update', capture);
    doc.transact(() => {
      if (change.deleteCount) ytext.delete(change.index, change.deleteCount);
      if (change.insert) ytext.insert(change.index, change.insert);
    });
    doc.off('update', capture);
    return update as Uint8Array | null;
  };

  // Both edit at the same time, before seeing each other's change
  const fromAlice = edit(alice, 'Hello brave world');
  const fromBob = edit(bob, 'Hello world!');
  assert.ok(fromAlice && fromBob);

  // Server relays in either order
  Y.applyUpdate(alice, fromBob);
  Y.applyUpdate(bob, fromAlice);

  assert.equal(alice.getText('content').toString(), 'Hello brave world!');
  assert.equal(bob.getText('content').toString(), 'Hello brave world!');

  // A late joiner gets the same document from the merged server log
  const merged = Y.mergeUpdates([seed, fromAlice, fromBob]);
  assert.equal(textFromUpdate(merged), 'Hello brave world!');
});
