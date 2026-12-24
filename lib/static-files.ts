import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

// Serves the app's scripts and styles, which scripts/build-server.mjs compressed
// when the app was built. Next.js would compress them again for every visitor,
// which takes most of a small server's processor time while a page loads.
//
// The names contain a hash of the content, so browsers may keep them forever.

const PREFIX = '/_next/static/';
const ENCODINGS = [['br', '.br'], ['gzip', '.gz']] as const;
const TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
};

/** URL path → suffix of the compressed file → content (about 1 MB in all). */
let files: Map<string, Map<string, Buffer>> | undefined;

export function loadStaticFiles(root = path.join(process.cwd(), '.next', 'static')): Map<string, Map<string, Buffer>> {
  const found = new Map<string, Map<string, Buffer>>();
  let names: string[] = [];
  try {
    names = readdirSync(root, { recursive: true }) as string[];
  } catch { /* not built */ }
  for (const name of names) {
    const suffix = path.extname(name);
    if (suffix !== '.br' && suffix !== '.gz') continue;
    const url = PREFIX + name.slice(0, -suffix.length).split(path.sep).join('/');
    if (!found.has(url)) found.set(url, new Map());
    found.get(url)!.set(suffix, readFileSync(path.join(root, name)));
  }
  return found;
}

/** Answers the request if it is for such a file; false leaves it to Next.js. */
export function serveStaticFile(req: IncomingMessage, res: ServerResponse): boolean {
  if (!req.url?.startsWith(PREFIX) || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  files ??= loadStaticFiles();

  let url = req.url.split('?', 1)[0];
  try { url = decodeURIComponent(url); } catch { return false; }
  const compressed = files.get(url);
  const type = TYPES[path.extname(url)];
  if (!compressed || !type) return false;

  const accepted = String(req.headers['accept-encoding'] ?? '').split(',').map((e) => e.trim());
  for (const [encoding, suffix] of ENCODINGS) {
    const body = compressed.get(suffix);
    // "br;q=0" means not accepted; anything with a quality is left to Next.js
    if (!body || !accepted.includes(encoding)) continue;
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Encoding': encoding,
      'Content-Length': body.byteLength,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Vary': 'Accept-Encoding',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }
  return false;
}
