import type * as YModule from 'yjs';
import { redis } from '@/lib/redis';

// Load Yjs through Node's own module cache. The custom server (tsx) and the
// Next.js route bundle would otherwise each load their own copy, and Yjs
// logs an error when it is loaded twice in one process.
// `webpackIgnore` leaves this as Node's own require inside the bundle too.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Y: typeof YModule = require(/* webpackIgnore: true */ 'yjs');

// ─── Collaborative document storage ───────────────────────────────────────────
//
// Each collab session's document is a Yjs CRDT, so concurrent edits from
// several people merge instead of overwriting each other. The document is
// stored in Redis as a list of Yjs updates (works across server instances).
// New joiners receive all updates merged into one; the list is compacted
// once it grows.

export const COLLAB_TTL_SECONDS = 86400; // 24h, same as the session metadata
export const MAX_UPDATE_BYTES = 512 * 1024;
const COMPACT_THRESHOLD = 200;
const TEXT_NAME = 'content';

export const collabKeys = {
  meta: (sessionId: string) => `collab:session:${sessionId}:meta`,
  updates: (sessionId: string) => `collab:session:${sessionId}:updates`,
  seedLock: (sessionId: string) => `collab:session:${sessionId}:seeded`,
  compactLock: (sessionId: string) => `collab:session:${sessionId}:compacting`,
  /** Set of the session IDs a user owns or was invited to. */
  userSessions: (userId: string) => `collab:user:${userId}:sessions`,
};

export function isValidCollabSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && /^[\w-]+$/.test(value);
}

export interface CollabMeta {
  fileId: string;
  fileName: string;
  ownerId: string;
  ownerName: string;
  participants: string[];
  content: string;
}

export async function getCollabMeta(sessionId: string): Promise<CollabMeta | null> {
  const raw = await redis.hgetall(collabKeys.meta(sessionId));
  if (!raw || !raw.ownerId) return null;
  let participants: string[] = [];
  try {
    const parsed = JSON.parse(raw.participants || '[]');
    if (Array.isArray(parsed)) participants = parsed.filter((p): p is string => typeof p === 'string');
  } catch {
    participants = [];
  }
  return {
    fileId: raw.fileId ?? '',
    fileName: raw.fileName ?? '',
    ownerId: raw.ownerId,
    ownerName: raw.ownerName ?? '',
    participants,
    content: raw.content ?? '',
  };
}

export function canAccessCollab(meta: CollabMeta, userId: string): boolean {
  return meta.ownerId === userId || meta.participants.includes(userId);
}

// ─── Per-user session index ───────────────────────────────────────────────────
// Listing a user's sessions reads only that user's set, instead of scanning
// every key in Redis and reading every other user's sessions.

/** Record the session under each of its members. */
export async function indexCollabSession(sessionId: string, userIds: string[]): Promise<void> {
  const multi = redis.multi();
  for (const userId of new Set(userIds)) {
    multi.sadd(collabKeys.userSessions(userId), sessionId);
    multi.expire(collabKeys.userSessions(userId), COLLAB_TTL_SECONDS);
  }
  await multi.exec();
}

/** Remove the session from each of its members' sets. */
export async function unindexCollabSession(sessionId: string, userIds: string[]): Promise<void> {
  const multi = redis.multi();
  for (const userId of new Set(userIds)) multi.srem(collabKeys.userSessions(userId), sessionId);
  await multi.exec();
}

/** The live sessions a user owns or was invited to. Expired ones are pruned. */
export async function listCollabSessionsForUser(
  userId: string
): Promise<Array<CollabMeta & { sessionId: string }>> {
  const sessionIds = await redis.smembers(collabKeys.userSessions(userId));
  if (sessionIds.length === 0) return [];

  const metas = await Promise.all(sessionIds.map((id) => getCollabMeta(id)));
  const sessions: Array<CollabMeta & { sessionId: string }> = [];
  const expired: string[] = [];

  metas.forEach((meta, i) => {
    if (!meta) expired.push(sessionIds[i]);
    else if (canAccessCollab(meta, userId)) sessions.push({ sessionId: sessionIds[i], ...meta });
  });

  if (expired.length > 0) await redis.srem(collabKeys.userSessions(userId), ...expired);
  return sessions;
}

