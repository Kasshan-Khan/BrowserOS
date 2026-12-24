import { prisma } from '@/lib/db';
import { assertPermission } from '@/lib/rbac';
import { VfsError } from '@/lib/vfs/errors';
import { isDocument } from '@/lib/docs/format';
import { opensInViewer } from '@/lib/files';

// Limits keep one request small enough for the server's memory
export const MAX_FOLDER_FILES = 200;
export const MAX_FOLDER_BYTES = 3 * 1024 * 1024;
const MAX_DEPTH = 5;
const MAX_ROWS = 2000;

export interface FolderFiles {
  path: string;
  files: Array<{ id: string; path: string; content: string }>;
  folders: Array<{ id: string; path: string }>;
  truncated: boolean;
}

interface Row {
  id: string;
  path: string;
  name: string;
  type: 'FILE' | 'DIRECTORY';
  size: number;
  mimeType: string | null;
  storageKey: string | null;
}

/** The text files in a folder and below it, nearest first. null: the user's top level. */
export async function readFolderFiles(userId: string, folderId: string | null): Promise<FolderFiles> {
  let path = '/';
  if (folderId) {
    await assertPermission(userId, folderId, 'VIEWER');
    const folder = await prisma.fsNode.findUnique({ where: { id: folderId }, omit: { content: true } });
    if (!folder || folder.isDeleted) throw new VfsError('Folder not found', 404);
    if (folder.type !== 'DIRECTORY') throw new VfsError('This is not a folder');
    path = folder.ownerId === userId ? folder.path : `/${folder.name}`;
  }

  // Everything in a folder has the folder's owner and access
  const rows = await prisma.$queryRaw<Row[]>`
    WITH RECURSIVE down AS (
      SELECT id, name, name::text AS path, type, size, "mimeType", "storageKey", 1 AS depth
      FROM fs_nodes
      WHERE "isDeleted" = false AND CASE
        WHEN ${folderId}::text IS NULL THEN "parentId" IS NULL AND "ownerId" = ${userId}
        ELSE "parentId" = ${folderId} END
      UNION ALL
      SELECT c.id, c.name, down.path || '/' || c.name, c.type, c.size, c."mimeType", c."storageKey", down.depth + 1
      FROM fs_nodes c JOIN down ON c."parentId" = down.id
      WHERE c."isDeleted" = false AND down.depth < ${MAX_DEPTH}
    )
    SELECT id, name, path, type::text AS type, size, "mimeType", "storageKey"
    FROM down ORDER BY depth, path LIMIT ${MAX_ROWS}`;

  const folders = rows.filter((r) => r.type === 'DIRECTORY').map(({ id, path: p }) => ({ id, path: p }));
  const text = rows.filter((r) => r.type === 'FILE' && !opensInViewer(r) && !isDocument(r));
  const chosen: Row[] = [];
  let bytes = 0;
  for (const row of text) {
    if (chosen.length >= MAX_FOLDER_FILES || bytes + row.size > MAX_FOLDER_BYTES) continue;
    chosen.push(row);
    bytes += row.size;
  }

  const contents = new Map(
    (await prisma.fsNode.findMany({ where: { id: { in: chosen.map((r) => r.id) } }, select: { id: true, content: true } }))
      .map((n) => [n.id, n.content ?? '']),
  );
  return {
    path,
    files: chosen.map((r) => ({ id: r.id, path: r.path, content: contents.get(r.id) ?? '' })),
    folders,
    truncated: chosen.length < text.length || rows.length === MAX_ROWS,
  };
}
