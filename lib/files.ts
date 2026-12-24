// Upload rules shared by the server routes and tests (no server-only imports).

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // per file
export const MAX_TEXT_BYTES = 1024 * 1024; // text files up to this size stay editable
export const DEFAULT_QUOTA_BYTES = 100 * 1024 * 1024; // uploaded files per user

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yml', 'yaml', 'toml', 'ini', 'log', 'env',
  'html', 'htm', 'css', 'scss', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'ps1', 'sql', 'svg',
]);

const extension = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** Text files are stored in the database so the text editor can open them. */
export function isTextFile(name: string, mimeType: string): boolean {
  return mimeType.startsWith('text/') || TEXT_EXTENSIONS.has(extension(name)) ||
    ['application/json', 'application/xml', 'application/javascript'].includes(mimeType);
}

/** Valid UTF-8 without NUL bytes: safe to keep as text. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Files the text editor cannot open: uploads, and other files sent in chats. */
export function opensInViewer(node: { name: string; mimeType?: string | null; storageKey?: string | null }): boolean {
  return Boolean(node.storageKey) || Boolean(node.mimeType && !isTextFile(node.name, node.mimeType));
}

const CODE_EXTENSIONS = new Set(['py', 'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'html', 'htm', 'css', 'json']);

/** Files that open in the Code app instead of the text editor. */
export const opensInCode = (name: string) => CODE_EXTENSIONS.has(extension(name));

// Types a browser can show without running anything. Everything else
// (HTML, SVG, XML…) is served as a download: shown inline from this origin
// it could run scripts with the viewer's session.
const INLINE_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp',
  'application/pdf',
  'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac', 'audio/mp4', 'audio/flac',
  'video/mp4', 'video/webm', 'video/ogg',
  'text/plain',
]);

export function isInlineSafe(mimeType: string | null | undefined): boolean {
  return INLINE_TYPES.has((mimeType ?? '').toLowerCase());
}

/** How the file viewer shows a file. */
export function viewerKind(mimeType: string | null | undefined): 'image' | 'pdf' | 'audio' | 'video' | 'other' {
  const m = (mimeType ?? '').toLowerCase();
  if (!isInlineSafe(m)) return 'other';
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('video/')) return 'video';
  return 'other';
}

/** Content-Disposition with the file name, safe for any characters. */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${parseFloat((bytes / 1024 ** i).toFixed(1))} ${sizes[i]}`;
}
