import type * as YModule from 'yjs';
import { Y } from '@/lib/collab/yjs';
import { DOC_FIELD } from '@/lib/docs/format';

// What the server does with documents. No database or Redis here, so it can
// be tested on its own (see lib/docs/store.ts for where they are kept).

const merge = (state: Uint8Array | null, updates: Uint8Array[]) => {
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, state);
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
};

/** The stored state plus later updates, as one state, and its text. */
export function mergeDocument(state: Uint8Array | null, updates: Uint8Array[]): { state: Uint8Array; text: string } {
  const doc = merge(state, updates);
  const result = { state: Y.encodeStateAsUpdate(doc), text: textOf(doc.getXmlFragment(DOC_FIELD)) };
  doc.destroy();
  return result;
}

/**
 * The update that turns the current document into an older one. It is an
 * ordinary edit (delete everything, insert the old content), so people who
 * have the document open simply see it change.
 */
export function replaceContent(current: Uint8Array, wanted: Uint8Array | null): Uint8Array {
  const doc = merge(current, []);
  const old = merge(wanted, []);
  const before = Y.encodeStateVector(doc);
  doc.transact(() => {
    const target = doc.getXmlFragment(DOC_FIELD);
    target.delete(0, target.length);
    target.insert(0, old.getXmlFragment(DOC_FIELD).toArray().map((node) => node.clone() as YModule.XmlElement));
  });
  const update = Y.encodeStateAsUpdate(doc, before);
  doc.destroy();
  old.destroy();
  return update;
}

const LINE_BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'horizontalRule', 'tableRow']);

function textOf(root: YModule.XmlFragment): string {
  let out = '';
  const walk = (node: unknown) => {
    if (node instanceof Y.XmlText) {
      for (const part of node.toDelta() as Array<{ insert: unknown }>) if (typeof part.insert === 'string') out += part.insert;
      return;
    }
    if (!(node instanceof Y.XmlFragment)) return;
    const name = node instanceof Y.XmlElement ? node.nodeName : '';
    if (name === 'hardBreak') out += '\n';
    if (name === 'listItem') out += '- ';
    if (name === 'taskItem') out += (node as YModule.XmlElement).getAttribute('checked') ? '[x] ' : '[ ] ';
    for (const child of node.toArray()) {
      walk(child);
      if (name === 'tableRow') out = out.replace(/\n+$/, '') + '\t';
    }
    if (LINE_BLOCKS.has(name)) out = out.replace(/\t$/, '') + '\n';
  };
  walk(root);
  return out.trimEnd();
}
