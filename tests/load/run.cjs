// Load test: how many people can use one BrowserOS server at the same time?
// Guide and recorded results: tests/load/README.md
//
//   npm run test:load help
//
// Starts its own copy of the built app and adds simulated users in steps, until
// a step is too slow or fails. Saves a report, then deletes its users. Only runs
// against localhost: it would overload a live site.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { monitorEventLoopDelay } = require('perf_hooks');

// ─── Settings ────────────────────────────────────────────────────────────────

const TESTS = {
  full: { steps: [250, 500, 750, 1000, 1250, 1500, 1750, 2000], seconds: 15, arrivals: 20, idle: false, about: 'find the limit (3 to 5 minutes)' },
  quick: { steps: [50, 150, 300], seconds: 10, arrivals: 20, idle: false, about: 'a first look (about 1 minute)' },
  rush: { steps: [100, 500], seconds: 10, arrivals: 50, idle: false, about: '50 people arrive every second' },
  idle: { steps: [1000, 3000], seconds: 10, arrivals: 100, idle: true, about: 'open connections only, nobody does anything' },
};
const LIMITS = { p95Ms: 1000, errorRate: 0.01, freeMemoryMb: 400 };
const PORT = Number(process.env.LOAD_PORT || 3100);
const BASE = `http://localhost:${PORT}`;
const THINK_MS = [5000, 15000];
const EMAIL_DOMAIN = '@load.test';
const RESULTS = path.join(__dirname, 'results');

const HELP = `Usage: npm run test:load [test] [setting=value ...]

Tests
${Object.entries(TESTS).map(([name, test]) => `  ${name.padEnd(8)}${test.about}${name === 'full' ? ', used if you name none' : ''}`).join('\n')}

Settings
  users=600      go up to 600 users, in four steps
  seconds=30     measure each step for 30 seconds
  arrivals=10    10 people arrive per second between steps
  "note=..."     a remark to keep in the report

  report=file.json   only write the summary of a saved report again

Needs a built app (npm run build), and Postgres and Redis on this computer.
Reports are saved in tests/load/results. Guide: tests/load/README.md`;

/** Reads "quick users=600". Plain words, because PowerShell drops the "--" that npm needs before flags. */
function readSettings(args) {
  const settings = { test: 'full', ...TESTS.full };
  for (const arg of args) {
    if (TESTS[arg]) Object.assign(settings, { test: arg }, TESTS[arg]);
  }
  for (const arg of args) {
    if (TESTS[arg]) continue;
    if (arg.startsWith('note=')) { settings.note = arg.slice(5); continue; }
    if (arg.startsWith('report=')) { settings.report = arg.slice(7); continue; }
    const [name, value] = arg.split('=');
    const number = Number(value);
    if (!['users', 'seconds', 'arrivals'].includes(name) || !Number.isInteger(number) || number < 1) {
      const asked = /^(--?)?h(elp)?$/.test(arg);
      console.log(asked ? HELP : `Unknown setting "${arg}"\n\n${HELP}`);
      process.exit(asked ? 0 : 2);
    }
    if (name === 'users') settings.steps = [...new Set([0.25, 0.5, 0.75, 1].map((part) => Math.max(1, Math.round(number * part))))];
    else settings[name] = number;
  }
  delete settings.about;
  return settings;
}
const settings = readSettings(process.argv.slice(2));

process.env.NODE_ENV = 'production';
require('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });
const { io } = require('socket.io-client');
const Redis = require('ioredis');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({ log: [] });
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost', { lazyConnect: true, retryStrategy: () => null });
redis.on('error', () => { /* reported by checkSetup, or by the call that fails */ });

class SetupError extends Error {}

/** Fails early, saying what to do. */
async function checkSetup() {
  for (const name of ['DATABASE_URL', 'REDIS_URL']) {
    let host = '';
    try { host = new URL(process.env[name]).hostname; } catch { /* not set */ }
    if (!host) throw new SetupError(`${name} is not set. Copy .env.example to .env first.`);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) throw new SetupError(`${name} is not on this computer. The load test only runs against local services.`);
  }
  if (!fs.existsSync('.next/BUILD_ID')) throw new SetupError('The app is not built. Run: npm run build');
  await redis.connect().catch(() => { throw new SetupError('Redis is not reachable with the REDIS_URL in .env. To start it: docker compose up -d'); });
  await prisma.$queryRaw`SELECT 1`.catch(() => { throw new SetupError('Postgres is not reachable with the DATABASE_URL in .env. To start it: docker compose up -d'); });
  await prisma.fsNode.findFirst().catch(() => { throw new SetupError('The database is not set up. Run: npx prisma migrate deploy'); });
  if (await fetch(BASE).then(() => true, () => false)) throw new SetupError(`Port ${PORT} is in use. Close what is running there, or set LOAD_PORT.`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const percentile = (list, p) => (list.length ? Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))]) : null);
