// The part of a file's text around what was searched for.

export const SNIPPET_BEFORE = 40;
export const SNIPPET_LENGTH = 160;

/** How a text looks inside the JSON of a document. */
export const inJson = (text: string) => JSON.stringify(text).slice(1, -1);

const ESCAPES: Record<string, string> = { n: ' ', r: ' ', t: ' ', b: '', f: ' ' };

/** One line of plain text from a cut-out piece; json: it was cut out of a JSON string. */
export function tidySnippet(piece: string, { json = false, cutStart = false, cutEnd = false } = {}): string {
  let text = piece;
  if (json) {
    text = text
      .replace(/\\+$/, (slashes) => (slashes.length % 2 ? slashes.slice(1) : slashes)) // half an escape at the end
      .replace(/\\u([0-9a-f]{4})|\\(.)/gi, (_, code, char) => (code ? String.fromCharCode(parseInt(code, 16)) : ESCAPES[char] ?? char));
  }
  text = text.replace(/\s+/g, ' ').trim();
  return `${cutStart ? '…' : ''}${text}${cutEnd ? '…' : ''}`;
}

/** Splits a text into the parts that match and the parts that do not, to highlight them. */
export function matchParts(text: string, query: string): Array<{ text: string; match: boolean }> {
  const wanted = query.trim().toLowerCase();
  const lower = text.toLowerCase();
  if (!wanted || lower.length !== text.length) return [{ text, match: false }];
  const parts: Array<{ text: string; match: boolean }> = [];
  let at = 0;
  for (let hit = lower.indexOf(wanted); hit >= 0; hit = lower.indexOf(wanted, at)) {
    if (hit > at) parts.push({ text: text.slice(at, hit), match: false });
    at = hit + wanted.length;
    parts.push({ text: text.slice(hit, at), match: true });
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}
