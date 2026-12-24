import 'server-only';
import { redis, RedisKeys, TTL } from '@/lib/redis';
import { prisma } from '@/lib/db';
import type { User } from '@prisma/client';
import type { SessionPayload } from '@/types/auth';

// Push the DB expiry forward at most once per hour per session.
const DB_TOUCH_INTERVAL_SECONDS = 3600;
// Re-check a cached session against the database at most this often, so a
// deactivated user or a deleted session stops working within this time.
export const SESSION_RECHECK_SECONDS = 300;

export type SessionUser = Pick<User, 'id' | 'email' | 'username' | 'displayName' | 'role' | 'avatarUrl' | 'guestUntil'>;

export const sessionPayload = (user: SessionUser, sessionId: string): SessionPayload => ({
  userId: user.id,
  sessionId,
  email: user.email,
  username: user.username,
  displayName: user.displayName,
  role: user.role,
  avatarUrl: user.avatarUrl,
  guestUntil: user.guestUntil?.toISOString() ?? null,
});

const guestIsOver = (guestUntil: string | Date | null | undefined) => !!guestUntil && new Date(guestUntil) < new Date();

/** Everything Redis keeps about one session. */
export const sessionCacheKeys = (token: string) => [RedisKeys.session(token), touchKey(token), checkKey(token)];

const touchKey = (token: string) => `session_touch:${token}`;
const checkKey = (token: string) => `session_check:${token}`;

/**
 * Resolve a session token to its payload, without touching cookies, so it can
 * be used from route handlers and from the Socket.IO server alike.
 *
 * Fast path: Redis. Slow path: the database (e.g. after a Redis flush), which
 * re-populates Redis. Each successful lookup slides the expiry forward in
 * Redis and (throttled) in the database, so active users stay signed in.
 */
export async function resolveSessionToken(token: string): Promise<SessionPayload | null> {
  if (!token) return null;

  const cached = await redis.get(RedisKeys.session(token));
  if (cached) {
    const payload = JSON.parse(cached) as SessionPayload;
    if (guestIsOver(payload.guestUntil) || !(await isStillValidInDb(token, payload))) return null;
    await redis.expire(RedisKeys.session(token), TTL.SESSION);
    await touchDbSession(token, payload);
    return payload;
  }

  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!session || session.expiresAt < new Date() || !session.user.isActive || guestIsOver(session.user.guestUntil)) {
    return null;
  }

  const payload = sessionPayload(session.user, session.id);

  await redis.setex(RedisKeys.session(token), TTL.SESSION, JSON.stringify(payload));
  await redis.sadd(RedisKeys.sessionsByUser(payload.userId), token);
  await touchDbSession(token, payload);

  return payload;
}

/**
 * Whether the token still names a live session, without extending it.
 * Used to drop long-lived socket connections whose session has ended.
 */
export async function isSessionTokenValid(token: string): Promise<boolean> {
  if (!token) return false;
  const cached = await redis.get(RedisKeys.session(token));
  if (!cached) return false;
  const payload = JSON.parse(cached) as SessionPayload;
  return !guestIsOver(payload.guestUntil) && isStillValidInDb(token, payload);
}

/**
 * The Redis copy of a session is trusted for SESSION_RECHECK_SECONDS; after
 * that the database is asked whether the session still exists and the user
 * is still active. If not, the cached session is removed.
 */
async function isStillValidInDb(token: string, payload: SessionPayload): Promise<boolean> {
  const due = await redis.set(checkKey(token), '1', 'EX', SESSION_RECHECK_SECONDS, 'NX');
  if (due !== 'OK') return true;

  let valid: boolean;
  try {
    const row = await prisma.session.findUnique({
      where: { token },
      select: { user: { select: { isActive: true } } },
    });
    valid = !!row && row.user.isActive;
  } catch (err) {
    // Database unreachable: keep the user signed in and check again next time
    console.error('[Session] Could not re-check session:', err);
    await redis.del(checkKey(token));
    return true;
  }

  if (!valid) {
    await redis
      .multi()
      .del(RedisKeys.session(token), touchKey(token))
      .srem(RedisKeys.sessionsByUser(payload.userId), token)
      .exec();
  }
  return valid;
}

async function touchDbSession(token: string, payload: SessionPayload): Promise<void> {
  try {
    const acquired = await redis.set(touchKey(token), '1', 'EX', DB_TOUCH_INTERVAL_SECONDS, 'NX');
    if (acquired !== 'OK') return;

    await prisma.session.updateMany({
      where: { token },
      data: { expiresAt: new Date(Date.now() + TTL.SESSION * 1000), lastSeenAt: new Date() },
    });
    await redis.expire(RedisKeys.sessionsByUser(payload.userId), TTL.SESSION);
  } catch (err) {
    // Never fail a request because the expiry could not be extended
    console.error('[Session] Failed to extend session expiry:', err);
  }
}
