import { prisma } from '@/lib/db';
import { assertPermission } from '@/lib/rbac';
import { VfsError } from '@/lib/vfs/errors';
import { isDocument } from '@/lib/docs/format';
import { restoreDocument } from '@/lib/docs/restore';
import { assertGuestSpace } from '@/lib/vfs/quota';
import { MAX_HISTORY_BYTES, MAX_VERSIONS, MAX_VERSION_BYTES, shouldKeepVersion } from '@/lib/vfs/version-rules';
import type { FsNode } from '@prisma/client';

// Everything that changes the content of an existing file goes through
// saveContent(), so earlier contents are kept and can be brought back.
// The permission check is up to the caller.

export async function saveContent(
  node: FsNode,
  content: string,
  userId: string,
  /**
   * keepCurrent: always make a version. merged: the new content contains other
   * people's edits, nothing was replaced. spaceChecked: the caller did that.
   */
  { keepCurrent = false, merged = false, spaceChecked = false } = {},
): Promise<FsNode> {
  if (content === node.content) return node;

  const now = new Date();
  const data = { content, size: Buffer.byteLength(content, 'utf8'), contentAt: now, contentById: userId };
  const growth = data.size - (keepCurrent ? 0 : node.size);
  const [keep] = await Promise.all([
    keepCurrent || worthKeeping(node, merged ? node.contentById : userId, now),
    growth > 0 && !spaceChecked ? assertGuestSpace(node.ownerId, growth) : null,
  ]);

  if (!keep) {
    return prisma.fsNode.update({ where: { id: node.id }, data });
  }

  const saved = await prisma.$transaction(async (tx) => {
    // Lock the row and read it again: of two saves at the same moment, only
    // one may keep the old content
    await tx.$queryRaw`SELECT id FROM fs_nodes WHERE id = ${node.id} FOR UPDATE`;
    const current = await tx.fsNode.findUnique({ where: { id: node.id } });
    if (!current) throw new VfsError('File not found', 404);
    if (current.content && current.size <= MAX_VERSION_BYTES && savedTime(current) === savedTime(node)) {
      await tx.fileVersion.create({
        data: {
          nodeId: node.id,
          content: current.content,
          size: current.size,
          authorId: current.contentById,
          savedAt: current.contentAt ?? current.updatedAt,
        },
      });
    }
    return tx.fsNode.update({ where: { id: node.id }, data });
  });
  // Whoever saved does not have to wait for this
  trimHistory(node.ownerId, node.id).catch((err) => console.error('[Versions] Trimming failed:', err));
  return saved;
}

// Files from before versions existed have no contentAt
const savedTime = (node: FsNode) => (node.contentAt ?? node.updatedAt).getTime();

async function worthKeeping(node: FsNode, userId: string | null, now: Date): Promise<boolean> {
  const current = {
    size: node.size,
    savedAt: node.contentAt ?? node.updatedAt,
    savedBy: node.contentById,
    createdAt: node.createdAt,
  };
  // The last version only matters once the file is old enough
  if (!shouldKeepVersion(current, null, userId, now)) return false;
  const last = await prisma.fileVersion.findFirst({
    where: { nodeId: node.id },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return shouldKeepVersion(current, last?.createdAt ?? null, userId, now);
}

/** Drops the oldest versions beyond the limits per file and per owner. */
async function trimHistory(ownerId: string, nodeId: string): Promise<void> {
  await prisma.$executeRaw`
    DELETE FROM file_versions WHERE id IN (
      SELECT id FROM (
        SELECT id, row_number() OVER (ORDER BY "savedAt" DESC, "createdAt" DESC) AS n
        FROM file_versions WHERE "nodeId" = ${nodeId}
      ) v WHERE v.n > ${MAX_VERSIONS}
    )`;
  await prisma.$executeRaw`
    DELETE FROM file_versions WHERE id IN (
      SELECT id FROM (
        SELECT v.id, sum(v.size) OVER (ORDER BY v."savedAt" DESC, v.id) AS total
        FROM file_versions v JOIN fs_nodes n ON n.id = v."nodeId" WHERE n."ownerId" = ${ownerId}
      ) v WHERE v.total > ${MAX_HISTORY_BYTES}
    )`;
}

export interface VersionInfo {
  id: string;
  size: number;
  savedAt: string;
  author: string | null; // display name
}

/** Earlier versions, newest first. For people who can edit the file: they may hold text that was taken out on purpose. */
export async function listVersions(userId: string, nodeId: string): Promise<{ current: Omit<VersionInfo, 'id'>; versions: VersionInfo[] }> {
  const [node, rows] = await Promise.all([
    editableFile(userId, nodeId),
    prisma.fileVersion.findMany({
      where: { nodeId },
      orderBy: [{ savedAt: 'desc' }, { createdAt: 'desc' }],
      omit: { content: true },
    }),
  ]);
  const authorIds = [...new Set([node.contentById, ...rows.map((r) => r.authorId)].filter((id): id is string => !!id))];
  const authors = await prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, displayName: true } });
  const nameOf = (id: string | null) => authors.find((a) => a.id === id)?.displayName ?? null;
  return {
    current: { size: node.size, savedAt: (node.contentAt ?? node.updatedAt).toISOString(), author: nameOf(node.contentById) },
    versions: rows.map((r) => ({ id: r.id, size: r.size, savedAt: r.savedAt.toISOString(), author: nameOf(r.authorId) })),
  };
}

export async function readVersion(userId: string, nodeId: string, versionId: string) {
  const [node, version] = await Promise.all([
    editableFile(userId, nodeId),
    prisma.fileVersion.findUnique({ where: { id: versionId } }),
  ]);
  if (!version || version.nodeId !== nodeId) throw new VfsError('This version does not exist any more', 404);
  return { node, version };
}

/** Brings an earlier version back. What it replaces becomes a version too, so this can be undone. */
export async function restoreVersion(userId: string, nodeId: string, versionId: string): Promise<FsNode> {
  const { node, version } = await readVersion(userId, nodeId, versionId);
  if (isDocument(node)) return restoreDocument(node, version.content, userId);
  return saveContent(node, version.content, userId, { keepCurrent: true });
}

async function editableFile(userId: string, nodeId: string): Promise<FsNode> {
  const [, node] = await Promise.all([
    assertPermission(userId, nodeId, 'EDITOR'),
    prisma.fsNode.findUnique({ where: { id: nodeId } }),
  ]);
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);
  if (node.type !== 'FILE') throw new VfsError('Folders have no versions');
  return node;
}
