import { prisma } from '@/lib/db';
import { assertPermission, PermissionError } from '@/lib/rbac';
import { VfsError } from '@/lib/vfs/errors';
import { copyObject } from '@/lib/storage';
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

// ─── Create a file or directory ───────────────────────────────────────────────

export async function createNode({
  name,
  type,
  parentId,
  ownerId,
  content,
  mimeType,
}: {
  name: string;
  type: FsNodeType;
  parentId?: string | null;
  ownerId: string;
  content?: string;
  mimeType?: string;
}): Promise<FsNode> {
  // Validate name
  if (!name || name.includes('/') || name === '.' || name === '..') {
    throw new VfsError('Invalid file name');
  }

  // Build path
  let path = `/${name}`;
  if (parentId) {
    const parent = await prisma.fsNode.findUnique({ where: { id: parentId } });
    if (!parent || parent.isDeleted) throw new VfsError('Parent directory not found', 404);
    if (parent.type !== 'DIRECTORY') throw new VfsError('Parent is not a directory');

    // Check EDITOR permission on parent (if not owner)
    if (parent.ownerId !== ownerId) {
      await assertPermission(ownerId, parentId, 'EDITOR');
    }

    path = joinPath(parent.path, name);
  }

  // Check for duplicate name in same directory (top level: per user)
  const existing = await prisma.fsNode.findFirst({
    where: { parentId: parentId ?? null, name, isDeleted: false, ...(parentId ? {} : { ownerId }) },
  });
  if (existing) throw new VfsError(`A file named "${name}" already exists here`, 409);

  const size = content ? Buffer.byteLength(content, 'utf8') : 0;

  const node = await prisma.fsNode.create({
    data: {
      name,
      type,
      parentId,
      ownerId,
      content,
      mimeType,
      size,
      path,
    },
  });

  // Auto-grant OWNER permission
  await prisma.fsPermission.create({
    data: {
      nodeId: node.id,
      userId: ownerId,
      level: 'OWNER',
      grantedBy: ownerId,
    },
  });

  return node;
}

// ─── List directory contents ──────────────────────────────────────────────────

export async function listDirectory(
  userId: string,
  parentId?: string
): Promise<FsNode[]> {
  // If listing a non-root directory, check read access
  if (parentId) {
    await assertPermission(userId, parentId, 'VIEWER');
  }

  return prisma.fsNode.findMany({
    where: {
      parentId: parentId ?? null,
      isDeleted: false,
      OR: [
        { ownerId: userId },
        { permissions: { some: { userId } } },
      ],
    },
    orderBy: [{ type: 'asc' }, { name: 'asc' }],
  });
}

// ─── Read file content ────────────────────────────────────────────────────────

export async function readFile(userId: string, nodeId: string): Promise<FsNode> {
  await assertPermission(userId, nodeId, 'VIEWER');

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);

  return node;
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

  return prisma.fsNode.update({
    where: { id: nodeId },
    data: {
      content,
      size: Buffer.byteLength(content, 'utf8'),
    },
  });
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
  await assertPermission(userId, nodeId, 'OWNER');
  if (newParentId) await assertPermission(userId, newParentId, 'EDITOR');

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);
  if (node.parentId === newParentId) return node; // already there

  let newParentPath = '';
  if (newParentId) {
    const parent = await prisma.fsNode.findUnique({ where: { id: newParentId } });
    if (!parent || parent.isDeleted) throw new VfsError('Target directory not found', 404);
    if (parent.type !== 'DIRECTORY') throw new VfsError('Target is not a directory');
    if (newParentId === nodeId || (await descendantIds(nodeId)).includes(newParentId)) {
      throw new VfsError('Cannot move a folder into itself');
    }
    newParentPath = parent.path;
  }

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

export async function copyNode(
  userId: string,
  nodeId: string,
  newParentId: string | null,
  newName?: string
): Promise<FsNode> {
  await assertPermission(userId, nodeId, 'VIEWER');
  if (newParentId) await assertPermission(userId, newParentId, 'EDITOR');

  const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);

  const name = newName ?? `${node.name} (copy)`;
  const copy = await createNode({
    name,
    type: node.type,
    parentId: newParentId ?? undefined,
    ownerId: userId,
    content: node.content ?? undefined,
    mimeType: node.mimeType ?? undefined,
  });
  if (!node.storageKey) return copy;
  // Uploaded file: the copy gets its own stored object
  const key = `${userId}/${copy.id}`;
  try {
    await copyObject(node.storageKey, key);
  } catch (error) {
    await prisma.fsNode.delete({ where: { id: copy.id } }).catch(() => {});
    throw error;
  }
  return prisma.fsNode.update({ where: { id: copy.id }, data: { storageKey: key, size: node.size } });
}

// ─── Soft delete ──────────────────────────────────────────────────────────────

export async function deleteNode(
  userId: string,
  nodeId: string
): Promise<void> {
  await assertPermission(userId, nodeId, 'OWNER');

  // Only this node and what is actually inside it (other users have
  // folders with the same paths, so paths must not be used here)
  const ids = [nodeId, ...(await descendantIds(nodeId))];
  await prisma.fsNode.updateMany({
    where: { id: { in: ids } },
    data: { isDeleted: true, deletedAt: new Date() },
  });
}

// ─── Search ───────────────────────────────────────────────────────────────────

export async function searchNodes(
  userId: string,
  query: string,
  limit = 20
): Promise<FsNode[]> {
  return prisma.fsNode.findMany({
    where: {
      isDeleted: false,
      name: { contains: query, mode: 'insensitive' },
      OR: [
        { ownerId: userId },
        { permissions: { some: { userId } } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
}

// ─── Helper: update all child paths after move/rename ────────────────────────

// Folder contents are found through parentId, never by path: every user has
// folders with the same paths (/home/Documents...), so a path prefix would
// also match other users' files.

/** IDs of everything inside a folder, at any depth (not deleted). */
async function descendantIds(rootId: string): Promise<string[]> {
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
async function rewriteDescendantPaths(rootId: string, rootPath: string): Promise<void> {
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

/** Refuse a name that another item in the same folder already has. */
/**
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
  const home = await createNode({ name: 'home', type: 'DIRECTORY', ownerId: userId });

  // /home/Documents
  await createNode({ name: 'Documents', type: 'DIRECTORY', parentId: home.id, ownerId: userId });
  // /home/Downloads
  await createNode({ name: 'Downloads', type: 'DIRECTORY', parentId: home.id, ownerId: userId });
  // /home/Desktop
  await createNode({ name: 'Desktop', type: 'DIRECTORY', parentId: home.id, ownerId: userId });

  // Welcome file
  await createNode({
    name: 'Welcome.txt',
    type: 'FILE',
    parentId: home.id,
    ownerId: userId,
    content: 'Welcome to BrowserOS!\n\nThis is your home directory. Feel free to create files and folders.',
    mimeType: 'text/plain',
  });
}
