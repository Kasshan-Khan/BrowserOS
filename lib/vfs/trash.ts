import { prisma } from '@/lib/db';
import { dirname, joinPath, rewriteDescendantPaths } from '@/lib/vfs';
import { VfsError } from '@/lib/vfs/errors';
import { restoredName } from '@/lib/vfs/repair';
import { purgeCutoff, purgeDate } from '@/lib/vfs/trash-rules';
import { deleteObjects } from '@/lib/storage';
import type { FsNode, FsNodeType, Prisma } from '@prisma/client';

// Deleting only marks items as deleted (deleteNode in lib/vfs/index.ts). All
// items of one delete share the same deletedAt, so a folder is listed,
// restored and removed together with exactly what was in it at that moment.
// Something deleted from that folder earlier has its own deletedAt and stays
// a separate item in the Trash.

export interface TrashItem {
  id: string;
  name: string;
  type: FsNodeType;
  mimeType: string | null;
  storageKey: string | null;
  size: number; // for folders: everything inside
  items: number; // things inside a folder
  /** The folder it goes back to; null when that folder is gone */
  location: string | null;
  deletedAt: string;
  purgeAt: string;
}

export async function listTrash(userId: string): Promise<TrashItem[]> {
  const rows = await prisma.$queryRaw<Array<{
    id: string; name: string; type: FsNodeType; mimeType: string | null; storageKey: string | null;
    path: string; parentId: string | null; parentPath: string | null; deletedAt: Date | null; items: number; size: number;
  }>>`
    WITH RECURSIVE tops AS (
      SELECT n.id, n."deletedAt", p.path AS "parentPath", p."isDeleted" AS "parentDeleted"
      FROM fs_nodes n LEFT JOIN fs_nodes p ON p.id = n."parentId"
      WHERE n."ownerId" = ${userId} AND n."isDeleted"
        AND (p.id IS NULL OR NOT p."isDeleted" OR p."deletedAt" IS DISTINCT FROM n."deletedAt")
      ORDER BY n."deletedAt" DESC NULLS LAST
      LIMIT 1000
    ), batch AS (
      SELECT id AS top, id, "deletedAt" FROM tops
      UNION
      SELECT b.top, c.id, c."deletedAt" FROM fs_nodes c JOIN batch b ON c."parentId" = b.id
      WHERE c."isDeleted" AND c."deletedAt" IS NOT DISTINCT FROM b."deletedAt"
    ), totals AS (
      SELECT b.top, (count(*) - 1)::int AS items, sum(n.size)::float8 AS size
      FROM batch b JOIN fs_nodes n ON n.id = b.id GROUP BY b.top
    )
    SELECT n.id, n.name, n.type::text AS type, n."mimeType", n."storageKey", n.path, n."parentId", n."deletedAt",
           CASE WHEN t."parentDeleted" THEN NULL ELSE t."parentPath" END AS "parentPath",
           totals.items, totals.size
    FROM tops t JOIN fs_nodes n ON n.id = t.id JOIN totals ON totals.top = t.id
    ORDER BY n."deletedAt" DESC NULLS LAST, n.name`;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    mimeType: r.mimeType,
    storageKey: r.storageKey,
    size: r.size,
    items: r.items,
    location: r.parentPath ?? (wasTopLevel(r) ? '/' : null),
    deletedAt: (r.deletedAt ?? new Date(0)).toISOString(),
    purgeAt: purgeDate(r.deletedAt).toISOString(),
  }));
}

/** False when it was in a folder that has been deleted for good (the database then clears parentId). */
const wasTopLevel = (n: { parentId: string | null; path: string }) => n.parentId === null && dirname(n.path) === '/';

/** The user's own item, if it is in the Trash. */
async function trashedNode(userId: string, nodeId: string): Promise<FsNode> {
  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.ownerId !== userId || !node.isDeleted) throw new VfsError('This is not in the Trash any more', 404);
  return node;
}

