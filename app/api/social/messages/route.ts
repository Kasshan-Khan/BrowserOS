import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/auth/session';
import { emitFsEvent, emitMessengerEvent, emitToMembers, Events, refreshDocRooms } from '@/lib/socket/server';
import { createNode } from '@/lib/vfs';
import { areFriends, unshareNode } from '@/lib/vfs/sharing';
import { numberedName } from '@/lib/vfs/repair';
import { decodeText, isTextFile } from '@/lib/files';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';

const sendMessageSchema = z.object({
  receiverId: z.string().optional(),
  groupId: z.string().optional(),
  content: z.string().min(1).max(4096),
  attachmentId: z.string().optional(),
  attachmentName: z.string().optional(),
}).refine((data) => data.receiverId || data.groupId, {
  message: 'Either receiverId or groupId is required',
});

const listSchema = z.object({
  friendId: z.string().min(1).optional(),
  groupId: z.string().min(1).optional(),
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).catch(50),
}).refine((q) => q.friendId || q.groupId);

// GET /api/social/messages?friendId=xxx or ?groupId=xxx
// The newest messages, oldest of them first. `before` (the id of a message)
// gives the ones before that; `more` says whether there are any.
export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const query = listSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) return NextResponse.json({ error: 'friendId or groupId is required' }, { status: 400 });
    const { friendId, groupId, before, limit } = query.data;

    const conversation: Prisma.MessageWhereInput = groupId
      ? { groupId }
      : {
          groupId: null,
          OR: [
            { senderId: session.userId, receiverId: friendId },
            { senderId: friendId, receiverId: session.userId },
          ],
        };

    const [membership, newest] = await Promise.all([
      groupId ? prisma.groupMember.findUnique({ where: { groupId_userId: { groupId, userId: session.userId } } }) : null,
      prisma.message.findMany({
        where: conversation,
        include: { sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(before && { cursor: { id: before }, skip: 1 }),
      }),
      // Opening the conversation reads it
      groupId || before ? null : markRead(session.userId, friendId!),
    ]);
    if (groupId && !membership) {
      return NextResponse.json({ error: 'Not a member of this group' }, { status: 403 });
    }

    return NextResponse.json({ messages: newest.slice(0, limit).reverse(), more: newest.length > limit });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 });
  }
}

async function markRead(userId: string, friendId: string): Promise<void> {
  const { count } = await prisma.message.updateMany({
    where: { senderId: friendId, receiverId: userId, isRead: false },
    data: { isRead: true },
  });
  // The user's other tabs and devices stop showing them as new
  if (count > 0) emitMessengerEvent(userId, Events.MESSENGER_READ, { friendId });
}

// PATCH /api/social/messages — A message that arrived in the open conversation was read
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = z.object({ readFrom: z.string().min(1) }).safeParse(await request.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
    await markRead(session.userId, body.data.readFrom);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Failed to update messages' }, { status: 500 });
  }
}

/** Saves a sent file in the sender's files and lets the receivers view it. */
async function storeAttachment(userId: string, file: File, receivers: string[]) {
  const bytes = await file.arrayBuffer();
  // Text stays readable, so receivers can open it; other files are kept as a data: URL
  const text = isTextFile(file.name, file.type) ? decodeText(new Uint8Array(bytes)) : null;
  const content = text || `data:${file.type || 'application/octet-stream'};base64,${Buffer.from(bytes).toString('base64')}`;

  // The same file can be sent more than once
  const taken = new Set((await prisma.fsNode.findMany({
    where: { ownerId: userId, parentId: null, isDeleted: false },
    select: { name: true },
  })).map((n) => n.name));
  let name = file.name;
  for (let i = 2; taken.has(name); i++) name = numberedName(file.name, i);

  const node = await createNode({ name, type: 'FILE', content, mimeType: file.type, userId });
  await prisma.fsPermission.createMany({
    data: receivers.map((id) => ({ nodeId: node.id, userId: id, level: 'VIEWER' as const, grantedBy: userId })),
  });
  for (const id of receivers) emitFsEvent(id, Events.FS_SHARES_CHANGED, {});
  return node;
}

