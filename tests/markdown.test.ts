import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMarkdown, safeHref, type Block, type Inline } from '../lib/markdown/parse';

const plain = (of: Inline[]): string => of.map((n) => (n.kind === 'break' ? '\n' : 'of' in n ? `<${n.kind}${n.kind === 'link' ? ` ${n.href}` : ''}>${plain(n.of)}</>` : n.kind === 'code' ? `\`${n.text}\`` : n.text)).join('');
const only = (text: string) => { const [block, ...rest] = parseMarkdown(text); assert.equal(rest.length, 0, text); return block; };
const words = (text: string) => { const block = only(text); assert.equal(block.kind, 'paragraph'); return plain((block as Extract<Block, { kind: 'paragraph' }>).of); };

test('headings, rules, code and paragraphs', () => {
  assert.deepEqual(parseMarkdown('# One\nText\nmore\n\n---\n```js\nif (a < b) {}\n# no\n```\n### Three ###').map((b) => [b.kind, 'of' in b ? plain(b.of as Inline[]) : 'text' in b ? b.text : '']), [
    ['heading', 'One'], ['paragraph', 'Text more'], ['rule', ''], ['code', 'if (a < b) {}\n# no'], ['heading', 'Three'],
  ]);
  assert.equal(only('```\nnever closed').kind, 'code');
  assert.equal(only('#hashtag').kind, 'paragraph');
});

test('bold, italic, code and links', () => {
  assert.equal(words('**bold** and *it* and _it_ and ~~no~~'), '<strong>bold</> and <em>it</> and <em>it</> and <del>no</>');
  assert.equal(words('***both***'), '<strong><em>both</></>');
  assert.equal(words('snake_case_name 2 * 3 * 4 `a*b*c` \\*no\\*'), 'snake_case_name 2 * 3 * 4 `a*b*c` *no*');
  assert.equal(words('[site](https://a.example/x_(y) "t") https://b.example/q?a=1. <https://c.example>'), '<link https://a.example/x_(y)>site</> <link https://b.example/q?a=1>https://b.example/q?a=1</>. <link https://c.example>https://c.example</>');
  assert.equal(words('one  \ntwo'), 'one\ntwo');
  assert.equal(words('**open and [open'), '**open and [open');
});

test('links cannot run anything', () => {
  for (const href of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.example', '/api/auth/logout', 'file:///c:/']) assert.equal(safeHref(href), null, href);
  assert.equal(words('[x](javascript:alert(1))'), '<link null>x</>');
  assert.equal(words('<script>alert(1)</script>'), '<script>alert(1)</script>'); // text, not HTML
  assert.equal(words('![cat](https://a.example/cat.png)'), '<link https://a.example/cat.png>🖼️ cat</>');
});

test('lists, also inside each other and with check marks', () => {
  const list = only('- [x] done\n- [ ] open\n  1. first\n  2. second\n\n- last\n  goes on') as Extract<Block, { kind: 'list' }>;
  assert.deepEqual(list.items.map((i) => i.done), [true, false, undefined]);
  assert.deepEqual(list.items[1].of.map((b) => b.kind), ['paragraph', 'list']);
  assert.equal((list.items[1].of[1] as typeof list).ordered, true);
  assert.equal(plain((list.items[2].of[0] as Extract<Block, { kind: 'paragraph' }>).of), 'last goes on');
  assert.equal((only('3. three\n4. four') as typeof list).start, 3);
  assert.deepEqual(parseMarkdown('- a\n\ntext\n\n* b').map((b) => b.kind), ['list', 'paragraph', 'list']);
});

test('quotes and tables', () => {
  assert.deepEqual((only('> # Hi\n> there\n> > again') as Extract<Block, { kind: 'quote' }>).of.map((b) => b.kind), ['heading', 'paragraph', 'quote']);
  const table = only('| A | B |\n|:--|--:|\n| 1 | a \\| b |\n| 2 |') as Extract<Block, { kind: 'table' }>;
  assert.deepEqual(table.align, ['left', 'right']);
  assert.deepEqual(table.rows.map((r) => r.map(plain)), [['1', 'a | b'], ['2', '']]);
  assert.equal(only('a | b').kind, 'paragraph');
});

test('real and difficult files are read quickly', () => {
  assert.ok(parseMarkdown(readFileSync('README.md', 'utf8')).length > 20);
  for (const text of ['*'.repeat(20000), '['.repeat(20000), '> '.repeat(5000) + 'x', '`'.repeat(9999) + ' `', '- '.repeat(5000), '**a '.repeat(5000), '_a '.repeat(5000), '|'.repeat(5000) + '\n' + '|-'.repeat(5000) + '|']) {
    const start = performance.now();
    parseMarkdown(text);
    assert.ok(performance.now() - start < 1500, `${text.slice(0, 10)}… took ${Math.round(performance.now() - start)} ms`);
  }
});