/** Build the initial document update for a text. */
export function encodeTextAsUpdate(text: string): Uint8Array {
  const doc = new Y.Doc();
  if (text) doc.getText(TEXT_NAME).insert(0, text);
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

/** Read the plain text out of a (merged) document update. */
export function textFromUpdate(update: Uint8Array): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  const text = doc.getText(TEXT_NAME).toString();
  doc.destroy();
  return text;
}

/** True when `update` is a well-formed Yjs update. */
export function isValidUpdate(update: Uint8Array): boolean {
  try {
    Y.decodeUpdate(update);
    return true;
  } catch {
    return false;
  }
}

/**
 * Store the starting document exactly once per session. Safe to call from
 * several places at once: only the first caller writes.
 */
export async function seedCollabDocument(sessionId: string, text: string): Promise<void> {
  const acquired = await redis.set(collabKeys.seedLock(sessionId), '1', 'EX', COLLAB_TTL_SECONDS, 'NX');
  if (acquired !== 'OK') return;

  await redis
    .multi()
    .rpush(collabKeys.updates(sessionId), Buffer.from(encodeTextAsUpdate(text)))
    .expire(collabKeys.updates(sessionId), COLLAB_TTL_SECONDS)
    .exec();
}

/**
 * The whole document as one update. Seeds it from `fallbackText` first for
 * sessions created before documents were stored this way.
 */
export async function loadCollabState(sessionId: string, fallbackText: string): Promise<Uint8Array> {
  let updates = await redis.lrangeBuffer(collabKeys.updates(sessionId), 0, -1);

  if (updates.length === 0) {
    await seedCollabDocument(sessionId, fallbackText);
    // Another server may be seeding at the same moment: wait for it briefly
    for (let attempt = 0; attempt < 20 && updates.length === 0; attempt++) {
      updates = await redis.lrangeBuffer(collabKeys.updates(sessionId), 0, -1);
      if (updates.length === 0) await new Promise((r) => setTimeout(r, 50));
    }
  }

  if (updates.length === 0) {
    // The seeder died between taking the lock and writing: seed it ourselves
    await redis.del(collabKeys.seedLock(sessionId));
    await seedCollabDocument(sessionId, fallbackText);
    updates = await redis.lrangeBuffer(collabKeys.updates(sessionId), 0, -1);
  }

  if (updates.length === 0) return encodeTextAsUpdate(fallbackText);
  return Y.mergeUpdates(updates.map((u) => new Uint8Array(u)));
}

/** Append one update; compact the log when it gets long. */
export async function appendCollabUpdate(sessionId: string, update: Uint8Array): Promise<void> {
  const length = await redis.rpush(collabKeys.updates(sessionId), Buffer.from(update));
  if (length >= COMPACT_THRESHOLD) {
    await compactCollabUpdates(sessionId).catch((err) =>
      console.error('[Collab] Compaction failed:', err)
    );
  }
}

async function compactCollabUpdates(sessionId: string): Promise<void> {
  const lock = await redis.set(collabKeys.compactLock(sessionId), '1', 'EX', 30, 'NX');
  if (lock !== 'OK') return;

  try {
    const key = collabKeys.updates(sessionId);
    const updates = await redis.lrangeBuffer(key, 0, -1);
    if (updates.length < 2) return;

    const merged = Y.mergeUpdates(updates.map((u) => new Uint8Array(u)));

    // Updates appended after our read stay at the end: LTRIM keeps them,
    // and the merged update replaces exactly the ones we read.
    await redis
      .multi()
      .ltrim(key, updates.length, -1)
      .lpush(key, Buffer.from(merged))
      .exec();

    // Keep the plain-text snapshot fresh as well
    await redis.hset(collabKeys.meta(sessionId), 'content', textFromUpdate(merged));
  } finally {
    await redis.del(collabKeys.compactLock(sessionId));
  }
}

/** Current text of the session (used when the session is ended). */
export async function getCollabText(sessionId: string, fallbackText: string): Promise<string> {
  const updates = await redis.lrangeBuffer(collabKeys.updates(sessionId), 0, -1);
  if (updates.length === 0) return fallbackText;
  return textFromUpdate(Y.mergeUpdates(updates.map((u) => new Uint8Array(u))));
}

export async function deleteCollabDocument(sessionId: string): Promise<void> {
  await redis.del(
    collabKeys.meta(sessionId),
    collabKeys.updates(sessionId),
    collabKeys.seedLock(sessionId),
    collabKeys.compactLock(sessionId)
  );
}