// POST /api/social/messages — Send a message (DM or group)
export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const contentType = request.headers.get('content-type') || '';
    let body: any = {};
    let file: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const sent = formData.get('file');
      if (sent instanceof File) file = sent;
      body.content = formData.get('content') || (file ? `Shared a file: ${file.name}` : '');
      if (formData.get('receiverId')) body.receiverId = formData.get('receiverId');
      if (formData.get('groupId')) body.groupId = formData.get('groupId');
    } else {
      body = await request.json();
    }

    const { receiverId, groupId, content, ...sentAttachment } = sendMessageSchema.parse(body);
    let { attachmentId, attachmentName } = sentAttachment;

    // Checked before anything is stored: a file must never reach someone who
    // is not a friend or in the same group
    const group = groupId
      ? await prisma.groupChat.findUnique({ where: { id: groupId }, select: { name: true, members: { select: { userId: true } } } })
      : null;
    const members = group?.members.map((m) => m.userId) ?? [];
    if (groupId) {
      if (!members.includes(session.userId)) {
        return NextResponse.json({ error: 'Not a member of this group' }, { status: 403 });
      }
    } else if (!receiverId || !(await areFriends(session.userId, receiverId))) {
      return NextResponse.json({ error: 'You can only message friends' }, { status: 403 });
    }

    if (file) {
      const receivers = groupId ? members.filter((id) => id !== session.userId) : [receiverId!];
      const node = await storeAttachment(session.userId, file, receivers);
      attachmentId = node.id;
      attachmentName = file.name;
    }

    if (groupId) {
      const message = await prisma.message.create({
        data: {
          senderId: session.userId,
          groupId,
          content,
          attachmentId,
          attachmentName,
        },
        include: {
          sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        },
      });

      emitToMembers(members, Events.GROUP_MESSAGE_RECEIVED, { message, group: { id: groupId, name: group!.name } });

      return NextResponse.json({ message }, { status: 201 });
    }

    // DM
    const message = await prisma.message.create({
      data: {
        senderId: session.userId,
        receiverId: receiverId!,
        content,
        attachmentId,
        attachmentName,
      },
      include: {
        sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      },
    });

    // Notify both sender and receiver
    emitMessengerEvent(receiverId!, Events.MESSENGER_MESSAGE_RECEIVED, { message });
    emitMessengerEvent(session.userId, Events.MESSENGER_MESSAGE_RECEIVED, { message });

    return NextResponse.json({ message }, { status: 201 });
  } catch (error: any) {
    if (error.name === 'ZodError') return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 });
  }
}

// DELETE /api/social/messages?id=xxx — Deletes an own message, for everyone.
// A file that was sent with it stays with the sender, but the others lose it.
export async function DELETE(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const id = new URL(request.url).searchParams.get('id') ?? '';
    const message = await prisma.message.findUnique({
      where: { id },
      select: { senderId: true, receiverId: true, groupId: true, attachmentId: true, group: { select: { members: { select: { userId: true } } } } },
    });
    if (!message || message.senderId !== session.userId) return NextResponse.json({ error: 'Message not found' }, { status: 404 });

    await prisma.message.deleteMany({ where: { id } });
    const { receiverId, groupId, attachmentId } = message;
    const others = (receiverId ? [receiverId] : message.group?.members.map((m) => m.userId) ?? []).filter((userId) => userId !== session.userId);
    if (attachmentId) {
      for (const userId of others) {
        // It may be deleted, or not shared with them any more
        await unshareNode(session.userId, attachmentId, userId).then(() => emitFsEvent(userId, Events.FS_SHARES_CHANGED, {}), () => {});
      }
      void refreshDocRooms(others, [attachmentId]);
    }
    emitToMembers([session.userId, ...others], Events.MESSENGER_MESSAGE_DELETED, { id, senderId: session.userId, receiverId, groupId });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Failed to delete the message' }, { status: 500 });
  }
}
