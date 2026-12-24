import { Server as SocketIOServer } from 'socket.io';
import type { Server as HTTPServer } from 'http';
import { createAdapter } from '@socket.io/redis-adapter';
import { redisPub, redisSub, redis } from '@/lib/redis';
import { SESSION_COOKIE } from '@/lib/auth/constants';
import { parse as parseCookie } from 'cookie';
import { isSameOriginRequest } from '@/lib/security/origin';
import {
  appendCollabUpdate,
  canAccessCollab,
  getCollabMeta,
  isValidCollabSessionId,
  isValidUpdate,
  loadCollabState,
  MAX_UPDATE_BYTES,
} from '@/lib/collab/store';
import { isGuest } from '@/lib/auth/guest';
import { initDocs, registerDocHandlers } from '@/lib/socket/docs';

// ─── Global singleton ─────────────────────────────────────────────────────────

const globalForSocket = globalThis as unknown as {
  io: SocketIOServer | undefined;
  contacts: Map<string, { allowed: boolean; expires: number }> | undefined;
};

// ─── Room name builders ───────────────────────────────────────────────────────

export const Rooms = {
  userDesktop: (userId: string) => `desktop:${userId}`,
  userFs: (userId: string) => `fs:${userId}`,
  userNotifications: (userId: string) => `notify:${userId}`,
  session: (sessionId: string) => `session:${sessionId}`,
  collabSession: (sessionId: string) => `collab:session:${sessionId}`,
  doc: (nodeId: string) => `doc:${nodeId}`,
} as const;

// ─── Event names ──────────────────────────────────────────────────────────────

export const Events = {
  // Desktop sync
  DESKTOP_LAYOUT_UPDATED: 'desktop:layout_updated',
  DESKTOP_WALLPAPER_CHANGED: 'desktop:wallpaper_changed',

  // File system sync
  FS_NODE_CREATED: 'fs:node_created',
  FS_NODE_UPDATED: 'fs:node_updated',
  FS_NODE_DELETED: 'fs:node_deleted',
  FS_NODE_MOVED: 'fs:node_moved',
  FS_SHARED: 'fs:shared', // someone shared an item with you
  FS_SHARES_CHANGED: 'fs:shares_changed', // what is shared with you changed

  // Session
  SESSION_ENDED: 'session:ended', // this device was signed out from another one

  // Notifications
  NOTIFICATION: 'notification',

  // Window state
  WINDOW_STATE_UPDATED: 'window:state_updated',

  // Messenger
  MESSENGER_MESSAGE_RECEIVED: 'messenger:message_received',
  MESSENGER_READ: 'messenger:read', // to the reader's own other devices
  MESSENGER_MESSAGE_DELETED: 'messenger:message_deleted', // in a conversation or a group
  MESSENGER_FRIEND_REQUEST: 'messenger:friend_request',
  MESSENGER_FRIEND_REMOVED: 'messenger:friend_removed',

  // Presence
  PRESENCE_ONLINE: 'presence:online',
  PRESENCE_OFFLINE: 'presence:offline',
  PRESENCE_STATUS_CHANGED: 'presence:status_changed',
  PRESENCE_ACTIVITY_CHANGED: 'presence:activity_changed',

  // Group chat
  GROUP_MESSAGE_RECEIVED: 'group:message_received',
  GROUP_MEMBER_JOINED: 'group:member_joined',
  GROUP_MEMBER_LEFT: 'group:member_left',

  // Collaborative editing
  COLLAB_INVITE: 'collab:invite',
  COLLAB_JOIN: 'collab:join',
  COLLAB_LEAVE: 'collab:leave',
  COLLAB_UPDATE: 'collab:update',
  COLLAB_CURSOR_MOVE: 'collab:cursor_move',

  // Documents app
  DOC_UPDATE: 'doc:update',
  DOC_CURSOR: 'doc:cursor',
  DOC_PEER_JOINED: 'doc:peer_joined',
  DOC_PEER_LEFT: 'doc:peer_left',
  DOC_REJOIN: 'doc:rejoin', // access may have changed: join again to find out
  DOC_COMMENTS_CHANGED: 'doc:comments_changed',
  DOC_COMMENTED: 'doc:commented', // to the owner and others in the thread, wherever they are

  // WebRTC signaling
  CALL_INITIATE: 'call:initiate',
  CALL_ACCEPT: 'call:accept',
  CALL_REJECT: 'call:reject',
  CALL_END: 'call:end',
  CALL_HANDLED: 'call:handled', // answered or declined on another device of the same user
  CALL_OFFER: 'call:offer',
  CALL_ANSWER: 'call:answer',
  CALL_ICE_CANDIDATE: 'call:ice_candidate',

  // AirDrop
  AIRDROP_REQUEST: 'airdrop:request',
  AIRDROP_ACCEPTED: 'airdrop:accepted',
  AIRDROP_REJECTED: 'airdrop:rejected',
  AIRDROP_COMPLETE: 'airdrop:complete',
} as const;

