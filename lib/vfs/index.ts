import { prisma } from '@/lib/db';
import { accessChain, assertPermission, PermissionError } from '@/lib/rbac';
import { atLeast, canRemove, levelFromChain, type AccessLevel, type AccessLink } from '@/lib/vfs/access';
import { VfsError } from '@/lib/vfs/errors';
import { assertGuestSpace, assertSpace } from '@/lib/vfs/quota';
import { saveContent } from '@/lib/vfs/versions';
import { DOC_MIME, isDocument } from '@/lib/docs/format';
import { DRAWING_EXTENSION } from '@/lib/files';
import { SNIPPET_BEFORE, SNIPPET_LENGTH, inJson, tidySnippet } from '@/lib/search/snippet';
import { savePendingEdits } from '@/lib/docs/store';
import { numberedName } from '@/lib/vfs/repair';
import { descendantIds, insertCopies, insertNodes, nameTaken, newId, nodeColumns, rewriteDescendantPaths, subtree, type NewNode, type NodeCopy, type NodeInfo } from '@/lib/vfs/tree';
import { copyObject, deleteObjects } from '@/lib/storage';
import type { FsNode, FsNodeType } from '@prisma/client';

export type { FsNode };
export { VfsError, descendantIds, rewriteDescendantPaths };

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

/** The folder, if the user may add things to it, and the folders it is in. */
async function openFolder(userId: string, folderId: string): Promise<{ folder: FsNode; chain: AccessLink[] }> {
  const [folder, chain] = await Promise.all([
    prisma.fsNode.findUnique({ where: { id: folderId } }),
    accessChain(userId, folderId),
  ]);
  if (!folder || folder.isDeleted) throw new VfsError('Parent directory not found', 404);
  if (folder.type !== 'DIRECTORY') throw new VfsError('Parent is not a directory');
  if (!atLeast(levelFromChain(userId, chain), 'EDITOR')) throw new PermissionError();
  return { folder, chain };
}

export const writableFolder = async (userId: string, folderId: string): Promise<FsNode> => (await openFolder(userId, folderId)).folder;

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

  const size = content ? Buffer.byteLength(content, 'utf8') : 0;
  // Asked together; the answers are looked at in this order
  const [parent, existing, space] = await Promise.allSettled([
    parentId ? writableFolder(userId, parentId) : null,
    // Top level: names are per user
    prisma.fsNode.findFirst({
      where: { parentId: parentId ?? null, name, isDeleted: false, ...(parentId ? {} : { ownerId: userId }) },
      select: { id: true },
    }),
    assertGuestSpace(userId, size, { newItems: 1 }),
  ]);
  const folder = settled(parent);
  if (settled(existing)) throw new VfsError(`A file named "${name}" already exists here`, 409);
  const ownerId = folder?.ownerId ?? userId;
  if (ownerId === userId) settled(space);
  else await assertGuestSpace(ownerId, size, { newItems: 1 });

  const [node] = await insertNodes([{
    id: newId(), name, type, parentId: parentId ?? null, ownerId, content, mimeType,
    path: folder ? joinPath(folder.path, name) : `/${name}`,
  }], userId);
  return node;
}

function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') throw result.reason;
  return result.value;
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
  // Asked together: each trip to the database takes longer than the query
  const [chain, rows] = await Promise.all([
    parentId ? accessChain(userId, parentId) : null,
    prisma.fsNode.findMany({
      where: { parentId: parentId ?? null, isDeleted: false, ...(parentId ? {} : { ownerId: userId }) },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      omit: { content: true },
      include: { _count: { select: { permissions: { where: { level: { not: 'OWNER' } } } } } },
    }),
  ]);
  const access = chain ? levelFromChain(userId, chain) : 'OWNER';
  if (!access) throw new PermissionError();
  const nodes = rows.map(({ _count, ...node }) => ({
    ...nodeFor(userId, node),
    sharedCount: access === 'OWNER' ? _count.permissions : 0,
  }));
  return { nodes, access };
}

export function recentFiles(userId: string, limit = 6): Promise<Array<Omit<FsNode, 'content'>>> {
  return prisma.fsNode.findMany({
    where: { ownerId: userId, type: 'FILE', isDeleted: false },
    orderBy: { updatedAt: 'desc' },
    omit: { content: true },
    take: limit,
  });
}

