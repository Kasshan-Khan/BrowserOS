// End-to-end checks against a running BrowserOS server.
//
//   npm run test:e2e
//
// Needs the app running (npm run dev or npm start) plus its Postgres and
// Redis, configured through .env or the environment. Creates three throwaway
// users, checks security and realtime behaviour through the real HTTP API and
// Socket.IO, then deletes everything it created. Uses 3 sign-ups, which count
// against the auth rate limit (RATE_LIMIT_AUTH_MAX per 15 minutes per IP).
//
// It talks to Redis and the database directly, so it refuses to run against
// anything but localhost unless E2E_ALLOW_REMOTE=1.
'use strict';

const crypto = require('crypto');
const { loadEnvConfig } = require('@next/env');
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');

const { io } = require('socket.io-client');
const Y = require('yjs');
const Redis = require('ioredis');
const { PrismaClient } = require('@prisma/client');

const BASE = (process.env.E2E_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const ORIGIN = BASE;
const RUN_ID = crypto.randomBytes(3).toString('hex');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
function assertLocal(label, value) {
  if (process.env.E2E_ALLOW_REMOTE === '1') return;
  let host = '';
  try { host = new URL(value).hostname; } catch { /* invalid */ }
  if (!LOCAL_HOSTS.has(host)) {
    console.error(`Refusing to run: ${label} is not on localhost (${host || 'not set'}). Set E2E_ALLOW_REMOTE=1 to override.`);
    process.exit(2);
  }
}
assertLocal('E2E_BASE_URL', BASE);
assertLocal('DATABASE_URL', process.env.DATABASE_URL);
assertLocal('REDIS_URL', process.env.REDIS_URL);

let passed = 0;
let failed = 0;
let skipped = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
};
const skip = (name, reason) => { skipped++; console.log(`  SKIP ${name} (${reason})`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── Supabase Storage stand-in ───────────────────────────────────────────────
// Implements the Storage REST calls lib/storage.ts makes, so uploads can be
// tested without a Supabase project. Used when SUPABASE_URL is on localhost.

function startStorageMock() {
  let url;
  try { url = new URL(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''); } catch { return null; }
  if (!LOCAL_HOSTS.has(url.hostname) || !url.port) return null;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const buckets = new Set();
  const objects = new Map(); // "bucket/key" -> { body, type }
  const server = require('http').createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (!key || req.headers.apikey !== key) return send(401, { error: 'bad key' });
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/^\/storage\/v1/, ''));
    let m;
    if (req.method === 'GET' && (m = path.match(/^\/bucket\/([^/]+)$/))) return buckets.has(m[1]) ? send(200, { id: m[1] }) : send(404, { error: 'Bucket not found' });
    if (req.method === 'POST' && path === '/bucket') { const { id } = JSON.parse(body); buckets.add(id); return send(200, { name: id }); }
    if (req.method === 'POST' && path === '/object/copy') {
      const { bucketId, sourceKey, destinationKey } = JSON.parse(body);
      const src = objects.get(`${bucketId}/${sourceKey}`);
      if (!src) return send(404, { error: 'not found' });
      objects.set(`${bucketId}/${destinationKey}`, src);
      return send(200, { Key: destinationKey });
    }
    if (req.method === 'POST' && (m = path.match(/^\/object\/([^/]+)\/(.+)$/))) {
      if (!buckets.has(m[1])) return send(404, { error: 'Bucket not found' });
      objects.set(`${m[1]}/${m[2]}`, { body, type: req.headers['content-type'] });
      return send(200, { Key: m[2] });
    }
    if (req.method === 'GET' && (m = path.match(/^\/object\/authenticated\/([^/]+)\/(.+)$/))) {
      const o = objects.get(`${m[1]}/${m[2]}`);
      if (!o) return send(400, { error: 'Object not found' });
      res.writeHead(200, { 'Content-Type': o.type, 'Content-Length': o.body.length });
      return res.end(o.body);
    }
    if (req.method === 'DELETE' && (m = path.match(/^\/object\/([^/]+)$/))) {
      for (const p of JSON.parse(body).prefixes) objects.delete(`${m[1]}/${p}`);
      return send(200, []);
    }
    send(404, { error: `unhandled ${req.method} ${path}` });
  });
  server.listen(Number(url.port));
  return { server, objects, buckets };
}

// ─── HTTP helpers ────────────────────────────────────────────────────────────

