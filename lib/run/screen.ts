// What a program or the Terminal has printed, as lines ready to be shown.
// Understands the control characters programs commonly use: colors, carriage
// return (progress bars) and clearing the screen.

export type Kind = 'out' | 'err' | 'in' | 'info';

export interface Segment {
  text: string;
  kind: Kind;
  color?: string;
  bold?: boolean;
}

export interface Line {
  id: number;
  segments: Segment[];
  image?: string;
}

const MAX_LINES = 3000;
const MAX_LINE_LENGTH = 20_000;
const COLORS = ['#6c7086', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#cba6f7', '#94e2d5', '#cdd6f4'];

export class Screen {
  private lines: Line[] = [{ id: 0, segments: [] }];
  private nextId = 1;
  private style: Pick<Segment, 'color' | 'bold'> = {};
  private returned = false; // after \r the next text replaces the line
  private rest = ''; // a control sequence that was cut off
  private listeners = new Set<() => void>();
  private snapshot: Line[] = this.lines;
  private timer: ReturnType<typeof setTimeout> | undefined;

  write(text: string, kind: Kind = 'out'): void {
    text = this.rest + text;
    this.rest = '';
    const cut = /\x1b(\[[\d;?]*)?$/.exec(text);
    if (cut) {
      this.rest = cut[0];
      text = text.slice(0, cut.index);
    }
    for (const part of text.split(/(\x1b\[[\d;?]*[A-Za-z]|\r\n|\n|\r|\x07|\x08)/)) {
      if (!part) continue;
      if (part === '\n' || part === '\r\n') this.newLine();
      else if (part === '\r') this.returned = true;
      else if (part === '\x07' || part === '\x08') continue;
      else if (part.startsWith('\x1b[')) this.control(part);
      else this.add({ text: part, kind, ...this.style });
    }
    this.changed();
  }

  /** Starts a new line first when the last one is not empty. */
  writeLine(text: string, kind: Kind = 'out'): void {
    this.freshLine();
    this.write(`${text}\n`, kind);
  }

  image(url: string): void {
    this.freshLine();
    this.lines = [...this.lines.slice(0, -1), { id: this.nextId++, segments: [], image: url }, this.lines[this.lines.length - 1]];
    this.changed();
  }

  freshLine(): void {
    if (this.last.segments.length > 0) this.newLine();
    this.returned = false;
    this.style = {};
  }

  clear(): void {
    for (const line of this.lines) if (line.image) URL.revokeObjectURL(line.image);
    this.lines = [{ id: this.nextId++, segments: [] }];
    this.style = {};
    this.changed();
  }

  get text(): string {
    return this.lines.map((l) => l.segments.map((s) => s.text).join('')).join('\n');
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The lines; the last one is where the next output goes. */
  getLines = (): Line[] => this.snapshot;

  private get last(): Line {
    return this.lines[this.lines.length - 1];
  }

  private newLine(): void {
    this.returned = false;
    this.lines.push({ id: this.nextId++, segments: [] });
  }

  private add(segment: Segment): void {
    const last = this.last;
    let segments = this.returned ? [] : last.segments;
    this.returned = false;
    const previous = segments[segments.length - 1];
    const length = segments.reduce((sum, s) => sum + s.text.length, 0);
    if (length + segment.text.length > MAX_LINE_LENGTH) segment = { ...segment, text: segment.text.slice(0, Math.max(0, MAX_LINE_LENGTH - length)) };
    if (previous && previous.kind === segment.kind && previous.color === segment.color && previous.bold === segment.bold) {
      segments = [...segments.slice(0, -1), { ...previous, text: previous.text + segment.text }];
    } else segments = [...segments, segment];
    this.lines[this.lines.length - 1] = { ...last, segments };
  }

  private control(sequence: string): void {
    const command = sequence.slice(-1);
    if (command === 'J') this.clear();
    if (command === 'K' && this.returned) this.lines[this.lines.length - 1] = { ...this.last, segments: [] };
    if (command !== 'm') return;
    const codes = sequence.slice(2, -1).split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) this.style = {};
      else if (code === 1) this.style = { ...this.style, bold: true };
      else if (code === 22) this.style = { ...this.style, bold: undefined };
      else if (code >= 30 && code <= 37) this.style = { ...this.style, color: COLORS[code - 30] };
      else if (code >= 90 && code <= 97) this.style = { ...this.style, color: COLORS[code - 90] };
      else if (code === 39) this.style = { ...this.style, color: undefined };
      else if (code === 38 || code === 48) i += codes[i + 1] === 5 ? 2 : 4; // 256 colors: not shown
    }
  }

  // Views are told at most every 30 ms, however fast a program prints
  private changed(): void {
    if (this.lines.length > MAX_LINES * 1.1) {
      for (const line of this.lines.slice(0, -MAX_LINES)) if (line.image) URL.revokeObjectURL(line.image);
      this.lines = this.lines.slice(-MAX_LINES);
    }
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.snapshot = [...this.lines];
      for (const listener of this.listeners) listener();
    }, 30);
  }
}
