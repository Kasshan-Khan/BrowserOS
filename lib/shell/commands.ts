import { format } from 'date-fns';
import { globToRegExp } from './parse';
import { baseName, normalizePath, parentPath, ShellError, type Context, type Place, type ShellHost } from './shell';
import type { ShellNode } from './drive';

interface CommandInfo {
  usage: string;
  help: string;
  run(context: Context): Promise<number | void> | number | void;
}

/** Splits "-la -n 5 name" into options and the rest. Options in `withValue` take the next word. */
function options(args: string[], allowed: string, withValue = ''): { has: (o: string) => boolean; value: (o: string) => string | undefined; rest: string[] } {
  const found = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') return { has: (o) => found.has(o), value: (o) => found.get(o), rest: [...rest, ...args.slice(i + 1)] };
    if (!/^-[a-zA-Z0-9]/.test(arg)) {
      rest.push(arg);
      continue;
    }
    if (withValue.includes('n') && /^-\d+$/.test(arg)) { // head -5
      found.set('n', arg.slice(1));
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const o = arg[j];
      if (withValue.includes(o)) {
        const value = arg.slice(j + 1) || args[++i];
        if (value === undefined) throw new ShellError(`-${o} needs a value`);
        found.set(o, value);
        break;
      }
      if (!allowed.includes(o)) throw new ShellError(`unknown option -${o}`);
      found.set(o, '');
    }
  }
  return { has: (o) => found.has(o), value: (o) => found.get(o), rest };
}

function need(args: string[], count: number, usage: string): void {
  if (args.length < count) throw new ShellError(`usage: ${usage}`);
}

/** The lines of a text; the end of the last line does not start another one. */
function toLines(text: string): string[] {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}
const fromLines = (lines: string[]) => (lines.length > 0 ? `${lines.join('\n')}\n` : '');

/** The named files, or the input when there are none. */
async function readInputs({ shell, stdin }: Context, files: string[]): Promise<Array<{ name: string; text: string }>> {
  if (files.length === 0) {
    if (stdin === null) throw new ShellError('name a file, or pipe something into it');
    return [{ name: '', text: stdin }];
  }
  const inputs = [];
  for (const name of files) inputs.push({ name, text: name === '-' ? stdin ?? '' : await shell.read(name) });
  return inputs;
}

/** Continues with the other names when one fails, like the real commands. */
async function each(context: Context, command: string, names: string[], action: (name: string) => Promise<void>): Promise<number> {
  let code = 0;
  for (const name of names) {
    if (context.signal.aborted) return 130;
    try {
      await action(name);
    } catch (err) {
      context.err(`${command}: ${(err as Error).message}\n`);
      code = 1;
    }
  }
  return code;
}

const label = (node: ShellNode, captured?: boolean) => (node.type === 'DIRECTORY' && !captured ? `\x1b[34m${node.name}/\x1b[0m` : node.name);

async function walk(context: Context, place: Place, name: string, visit: (path: string, node: ShellNode | null, depth: number, isLast: boolean[]) => void, depth = 0, isLast: boolean[] = []): Promise<void> {
  visit(name, place.node, depth, isLast);
  if (!place.isFolder || depth > 50 || context.signal.aborted) return;
  const children = await context.shell.list(place.node?.id ?? null);
  for (const [i, node] of children.entries()) {
    await walk(context, { path: '', node, isFolder: node.type === 'DIRECTORY' }, `${name.replace(/\/$/, '')}/${node.name}`, visit, depth + 1, [...isLast, i === children.length - 1]);
  }
}

