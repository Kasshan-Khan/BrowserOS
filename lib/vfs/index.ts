import { prisma } from '@/lib/db';
import { accessChain, assertPermission, PermissionError } from '@/lib/rbac';
import { canRemove, levelFromChain, type AccessLevel } from '@/lib/vfs/access';
import { VfsError } from '@/lib/vfs/errors';
import { assertGuestSpace, assertSpace } from '@/lib/vfs/quota';
import { saveContent } from '@/lib/vfs/versions';
import { isDocument } from '@/lib/docs/format';
import { saveDocument } from '@/lib/docs/store';
import { copyObject, deleteObjects } from '@/lib/storage';
import type { FsNode, FsNodeType } from '@prisma/client';

export type { FsNode };
export { VfsError };

// ─── Path utilities ───────────────────────────────────────────────────────────

export function joinPath(...parts: string[]): string {
  return parts
    .join('/')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '') || '/';
}

export function dirname(path: string): string {
  const parts = path.split('/');
  parts.pop();
  return parts.join('/') || '/';
}

export function basename(path: string): string {
  return path.split('/').pop() ?? '';
}

// ─── What a user gets to see ──────────────────────────────────────────────────

/** Paths name the owner's folders, so others only get the item's own name. */
export function nodeFor<T extends Pick<FsNode, 'ownerId' | 'name' | 'path'>>(userId: string, node: T): T {
  return node.ownerId === userId ? node : { ...node, path: `/${node.name}` };
}

// ─── Create a file or directory ───────────────────────────────────────────────

/** The folder, if the user may add things to it. */
export async function writableFolder(userId: string, folderId: string): Promise<FsNode> {
  const folder = await prisma.fsNode.findUnique({ where: { id: folderId } });
  if (!folder || folder.isDeleted) throw new VfsError('Parent directory not found', 404);
  if (folder.type !== 'DIRECTORY') throw new VfsError('Parent is not a directory');
  if (folder.ownerId !== userId) await assertPermission(userId, folderId, 'EDITOR');
  return folder;
}

/**
 * Creates an item for a user. In a folder someone shared with them, it belongs
 * to the owner of that folder, so one person owns everything inside a folder.
 */
export async function createNode({
  name,
  type,
  parentId,
  userId,
  content,
  mimeType,
}: {
  name: string;
  type: FsNodeType;
  parentId?: string | null;
  userId: string;
  content?: string;
  mimeType?: string;
}): Promise<FsNode> {
  // Validate name
  if (!name || name.includes('/') || name === '.' || name === '..') {
    throw new VfsError('Invalid file name');
  }

  let path = `/${name}`;
  let ownerId = userId;
  if (parentId) {
    const parent = await writableFolder(userId, parentId);
    ownerId = parent.ownerId;
    path = joinPath(parent.path, name);
  }

  // Check for duplicate name in same directory (top level: per user)
  const existing = await prisma.fsNode.findFirst({
    where: { parentId: parentId ?? null, name, isDeleted: false, ...(parentId ? {} : { ownerId }) },
  });
  if (existing) throw new VfsError(`A file named "${name}" already exists here`, 409);

  const size = content ? Buffer.byteLength(content, 'utf8') : 0;
  await assertGuestSpace(ownerId, size, { newItem: true });

  return prisma.fsNode.create({
    data: {
      name,
      type,
      parentId,
      ownerId,
      content,
      mimeType,
      size,
      path,
      ...(type === 'FILE' ? { contentAt: new Date(), contentById: userId } : {}),
      permissions: { create: { userId: ownerId, level: 'OWNER', grantedBy: userId } },
    },
  });
}

// ─── List directory contents ──────────────────────────────────────────────────

/**
 * The items in a folder and the user's level on it. The top level only holds
 * the user's own items; what others shared is listed by listSharedWithMe().
 * sharedCount: how many people an item is shared with directly.
 */
