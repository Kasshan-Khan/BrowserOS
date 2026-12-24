import type { Server as SocketIOServer, Socket } from 'socket.io';
import { prisma } from '@/lib/db';
import { getEffectivePermission } from '@/lib/rbac';
import { atLeast, type AccessLevel } from '@/lib/vfs/access';
import { isDocument } from '@/lib/docs/format';
import { isValidUpdate, MAX_UPDATE_BYTES } from '@/lib/collab/store';
import { appendDocumentUpdate, loadDocument, MAX_DOC_BYTES, onDocumentSaved, scheduleDocumentSave } from '@/lib/docs/store';
import { VfsError } from '@/lib/vfs/errors';
import { audienceOf, notifyNode } from '@/lib/vfs/notify';
import { assertGuestSpace } from '@/lib/vfs/quota';
import { Events, Rooms } from '@/lib/socket/server';

// Live editing in the Documents app. Whoever a document is shared with can
// join its room; only people who can edit may send changes. When access
// changes, refreshDocRooms() (lib/socket/server.ts) takes sockets out of the
// room, and the browser has to join again: that is where access is checked.

const GUEST_CHECK_BYTES = 20_000;

type Safely = <A extends unknown[]>(name: string, handler: (...args: A) => Promise<void> | void) => (...args: A) => void;
type Ack = (response: Record<string, unknown>) => void;

const isNodeId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{10,40}$/.test(value);
const isPosition = (value: unknown): value is string => typeof value === 'string' && value.length <= 300;

export function initDocs(): void {
  onDocumentSaved((node) => {
    void audienceOf([node.id])
      .then((userIds) => notifyNode(userIds, Events.FS_NODE_UPDATED, node))
      .catch((err) => console.error('[Docs] Could not announce a save:', err));
  });
}

export function registerDocHandlers(io: SocketIOServer, socket: Socket, safely: Safely): void {
  const { userId, displayName, isGuest } = socket.data as { userId: string; displayName: string; isGuest: boolean };
  // What this connection may do in the documents it has joined
  const joined = new Map<string, { access: AccessLevel; bytes: number }>();
  let unchecked = GUEST_CHECK_BYTES; // what a guest wrote since their space was last checked
  const me = { peerId: socket.id, userId, name: displayName };

  const inRoom = (nodeId: unknown): nodeId is string =>
    isNodeId(nodeId) && joined.has(nodeId) && socket.rooms.has(Rooms.doc(nodeId));

  socket.on('doc:join', safely('doc:join', async (payload: { nodeId?: unknown }, ack?: Ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const nodeId = payload?.nodeId;
    if (!isNodeId(nodeId)) return respond({ ok: false, error: 'Not found' });

    const access = await getEffectivePermission(userId, nodeId);
    const node = access
      ? await prisma.fsNode.findUnique({ where: { id: nodeId }, select: { name: true, mimeType: true, isDeleted: true } })
      : null;
    if (!access || !node || node.isDeleted) {
      return respond({ ok: false, gone: true, error: 'This document was deleted or is no longer shared with you' });
    }
    if (!isDocument(node)) return respond({ ok: false, gone: true, error: 'This file is not a document' });

    // Join before loading, so no edit falls between the two
    await socket.join(Rooms.doc(nodeId));
    try {
      const { state, pending } = await loadDocument(nodeId);
      joined.set(nodeId, { access, bytes: state.byteLength });
      if (pending) scheduleDocumentSave(nodeId); // e.g. the server stopped before it saved them
      const others = await io.in(Rooms.doc(nodeId)).fetchSockets();
      respond({
        ok: true,
        state,
        access,
        name: node.name,
        peers: others
          .filter((s) => s.id !== socket.id)
          .map((s) => ({ peerId: s.id, userId: s.data.userId, name: s.data.displayName })),
      });
      socket.to(Rooms.doc(nodeId)).emit(Events.DOC_PEER_JOINED, { nodeId, peer: me });
    } catch (err) {
      await socket.leave(Rooms.doc(nodeId));
      respond({ ok: false, error: 'Could not load the document' });
      throw err;
    }
  }));

  socket.on('doc:update', safely('doc:update', async (payload: { nodeId?: unknown; update?: unknown }, ack?: Ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const { nodeId, update } = payload ?? {};
    if (!inRoom(nodeId)) return respond({ ok: false, rejoin: true });
    const session = joined.get(nodeId)!;
    if (!atLeast(session.access, 'EDITOR')) return respond({ ok: false, error: 'You can only view this document' });
    if (!(update instanceof Uint8Array) || update.byteLength === 0) return respond({ ok: false, error: 'Invalid change' });
    if (update.byteLength > MAX_UPDATE_BYTES || session.bytes + update.byteLength > MAX_DOC_BYTES) {
      return respond({ ok: false, error: 'This is too much for one document' });
    }
    if (isGuest) {
      // Not in saveDocument(): edits that were accepted must also be saved
      unchecked += update.byteLength;
      if (unchecked >= GUEST_CHECK_BYTES) {
        try {
          await assertGuestSpace(userId, unchecked);
          unchecked = 0;
        } catch (err) {
          if (!(err instanceof VfsError)) throw err;
          return respond({ ok: false, error: err.message });
        }
      }
    }
    const bytes = new Uint8Array(update);
    if (!isValidUpdate(bytes)) return respond({ ok: false, error: 'Invalid change' });

    session.bytes += bytes.byteLength;
    await appendDocumentUpdate(nodeId, bytes, userId);
    socket.to(Rooms.doc(nodeId)).emit(Events.DOC_UPDATE, { nodeId, update: bytes });
    respond({ ok: true });
    scheduleDocumentSave(nodeId);
  }));

  socket.on('doc:cursor', safely('doc:cursor', ({ nodeId, anchor, head }: { nodeId?: unknown; anchor?: unknown; head?: unknown } = {}) => {
    if (!inRoom(nodeId)) return;
    const cursor = isPosition(anchor) && isPosition(head) ? { anchor, head } : null;
    socket.to(Rooms.doc(nodeId)).emit(Events.DOC_CURSOR, { nodeId, peer: me, cursor });
  }));

  socket.on('doc:leave', safely('doc:leave', async ({ nodeId }: { nodeId?: unknown } = {}) => {
    if (!isNodeId(nodeId)) return;
    joined.delete(nodeId);
    if (!socket.rooms.has(Rooms.doc(nodeId))) return;
    socket.to(Rooms.doc(nodeId)).emit(Events.DOC_PEER_LEFT, { nodeId, peerId: socket.id });
    await socket.leave(Rooms.doc(nodeId));
  }));

  socket.on('disconnecting', () => {
    for (const nodeId of joined.keys()) {
      socket.to(Rooms.doc(nodeId)).emit(Events.DOC_PEER_LEFT, { nodeId, peerId: socket.id });
    }
  });
}
