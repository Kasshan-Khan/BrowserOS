import crypto from 'node:crypto';
import { loadEnvConfig } from '@next/env';
import Redis from 'ioredis';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');

/** Every test user gets this email domain, so the teardown can find them. */
export const TEST_DOMAIN = 'ui.test';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** The tests read and delete data directly, so they only run against a local app, database and Redis. */
export function assertLocal() {
  if (process.env.E2E_ALLOW_REMOTE === '1') return;
  for (const [label, value] of [
    ['E2E_BASE_URL', process.env.E2E_BASE_URL || 'http://localhost:3000'],
    ['DATABASE_URL', process.env.DATABASE_URL],
    ['REDIS_URL', process.env.REDIS_URL],
  ] as const) {
    let host = '';
    try { host = new URL(value ?? '').hostname; } catch { /* invalid */ }
    if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to run: ${label} is not on localhost (${host || 'not set'}). Set E2E_ALLOW_REMOTE=1 to override.`);
  }
}

/** Each sign-up counts against the auth rate limit, so reset it first. */
export async function clearAuthLimits() {
  const redis = new Redis(process.env.REDIS_URL!);
  try {
    const keys = await redis.keys('rate_limit:auth:*');
    if (keys.length > 0) await redis.del(...keys);
  } finally {
    redis.disconnect();
  }
}

export function newCredentials(role: string) {
  const username = `ui_${crypto.randomBytes(4).toString('hex')}_${role}`.slice(0, 30);
  return { username, displayName: role, email: `${username}@${TEST_DOMAIN}`, password: crypto.randomBytes(12).toString('hex') };
}

/** Signs a new user up through the API; the session cookie lands in the page's browser context. */
export async function signUp(request: APIRequestContext, role = 'user') {
  const user = newCredentials(role);
  await clearAuthLimits();
  const res = await request.post('/api/auth/signup', { data: user });
  expect(res.ok(), await res.text()).toBeTruthy();
  return user;
}

/** Signs up and opens the desktop, waiting until the taskbar is there. */
export async function openDesktop(page: Page, role = 'user') {
  const user = await signUp(page.request, role);
  await page.goto('/desktop');
  await expect(page.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible();
  return user;
}

/** Runs a function against the user's file API from inside the browser session. */
export async function api<T = any>(page: Page, method: string, url: string, body?: unknown): Promise<T> {
  const res = await page.request.fetch(url, {
    method,
    data: body,
    headers: method === 'GET' ? {} : { Origin: new URL(page.url()).origin },
  });
  expect(res.ok(), `${method} ${url}: ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()).data as T;
}

/** The user's /home/Desktop folder (the desktop creates it on first load). */
export async function desktopFolder(page: Page): Promise<{ id: string }> {
  let found: { id: string } | undefined;
  await expect(async () => {
    const root = await api<{ nodes: any[] }>(page, 'GET', '/api/fs');
    const home = root.nodes.find((n) => n.name === 'home' && n.parentId === null);
    const inHome = await api<{ nodes: any[] }>(page, 'GET', `/api/fs?parentId=${home.id}`);
    found = inHome.nodes.find((n) => n.name === 'Desktop' && n.type === 'DIRECTORY');
    expect(found).toBeTruthy();
  }).toPass();
  return found!;
}

/** Makes two signed-in users friends. */
export async function befriend(from: Page, to: Page, toUsername: string) {
  const headers = { Origin: new URL(from.url()).origin };
  const sent = await from.request.post('/api/social/friends', { data: { username: toUsername }, headers });
  expect(sent.ok(), await sent.text()).toBeTruthy();
  const { friendship } = await sent.json();
  const accepted = await to.request.patch('/api/social/friends', { data: { friendshipId: friendship.id, action: 'ACCEPT' }, headers });
  expect(accepted.ok(), await accepted.text()).toBeTruthy();
}

/** Opens File Explorer from the taskbar. */
export async function openExplorer(page: Page) {
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'File Explorer' }).click();
  const explorer = page.getByRole('dialog', { name: 'File Explorer' });
  await expect(explorer.getByText('home', { exact: true })).toBeVisible();
  return explorer;
}
