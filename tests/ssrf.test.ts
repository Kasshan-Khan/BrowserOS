import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicUrl, isPublicIp, UnsafeUrlError } from '../lib/security/ssrf';

const resolveTo = (...addresses: string[]) => async () => addresses;

test('isPublicIp blocks private, loopback, link-local and reserved ranges', () => {
  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::127.0.0.1',
    '2002:7f00:1::', '64:ff9b::7f00:1', 'ff02::1',
  ]) {
    assert.equal(isPublicIp(ip), false, `${ip} should be blocked`);
  }
});

test('isPublicIp allows public addresses', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.215.14', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(isPublicIp(ip), true, `${ip} should be allowed`);
  }
});

test('isPublicIp rejects non-IP strings', () => {
  assert.equal(isPublicIp('localhost'), false);
  assert.equal(isPublicIp(''), false);
});

test('assertPublicUrl allows a public host', async () => {
  await assertPublicUrl(new URL('https://example.com/page'), resolveTo('93.184.215.14'));
});

test('assertPublicUrl rejects hosts resolving to internal addresses', async () => {
  await assert.rejects(assertPublicUrl(new URL('http://localhost/'), resolveTo('127.0.0.1')), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://internal.test/'), resolveTo('10.0.0.5')), UnsafeUrlError);
  // One bad address is enough to refuse (DNS can return several)
  await assert.rejects(
    assertPublicUrl(new URL('http://mixed.test/'), resolveTo('93.184.215.14', '192.168.0.10')),
    UnsafeUrlError
  );
});

test('assertPublicUrl rejects IP literals in internal ranges without DNS', async () => {
  const noDns = async () => { throw new Error('should not resolve'); };
  await assert.rejects(assertPublicUrl(new URL('http://169.254.169.254/latest/meta-data/'), noDns), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://[::1]/'), noDns), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://[::ffff:127.0.0.1]/'), noDns), UnsafeUrlError);
  // Decimal / hex IPv4 forms are normalised by the URL parser
  await assert.rejects(assertPublicUrl(new URL('http://2130706433/'), noDns), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://0x7f.0.0.1/'), noDns), UnsafeUrlError);
});

test('assertPublicUrl rejects other schemes, ports and credentials', async () => {
  const ok = resolveTo('93.184.215.14');
  await assert.rejects(assertPublicUrl(new URL('ftp://example.com/'), ok), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('file:///etc/passwd'), ok), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://example.com:6379/'), ok), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://user:pass@example.com/'), ok), UnsafeUrlError);
  await assertPublicUrl(new URL('http://example.com:8080/'), ok);
});

test('assertPublicUrl rejects unresolvable hosts', async () => {
  const fail = async () => { throw new Error('ENOTFOUND'); };
  await assert.rejects(assertPublicUrl(new URL('http://nope.invalid/'), fail), UnsafeUrlError);
  await assert.rejects(assertPublicUrl(new URL('http://empty.test/'), resolveTo()), UnsafeUrlError);
});