// ─── Read file content ────────────────────────────────────────────────────────

export async function readFile(userId: string, nodeId: string): Promise<{ node: FsNode; access: AccessLevel }> {
  const [chain, node] = await Promise.all([
    accessChain(userId, nodeId),
    prisma.fsNode.findUnique({ where: { id: nodeId } }),
  ]);
  const access = levelFromChain(userId, chain);
  if (!access) throw new PermissionError();
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);

  return { node: nodeFor(userId, node), access };
}

// ─── Write file content ───────────────────────────────────────────────────────

export async function writeFile(
  userId: string,
  nodeId: string,
  content: string
): Promise<FsNode> {
  const [, node] = await Promise.all([
    assertPermission(userId, nodeId, 'EDITOR'),
    prisma.fsNode.findUnique({ where: { id: nodeId } }),
  ]);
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

  const [, node, taken] = await Promise.all([
    assertPermission(userId, nodeId, 'EDITOR'),
    prisma.fsNode.findUnique({ where: { id: nodeId } }),
    nameTaken(nodeId, { name: newName }),
  ]);
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);
  if (newName === node.name) return node;
  if (taken) throw new VfsError(`An item named "${newName}" already exists there`, 409);

  const newPath = joinPath(dirname(node.path), newName);
  const updated = await prisma.fsNode.update({
    where: { id: nodeId },
    data: { name: newName, path: newPath },
  });
  if (node.type === 'DIRECTORY') await rewriteDescendantPaths(nodeId, newPath);
  return updated;
}

// ─── Move node ────────────────────────────────────────────────────────────────

export async function moveNode(
  userId: string,
  nodeId: string,
  newParentId: string | null,
  /** Something that must be finished before the item is moved */
  before?: Promise<unknown>,
): Promise<FsNode> {
  const [chain, node, target, taken] = await Promise.all([
    accessChain(userId, nodeId),
    prisma.fsNode.findUnique({ where: { id: nodeId } }),
    newParentId ? openFolder(userId, newParentId).catch((err: Error) => err) : null,
    nameTaken(nodeId, { parentId: newParentId }),
    before,
  ]);
  if (!levelFromChain(userId, chain)) throw new PermissionError();
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);
  if (node.parentId === newParentId) return node; // already there

  if (target instanceof Error) throw target;
  const parent = target?.folder;
  // Moving would hand the item over to someone else; the browser copies instead
  if ((parent?.ownerId ?? userId) !== node.ownerId) {
    throw new VfsError('This belongs to someone else than the folder does: copy it instead', 409, 'DIFFERENT_OWNER');
  }
  if (!canRemove(userId, chain)) throw new PermissionError();
  if (target?.chain.some((link) => link.id === nodeId)) throw new VfsError('Cannot move a folder into itself');
  if (taken) throw new VfsError(`An item named "${node.name}" already exists there`, 409);

  const newPath = joinPath(parent?.path ?? '', node.name);
  const updated = await prisma.fsNode.update({
    where: { id: nodeId },
    data: { parentId: newParentId, path: newPath },
  });
  if (node.type === 'DIRECTORY') await rewriteDescendantPaths(nodeId, newPath);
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
  const [, items, target] = await Promise.all([
    assertPermission(userId, nodeId, 'VIEWER'),
    subtree(nodeId),
    newParentId ? openFolder(userId, newParentId).catch((err: Error) => err) : null,
  ]);
  const node = items[0];
  if (!node) throw new VfsError('Node not found', 404);
  if (target instanceof Error) throw target;
  if (target?.chain.some((link) => link.id === nodeId)) throw new VfsError('Cannot copy a folder into itself');
  if (items.length > MAX_COPY_ITEMS) throw new VfsError(`Folders with more than ${MAX_COPY_ITEMS} items cannot be copied`);

  return copyItems(items, target?.folder ?? null, newName ?? `${node.name} (copy)`, userId);
}

