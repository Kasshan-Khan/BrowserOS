// Reads Markdown into blocks the preview shows as React elements, so nothing in
// a file can become HTML. The usual parts: headings, lists (also to-do lists),
// quotes, code, tables, rules, links, bold, italic, strikethrough.

export type Inline =
  | { kind: 'text' | 'code'; text: string }
  | { kind: 'strong' | 'em' | 'del'; of: Inline[] }
  | { kind: 'link'; href: string | null; of: Inline[] }
  | { kind: 'break' };

export interface ListItem { of: Block[]; done?: boolean }

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; of: Inline[] }
  | { kind: 'paragraph'; of: Inline[] }
  | { kind: 'code'; text: string; language: string }
  | { kind: 'quote'; of: Block[] }
  | { kind: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { kind: 'table'; head: Inline[][]; align: Array<'left' | 'center' | 'right' | undefined>; rows: Inline[][][] }
  | { kind: 'rule' };

const MAX_DEPTH = 12;
const LIST = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
const HEADING = /^ {0,3}(#{1,6})(?: +(.*?))?(?: +#+)? *$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const TABLE_LINE = /^ *\|?( *:?-+:? *\|)+( *:?-+:? *)?$/;

/** Only links that lead to a page or an address; never javascript: or data:. */
export function safeHref(href: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(href.trim()) ? href.trim() : null;
}

export function parseMarkdown(text: string): Block[] {
  return blocks(text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), 0);
}

function blocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  let at = 0;
  const startsBlock = (line: string) => HEADING.test(line) || FENCE.test(line) || RULE.test(line) || /^ {0,3}>/.test(line) || LIST.test(line);

  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) { at++; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const code: string[] = [];
      const end = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},} *$`);
      for (at++; at < lines.length && !end.test(lines[at]); at++) code.push(lines[at]);
      at++;
      out.push({ kind: 'code', text: code.join('\n'), language: fence[2] });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      out.push({ kind: 'heading', level: heading[1].length as 1, of: inline(heading[2] ?? '') });
      at++;
      continue;
    }

    if (RULE.test(line)) { out.push({ kind: 'rule' }); at++; continue; }

    if (/^ {0,3}>/.test(line)) {
      const quoted: string[] = [];
      for (; at < lines.length && lines[at].trim() && (/^ {0,3}>/.test(lines[at]) || !startsBlock(lines[at])); at++) quoted.push(lines[at].replace(/^ {0,3}> ?/, ''));
      out.push({ kind: 'quote', of: depth < MAX_DEPTH ? blocks(quoted, depth + 1) : [{ kind: 'paragraph', of: inline(quoted.join('\n')) }] });
      continue;
    }

    const first = LIST.exec(line);
    if (first) {
      const ordered = /\d/.test(first[2]);
      const marker = first[2].slice(-1);
      const list: Extract<Block, { kind: 'list' }> = { kind: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [] };
      while (at < lines.length) {
        const item = LIST.exec(lines[at]);
        if (!item || item[2].slice(-1) !== marker || RULE.test(lines[at])) break;
        const indent = item[1].length + item[2].length + Math.min(item[3].length || 1, 4);
        const own = [item[4]];
        for (at++; at < lines.length; at++) {
          const next = lines[at];
          if (!next.trim()) {
            // A blank line only belongs to the item when more of it follows
            const more = lines.slice(at).find((l) => l.trim());
            if (!more || more.search(/\S/) < indent) break;
            own.push('');
          } else if (next.search(/\S/) >= indent) own.push(next.slice(indent));
          else if (startsBlock(next) || !own[own.length - 1].trim()) break;
          else own.push(next.trim());
        }
        const todo = /^\[([ xX])\] +(.*)$/.exec(own[0]);
        if (todo) own[0] = todo[2];
        const of = depth < MAX_DEPTH ? blocks(own, depth + 1) : [{ kind: 'paragraph' as const, of: inline(own.join('\n')) }];
        list.items.push({ of, ...(todo && { done: todo[1] !== ' ' }) });
        // Items may have a blank line between them
        let next = at;
        while (next < lines.length && !lines[next].trim()) next++;
        const following = next < lines.length ? LIST.exec(lines[next]) : null;
        if (following && following[2].slice(-1) === marker) at = next;
      }
      out.push(list);
      continue;
    }

    if (line.includes('|') && at + 1 < lines.length && TABLE_LINE.test(lines[at + 1]) && cells(line).length === cells(lines[at + 1]).length) {
      const head = cells(line).map(inline);
      const align = cells(lines[at + 1]).map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : c.startsWith(':') ? 'left' : undefined));
      const rows: Inline[][][] = [];
      for (at += 2; at < lines.length && lines[at].trim() && !startsBlock(lines[at]); at++) {
        const row = cells(lines[at]).map(inline);
        rows.push(head.map((_, i) => row[i] ?? []));
      }
      out.push({ kind: 'table', head, align, rows });
      continue;
    }

    const words = [line.trimStart()];
    for (at++; at < lines.length && lines[at].trim() && !startsBlock(lines[at]); at++) words.push(lines[at].trimStart());
    out.push({ kind: 'paragraph', of: inline(words.join('\n').trimEnd()) });
  }
  return out;
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const MARKS = [['**', 'strong'], ['__', 'strong'], ['~~', 'del'], ['*', 'em'], ['_', 'em']] as const;

export function inline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  let at = 0;
  const unclosed = new Set<string>(); // looked for up to the end: not again
  const flush = () => { if (plain) out.push({ kind: 'text', text: plain }); plain = ''; };
  const add = (node: Inline, length: number) => { flush(); out.push(node); at += length; };

  scan: while (at < text.length) {
    const char = text[at];
    if (char === '\\' && PUNCTUATION.test(text[at + 1] ?? '')) { plain += text[at + 1]; at += 2; continue; }
    if (char === '\n') {
      const hard = / {2,}$/.test(plain);
      plain = plain.trimEnd();
      if (hard) add({ kind: 'break' }, 1);
      else { plain += ' '; at++; }
      continue;
    }
    if (char === '`') {
      const ticks = /^`+/.exec(text.slice(at))![0];
      let end = text.indexOf(ticks, at + ticks.length);
      while (end >= 0 && text[end + ticks.length] === '`') end = text.indexOf(ticks, end + ticks.length + 1);
      if (end >= 0) { add({ kind: 'code', text: text.slice(at + ticks.length, end).replace(/\n/g, ' ').replace(/^ (.*[^ ].*) $/, '$1') }, end + ticks.length - at); continue; }
      plain += ticks; at += ticks.length;
      continue;
    }
    if (depth < MAX_DEPTH) {
      if (char === '[' || (char === '!' && text[at + 1] === '[')) {
        const image = char === '!';
        const link = /^!?\[((?:[^[\]\\]|\\.|\[[^[\]]*\])*)\]\(\s*<?([^\s<>()]*(?:\([^\s()]*\)[^\s<>()]*)*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(text.slice(at, at + 4000));
        // Pictures become links: showing them would tell their site who reads the file
        if (link) { add({ kind: 'link', href: safeHref(link[2]), of: inline((image ? '🖼️ ' : '') + (link[1] || link[2]), depth + 1) }, link[0].length); continue; }
      }
      const url = char === '<' ? /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(text.slice(at, at + 2100)) : char === 'h' && !/\w/.test(text[at - 1] ?? '') ? /^(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]*_])/i.exec(text.slice(at, at + 2100)) : null;
      if (url) { add({ kind: 'link', href: safeHref(url[1]), of: [{ kind: 'text', text: url[1] }] }, url[0].length); continue; }
      for (const [mark, kind] of MARKS) {
        if (unclosed.has(mark) || !text.startsWith(mark, at) || /\s/.test(text[at + mark.length] ?? ' ')) continue;
        if (mark[0] === '_' && /\w/.test(text[at - 1] ?? '')) continue; // snake_case
        const end = closing(text, at + mark.length, mark);
        if (end < 0) { unclosed.add(mark); continue; }
        add({ kind, of: inline(text.slice(at + mark.length, end), depth + 1) }, end + mark.length - at);
        continue scan;
      }
    }
    plain += char;
    at++;
  }
  flush();
  return out;
}

/** Where bold, italic or struck-out text ends; -1 when it does not. */
function closing(text: string, from: number, mark: string): number {
  for (let at = from + 1; at <= text.length - mark.length; at++) {
    if (text[at] === '\\') { at++; continue; }
    if (text[at] === '`') { const end = text.indexOf('`', at + 1); if (end > 0) at = end; continue; }
    if (!text.startsWith(mark, at)) continue;
    if (mark.length === 1 && text[at + 1] === mark) { at++; continue; } // ** inside *
    if (mark.length === 2 && text[at + 2] === mark[0]) continue; // ***: the last two
    if (/\s/.test(text[at - 1])) continue;
    if (mark[0] === '_' && /\w/.test(text[at + mark.length] ?? '')) continue;
    return at;
  }
  return -1;
}
