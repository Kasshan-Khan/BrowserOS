import 'server-only';
import { prisma } from '@/lib/db';
import { redis, RedisKeys } from '@/lib/redis';
import { sessionCacheKeys } from '@/lib/auth/session-store';
import { endSocketSessions } from '@/lib/socket/server';

// Signing devices out. Apart from session.ts because server.ts also needs it
// (it deletes expired guests), and session.ts reads cookies through Next.js,
// which cannot be loaded before Next.js itself has started.

// ─── Destroy all sessions for a user ─────────────────────────────────────────

export async function destroyAllSessions(userId: string): Promise<void> {
  await endSessions(userId, {});
  // Also drop cached sessions the database no longer knows
  const tokens = await redis.smembers(RedisKeys.sessionsByUser(userId));
  await redis.del(RedisKeys.sessionsByUser(userId), ...tokens.flatMap(sessionCacheKeys));
}

// ─── Sign out other devices ───────────────────────────────────────────────────

/** Signs out every device except this one; returns how many. */
export async function destroyOtherSessions(userId: string, keepSessionId: string): Promise<number> {
  return endSessions(userId, { id: { not: keepSessionId } });
}

/** Signs out one device; false when it was not signed in (any more). */
export async function destroySessionById(userId: string, sessionId: string): Promise<boolean> {
  return (await endSessions(userId, { id: sessionId })) > 0;
}

/**
 * The database goes first: a request that arrives in between could otherwise
 * load the session back into Redis. Open tabs of those devices are sent to
 * the login page at once.
 */
async function endSessions(userId: string, which: { id?: string | { not: string } }): Promise<number> {
  const sessions = await prisma.session.findMany({ where: { userId, ...which }, select: { id: true, token: true } });
  if (sessions.length === 0) return 0;
  await prisma.session.deleteMany({ where: { id: { in: sessions.map((s) => s.id) } } });

  const tokens = sessions.map((s) => s.token);
  await redis.del(...tokens.flatMap(sessionCacheKeys));
  await redis.srem(RedisKeys.sessionsByUser(userId), ...tokens);
  endSocketSessions(sessions.map((s) => s.id));
  return sessions.length;
}
