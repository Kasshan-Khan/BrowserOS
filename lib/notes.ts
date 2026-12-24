// Notes are text files in the Notes folder. A note is named after its first
// line, until someone gives the file another name. Pure functions, tested.

export const NOTES_FOLDER = 'Notes';
export const NOTE_EXTENSION = '.txt';
const EMPTY = 'New note';

/** The name for a note with this text, without the extension. */
export function noteTitle(text: string): string {
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  // Slashes cannot be in file names, and "." and ".." are not names
  const name = line.replace(/[/\\\u0000-\u001f]/g, ' ').replace(/^[\s.#*-]+/, '').replace(/\s+/g, ' ');
  return Array.from(name).slice(0, 60).join('').trim() || EMPTY;
}

/** What is shown for a note's file. */
export const noteLabel = (fileName: string) =>
  fileName.endsWith(NOTE_EXTENSION) ? fileName.slice(0, -NOTE_EXTENSION.length) : fileName;

/** Whether the file still has the name its text gave it ("Shopping", "Shopping 2"). */
export function isNamedAfter(fileName: string, text: string): boolean {
  const label = noteLabel(fileName);
  const title = noteTitle(text);
  return label === title || (label.startsWith(`${title} `) && /^\d+$/.test(label.slice(title.length + 1)));
}

/** The first free file name for a title. */
export function freeNoteName(title: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  for (let i = 1; ; i++) {
    const name = `${title}${i > 1 ? ` ${i}` : ''}${NOTE_EXTENSION}`;
    if (!names.has(name)) return name;
  }
}
