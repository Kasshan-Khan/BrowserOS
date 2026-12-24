import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { getEffectivePermission, PermissionError } from '@/lib/rbac';
import { atLeast, type AccessLevel } from '@/lib/vfs/access';
import { VfsError } from '@/lib/vfs/errors';
import { isDocument } from '@/lib/docs/format';

// Comments on documents. Everyone who can see the document can read and write
// them. Editors, and whoever started a thread, can resolve it; people delete
// their own comments, and the owner of the document can delete any.

const MAX_COMMENTS = 1000; // per document

const author = { select: { id: true, username: true, displayName: true } } as const;

async function commentable(userId: string, nodeId: string) {
  const access = await getEffectivePermission(userId, nodeId);
  if (!access) throw new PermissionError();
  const node = await prisma.fsNode.findUnique({
    where: { id: nodeId },
    select: { id: true, name: true, ownerId: true, isDeleted: true, mimeType: true },
  });
  if (!node || node.isDeleted) throw new VfsError('File not found', 404);
  if (!isDocument(node)) throw new VfsError('Only documents can have comments');
  return { access: access as AccessLevel, node };
}

export async function listComments(userId: string, nodeId: string) {
  await commentable(userId, nodeId);
  const comments = await prisma.docComment.findMany({
    where: { nodeId },
    orderBy: { createdAt: 'asc' },
    take: MAX_COMMENTS,
    include: { author },
  });
  return comments.filter((c) => !c.threadId).map((thread) => ({
    ...thread,
    replies: comments.filter((c) => c.threadId === thread.id),
  }));
}

export async function addComment(
  userId: string,
  nodeId: string,
  input: { body: string; threadId?: string; quote?: string; anchor?: { from: string; to: string } },
) {
  const { node } = await commentable(userId, nodeId);
  if ((await prisma.docComment.count({ where: { nodeId } })) >= MAX_COMMENTS) {
    throw new VfsError('This document has too many comments. Delete some first');
  }
  const thread = input.threadId ? await prisma.docComment.findUnique({ where: { id: input.threadId } }) : null;
  if (input.threadId && (!thread || thread.nodeId !== nodeId || thread.threadId)) {
    throw new VfsError('This comment was deleted', 404);
  }

  const comment = await prisma.docComment.create({
    data: thread
      ? { nodeId, authorId: userId, threadId: thread.id, body: input.body }
      : { nodeId, authorId: userId, body: input.body, quote: input.quote, anchor: input.anchor ?? Prisma.JsonNull },
    include: { author },
  });
  // A reply opens a resolved thread again
  if (thread?.resolvedAt) await prisma.docComment.update({ where: { id: thread.id }, data: { resolvedAt: null } });

  const others = thread
    ? await prisma.docComment.findMany({ where: { OR: [{ id: thread.id }, { threadId: thread.id }] }, select: { authorId: true } })
    : [];
  const toNotify = [...new Set([node.ownerId, ...others.map((o) => o.authorId)])].filter((id) => id !== userId);
  return { comment, name: node.name, toNotify: await stillAllowed(toNotify, nodeId) };
}

/** People in a thread may have lost access since. */
async function stillAllowed(userIds: string[], nodeId: string): Promise<string[]> {
  const levels = await Promise.all(userIds.map((id) => getEffectivePermission(id, nodeId)));
  return userIds.filter((_, i) => levels[i] !== null);
}

export async function setResolved(userId: string, nodeId: string, commentId: string, resolved: boolean): Promise<void> {
  const { access } = await commentable(userId, nodeId);
  const comment = await prisma.docComment.findUnique({ where: { id: commentId } });
  if (!comment || comment.nodeId !== nodeId || comment.threadId) throw new VfsError('This comment was deleted', 404);
  if (comment.authorId !== userId && !atLeast(access, 'EDITOR')) throw new PermissionError();
  await prisma.docComment.update({ where: { id: commentId }, data: { resolvedAt: resolved ? new Date() : null } });
}

export async function deleteComment(userId: string, nodeId: string, commentId: string): Promise<void> {
  const { access } = await commentable(userId, nodeId);
  const comment = await prisma.docComment.findUnique({ where: { id: commentId } });
  if (!comment || comment.nodeId !== nodeId) throw new VfsError('This comment was deleted', 404);
  if (comment.authorId !== userId && access !== 'OWNER') throw new PermissionError();
  await prisma.docComment.delete({ where: { id: commentId } }); // its replies go with it
}
