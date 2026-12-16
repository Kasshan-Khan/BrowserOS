import { BlockList, isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

// ─── Address ranges the proxy must never reach ───────────────────────────────
// Loopback, private networks, link-local (incl. cloud metadata 169.254.169.254),
// carrier-grade NAT, multicast, reserved, documentation and IPv6 equivalents.

// Separate lists: Node's BlockList matches IPv4 addresses against
// IPv4-mapped IPv6 rules, so mixing them would block every IPv4 address.
const blockListV4 = new BlockList();
const blockListV6 = new BlockList();

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const BLOCKED_V6: Array<[string, number]> = [
  ['::', 96], // unspecified, loopback (::1) and IPv4-compatible
  ['::ffff:0:0', 96], // IPv4-mapped
  ['::ffff:0:0:0', 96], // IPv4-translated
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocol assignments (incl. Teredo)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (can embed private IPv4)
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
];

for (const [net, prefix] of BLOCKED_V4) blockListV4.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of BLOCKED_V6) blockListV6.addSubnet(net, prefix, 'ipv6');

/** True when `ip` is a literal IP address that is safe to connect to. */
export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blockListV4.check(ip, 'ipv4');
  if (family === 6) return !blockListV6.check(ip, 'ipv6');
  return false;
}

const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8443']);

export type Resolver = (hostname: string) => Promise<string[]>;

const defaultResolver: Resolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
};

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

/**
 * Throws UnsafeUrlError unless `url` is http(s), on an allowed port, and every
 * address its hostname resolves to is public.
 */
export async function assertPublicUrl(url: URL, resolve: Resolver = defaultResolver): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError('Only http and https URLs are allowed');
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError('URLs with credentials are not allowed');
  }
  if (!ALLOWED_PORTS.has(url.port)) {
    throw new UnsafeUrlError('Port not allowed');
  }

  // URL keeps IPv6 literals in brackets: [::1]
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) throw new UnsafeUrlError('Missing host');

  let addresses: string[];
  if (isIP(hostname)) {
    addresses = [hostname];
  } else {
    try {
      addresses = await resolve(hostname);
    } catch {
      throw new UnsafeUrlError('Host could not be resolved');
    }
  }

  if (addresses.length === 0 || !addresses.every(isPublicIp)) {
    throw new UnsafeUrlError('Destination address is not allowed');
  }
}
