// The worker one program runs in. It gets the files of the program's folder,
// runs it, and sends back its output and the files it wrote.
//
// In:  { type: 'run', language, entry, cwd, args, files, stdin, python }
//      { type: 'input', text }  (null: end of input)
// Out: { type: 'output', stream, text } | { type: 'status', text }
//      { type: 'input', prompt } | { type: 'image', png }
//      { type: 'exit', code, files, skipped, deleted }
(() => {
  const post = self.postMessage.bind(self);
  const wait = self.setTimeout.bind(self);

  // ─── Output ───────────────────────────────────────────────────────────────
  // Sent at once, but in larger pieces when there is a lot of it: a program that
  // prints in an endless loop must not flood the page.
  const BURST = 300, PER_SECOND = 100, PIECE = 64 * 1024;
  let allowance = BURST, lastRefill = performance.now(), waiting = [], waitingSize = 0;

  function flush() {
    if (waiting.length === 0) return;
    const pieces = waiting;
    waiting = [];
    waitingSize = 0;
    for (const { stream, text } of pieces) post({ type: 'output', stream, text });
  }

  function output(stream, text) {
    if (!text) return;
    const now = performance.now();
    allowance = Math.min(BURST, allowance + ((now - lastRefill) / 1000) * PER_SECOND);
    lastRefill = now;
    const last = waiting[waiting.length - 1];
    if (last && last.stream === stream) last.text += text;
    else waiting.push({ stream, text });
    waitingSize += text.length;
    if (waitingSize > 4 * 1024 * 1024) { // nobody can read this much
      waiting = [{ stream: 'err', text: '\n[some output was left out]\n' }];
      waitingSize = 0;
    }
    if (allowance >= 1 || waitingSize > PIECE * 4) {
      allowance -= 1;
      flush();
    } else if (waiting.length === 1) wait(flush, 50);
  }

  // ─── Input ────────────────────────────────────────────────────────────────
  let typed = [];      // lines not read yet
  let ended = false;   // no more input will come
  let reader = null;

  function setPipedInput(text) {
    typed = text.split('\n');
    if (typed[typed.length - 1] === '') typed.pop();
    ended = true;
  }

  /** A line, null at the end of the input, or undefined when it has to be waited for. */
  const nextLine = () => (typed.length > 0 ? typed.shift() : ended ? null : undefined);

  function readLine(prompt = '') {
    flush();
    const line = nextLine();
    if (line !== undefined) return Promise.resolve(line);
    post({ type: 'input', prompt });
    return new Promise((resolve) => { reader = resolve; });
  }

  function onInput(text) {
    if (text === null) ended = true;
    else typed.push(text);
    if (!reader) return;
    const resolve = reader;
    reader = null;
    resolve(nextLine());
  }

  // ─── The end ──────────────────────────────────────────────────────────────
  let finished = false;
  function exit(code, result = {}) {
    if (finished) return;
    finished = true;
    flush();
    post({ type: 'exit', code, files: {}, skipped: [], deleted: [], ...result });
  }

  self.addEventListener('message', (e) => {
    const message = e.data;
    if (message.type === 'input') return onInput(message.text);
    if (message.type !== 'run') return;
    if (typeof message.stdin === 'string') setPipedInput(message.stdin);
    const run = message.language === 'python' ? runPython : runJavaScript;
    run(message).catch((err) => {
      output('err', `${(err && err.message) || err}\n`);
      exit(1);
    });
  });

  // ─── Python ───────────────────────────────────────────────────────────────

  const PYTHON_SETUP = `
import builtins, io, os, runpy, sys, traceback
import _browseros
from pyodide.code import find_imports
from pyodide.ffi import can_run_sync, run_sync

sys.dont_write_bytecode = True

def _input(prompt=""):
    print(prompt, end="", flush=True)
    if _browseros.has_line():
        line = _browseros.next_line()
    else:
        if not can_run_sync():
            raise RuntimeError("This browser cannot pause a Python program to wait for input. Use a current version of Chrome or Edge, or pass the input in the Terminal: echo hello | python program.py")
        line = run_sync(_browseros.read_line())
    if line is None:
        raise EOFError("No more input")
    return line

builtins.input = _input

BACKEND = '''
import io
from matplotlib.backend_bases import Gcf
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas, FigureManagerBase as FigureManager
def show(*args, **kwargs):
    import _browseros
    for manager in Gcf.get_all_fig_managers():
        out = io.BytesIO()
        manager.canvas.figure.savefig(out, format="png", dpi=110)
        _browseros.image(out.getvalue())
    Gcf.destroy_all()
'''
with open("/lib/browseros_plots.py", "w") as f:
    f.write(BACKEND)
sys.path.append("/lib")
os.environ["MPLBACKEND"] = "module://browseros_plots"

def wanted_imports(entry):
    """The names of the modules the program needs that are not files next to it."""
    found, seen, todo = set(), set(), [entry]
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        try:
            with open(path, encoding="utf-8") as f:
                names = find_imports(f.read())
        except Exception:
            continue
        for name in names:
            base = os.path.join(os.path.dirname(entry), name)
            if os.path.exists(base + ".py"):
                todo.append(base + ".py")
            elif os.path.isdir(base):
                todo.extend(os.path.join(base, n) for n in os.listdir(base) if n.endswith(".py"))
            else:
                found.add(name)
    return sorted(found)

def run(entry, args):
    sys.argv = [entry, *args]
    sys.path.insert(0, os.path.dirname(entry))
    code = 0
    try:
        runpy.run_path(entry, run_name="__main__")
    except SystemExit as e:
        if isinstance(e.code, str):
            print(e.code, file=sys.stderr)
            code = 1
        else:
            code = int(e.code or 0)
    except BaseException as e:
        # Leave out the lines about how the program was started
        tb = e.__traceback__
        while tb and (tb.tb_frame.f_code.co_filename in (__file__, "<frozen runpy>") or "runpy" in tb.tb_frame.f_code.co_filename):
            tb = tb.tb_next
        traceback.print_exception(type(e), e, tb)
        code = 1
    sys.stdout.flush()
    sys.stderr.flush()
    return code
`;

  async function runPython({ entry, cwd, args, files, python }) {
    post({ type: 'status', text: 'Starting Python…' });
    self.importScripts(`${python}pyodide.js`);
    const py = await self.loadPyodide({ indexURL: python, env: { HOME: '/home', PYTHONDONTWRITEBYTECODE: '1' } });

    const write = (stream) => {
      const decoder = new TextDecoder();
      return (buffer) => { output(stream, decoder.decode(buffer, { stream: true })); return buffer.length; };
    };
    py.setStdout({ write: write('out'), isatty: true });
    py.setStderr({ write: write('err'), isatty: true });
    py.setStdin({ stdin: () => nextLine() ?? null });

    py.registerJsModule('_browseros', {
      has_line: () => typed.length > 0 || ended,
      next_line: () => nextLine() ?? undefined, // undefined is None in Python
      read_line: () => readLine().then((line) => line ?? undefined),
      image: (bytes) => { const png = bytes.toJs(); flush(); post({ type: 'image', png }); },
    });

    const { FS } = py;
    const makeFolder = (path) => FS.mkdirTree(path);
    makeFolder(cwd);
    for (const [path, content] of Object.entries(files)) {
      const full = join(cwd, path);
      makeFolder(dirname(full));
      FS.writeFile(full, content);
    }
    FS.chdir(cwd);
    const before = new Set(walk(FS, cwd));

    const main = py.globals.get('dict')();
    main.set('__file__', '<start>');
    main.set('__name__', 'browseros');
    py.runPython(PYTHON_SETUP, { globals: main, filename: '<start>' });

    const start = join(cwd, entry);
    const imports = main.get('wanted_imports')(start).toJs();
    if (imports.length > 0) {
      await py.loadPackagesFromImports(imports.map((name) => `import ${name}`).join('\n'), {
        messageCallback: (text) => post({ type: 'status', text }),
        errorCallback: (text) => output('err', `${text}\n`),
      });
    }
    post({ type: 'status', text: '' });

    // With stack switching where the browser has it, so that input() can wait
    const run = main.get('run');
    const code = await run.callPromising(start, py.toPy(args));

    const written = {}, skipped = [], here = new Set(walk(FS, cwd));
    for (const full of here) {
      const path = full.slice(cwd.length + 1);
      if (path.split('/').some((part) => part === '__pycache__')) continue;
      const bytes = FS.readFile(full);
      const text = asText(bytes);
      if (before.has(full) && files[path] === text) continue;
      if (text !== null) written[path] = text;
      else if (bytes.length <= 10 * 1024 * 1024) written[path] = bytes;
      else skipped.push(path);
    }
    const deleted = [...before].filter((full) => !here.has(full)).map((full) => full.slice(cwd.length + 1)).filter((path) => path in files);
    exit(code, { files: written, skipped, deleted });
  }

  function walk(FS, folder) {
    const found = [];
    for (const name of FS.readdir(folder)) {
      if (name === '.' || name === '..') continue;
      const path = `${folder}/${name}`;
      const { mode } = FS.lstat(path);
      if (FS.isDir(mode)) found.push(...walk(FS, path));
      else if (FS.isFile(mode)) found.push(path);
    }
    return found;
  }

  function asText(bytes) {
    if (bytes.includes(0)) return null;
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; }
  }

  // ─── Paths ────────────────────────────────────────────────────────────────

  function normalize(path) {
    const parts = [];
    for (const part of path.split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    return `/${parts.join('/')}`;
  }
  const join = (...parts) => normalize(parts.join('/'));
  const resolve = (...parts) => normalize(parts.reduce((path, part) => (String(part).startsWith('/') ? String(part) : `${path}/${part}`), '/'));
  const dirname = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
  const basename = (path, ext = '') => { const name = path.slice(path.lastIndexOf('/') + 1); return ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name; };
  const extname = (path) => { const name = basename(path); const dot = name.lastIndexOf('.'); return dot > 0 ? name.slice(dot) : ''; };

  // ─── JavaScript ───────────────────────────────────────────────────────────
  // A small part of Node: modules, console, fs for the program's folder, path,
  // readline and process. Import statements and TypeScript were already turned
  // into plain JavaScript by the page (lib/run/javascript.ts).

  function inspect(value, depth = 0, seen = []) {
    if (typeof value === 'string') return depth === 0 ? value : JSON.stringify(value);
    if (typeof value === 'bigint') return `${value}n`;
    if (typeof value === 'function') return `[${/^class\b/.test(Function.prototype.toString.call(value)) ? 'class' : 'Function'}${value.name ? `: ${value.name}` : ' (anonymous)'}]`;
    if (value === null || typeof value !== 'object') return Object.is(value, -0) ? '-0' : String(value);
    if (value instanceof Error) return cleanStack(value) + (value.cause ? `\n  [cause]: ${inspect(value.cause, depth + 1, seen)}` : '');
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
    if (value instanceof RegExp) return String(value);
    if (value instanceof Promise) return 'Promise { … }';
    if (seen.includes(value)) return '[Circular]';
    if (depth > 4) return Array.isArray(value) ? '[Array]' : '[Object]';

    const inner = [...seen, value];
    const show = (v) => inspect(v, depth + 1, inner);
    const limit = (list) => (list.length > 100 ? [...list.slice(0, 100), `… ${list.length - 100} more`] : list);
    let open = '{', close = '}', items;
    if (Array.isArray(value) || ArrayBuffer.isView(value) && !(value instanceof DataView)) {
      [open, close] = [Array.isArray(value) ? '[' : `${value.constructor.name}(${value.length}) [`, ']'];
      items = limit(Array.from(value.length > 100 ? Array.prototype.slice.call(value, 0, 101) : value, show));
      if (value.length > 100) items = [...items.slice(0, 100), `… ${value.length - 100} more`];
    } else if (value instanceof Map) {
      open = `Map(${value.size}) {`;
      items = limit([...value].map(([k, v]) => `${show(k)} => ${show(v)}`));
    } else if (value instanceof Set) {
      open = `Set(${value.size}) {`;
      items = limit([...value].map(show));
    } else {
      const name = Object.getPrototypeOf(value) === null ? '[Object: null prototype]' : value.constructor?.name;
      if (name && name !== 'Object') open = `${name} {`;
      items = limit(Object.keys(value).map((k) => {
        const getter = Object.getOwnPropertyDescriptor(value, k)?.get;
        return `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${getter ? '[Getter]' : show(value[k])}`;
      }));
    }
    if (items.length === 0) return `${open}${close}`;
    const line = items.join(', ');
    if (line.length <= 72 && !line.includes('\n')) return open.endsWith('[') ? `${open} ${line} ${close}` : `${open} ${line} ${close}`;
    const pad = '  '.repeat(depth + 1);
    return `${open}\n${items.map((item) => pad + item).join(',\n')}\n${'  '.repeat(depth)}${close}`;
  }

  function formatLog(args) {
    if (typeof args[0] !== 'string' || !/%[sdifjoO%]/.test(args[0])) return args.map((a) => inspect(a)).join(' ');
    let i = 1;
    const text = args[0].replace(/%([sdifjoO%])/g, (match, kind) => {
      if (kind === '%') return '%';
      if (i >= args.length) return match;
      const arg = args[i++];
      if (kind === 'd') return String(Number(arg));
      if (kind === 'i') return String(parseInt(arg, 10));
      if (kind === 'f') return String(parseFloat(arg));
      if (kind === 'j') return JSON.stringify(arg);
      return kind === 's' ? inspect(arg) : inspect(arg, 1);
    });
    return [text, ...args.slice(i).map((a) => inspect(a))].join(' ');
  }

  /** Only the lines about the program's own files. */
  function cleanStack(error) {
    const head = `${error.name}: ${error.message}`;
    const lines = String(error.stack || '').split('\n').filter((line) => /^\s+at /.test(line) && line.includes('program:///'));
    return [head, ...lines].join('\n').replace(/program:\/\/\//g, '/');
  }

  async function runJavaScript({ entry, cwd, args, files, compiled }) {
    const disk = new Map(Object.entries(files).map(([path, content]) => [join(cwd, path), content]));
    const folders = new Set([cwd]);
    const addFolders = (path) => { for (let dir = dirname(path); dir !== '/'; dir = dirname(dir)) folders.add(dir); };
    for (const path of disk.keys()) addFolders(path);

    const finish = (code) => {
      const written = {}, skipped = [];
      for (const [full, content] of disk) {
        const path = full.startsWith(`${cwd}/`) ? full.slice(cwd.length + 1) : null;
        if (path === null) skipped.push(full);
        else if (files[path] !== content) written[path] = content;
      }
      exit(code, { files: written, skipped, deleted: Object.keys(files).filter((path) => !disk.has(join(cwd, path))) });
    };
    const crash = (error) => {
      if (error === EXIT) return;
      output('err', `${error instanceof Error ? `Uncaught ${inspect(error)}` : `Uncaught ${inspect(error, 1)}`}\n`);
      finish(1);
    };

    // The program is over once its code has run and no timer or question is open
    const EXIT = { exit: true };
    let open = 1;
    const settle = () => {
      open--;
      if (open === 0) wait(() => { if (open === 0) finish(process.exitCode || 0); }, 0);
    };
    const timers = new Set();
    const guard = (fn, args) => { try { const r = fn(...args); if (r && typeof r.then === 'function') r.then(null, crash); } catch (err) { crash(err); } };
    const native = { setTimeout: wait, clearTimeout: self.clearTimeout.bind(self), setInterval: self.setInterval.bind(self) };
    self.setTimeout = (fn, ms, ...rest) => {
      open++;
      const id = native.setTimeout(() => { if (timers.delete(id)) { guard(fn, rest); settle(); } }, ms);
      timers.add(id);
      return id;
    };
    self.setInterval = (fn, ms, ...rest) => {
      open++;
      const id = native.setInterval(() => guard(fn, rest), Math.max(1, ms || 0));
      timers.add(id);
      return id;
    };
    self.clearTimeout = self.clearInterval = (id) => { native.clearTimeout(id); if (timers.delete(id)) settle(); };
    self.setImmediate = (fn, ...rest) => self.setTimeout(fn, 0, ...rest);

    const ask = async (question = '') => {
      output('out', String(question));
      open++;
      const line = await readLine(String(question));
      native.setTimeout(settle, 0);
      return line;
    };
    self.prompt = ask;

    const process = {
      argv: ['node', join(cwd, entry), ...args],
      env: {}, platform: 'browser', pid: 1, version: 'v0.0.0', versions: {}, exitCode: undefined,
      cwd: () => cwd,
      exit: (code) => { finish(code ?? process.exitCode ?? 0); throw EXIT; },
      stdout: { isTTY: true, columns: 80, write: (text) => { output('out', String(text)); return true; } },
      stderr: { isTTY: true, write: (text) => { output('err', String(text)); return true; } },
      nextTick: (fn, ...rest) => queueMicrotask(() => guard(fn, rest)),
      uptime: () => performance.now() / 1000,
      hrtime: Object.assign(() => { const t = performance.now(); return [Math.floor(t / 1000), Math.round((t % 1000) * 1e6)]; }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
      memoryUsage: () => ({ heapUsed: 0, heapTotal: 0, rss: 0 }),
      on: () => process, once: () => process,
    };

    let indent = '';
    const counts = {}, clocks = {};
    const log = (stream) => (...values) => output(stream, `${indent}${formatLog(values).replace(/\n/g, `\n${indent}`)}\n`);
    Object.assign(console, {
      log: log('out'), info: log('out'), debug: log('out'), warn: log('err'), error: log('err'), trace: log('err'),
      dir: (value) => log('out')(inspect(value, 1)),
      assert: (ok, ...values) => { if (!ok) log('err')('Assertion failed', ...values); },
      group: (...values) => { if (values.length) log('out')(...values); indent += '  '; },
      groupEnd: () => { indent = indent.slice(2); },
      count: (label = 'default') => { counts[label] = (counts[label] || 0) + 1; log('out')(`${label}: ${counts[label]}`); },
      time: (label = 'default') => { clocks[label] = performance.now(); },
      timeEnd: (label = 'default') => { log('out')(`${label}: ${(performance.now() - clocks[label]).toFixed(1)}ms`); delete clocks[label]; },
      table: (data) => log('out')(table(data)),
      clear: () => {},
    });

    const fail = (code, action, path) => Object.assign(new Error(`${code}: ${code === 'ENOENT' ? 'no such file or directory' : code === 'EISDIR' ? 'illegal operation on a directory' : 'file already exists'}, ${action} '${path}'`), { code, path });
    const at = (path) => resolve(cwd, String(path instanceof URL ? path.pathname : path));
    const fs = {
      existsSync: (path) => disk.has(at(path)) || folders.has(at(path)),
      readFileSync: (path, options) => {
        const content = disk.get(at(path));
        if (content === undefined) throw fail(folders.has(at(path)) ? 'EISDIR' : 'ENOENT', 'open', path);
        return options ? content : Object.assign(new TextEncoder().encode(content), { toString: () => content });
      },
      writeFileSync: (path, data) => {
        const full = at(path);
        if (folders.has(full)) throw fail('EISDIR', 'open', path);
        if (!folders.has(dirname(full)) && dirname(full) !== '/') throw fail('ENOENT', 'open', path);
        disk.set(full, typeof data === 'string' ? data : ArrayBuffer.isView(data) ? new TextDecoder().decode(data) : String(data));
      },
      appendFileSync: (path, data) => fs.writeFileSync(path, (disk.get(at(path)) ?? '') + data),
      readdirSync: (path = '.') => {
        const dir = at(path);
        if (!folders.has(dir)) throw fail('ENOENT', 'scandir', path);
        return [...new Set([...disk.keys(), ...folders].filter((p) => p !== dir && p.startsWith(dir === '/' ? '/' : `${dir}/`)).map((p) => p.slice(dir === '/' ? 1 : dir.length + 1).split('/')[0]))].sort();
      },
      mkdirSync: (path, options) => {
        const dir = at(path);
        if (folders.has(dir) || disk.has(dir)) { if (options?.recursive && folders.has(dir)) return; throw fail('EEXIST', 'mkdir', path); }
        if (!options?.recursive && !folders.has(dirname(dir))) throw fail('ENOENT', 'mkdir', path);
        folders.add(dir);
        addFolders(dir);
      },
      unlinkSync: (path) => { if (!disk.delete(at(path))) throw fail('ENOENT', 'unlink', path); },
      rmSync: (path, options) => {
        const full = at(path);
        if (disk.delete(full)) return;
        if (!folders.has(full)) { if (options?.force) return; throw fail('ENOENT', 'rm', path); }
        for (const p of [...disk.keys()]) if (p.startsWith(`${full}/`)) disk.delete(p);
        for (const p of [...folders]) if (p === full || p.startsWith(`${full}/`)) folders.delete(p);
      },
      renameSync: (from, to) => { const content = fs.readFileSync(from, 'utf8'); fs.writeFileSync(to, content); disk.delete(at(from)); },
      copyFileSync: (from, to) => fs.writeFileSync(to, fs.readFileSync(from, 'utf8')),
      statSync: (path) => {
        const full = at(path);
        if (!disk.has(full) && !folders.has(full)) throw fail('ENOENT', 'stat', path);
        return { size: new Blob([disk.get(full) ?? '']).size, isFile: () => disk.has(full), isDirectory: () => folders.has(full) };
      },
    };
    fs.promises = {};
    for (const [name, fn] of Object.entries(fs)) {
      if (!name.endsWith('Sync')) continue;
      const short = name.slice(0, -4);
      fs.promises[short] = async (...a) => fn(...a);
      fs[short] = (...a) => { const done = a.pop(); let result, error = null; try { result = fn(...a); } catch (err) { error = err; } self.setTimeout(() => done(error, result), 0); };
    }

    const path = { join: (...p) => { const joined = join(...p); return String(p[0] ?? '').startsWith('/') ? joined : joined.slice(1) || '.'; }, resolve: (...p) => resolve(cwd, ...p), dirname: (p) => (p.includes('/') ? dirname(p) : '.'), basename, extname, normalize, sep: '/', isAbsolute: (p) => p.startsWith('/') };
    path.posix = path;
    const util = { inspect: (value) => inspect(value, 1), format: (...a) => formatLog(a), promisify: (fn) => (...a) => new Promise((ok, no) => fn(...a, (err, value) => (err ? no(err) : ok(value)))) };
    const createInterface = (promises) => () => ({
      question: (question, options, done = options) => (promises ? ask(question) : void ask(question).then((line) => guard(done, [line]))),
      on(event, fn) {
        if (event === 'line') (async () => { for (let line; (line = await ask()) !== null;) guard(fn, [line]); })();
        return this;
      },
      async *[Symbol.asyncIterator]() { for (let line; (line = await ask()) !== null;) yield line; },
      setPrompt() {}, prompt() {}, close() {},
    });
    const assert = Object.assign((ok, message) => { if (!ok) throw new Error(message || 'Assertion failed'); }, {
      equal: (a, b, message) => assert(a == b, message || `${inspect(a, 1)} == ${inspect(b, 1)}`),
      strictEqual: (a, b, message) => assert(Object.is(a, b), message || `Expected ${inspect(b, 1)}, got ${inspect(a, 1)}`),
      deepStrictEqual: (a, b, message) => assert(inspect(a, 1) === inspect(b, 1), message || `Expected ${inspect(b, 1)}, got ${inspect(a, 1)}`),
      throws: (fn, _expected, message) => { try { fn(); } catch { return; } throw new Error(message || 'Missing expected exception'); },
    });
    assert.ok = assert;
    assert.deepEqual = assert.deepStrictEqual;
    const builtIn = {
      fs, path, util, process, assert,
      'fs/promises': fs.promises,
      readline: { createInterface: createInterface(false), promises: { createInterface: createInterface(true) } },
      'readline/promises': { createInterface: createInterface(true) },
      os: { EOL: '\n', platform: () => 'browser', homedir: () => '/home', cpus: () => [], tmpdir: () => '/tmp' },
      'timers/promises': { setTimeout: (ms, value) => new Promise((ok) => self.setTimeout(ok, ms, value)) },
      perf_hooks: { performance },
    };

    const modules = new Map();
    const load = (full, isEntry) => {
      const known = modules.get(full);
      if (known) return known.exports;
      const name = full.slice(cwd.length + 1);
      const source = disk.get(full);
      const module = { exports: {} };
      modules.set(full, module);
      if (extname(full) === '.json') return (module.exports = JSON.parse(source));
      const ready = compiled[name];
      if (ready?.error) throw new SyntaxError(ready.error);
      // On one line with the first line of the program, so line numbers stay right
      const code = `(${isEntry ? 'async ' : ''}function (exports, require, module, __filename, __dirname) {${ready?.code ?? source}\n})\n//# sourceURL=program:///${full.slice(1)}`;
      const result = (0, eval)(code).call(module.exports, module.exports, makeRequire(dirname(full)), module, full, dirname(full));
      return isEntry ? result : module.exports;
    };
    const makeRequire = (from) => (id) => {
      const plain = String(id).replace(/^node:/, '');
      if (!/^[./]/.test(plain)) {
        if (Object.hasOwn(builtIn, plain)) return builtIn[plain];
        throw new Error(`Cannot find module '${id}'. Programs can use their own files and: ${Object.keys(builtIn).join(', ')}`);
      }
      const base = resolve(from, plain);
      const found = [base, `${base}.js`, `${base}.ts`, `${base}.mjs`, `${base}.cjs`, `${base}.json`, base.replace(/\.js$/, '.ts'), `${base}/index.js`, `${base}/index.ts`].find((p) => disk.has(p));
      if (!found) throw new Error(`Cannot find module '${id}'`);
      return load(found, false);
    };

    self.process = process;
    self.global = self;
    self.addEventListener('unhandledrejection', (e) => { e.preventDefault(); crash(e.reason); });
    self.addEventListener('error', (e) => { e.preventDefault(); crash(e.error ?? new Error(e.message)); });
    try {
      await load(join(cwd, entry), true);
    } catch (err) {
      crash(err);
      return;
    }
    settle();
  }

  function table(data) {
    if (data === null || typeof data !== 'object') return inspect(data);
    const rows = Object.entries(data);
    const columns = [...new Set(rows.flatMap(([, row]) => (row && typeof row === 'object' ? Object.keys(row) : [])))];
    const plain = rows.some(([, row]) => !row || typeof row !== 'object');
    const cells = [['(index)', ...columns, ...(plain ? ['Values'] : [])], ...rows.map(([key, row]) => {
      const isRow = row && typeof row === 'object';
      return [key, ...columns.map((c) => (isRow && c in row ? inspect(row[c], 1) : '')), ...(plain ? [isRow ? '' : inspect(row, 1)] : [])];
    })];
    const widths = cells[0].map((_, i) => Math.max(...cells.map((row) => row[i].length)));
    const line = (row) => `│ ${row.map((cell, i) => cell.padEnd(widths[i])).join(' │ ')} │`;
    const rule = (a, b, c) => a + widths.map((w) => '─'.repeat(w + 2)).join(b) + c;
    return [rule('┌', '┬', '┐'), line(cells[0]), rule('├', '┼', '┤'), ...cells.slice(1).map(line), rule('└', '┴', '┘')].join('\n');
  }
})();
