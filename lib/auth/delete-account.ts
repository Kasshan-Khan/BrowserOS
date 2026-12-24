import 'server-only';
import { prisma } from '@/lib/db';
import { deleteUploads } from '@/lib/auth/guests';
import { destroyAllSessions, destroyOtherSessions } from '@/lib/auth/end-sessions';
import { emitFsEvent, Events, refreshDocRooms } from '@/lib/socket/server';

/**
 * Deletes a user and everything they made: files, versions, messages, friends
 * and settings. Uploads go first, so if storage fails nothing else is lost and
 * it can be tried again.
 */
export async function deleteAccount(userId: string, sessionId: string): Promise<void> {
  const shared = await prisma.fsPermission.findMany({ where: { node: { ownerId: userId } }, select: { userId: true }, distinct: ['userId'] });

  await destroyOtherSessions(userId, sessionId); // other devices would go on saving
  await deleteUploads(userId);
  await prisma.$transaction([
    // Groups are not only the owner's: they go to whoever has been there longest
    prisma.$executeRaw`
      UPDATE group_chats g SET "ownerId" = next."userId"
      FROM (
        SELECT DISTINCT ON ("groupId") "groupId", "userId" FROM group_members
        WHERE "userId" <> ${userId} ORDER BY "groupId", "joinedAt", id
      ) next
      WHERE next."groupId" = g.id AND g."ownerId" = ${userId}`,
    prisma.fsNode.deleteMany({ where: { ownerId: userId } }),
    prisma.user.delete({ where: { id: userId } }), // the rest goes with it
  ]);
  await destroyAllSessions(userId); // what is still cached

  // Files they shared disappear for the others at once
  const others = shared.map((p) => p.userId).filter((id) => id !== userId);
  for (const id of others) emitFsEvent(id, Events.FS_SHARES_CHANGED, {});
  await refreshDocRooms(others).catch((err) => console.error('[Account] Could not close shared documents:', err));
}
