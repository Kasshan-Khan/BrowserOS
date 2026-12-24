import { prisma } from '@/lib/db';
import { assertPermission } from '@/lib/rbac';
import { descendantIds } from '@/lib/vfs';
import { VfsError } from '@/lib/vfs/errors';
import { getObject } from '@/lib/storage';
import { isDocument } from '@/lib/docs/format';
import { saveDocument } from '@/lib/docs/store';
import { isTextFile } from '@/lib/files';
import { decodeDataUrl } from '@/lib/data-url';
import { uniquePath, zipName, type ZipEntry } from '@/lib/zip';

const MAX_ITEMS = 1000;
const MAX_BYTES = 100 * 1024 * 1024;

/**
 * What goes into a zip of the given files and folders, all of which the user
 * must be able to view. The contents are read one at a time, while the zip is
 * being sent.
 */
export async function zipEntries(userId: string, ids: string[]): Promise<{ name: string; entries: AsyncGenerator<ZipEntry> }> {
  const roots = [...new Set(ids)];
  for (const id of roots) await assertPermission(userId, id, 'VIEWER');

  const inside = (await Promise.all(roots.map(descendantIds))).flat();
  // Parents come before what is in them
  const order = [...new Set([...roots, ...inside])];
  if (order.length > MAX_ITEMS) throw new VfsError(`More than ${MAX_ITEMS} items cannot be downloaded at once`);
  const rows = await prisma.fsNode.findMany({ where: { id: { in: order }, isDeleted: false }, omit: { content: true } });
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (roots.some((id) => !byId.has(id))) throw new VfsError('File not found', 404);
  if (rows.reduce((sum, row) => sum + row.size, 0) > MAX_BYTES) throw new VfsError('More than 100 MB cannot be downloaded at once');

  const used = new Set<string>();
  const folders = new Map<string, string>(); // folder id → its path in the zip
  const items = order.flatMap((id) => {
    const node = byId.get(id);
    if (!node) return []; // deleted meanwhile
    const parent = (node.parentId && folders.get(node.parentId)) || '';
    const path = uniquePath(parent + zipName(node.name) + (node.type === 'DIRECTORY' ? '/' : ''), used);
    if (node.type === 'DIRECTORY') folders.set(id, path);
    return [{ node, path }];
  });

  async function* entries(): AsyncGenerator<ZipEntry> {
    for (const { node, path } of items) {
      if (node.type === 'DIRECTORY') {
        yield { path, data: new Uint8Array(), modified: node.updatedAt };
        continue;
      }
      if (node.storageKey) {
        yield { path, data: new Uint8Array(await (await getObject(node.storageKey)).arrayBuffer()), modified: node.updatedAt };
        continue;
      }
      // Documents: with the latest edits
      const content = (isDocument(node) ? await saveDocument(node.id) : null)?.content
        ?? (await prisma.fsNode.findUnique({ where: { id: node.id }, select: { content: true } }))?.content ?? '';
      const attachment = isTextFile(node.name, node.mimeType ?? '') ? null : decodeDataUrl(content);
      yield { path, data: attachment ? new Uint8Array(attachment) : Buffer.from(content, 'utf8'), modified: node.updatedAt };
    }
  }
  return { name: roots.length === 1 ? byId.get(roots[0])!.name : 'files', entries: entries() };
}
