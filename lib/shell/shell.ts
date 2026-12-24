import { globToRegExp, parse, ShellSyntaxError, type Command, type Word } from './parse';
import { COMMANDS } from './commands';
import type { Drive, ShellNode } from './drive';

// Runs command lines. It knows nothing about the page it is shown on: what it
// needs from there is the ShellHost.

export interface ProgramRequest {
  language: 'python' | 'javascript';
  /** The folder it runs in; null is the top level */
  folderId: string | null;
  /** The program, inside that folder */
  entry: string;
  /** The code, for python -c */
  code?: string;
  args: string[];
  /** Piped input; null: it can ask the user */
  stdin: string | null;
}

export interface Output {
  out(text: string): void;
  err(text: string): void;
  /** Goes to another command or a file: no colors, one name per line */
  captured?: boolean;
}

export interface ShellHost {
  user: string;
  clear(): void;
  open(node: ShellNode): void;
  close(): void;
  runProgram(request: ProgramRequest, output: Output, signal: AbortSignal): Promise<number>;
}

export interface Context extends Output {
  shell: Shell;
  args: string[];
  /** Piped or redirected input, or null */
  stdin: string | null;
  signal: AbortSignal;
}

/** What a path leads to; the top level has no node. */
export interface Place {
  path: string;
  node: ShellNode | null;
  isFolder: boolean;
}

/** An expected problem, shown as "command: message". */
export class ShellError extends Error {}