/** Where a copy or move ends up: into the folder when the target is one, else under the target's name. */
async function target({ shell }: Context, source: ShellNode, to: string, isMany: boolean): Promise<{ folderId: string | null; name: string; replaces: ShellNode | null }> {
  const place = await shell.find(to);
  if (place?.isFolder) {
    const children = await shell.list(place.node?.id ?? null);
    return { folderId: place.node?.id ?? null, name: source.name, replaces: children.find((n) => n.name === source.name) ?? null };
  }
  if (isMany) throw new ShellError(`${to}: Not a directory`);
  const full = normalizePath(shell.cwd, to);
  const folder = await shell.getFolder(parentPath(full));
  return { folderId: folder.node?.id ?? null, name: baseName(full), replaces: place?.node ?? null };
}

async function makeRoom(source: ShellNode, replaces: ShellNode | null, context: Context): Promise<void> {
  if (!replaces) return;
  if (replaces.id === source.id) throw new ShellError(`${source.name}: is the same file`);
  if (replaces.type === 'DIRECTORY' || source.type === 'DIRECTORY') throw new ShellError(`${replaces.name}: already exists`);
  await context.shell.drive.remove(replaces.id); // kept in the Trash
  context.shell.forget();
}

function program(language: 'python' | 'javascript'): CommandInfo['run'] {
  const command = language === 'python' ? 'python' : 'node';
  const flag = language === 'python' ? '-c' : '-e';
  return async ({ shell, args, stdin, signal, out, err }) => {
    const here = await shell.getFolder('.');
    if (args[0] === flag) {
      if (!args[1]) throw new ShellError(`${flag} needs code`);
      return shell.host.runProgram({ language, folderId: here.node?.id ?? null, entry: language === 'python' ? '<string>.py' : '[eval].js', code: args[1], args: args.slice(2), stdin }, { out, err }, signal);
    }
    if (!args[0]) throw new ShellError(`name a program, like ${command} ${language === 'python' ? 'main.py' : 'main.js'}, or use ${flag} "code"`);
    const file = await shell.getFile(args[0]);
    const path = normalizePath(shell.cwd, args[0]);
    const base = here.path === '/' ? '/' : `${here.path}/`;
    // A program somewhere else runs in its own folder
    const inside = path.startsWith(base);
    return shell.host.runProgram({
      language,
      folderId: inside ? here.node?.id ?? null : file.parentId,
      entry: inside ? path.slice(base.length) : file.name,
      args: args.slice(1),
      stdin,
    }, { out, err }, signal);
  };
}

const python: CommandInfo = { usage: 'python <file> [words]', help: 'Run a Python program (or -c "code")', run: program('python') };
const node: CommandInfo = { usage: 'node <file> [words]', help: 'Run a JavaScript or TypeScript program (or -e "code")', run: program('javascript') };

