import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientIpFrom, isPrivateAddress, rateLimitSubject } from '../lib/client-ip';

test('private and public addresses', () => {
  for (const ip of ['10.21.157.68', '172.16.0.1', '172.31.255.255', '192.168.1.5', '127.0.0.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1', '::ffff:8.8.8.8', 'nonsense', ''])
    assert.equal(isPrivateAddress(ip), false, ip);
});

test('CF-Connecting-IP is trusted only from a private proxy', () => {
  assert.equal(clientIpFrom('10.21.157.68', '99.61.165.29'), '99.61.165.29');
  assert.equal(clientIpFrom('::ffff:10.0.0.7', '2001:db8::5'), '2001:db8::5');
  // a client connecting directly cannot choose its address
  assert.equal(clientIpFrom('8.8.8.8', '1.2.3.4'), '8.8.8.8');
  assert.equal(clientIpFrom('::ffff:8.8.8.8', '1.2.3.4'), '8.8.8.8');
  // junk or repeated headers are ignored
  assert.equal(clientIpFrom('10.0.0.1', 'not-an-ip'), '10.0.0.1');
  assert.equal(clientIpFrom('10.0.0.1', ['1.2.3.4', '5.6.7.8']), '10.0.0.1');
  assert.equal(clientIpFrom('10.0.0.1', undefined), '10.0.0.1');
  assert.equal(clientIpFrom(undefined, '1.2.3.4'), 'unknown');
});

test('IPv6 addresses share a rate limit per /64', () => {
  assert.equal(rateLimitSubject('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(rateLimitSubject('2001:db8:1:2:bbbb:cccc:dddd:eeee'), '2001:db8:1:2::/64');
  assert.equal(rateLimitSubject('2001:DB8::1'), '2001:db8:0:0::/64');
  assert.equal(rateLimitSubject('::1'), '0:0:0:0::/64');
  assert.equal(rateLimitSubject('1.2.3.4'), '1.2.3.4');
  assert.equal(rateLimitSubject('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(rateLimitSubject('unknown'), 'unknown');
});
