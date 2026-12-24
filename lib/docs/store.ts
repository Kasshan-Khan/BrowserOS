import { prisma } from '@/lib/db';
import { redis } from '@/lib/redis';
import { VfsError } from '@/lib/vfs/errors';
import { saveContent } from '@/lib/vfs/versions';
import { mergeDocument } from '@/lib/docs/merge';
import { parseDocument, serializeDocument } from '@/lib/docs/format';
import type { FsNode } from '@prisma/client';

// ─── Where documents are kept while people edit them ─────────────────────────
//
// The file in the database holds the whole document. Edits are first added to
// a short list in Redis (fast, and shared by all servers), and every few
// seconds that list is merged into the file. The file is never rebuilt from
// text: it keeps the Yjs state, so merging the same edits twice, or in another
// order, gives the same document. That makes every step safe to repeat.

const LOG_TTL_SECONDS = 7 * 86_400;
const LOCK_MS = 15_000;
const SAVE_AFTER_MS = 3_000; // after the last edit
const SAVE_AT_LATEST_MS = 20_000; // while someone keeps typing
export const MAX_DOC_BYTES = 8 * 1024 * 1024;

export const docKeys = {
  updates: (nodeId: string) => `doc:${nodeId}:updates`,
  editor: (nodeId: string) => `doc:${nodeId}:editor`, // who made the latest edit
  lock: (nodeId: string) => `doc:${nodeId}:saving`,
};

const pendingUpdates = async (nodeId: string) =>
  (await redis.lrangeBuffer(docKeys.updates(nodeId), 0, -1)).map((u) => new Uint8Array(u));

function stateOf(node: Pick<FsNode, 'content'>): Uint8Array | null {
  const stored = parseDocument(node.content);
  if (!stored) throw new VfsError('This document is damaged and cannot be opened');
  return stored.state;
}

/** The document as it is now, including edits that are not in the file yet. */
export async function loadDocument(nodeId: string): Promise<{ state: Uint8Array; text: string; pending: boolean }> {
  // The list first, then the file: edits that are being moved from one to the
  // other in this moment are then in at least one of them
  const updates = await pendingUpdates(nodeId);
  const node = await prisma.fsNode.findUnique({ where: { id: nodeId }, select: { content: true } });
  if (!node) throw new VfsError('File not found', 404);
  return { ...mergeDocument(stateOf(node), updates), pending: updates.length > 0 };
}

export async function appendDocumentUpdate(nodeId: string, update: Uint8Array, userId: string): Promise<void> {
  await redis
    .multi()
    .rpush(docKeys.updates(nodeId), Buffer.from(update))
    .expire(docKeys.updates(nodeId), LOG_TTL_SECONDS)
    .set(docKeys.editor(nodeId), userId, 'EX', LOG_TTL_SECONDS)
    .exec();
}

/** Moves pending edits into the file. Returns the file when it changed. */
export async function saveDocument(nodeId: string, { keepCurrent = false } = {}): Promise<FsNode | null> {
  const release = await lock(nodeId);
  if (!release) return null; // another server is saving it
  try {
    const updates = await pendingUpdates(nodeId);
    if (updates.length === 0) return null;
    const node = await prisma.fsNode.findUnique({ where: { id: nodeId } });
    if (!node) {
      await redis.del(docKeys.updates(nodeId), docKeys.editor(nodeId));
      return null;
    }
    const { state, text } = mergeDocument(stateOf(node), updates);
    const editor = (await redis.get(docKeys.editor(nodeId))) ?? node.ownerId;
    const saved = await saveContent(node, serializeDocument(state, text), editor, { keepCurrent, merged: true, spaceChecked: true });
    // Only what was read above: newer edits stay in the list
    await redis.ltrim(docKeys.updates(nodeId), updates.length, -1);
    return saved === node ? null : saved;
  } finally {
    await release();
  }
}

/** Moves the pending edits of several documents into their files. */
export async function savePendingEdits(nodeIds: string[]): Promise<void> {
  if (nodeIds.length === 0) return;
  const pending = await Promise.all(nodeIds.map((id) => redis.exists(docKeys.updates(id)))); // sent together
  for (const [i, id] of nodeIds.entries()) if (pending[i]) await saveDocument(id);
}

/** Waits for a save by another server for a moment; null when it takes too long. */
async function lock(nodeId: string): Promise<(() => Promise<void>) | null> {
  const key = docKeys.lock(nodeId);
  const token = `${process.pid}:${Math.random()}`;
  for (let attempt = 0; attempt < 30; attempt++) {
    if ((await redis.set(key, token, 'PX', LOCK_MS, 'NX')) === 'OK') {
      return async () => {
        if ((await redis.get(key)) === token) await redis.del(key);
      };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

// ─── Saving in the background ─────────────────────────────────────────────────

const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; since: number }>();
let onSaved: (node: FsNode) => void = () => {};

/** Called with the file each time a background save changed it. */
export function onDocumentSaved(fn: (node: FsNode) => void): void {
  onSaved = fn;
}

export function scheduleDocumentSave(nodeId: string): void {
  const now = Date.now();
  const since = waiting.get(nodeId)?.since ?? now;
  clearTimeout(waiting.get(nodeId)?.timer);
  const delay = Math.max(0, Math.min(SAVE_AFTER_MS, since + SAVE_AT_LATEST_MS - now));
  waiting.set(nodeId, { since, timer: setTimeout(() => void saveNow(nodeId), delay) });
}

async function saveNow(nodeId: string): Promise<void> {
  clearTimeout(waiting.get(nodeId)?.timer);
  waiting.delete(nodeId);
  try {
    const node = await saveDocument(nodeId);
    if (node) onSaved(node);
  } catch (err) {
    // The edits stay in Redis and are saved with the next one, or when the
    // document is opened again
    console.error(`[Docs] Could not save ${nodeId}:`, err instanceof Error ? err.message : err);
  }
}

/** Before the server stops: a new one would only save them once someone opens the document. */
export async function savePendingDocuments(): Promise<void> {
  await Promise.all([...waiting.keys()].map(saveNow));
}
