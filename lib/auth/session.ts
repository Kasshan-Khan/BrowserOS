import 'server-only';
import { cookies } from 'next/headers';
import { redis, RedisKeys, TTL } from '@/lib/redis';
import { prisma } from '@/lib/db';
import { randomBytes } from 'crypto';
import type { SessionPayload } from '@/types/auth';
import { SESSION_COOKIE } from '@/lib/auth/constants';
import { resolveSessionToken, sessionPayload, type SessionUser } from '@/lib/auth/session-store';

export { type SessionPayload } from '@/types/auth';
export { SESSION_COOKIE } from '@/lib/auth/constants';
export { destroyAllSessions, destroyOtherSessions, destroySessionById } from '@/lib/auth/end-sessions';

// ─── Create a new session ─────────────────────────────────────────────────────

export async function createSession(
  user: SessionUser,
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

  const payload = sessionPayload(user, session.id);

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