// ─── Redis keys for presence ──────────────────────────────────────────────────

export const ONLINE_USERS_KEY = 'online_users';

export async function setUserOnline(userId: string): Promise<void> {
  await redis.sadd(ONLINE_USERS_KEY, userId);
}

export async function setUserOffline(userId: string): Promise<void> {
  await redis.srem(ONLINE_USERS_KEY, userId);
}

export async function getOnlineUsers(): Promise<string[]> {
  return redis.smembers(ONLINE_USERS_KEY);
}

export async function isUserOnline(userId: string): Promise<boolean> {
  return (await redis.sismember(ONLINE_USERS_KEY, userId)) === 1;
}

// ─── Authorization helpers ────────────────────────────────────────────────────

const CONTACT_CACHE_MS = 60_000;
// How often a connected socket checks that its session is still valid
const SESSION_CHECK_INTERVAL_MS = 5 * 60_000;
// Shared by server.ts and the routes, which each load this file
const contactCache = (globalForSocket.contacts ??= new Map());
const contactKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** After two users became friends, or stopped being friends. */
export const forgetContact = (a: string, b: string): void => void contactCache.delete(contactKey(a, b));

/** True when two users are friends or share a group chat (cached briefly). */
async function canContact(userId: string, otherUserId: string): Promise<boolean> {
  const key = contactKey(userId, otherUserId);
  const cached = contactCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.allowed;

  const { prisma } = await import('@/lib/db');
  const friendship = await prisma.friendship.findFirst({
    where: {
      status: 'ACCEPTED',
      OR: [
        { userId, friendId: otherUserId },
        { userId: otherUserId, friendId: userId },
      ],
    },
    select: { id: true },
  });
  const allowed =
    !!friendship ||
    !!(await prisma.groupMember.findFirst({
      where: { userId, group: { members: { some: { userId: otherUserId } } } },
      select: { id: true },
    }));

  if (contactCache.size > 10_000) contactCache.clear();
  contactCache.set(key, { allowed, expires: Date.now() + CONTACT_CACHE_MS });
  return allowed;
}

// ─── Initialize Socket.IO server ──────────────────────────────────────────────

