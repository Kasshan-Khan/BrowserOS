import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z, ZodError } from 'zod';
import { loginSchema, signupSchema } from '../lib/validations/auth';
import { createNodeSchema, grantPermissionSchema, searchSchema } from '../lib/validations/fs';

// Behaviour the API routes rely on, pinned so a Zod upgrade can't change it silently.

test('validation errors are recognisable the way the routes check them', () => {
  const result = loginSchema.safeParse({ email: 'nope', password: '' });
  assert.equal(result.success, false);
  const error = result.error!;
  assert.ok(error instanceof ZodError); // lib/api.ts handleApiError
  assert.equal(error.name, 'ZodError'); // social routes check error.name
  const fields = error.flatten().fieldErrors as Record<string, string[] | undefined>;
  assert.ok(fields.email?.length, 'email error reported per field');
  assert.ok(fields.password?.length, 'password error reported per field');
});

test('thrown parse errors carry the ZodError name', () => {
  try {
    signupSchema.parse({});
    assert.fail('should throw');
  } catch (error) {
    assert.equal((error as Error).name, 'ZodError');
  }
});

test('common email addresses are accepted and lower-cased', () => {
  for (const email of [
    'user@example.com',
    'First.Last@Example.co.uk',
    'user+tag@gmail.com',
    'user_name-1@sub.domain.io',
    "o'brien@example.ie",
    'demo@browseros.local',
    'e2e_alice@e2e.test',
  ]) {
    const parsed = loginSchema.parse({ email: email, password: 'x' });
    assert.equal(parsed.email, email.toLowerCase(), email);
  }
});

test('malformed email addresses are rejected', () => {
  for (const email of ['plainaddress', '@example.com', 'user@', 'user@@example.com', 'user..dots@example.com', '.user@example.com']) {
    assert.equal(loginSchema.safeParse({ email, password: 'x' }).success, false, email);
  }
});

test('signup rules are unchanged', () => {
  const ok = signupSchema.parse({ email: 'A@B.CO', username: 'ab_c-1', displayName: '  Name  ', password: 'longenough' });
  assert.equal(ok.email, 'a@b.co');
  assert.equal(ok.displayName, 'Name');
  assert.equal(signupSchema.safeParse({ email: 'a@b.co', username: 'abc', displayName: '   ', password: 'longenough' }).success, false);
  assert.equal(signupSchema.safeParse({ email: 'a@b.co', username: 'a b', displayName: 'x', password: 'longenough' }).success, false);
  assert.equal(signupSchema.safeParse({ email: 'a@b.co', username: 'abc', displayName: 'x', password: 'short' }).success, false);
});

test('cuid ids are accepted, other strings rejected', () => {
  assert.equal(grantPermissionSchema.safeParse({ userId: 'cmxpvicqq0000x4nkj0naje3n', level: 'VIEWER' }).success, true);
  assert.equal(grantPermissionSchema.safeParse({ userId: 'not a cuid!', level: 'VIEWER' }).success, false);
  assert.equal(createNodeSchema.safeParse({ name: 'a.txt', type: 'FILE', parentId: null }).success, true);
  assert.equal(createNodeSchema.safeParse({ name: 'a.txt', type: 'FILE' }).success, true);
});

test('search limit is coerced from the query string and defaults to 20', () => {
  assert.equal(searchSchema.parse({ q: 'x', limit: '5' }).limit, 5);
  assert.equal(searchSchema.parse({ q: 'x' }).limit, 20);
  assert.equal(searchSchema.safeParse({ q: 'x', limit: '500' }).success, false);
});

test('window appState accepts any object and defaults to {}', () => {
  // Mirrors app/api/desktop/windows/route.ts
  const appState = z.record(z.string(), z.unknown()).default({});
  assert.deepEqual(appState.parse(undefined), {});
  assert.deepEqual(appState.parse({ url: 'https://x.test', nested: { a: 1 } }), { url: 'https://x.test', nested: { a: 1 } });
  assert.equal(appState.safeParse('nope').success, false);
});
