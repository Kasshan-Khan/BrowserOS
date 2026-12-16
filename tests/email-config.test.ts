import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEmailConfigured, parseSender } from '../lib/email-config';

test('email is configured by the Brevo API key', () => {
  assert.equal(isEmailConfigured({ BREVO_API_KEY: 'x' }), true);
  assert.equal(isEmailConfigured({ BREVO_API_KEY: '' }), false);
  assert.equal(isEmailConfigured({}), false);
});

test('sender addresses parse with or without a name', () => {
  assert.deepEqual(parseSender('BrowserOS <me@gmail.com>'), { name: 'BrowserOS', email: 'me@gmail.com' });
  assert.deepEqual(parseSender('"Browser OS" <me@gmail.com>'), { name: 'Browser OS', email: 'me@gmail.com' });
  assert.deepEqual(parseSender('me@gmail.com'), { email: 'me@gmail.com' });
  assert.deepEqual(parseSender('  <me@gmail.com> '), { email: 'me@gmail.com' });
  for (const bad of [undefined, '', 'BrowserOS', 'me@', 'a b@c.d', 'x <y>']) assert.equal(parseSender(bad), null, String(bad));
});
