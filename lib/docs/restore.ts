import { redis } from '@/lib/redis';
import { VfsError } from '@/lib/vfs/errors';
import { emitDocEvent, Events } from '@/lib/socket/server';
import { parseDocument } from '@/lib/docs/format';
import { replaceContent } from '@/lib/docs/merge';
import { appendDocumentUpdate, docKeys, loadDocument, saveDocument } from '@/lib/docs/store';
import type { FsNode } from '@prisma/client';

/** Brings back an earlier version of a document, also for the people who have it open. */
export async function restoreDocument(node: FsNode, content: string, userId: string): Promise<FsNode> {
  const old = parseDocument(content);
  if (!old) throw new VfsError('This version is damaged and cannot be restored');

  // First everything into the file, so the version kept below has the latest edits
  const latest = (await saveDocument(node.id)) ?? node;
  const { state } = await loadDocument(node.id);
  const update = replaceContent(state, old.state);
  await appendDocumentUpdate(node.id, update, userId);
  emitDocEvent(node.id, Events.DOC_UPDATE, { nodeId: node.id, update });

  const saved = await saveDocument(node.id, { keepCurrent: true });
  if (!saved && (await redis.llen(docKeys.updates(node.id))) > 0) {
    throw new VfsError('The document is being saved, try again', 409);
  }
  return saved ?? latest;
}
