import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { compile, compileAll } from '../lib/run/javascript';
import { languageOf, PYTHON_URL } from '../lib/run/program';
import { mountPoint, saveResults, type Project } from '../lib/run/project';
import { Screen } from '../lib/run/screen';

const root = path.join(__dirname, '..');
const worker = new vm.Script(readFileSync(path.join(root, 'public/sandbox/worker.js'), 'utf8'), { filename: 'worker.js' });

/** Runs a JavaScript program with the real worker script, outside of a browser. */
function runJs(files: Record<string, string>, { args = [], stdin, typed = [] }: { args?: string[]; stdin?: string; typed?: string[] } = {}) {
  return new Promise<{ out: string; err: string; code: number; files: Record<string, string>; deleted: string[] }>((resolve) => {
    const listeners: Record<string, (e: any) => void> = {};
    let out = '', err = '';
    const intervals: NodeJS.Timeout[] = [];
    const self: any = {
      setTimeout, clearTimeout,
      setInterval: (fn: () => void, ms: number) => { const id = setInterval(fn, ms); intervals.push(id); return id; }, performance, TextDecoder, TextEncoder, Blob, URL, queueMicrotask, console: {},
      addEventListener: (type: string, fn: (e: any) => void) => { listeners[type] = fn; },
      postMessage: (m: any) => {
        if (m.type === 'output') { if (m.stream === 'out') out += m.text; else err += m.text; }
        if (m.type === 'input') setTimeout(() => listeners.message({ data: { type: 'input', text: typed.shift() ?? null } }), 1);
        if (m.type !== 'exit') return;
        intervals.forEach(clearInterval); // in the browser the whole worker goes away
        resolve({ out, err, code: m.code, files: { ...m.files }, deleted: [...m.deleted] });
      },
    };
    self.self = self;
    worker.runInNewContext(self);
    listeners.message({ data: { type: 'run', language: 'javascript', entry: Object.keys(files)[0], cwd: '/home/app', args, files, stdin, compiled: compileAll(files) } });
  });
}

test('JavaScript programs print, use modules and end when their timers are done', async () => {
  const result = await runJs({
    'main.js': `import { double } from './lib/math.js';
import data from './data.json';
import fs from 'node:fs';
console.log('sum', double(data.n), [1, 'two', { three: 3 }], new Map([['a', 1]]), null, undefined);
console.log('%s is %d', 'x', '42');
setTimeout(() => { console.log('later'); fs.writeFileSync('out/result.txt', 'done'); }, 20);
fs.mkdirSync('out');
console.error('problem');`,
    'lib/math.js': 'export const double = (n) => n * 2;',
    'data.json': '{ "n": 21 }',
  });
  assert.equal(result.out, "sum 42 [ 1, \"two\", { three: 3 } ] Map(1) { \"a\" => 1 } null undefined\nx is 42\nlater\n");
  assert.equal(result.err, 'problem\n');
  assert.equal(result.code, 0);
  assert.deepEqual(result.files, { 'out/result.txt': 'done' });
});

test('programs read typed and piped input', async () => {
  const asks = { 'main.js': `const a = await prompt('Name? '); const b = await prompt('Age? '); console.log(a, b);` };
  assert.equal((await runJs(asks, { typed: ['Kim', '30'] })).out, 'Name? Age? Kim 30\n');
  assert.equal((await runJs(asks, { stdin: 'Ann\n' })).out, 'Name? Age? Ann null\n');
  const reads = { 'main.js': `const rl = require('readline').createInterface({ input: process.stdin }); let n = 0; rl.on('line', (l) => console.log(++n, l));` };
  assert.equal((await runJs(reads, { stdin: 'x\ny\n' })).out, '1 x\n2 y\n');
});

test('errors name the file and line, and set the exit code', async () => {
  const thrown = await runJs({ 'main.js': `require('./other');\n`, 'other.js': '\n\nthrow new TypeError("bad");\n' });
  assert.equal(thrown.code, 1);
  assert.match(thrown.err, /Uncaught TypeError: bad\n.*\/home\/app\/other\.js:3:7/);
  assert.match((await runJs({ 'main.js': 'const a = 1;\nconst = 2;' })).err, /SyntaxError: main\.js.*\(2:7\)/);
  assert.match((await runJs({ 'main.js': `require('express')` })).err, /Cannot find module 'express'/);
  assert.equal((await runJs({ 'main.js': 'setTimeout(() => process.exit(4), 1); setInterval(() => {}, 5);' })).code, 4);
  assert.equal((await runJs({ 'main.js': 'Promise.reject(new Error("no")).catch(() => { process.exitCode = 2; })' })).code, 2);
});