export const COMMANDS: Record<string, CommandInfo> = {
  help: {
    usage: 'help', help: 'Show the commands',
    run: ({ out }) => {
      out('Commands:\n');
      for (const [name, info] of Object.entries(COMMANDS)) {
        if (name === 'python3' || name === 'js') continue;
        out(`  ${info.usage.padEnd(30)} ${info.help}\n`);
      }
      out('\nJoin commands with | && || and ;  Save output with > or >>  Read a file with <\n');
      out('Use * and ? in names, Tab to complete them, and Ctrl+C to stop a program.\n');
    },
  },
  pwd: { usage: 'pwd', help: 'Print the current folder', run: ({ shell, out }) => out(`${shell.cwd}\n`) },
  ls: {
    usage: 'ls [-l] [path]', help: 'List a folder',
    run: async (context) => {
      const { shell, out } = context;
      const { has, rest } = options(context.args, 'la1h');
      const names = rest.length > 0 ? rest : ['.'];
      return each(context, 'ls', names, async (name) => {
        const place = await shell.get(name);
        const nodes = place.isFolder ? await shell.list(place.node?.id ?? null) : [place.node!];
        if (names.length > 1 && place.isFolder) out(`${name}:\n`);
        if (has('l')) {
          const width = Math.max(0, ...nodes.map((n) => String(n.size).length));
          for (const n of nodes) out(`${n.type === 'DIRECTORY' ? 'd' : '-'}  ${String(n.size).padStart(width)}  ${format(new Date(n.updatedAt), 'yyyy-MM-dd HH:mm')}  ${label(n, context.captured)}\n`);
        } else if (has('1') || context.captured) for (const n of nodes) out(`${n.name}\n`);
        else if (nodes.length > 0) out(`${nodes.map((n) => label(n)).join('  ')}\n`);
      });
    },
  },
  cd: {
    usage: 'cd [folder]', help: 'Go to a folder',
    run: async ({ shell, args }) => { shell.cwd = (await shell.getFolder(args[0] ?? '/home')).path; },
  },
  mkdir: {
    usage: 'mkdir [-p] <folder>', help: 'Create a folder',
    run: async (context) => {
      const { shell } = context;
      const { has, rest } = options(context.args, 'p');
      need(rest, 1, 'mkdir [-p] <folder>');
      return each(context, 'mkdir', rest, async (name) => {
        const full = normalizePath(shell.cwd, name);
        if (!has('p')) {
          if (await shell.find(name)) throw new ShellError(`${name}: already exists`);
          const parent = await shell.getFolder(parentPath(full));
          await shell.drive.create(parent.node?.id ?? null, baseName(full), 'DIRECTORY');
        } else {
          let path = '';
          let parentId: string | null = null;
          for (const part of full.split('/').filter(Boolean)) {
            path += `/${part}`;
            const place = await shell.find(path);
            if (place && !place.isFolder) throw new ShellError(`${path}: Not a directory`);
            parentId = place ? place.node!.id : (await shell.drive.create(parentId, part, 'DIRECTORY')).id;
            if (!place) shell.forget();
          }
        }
        shell.forget();
      });
    },
  },
  touch: {
    usage: 'touch <file>', help: 'Create an empty file',
    run: async (context) => {
      need(context.args, 1, 'touch <file>');
      return each(context, 'touch', context.args, async (name) => {
        if (!(await context.shell.find(name))) await context.shell.write(name, '');
      });
    },
  },
  cat: {
    usage: 'cat <file>', help: 'Print a file',
    run: async (context) => {
      const { rest } = options(context.args, 'n');
      if (rest.length === 0) {
        context.out((await readInputs(context, []))[0].text);
        return;
      }
      return each(context, 'cat', rest, async (name) => {
        const text = await context.shell.read(name);
        context.out(text && !text.endsWith('\n') ? `${text}\n` : text);
      });
    },
  },
  cp: {
    usage: 'cp [-r] <from> <to>', help: 'Copy files',
    run: async (context) => {
      const { has, rest } = options(context.args, 'rR');
      need(rest, 2, 'cp [-r] <from> <to>');
      const to = rest.pop()!;
      return each(context, 'cp', rest, async (name) => {
        const { node: source } = await context.shell.get(name);
        if (!source) throw new ShellError('cannot copy the top level');
        if (source.type === 'DIRECTORY' && !has('r') && !has('R')) throw new ShellError(`${name}: is a directory (use cp -r)`);
        const { folderId, name: newName, replaces } = await target(context, source, to, rest.length > 1);
        await makeRoom(source, replaces, context);
        await context.shell.drive.copy(source.id, folderId, newName);
        context.shell.forget();
      });
    },
  },
  mv: {
    usage: 'mv <from> <to>', help: 'Move or rename files',
    run: async (context) => {
      const { rest } = options(context.args, 'f');
      need(rest, 2, 'mv <from> <to>');
      const to = rest.pop()!;
      return each(context, 'mv', rest, async (name) => {
        const { node: source } = await context.shell.get(name);
        if (!source) throw new ShellError('cannot move the top level');
        const { folderId, name: newName, replaces } = await target(context, source, to, rest.length > 1);
        await makeRoom(source, replaces, context);
        if (folderId !== source.parentId) await context.shell.drive.move(source.id, folderId);
        if (newName !== source.name) await context.shell.drive.rename(source.id, newName);
        context.shell.forget();
      });
    },
  },
  rm: {
    usage: 'rm [-r] <file>', help: 'Move files to the Trash',
    run: async (context) => {
      const { has, rest } = options(context.args, 'rRf');
      need(rest, 1, 'rm [-r] <file>');
      return each(context, 'rm', rest, async (name) => {
        const place = await context.shell.find(name);
        if (!place && has('f')) return;
        if (!place) throw new ShellError(`${name}: No such file or directory`);
        if (!place.node) throw new ShellError('cannot delete the top level');
        if (place.isFolder && !has('r') && !has('R')) throw new ShellError(`${name}: is a directory (use rm -r)`);
        await context.shell.drive.remove(place.node.id);
        context.shell.forget();
      });
    },
  },
  echo: {
    usage: 'echo [words]', help: 'Print words',
    run: ({ args, out }) => {
      const quiet = args[0] === '-n';
      out((quiet ? args.slice(1) : args).join(' ') + (quiet ? '' : '\n'));
    },
  },
  grep: {
    usage: 'grep [-invcr] <text> [file]', help: 'Find lines that contain a text',
    run: async (context) => {
      const { shell, out } = context;
      const { has, rest } = options(context.args, 'invcrlE');
      need(rest, 1, 'grep [-invcr] <text> [file]');
      let pattern: RegExp;
      try {
        pattern = new RegExp(rest[0], has('i') ? 'i' : '');
      } catch {
        throw new ShellError(`${rest[0]}: not a valid pattern`);
      }
      let inputs: Array<{ name: string; text: string }> = [];
      if (has('r')) {
        const files: Array<[string, ShellNode]> = [];
        for (const name of rest.length > 1 ? rest.slice(1) : ['.']) {
          await walk(context, await shell.get(name), name, (path, n) => { if (n?.type === 'FILE' && !n.storageKey) files.push([path, n]); });
        }
        for (const [name, n] of files.slice(0, 200)) {
          if (context.signal.aborted) return 130;
          inputs.push({ name, text: await shell.drive.read(n).catch(() => '') });
        }
      } else inputs = await readInputs(context, rest.slice(1));

      const showNames = inputs.length > 1 || has('r');
      let matches = 0;
      for (const { name, text } of inputs) {
        const found = toLines(text).map((line, i) => ({ line, i })).filter(({ line }) => pattern.test(line) !== has('v'));
        matches += found.length;
        const prefix = showNames ? `${name}:` : '';
        if (has('c')) out(`${prefix}${found.length}\n`);
        else if (has('l')) { if (found.length > 0) out(`${name}\n`); }
        else for (const { line, i } of found) out(`${prefix}${has('n') ? `${i + 1}:` : ''}${line}\n`);
      }
      return matches > 0 ? 0 : 1;
    },
  },
  find: {
    usage: 'find [folder] [-name <text>]', help: 'Find files by name, like "*.txt"',
    run: async (context) => {
      const at = context.args.indexOf('-name');
      const pattern = at >= 0 ? context.args[at + 1] : undefined;
      if (at >= 0 && !pattern) throw new ShellError('-name needs a text');
      const matcher = pattern ? globToRegExp(pattern) : null;
      const start = at === 0 || context.args.length === 0 ? '.' : context.args[0];
      await walk(context, await context.shell.get(start), start, (path, n) => {
        if (!matcher || matcher.test(n?.name ?? start)) context.out(`${path}\n`);
      });
    },
  },
  tree: {
    usage: 'tree [folder]', help: 'Show a folder and everything in it',
    run: async (context) => {
      const start = context.args[0] ?? '.';
      let folders = 0, files = 0;
      await walk(context, await context.shell.getFolder(start), start, (_path, n, depth, isLast) => {
        if (depth === 0) return context.out(`${start}\n`);
        if (n!.type === 'DIRECTORY') folders++; else files++;
        context.out(`${isLast.slice(0, -1).map((last) => (last ? '    ' : '│   ')).join('')}${isLast[isLast.length - 1] ? '└── ' : '├── '}${label(n!, context.captured)}\n`);
      });
      context.out(`\n${folders} ${folders === 1 ? 'folder' : 'folders'}, ${files} ${files === 1 ? 'file' : 'files'}\n`);
    },
  },
  head: {
    usage: 'head [-n 10] [file]', help: 'Print the first lines',
    run: async (context) => {
      const { value, rest } = options(context.args, '', 'n');
      for (const { text } of await readInputs(context, rest)) context.out(fromLines(toLines(text).slice(0, Number(value('n') ?? 10) || 0)));
    },
  },
  tail: {
    usage: 'tail [-n 10] [file]', help: 'Print the last lines',
    run: async (context) => {
      const { value, rest } = options(context.args, '', 'n');
      const count = Number(value('n') ?? 10) || 0;
      for (const { text } of await readInputs(context, rest)) context.out(count > 0 ? fromLines(toLines(text).slice(-count)) : '');
    },
  },
  wc: {
    usage: 'wc [-lwc] [file]', help: 'Count lines, words and characters',
    run: async (context) => {
      const { has, rest } = options(context.args, 'lwc');
      const all = !has('l') && !has('w') && !has('c');
      for (const { name, text } of await readInputs(context, rest)) {
        const counts = [
          ...(all || has('l') ? [toLines(text).length] : []),
          ...(all || has('w') ? [text.split(/\s+/).filter(Boolean).length] : []),
          ...(all || has('c') ? [[...text].length] : []),
        ];
        context.out(`${counts.join(' ')}${name ? ` ${name}` : ''}\n`);
      }
    },
  },
  sort: {
    usage: 'sort [-rnu] [file]', help: 'Sort lines (-n: as numbers)',
    run: async (context) => {
      const { has, rest } = options(context.args, 'rnu');
      let lines = (await readInputs(context, rest)).flatMap(({ text }) => toLines(text));
      lines.sort(has('n') ? (a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0) : (a, b) => a.localeCompare(b));
      if (has('r')) lines.reverse();
      if (has('u')) lines = [...new Set(lines)];
      context.out(fromLines(lines));
    },
  },
  uniq: {
    usage: 'uniq [-c] [file]', help: 'Leave out repeated lines (-c: count them)',
    run: async (context) => {
      const { has, rest } = options(context.args, 'c');
      const groups: Array<{ line: string; count: number }> = [];
      for (const { text } of await readInputs(context, rest)) {
        for (const line of toLines(text)) {
          const last = groups[groups.length - 1];
          if (last?.line === line) last.count++;
          else groups.push({ line, count: 1 });
        }
      }
      context.out(fromLines(groups.map((g) => (has('c') ? `${String(g.count).padStart(4)} ${g.line}` : g.line))));
    },
  },
  python,
  python3: python,
  node,
  js: node,
  open: {
    usage: 'open <file>', help: 'Open a file or folder in its app',
    run: async ({ shell, args }) => {
      need(args, 1, 'open <file>');
      const { node: found } = await shell.get(args[0]);
      if (!found) throw new ShellError('use File Explorer for the top level');
      shell.host.open(found);
    },
  },
  history: {
    usage: 'history', help: 'Show the commands you used',
    run: ({ shell, out }) => shell.history.forEach((line, i) => out(`${String(i + 1).padStart(4)}  ${line}\n`)),
  },
  date: { usage: 'date', help: 'Show the date and time', run: ({ out }) => out(`${format(new Date(), 'EEE d MMM yyyy HH:mm:ss')}\n`) },
  whoami: { usage: 'whoami', help: 'Show your user name', run: ({ shell, out }) => out(`${shell.host.user}\n`) },
  clear: { usage: 'clear', help: 'Clear the screen', run: ({ shell }) => shell.host.clear() },
  exit: { usage: 'exit', help: 'Close the Terminal', run: ({ shell }) => shell.host.close() },
};
