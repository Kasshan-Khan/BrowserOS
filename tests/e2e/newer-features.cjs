// Checks of documents, version history, program files and guests.
// Called by run.cjs with its users and helpers.
'use strict';

const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const Y = require('yjs');

module.exports = async ({ BASE, RUN_ID, alice, bob, carol, users, prisma, redis, api, tokenFrom, connect, got, check, sleep, u8, clearAuthLimits }) => {
  const DOC_MIME = 'application/x-browseros-document';
  const make = async (user, name, extra = {}) => (await api(user, 'POST', '/api/fs', { name, type: 'FILE', ...extra })).json.data.node;
  const until = async (test, ms = 6000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true;
    return false;
  };
  const ask = (socket, event, data) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'TIMEOUT' }), 8000);
    socket.emit(event, data, (res) => { clearTimeout(timer); resolve(res); });
  });
  const share = (id, userId, level) => api(alice, 'POST', `/api/fs/${id}/permissions`, { userId, level });

  // ── Documents ──
  console.log('\nDocuments');
  const doc = await make(alice, `doc-${RUN_ID}.bdoc`, { content: '', mimeType: DOC_MIME });
  const [a, b, c] = await Promise.all([alice, bob, carol].map((u) => connect(u)));
  const joinedA = await ask(a, 'doc:join', { nodeId: doc.id });
  check('the owner opens a document', joinedA.ok && joinedA.access === 'OWNER' && joinedA.peers.length === 0, JSON.stringify(joinedA).slice(0, 200));
  const refused = await ask(b, 'doc:join', { nodeId: doc.id });
  check('someone it is not shared with cannot open it', !refused.ok && refused.gone === true, refused.error);

  await share(doc.id, bob.id, 'VIEWER');
  const joinedB = await ask(b, 'doc:join', { nodeId: doc.id });
  check('a viewer opens it and sees who is there', joinedB.ok && joinedB.access === 'VIEWER' && joinedB.peers.length === 1);

  const local = new Y.Doc();
  const paragraph = (text) => { const p = new Y.XmlElement('paragraph'); p.insert(0, [new Y.XmlText(text)]); return p; };
  const edit = (change) => { const before = Y.encodeStateVector(local); change(local.getXmlFragment('default')); return Y.encodeStateAsUpdate(local, before); };
  const first = edit((root) => root.insert(0, [paragraph('First line')]));
  check('an edit is accepted', (await ask(a, 'doc:update', { nodeId: doc.id, update: first })).ok);
  check('it reaches the others at once', await until(() => got(b, 'doc:update').length === 1));
  const viewerEdit = await ask(b, 'doc:update', { nodeId: doc.id, update: first });
  check('a viewer cannot edit', !viewerEdit.ok, JSON.stringify(viewerEdit));
  check('damaged edits are refused', !(await ask(a, 'doc:update', { nodeId: doc.id, update: new Uint8Array([1, 2, 3, 250]) })).ok);
  const outsider = await ask(c, 'doc:update', { nodeId: doc.id, update: first });
  check('nobody can edit without opening it', !outsider.ok);

  const content = async () => JSON.parse((await api(alice, 'GET', `/api/fs/${doc.id}`)).json.data.node.content || '{}');
  check('it is saved to the file a few seconds later', await until(async () => (await content()).text === 'First line', 9000));
  const overwrite = await api(alice, 'PATCH', `/api/fs/${doc.id}`, { content: 'plain' });
  check('the text editor cannot overwrite a document', overwrite.status === 400, overwrite.status);
  await ask(a, 'doc:update', { nodeId: doc.id, update: edit((root) => root.insert(1, [paragraph('Second line')])) });
  const copy = await api(alice, 'POST', `/api/fs/${doc.id}/copy`, { newParentId: null, newName: `copy-${RUN_ID}.bdoc` });
  const copied = (await api(alice, 'GET', `/api/fs/${copy.json.data.node.id}`)).json.data.node;
  const inDocs = async (q) => (await api(alice, 'GET', `/api/fs?inside=1&q=${encodeURIComponent(q)}`)).json.data.nodes.filter((n) => n.id === copy.json.data.node.id);
  const [inDoc] = await inDocs('line\nsecond');
  check('the text of documents can be searched, not how they are stored', inDoc?.snippet === 'First line Second line' && (await inDocs('browseros-document')).length === 0 && (await inDocs('"state"')).length === 0, JSON.stringify(inDoc));
  check('a copy has the edits that were not saved yet', JSON.parse(copied.content).text === 'First line\nSecond line', copied.content?.slice(0, 80));

  const anchor = { from: '{"type":null}', to: '{"type":null}' };
  const thread = await api(bob, 'POST', `/api/fs/${doc.id}/comments`, { body: 'Really?', quote: 'First', anchor });
  check('a viewer can comment', thread.status === 201, thread.text.slice(0, 150));
  const threadId = thread.json.data.comment?.id ?? thread.json.data.thread?.id;
  check('the owner is told about it', await until(() => got(a, 'doc:commented').length === 1 || got(a, 'doc:comments_changed').length > 0));
  await api(alice, 'POST', `/api/fs/${doc.id}/comments`, { body: 'Yes', threadId });
  const listed = await api(bob, 'GET', `/api/fs/${doc.id}/comments`);
  check('replies are listed under their comment', listed.json.data.threads.length === 1 && listed.json.data.threads[0].replies[0].body === 'Yes');
  check('strangers cannot read or write comments',
    (await api(carol, 'GET', `/api/fs/${doc.id}/comments`)).status === 403 &&
    (await api(carol, 'POST', `/api/fs/${doc.id}/comments`, { body: 'hi' })).status === 403);
  check('empty comments are refused', (await api(bob, 'POST', `/api/fs/${doc.id}/comments`, { body: '  ' })).status === 400);
  check('nobody deletes the comment of someone else, except the owner',
    (await api(bob, 'DELETE', `/api/fs/${doc.id}/comments/${listed.json.data.threads[0].replies[0].id}`)).status === 403 &&
    (await api(alice, 'DELETE', `/api/fs/${doc.id}/comments/${threadId}`)).status < 300);

  b.events.length = 0;
  await api(alice, 'DELETE', `/api/fs/${doc.id}/permissions?userId=${bob.id}`);
  check('taking access away closes the open document', await until(() => got(b, 'doc:rejoin', (d) => d.nodeId === doc.id).length > 0));
  await ask(a, 'doc:update', { nodeId: doc.id, update: edit((root) => root.insert(2, [paragraph('Secret')])) });
  await sleep(300);
  check('and no later edits are sent there', got(b, 'doc:update').length === 0);
  for (const s of [a, b, c]) s.disconnect();

  // ── Version history ──
  console.log('\nVersion history');
  const file = await make(alice, `versions-${RUN_ID}.txt`, { content: 'one' });
  const age = (id) => prisma.fsNode.update({ where: { id }, data: { contentAt: new Date(Date.now() - 3600_000) } });
  await age(file.id);
  await api(alice, 'PATCH', `/api/fs/${file.id}`, { content: 'two' });
  await api(alice, 'PATCH', `/api/fs/${file.id}`, { content: 'three' });
  const versions = await api(alice, 'GET', `/api/fs/${file.id}/versions`);
  const list = versions.json.data.versions;
  check('saving later keeps what the file had, but not every save', list.length === 1, versions.text.slice(0, 200));
  const old = await api(alice, 'GET', `/api/fs/${file.id}/versions/${list[0].id}`);
  check('an earlier version can be read', old.text.includes('"one"'), old.text.slice(0, 150));
  await share(file.id, bob.id, 'VIEWER');
  check('viewers and strangers do not see earlier versions',
    (await api(bob, 'GET', `/api/fs/${file.id}/versions`)).status === 403 &&
    (await api(carol, 'GET', `/api/fs/${file.id}/versions/${list[0].id}`)).status === 403 &&
    (await api(bob, 'POST', `/api/fs/${file.id}/versions/${list[0].id}`)).status === 403);
  const other = await make(alice, `other-${RUN_ID}.txt`, { content: 'x' });
  check('a version only belongs to its own file', (await api(alice, 'GET', `/api/fs/${other.id}/versions/${list[0].id}`)).status === 404);
  const restored = await api(alice, 'POST', `/api/fs/${file.id}/versions/${list[0].id}`);
  const now = (await api(alice, 'GET', `/api/fs/${file.id}`)).json.data.node.content;
  const after = (await api(alice, 'GET', `/api/fs/${file.id}/versions`)).json.data.versions;
  check('restoring brings it back and keeps what it replaced', restored.status === 200 && now === 'one' && after.length === 2, `${restored.status} ${now} ${after.length}`);

  // ── Files for programs ──
  console.log('\nPrograms');
  const folder = (await api(alice, 'POST', '/api/fs', { name: `code-${RUN_ID}`, type: 'DIRECTORY' })).json.data.node;
  const sub = (await api(alice, 'POST', '/api/fs', { name: 'lib', type: 'DIRECTORY', parentId: folder.id })).json.data.node;
  await make(alice, 'main.py', { parentId: folder.id, content: 'import lib.x' });
  await make(alice, 'x.py', { parentId: sub.id, content: 'y = 1' });
  await make(alice, 'notes.bdoc', { parentId: folder.id, content: '', mimeType: DOC_MIME });
  const gone = await make(alice, 'gone.txt', { parentId: folder.id, content: 'x' });
  await api(alice, 'DELETE', `/api/fs/${gone.id}`);
  const files = await api(alice, 'GET', `/api/fs/files?folderId=${folder.id}`);
  check('a program gets the text files of its folder', files.status === 200 &&
    JSON.stringify(files.json.data.files.map((f) => [f.path, f.content])) === JSON.stringify([['main.py', 'import lib.x'], ['lib/x.py', 'y = 1']]) &&
    files.json.data.folders[0].path === 'lib' && !files.json.data.truncated, files.text.slice(0, 300));
  check('but not of folders it has no access to', (await api(bob, 'GET', `/api/fs/files?folderId=${folder.id}`)).status === 403);
  await share(folder.id, bob.id, 'VIEWER');
  const bobs = await api(bob, 'GET', `/api/fs/files?folderId=${folder.id}`);
  check('a shared folder works, without the path of its owner', bobs.status === 200 && bobs.json.data.path === `/code-${RUN_ID}`, bobs.json?.data?.path);
  check('signed-out requests and wrong ids are refused',
    (await api(null, 'GET', '/api/fs/files')).status === 401 && (await api(alice, 'GET', '/api/fs/files?folderId=x')).status === 400);
  const [runner, preview] = await Promise.all(['run', 'preview'].map((p) => api(null, 'GET', `/sandbox/${p}.html`)));
  const csp = (res) => res.headers.get('content-security-policy') ?? '';
  check('programs run without the session or the network', runner.status === 200 && csp(runner).startsWith('sandbox allow-scripts;') &&
    csp(runner).includes('connect-src https://cdn.jsdelivr.net/pyodide/;') && !csp(runner).includes('allow-same-origin'), csp(runner));
  check('previews have an origin of their own', preview.status === 200 && csp(preview).startsWith('sandbox ') && !csp(preview).includes('allow-same-origin'), csp(preview));

  // ── Guests ──
  console.log('\nGuests');
  await clearAuthLimits(redis);
  const startGuest = async () => {
    const res = await api(null, 'POST', '/api/auth/guest');
    const token = tokenFrom(res);
    if (!token) return { res };
    const guest = { token, id: res.json.data.user.id, name: res.json.data.user.username, email: res.json.data.user.email, res };
    users.push(guest);
    return guest;
  };
  const guest = await startGuest();
  check('a guest desktop starts without an account', guest.res.status === 201 && !!guest.token, guest.res.text.slice(0, 200));
  const me = (await api(guest, 'GET', '/api/auth/me')).json.data.user;
  const hours = (new Date(me.guestUntil) - Date.now()) / 3600_000;
  check('it ends after a day', hours > 23.9 && hours <= 24, hours);
  const found = (await api(guest, 'GET', '/api/fs?q=.')).json.data.nodes.map((n) => n.name).sort();
  check('it has files to try', ['Start here.bdoc', 'clock.html', 'guess.py'].every((n) => found.includes(n)), found.join());
  const form = new FormData();
  form.append('file', new File(['x'], 'x.txt'));
  const uploaded = await fetch(`${BASE}/api/fs/upload`, { method: 'POST', body: form, headers: { Cookie: `__bos_session=${guest.token}`, Origin: BASE } });
  check('guests cannot browse the web, upload or contact people',
    (await api(guest, 'GET', '/api/proxy?url=https%3A%2F%2Fexample.com')).status === 403 && uploaded.status === 403 &&
    (await api(guest, 'POST', '/api/social/friends', { username: alice.name })).status === 403);
  check('nor be contacted', (await api(alice, 'POST', '/api/social/friends', { username: guest.name })).status === 404);
  check('nobody can sign in as a guest', (await api(null, 'POST', '/api/auth/login', { email: guest.email, password: '!' })).status !== 200);

  await make(guest, 'mine.txt', { content: 'keep me' });
  const big = (n, kb) => api(guest, 'POST', '/api/fs', { name: `big-${n}.txt`, type: 'FILE', content: 'x'.repeat(kb * 1024) });
  check('files of a guest can be up to 1 MB', (await big(0, 1100)).status === 413);
  const filling = [];
  for (let i = 1; i <= 4; i++) filling.push((await big(i, 900)).status);
  check('and 3 MB together', filling.join() === '201,201,201,413', filling.join());
  const full = await api(guest, 'PATCH', `/api/fs/${(await api(guest, 'GET', '/api/fs?q=mine.txt')).json.data.nodes[0].id}`, { content: 'y'.repeat(600 * 1024) });
  check('also when a file grows', full.status === 413 && /full/.test(full.json.error), full.text.slice(0, 150));
  const wanted = { email: `kept_${RUN_ID}@e2e.test`, username: `kept_${RUN_ID}`, displayName: 'Kept', password: `Kept-${RUN_ID}-pass1` };
  const taken = await api(guest, 'POST', '/api/auth/guest/keep', { ...wanted, username: alice.name });
  check('a name that is taken is refused', taken.status === 400 && /taken/.test(taken.json.error), taken.text);
  check('a weak form is refused', (await api(guest, 'POST', '/api/auth/guest/keep', { ...wanted, password: 'short' })).status === 400);
  const kept = await api(guest, 'POST', '/api/auth/guest/keep', wanted);
  const keptMe = (await api(guest, 'GET', '/api/auth/me')).json?.data?.user;
  check('keeping the desktop makes it a normal account', kept.status === 200 && keptMe?.username === wanted.username && keptMe.guestUntil === null, `${kept.status} ${JSON.stringify(keptMe)}`);
  check('with everything on it', (await api(guest, 'GET', '/api/fs?q=mine.txt')).json.data.nodes.length === 1);
  check('that can add friends', (await api(guest, 'POST', '/api/social/friends', { username: alice.name })).status === 201);
  check('and sign in', (await api(null, 'POST', '/api/auth/login', { email: wanted.email, password: wanted.password })).status === 200);
  check('normal accounts cannot be turned into another one', (await api(alice, 'POST', '/api/auth/guest/keep', { ...wanted, username: 'x_y_z' })).status === 400);

  // Times are UTC in the database, whatever time zone it is set to
  const isNow = (time) => Math.abs(Date.now() - Date.parse(time)) < 60_000;
  const timed = await make(alice, `timed-${RUN_ID}.txt`, { content: 'x' });
  await api(alice, 'POST', `/api/fs/${timed.id}/copy`, { newParentId: null });
  const times = (await api(alice, 'GET', `/api/fs?q=timed-${RUN_ID}`)).json.data.nodes;
  check('new files and copies have the right time', times.length === 2 && times.every((n) => isNow(n.createdAt) && isNow(n.updatedAt)), JSON.stringify(times.map((n) => n.updatedAt)));

  // ── Deleting an account ──
  // (the guest is a normal account by now)
  console.log('\nDeleting an account');
  await clearAuthLimits(redis);
  {
    const group = await prisma.groupChat.create({ data: { name: `g-${RUN_ID}`, ownerId: guest.id, members: { create: [{ userId: guest.id }, { userId: alice.id }] } } });
    const lonely = await prisma.groupChat.create({ data: { name: `l-${RUN_ID}`, ownerId: guest.id, members: { create: [{ userId: guest.id }] } } });
    await prisma.message.create({ data: { groupId: group.id, senderId: alice.id, content: 'still here' } });
    const lent = await make(guest, 'lent.txt', { content: 'shared' });
    await prisma.fsPermission.create({ data: { nodeId: lent.id, userId: alice.id, level: 'EDITOR' } });
    const aliceFiles = await prisma.fsNode.count({ where: { ownerId: alice.id } });
    const second = await api(null, 'POST', '/api/auth/login', { email: wanted.email, password: wanted.password });
    const otherDevice = { ...guest, token: tokenFrom(second) };
    const watching = await connect(alice);

    check('needs someone signed in', (await api(null, 'DELETE', '/api/auth/me', { password: wanted.password })).status === 401);
    const noPassword = await api(guest, 'DELETE', '/api/auth/me', {});
    const wrong = await api(guest, 'DELETE', '/api/auth/me', { password: 'not-it-at-all' });
    check('needs the right password', noPassword.status === 400 && wrong.status === 400 && /password/i.test(wrong.json.error) && (await prisma.user.count({ where: { id: guest.id } })) === 1, `${noPassword.status} ${wrong.status}`);
    const gone = await api(guest, 'DELETE', '/api/auth/me', { password: wanted.password });
    check('deletes the account with its files', gone.status === 200 && (await prisma.user.count({ where: { id: guest.id } })) === 0 && (await prisma.fsNode.count({ where: { ownerId: guest.id } })) === 0, gone.text);
    check('signs out every device', (await api(guest, 'GET', '/api/auth/me')).status === 401 && (await api(otherDevice, 'GET', '/api/auth/me')).status === 401);
    check('and nobody can sign in to it', (await api(null, 'POST', '/api/auth/login', { email: wanted.email, password: wanted.password })).status === 401);
    const groupNow = await prisma.groupChat.findUnique({ where: { id: group.id }, include: { members: true, messages: true } });
    check('its groups go to another member, with their messages', groupNow?.ownerId === alice.id && groupNow.members.length === 1 && groupNow.messages.length === 1, JSON.stringify(groupNow));
    check('a group with nobody left is deleted', (await prisma.groupChat.count({ where: { id: lonely.id } })) === 0);
    const lost = await api(alice, 'GET', `/api/fs/${lent.id}`);
    check('files it shared are gone for others', [403, 404].includes(lost.status), lost.status); // nobody learns whether it exists
    check('who are told at once', await until(() => got(watching, 'fs:shares_changed').length > 0));
    check('nobody else loses anything', (await prisma.fsNode.count({ where: { ownerId: alice.id } })) === aliceFiles);
    await prisma.groupChat.deleteMany({ where: { id: group.id } });
    const quitting = await startGuest();
    check('a guest needs no password', (await api(quitting, 'DELETE', '/api/auth/me')).status === 200 && (await prisma.user.count({ where: { id: quitting.id } })) === 0);
  }

  const leaving = await startGuest();
  const leftFile = await make(leaving, 'left.txt', { content: 'x' });
  await api(leaving, 'POST', '/api/auth/logout');
  check('signing out deletes a guest', (await prisma.user.count({ where: { id: leaving.id } })) === 0 && (await prisma.fsNode.count({ where: { id: leftFile.id } })) === 0);

  const late = await startGuest();
  await prisma.user.update({ where: { id: late.id }, data: { guestUntil: new Date(Date.now() - 1000) } });
  await redis.del(`session:${late.token}`);
  check('an expired guest is signed out', (await api(late, 'GET', '/api/auth/me')).status === 401);
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(process.cwd(), 'node_modules/tsx/dist/cli.mjs'), '--conditions', 'react-server', path.join(__dirname, 'purge-guests.ts')]);
  check('the clean-up deletes them, and nobody else',
    (await prisma.user.count({ where: { id: late.id } })) === 0 && (await prisma.fsNode.count({ where: { ownerId: late.id } })) === 0 &&
    (await prisma.user.count({ where: { id: { in: [alice.id, bob.id, carol.id] } } })) === 3, stdout.slice(-200));

  const [limitKey] = await redis.keys('rate_limit:auth:guest:*');
  await redis.set(limitKey, '10', 'KEEPTTL');
  const limited = await startGuest();
  check('one address cannot start guests without end', limited.res.status === 429 && (await redis.ttl(limitKey)) > 80_000, limited.res.status);
  await clearAuthLimits(redis);
};
