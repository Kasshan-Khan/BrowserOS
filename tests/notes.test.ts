import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeNoteName, isNamedAfter, noteLabel, noteTitle } from '../lib/notes';

test('a note is named after its first line with text', () => {
  assert.equal(noteTitle('Shopping\nmilk'), 'Shopping');
  assert.equal(noteTitle('\n\n  # Plans / ideas  \nx'), 'Plans ideas');
  assert.equal(noteTitle(''), 'New note');
  assert.equal(noteTitle('...'), 'New note');
  assert.equal(noteTitle('../../etc'), 'etc');
  assert.equal(Array.from(noteTitle('🎉'.repeat(100))).length, 60);
});

test('a note that was given another name keeps it', () => {
  assert.equal(isNamedAfter('Shopping.txt', 'Shopping\nmilk'), true);
  assert.equal(isNamedAfter('Shopping 2.txt', 'Shopping'), true);
  assert.equal(isNamedAfter('Groceries.txt', 'Shopping'), false);
  assert.equal(isNamedAfter('Shopping list.txt', 'Shopping'), false);
  assert.equal(isNamedAfter('New note.txt', ''), true);
});

test('names are numbered when they are taken', () => {
  assert.equal(freeNoteName('A', []), 'A.txt');
  assert.equal(freeNoteName('A', ['A.txt', 'A 2.txt']), 'A 3.txt');
  assert.equal(noteLabel('A 3.txt'), 'A 3');
});