async function api(user, method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    redirect: 'manual',
    headers: {
      ...(user ? { Cookie: `__bos_session=${user.token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { Origin: ORIGIN } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  const text = await res.text();
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

function tokenFrom(res) {
  const sc = res.headers.getSetCookie?.() ?? [];
  for (const c of sc) {
    const m = c.match(/__bos_session=([^;]+)/);
    if (m && m[1]) return m[1];
  }
  return null;
}

/** Resets the auth rate limits (the suite only ever runs against a local Redis). */
async function clearAuthLimits(redis) {
  const keys = await redis.keys('rate_limit:auth:*');
  if (keys.length > 0) await redis.del(...keys);
}

async function getUser(role) {
  const name = `e2e_${RUN_ID}_${role}`;
  const email = `${name}@e2e.test`;
  const password = crypto.randomBytes(12).toString('hex');
  const res = await api(null, 'POST', '/api/auth/signup', { email, username: name, displayName: role, password });
  const token = tokenFrom(res);
  if (!token) throw new Error(`Could not sign up ${name}: ${res.status} ${res.text.slice(0, 200)}`);
  const me = await api({ token }, 'GET', '/api/auth/me');
  return { name, token, id: me.json.data.user.id };
}

// ─── Socket helpers ──────────────────────────────────────────────────────────

function connect(user, origin = ORIGIN) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE, {
      transports: ['websocket'],
      extraHeaders: { Cookie: `__bos_session=${user.token}`, Origin: origin },
      reconnection: false,
      forceNew: true,
    });
    socket.events = [];
    socket.onAny((event, data) => socket.events.push({ event, data }));
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', (err) => reject(err));
  });
}
const got = (socket, event, pred = () => true) => socket.events.filter((e) => e.event === event && pred(e.data));
const join = (socket, sessionId) => new Promise((resolve) => {
  const t = setTimeout(() => resolve({ ok: false, error: 'TIMEOUT (no ack)' }), 8000);
  socket.emit('collab:join', { sessionId }, (res) => { clearTimeout(t); resolve(res); });
});
const u8 = (d) => (d instanceof Uint8Array ? new Uint8Array(d) : new Uint8Array(d));

function makeEditor(socket, sessionId, state) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, u8(state), 'remote');
  doc.on('update', (update, origin) => {
    if (origin !== 'remote') socket.emit('collab:update', { sessionId, update });
  });
  socket.on('collab:update', ({ update }) => Y.applyUpdate(doc, u8(update), 'remote'));
  return { doc, text: () => doc.getText('content').toString() };
}

// ─── Clean-up ────────────────────────────────────────────────────────────────

async function cleanup(prisma, redis, users) {
  const ids = users.map((u) => u.id);
  if (ids.length === 0) return;
  const sessions = await prisma.session.findMany({ where: { userId: { in: ids } }, select: { token: true } });
  for (const s of sessions) await redis.del(`session:${s.token}`, `session_touch:${s.token}`, `session_check:${s.token}`);
  for (const id of ids) {
    for (const sessionId of await redis.smembers(`collab:user:${id}:sessions`)) {
      await redis.del(...['meta', 'updates', 'seeded', 'compacting'].map((k) => `collab:session:${sessionId}:${k}`));
    }
    await redis.del(`user_sessions:${id}`, `collab:user:${id}:sessions`);
    await redis.srem('online_users', id);
  }
  await prisma.fsNode.deleteMany({ where: { ownerId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } }); // sessions, friendships, groups, messages cascade
}

// ─── Tests ───────────────────────────────────────────────────────────────────

(async () => {
  const prisma = new PrismaClient();
  const redis = new Redis(process.env.REDIS_URL);
  const users = [];
  const storage = startStorageMock();
  try {
    await clearAuthLimits(redis); // repeated local runs would hit the signup limit
    const alice = await getUser('alice'); users.push(alice);
    const bob = await getUser('bob'); users.push(bob);
    const carol = await getUser('carol'); users.push(carol);
    console.log(`Run ${RUN_ID}: users ready`);

    // Friendship alice <-> bob
    const fr = await api(alice, 'POST', '/api/social/friends', { username: bob.name });
    if (fr.status === 201) {
      const acc = await api(bob, 'PATCH', '/api/social/friends', { friendshipId: fr.json.friendship.id, action: 'ACCEPT' });
      check('bob accepts friend request', acc.status === 200, acc.text);
    }

    // ── CSRF ──
    console.log('\nCSRF');
    const evil = await api(alice, 'POST', '/api/fs', { name: 'evil.txt', type: 'FILE', content: 'x' }, { Origin: 'https://evil.example' });
    check('cross-origin POST with valid cookie is blocked (403)', evil.status === 403, evil.status);
    const fileName = `e2e-collab-${Date.now()}.txt`;
    const created = await api(alice, 'POST', '/api/fs', { name: fileName, type: 'FILE', content: 'Hello world', mimeType: 'text/plain' });
    check('same-origin POST works (201)', created.status === 201, `${created.status} ${created.text.slice(0, 200)}`);
    const fileId = created.json?.data?.node?.id;

    // ── File system: users never affect each other's files ──
    console.log('\nFile system');
    const mk = async (user, name, type, parentId = null, content) => {
      const r = await api(user, 'POST', '/api/fs', { name, type, parentId, ...(content ? { content } : {}) });
      return r.json?.data?.node;
    };
    const getNode = async (user, id) => (await api(user, 'GET', `/api/fs/${id}`)).json?.data?.node;
    // Same folder path for two users
    const isoName = `e2e-iso-${RUN_ID}`;
    const aDir = await mk(alice, isoName, 'DIRECTORY');
    const aFile = await mk(alice, 'a.txt', 'FILE', aDir.id, 'alice');
    const bDir = await mk(bob, isoName, 'DIRECTORY');
    const bFile = await mk(bob, 'b.txt', 'FILE', bDir.id, 'bob');
    check('both users have the same folder path', aDir.path === bDir.path, `${aDir.path} ${bDir.path}`);
    const bSub = await mk(bob, 'sub', 'DIRECTORY', bDir.id);
    const bDeep = await mk(bob, 'deep.txt', 'FILE', bSub.id, 'deep');
    const ren = await api(alice, 'PATCH', `/api/fs/${aDir.id}`, { name: `${isoName}-renamed` });
    check('rename works', ren.status === 200, ren.status);
    check("alice's rename leaves bob's paths alone", (await getNode(bob, bFile.id))?.path === `${bDir.path}/b.txt` && (await getNode(bob, bDeep.id))?.path === `${bDir.path}/sub/deep.txt`);
    check("alice's own child path follows the rename", (await getNode(alice, aFile.id))?.path === `/${isoName}-renamed/a.txt`);
    // Top-level names only clash with the user's own top-level items
    const bTop = await mk(bob, `${isoName}-b`, 'DIRECTORY');
    const bobRen = await api(bob, 'PATCH', `/api/fs/${bTop.id}`, { name: `${isoName}-renamed` });
    check("a top-level rename is not blocked by another user's item", bobRen.status === 200, `${bobRen.status} ${bobRen.text.slice(0, 120)}`);
    await mk(alice, `e2e-top-${RUN_ID}.txt`, 'FILE', null, 'a');
    const bInDir = await mk(bob, `e2e-top-${RUN_ID}.txt`, 'FILE', bDir.id, 'b');
    const bobToTop = await api(bob, 'POST', `/api/fs/${bInDir.id}/move`, { newParentId: null });
    check("a move to the top level is not blocked by another user's item", bobToTop.status === 200, `${bobToTop.status} ${bobToTop.text.slice(0, 120)}`);
    const del = await api(alice, 'DELETE', `/api/fs/${aDir.id}`);
    check('delete works', del.status === 204 || del.status === 200, del.status);
    check("alice's delete leaves bob's files alone", (await getNode(bob, bFile.id))?.name === 'b.txt' && (await getNode(bob, bDeep.id))?.name === 'deep.txt');
    check('delete removes what was inside', (await api(alice, 'GET', `/api/fs/${aFile.id}`)).status === 404);
    // Moves
    const short = await mk(alice, `e2e-d-${RUN_ID}`, 'DIRECTORY');
    const shortChild = await mk(alice, 'child.txt', 'FILE', short.id, 'x');
    const long = await mk(alice, `e2e-d-${RUN_ID}-long`, 'DIRECTORY');
    const mv = await api(alice, 'POST', `/api/fs/${short.id}/move`, { newParentId: long.id });
    check('folder moves into a folder whose name starts the same', mv.status === 200, `${mv.status} ${mv.text.slice(0, 120)}`);
    check('moved folder contents get the new path', (await getNode(alice, shortChild.id))?.path === `/${long.name}/${short.name}/child.txt`);
    const intoSelf = await api(alice, 'POST', `/api/fs/${long.id}/move`, { newParentId: short.id });
    check('folder cannot move into its own subfolder', intoSelf.status === 400 && /into itself/.test(intoSelf.text), `${intoSelf.status} ${intoSelf.text.slice(0, 120)}`);
    const dupInside = await mk(alice, 'dup.txt', 'FILE', long.id, '1');
    const dupOutside = await mk(alice, 'dup.txt', 'FILE', null, '2');
    const clash = await api(alice, 'POST', `/api/fs/${dupOutside.id}/move`, { newParentId: long.id });
    check('move onto an existing name is refused with a clear message', clash.status === 409 && /already exists/.test(clash.text), `${clash.status} ${clash.text.slice(0, 120)}`);
    const renClash = await api(alice, 'PATCH', `/api/fs/${short.id}`, { name: 'dup.txt' });
    check('rename onto an existing name is refused', renClash.status === 409, renClash.status);
    const bobMoves = await api(bob, 'POST', `/api/fs/${dupInside.id}/move`, { newParentId: null });
    check("another user cannot move alice's file", bobMoves.status === 403 || bobMoves.status === 404, bobMoves.status);

    // ── Proxy ──
    console.log('\nProxy');
    const px = await api(alice, 'GET', '/api/proxy?url=' + encodeURIComponent('https://example.com/'));
    if (px.status === 502 || px.status === 504) {
      skip('proxying a public page', `example.com unreachable (${px.status})`);
    } else {
      check('logged-in proxy loads a public page (200)', px.status === 200, px.status);
      check('page gets <base> pointing at the site', px.text.includes('<base href="https://example.com/">'));
      check('link-intercept script injected', px.text.includes('BROWSER_NAVIGATE'));
      check('response is sandboxed (CSP sandbox)', (px.headers.get('content-security-policy') || '').startsWith('sandbox'));
      check('no Set-Cookie passed through', px.headers.getSetCookie().length === 0);
    }
    for (const bad of ['http://127.0.0.1:3000/api/auth/me', 'http://169.254.169.254/latest/meta-data/', 'http://localhost:6379/', 'http://[::1]/', 'file:///etc/passwd']) {
      const r = await api(alice, 'GET', '/api/proxy?url=' + encodeURIComponent(bad));
      check(`blocked: ${bad}`, r.status === 400, `${r.status} ${r.text.slice(0, 80)}`);
    }
    const redir = await api(alice, 'GET', '/api/proxy?url=' + encodeURIComponent('https://httpbin.dev/redirect-to?url=http%3A%2F%2F127.0.0.1%2F'));
    if (redir.status === 502 || redir.status === 504) skip('redirect to an internal address is blocked', `httpbin.dev unreachable (${redir.status})`);
    else check('redirect to an internal address is blocked', redir.status === 400 && /not allowed/.test(redir.text), `${redir.status} ${redir.text.slice(0, 80)}`);

    // ── Sockets ──
    console.log('\nSocket.IO');
    let foreignRefused = false;
    try { (await connect(alice, 'https://evil.example')).disconnect(); } catch (e) { foreignRefused = /Origin not allowed/.test(e.message); }
    check('socket from foreign origin refused', foreignRefused);

    const sa = await connect(alice);
    const sb = await connect(bob);
    const sc = await connect(carol);
    check('three users connected', sa.connected && sb.connected && sc.connected);

    // ── Collab ──
    console.log('\nCollab editing');
    const cs = await api(alice, 'POST', '/api/social/collab', { fileId, inviteeId: bob.id });
    check('collab session created', cs.status === 201, cs.text);
    const sessionId = cs.json.sessionId;
    await sleep(300);
    check('bob received the invite', got(sb, 'collab:invite', (d) => d.sessionId === sessionId).length === 1);

    const ja = await join(sa, sessionId);
    const jb = await join(sb, sessionId);
    const jc = await join(sc, sessionId);
    check('alice joins', ja?.ok === true);
    check('bob joins', jb?.ok === true);
    check('carol (not invited) is refused', jc?.ok === false, JSON.stringify(jc));
    const A = makeEditor(sa, sessionId, ja.state);
    const B = makeEditor(sb, sessionId, jb.state);
    check('both start with the file content', A.text() === 'Hello world' && B.text() === 'Hello world', `${A.text()} | ${B.text()}`);

    // Simultaneous edits
    A.doc.getText('content').insert(5, ' brave');
    B.doc.getText('content').insert(11, '!');
    await sleep(500);
    check('simultaneous edits merge for alice', A.text() === 'Hello brave world!', A.text());
    check('simultaneous edits merge for bob', B.text() === 'Hello brave world!', B.text());

    // Outsider can't inject
    const before = A.text();
    const fake = new Y.Doc(); fake.getText('content').insert(0, 'HACKED ');
    sc.emit('collab:update', { sessionId, update: Y.encodeStateAsUpdate(fake) });
    sc.emit('collab:cursor_move', { sessionId, line: 1, column: 1 });
    await sleep(400);
    check('carol cannot inject edits', A.text() === before, A.text());
    check('carol cannot send cursor events', got(sa, 'collab:cursor_move', (d) => d.userId === carol.id).length === 0);

    // Garbage update from a member is ignored, doesn't crash
    sb.emit('collab:update', { sessionId, update: new Uint8Array([255, 255, 255, 1, 2, 3]) });
    await sleep(300);
    check('malformed update ignored', A.text() === before && sb.connected);

    // Many updates -> compaction; late joiner gets the full doc
    for (let i = 0; i < 220; i++) A.doc.getText('content').insert(A.text().length, '.');
    await sleep(1500);
    const expected = 'Hello brave world!' + '.'.repeat(220);
    check('bob sees all 220 later edits', B.text() === expected, B.text().length);
    const listLen = await redis.llen(`collab:session:${sessionId}:updates`);
    check('update log was compacted', listLen < 100, `length=${listLen}`);
    const sa2 = await connect(alice);
    const ja2 = await join(sa2, sessionId);
    const late = new Y.Doc(); Y.applyUpdate(late, u8(ja2.state));
    check('late joiner gets the full merged document', late.getText('content').toString() === expected);

    // Offline edits are sent on re-join
    sa2.disconnect();
    const sa3 = await connect(alice);
    const ja3 = await join(sa3, sessionId);
    const offline = new Y.Doc(); Y.applyUpdate(offline, u8(ja3.state));
    offline.getText('content').insert(0, '>> ');
    const missing = Y.encodeStateAsUpdate(offline, Y.encodeStateVectorFromUpdate(u8(ja3.state)));
    sa3.emit('collab:update', { sessionId, update: missing });
    await sleep(500);
    check('diff-only resync reaches others', B.text() === '>> ' + expected, B.text().slice(0, 30));

    // ── Collab saving by any member & per-user index ──
    console.log('\nCollab saving & index');
    const enc = encodeURIComponent(sessionId);
    const listB = await api(bob, 'GET', '/api/social/collab');
    check('invitee lists the session', !!listB.json?.sessions?.some((x) => x.sessionId === sessionId), listB.text.slice(0, 200));
    const listC = await api(carol, 'GET', '/api/social/collab');
    check('non-member does not see the session', listC.status === 200 && !listC.json.sessions.some((x) => x.sessionId === sessionId), listC.text.slice(0, 200));
    check('session indexed under owner and invitee',
      (await redis.sismember(`collab:user:${alice.id}:sessions`, sessionId)) === 1 &&
      (await redis.sismember(`collab:user:${bob.id}:sessions`, sessionId)) === 1);
    check('index has a TTL', (await redis.ttl(`collab:user:${bob.id}:sessions`)) > 0);
    await redis.sadd(`collab:user:${bob.id}:sessions`, 'ghost-session-123');
    await api(bob, 'GET', '/api/social/collab');
    check('expired sessions are pruned from the index', (await redis.sismember(`collab:user:${bob.id}:sessions`, 'ghost-session-123')) === 0);
    const putB = await api(bob, 'PUT', `/api/social/collab?sessionId=${enc}`);
    check('invitee can save the shared document (owner offline or not)', putB.status === 200, putB.text);
    const mid = await api(alice, 'GET', `/api/fs/${fileId}`);
    check('invitee save wrote the merged text and size to the owner file',
      mid.json?.data?.node?.content === '>> ' + expected && mid.json?.data?.node?.size === Buffer.byteLength('>> ' + expected),
      String(mid.json?.data?.node?.content).slice(0, 30) + ' size=' + mid.json?.data?.node?.size);
    const putC = await api(carol, 'PUT', `/api/social/collab?sessionId=${enc}`);
    check('non-member cannot save the session', putC.status === 404, putC.status);
    const putBad = await api(bob, 'PUT', '/api/social/collab?sessionId=../../etc');
    check('malformed session id rejected', putBad.status === 400, putBad.status);
    const patchB = await api(bob, 'PATCH', `/api/fs/${fileId}`, { content: 'hijack' });
    check('invitee still cannot write the file directly', patchB.status === 403 || patchB.status === 404, patchB.status);
    const putX = await fetch(BASE + `/api/social/collab?sessionId=${enc}`, { method: 'PUT', headers: { Cookie: `__bos_session=${bob.token}`, Origin: 'https://evil.example' } });
    check('cross-origin save blocked (CSRF)', putX.status === 403, putX.status);

    // End session -> merged text saved to file
    const end = await api(alice, 'DELETE', `/api/social/collab?sessionId=${encodeURIComponent(sessionId)}`);
    check('session ended', end.status === 200, end.text);
    const file = await api(alice, 'GET', `/api/fs/${fileId}`);
    check('merged text saved to the file', file.json?.data?.node?.content === '>> ' + expected, String(file.json?.data?.node?.content).slice(0, 40));
    check('collab keys removed from Redis', (await redis.exists(`collab:session:${sessionId}:updates`, `collab:session:${sessionId}:meta`)) === 0);
    check('ended session removed from both users\' index',
      (await redis.sismember(`collab:user:${alice.id}:sessions`, sessionId)) === 0 &&
      (await redis.sismember(`collab:user:${bob.id}:sessions`, sessionId)) === 0);
    const putAfter = await api(bob, 'PUT', `/api/social/collab?sessionId=${enc}`);
    check('saving an ended session is refused', putAfter.status === 404, putAfter.status);
    const jEnded = await join(sb, sessionId);
    check('joining an ended session is refused', jEnded?.ok === false);

    // ── Groups ──
    console.log('\nGroups');
    const grp = await api(alice, 'POST', '/api/social/groups', { name: 'e2e group', memberIds: [bob.id] });
    check('group created', grp.status === 201 || grp.status === 200, grp.text.slice(0, 200));
    const groupId = grp.json?.group?.id ?? grp.json?.data?.group?.id ?? grp.json?.id;
    sb.emit('group:join', { groupId });
    sc.emit('group:join', { groupId });
    await sleep(400);
    const msg = await api(alice, 'POST', '/api/social/messages', { groupId, content: 'secret group message' });
    check('group message sent', msg.status === 201 || msg.status === 200, msg.text.slice(0, 200));
    await sleep(400);
    check('member bob receives the group message', got(sb, 'group:message_received').length >= 1);
    check('outsider carol does NOT receive it', got(sc, 'group:message_received').length === 0);

    // ── Calls ──
    console.log('\nCall signaling');
    sc.emit('call:initiate', { targetUserId: alice.id, callType: 'video' });
    sb.emit('call:initiate', { targetUserId: alice.id, callType: 'audio' });
    sb.emit('call:offer', { targetUserId: alice.id, offer: { type: 'offer', sdp: 'x' }, fromUserId: carol.id });
    await sleep(500);
    check('stranger carol cannot call alice', got(sa, 'call:initiate', (d) => d.fromUserId === carol.id).length === 0);
    check('friend bob can call alice', got(sa, 'call:initiate', (d) => d.fromUserId === bob.id && d.callType === 'audio').length === 1);
    check('caller id cannot be spoofed', got(sa, 'call:offer').every((e) => e.data.fromUserId === bob.id) && got(sa, 'call:offer').length === 1);

    // ── Presence ──
    console.log('\nPresence');
    sb.emit('presence:activity', { currentApp: 'notes', userId: carol.id });
    await sleep(500);
    const act = got(sa, 'presence:activity_changed');
    check('activity reaches friend with the real user id', act.length >= 1 && act.every((e) => e.data.userId === bob.id), JSON.stringify(act.map((e) => e.data)));

    // ── Sessions ──
    console.log('\nSessions');
    await redis.del(`session:${bob.token}`);
    const me = await api(bob, 'GET', '/api/auth/me');
    check('HTTP falls back to DB when Redis lost the session', me.status === 200, me.status);
    await redis.del(`session:${bob.token}`);
    let sockOk = false;
    try { const s = await connect(bob); sockOk = s.connected; s.disconnect(); } catch (e) { console.log('   ', e.message); }
    check('socket falls back to DB when Redis lost the session', sockOk);
    const desk = await fetch(BASE + '/desktop', { redirect: 'manual', headers: { Cookie: `__bos_session=${alice.token}` } });
    const refreshed = desk.headers.getSetCookie().find((c) => c.startsWith('__bos_session=' + alice.token));
    check('desktop load refreshes the cookie lifetime', desk.status === 200 && /Max-Age=\d{5,}/i.test(refreshed || ''), `${desk.status} ${refreshed}`);
    const stale = await fetch(BASE + '/desktop', { redirect: 'manual', headers: { Cookie: '__bos_session=deadbeef' } });
    check('invalid session -> /login?session_expired=1', stale.status === 307 && /session_expired=1/.test(stale.headers.get('location') || ''), `${stale.status} ${stale.headers.get('location')}`);

    // ── Uploads ──
    console.log('\nUploads');
    const upload = async (user, name, type, bytes, parentId) => {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type }), name);
      if (parentId) form.append('parentId', parentId);
      const res = await fetch(BASE + '/api/fs/upload', { method: 'POST', body: form, headers: { Cookie: `__bos_session=${user.token}`, Origin: ORIGIN } });
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
      return { status: res.status, json, text };
    };
    const download = (user, id, q = '') => fetch(BASE + `/api/fs/${id}/download${q}`, { headers: { Cookie: `__bos_session=${user.token}` } });
    const txt = await upload(alice, `e2e-up-${RUN_ID}.txt`, 'text/plain', 'hello upload ✓');
    check('a text file uploads into the database', txt.status === 201 && txt.json?.data?.node?.content === 'hello upload ✓' && !txt.json.data.node.storageKey, `${txt.status} ${txt.text.slice(0, 150)}`);
    const txtId = txt.json?.data?.node?.id;
    const dl = await download(alice, txtId);
    check('a text file downloads inline, with scripts blocked', dl.status === 200 && (await dl.text()) === 'hello upload ✓' && /^inline/.test(dl.headers.get('content-disposition') || '') && /default-src 'none'/.test(dl.headers.get('content-security-policy') || '') && !/script-src/.test(dl.headers.get('content-security-policy') || ''),
      `${dl.status} ${dl.headers.get('content-disposition')}`);
    check('another user cannot download it', [403, 404].includes((await download(bob, txtId)).status));
    const html = await upload(alice, `e2e-page-${RUN_ID}.html`, 'text/html', '<script>alert(1)</script>');
    const htmlDl = await download(alice, html.json?.data?.node?.id);
    check('HTML is only ever a download, never shown on this origin',
      htmlDl.status === 200 && /^attachment/.test(htmlDl.headers.get('content-disposition') || '') && htmlDl.headers.get('content-type') === 'application/octet-stream',
      `${htmlDl.status} ${htmlDl.headers.get('content-type')}`);
    check('a duplicate name is refused', (await upload(alice, `e2e-up-${RUN_ID}.txt`, 'text/plain', 'again')).status === 409);
    const big = await upload(alice, 'big.bin', 'application/octet-stream', new Uint8Array(10 * 1024 * 1024 + 1));
    check('files over 10 MB are refused', big.status === 413, big.status);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 0xff]);
    const bin = await upload(alice, `e2e-img-${RUN_ID}.png`, 'image/png', png);
    if (!storage) {
      check('without storage, other files are refused with a clear message', bin.status === 503 && /storage is not set up/.test(bin.text), `${bin.status} ${bin.text.slice(0, 150)}`);
      skip('stored file checks', 'SUPABASE_URL is not a local storage stand-in');
    } else {
      const node = bin.json?.data?.node;
      check('an image uploads to storage', bin.status === 201 && node?.storageKey === `${alice.id}/${node?.id}` && node?.content === null && node?.size === png.length, `${bin.status} ${bin.text.slice(0, 150)}`);
      check('the bucket was created and the object stored', storage.buckets.size === 1 && [...storage.objects.keys()].some((k) => k.endsWith(node?.storageKey)));
      const imgDl = await download(alice, node?.id);
      const bytes = new Uint8Array(await imgDl.arrayBuffer());
      check('the image downloads byte for byte, inline', imgDl.status === 200 && Buffer.from(bytes).equals(Buffer.from(png)) && imgDl.headers.get('content-type') === 'image/png' && /^inline/.test(imgDl.headers.get('content-disposition') || ''), imgDl.status);
      check('?download=1 makes it a download', /^attachment/.test((await download(alice, node?.id, '?download=1')).headers.get('content-disposition') || ''));
      check('another user cannot download the stored file', [403, 404].includes((await download(bob, node?.id)).status));
      const edit = await api(alice, 'PATCH', `/api/fs/${node?.id}`, { content: 'overwrite' });
      check('a stored file cannot be overwritten as text', edit.status === 400, edit.status);
      const copy = await api(alice, 'POST', `/api/fs/${node?.id}/copy`, { newParentId: null });
      const copyNode = copy.json?.data?.node;
      const copyDl = copyNode ? new Uint8Array(await (await download(alice, copyNode.id)).arrayBuffer()) : null;
      check('a copy gets its own stored object with the same bytes', [200, 201].includes(copy.status) && copyNode?.storageKey && copyNode.storageKey !== node?.storageKey && copyDl && Buffer.from(copyDl).equals(Buffer.from(png)), `${copy.status} ${copy.text.slice(0, 150)}`);
    }

    // ── Deactivated users ──
    console.log('\nDeactivation');
    await api(carol, 'GET', '/api/social/collab'); // starts the 5-minute trust window
    await prisma.user.update({ where: { id: carol.id }, data: { isActive: false } });
    const within = await api(carol, 'GET', '/api/social/collab');
    check('cached session trusted inside the 5-minute window', within.status === 200, within.status);
    await redis.del(`session_check:${carol.token}`); // as if 5 minutes passed
    const after = await api(carol, 'GET', '/api/social/collab');
    check('deactivated user is refused after the re-check', after.status === 401, after.status);
    check('their cached session was removed from Redis', (await redis.exists(`session:${carol.token}`)) === 0);
    let carolSock = null;
    try { carolSock = await connect(carol); } catch { /* refused */ }
    check('deactivated user cannot open a new socket', !carolSock);
    if (carolSock) carolSock.disconnect();
    const aliceOk = await api(alice, 'GET', '/api/social/collab');
    await redis.del(`session_check:${alice.token}`);
    const aliceRecheck = await api(alice, 'GET', '/api/social/collab');
    check('active users pass the re-check', aliceOk.status === 200 && aliceRecheck.status === 200, aliceRecheck.status);
    await prisma.user.update({ where: { id: carol.id }, data: { isActive: true } });

    // ── Rate limits ──
    console.log('\nRate limits');
    await clearAuthLimits(redis);
    for (let i = 1; i <= 3; i++) {
      await api(null, 'POST', '/api/auth/login', { email: `nobody_${RUN_ID}@e2e.test`, password: 'wrong-password' }, {
        'X-Forwarded-For': `1.2.3.${i}`, 'X-Real-IP': `1.2.3.${i}`, 'X-BrowserOS-Client-IP': `1.2.3.${i}`,
      });
    }
    const limitKeys = await redis.keys('rate_limit:auth:*');
    check('forged X-Forwarded-For and client-IP headers share one rate limit',
      limitKeys.length === 1 && !limitKeys[0].includes('1.2.3.') && (await redis.zcard(limitKeys[0])) === 3, limitKeys.join(' '));
    await clearAuthLimits(redis);
    // The suite connects from loopback, which counts as a proxy on this machine
    await api(null, 'POST', '/api/auth/login', { email: `nobody_${RUN_ID}@e2e.test`, password: 'wrong-password' }, { 'CF-Connecting-IP': '203.0.113.9' });
    const cfKeys = await redis.keys('rate_limit:auth:*');
    check('CF-Connecting-IP from a proxy sets the client', cfKeys.length === 1 && cfKeys[0] === 'rate_limit:auth:203.0.113.9', cfKeys.join(' '));

    // ── Password reset ──
    console.log('\nPassword reset');
    await clearAuthLimits(redis); // this section makes several auth requests
    const carolEmail = `${carol.name}@e2e.test`;
    const generic = 'If an account with that email exists, a reset link has been sent.';
    const reqKnown = await api(null, 'POST', '/api/auth/reset-password', { email: carolEmail });
    const reqUnknown = await api(null, 'POST', '/api/auth/reset-password', { email: `nobody_${RUN_ID}@e2e.test` });
    check('reset request gives the same answer for known and unknown emails',
      reqKnown.status === 200 && reqUnknown.status === 200 && reqKnown.json?.data?.message === generic && reqUnknown.json?.data?.message === generic,
      `${reqKnown.status} ${reqUnknown.status}`);
    const stored = await prisma.passwordResetToken.findMany({ where: { userId: carol.id } });
    check('one reset token stored, as a hash', stored.length === 1 && /^[0-9a-f]{64}$/.test(stored[0].token), stored.length);
    await api(null, 'POST', '/api/auth/reset-password', { email: carolEmail });
    check('a new request replaces the unused token', (await prisma.passwordResetToken.count({ where: { userId: carol.id, usedAt: null } })) === 1);
    // The emailed link carries the raw token; plant one whose hash is known
    const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
    const rawToken = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({ data: { userId: carol.id, token: sha(rawToken), expiresAt: new Date(Date.now() + 3600_000) } });
    const storedHash = await api(null, 'POST', '/api/auth/reset-password', { token: stored[0].token, password: 'Another-pass-123!' });
    check('the stored hash itself does not work as a token', storedHash.status === 400, storedHash.status);
    const newPassword = crypto.randomBytes(12).toString('hex') + 'A1!';
    const done = await api(null, 'POST', '/api/auth/reset-password', { token: rawToken, password: newPassword });
    check('reset with the emailed token works', done.status === 200, `${done.status} ${done.text.slice(0, 150)}`);
    check('reset signs out existing sessions', (await api(carol, 'GET', '/api/auth/me')).status === 401);
    const again = await api(null, 'POST', '/api/auth/reset-password', { token: rawToken, password: newPassword });
    check('a used token cannot be used again', again.status === 400, again.status);
    check('every open token of the account is used up', (await prisma.passwordResetToken.count({ where: { userId: carol.id, usedAt: null } })) === 0);
    const login = await api(null, 'POST', '/api/auth/login', { email: carolEmail, password: newPassword });
    check('the new password logs in', login.status === 200, login.status);
    const expiredRaw = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({ data: { userId: carol.id, token: sha(expiredRaw), expiresAt: new Date(Date.now() - 1000) } });
    const expired = await api(null, 'POST', '/api/auth/reset-password', { token: expiredRaw, password: 'Another-pass-123!' });
    check('an expired token is refused', expired.status === 400, expired.status);


    for (const s of [sa, sb, sc, sa3]) s.disconnect();
  } catch (err) {
    failed++;
    console.error('Script error:', err);
  } finally {
    await cleanup(prisma, redis, users).catch((err) => console.error('Clean-up failed:', err));
    storage?.server.close();
    await prisma.$disconnect();
    redis.disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exit(failed ? 1 : 0);
})();
