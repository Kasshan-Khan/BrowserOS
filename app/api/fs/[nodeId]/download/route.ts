import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { readFile } from '@/lib/vfs';
import { unauthorized, badRequest, handleApiError } from '@/lib/api';
import { getObject } from '@/lib/storage';
import { isInlineSafe, contentDisposition, isTextFile } from '@/lib/files';
import { decodeDataUrl } from '@/lib/data-url';

type Params = { params: Promise<{ nodeId: string }> };

// GET /api/fs/:nodeId/download[?download=1] — the file's bytes, for anyone who can view it
export async function GET(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const { node } = await readFile(session.userId, nodeId);
    if (node.type !== 'FILE') return badRequest('Folders cannot be downloaded');

    const wantDownload = new URL(request.url).searchParams.get('download') === '1';
    // Only types that cannot run scripts are shown inline; HTML, SVG and the
    // rest are always downloads, so an upload can never act on this origin
    const inline = !wantDownload && isInlineSafe(node.mimeType);
    const headers = new Headers({
      'Content-Type': inline ? node.mimeType! : 'application/octet-stream',
      'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', node.name),
      'X-Content-Type-Options': 'nosniff',
      // The browser may keep the file, but asks every time whether it changed
      // and whether it may still be seen
      'Cache-Control': 'private, no-cache',
      ETag: `"${node.id}-${(node.contentAt ?? node.updatedAt).getTime()}"`,
    });
    // Content-Security-Policy for this route is set in next.config.mjs

    if (!wantDownload && request.headers.get('if-none-match')?.includes(headers.get('ETag')!)) {
      return new NextResponse(null, { status: 304, headers });
    }

    if (node.storageKey) {
      const object = await getObject(node.storageKey);
      const length = object.headers.get('content-length');
      if (length) headers.set('Content-Length', length);
      return new NextResponse(object.body, { status: 200, headers });
    }
    // Files sent in chats are kept as data: URLs in the database
    const attachment = isTextFile(node.name, node.mimeType ?? '') ? null : decodeDataUrl(node.content ?? '');
    if (attachment) {
      headers.set('Content-Length', String(attachment.byteLength));
      return new NextResponse(attachment, { status: 200, headers });
    }
    const body = node.content ?? '';
    headers.set('Content-Length', String(Buffer.byteLength(body, 'utf8')));
    return new NextResponse(body, { status: 200, headers });
  } catch (error) {
    return handleApiError(error);
  }
}