export function normalizePath(cwd: string, path: string): string {
  const parts = path.startsWith('/') ? [] : cwd.split('/').filter(Boolean);
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export const parentPath = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export class Shell {
  history: string[] = [];
  status = 0;
  private lists = new Map<string | null, Promise<ShellNode[]>>();

  constructor(readonly drive: Drive, readonly host: ShellHost, public cwd = '/home') {}

  // ─── Files ────────────────────────────────────────────────────────────────

  /** A folder's contents, folders first; kept until something changes or the command line is done. */
  list(folderId: string | null): Promise<ShellNode[]> {
    let nodes = this.lists.get(folderId);
    if (!nodes) {
      nodes = this.drive.list(folderId);
      this.lists.set(folderId, nodes);
    }
    return nodes;
  }

  /** Call after changing files. */
  forget(): void {
    this.lists.clear();
  }

  async find(path: string): Promise<Place | null> {
    const full = normalizePath(this.cwd, path);
    let node = null as ShellNode | null;
    for (const name of full.split('/').filter(Boolean)) {
      if (node && node.type !== 'DIRECTORY') return null;
      node = (await this.list(node?.id ?? null)).find((n) => n.name === name) ?? null;
      if (!node) return null;
    }
    return { path: full, node, isFolder: !node || node.type === 'DIRECTORY' };
  }

  async get(path: string): Promise<Place> {
    const place = await this.find(path);
    if (!place) throw new ShellError(`${path}: No such file or directory`);
    return place;
  }

  async getFolder(path: string): Promise<Place> {
    const place = await this.get(path);
    if (!place.isFolder) throw new ShellError(`${path}: Not a directory`);
    return place;
  }

  async getFile(path: string): Promise<ShellNode> {
    const place = await this.get(path);
    if (place.isFolder) throw new ShellError(`${path}: Is a directory`);
    return place.node!;
  }

  async read(path: string): Promise<string> {
    const node = await this.getFile(path);
    try {
      return await this.drive.read(node);
    } catch (err) {
      throw new ShellError(`${path}: ${(err as Error).message}`);
    }
  }

  async write(path: string, content: string, append = false): Promise<void> {
    const existing = await this.find(path);
    if (existing?.isFolder) throw new ShellError(`${path}: Is a directory`);
    if (existing?.node) {
      await this.drive.write(existing.node.id, append ? (await this.drive.read(existing.node)) + content : content);
    } else {
      const full = normalizePath(this.cwd, path);
      const folder = await this.getFolder(parentPath(full));
      await this.drive.create(folder.node?.id ?? null, baseName(full), 'FILE', content);
    }
    this.forget();
  }

  // ─── Running ──────────────────────────────────────────────────────────────

  async run(line: string, output: Output, signal: AbortSignal): Promise<number> {
    this.forget();
    if (line.trim()) this.history.push(line.trim());
    let pipelines;
    try {
      pipelines = parse(line);
    } catch (err) {
      if (!(err instanceof ShellSyntaxError)) throw err;
      output.err(`syntax error: ${err.message}\n`);
      return (this.status = 2);
    }
    for (const { commands, when } of pipelines) {
      if (signal.aborted) return (this.status = 130);
      if ((when === 'success' && this.status !== 0) || (when === 'failure' && this.status === 0)) continue;
      let stdin: string | null = null;
      for (let i = 0; i < commands.length; i++) {
        const piped: string[] = [];
        const isLast = i === commands.length - 1;
        this.status = await this.runCommand(commands[i], stdin, isLast ? output : { ...output, captured: true, out: (text) => { piped.push(text); } }, signal);
        stdin = piped.join('');
      }
    }
    return this.status;
  }

  private async runCommand(command: Command, stdin: string | null, output: Output, signal: AbortSignal): Promise<number> {
    const err = (text: string) => output.err(text);
    let name = command.words[0].text;
    try {
      const args = (await Promise.all(command.words.slice(1).map((word) => this.expand(word)))).flat();
      if (command.input) stdin = await this.read(command.input.text);
      const written: string[] = [];
      const { output: target } = command;
      const context: Context = {
        shell: this, args, stdin, signal, err, captured: !!target || output.captured,
        out: target ? (text) => { written.push(text); } : (text) => output.out(text),
      };

      // ./program.py runs it, like a file that is marked as a program
      let run = Object.hasOwn(COMMANDS, name) ? COMMANDS[name].run : undefined;
      if (!run && name.includes('/') && /\.(py|[mc]?js|ts)$/.test(name)) {
        args.unshift(name);
        name = name.endsWith('.py') ? 'python' : 'node';
        run = COMMANDS[name].run;
      }
      if (!run) {
        err(`${name}: command not found. Type "help" for the commands.\n`);
        return 127;
      }
      if (target) await this.getFolder(parentPath(normalizePath(this.cwd, target.file.text))); // before anything runs
      const code = (await run(context)) ?? 0;
      if (target) await this.write(target.file.text, written.join(''), target.append);
      return signal.aborted ? 130 : code;
    } catch (error) {
      if (signal.aborted) return 130;
      err(`${name}: ${(error as Error).message}\n`);
      return 1;
    }
  }

  /** The files a pattern like *.txt matches; the pattern itself when there are none. */
  private async expand(word: Word): Promise<string[]> {
    if (!word.glob) return [word.text];
    const absolute = word.text.startsWith('/');
    let found: Array<{ path: string; node: ShellNode | null }> = [
      { path: '', node: absolute ? null : (await this.find('.'))?.node ?? null },
    ];
    for (const part of word.text.split('/').filter(Boolean)) {
      const next: typeof found = [];
      const pattern = /[*?]/.test(part) ? globToRegExp(part) : null;
      for (const { path, node } of found) {
        if (node && node.type !== 'DIRECTORY') continue;
        for (const child of await this.list(node?.id ?? null)) {
          if (pattern ? pattern.test(child.name) && (part[0] === '.' || child.name[0] !== '.') : child.name === part) {
            next.push({ path: path ? `${path}/${child.name}` : (absolute ? '/' : '') + child.name, node: child });
          }
        }
      }
      found = next;
    }
    return found.length > 0 ? found.map((f) => f.path).sort() : [word.text];
  }

  // ─── Completion ───────────────────────────────────────────────────────────

  /** What the last word of the line can be completed to: the text to put there, and the choices to show. */
  async complete(line: string): Promise<{ line: string; choices: string[] }> {
    this.forget();
    const start = Math.max(...[' ', '|', ';', '&', '<', '>'].map((c) => line.lastIndexOf(c, line.length - 1))) + 1;
    const typed = line.slice(start);
    const isCommand = /(^|[|;&])\s*$/.test(line.slice(0, start)) && !typed.includes('/');
    let names: string[];
    let folder = '';
    if (isCommand) names = Object.keys(COMMANDS);
    else {
      folder = typed.slice(0, typed.lastIndexOf('/') + 1);
      const place = await this.find(folder.replace(/^~(?=\/)/, '/home') || '.').catch(() => null);
      if (!place?.isFolder) return { line, choices: [] };
      names = (await this.list(place.node?.id ?? null)).map((n) => (n.type === 'DIRECTORY' ? `${n.name}/` : n.name));
    }
    const beginning = typed.slice(folder.length);
    const choices = names.filter((n) => n.startsWith(beginning)).sort();
    if (choices.length === 0) return { line, choices };
    let common = choices[0];
    for (const choice of choices) while (!choice.startsWith(common)) common = common.slice(0, -1);
    const done = choices.length === 1 && !common.endsWith('/');
    return { line: line.slice(0, start) + folder + common.replace(/[\s'"|&;<>\\*?]/g, '\\$&') + (done ? ' ' : ''), choices };
  }
}
