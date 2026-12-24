import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { guestRefusal } from '@/lib/auth/guest';
import { assertPublicUrl, UnsafeUrlError } from '@/lib/security/ssrf';

export const dynamic = 'force-dynamic';

const MAX_REDIRECTS = 5;
const HEADERS_TIMEOUT_MS = 15_000;
const MAX_HTML_BYTES = 10 * 1024 * 1024; // 10 MB

// Proxied pages run in an opaque origin: their scripts can never act as this
// app (no access to our cookies, storage or same-origin API calls).
// Must match the /api/proxy header in next.config.mjs.
const PROXY_CSP =
  "sandbox allow-scripts allow-forms allow-popups; default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; frame-ancestors 'self'";

// Only these upstream headers are passed through. Everything else (Set-Cookie,
// Clear-Site-Data, HSTS, CORS, framing and encoding headers) is dropped.
const PASSTHROUGH_HEADERS = [
  'content-type',
  'content-language',
  'content-disposition',
  'last-modified',
  'etag',
];

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Inside the Browser app, link clicks are handed to the parent window, which
// loads the next page through the proxy. Opened directly (not framed), links
// behave normally.
const LINK_INTERCEPT_SCRIPT = `<script>
document.addEventListener('click', function (e) {
  if (window.parent === window) return;
  var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (!link) return;
  var raw = link.getAttribute('href') || '';
  if (raw.charAt(0) === '#') return;
  var href = link.href;
  if (!/^https?:/i.test(href)) return;
  e.preventDefault();
  window.parent.postMessage({ type: 'BROWSER_NAVIGATE', url: href }, '*');
});
</script>`;

function injectBase(html: string, pageUrl: URL): string {
  const baseHref = escapeAttr(`${pageUrl.origin}${pageUrl.pathname}`);
  const injection = `<base href="${baseHref}">\n${LINK_INTERCEPT_SCRIPT}`;

  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/(<head[^>]*>)/i, `$1\n${injection}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/(<html[^>]*>)/i, `$1\n<head>${injection}</head>`);
  }
  return `${injection}\n${html}`;
}

function textResponse(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function fetchWithSafeRedirects(start: URL, signal: AbortSignal): Promise<{ response: Response; finalUrl: URL }> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current);

    const response = await fetch(current.toString(), {
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
    });

    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => {});
      current = new URL(location, current);
      continue;
    }

    return { response, finalUrl: current };
  }
  throw new UnsafeUrlError('Too many redirects');
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return textResponse('Unauthorized', 401);
  const refusal = guestRefusal(session, 'Websites');
  if (refusal) return textResponse(refusal, 403);

  const urlParam = request.nextUrl.searchParams.get('url');
  if (!urlParam) return textResponse('Missing url parameter', 400);

  let targetUrl: URL;
  try {
    targetUrl = new URL(urlParam);
  } catch {
    return textResponse('Invalid URL', 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEADERS_TIMEOUT_MS);

  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(targetUrl, controller.signal);

    const headers = new Headers();
    for (const name of PASSTHROUGH_HEADERS) {
      const value = response.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set('Content-Security-Policy', PROXY_CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Cache-Control', 'private, no-store');

    const contentType = response.headers.get('content-type') ?? '';

    if (contentType.includes('text/html')) {
      const declaredLength = Number(response.headers.get('content-length') ?? 0);
      if (declaredLength > MAX_HTML_BYTES) {
        await response.body?.cancel().catch(() => {});
        return textResponse('Page too large', 502);
      }
      const buffer = await response.arrayBuffer();
      clearTimeout(timer);
      if (buffer.byteLength > MAX_HTML_BYTES) return textResponse('Page too large', 502);

      const html = injectBase(new TextDecoder('utf-8').decode(buffer), finalUrl);
      return new NextResponse(html, { status: response.status, headers });
    }

    // Headers have arrived: stop the timeout so large downloads aren't cut off.
    clearTimeout(timer);
    return new NextResponse(response.body, { status: response.status, headers });
  } catch (error) {
    clearTimeout(timer);
    if (error instanceof UnsafeUrlError) return textResponse(error.message, 400);
    if (error instanceof Error && error.name === 'AbortError') {
      return textResponse('The site took too long to respond', 504);
    }
    console.error('[Proxy] Error:', error);
    return textResponse('Could not load this page', 502);
  }
}