/** Copies a file that someone sent to the user into their home folder. The caller checks that it was sent. */
export async function receiveFile(userId: string, nodeId: string): Promise<FsNode> {
  const [items, home] = await Promise.all([
    subtree(nodeId),
    prisma.fsNode.findFirst({ where: { ownerId: userId, parentId: null, name: 'home', type: 'DIRECTORY', isDeleted: false } }),
  ]);
  if (items[0]?.type !== 'FILE') throw new VfsError('The sender has deleted this file', 404);

  const siblings = await prisma.fsNode.findMany({ where: { parentId: home?.id ?? null, ownerId: userId, isDeleted: false }, select: { name: true } });
  const taken = new Set(siblings.map((n) => n.name));
  let name = items[0].name;
  for (let i = 2; taken.has(name); i++) name = numberedName(items[0].name, i);
  return copyItems(items, home, name, userId);
}

/** Puts copies of an item and what is in it (from subtree()) into a folder, or at the top level. */
async function copyItems(items: NodeInfo[], parent: FsNode | null, name: string, userId: string): Promise<FsNode> {
  const nodeId = items[0].id;
  const newParentId = parent?.id ?? null;
  const ownerId = parent?.ownerId ?? userId;
  const total = (list: NodeInfo[]) => list.reduce((sum, item) => sum + item.size, 0);
  const uploads = items.filter((item) => item.storageKey);
  const [existing] = await Promise.all([
    prisma.fsNode.findFirst({
      where: { parentId: newParentId, name, isDeleted: false, ...(newParentId ? {} : { ownerId }) },
      select: { id: true },
    }),
    uploads.length > 0 ? assertSpace(ownerId, total(uploads), userId) : null,
    assertGuestSpace(ownerId, total(items) - total(uploads), { newItems: items.length }),
    savePendingEdits(items.filter(isDocument).map((item) => item.id)), // include the latest edits
  ]);
  if (existing) throw new VfsError(`A file named "${name}" already exists here`, 409);

  const made = new Map<string, { id: string; path: string }>(); // source id → its copy
  const copies = items.map((source): NodeCopy => {
    const isRoot = source.id === nodeId;
    const into = isRoot ? null : made.get(source.parentId!)!;
    const copy = {
      sourceId: source.id,
      id: newId(),
      name: isRoot ? name : source.name,
      parentId: isRoot ? newParentId : into!.id,
      path: isRoot ? joinPath(parent?.path ?? '', name) : joinPath(into!.path, source.name),
    };
    made.set(source.id, copy);
    return { ...copy, storageKey: source.storageKey ? `${ownerId}/${copy.id}` : null };
  });

  const keys: string[] = [];
  try {
    // Uploaded files: each copy gets its own stored object
    for (const [i, source] of items.entries()) {
      const key = copies[i].storageKey;
      if (!key) continue;
      await copyObject(source.storageKey!, key);
      keys.push(key);
    }
    const root = (await insertCopies(copies, ownerId, userId)).find((copy) => copy.id === copies[0].id);
    if (!root) throw new VfsError('Node not found', 404); // deleted for good meanwhile
    return root;
  } catch (error) {
    if (keys.length > 0) await deleteObjects(keys).catch(() => {});
    throw error;
  }
}

// ─── Delete (move to the owner's Trash) ───────────────────────────────────────

/** Returns the ids of everything that was deleted, the item itself first. */
export async function deleteNode(
  userId: string,
  nodeId: string
): Promise<string[]> {
  const [chain, node, inside] = await Promise.all([
    accessChain(userId, nodeId),
    prisma.fsNode.findUnique({ where: { id: nodeId }, select: { isDeleted: true } }),
    descendantIds(nodeId),
  ]);
  if (!canRemove(userId, chain)) throw new PermissionError();
  if (!node || node.isDeleted) throw new VfsError('Node not found', 404);

  // Only this node and what is actually inside it (other users have
  // folders with the same paths, so paths must not be used here).
  // They share one deletedAt: that is how lib/vfs/trash.ts knows what was
  // deleted together.
  const ids = [nodeId, ...inside];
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
  const nodes = await prisma.$queryRaw<NodeInfo[]>`
    WITH RECURSIVE shared AS (
      SELECT n.id FROM fs_nodes n JOIN fs_permissions perm ON perm."nodeId" = n.id
      WHERE perm."userId" = ${userId} AND n."ownerId" <> ${userId} AND NOT n."isDeleted"
      UNION
      SELECT c.id FROM fs_nodes c JOIN shared ON c."parentId" = shared.id WHERE NOT c."isDeleted"
    )
    SELECT ${nodeColumns('n')} FROM fs_nodes n
    WHERE NOT n."isDeleted"
      AND (n."ownerId" = ${userId} OR n.id IN (SELECT id FROM shared))
      AND position(lower(${query}) in lower(n.name)) > 0
    ORDER BY n."updatedAt" DESC
    LIMIT ${limit}`;
  return nodes.map((n) => nodeFor(userId, n));
}