test('programs only change their own copy of the files', async () => {
  const result = await runJs({
    'main.js': `const fs = require('fs');
fs.appendFileSync('log.txt', 'two');
fs.unlinkSync('old.txt');
console.log(fs.readdirSync('.').join(), fs.existsSync('old.txt'), fs.statSync('log.txt').size);
try { fs.readFileSync('nothing.txt'); } catch (e) { console.log(e.code); }`,
    'log.txt': 'one', 'old.txt': 'x',
  });
  assert.equal(result.out, 'log.txt,main.js false 6\nENOENT\n');
  assert.deepEqual(result.files, { 'log.txt': 'onetwo' });
  assert.deepEqual(result.deleted, ['old.txt']);
});

test('TypeScript and imports keep their line numbers; plain scripts are left alone', () => {
  const ts = compile('a.ts', 'interface A { b: string }\nconst x: number = 1;\nexport default x;');
  assert.ok('code' in ts);
  assert.equal(ts.code.split('\n').length, 3);
  assert.ok(!ts.code.includes(': number'));
  assert.deepEqual(compile('a.js', 'x = 5;'), { code: 'x = 5;' });
  assert.deepEqual([languageOf('a.PY'), languageOf('b.mjs'), languageOf('c.ts'), languageOf('d.txt')], ['python', 'javascript', 'javascript', null]);
});

test('results with unsafe names are refused, and nothing is deleted', async () => {
  const project: Project = { folderId: 'f1', cwd: '/home', files: [{ id: 'n1', path: 'a.txt', content: 'a' }], folders: [], truncated: false };
  const requests: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    requests.push(`${init.method} ${url} ${init.body}`);
    return Response.json({ data: { node: { id: 'new' } } });
  }) as typeof fetch;
  try {
    const messages = await saveResults(project, {
      code: 0, stopped: false, skipped: [], deleted: ['a.txt'],
      files: { 'a.txt': 'b', '../x.txt': 'x', 'sub/new.txt': 'n', '/abs': 'x', 'c/./d': 'x' },
    });
    assert.deepEqual(messages.map((m) => m.split(':')[0]), ['../x.txt', '/abs', 'c/./d', 'Programs cannot delete your files, so these were kept']);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(requests, [
    'PATCH /api/fs/n1 {"content":"b"}',
    'POST /api/fs {"name":"sub","type":"DIRECTORY","parentId":"f1"}',
    'POST /api/fs {"name":"new.txt","type":"FILE","parentId":"new","content":"n","mimeType":"text/plain"}',
  ]);
  assert.deepEqual([mountPoint('/home/Code'), mountPoint('/'), mountPoint('/lib')], ['/home/Code', '/files', '/files/lib']);
});

test('the screen understands colors, progress bars and cut-off sequences', async () => {
  const screen = new Screen();
  screen.write('a\x1b[3');
  screen.write('1mred\x1b[0m b\r\n10%\r20%\r');
  screen.write('done\nlast');
  assert.equal(screen.text, 'ared b\ndone\nlast');
  await new Promise((r) => setTimeout(r, 50));
  const [first] = screen.getLines();
  assert.deepEqual(first.segments.map((s) => [s.text, s.color]), [['a', undefined], ['red', '#f38ba8'], [' b', undefined]]);
  screen.writeLine('new', 'info');
  assert.equal(screen.text, 'ared b\ndone\nlast\nnew\n');
  for (let i = 0; i < 5000; i++) screen.write(`${i}\n`);
  assert.ok(String(screen.text).split('\n').length < 3500);
});

test('the Python runtime has the version the tests use', () => {
  const { version } = JSON.parse(readFileSync(path.join(root, 'node_modules/pyodide/package.json'), 'utf8'));
  assert.equal(PYTHON_URL, `https://cdn.jsdelivr.net/pyodide/v${version}/full/`);
});