export async function listDirectory(
  userId: string,
  parentId?: string
): Promise<{ nodes: Array<Omit<FsNode, 'content'> & { sharedCount: number }>; access: AccessLevel }> {
  let access: AccessLevel = 'OWNER';
  if (parentId) {
    const level = levelFromChain(userId, await accessChain(userId, parentId));
    if (!level) throw new PermissionError();
    access = level;
  }

  const rows = await prisma.fsNode.findMany({
    where: { parentId: parentId ?? null, isDeleted: false, ...(parentId ? {} : { ownerId: userId }) },
    orderBy: [{ type: 'asc' }, { name: 'asc' }],
    omit: { content: true },
    include: { _count: { select: { permissions: { where: { level: { not: 'OWNER' } } } } } },
  });
  const nodes = rows.map(({ _count, ...node }) => ({
    ...nodeFor(userId, node),
    sharedCount: access === 'OWNER' ? _count.permissions : 0,
  }));
  return { nodes, access };
}

// ─── Read file content ────────────────────────────────────────────────────────

export async function readFile(userId: string, nodeId: string): Promise<{ node: FsNode; access: AccessLevel }> {
  const access = levelFromChain(userId, await accessChain(userId, nodeId));
  if (!access) throw new PermissionError();

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);

  return { node: nodeFor(userId, node), access };
}

// ─── Write file content ───────────────────────────────────────────────────────

export async function writeFile(
  userId: string,
  nodeId: string,
  content: string
): Promise<FsNode> {
  await assertPermission(userId, nodeId, 'EDITOR');

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);
  if (node.type !== 'FILE') throw new VfsError('Cannot write to a directory');
  if (node.storageKey) throw new VfsError('This file cannot be edited as text');
  if (isDocument(node)) throw new VfsError('This is a document: open it in the Documents app to edit it');

  return saveContent(node, content, userId);
}

// ─── Rename node ──────────────────────────────────────────────────────────────

export async function renameNode(
  userId: string,
  nodeId: string,
  newName: string
): Promise<FsNode> {
  if (!newName || newName.includes('/') || newName === '.' || newName === '..') {
    throw new VfsError('Invalid name');
  }

  await assertPermission(userId, nodeId, 'EDITOR');

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);
  if (newName === node.name) return node;

  await assertNameFree(node.parentId, newName, node.id, node.ownerId);

  const newPath = joinPath(dirname(node.path), newName);
  const updated = await prisma.fsNode.update({
    where: { id: nodeId },
    data: { name: newName, path: newPath },
  });
  await rewriteDescendantPaths(nodeId, newPath);
  return updated;
}

// ─── Move node ────────────────────────────────────────────────────────────────

export async function moveNode(
  userId: string,
  nodeId: string,
  newParentId: string | null
): Promise<FsNode> {
  const chain = await accessChain(userId, nodeId);
  if (!levelFromChain(userId, chain)) throw new PermissionError();

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);
  if (node.parentId === newParentId) return node; // already there

  const parent = newParentId ? await writableFolder(userId, newParentId) : null;
  // Moving would hand the item over to someone else; the browser copies instead
  if ((parent?.ownerId ?? userId) !== node.ownerId) {
    throw new VfsError('This belongs to someone else than the folder does: copy it instead', 409, 'DIFFERENT_OWNER');
  }
  if (!canRemove(userId, chain)) throw new PermissionError();

  if (parent && (parent.id === nodeId || (await descendantIds(nodeId)).includes(parent.id))) {
    throw new VfsError('Cannot move a folder into itself');
  }
  const newParentPath = parent?.path ?? '';

  await assertNameFree(newParentId, node.name, node.id, node.ownerId);

  const newPath = joinPath(newParentPath, node.name);
  const updated = await prisma.fsNode.update({
    where: { id: nodeId },
    data: { parentId: newParentId, path: newPath },
  });
  await rewriteDescendantPaths(nodeId, newPath);
  return updated;
}

// ─── Copy node ────────────────────────────────────────────────────────────────

const MAX_COPY_ITEMS = 200;