export function initSocketIO(httpServer: HTTPServer): SocketIOServer {
  if (globalForSocket.io) return globalForSocket.io;

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (requestOrigin, callback) => {
        // Allow any origin in development (useful for ngrok/cloudflare tunnels)
        if (process.env.NODE_ENV !== 'production') {
          callback(null, true);
        } else {
          callback(null, process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000');
        }
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Redis adapter for horizontal scaling
  io.adapter(createAdapter(redisPub, redisSub));
  initDocs();

  // ─── Authentication middleware ─────────────────────────────────────────────

  io.use(async (socket, next) => {
    try {
      // Block cross-site WebSocket hijacking: the page must be our own origin
      const handshakeHeaders = new Headers();
      for (const [key, value] of Object.entries(socket.handshake.headers)) {
        if (typeof value === 'string') handshakeHeaders.set(key, value);
        else if (Array.isArray(value)) handshakeHeaders.set(key, value.join(', '));
      }
      const handshakeUrl = `http://${socket.handshake.headers.host ?? 'localhost'}/`;
      if (!isSameOriginRequest(handshakeHeaders, handshakeUrl)) {
        return next(new Error('Origin not allowed'));
      }

      const cookieHeader = socket.handshake.headers.cookie ?? '';
      const cookies = parseCookie(cookieHeader);
      const sessionToken = cookies[SESSION_COOKIE];

      if (!sessionToken) {
        return next(new Error('Authentication required'));
      }

      // Same lookup as HTTP requests: Redis first, database fallback
      const { resolveSessionToken } = await import('@/lib/auth/session-store');
      const session = await resolveSessionToken(sessionToken);

      if (!session) {
        return next(new Error('Invalid or expired session'));
      }

      socket.data.userId = session.userId;
      socket.data.username = session.username;
      socket.data.displayName = session.displayName;
      socket.data.isGuest = isGuest(session);
      socket.data.sessionId = session.sessionId;
      socket.data.sessionToken = sessionToken;

      next();
    } catch (err) {
      console.error('[Socket.IO] Authentication error:', err);
      next(new Error('Authentication failed'));
    }
  });

  // ─── Connection handler ────────────────────────────────────────────────────

  io.on('connection', async (socket) => {
    const { userId, username } = socket.data as { userId: string; username: string };

    console.log(`[Socket.IO] Client connected: ${userId} (${socket.id})`);

    // Async handlers must never throw: an unhandled rejection would crash
    // the whole server process.
    const safely = <A extends unknown[]>(name: string, handler: (...args: A) => Promise<void> | void) =>
      (...args: A) => {
        Promise.resolve()
          .then(() => handler(...args))
          .catch((err) => console.error(`[Socket.IO] Handler "${name}" failed for ${userId}:`, err));
      };

    // All event handlers below are registered synchronously, before the first
    // await, so events a client sends right after connecting are never lost.

    // ─── Presence events ─────────────────────────────────────────────────────

    socket.on('presence:set_status', safely('presence:set_status', (data: { status?: unknown; statusText?: unknown }) => {
      // Echo to the user's own other devices only
      emitToUser(userId, Events.PRESENCE_STATUS_CHANGED, {
        status: typeof data?.status === 'string' ? data.status : undefined,
        statusText: typeof data?.statusText === 'string' ? data.statusText.slice(0, 200) : undefined,
        userId,
      });
    }));

    socket.on('presence:activity', safely('presence:activity', (data: { currentApp?: unknown }) => {
      // Broadcast what app the user is currently using. Only the known field
      // is forwarded, so a client cannot spoof another user's id.
      const currentApp = typeof data?.currentApp === 'string' ? data.currentApp.slice(0, 100) : null;
      return broadcastPresence(io, userId, 'activity', { currentApp });
    }));

    // ─── Collaborative editing events ────────────────────────────────────────

    const inCollabRoom = (sessionId: unknown): sessionId is string =>
      isValidCollabSessionId(sessionId) && socket.rooms.has(Rooms.collabSession(sessionId));

    socket.on('collab:join', safely('collab:join', async (
      payload: { sessionId?: unknown },
      ack?: (response: { ok: true; state: Uint8Array } | { ok: false; error: string }) => void
    ) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      const sessionId = payload?.sessionId;
      if (!isValidCollabSessionId(sessionId)) return respond({ ok: false, error: 'Invalid session' });

      const meta = await getCollabMeta(sessionId);
      if (!meta || !canAccessCollab(meta, userId)) {
        return respond({ ok: false, error: 'Session not found or access denied' });
      }

      // Join before loading: any update persisted after the load is then
      // guaranteed to reach this socket through the room broadcast.
      await socket.join(Rooms.collabSession(sessionId));
      try {
        const state = await loadCollabState(sessionId, meta.content);
        socket.to(Rooms.collabSession(sessionId)).emit(Events.COLLAB_JOIN, { userId, username });
        respond({ ok: true, state });
      } catch (err) {
        await socket.leave(Rooms.collabSession(sessionId));
        respond({ ok: false, error: 'Could not load document' });
        throw err;
      }
    }));

    socket.on('collab:leave', safely('collab:leave', async ({ sessionId }: { sessionId?: unknown } = {}) => {
      if (!inCollabRoom(sessionId)) return;
      socket.to(Rooms.collabSession(sessionId)).emit(Events.COLLAB_LEAVE, { userId, username });
      await socket.leave(Rooms.collabSession(sessionId));
    }));

    socket.on('collab:update', safely('collab:update', async ({ sessionId, update }: { sessionId?: unknown; update?: unknown } = {}) => {
      if (!inCollabRoom(sessionId)) return;
      if (!(update instanceof Uint8Array) || update.byteLength === 0 || update.byteLength > MAX_UPDATE_BYTES) return;
      const bytes = new Uint8Array(update);
      if (!isValidUpdate(bytes)) return;

      // Persist first, then broadcast (see collab:join)
      await appendCollabUpdate(sessionId, bytes);
      socket.to(Rooms.collabSession(sessionId)).emit(Events.COLLAB_UPDATE, { userId, update: bytes });
    }));

    socket.on('collab:cursor_move', safely('collab:cursor_move', ({ sessionId, line, column }: { sessionId?: unknown; line?: unknown; column?: unknown } = {}) => {
      if (!inCollabRoom(sessionId)) return;
      if (typeof line !== 'number' || typeof column !== 'number') return;
      socket.to(Rooms.collabSession(sessionId)).emit(Events.COLLAB_CURSOR_MOVE, {
        userId,
        username,
        line,
        column,
      });
    }));

    registerDocHandlers(io, socket, safely);

    // ─── WebRTC signaling relay ──────────────────────────────────────────────
    // Signals are only relayed between friends or members of a shared group.

    const relayCallEvent = (
      clientEvent: string,
      serverEvent: string,
      build: (payload: Record<string, unknown>) => Record<string, unknown>
    ) => {
      socket.on(clientEvent, safely(clientEvent, async (payload: Record<string, unknown> = {}) => {
        const targetUserId = payload?.targetUserId;
        if (typeof targetUserId !== 'string' || !targetUserId || targetUserId === userId) return;
        if (!(await canContact(userId, targetUserId))) return;
        io.to(Rooms.userNotifications(targetUserId)).emit(serverEvent, {
          ...build(payload),
          fromUserId: userId,
        });
        // The user's other devices stop ringing
        if (serverEvent === Events.CALL_ACCEPT || serverEvent === Events.CALL_REJECT) {
          socket.to(Rooms.userNotifications(userId)).emit(Events.CALL_HANDLED, { fromUserId: targetUserId });
        }
      }));
    };

    relayCallEvent('call:offer', Events.CALL_OFFER, (p) => ({ fromUsername: username, offer: p.offer }));
    relayCallEvent('call:answer', Events.CALL_ANSWER, (p) => ({ answer: p.answer }));
    relayCallEvent('call:ice_candidate', Events.CALL_ICE_CANDIDATE, (p) => ({ candidate: p.candidate }));
    relayCallEvent('call:initiate', Events.CALL_INITIATE, (p) => ({
      fromUsername: username,
      callType: p.callType === 'audio' ? 'audio' : 'video',
    }));
    relayCallEvent('call:accept', Events.CALL_ACCEPT, () => ({}));
    relayCallEvent('call:reject', Events.CALL_REJECT, () => ({}));
    relayCallEvent('call:end', Events.CALL_END, () => ({}));

    // ─── Disconnect ──────────────────────────────────────────────────────────

    // Tell collab peers this user left (rooms are still known here)
    socket.on('disconnecting', () => {
      for (const room of socket.rooms) {
        if (room.startsWith('collab:session:')) {
          socket.to(room).emit(Events.COLLAB_LEAVE, { userId, username });
        }
      }
    });

    // A socket can stay connected for hours: drop it once its session ends
    // (logged out elsewhere, expired, or the user was deactivated).
    const sessionCheck = setInterval(safely('sessionCheck', async () => {
      const { isSessionTokenValid } = await import('@/lib/auth/session-store');
      if (!(await isSessionTokenValid(socket.data.sessionToken as string))) {
        console.log(`[Socket.IO] Session ended, disconnecting: ${userId} (${socket.id})`);
        socket.disconnect(true);
      }
    }), SESSION_CHECK_INTERVAL_MS);

    socket.on('disconnect', safely('disconnect', async (reason: string) => {
      clearInterval(sessionCheck);
      console.log(`[Socket.IO] Client disconnected: ${userId} — ${reason}`);

      // Check if user has other active connections before marking offline
      const sockets = await io.in(Rooms.userNotifications(userId)).fetchSockets();
      if (sockets.length === 0) {
        await setUserOffline(userId);
        broadcastPresence(io, userId, 'offline');
      }
    }));

    // ─── Connection setup (after handlers are registered) ───────────────────

    try {
      // Join personal rooms
      await socket.join(Rooms.userDesktop(userId));
      await socket.join(Rooms.userFs(userId));
      await socket.join(Rooms.userNotifications(userId));
      await socket.join(Rooms.session(socket.data.sessionId as string));

      // Mark user online
      await setUserOnline(userId);
    } catch (err) {
      console.error('[Socket.IO] Connection setup failed:', err);
    }

    // Broadcast online status to friends
    broadcastPresence(io, userId, 'online');

    // Client acknowledges it's ready
    socket.emit('ready', { userId });
  });

  globalForSocket.io = io;
  return io;
}

// ─── Presence broadcast helper ────────────────────────────────────────────────

async function broadcastPresence(
  io: SocketIOServer,
  userId: string,
  type: 'online' | 'offline' | 'activity',
  data?: Record<string, unknown>
): Promise<void> {
  try {
    const { prisma } = await import('@/lib/db');
    const friendships = await prisma.friendship.findMany({
      where: {
        status: 'ACCEPTED',
        OR: [{ userId }, { friendId: userId }],
      },
    });

    const friendIds = friendships.map((f : any) =>
      f.userId === userId ? f.friendId : f.userId
    );

    const event = type === 'activity'
      ? Events.PRESENCE_ACTIVITY_CHANGED
      : type === 'online'
        ? Events.PRESENCE_ONLINE
        : Events.PRESENCE_OFFLINE;

    for (const friendId of friendIds) {
      io.to(Rooms.userNotifications(friendId)).emit(event, {
        userId,
        ...data,
      });
    }
  } catch (err) {
    console.error('[Socket.IO] Failed to broadcast presence:', err);
  }
}

export function getIO(): SocketIOServer | undefined {
  return globalForSocket.io;
}

// ─── Emit helpers (server-side) ───────────────────────────────────────────────

export function emitToUser(userId: string, event: string, data: unknown): void {
  const io = getIO();
  if (!io) return;
  io.to(Rooms.userNotifications(userId)).emit(event, data);
}

export function emitFsEvent(userId: string, event: string, data: unknown): void {
  const io = getIO();
  if (!io) return;
  io.to(Rooms.userFs(userId)).emit(event, data);
}

/** Tells the devices of ended sessions to go to the login page, and disconnects them. */
export function endSocketSessions(sessionIds: string[]): void {
  const io = getIO();
  if (!io || sessionIds.length === 0) return;
  const rooms = sessionIds.map(Rooms.session);
  io.to(rooms).emit(Events.SESSION_ENDED, {});
  io.in(rooms).disconnectSockets(true);
}

/** To everyone who has the document open. */
export function emitDocEvent(nodeId: string, event: string, data: unknown): void {
  getIO()?.to(Rooms.doc(nodeId)).emit(event, data);
}

/**
 * After sharing changed or files were deleted: takes these users out of the
 * documents they have open (or only the given ones) and has their browsers
 * join again, which checks their access.
 */
export async function refreshDocRooms(userIds: string[], nodeIds?: string[]): Promise<void> {
  const io = getIO();
  if (!io) return;
  try {
    const only = nodeIds && new Set(nodeIds.map(Rooms.doc));
    for (const userId of new Set(userIds)) {
      for (const socket of await io.in(Rooms.userFs(userId)).fetchSockets()) {
        for (const room of socket.rooms) {
          if (!room.startsWith('doc:') || (only && !only.has(room))) continue;
          socket.leave(room);
          socket.emit(Events.DOC_REJOIN, { nodeId: room.slice('doc:'.length) });
        }
      }
    }
  } catch (err) {
    console.error('[Docs] Could not refresh access:', err);
  }
}

export function emitDesktopEvent(userId: string, event: string, data: unknown): void {
  const io = getIO();
  if (!io) return;
  io.to(Rooms.userDesktop(userId)).emit(event, data);
}

export function emitMessengerEvent(userId: string, event: string, data: unknown): void {
  const io = getIO();
  if (!io) return;
  io.to(Rooms.userNotifications(userId)).emit(event, data);
}

/**
 * Tells the members of a group something. The caller passes who is a member now:
 * someone who was removed gets nothing more, and nobody has to join first.
 */
export function emitToMembers(userIds: string[], event: string, data: unknown): void {
  const io = getIO();
  if (!io || userIds.length === 0) return;
  io.to(userIds.map(Rooms.userNotifications)).emit(event, data);
}

export function emitCollabEvent(sessionId: string, event: string, data: unknown): void {
  const io = getIO();
  if (!io) return;
  io.to(Rooms.collabSession(sessionId)).emit(event, data);
}
