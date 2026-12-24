import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../lib/shell/parse';
import { Shell, type ProgramRequest } from '../lib/shell/shell';
import type { Drive, ShellNode } from '../lib/shell/drive';

/** A drive in memory with /home/{notes.txt, list.txt, Projects/{main.py, data.csv}} */
function makeShell() {
  const nodes = new Map<string, ShellNode & { content: string }>();
  let next = 1;
  const add = (parentId: string | null, name: string, type: ShellNode['type'], content = '') => {
    const node = { id: `n${next++}`, name, type, parentId, size: content.length, updatedAt: '2026-01-02T03:04:05Z', content };
    nodes.set(node.id, node);
    return node;
  };
  const home = add(null, 'home', 'DIRECTORY');
  add(home.id, 'notes.txt', 'FILE', 'Milk\nbread\nmilk\n');
  add(home.id, 'list.txt', 'FILE', '10\n9\n100\n');
  const projects = add(home.id, 'Projects', 'DIRECTORY');
  add(projects.id, 'main.py', 'FILE', 'print(1)');
  add(projects.id, 'data.csv', 'FILE', 'a,b\n');

  const drive: Drive = {
    list: async (id) => [...nodes.values()].filter((n) => n.parentId === id).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
    read: async (n) => nodes.get(n.id)!.content,
    write: async (id, content) => { nodes.get(id)!.content = content; },
    create: async (parentId, name, type, content) => add(parentId, name, type, content),
    rename: async (id, name) => { nodes.get(id)!.name = name; },
    move: async (id, parentId) => { nodes.get(id)!.parentId = parentId; },
    copy: async (id, parentId, name) => { const n = nodes.get(id)!; add(parentId, name, n.type, n.content); },
    remove: async (id) => { nodes.delete(id); },
  };
  const programs: ProgramRequest[] = [];
  const shell = new Shell(drive, {
    user: 'kim', clear() {}, close() {}, open() {},
    runProgram: async (request, output) => { programs.push(request); output.out(`ran ${request.entry} ${request.args.join(',')}\n`); return request.args.includes('fail') ? 3 : 0; },
  });
  const run = async (line: string) => {
    let out = '', err = '';
    const code = await shell.run(line, { out: (t) => { out += t; }, err: (t) => { err += t; } }, new AbortController().signal);
    return { out, err, code };
  };
  return { shell, run, programs };
}

test('command lines are split into words, pipes, redirects and lists', () => {
  const [first, second] = parse(`grep -i "to do" 'my file.txt'|sort>out\\ 1.txt&&cat <in.txt # comment`);
  assert.deepEqual(first.commands.map((c) => c.words.map((w) => w.text)), [['grep', '-i', 'to do', 'my file.txt'], ['sort']]);
  assert.deepEqual(first.commands[1].output, { file: { text: 'out 1.txt', glob: false }, append: false });
  assert.equal(second.when, 'success');
  assert.equal(second.commands[0].input?.text, 'in.txt');
  assert.deepEqual(parse('ls ~ ~/x "~" a~').flatMap((p) => p.commands[0].words.map((w) => w.text)), ['ls', '/home', '/home/x', '~', 'a~']);
  assert.deepEqual(parse('echo *.txt "*.txt"')[0].commands[0].words.map((w) => w.glob), [false, true, false]);
  assert.deepEqual(parse('   '), []);
  assert.deepEqual(parse('echo ""')[0].commands[0].words[1], { text: '', glob: false });
  for (const bad of ['echo "open', '| sort', 'ls |', 'ls &&', 'ls >', 'ls & ', '; ls', 'a || | b']) {
    assert.throws(() => parse(bad), { message: /missing|unexpected|background/ }, bad);
  }
});

