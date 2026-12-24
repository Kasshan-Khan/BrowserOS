'use client';

import { useMemo } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { DOC_FIELD, parseDocument } from '@/lib/docs/format';
import { documentExtensions } from './extensions';

/** Shows a stored document without opening it for editing. */
export default function DocumentPreview({ content }: { content: string }) {
  const json = useMemo(() => {
    const stored = parseDocument(content);
    if (!stored?.state) return null;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, stored.state);
    const result = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(DOC_FIELD));
    doc.destroy();
    return result;
  }, [content]);

  const editor = useEditor({
    extensions: documentExtensions,
    content: json,
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { class: 'doc-content' } },
  }, [json]);

  return json ? <EditorContent editor={editor} /> : <p>(empty)</p>;
}
