import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { DOC_FIELD, parseDocument, serializeDocument } from '../lib/docs/format';
import { mergeDocument, replaceContent } from '../lib/docs/merge';

/** A document the way the editor writes it. */
function write(fill: (root: Y.XmlFragment) => void, from?: Uint8Array): Uint8Array {
  const doc = new Y.Doc();
  if (from) Y.applyUpdate(doc, from);
  const before = Y.encodeStateVector(doc);
  fill(doc.getXmlFragment(DOC_FIELD));
  return from ? Y.encodeStateAsUpdate(doc, before) : Y.encodeStateAsUpdate(doc);
}
function block(name: string, text: string, attrs: Record<string, unknown> = {}) {
  const el = new Y.XmlElement(name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v as string);
  el.insert(0, [new Y.XmlText(text)]);
  return el;
}
const list = (...items: string[]) => {
  const ul = new Y.XmlElement('bulletList');
  ul.insert(0, items.map((t) => { const li = new Y.XmlElement('listItem'); li.insert(0, [block('paragraph', t)]); return li; }));
  return ul;
};

test('a document is stored with its text, and read back unchanged', () => {
  const state = write((root) => root.insert(0, [block('heading', 'Plan ✓', { level: 1 }), list('one', 'two')]));
  const merged = mergeDocument(state, []);
  assert.equal(merged.text, 'Plan ✓\n- one\n- two');
  const stored = parseDocument(serializeDocument(merged.state, merged.text));
  assert.deepEqual(stored?.state, merged.state);
  assert.equal(stored?.text, merged.text);
});

test('large documents survive the base64 round trip', () => {
  const state = new Uint8Array(300_000).map((_, i) => (i * 31) % 256);
  assert.deepEqual(parseDocument(serializeDocument(state, ''))?.state, state);
});

test('empty files are new documents; anything else is refused', () => {
  assert.deepEqual(parseDocument(''), { text: '', state: null });
  assert.equal(parseDocument('hello'), null);
  assert.equal(parseDocument('{"type":"other"}'), null);
  assert.equal(mergeDocument(null, []).text, '');
});

test('edits made at the same time merge, in any order and when applied twice', () => {
  const base = write((root) => root.insert(0, [block('paragraph', 'middle')]));
  const a = write((root) => root.insert(0, [block('paragraph', 'first')]), base);
  const b = write((root) => root.insert(root.length, [block('paragraph', 'last')]), base);
  assert.equal(mergeDocument(base, [a, b]).text, 'first\nmiddle\nlast');
  assert.equal(mergeDocument(base, [b, a, b]).text, 'first\nmiddle\nlast');
  const once = mergeDocument(base, [a, b]);
  assert.equal(mergeDocument(once.state, [a, b]).text, 'first\nmiddle\nlast');
});

test('an older version comes back as an ordinary edit, with its formatting', () => {
  const old = write((root) => root.insert(0, [block('heading', 'Old title', { level: 2 }), list('kept')]));
  const change = write((root) => { root.delete(0, root.length); root.insert(0, [block('paragraph', 'New text')]); }, old);
  const now = mergeDocument(old, [change]);
  assert.equal(now.text, 'New text');

  const restored = mergeDocument(now.state, [replaceContent(now.state, old)]);
  assert.equal(restored.text, 'Old title\n- kept');
  const doc = new Y.Doc();
  Y.applyUpdate(doc, restored.state);
  assert.equal((doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement).getAttribute('level' as never), 2);

  // Something typed meanwhile by someone else is not lost
  const typed = write((root) => root.insert(0, [block('paragraph', 'typed meanwhile')]), now.state);
  assert.match(mergeDocument(now.state, [replaceContent(now.state, old), typed]).text, /typed meanwhile/);
});

test('tasks and tables read well as text', () => {
  const state = write((root) => {
    const tasks = new Y.XmlElement('taskList');
    const item = new Y.XmlElement('taskItem');
    item.setAttribute('checked', true as never);
    item.insert(0, [block('paragraph', 'done')]);
    tasks.insert(0, [item]);
    const table = new Y.XmlElement('table');
    const row = new Y.XmlElement('tableRow');
    row.insert(0, ['a', 'b'].map((t) => { const c = new Y.XmlElement('tableCell'); c.insert(0, [block('paragraph', t)]); return c; }));
    table.insert(0, [row]);
    root.insert(0, [tasks, table]);
  });
  assert.equal(mergeDocument(state, []).text, '[x] done\na\tb');
});
