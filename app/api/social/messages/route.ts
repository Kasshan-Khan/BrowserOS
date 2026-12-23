import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/auth/session';
import { emitFsEvent, emitMessengerEvent, emitToGroup, Events } from '@/lib/socket/server';
import { createNode } from '@/lib/vfs';
import { areFriends } from '@/lib/vfs/sharing';
import { numberedName } from '@/lib/vfs/repair';
import { decodeText, isTextFile } from '@/lib/files';
import { z } from 'zod';

const sendMessageSchema = z.object({
  receiverId: z.string().optional(),
  groupId: z.string().optional(),
  content: z.string().min(1).max(4096),
  attachmentId: z.string().optional(),
  attachmentName: z.string().optional(),
}).refine((data) => data.receiverId || data.groupId, {
  message: 'Either receiverId or groupId is required',
});

// GET /api/social/messages?friendId=xxx or ?groupId=xxx
export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const friendId = searchParams.get('friendId');
    const groupId = searchParams.get('groupId');
    const cursor = searchParams.get('cursor');
    const limit = Math.min(parseInt(searchParams.get('limit') ?? '50'), 100);

    if (groupId) {
      // Verify user is a member
      const membership = await prisma.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId: session.userId } },
      });
      if (!membership) {
        return NextResponse.json({ error: 'Not a member of this group' }, { status: 403 });
      }

      const messages = await prisma.message.findMany({
        where: { groupId },
        include: {
          sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      });

      return NextResponse.json({ messages });
    }

    if (!friendId) {
      return NextResponse.json({ error: 'friendId or groupId is required' }, { status: 400 });
    }

    const messages = await prisma.message.findMany({
      where: {
        groupId: null,
        OR: [
          { senderId: session.userId, receiverId: friendId },
          { senderId: friendId, receiverId: session.userId },
        ],
      },
      include: {
        sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });

    // Mark unread messages as read
    await prisma.message.updateMany({
      where: {
        senderId: friendId,
        receiverId: session.userId,
        isRead: false,
      },
      data: { isRead: true },
    });

    return NextResponse.json({ messages });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 });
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
    if (groupId) {
      const membership = await prisma.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId: session.userId } },
      });
      if (!membership) {
        return NextResponse.json({ error: 'Not a member of this group' }, { status: 403 });
      }
    } else if (!receiverId || !(await areFriends(session.userId, receiverId))) {
      return NextResponse.json({ error: 'You can only message friends' }, { status: 403 });
    }

    if (file) {
      const receivers = groupId
        ? (await prisma.groupMember.findMany({ where: { groupId, userId: { not: session.userId } }, select: { userId: true } })).map((m) => m.userId)
        : [receiverId!];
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

      emitToGroup(groupId, Events.GROUP_MESSAGE_RECEIVED, { message });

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