export type TextMatch = Omit<FsNode, 'content'> & { snippet: string };

/** Files with the text in them. The ones with it in their name are left to searchNodes(). */
export async function searchInFiles(userId: string, query: string, limit = 20): Promise<TextMatch[]> {
  // A document keeps its text as a JSON string, next to its (binary) state
  const rows = await prisma.$queryRaw<Array<NodeInfo & { piece: string; pieceAt: number; textLength: number }>>`
    WITH RECURSIVE shared AS (
      SELECT n.id FROM fs_nodes n JOIN fs_permissions perm ON perm."nodeId" = n.id
      WHERE perm."userId" = ${userId} AND n."ownerId" <> ${userId} AND NOT n."isDeleted"
      UNION
      SELECT c.id FROM fs_nodes c JOIN shared ON c."parentId" = shared.id WHERE NOT c."isDeleted"
    ), texts AS MATERIALIZED (
      SELECT n.id, n."updatedAt",
        CASE WHEN n."mimeType" = ${DOC_MIME} THEN split_part(split_part(n.content, '","state":"', 1), '"text":"', 2) ELSE n.content END AS text,
        CASE WHEN n."mimeType" = ${DOC_MIME} THEN ${inJson(query)} ELSE ${query} END AS wanted
      FROM fs_nodes n
      WHERE n.type = 'FILE' AND NOT n."isDeleted" AND n."storageKey" IS NULL
        AND (n."ownerId" = ${userId} OR n.id IN (SELECT id FROM shared))
        AND n.content <> '' AND n.content NOT LIKE 'data:%;base64,%' AND lower(n.name) NOT LIKE ${`%${DRAWING_EXTENSION}`}
        AND position(lower(${query}) in lower(n.name)) = 0
    ), found AS (
      SELECT id, text, at FROM (SELECT id, "updatedAt", text, position(lower(wanted) in lower(text)) AS at FROM texts) t
      WHERE at > 0
      ORDER BY "updatedAt" DESC
      LIMIT ${limit}
    )
    SELECT ${nodeColumns('n')}, greatest(1, found.at - ${SNIPPET_BEFORE}::int) AS "pieceAt", length(found.text) AS "textLength",
      substring(found.text from greatest(1, found.at - ${SNIPPET_BEFORE}::int) for ${SNIPPET_LENGTH}::int) AS piece
    FROM found JOIN fs_nodes n ON n.id = found.id
    ORDER BY n."updatedAt" DESC`;
  return rows.map(({ piece, pieceAt, textLength, ...node }) => ({
    ...nodeFor(userId, node),
    snippet: tidySnippet(piece, { json: isDocument(node), cutStart: pieceAt > 1, cutEnd: pieceAt + SNIPPET_LENGTH <= textLength }),
  }));
}

// ─── Bootstrap home directory for new users ──────────────────────────────────

export async function bootstrapUserHomeDirectory(userId: string): Promise<void> {
  const existing = await prisma.fsNode.findFirst({
    where: { ownerId: userId, parentId: null, name: 'home', isDeleted: false },
  });
  if (existing) return;

  const home = { id: newId(), name: 'home', type: 'DIRECTORY' as const, parentId: null, ownerId: userId, path: '/home' };
  const inHome = (name: string, extra: Partial<NewNode> = {}): NewNode => ({ id: newId(), name, type: 'DIRECTORY', parentId: home.id, ownerId: userId, path: `/home/${name}`, ...extra });
  await insertNodes([
    home,
    inHome('Documents'),
    inHome('Downloads'),
    inHome('Desktop'),
    inHome('Welcome.txt', {
      type: 'FILE',
      content: 'Welcome to BrowserOS!\n\nThis is your home directory. Feel free to create files and folders.',
      mimeType: 'text/plain',
    }),
  ], userId);
}