/** Copies a file, or a folder with everything in it. */
export async function copyNode(
  userId: string,
  nodeId: string,
  newParentId: string | null,
  newName?: string
): Promise<FsNode> {
  await assertPermission(userId, nodeId, 'VIEWER');

  let node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);
  if (isDocument(node)) node = (await saveDocument(nodeId)) ?? node; // include the latest edits

  const parent = newParentId ? await writableFolder(userId, newParentId) : null;
  const inside = await descendantIds(nodeId);
  if (parent && (parent.id === nodeId || inside.includes(parent.id))) {
    throw new VfsError('Cannot copy a folder into itself');
  }
  if (inside.length >= MAX_COPY_ITEMS) {
    throw new VfsError(`Folders with more than ${MAX_COPY_ITEMS} items cannot be copied`);
  }

  const stored = await prisma.fsNode.aggregate({
    where: { id: { in: [nodeId, ...inside] }, storageKey: { not: null } },
    _sum: { size: true },
  });
  if (stored._sum.size) await assertSpace(parent?.ownerId ?? userId, stored._sum.size, userId);

  const madeIds: string[] = [];
  const madeKeys: string[] = [];
  const copyOne = async (source: FsNode, parentId: string | null, name: string): Promise<FsNode> => {
    const copy = await createNode({
      name,
      type: source.type,
      parentId,
      userId,
      content: source.content ?? undefined,
      mimeType: source.mimeType ?? undefined,
    });
    madeIds.push(copy.id);
    if (!source.storageKey) return copy;
    // Uploaded file: the copy gets its own stored object
    const key = `${copy.ownerId}/${copy.id}`;
    await copyObject(source.storageKey, key);
    madeKeys.push(key);
    return prisma.fsNode.update({ where: { id: copy.id }, data: { storageKey: key, size: source.size } });
  };

  try {
    const root = await copyOne(node, newParentId, newName ?? `${node.name} (copy)`);
    const newIds = new Map([[node.id, root.id]]);
    // descendantIds() lists parents before what is inside them
    for (const id of inside) {
      const source = await prisma.fsNode.findUnique({ where: { id } });
      const target = source?.parentId ? newIds.get(source.parentId) : undefined;
      if (!source || source.isDeleted || !target) continue; // deleted meanwhile
      newIds.set(id, (await copyOne(source, target, source.name)).id);
    }
    return root;
  } catch (error) {
    // All or nothing
    await prisma.fsNode.deleteMany({ where: { id: { in: madeIds } } }).catch(() => {});
    if (madeKeys.length > 0) await deleteObjects(madeKeys).catch(() => {});
    throw error;
  }
}

// ─── Delete (move to the owner's Trash) ───────────────────────────────────────

