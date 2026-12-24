// Splits a command line into programs, with quotes, pipes, redirects and lists:
//   grep -i "to do" notes.txt | sort > list.txt && cat list.txt

export interface Word {
  text: string;
  /** Has * or ? outside of quotes */
  glob: boolean;
}

export interface Command {
  words: Word[];
  input?: Word;
  output?: { file: Word; append: boolean };
}

export interface Pipeline {
  commands: Command[];
  /** When it runs, given how the one before it ended */
  when: 'always' | 'success' | 'failure';
}

type Token = { word: Word } | { op: string };

export class ShellSyntaxError extends Error {}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let word: Word | null = null;
  const add = (text: string, glob = false) => {
    word ??= { text: '', glob: false };
    word.text += text;
    word.glob ||= glob;
  };
  const end = () => {
    if (word) tokens.push({ word });
    word = null;
  };

  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || c === '"') {
      let text = '';
      for (i++; line[i] !== c; i++) {
        if (i >= line.length) throw new ShellSyntaxError(`missing closing ${c}`);
        if (c === '"' && line[i] === '\\' && '"\\'.includes(line[i + 1])) i++;
        text += line[i];
      }
      add(text);
    } else if (c === '\\' && i + 1 < line.length) add(line[++i]);
    else if (/\s/.test(c)) end();
    else if (c === '#' && !word) break;
    else if ('|&;<>'.includes(c)) {
      end();
      const two = c + (line[i + 1] ?? '');
      const op = ['&&', '||', '>>'].includes(two) ? two : c;
      if (op === '&') throw new ShellSyntaxError('programs cannot run in the background');
      if (op.length === 2) i++;
      tokens.push({ op });
    } else if (c === '~' && !word && /^(\/|\s|$|[|&;<>])/.test(line.slice(i + 1, i + 2))) add('/home');
    else add(c, c === '*' || c === '?');
  }
  end();
  return tokens;
}

export function parse(line: string): Pipeline[] {
  const tokens = tokenize(line);
  const pipelines: Pipeline[] = [];
  let when: Pipeline['when'] = 'always';
  let commands: Command[] = [];
  let command: Command = { words: [] };

  const unexpected = (op: string) => new ShellSyntaxError(`unexpected ${op === 'end' ? 'end of the line' : `"${op}"`}`);
  const endCommand = (op: string) => {
    if (command.words.length === 0) throw unexpected(op);
    commands.push(command);
    command = { words: [] };
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if ('word' in token) {
      command.words.push(token.word);
      continue;
    }
    const { op } = token;
    if (op === '|') endCommand(op);
    else if (op === '<' || op === '>' || op === '>>') {
      const next = tokens[++i];
      if (!next || !('word' in next)) throw unexpected(next ? next.op : 'end');
      if (op === '<') command.input = next.word;
      else command.output = { file: next.word, append: op === '>>' };
    } else {
      endCommand(op);
      pipelines.push({ commands, when });
      commands = [];
      when = op === '&&' ? 'success' : op === '||' ? 'failure' : 'always';
    }
  }
  if (command.words.length > 0 || commands.length > 0 || command.output || command.input || when !== 'always') {
    endCommand('end');
    pipelines.push({ commands, when });
  }
  return pipelines;
}

export function globToRegExp(pattern: string): RegExp {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 's');
}
