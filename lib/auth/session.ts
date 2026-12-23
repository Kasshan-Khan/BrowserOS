import 'server-only';
import { cookies } from 'next/headers';
import { redis, RedisKeys, TTL } from '@/lib/redis';
import { prisma } from '@/lib/db';
import { randomBytes } from 'crypto';
import type { User } from '@prisma/client';
import type { SessionPayload } from '@/types/auth';
import { SESSION_COOKIE } from '@/lib/auth/constants';
import { resolveSessionToken, sessionCacheKeys } from '@/lib/auth/session-store';
import { endSocketSessions } from '@/lib/socket/server';

export { type SessionPayload } from '@/types/auth';
export { SESSION_COOKIE } from '@/lib/auth/constants';

// ─── Create a new session ─────────────────────────────────────────────────────

export async function createSession(
  user: Pick<User, 'id' | 'email' | 'username' | 'displayName' | 'role' | 'avatarUrl'>,
  request?: { ip?: string; userAgent?: string }
): Promise<string> {
  const token = randomBytes(32).toString('hex');

  const expiresAt = new Date(Date.now() + TTL.SESSION * 1000);

  // Persist session to DB for multi-device management
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      token,
      userAgent: request?.userAgent,
      ipAddress: request?.ip,
      expiresAt,
    },
  });

  const payload: SessionPayload = {
    userId: user.id,
    sessionId: session.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    avatarUrl: user.avatarUrl,
  };

  // Cache in Redis for fast lookup
  await redis.setex(
    RedisKeys.session(token),
    TTL.SESSION,
    JSON.stringify(payload)
  );

  // Track session IDs per user for "logout all devices"
  await redis.sadd(RedisKeys.sessionsByUser(user.id), token);
  await redis.expire(RedisKeys.sessionsByUser(user.id), TTL.SESSION);

  return token;
}

// ─── Get current session from request ────────────────────────────────────────

export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;

  if (!token) return null;

  // Redis fast path, DB fallback, sliding expiry (see session-store.ts)
  return resolveSessionToken(token);
}

// ─── Get the raw session token from the request cookie ───────────────────────

export async function getSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE)?.value ?? null;
}

// ─── Set session cookie ───────────────────────────────────────────────────────

export async function setSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: TTL.SESSION,
    path: '/',
  });
}

// ─── Destroy session ──────────────────────────────────────────────────────────

export async function destroySession(token: string): Promise<void> {
  // Get userId before deleting (for cleanup)
  const cached = await redis.get(RedisKeys.session(token));
  if (cached) {
    const payload = JSON.parse(cached) as SessionPayload;
    await redis.srem(RedisKeys.sessionsByUser(payload.userId), token);
  }

  await redis.del(RedisKeys.session(token));
  await prisma.session.deleteMany({ where: { token } });
}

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

// ─── Clear session cookie ─────────────────────────────────────────────────────

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
}