/** Returns the ids of everything that was deleted, the item itself first. */
export async function deleteNode(
  userId: string,
  nodeId: string
): Promise<string[]> {
  const chain = await accessChain(userId, nodeId);
  if (!canRemove(userId, chain)) throw new PermissionError();

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId }, select: { isDeleted: true } });
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);

  // Only this node and what is actually inside it (other users have
  // folders with the same paths, so paths must not be used here).
  // They share one deletedAt: that is how lib/vfs/trash.ts knows what was
  // deleted together.
  const ids = [nodeId, ...(await descendantIds(nodeId))];
  await prisma.fsNode.updateMany({
    where: { id: { in: ids }, isDeleted: false },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  return ids;
}

// ─── Search ───────────────────────────────────────────────────────────────────

/** Finds the user's own files, and those in anything shared with them. */
export async function searchNodes(
  userId: string,
  query: string,
  limit = 20
): Promise<Array<Omit<FsNode, 'content'>>> {
  const found = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE shared AS (
      SELECT n.id FROM fs_nodes n JOIN fs_permissions perm ON perm."nodeId" = n.id
      WHERE perm."userId" = ${userId} AND n."ownerId" <> ${userId} AND NOT n."isDeleted"
      UNION
      SELECT c.id FROM fs_nodes c JOIN shared ON c."parentId" = shared.id WHERE NOT c."isDeleted"
    )
    SELECT n.id FROM fs_nodes n
    WHERE NOT n."isDeleted"
      AND (n."ownerId" = ${userId} OR n.id IN (SELECT id FROM shared))
      AND position(lower(${query}) in lower(n.name)) > 0
    ORDER BY n."updatedAt" DESC
    LIMIT ${limit}`;
  const nodes = await prisma.fsNode.findMany({
    where: { id: { in: found.map((f) => f.id) } },
    omit: { content: true },
    orderBy: { updatedAt: 'desc' },
  });
  return nodes.map((n) => nodeFor(userId, n));
}

// ─── Helper: update all child paths after move/rename ────────────────────────

// Folder contents are found through parentId, never by path: every user has
// folders with the same paths (/home/Documents...), so a path prefix would
// also match other users' files.

/** IDs of everything inside a folder, at any depth (not deleted). */
export async function descendantIds(rootId: string): Promise<string[]> {
  const ids: string[] = [];
  let frontier = [rootId];
  while (frontier.length > 0) {
    const children = await prisma.fsNode.findMany({
      where: { parentId: { in: frontier }, isDeleted: false },
      select: { id: true },
    });
    frontier = children.map((c) => c.id);
    ids.push(...frontier);
  }
  return ids;
}

/** Recompute the paths of everything inside a folder after it moved or was renamed. */
export async function rewriteDescendantPaths(rootId: string, rootPath: string): Promise<void> {
  let frontier: Array<{ id: string; path: string }> = [{ id: rootId, path: rootPath }];
  while (frontier.length > 0) {
    const parentPaths = new Map(frontier.map((f) => [f.id, f.path]));
    const children = await prisma.fsNode.findMany({
      where: { parentId: { in: [...parentPaths.keys()] }, isDeleted: false },
      select: { id: true, name: true, parentId: true },
    });
    const next = children.map((c) => ({ id: c.id, path: joinPath(parentPaths.get(c.parentId!)!, c.name) }));
    if (next.length > 0) {
      await prisma.$transaction(next.map((n) => prisma.fsNode.update({ where: { id: n.id }, data: { path: n.path } })));
    }
    frontier = next;
  }
}

/**
 * Refuses a name that another item in the same folder already has.
 * Names are unique among a folder's items, whoever owns them. Top-level items
 * have no parent folder: there, only the owner's own items count.
 */
async function assertNameFree(parentId: string | null, name: string, exceptId: string, ownerId: string): Promise<void> {
  const clash = await prisma.fsNode.findFirst({
    where: { parentId, name, isDeleted: false, id: { not: exceptId }, ...(parentId ? {} : { ownerId }) },
    select: { id: true },
  });
  if (clash) throw new VfsError(`An item named "${name}" already exists there`, 409);
}

// ─── Bootstrap home directory for new users ──────────────────────────────────

export async function bootstrapUserHomeDirectory(userId: string): Promise<void> {
  const existing = await prisma.fsNode.findFirst({
    where: { ownerId: userId, parentId: null, name: 'home', isDeleted: false },
  });
  if (existing) return;

  // /home
  const home = await createNode({ name: 'home', type: 'DIRECTORY', userId });

  // /home/Documents
  await createNode({ name: 'Documents', type: 'DIRECTORY', parentId: home.id, userId });
  // /home/Downloads
  await createNode({ name: 'Downloads', type: 'DIRECTORY', parentId: home.id, userId });
  // /home/Desktop
  await createNode({ name: 'Desktop', type: 'DIRECTORY', parentId: home.id, userId });

  // Welcome file
  await createNode({
    name: 'Welcome.txt',
    type: 'FILE',
    parentId: home.id,
    userId,
    content: 'Welcome to BrowserOS!\n\nThis is your home directory. Feel free to create files and folders.',
    mimeType: 'text/plain',
  });
}
