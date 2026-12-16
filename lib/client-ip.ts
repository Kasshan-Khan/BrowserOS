import { isIP } from 'node:net';

// Works out the client's IP address in server.ts, from the connection itself,
// and passes it on in CLIENT_IP_HEADER (overwriting any value the client sent).
//
// X-Forwarded-For is never trusted: Render's proxy adds to the header a client
// sends instead of replacing it, so any entry in it can be forged. Render sits
// behind Cloudflare, which overwrites CF-Connecting-IP with the address it saw,
// so that header is trusted, but only when the connection comes from a private
// network address (Render's proxy). A client that connects directly, such as a
// self-hosted server reachable from the internet, cannot set it.

export const CLIENT_IP_HEADER = 'x-browseros-client-ip';

/** Strips the IPv4-in-IPv6 prefix Node uses on dual-stack sockets ("::ffff:1.2.3.4"). */
function plain(ip: string): string {
  return ip.toLowerCase().startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}

export function isPrivateAddress(address: string): boolean {
  const ip = plain(address);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT, used inside some clouds
      (a === 169 && b === 254)
    );
  }
  if (isIP(ip) === 6) {
    const first = parseInt(expandIpv6(ip)[0], 16);
    return ip === '::1' || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return false;
}

export function clientIpFrom(remoteAddress: string | undefined, cfConnectingIp: string | string[] | undefined): string {
  const peer = remoteAddress ? plain(remoteAddress) : '';
  const cf = typeof cfConnectingIp === 'string' ? cfConnectingIp.trim() : '';
  if (cf && isIP(cf) && peer && isPrivateAddress(peer)) return plain(cf);
  return peer || 'unknown';
}

function expandIpv6(ip: string): string[] {
  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = ip.includes('::') && tail ? tail.split(':') : [];
  const middle = ip.includes('::') ? Array(8 - left.length - right.length).fill('0') : [];
  return [...left, ...middle, ...right];
}

/**
 * The rate-limit bucket for an address. An IPv6 user usually controls a whole
 * /64 block, so all of its addresses share one bucket; IPv4 is used as is.
 */
export function rateLimitSubject(ip: string): string {
  const p = plain(ip);
  if (isIP(p) !== 6 || p.includes('.')) return p;
  return expandIpv6(p).slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':') + '::/64';
}