// macOS counts memory it could free at once as used, so the guard would stop the test for no reason
const freeMb = () => (process.platform === 'darwin' ? Infinity : Math.round(os.freemem() / 2 ** 20));
const git = (...args) => { try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

// ─── Users ───────────────────────────────────────────────────────────────────

/** Written straight to the database: signing up hashes passwords, which is slow on purpose. */
async function createUsers(count) {
  const run = crypto.randomBytes(3).toString('hex');
  const users = Array.from({ length: count }, (_, i) => ({ i, id: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex'), name: `load_${run}_${i}`, files: [] }));
  const inBatches = async (model, rows) => { for (let i = 0; i < rows.length; i += 2000) await model.createMany({ data: rows.slice(i, i + 2000) }); };

  await inBatches(prisma.user, users.map((u) => ({ id: u.id, email: u.name + EMAIL_DOMAIN, username: u.name, displayName: u.name, passwordHash: '!' })));
  await inBatches(prisma.session, users.map((u) => ({ userId: u.id, token: u.token, expiresAt: new Date(Date.now() + 86400_000) })));
  const folders = [];
  const files = [];
  for (const u of users) {
    u.home = crypto.randomUUID();
    folders.push({ id: u.home, name: 'home', type: 'DIRECTORY', ownerId: u.id, path: '/home' });
    for (let f = 0; f < 10; f++) {
      const id = crypto.randomUUID();
      u.files.push(id);
      files.push({ id, name: `notes-${f}.txt`, type: 'FILE', parentId: u.home, ownerId: u.id, path: `/home/notes-${f}.txt`, mimeType: 'text/plain', content: 'Some notes. '.repeat(150), size: 1800 });
    }
  }
  await inBatches(prisma.fsNode, folders);
  await inBatches(prisma.fsNode, files);
  // Six friends each: the three before and the three after
  await inBatches(prisma.friendship, users.flatMap((u) => [1, 2, 3].filter((d) => u.i + d < count).map((d) => ({ userId: u.id, friendId: users[u.i + d].id, status: 'ACCEPTED' }))));
  return users;
}

async function deleteUsers() {
  const where = { email: { endsWith: EMAIL_DOMAIN } };
  const users = await prisma.user.findMany({ where, select: { id: true, sessions: { select: { token: true } } } });
  for (let i = 0; i < users.length; i += 1000) {
    const batch = users.slice(i, i + 1000);
    const ids = batch.map((u) => u.id);
    const keys = batch.flatMap((u) => [`user_sessions:${u.id}`, ...u.sessions.flatMap((s) => [`session:${s.token}`, `session_touch:${s.token}`, `session_check:${s.token}`])]);
    await redis.del(...keys);
    await redis.srem('online_users', ...ids);
    await prisma.message.deleteMany({ where: { senderId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await prisma.fsNode.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  return users.length;
}

// ─── Server ──────────────────────────────────────────────────────────────────

let server;

async function startServer() {
  const child = spawn(process.execPath, ['--conditions', 'react-server', '--require', path.join(__dirname, 'monitor.cjs'), '--import', 'tsx', 'server.ts'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  server = { child, samples: [], stderr: '' };
  child.on('message', (s) => server.samples.push({ ...s, online }));
  child.stderr.on('data', (d) => { server.stderr = (server.stderr + d).slice(-4000); });
  child.on('exit', (code) => { server.exited = code ?? 'killed'; });
  for (let i = 0; i < 60; i++) {
    if (server.exited !== undefined) throw new Error(`The server stopped (${server.exited})\n${server.stderr}`);
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await sleep(500);
  }
  throw new Error(`The server did not start\n${server.stderr}`);
}

// ─── Simulated people ────────────────────────────────────────────────────────

let running = true;
let online = 0; // open connections
let actions = []; // { kind, ms, ok } since the last reset
let deliveries = []; // ms from sending a message to its arrival at the friend
let problems = {};
const note = (what) => { if (running) problems[what] = (problems[what] || 0) + 1; };

async function request(user, kind, method, url, body) {
  const start = performance.now();
  let status;
  try {
    const res = await fetch(BASE + url, {
      method,
      headers: { Cookie: `__bos_session=${user.token}`, ...(method === 'GET' ? {} : { Origin: BASE }), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    await res.arrayBuffer();
    status = res.status;
  } catch (err) {
    status = err.name === 'TimeoutError' ? 'no answer in 15 s' : (err.cause?.code || err.message);
  }
  const ok = status >= 200 && status < 300;
  if (!ok) note(`${kind}: ${status}`);
  actions.push({ kind, ms: performance.now() - start, ok });
}

const ACTIONS = [ // share of all actions in %, and what it does
  [35, (u) => request(u, 'list folder', 'GET', `/api/fs?parentId=${u.home}`)],
  [20, (u) => request(u, 'open file', 'GET', `/api/fs/${pick(u.files)}`)],
  [20, (u) => request(u, 'save file', 'PATCH', `/api/fs/${pick(u.files)}`, { content: 'Changed notes. '.repeat(120) })],
  [5, (u) => request(u, 'search', 'GET', '/api/search?q=notes')],
  [20, (u) => request(u, 'send message', 'POST', '/api/social/messages', { receiverId: u.friend.id, content: `sent ${performance.now()}` })],
];
function randomAction() {
  let r = Math.random() * 100;
  return ACTIONS.find(([share]) => (r -= share) < 0)?.[1] ?? ACTIONS[0][1];
}

async function arrive(user) {
  if (!settings.idle) {
    await Promise.all([
      request(user, 'open desktop', 'GET', '/desktop'),
      request(user, 'open desktop', 'GET', '/api/auth/me'),
      request(user, 'open desktop', 'GET', '/api/desktop/layout'),
    ]);
  }
  const start = performance.now();
  const socket = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 15_000, extraHeaders: { Cookie: `__bos_session=${user.token}`, Origin: BASE } });
  user.socket = socket;
  socket.on('connect', () => online++);
  socket.on('disconnect', (reason) => { online--; note(`disconnected: ${reason}`); });
  socket.on('messenger:message_received', ({ message }) => {
    if (message.receiverId === user.id) deliveries.push(performance.now() - Number(message.content.slice(5)));
  });
  await new Promise((resolve) => {
    const done = (ok, why) => { if (!ok) note(`connect: ${why}`); actions.push({ kind: 'connect', ms: performance.now() - start, ok }); resolve(); };
    socket.once('ready', () => done(true));
    socket.once('connect_error', (err) => done(false, err.message));
  });
}

async function live(user) {
  await arrive(user);
  if (settings.idle) return;
  await sleep(Math.random() * THINK_MS[1]);
  while (running) {
    await randomAction()(user);
    await sleep(THINK_MS[0] + Math.random() * (THINK_MS[1] - THINK_MS[0]));
  }
}

// ─── Test ────────────────────────────────────────────────────────────────────

/** Share of one processor core used between two times, in %. */
function cpuPercent(from, to) {
  const seen = server.samples.filter((s) => s.at >= from && s.at <= to);
  const [a, b] = [seen[0], seen.at(-1)];
  return b && b.at > a.at ? Math.round((100 * (b.cpuMs - a.cpuMs)) / (b.at - a.at)) : null;
}

const p95ByAction = (list) => Object.fromEntries([...new Set(list.map((a) => a.kind))].sort().map((kind) => [kind, percentile(list.filter((a) => a.kind === kind).map((a) => a.ms), 0.95)]));

async function runStep(users, arrived, target, ownLag) {
  // People arrive
  actions = [];
  problems = {};
  let stop = null;
  const arrivedFrom = Date.now();
  let here = arrived;
  for (; here < target && !stop; here++) {
    live(users[here]);
    await sleep(1000 / settings.arrivals);
    if (freeMb() < LIMITS.freeMemoryMb) stop = `the computer has less than ${LIMITS.freeMemoryMb} MB of memory free`;
  }
  for (let i = 0; i < 40 && actions.filter((a) => a.kind === 'connect').length < here - arrived; i++) await sleep(500);
  const arrivals = actions;
  const arrivingCpuPercent = cpuPercent(arrivedFrom, Date.now());
  await sleep(1500);

  // Everyone is there: measure
  actions = [];
  deliveries = [];
  ownLag.reset();
  const from = Date.now();
  await sleep(settings.seconds * 1000);
  const to = Date.now();
  const times = actions.map((a) => a.ms);
  const cpu = cpuPercent(from, to);
  const step = {
    users: target,
    online,
    actionsPerSecond: +(actions.length / settings.seconds).toFixed(1),
    p50Ms: percentile(times, 0.5),
    p95Ms: percentile(times, 0.95),
    p99Ms: percentile(times, 0.99),
    messageP95Ms: percentile(deliveries, 0.95),
    failed: actions.filter((a) => !a.ok).length,
    failedArriving: arrivals.filter((a) => !a.ok).length,
    cpuPercent: cpu,
    cpuMsPerAction: actions.length ? +((cpu * 10 * settings.seconds) / actions.length).toFixed(1) : null,
    arrivingCpuPercent,
    serverMb: Math.round(server.samples.at(-1).rssMb),
    testerLagMs: Math.round(ownLag.percentile(99) / 1e6),
    p95MsByAction: { ...p95ByAction(arrivals.filter((a) => ['open desktop', 'connect'].includes(a.kind))), ...p95ByAction(actions) },
    problems,
  };

  const failedShare = (step.failed + step.failedArriving) / Math.max(1, actions.length + arrivals.length);
  if (server.exited !== undefined) stop = `the server stopped (${server.exited})`;
  else if (failedShare > LIMITS.errorRate) stop = `${(failedShare * 100).toFixed(1)}% of actions failed (limit ${LIMITS.errorRate * 100}%)`;
  else if (step.p95Ms > LIMITS.p95Ms) stop = `95% of actions took up to ${step.p95Ms} ms (limit ${LIMITS.p95Ms} ms)`;
  else if (online < target * 0.99) stop ??= `only ${online} of ${target} stayed connected`;
  step.passed = !stop;
  if (stop) step.stoppedBecause = stop;
  return { step, here };
}

// ─── Report ──────────────────────────────────────────────────────────────────

const COLUMNS = [
  ['Users online', (s) => s.online],
  ['Actions per second', (s) => s.actionsPerSecond],
  ['Half faster than', (s) => `${s.p50Ms} ms`],
  ['95% faster than', (s) => `${s.p95Ms} ms`],
  ['Messages arrive within (95%)', (s) => `${s.messageP95Ms} ms`],
  ['Opening the desktop (95%)', (s) => `${(s.p95MsByAction['open desktop'] / 1000).toFixed(1)} s`],
  ['Failed', (s) => s.failed + s.failedArriving],
  ['CPU (100% = one core)', (s) => `${s.cpuPercent}%`],
  ['Server memory', (s) => `${s.serverMb} MB`],
  ['Result', (s) => (s.passed ? 'passed' : '**too much**')],
];

function markdown(report) {
  const columns = COLUMNS.filter(([name]) => !report.settings.idle || !/Actions|faster|Messages|Opening/.test(name));
  const row = (cells) => `| ${cells.join(' | ')} |`;
  const { machine: m, app, settings: s } = report;
  const list = (object) => Object.entries(object).map(([k, v]) => `${k} ${v}`).join(', ');
  return [
    `# Load test: ${s.test}`, '',
    report.verdict, '',
    row(columns.map(([name]) => name)), row(columns.map(() => '---:')),
    ...report.steps.map((step) => row(columns.map(([, value]) => value(step)))), '',
    ...report.steps.filter((step) => Object.keys(step.problems).length).map((step) => `- Problems on the way to ${step.users} users: ${list(step.problems)}`),
    ...(s.idle ? [] : [`- 95% faster than (ms), by action, at ${report.steps.at(-1).online} users: ${list(report.steps.at(-1).p95MsByAction)}`]),
    `- Settings: ${s.arrivals} arrivals per second, each step measured for ${s.seconds} seconds${s.idle ? ', connections only' : ''}`,
    `- Computer: ${m.cpu}, ${m.threads} threads, ${m.memoryGb} GB memory, ${m.os}, Node.js ${m.node}`,
    `- App: commit ${app.commit ?? 'unknown'}${app.changed ? ' with uncommitted changes' : ''}, build ${app.build}`,
    `- Run: ${report.startedAt} to ${report.finishedAt}`,
    ...(s.note ? [`- Note: ${s.note}`] : []),
    ...(report.warning ? [`- Warning: ${report.warning}`] : []), '',
  ].join('\n');
}

function save(report) {
  fs.mkdirSync(RESULTS, { recursive: true });
  const file = path.join(RESULTS, `${report.startedAt.slice(0, 19).replace(/:/g, '-')}-${report.settings.test}`);
  // One line per second in the timeline, so the file stays readable
  const json = JSON.stringify({ ...report, timeline: undefined }, null, 2).replace(/\n}$/, `,\n  "timeline": [\n${report.timeline.map((t) => `    ${JSON.stringify(t)}`).join(',\n')}\n  ]\n}\n`);
  fs.writeFileSync(`${file}.json`, json);
  fs.writeFileSync(`${file}.md`, markdown(report));
  return path.relative(process.cwd(), file);
}

async function main() {
  if (settings.report) {
    const file = settings.report.replace(/\.json$/, '.md');
    fs.writeFileSync(file, markdown(JSON.parse(fs.readFileSync(settings.report, 'utf8'))));
    return console.log(`Written: ${file}`);
  }
  await checkSetup();
  const max = Math.max(...settings.steps);
  console.log(`Test "${settings.test}": ${settings.steps.join(', ')} users. Preparing ${max} test users...`);
  await deleteUsers(); // left over from a stopped run
  const users = await createUsers(max);
  users.forEach((u) => { u.friend = users[u.i ^ 1] ?? users[u.i - 1] ?? u; });
  await startServer();
  await sleep(2000);
  const startedAt = new Date();
  const ownLag = monitorEventLoopDelay({ resolution: 10 });
  ownLag.enable();

  const steps = [];
  let arrived = 0;
  for (const target of settings.steps) {
    console.log(`${target} users: arriving, then measuring for ${settings.seconds} seconds...`);
    const { step, here } = await runStep(users, arrived, target, ownLag);
    arrived = here;
    steps.push(step);
    console.log(settings.idle
      ? `  ${step.online} connected, ${step.failedArriving} failed, CPU ${step.cpuPercent}%, ${step.serverMb} MB`
      : `  95% of actions faster than ${step.p95Ms} ms, ${step.failed + step.failedArriving} failed, CPU ${step.cpuPercent}%, ${step.serverMb} MB`);
    if (!step.passed) break;
  }

  const best = steps.filter((s) => s.passed).at(-1);
  const last = steps.at(-1);
  const what = settings.idle ? 'open connections' : 'active users';
  const verdict = [
    best ? `**${best.users.toLocaleString('en')} ${what}** worked.` : 'No step passed.',
    last.passed ? 'The limit was not reached.' : `${last.users.toLocaleString('en')} was too much: ${last.stoppedBecause}.`,
  ].join(' ');
  const lag = Math.max(...steps.map((s) => s.testerLagMs));
  const report = {
    verdict,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    settings,
    limits: LIMITS,
    machine: { cpu: os.cpus()[0].model.trim(), threads: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30), os: `${os.type().replace('_NT', '')} ${os.release()}`, node: process.version },
    app: {
      commit: git('rev-parse', '--short', 'HEAD'),
      changed: !!git('status', '--porcelain', '--', 'app', 'components', 'hooks', 'lib', 'prisma', 'registry', 'store', 'middleware.ts', 'next.config.ts', 'server.ts', 'package-lock.json'),
      build: fs.readFileSync('.next/BUILD_ID', 'utf8').trim(),
    },
    ...(lag > 100 ? { warning: `the test itself was slow (up to ${lag} ms), so the real times are better than these` } : {}),
    steps,
    timelineColumns: ['second', 'online', 'CPU %', 'server MB', 'event loop delay ms'],
    timeline: server.samples.slice(1).map((s, i) => {
      const before = server.samples[i];
      return [Math.round((s.at - startedAt) / 1000), s.online, Math.round((100 * (s.cpuMs - before.cpuMs)) / (s.at - before.at)), Math.round(s.rssMb), Math.round(s.lagMs)];
    }),
  };
  const file = save(report);
  console.log(`\n${verdict.replace(/\*\*/g, '')}${report.warning ? `\nWarning: ${report.warning}` : ''}\nReport: ${file}.md (every number: ${file}.json)`);
  if (!best) process.exitCode = 1;
}

let cleaned;
/** Stops the server and deletes the test users, also after Ctrl+C. */
const cleanUp = () => (cleaned ??= (async () => {
  running = false;
  server?.child.kill();
  if (redis.status === 'ready') {
    await deleteUsers().then((n) => n && console.log(`Deleted ${n} test users`), (err) => {
      console.error(`Clean-up failed, the next run repeats it: ${err.message}`);
      process.exitCode = 1;
    });
  }
  await prisma.$disconnect();
  process.exit();
})());

process.once('SIGINT', () => { console.log('\nStopping...'); process.exitCode = 130; cleanUp(); });
main()
  .catch((err) => {
    if (cleaned) return;
    console.error(err instanceof SetupError ? err.message : err);
    process.exitCode = 1;
  })
  .finally(cleanUp);