/** The item and everything that was deleted together with it. */
async function batchIds(nodeId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE batch AS (
      SELECT id, "deletedAt" FROM fs_nodes WHERE id = ${nodeId} AND "isDeleted"
      UNION
      SELECT c.id, c."deletedAt" FROM fs_nodes c JOIN batch b ON c."parentId" = b.id
      WHERE c."isDeleted" AND c."deletedAt" IS NOT DISTINCT FROM b."deletedAt"
    )
    SELECT id FROM batch`;
  return rows.map((r) => r.id);
}

/**
 * Puts an item back where it was. If that folder is gone it goes to the home
 * folder, and if its name is taken by now it gets "(restored)" added.
 */
export async function restoreNode(userId: string, nodeId: string): Promise<{ node: FsNode; ids: string[]; relocated: boolean }> {
  const trashed = await trashedNode(userId, nodeId);
  const ids = await batchIds(nodeId);

  let parent = trashed.parentId ? await prisma.fsNode.findUnique({ where: { id: trashed.parentId } }) : null;
  const relocated = trashed.parentId ? !parent || parent.isDeleted : !wasTopLevel(trashed);
  if (relocated) {
    parent = await prisma.fsNode.findFirst({
      where: { ownerId: userId, parentId: null, name: 'home', type: 'DIRECTORY', isDeleted: false },
    });
  }

  const siblings = await prisma.fsNode.findMany({
    where: { parentId: parent?.id ?? null, isDeleted: false, ...(parent ? {} : { ownerId: userId }) },
    select: { name: true },
  });
  const taken = new Set(siblings.map((s) => s.name));
  let name = trashed.name;
  for (let i = 1; taken.has(name); i++) name = restoredName(trashed.name, i);
  const path = joinPath(parent?.path ?? '', `/${name}`);

  const [, node] = await prisma.$transaction([
    prisma.fsNode.updateMany({ where: { id: { in: ids } }, data: { isDeleted: false, deletedAt: null } }),
    prisma.fsNode.update({ where: { id: nodeId }, data: { name, path, parentId: parent?.id ?? null } }),
  ]);
  await rewriteDescendantPaths(nodeId, path);
  return { node, ids, relocated };
}

/** Deletes an item in the Trash for good, with everything deleted together with it. */
export async function purgeNode(userId: string, nodeId: string): Promise<number> {
  await trashedNode(userId, nodeId);
  return purgeWhere({ id: { in: await batchIds(nodeId) } });
}

/** Deletes everything for good that is in the user's Trash now. */
export async function emptyTrash(userId: string): Promise<number> {
  return purgeWhere({ ownerId: userId, OR: [{ deletedAt: null }, { deletedAt: { lte: new Date() } }] });
}

/** Deletes what has been in the Trash for longer than TRASH_DAYS, of everyone (or of one user, for tests). */
export async function purgeExpired(now = new Date(), ownerId?: string): Promise<number> {
  const cutoff = purgeCutoff(now);
  if (!cutoff) return 0;
  return purgeWhere({ ...(ownerId ? { ownerId } : {}), OR: [{ deletedAt: null }, { deletedAt: { lt: cutoff } }] });
}

const PURGE_CHUNK = 500;

/**
 * Stored files go first: if that fails, the items are still in the Trash and
 * can be tried again. The other way round, the files would be left behind in
 * storage with nothing pointing at them.
 */
async function purgeWhere(where: Prisma.FsNodeWhereInput): Promise<number> {
  let purged = 0;
  for (;;) {
    const nodes = await prisma.fsNode.findMany({
      where: { AND: [where, { isDeleted: true }] },
      select: { id: true, storageKey: true },
      take: PURGE_CHUNK,
    });
    if (nodes.length === 0) return purged;
    const keys = nodes.flatMap((n) => (n.storageKey ? [n.storageKey] : []));
    if (keys.length > 0) await deleteObjects(keys);
    const { count } = await prisma.fsNode.deleteMany({ where: { id: { in: nodes.map((n) => n.id) }, isDeleted: true } });
    if (count === 0) return purged; // restored or purged by another request meanwhile
    purged += count;
  }
}
