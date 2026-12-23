import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atLeast, canRemove, levelFromChain, type AccessLink } from '../lib/vfs/access';

// The item itself first, then the folders above it up to the top
const chain = (...links: Array<[owner: string, level?: AccessLink['level']]>): AccessLink[] =>
  links.map(([ownerId, level], i) => ({ id: `n${i}`, ownerId, level: level ?? null }));

test('without a share only the owner has access', () => {
  assert.equal(levelFromChain('alice', chain(['alice'], ['alice'])), 'OWNER');
  assert.equal(levelFromChain('bob', chain(['alice'], ['alice'])), null);
  assert.equal(levelFromChain('bob', []), null); // no such item
});

test('sharing a folder gives access to everything inside it', () => {
  assert.equal(levelFromChain('bob', chain(['alice'], ['alice'], ['alice', 'VIEWER'])), 'VIEWER');
  assert.equal(levelFromChain('bob', chain(['alice'], ['alice', 'EDITOR'], ['alice'])), 'EDITOR');
});

test('the highest level wins, wherever it was given', () => {
  assert.equal(levelFromChain('bob', chain(['alice', 'EDITOR'], ['alice', 'VIEWER'])), 'EDITOR');
  assert.equal(levelFromChain('bob', chain(['alice', 'VIEWER'], ['alice', 'EDITOR'])), 'EDITOR');
});

test('the owner of a folder owns what others put in it', () => {
  assert.equal(levelFromChain('alice', chain(['bob'], ['alice'])), 'OWNER');
});

test('only someone who can edit the folder can take an item out of it', () => {
  assert.equal(canRemove('alice', chain(['alice'])), true);
  // Shared by itself: may be edited, not taken away
  assert.equal(canRemove('bob', chain(['alice', 'EDITOR'], ['alice'])), false);
  // Inside a folder shared for editing
  assert.equal(canRemove('bob', chain(['alice'], ['alice', 'EDITOR'])), true);
  assert.equal(canRemove('bob', chain(['alice'], ['alice', 'VIEWER'])), false);
  assert.equal(canRemove('bob', chain(['alice', 'EDITOR'], ['alice', 'VIEWER'])), false);
  assert.equal(canRemove('bob', []), false);
});

test('levels are ordered', () => {
  assert.equal(atLeast('OWNER', 'EDITOR'), true);
  assert.equal(atLeast('VIEWER', 'EDITOR'), false);
  assert.equal(atLeast(null, 'VIEWER'), false);
});