test('commands work together through pipes and files', async () => {
  const { run } = makeShell();
  assert.equal((await run('pwd')).out, '/home\n');
  assert.equal((await run('cat notes.txt | grep -i milk | wc -l')).out, '2\n');
  assert.equal((await run('sort -n list.txt | head -n 2')).out, '9\n10\n');
  assert.equal((await run('sort -nr list.txt | tail -1')).out, '9\n');
  assert.equal((await run('grep -in MILK notes.txt')).out, '1:Milk\n3:milk\n');
  assert.equal((await run('printf')).code, 127);

  assert.deepEqual(await run('echo one > new.txt && echo two >> new.txt; cat new.txt'), { out: 'one\ntwo\n', err: '', code: 0 });
  assert.equal((await run('cat < new.txt | sort -r')).out, 'two\none\n');
  assert.equal((await run('sort new.txt -r > new.txt; cat new.txt')).out, 'two\none\n');
  assert.match((await run('echo x > missing/new.txt')).err, /missing: No such file/);
  assert.equal((await run('cat *.txt | wc -l')).out, '8\n');
  assert.equal((await run('echo *.txt "*.txt" *.zip')).out, 'list.txt new.txt notes.txt *.txt *.zip\n');
  assert.equal((await run('echo Projects/*.py')).out, 'Projects/main.py\n');
});

test('&& and || depend on how the command before ended', async () => {
  const { run } = makeShell();
  assert.equal((await run('cat nothing && echo yes || echo no')).out, 'no\n');
  assert.equal((await run('echo a || echo b && echo c')).out, 'a\nc\n');
  assert.equal((await run('grep xyz notes.txt')).code, 1);
  assert.equal((await run('echo "open')).code, 2);
});

test('files are found by path, moved, copied and deleted', async () => {
  const { run, shell } = makeShell();
  await run('cd Projects/../Projects');
  assert.equal(shell.cwd, '/home/Projects');
  assert.match((await run('cd main.py')).err, /cd: main\.py: Not a directory/);
  assert.equal(shell.cwd, '/home/Projects');

  await run('mkdir -p a/b && cp main.py a/b && mv a/b/main.py a/copy.py');
  assert.equal((await run('find a')).out, 'a\na/b\na/copy.py\n');
  assert.equal((await run('find . -name "*.py"')).out, './a/copy.py\n./main.py\n');
  assert.match((await run('rm a')).err, /use rm -r/);
  assert.equal((await run('rm -r a nothing')).code, 1);
  assert.equal((await run('ls -1')).out, 'data.csv\nmain.py\n');
  assert.equal((await run('ls | grep py')).out, 'main.py\n');
  // Neither colors nor columns when it does not go to the screen
  assert.equal((await run('cd; ls > names; grep Pro names; rm names; ls -l | grep -c Projects$')).out, 'Projects\n1\n');
  await run('cd Projects');
  assert.match((await run('mv main.py main.py')).err, /same file/);
  assert.equal((await run('cd; pwd; cd /; ls')).out, '/home\n\x1b[34mhome/\x1b[0m\n');
  assert.match((await run('cd home; tree')).out, /├── .*Projects\/.*\n│ {3}├── data\.csv\n│ {3}└── main\.py\n/);
});

test('programs get their folder, words and piped input', async () => {
  const { run, programs } = makeShell();
  assert.equal((await run('python Projects/main.py a "b c"')).out, 'ran Projects/main.py a,b c\n');
  assert.equal((await run('cat notes.txt | python3 Projects/main.py | wc -w')).out, '2\n');
  assert.equal(programs[1].stdin, 'Milk\nbread\nmilk\n');
  assert.equal(programs[0].stdin, null);

  await run('mkdir Other; cd Other; ../Projects/main.py');
  assert.equal(programs[2].entry, 'main.py'); // outside this folder: runs in its own
  assert.equal(programs[2].folderId, programs[0].folderId === null ? null : 'n4');
  assert.equal((await run('python ../Projects/main.py fail || echo failed')).out, 'ran main.py fail\nfailed\n');
  assert.equal((await run('python -c "print(1)"')).out, 'ran <string>.py \n');
  assert.match((await run('python')).err, /name a program/);
});

test('Tab completes commands and paths', async () => {
  const { shell } = makeShell();
  assert.deepEqual(await shell.complete('his'), { line: 'history ', choices: ['history'] });
  assert.equal((await shell.complete('cat no')).line, 'cat notes.txt ');
  assert.equal((await shell.complete('cd Pro')).line, 'cd Projects/');
  assert.equal((await shell.complete('cat ~/Projects/m')).line, 'cat ~/Projects/main.py ');
  assert.deepEqual((await shell.complete('echo a | he')).choices, ['head', 'help']);
  assert.deepEqual(await shell.complete('cat zzz'), { line: 'cat zzz', choices: [] });
});
