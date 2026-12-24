// The file format of the Documents app (shared by server, UI and tests).
//
// A document is stored as its Yjs state, so edits that several people make at
// the same time can always be merged into it. The plain text next to it is
// for previews, the Terminal, and anything else that cannot read Yjs.

export const DOC_MIME = 'application/x-browseros-document';
export const DOC_EXTENSION = '.bdoc';
/** The shared type inside the Yjs document that holds the text. */
export const DOC_FIELD = 'default';

const TYPE = 'browseros-document';

export function isDocument(node: { mimeType?: string | null }): boolean {
  return node.mimeType === DOC_MIME;
}

export interface StoredDocument {
  text: string;
  state: Uint8Array | null; // null: a new, empty document
}

export function serializeDocument(state: Uint8Array, text: string): string {
  return JSON.stringify({ type: TYPE, version: 1, text, state: toBase64(state) });
}

/** Null when the content is not a document (damaged, or written by something else). */
export function parseDocument(content: string | null | undefined): StoredDocument | null {
  if (!content) return { text: '', state: null };
  try {
    const data = JSON.parse(content);
    if (data?.type !== TYPE || typeof data.state !== 'string') return null;
    return { text: typeof data.text === 'string' ? data.text : '', state: fromBase64(data.state) };
  } catch {
    return null;
  }
}

// Works in the browser and in Node, in pieces: spreading a large array into
// String.fromCharCode would overflow the stack
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
