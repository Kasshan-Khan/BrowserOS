import type * as YModule from 'yjs';
import { Y } from '@/lib/collab/yjs';
import { DOC_FIELD, serializeDocument } from '@/lib/docs/format';
import { mergeDocument } from '@/lib/docs/merge';

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'tasks'; items: string[] };

/** The content of a new document, made on the server. */
export function buildDocument(blocks: Block[]): string {
  const doc = new Y.Doc();
  const element = (name: string, attributes: Record<string, unknown>, ...children: Array<YModule.XmlElement | YModule.XmlText>) => {
    const el = new Y.XmlElement(name);
    // The editor stores numbers and booleans as they are, not as text
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value as string);
    el.insert(0, children);
    return el;
  };
  const paragraph = (text: string) => element('paragraph', {}, new Y.XmlText(text));

  doc.getXmlFragment(DOC_FIELD).insert(0, blocks.map((block) => {
    if (block.type === 'heading') return element('heading', { level: block.level }, new Y.XmlText(block.text));
    if (block.type === 'paragraph') return paragraph(block.text);
    return element('taskList', {}, ...block.items.map((item) => element('taskItem', { checked: false }, paragraph(item))));
  }));

  const { state, text } = mergeDocument(null, [Y.encodeStateAsUpdate(doc)]);
  doc.destroy();
  return serializeDocument(state, text);
}
