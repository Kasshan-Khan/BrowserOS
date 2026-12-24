// Checks of saving the desktop, zip downloads, recent files and static files.
// Called by run.cjs with its users and helpers.
'use strict';

const zlib = require('zlib');

/** The files in a zip, read from the list at its end. */
function unzip(file) {
  const end = file.length - 22;
  if (end < 0 || file.readUInt32LE(end) !== 0x06054b50) return null;
  const found = {};
  let at = file.readUInt32LE(end + 16);
  for (let i = 0; i < file.readUInt16LE(end + 10); i++) {
    const nameLength = file.readUInt16LE(at + 28);
    const local = file.readUInt32LE(at + 42);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const raw = file.subarray(start, start + file.readUInt32LE(at + 20));
    found[file.toString('utf8', at + 46, at + 46 + nameLength)] = (file.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    at += 46 + nameLength;
  }
  return found;
}

module.exports = async ({ BASE, RUN_ID, alice, bob, carol, prisma, api, connect, got, check, sleep }) => {
  // ── Windows and layout ──
  console.log('\nSaving the desktop');
  const win = (instanceId, extra = {}) => ({ instanceId, appId: 'notes', title: 'Notes', x: 10, y: 20, width: 400, height: 300, isMinimized: false, isMaximized: false, zIndex: 101, appState: {}, ...extra });
  const put = (user, windows) => api(user, 'PUT', '/api/desktop/windows', { windows });
  const list = async (user) => (await api(user, 'GET', '/api/desktop/windows')).json.data.windows;

  const saved = await put(alice, [win('w1', { x: 10.6, appState: { note: "it's \"quoted\" ✓" } }), win('w2')]);
  let windows = await list(alice);
  check('windows are saved, positions in whole pixels', saved.status === 200 && windows.length === 2 && windows.find((w) => w.instanceId === 'w1').x === 11, saved.text.slice(0, 200));
  check('with their content', windows.find((w) => w.instanceId === 'w1').appState.note === "it's \"quoted\" ✓");
  await put(bob, [win('w1', { title: "Bob's" })]);
  await put(alice, [win('w1', { title: 'Changed', isMaximized: true })]);
  windows = await list(alice);
  check('a changed window is updated and a closed one is gone', windows.length === 1 && windows[0].title === 'Changed' && windows[0].isMaximized);
  check("another user's window with the same id is not touched", (await list(bob))[0]?.title === "Bob's");
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => put(alice, i % 2 ? [win('a'), win('b')] : [win('b'), win('a', { x: i })])));
  check('saving from several tabs at once works', many.every((r) => r.status === 200) && (await list(alice)).length === 2, many.map((r) => r.status).join());
  check('damaged windows are refused', (await put(alice, [{ instanceId: 'x' }])).status === 400 && (await put(alice, Array.from({ length: 101 }, (_, i) => win(`n${i}`)))).status === 400);
  await put(alice, []);
  check('and all can be closed', (await list(alice)).length === 0);
  await put(bob, []);

  const socket = await connect(alice);
  await sleep(300);
  const since = new Date();
  await api(alice, 'PUT', '/api/desktop/layout', { iconLayout: [{ appId: 'notes', x: 5, y: 6 }], from: 'tab-1' });
  await api(alice, 'PUT', '/api/desktop/layout', { wallpaper: 'ocean', from: 'tab-1' });
  await sleep(500);
  const events = got(socket, 'desktop:layout_updated').map((e) => e.data);
  check('other tabs are told what changed, and by which tab', events.length === 2 && events.every((e) => e.from === 'tab-1') && !('wallpaper' in events[0].layout) && events[1].layout.wallpaper === 'ocean', JSON.stringify(events).slice(0, 300));
  const layout = (await api(alice, 'GET', '/api/desktop/layout')).json.data.layout;
  check('changing one part keeps the others', layout.wallpaper === 'ocean' && layout.iconLayout.length === 1 && layout.taskbarApps.length > 0, JSON.stringify(layout));
  const logged = await prisma.auditLog.findMany({ where: { userId: alice.id, createdAt: { gte: since }, action: { in: ['DESKTOP_LAYOUT_UPDATE', 'DESKTOP_WALLPAPER_CHANGE'] } } });
  check('moving icons is not logged, a new wallpaper is', logged.length === 1 && logged[0].action === 'DESKTOP_WALLPAPER_CHANGE', logged.map((l) => l.action).join());
  socket.disconnect();

  // ── Zip downloads ──
  console.log('\nDownloads');
  const make = async (user, name, type, parentId = null, content) => (await api(user, 'POST', '/api/fs', { name, type, parentId, ...(content !== undefined && { content }) })).json.data.node;
  const zip = async (user, ids) => {
    const res = await fetch(`${BASE}/api/fs/zip?ids=${ids}`, { headers: user ? { Cookie: `__bos_session=${user.token}` } : {} });
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
  };
  const root = await make(alice, `zip-${RUN_ID}`, 'DIRECTORY');
  const sub = await make(alice, 'sub', 'DIRECTORY', root.id);
  await make(alice, 'empty', 'DIRECTORY', root.id);
  await make(alice, 'नमस्ते.txt', 'FILE', sub.id, 'hello '.repeat(500));
  await make(alice, '..\\evil.txt', 'FILE', root.id, 'x');
  const gone = await make(alice, 'gone.txt', 'FILE', root.id, 'x');
  await api(alice, 'DELETE', `/api/fs/${gone.id}`);
  const own = await zip(alice, root.id);
  const files = unzip(own.body);
  check('a folder downloads with everything in it', own.status === 200 && files?.[`zip-${RUN_ID}/sub/नमस्ते.txt`] === 'hello '.repeat(500) && `zip-${RUN_ID}/empty/` in files, `${own.status} ${JSON.stringify(Object.keys(files ?? {}))}`);
  check('not with what is in the Trash, and with safe names', Object.keys(files).length === 5 && `zip-${RUN_ID}/.._evil.txt` in files, JSON.stringify(Object.keys(files)));
  check('as a file, never as a page', /^attachment/.test(own.headers.get('content-disposition')) && own.headers.get('x-content-type-options') === 'nosniff');
  check('nobody else can download it', (await zip(bob, root.id)).status === 403 && (await zip(null, root.id)).status === 401);
  const mine = await make(bob, 'bob.txt', 'FILE', null, 'b');
  check('also not together with something of their own', (await zip(bob, `${mine.id},${sub.id}`)).status === 403);
  await api(alice, 'POST', `/api/fs/${sub.id}/permissions`, { userId: bob.id, level: 'VIEWER' });
  check('someone it is shared with can', Object.keys(unzip((await zip(bob, sub.id)).body) ?? {}).length === 2 && (await zip(bob, root.id)).status === 403);
  check('deleted, unknown and missing items are refused', [403, 404].includes((await zip(alice, gone.id)).status) && (await zip(alice, 'nope')).status === 400 && (await zip(alice, '')).status === 400);

  // ── Searching inside files ──
  const inside = async (user, q) => (await api(user, 'GET', `/api/fs?inside=1&q=${encodeURIComponent(q)}`)).json?.data?.nodes ?? [];
  const secretText = await make(alice, 'inside.txt', 'FILE', null, `${'before '.repeat(30)}Zebra "crossing"\n100% _here_ ${'after '.repeat(60)}`);
  const byText = await inside(alice, 'zebra "CROSSING"');
  check('a text is found inside files, with the part around it', byText.length === 1 && byText[0].id === secretText.id && /^….*Zebra "crossing" 100% _here_ .*…$/.test(byText[0].snippet) && !('content' in byText[0]), JSON.stringify(byText).slice(0, 300));
  check('special characters are only text', (await inside(alice, '100% _here')).length === 1 && (await inside(alice, '100_ %here')).length === 0 && (await inside(alice, "');--")).length === 0);
  check('other people do not find it', (await inside(bob, 'zebra')).length === 0 && (await api(null, 'GET', '/api/fs?inside=1&q=zebra')).status === 401);
  const sharing = await api(alice, 'POST', `/api/fs/${secretText.id}/permissions`, { userId: bob.id, level: 'VIEWER' });
  const bobFinds = await inside(bob, 'zebra');
  check('unless it is shared with them', bobFinds.length === 1 && bobFinds[0].path === '/inside.txt', `${sharing.status} ${JSON.stringify(bobFinds).slice(0, 200)}`);
  await api(alice, 'DELETE', `/api/fs/${secretText.id}`);
  check('nor when it is in the Trash', (await inside(alice, 'zebra')).length === 0 && (await inside(bob, 'zebra')).length === 0);

  // ── Files the browser keeps ──
  const note = await make(alice, 'kept.txt', 'FILE', null, 'one');
  const load = (user, etag) => fetch(`${BASE}/api/fs/${note.id}/download`, { headers: { Cookie: `__bos_session=${user.token}`, ...(etag && { 'If-None-Match': etag }) } });
  const first = await load(alice);
  const etag = first.headers.get('etag');
  check('a file that did not change is not sent again', first.status === 200 && (await load(alice, etag)).status === 304);
  check('that needs access too', (await load(bob, etag)).status === 403);
  await api(alice, 'PATCH', `/api/fs/${note.id}`, { content: 'two' });
  const changed = await load(alice, etag);
  check('a changed file is', changed.status === 200 && (await changed.text()) === 'two');

  // ── Storage and name ──
  const usage = (await api(alice, 'GET', '/api/fs/usage')).json.data;
  check('the storage page adds up the own files', usage.quota > 0 && usage.text.items > 0 && usage.text.bytes > 0 && usage.largest.length > 0 && usage.largest.every((f, i, all) => i === 0 || f.size <= all[i - 1].size), JSON.stringify(usage).slice(0, 200));
  check('an empty name is refused', (await api(alice, 'PATCH', '/api/auth/me', { displayName: '   ' })).status === 400);
  const renamed = await api(alice, 'PATCH', '/api/auth/me', { displayName: ' Zoë <b> ' });
  const shown = (await api(alice, 'GET', '/desktop')).text;
  check('a new name is used at once', renamed.json?.data?.displayName === 'Zoë <b>' && shown.includes('Zoë') && !shown.includes('Zoë <b>'), renamed.text);
  check('damaged wallpapers are refused', (await api(alice, 'PUT', '/api/desktop/layout', { wallpaper: 'file:x") url(' })).status === 400);

  // ── Recent files ──
  const recent = (await api(alice, 'GET', '/api/fs/recent')).json.data.nodes;
  check('recent files are the own ones, newest first, without content',
    recent.length > 0 && recent.length <= 6 && recent[0].name === 'kept.txt' && recent.every((n) => n.ownerId === alice.id && n.type === 'FILE' && n.id !== gone.id && !('content' in n)), JSON.stringify(recent.map((n) => n.name)));
  check('and need a signed-in user', (await api(null, 'GET', '/api/fs/recent')).status === 401);

  // ── Scripts and styles ──
  const page = await (await fetch(`${BASE}/login`)).text();
  const script = /\/_next\/static\/[^"\\]+\.js/.exec(page)?.[0];
  if (process.env.E2E_DEV !== '1' && script) {
    const get = (encoding, method = 'GET') => fetch(BASE + script, { method, headers: { 'Accept-Encoding': encoding } });
    const [br, gzip, plain, head] = await Promise.all([get('gzip, br'), get('gzip'), get('identity'), get('br', 'HEAD')]);
    const same = await plain.text();
    check('scripts come compressed and may be kept', br.headers.get('content-encoding') === 'br' && gzip.headers.get('content-encoding') === 'gzip' && /immutable/.test(br.headers.get('cache-control')), br.headers.get('content-encoding'));
    check('with the same content every way', (await br.text()) === same && (await gzip.text()) === same && same.length > 0 && (await head.text()) === '');
    check('other files cannot be reached that way', (await fetch(`${BASE}/_next/static/..%2f..%2fpackage.json`)).status >= 400 && (await fetch(BASE + script.replace(/\.js$/, '.js.br'))).status !== 500);
  }
};
