import { prisma } from '@/lib/db';
import { accessChain, PermissionError } from '@/lib/rbac';
import { nodeFor } from '@/lib/vfs';
import { levelFromChain } from '@/lib/vfs/access';
import { VfsError } from '@/lib/vfs/errors';

export type ShareLevel = 'VIEWER' | 'EDITOR';

const person = { select: { id: true, username: true, displayName: true } } as const;

export async function areFriends(a: string, b: string): Promise<boolean> {
  const friendship = await prisma.friendship.findFirst({
    where: { status: 'ACCEPTED', OR: [{ userId: a, friendId: b }, { userId: b, friendId: a }] },
    select: { id: true },
  });
  return !!friendship;
}

/** What others shared with the user (newest first), including files sent in chats. */
export async function listSharedWithMe(userId: string) {
  const rows = await prisma.fsPermission.findMany({
    where: { userId, node: { ownerId: { not: userId }, isDeleted: false } },
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { node: { omit: { content: true }, include: { owner: person } } },
  });
  return rows.map(({ node: { owner, ...node }, level }) => ({ ...nodeFor(userId, node), owner, access: level }));
}

/** The item, if the user owns it (or the folder it is in). */
async function ownedNode(userId: string, nodeId: string) {
  const chain = await accessChain(userId, nodeId);
  if (levelFromChain(userId, chain) !== 'OWNER') throw new PermissionError();
  const node = await prisma.fsNode.findUnique({
    where: { id: nodeId },
    select: { id: true, name: true, type: true, ownerId: true, isDeleted: true },
  });
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);
  return { node, chainIds: chain.map((c) => c.id) };
}

/** Who has access: directly, or through a folder it is in. */
export async function listAccess(userId: string, nodeId: string) {
  const { node, chainIds } = await ownedNode(userId, nodeId);
  const rows = await prisma.fsPermission.findMany({
    where: { nodeId: { in: chainIds }, level: { not: 'OWNER' }, userId: { not: node.ownerId } },
    orderBy: { createdAt: 'asc' },
    include: { user: person, node: { select: { id: true, name: true } } },
  });
  return {
    permissions: rows.filter((r) => r.nodeId === nodeId).map((r) => ({ user: r.user, level: r.level })),
    inherited: rows.filter((r) => r.nodeId !== nodeId).map((r) => ({ user: r.user, level: r.level, folder: r.node.name })),
  };
}

export async function shareNode(userId: string, nodeId: string, targetId: string, level: ShareLevel) {
  const { node } = await ownedNode(userId, nodeId);
  if (targetId === userId || targetId === node.ownerId) throw new VfsError('This already belongs to them');
  if (!(await areFriends(userId, targetId))) throw new VfsError('You can only share with friends', 403);

  const before = await prisma.fsPermission.findUnique({ where: { nodeId_userId: { nodeId, userId: targetId } } });
  const permission = await prisma.fsPermission.upsert({
    where: { nodeId_userId: { nodeId, userId: targetId } },
    create: { nodeId, userId: targetId, level, grantedBy: userId },
    update: { level },
    include: { user: person },
  });
  return { node, permission: { user: permission.user, level: permission.level }, isNew: !before };
}

/** The owner takes access away, or someone removes their own. */
export async function unshareNode(userId: string, nodeId: string, targetId: string): Promise<void> {
  if (targetId !== userId) await ownedNode(userId, nodeId);
  const { count } = await prisma.fsPermission.deleteMany({
    where: { nodeId, userId: targetId, node: { ownerId: { not: targetId } } },
  });
  if (count === 0) throw new VfsError('They do not have access to this', 404);
}
