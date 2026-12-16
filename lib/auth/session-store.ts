import 'server-only';
import { redis, RedisKeys, TTL } from '@/lib/redis';
import { prisma } from '@/lib/db';
import type { SessionPayload } from '@/types/auth';

// Push the DB expiry forward at most once per hour per session.
const DB_TOUCH_INTERVAL_SECONDS = 3600;

const touchKey = (token: string) => `session_touch:${token}`;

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
    await redis.expire(RedisKeys.session(token), TTL.SESSION);
    await touchDbSession(token, payload);
    return payload;
  }

  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!session || session.expiresAt < new Date() || !session.user.isActive) {
    return null;
  }

  const payload: SessionPayload = {
    userId: session.user.id,
    sessionId: session.id,
    email: session.user.email,
    username: session.user.username,
    displayName: session.user.displayName,
    role: session.user.role,
    avatarUrl: session.user.avatarUrl,
  };

  await redis.setex(RedisKeys.session(token), TTL.SESSION, JSON.stringify(payload));
  await redis.sadd(RedisKeys.sessionsByUser(payload.userId), token);
  await touchDbSession(token, payload);

  return payload;
}

async function touchDbSession(token: string, payload: SessionPayload): Promise<void> {
  try {
    const acquired = await redis.set(touchKey(token), '1', 'EX', DB_TOUCH_INTERVAL_SECONDS, 'NX');
    if (acquired !== 'OK') return;

    await prisma.session.updateMany({
      where: { token },
      data: { expiresAt: new Date(Date.now() + TTL.SESSION * 1000) },
    });
    await redis.expire(RedisKeys.sessionsByUser(payload.userId), TTL.SESSION);
  } catch (err) {
    // Never fail a request because the expiry could not be extended
    console.error('[Session] Failed to extend session expiry:', err);
  }
}
