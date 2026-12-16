import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/auth/constants';
import { isSameOriginRequest, isUnsafeMethod } from '@/lib/security/origin';

// Routes that require authentication
const PROTECTED_ROUTES = [
  '/desktop',
  '/api/fs',
  '/api/desktop',
  '/api/socket',
  '/api/proxy',
  '/api/social',
  '/api/search',
  '/api/admin',
];

// Same value and default as TTL.SESSION in lib/redis.ts (not imported here:
// middleware runs in the edge runtime and cannot load ioredis)
const SESSION_MAX_AGE = parseInt(process.env.SESSION_MAX_AGE ?? '604800', 10) || 604800;

// Routes that should redirect to desktop if already authenticated
const AUTH_ROUTES = ['/login', '/signup', '/reset-password'];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const sessionToken = request.cookies.get(SESSION_COOKIE)?.value;

  // CSRF protection: state-changing API calls must come from our own origin
  if (
    pathname.startsWith('/api/') &&
    isUnsafeMethod(request.method) &&
    !isSameOriginRequest(request.headers, request.url)
  ) {
    return NextResponse.json({ ok: false, error: 'Cross-origin request blocked' }, { status: 403 });
  }

  // Redirect authenticated users away from auth pages
  if (AUTH_ROUTES.some((route) => pathname.startsWith(route))) {
    // The desktop found the session invalid: drop the stale cookie instead of
    // redirecting back to /desktop (which would loop forever).
    if (request.nextUrl.searchParams.has('session_expired')) {
      const response = NextResponse.next();
      if (sessionToken) response.cookies.delete(SESSION_COOKIE);
      return response;
    }
    if (sessionToken) {
      return NextResponse.redirect(new URL('/desktop', request.url));
    }
    return NextResponse.next();
  }

  // Protect routes
  if (PROTECTED_ROUTES.some((route) => pathname.startsWith(route))) {
    if (!sessionToken) {
      // API routes return 401
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
      }
      // Page routes redirect to login
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('from', pathname);
      return NextResponse.redirect(loginUrl);
    }

    // Keep the cookie alive for active users. The server-side session slides
    // on every request (session-store.ts); this keeps the cookie in step.
    if (pathname === '/desktop' && request.method === 'GET') {
      const response = NextResponse.next();
      response.cookies.set(SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: SESSION_MAX_AGE,
        path: '/',
      });
      return response;
    }
  }

  // Root redirect
  if (pathname === '/') {
    if (sessionToken) {
      return NextResponse.redirect(new URL('/desktop', request.url));
    }
    return NextResponse.redirect(new URL('/login', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all routes except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - public files
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
