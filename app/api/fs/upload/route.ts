import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { guestRefusal } from '@/lib/auth/guest';
import { createNode, nodeFor, writableFolder } from '@/lib/vfs';
import { audienceOf, notifyNode } from '@/lib/vfs/notify';
import { assertSpace } from '@/lib/vfs/quota';
import { prisma } from '@/lib/db';
import { audit } from '@/lib/audit';
import { Events } from '@/lib/socket/server';
import { created, badRequest, forbidden, unauthorized, handleApiError, getClientIp } from '@/lib/api';
import { isStorageConfigured, putObject } from '@/lib/storage';
import { MAX_UPLOAD_BYTES, MAX_TEXT_BYTES, isTextFile, decodeText } from '@/lib/files';

const tooLarge = (error: string) => NextResponse.json({ ok: false, error }, { status: 413 });

// POST /api/fs/upload — multipart form: file, parentId (optional)
// Text files are stored in the database (editable); other files in Supabase Storage.
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();
  const refusal = guestRefusal(session, 'Uploads');
  if (refusal) return forbidden(refusal);

  // Refuse oversized bodies before reading them into memory
  const length = Number(request.headers.get('content-length'));
  if (!length) return NextResponse.json({ ok: false, error: 'Content-Length is required' }, { status: 411 });
  // (Next.js also cuts request bodies off at 10 MB, because middleware runs on /api)
  if (length > MAX_UPLOAD_BYTES) return tooLarge('Files can be up to 10 MB');

  try {
    const form = await request.formData().catch(() => null);
    if (!form) return badRequest('The upload was incomplete, try again');
    const file = form.get('file');
    const parentId = form.get('parentId');
    if (!(file instanceof File)) return badRequest('No file was sent');
    if (parentId !== null && typeof parentId !== 'string') return badRequest('Invalid folder');
    if (file.size > MAX_UPLOAD_BYTES) return tooLarge('Files can be up to 10 MB');

    const name = file.name.trim();
    const mimeType = file.type || 'application/octet-stream';
    const bytes = await file.arrayBuffer();
    const text = isTextFile(name, mimeType) && file.size <= MAX_TEXT_BYTES ? decodeText(new Uint8Array(bytes)) : null;

    let node;
    if (text !== null) {
      node = await createNode({
        name, type: 'FILE', userId: session.userId, parentId: parentId || undefined,
        content: text, mimeType: file.type || 'text/plain',
      });
    } else {
      if (!isStorageConfigured()) {
        return NextResponse.json(
          { ok: false, error: 'Only text files can be uploaded: file storage is not set up on this server' },
          { status: 503 },
        );
      }
      // In a shared folder the file belongs to, and uses the space of, its owner
      const ownerId = parentId ? (await writableFolder(session.userId, parentId)).ownerId : session.userId;
      await assertSpace(ownerId, file.size, session.userId);

      node = await createNode({ name, type: 'FILE', userId: session.userId, parentId: parentId || undefined, mimeType });
      const key = `${node.ownerId}/${node.id}`;
      try {
        await putObject(key, bytes, mimeType);
        node = await prisma.fsNode.update({ where: { id: node.id }, data: { storageKey: key, size: file.size } });
      } catch (error) {
        await prisma.fsNode.delete({ where: { id: node.id } }).catch(() => {});
        throw error;
      }
    }

    await audit({
      userId: session.userId,
      action: 'FS_CREATE',
      resource: `fs_node:${node.id}`,
      metadata: { name: node.name, type: node.type, upload: true, size: node.size },
      ipAddress: getClientIp(request),
    });
    notifyNode(await audienceOf([node.id]), Events.FS_NODE_CREATED, node);
    return created({ node: nodeFor(session.userId, node) });
  } catch (error) {
    return handleApiError(error);
  }
}
