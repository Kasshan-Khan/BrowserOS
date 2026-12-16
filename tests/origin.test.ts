import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSameOriginRequest, isUnsafeMethod } from '../lib/security/origin';

const check = (headers: Record<string, string>, url = 'http://localhost:3000/api/fs', appUrl?: string) =>
  isSameOriginRequest(new Headers(headers), url, appUrl);

test('isUnsafeMethod', () => {
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) assert.equal(isUnsafeMethod(m), true);
  for (const m of ['GET', 'HEAD', 'OPTIONS']) assert.equal(isUnsafeMethod(m), false);
});

test('allows requests from the same origin', () => {
  assert.equal(check({ origin: 'http://localhost:3000', host: 'localhost:3000' }), true);
  assert.equal(check({ origin: 'https://app.onrender.com', host: 'app.onrender.com' }, 'http://localhost:3000/api'), true);
});

test('allows the forwarded host used behind a reverse proxy or tunnel', () => {
  assert.equal(
    check({ origin: 'https://abc.trycloudflare.com', host: 'localhost:3000', 'x-forwarded-host': 'abc.trycloudflare.com' }),
    true
  );
});

test('allows the configured public app URL', () => {
  assert.equal(check({ origin: 'https://os.example.com', host: 'internal:3000' }, 'http://internal:3000/api', 'https://os.example.com'), true);
});

test('blocks other origins', () => {
  assert.equal(check({ origin: 'https://evil.example', host: 'localhost:3000' }), false);
  assert.equal(check({ origin: 'http://localhost:3001', host: 'localhost:3000' }, 'http://localhost:3000/api'), false);
  assert.equal(check({ origin: 'null', host: 'localhost:3000' }), false);
  assert.equal(check({ origin: 'not a url', host: 'localhost:3000' }), false);
});

test('falls back to Sec-Fetch-Site when Origin is missing', () => {
  assert.equal(check({ 'sec-fetch-site': 'same-origin' }), true);
  assert.equal(check({ 'sec-fetch-site': 'none' }), true);
  assert.equal(check({ 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(check({ 'sec-fetch-site': 'same-site' }), false);
});

test('allows non-browser clients that send neither header', () => {
  assert.equal(check({ host: 'localhost:3000' }), true);
});
