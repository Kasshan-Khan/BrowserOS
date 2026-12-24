// Calendars are iCalendar files (.ics), the format every calendar app reads.
// Pure functions, tested.
//
// Times are "wall clock" text without a time zone: "2026-12-24T15:00", or
// "2026-12-24" for a whole day. Nine o'clock stays nine o'clock when the clocks
// change. Times with a zone in imported files are converted to local time.

export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface CalendarEvent {
  id: string;
  title: string;
  allDay: boolean;
  start: string;
  /** For whole days: the last day */
  end: string;
  repeat: Repeat;
  /** Every how many days, weeks… */
  interval: number;
  /** The last day it can be on, or how often it happens */
  until: string | null;
  count: number | null;
  /** Weekly: on these days, 0 is Sunday; empty: the day it starts on */
  days: number[];
  /** Starts of repeats that were left out */
  skip: string[];
  /** Minutes before the start; negative: after it. Null: no reminder */
  remind: number | null;
  location: string;
  notes: string;
  /** The event's lines in the file, written back as they were until it is edited */
  source?: string[];
}

export interface Calendar {
  events: CalendarEvent[];
  /** Everything in the file that is not an event */
  other: string[];
}

export const emptyCalendar = (): Calendar => ({ events: [], other: ['VERSION:2.0', 'PRODID:-//BrowserOS//Calendar//EN', 'CALSCALE:GREGORIAN'] });

// ─── Dates ────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const pad = (n: number, length = 2) => String(n).padStart(length, '0');

/** Wall-clock text as a number to calculate with (not a moment in time). */
export const toNumber = (text: string): number => Date.parse(text.length > 10 ? `${text}:00Z` : `${text}T00:00:00Z`);
export const toText = (n: number, allDay: boolean): string => new Date(n).toISOString().slice(0, allDay ? 10 : 16);
export const addDays = (date: string, days: number): string => toText(toNumber(date.slice(0, 10)) + days * DAY, true);
/** A moment as wall-clock text where the user is. */
export const localText = (d: Date): string => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** The moment of a wall-clock time where the user is. */
export const toMoment = (text: string): number => new Date(text.length > 10 ? text : `${text}T00:00`).getTime();

// ─── Repeats ──────────────────────────────────────────────────────────────────

const MAX_STEPS = 20_000;

/** The starts of an event from a time on, in order. */
function* starts(event: CalendarEvent, from: number): Generator<number> {
  const first = toNumber(event.start);
  if (event.repeat === 'none') {
    yield first;
    return;
  }
  const every = Math.max(1, event.interval);
  const last = event.until ? toNumber(event.until.slice(0, 10)) + DAY - 1 : Infinity;
  const skip = new Set(event.skip.map((s) => toNumber(s)));
  let made = 0;
  const wanted = (at: number) => at >= first && at <= last;
  // With a count every repeat has to be counted; otherwise jump close to `from`
  const jump = (length: number) => (event.count === null ? Math.max(0, Math.floor((from - first) / (length * every)) - 1) : 0);

  const candidates = function* (): Generator<number> {
    if (event.repeat === 'daily') {
      for (let k = jump(DAY); ; k++) yield first + k * every * DAY;
    }
    if (event.repeat === 'weekly') {
      const weekday = new Date(first).getUTCDay();
      const days = (event.days.length > 0 ? event.days : [weekday]).map((d) => (d + 6) % 7).sort((a, b) => a - b); // from Monday
      const monday = first - ((weekday + 6) % 7) * DAY;
      for (let k = jump(7 * DAY); ; k++) for (const day of days) yield monday + (k * every * 7 + day) * DAY;
    }
    const start = new Date(first);
    const months = event.repeat === 'yearly' ? 12 : 1;
    for (let k = jump(months * 31 * DAY); ; k++) {
      const month = start.getUTCMonth() + k * every * months;
      const at = Date.UTC(start.getUTCFullYear(), month, start.getUTCDate(), start.getUTCHours(), start.getUTCMinutes());
      // No 31st in this month: left out, like in other calendars
      yield new Date(at).getUTCDate() === start.getUTCDate() ? at : NaN;
    }
  };

  let steps = 0;
  for (const at of candidates()) {
    if (++steps > MAX_STEPS || at > last) return;
    if (!wanted(at)) continue; // also NaN
    if (event.count !== null && ++made > event.count) return;
    if (!skip.has(at)) yield at;
  }
}

export interface Occurrence {
  event: CalendarEvent;
  start: string;
  end: string;
}

/** Everything that happens between two days (both included), in order. */
export function occurrences(events: CalendarEvent[], fromDay: string, toDay: string): Occurrence[] {
  const from = toNumber(fromDay);
  const to = toNumber(toDay) + DAY;
  const found: Occurrence[] = [];
  for (const event of events) {
    const length = Math.max(0, toNumber(event.end) - toNumber(event.start));
    for (const at of starts(event, from - length)) {
      if (at >= to) break;
      const end = at + length;
      // An event that ends at midnight is not on the next day
      if (event.allDay ? end < from : end <= from && at < from) continue;
      found.push({ event, start: toText(at, event.allDay), end: toText(end, event.allDay) });
    }
  }
  return found.sort((a, b) => a.start.slice(0, 10).localeCompare(b.start.slice(0, 10)) || Number(b.event.allDay) - Number(a.event.allDay) || a.start.localeCompare(b.start));
}

export interface Reminder extends Occurrence {
  /** The moment to show it */
  at: number;
}

/** The reminders due between two moments, in order. */
export function remindersBetween(events: CalendarEvent[], after: number, before: number): Reminder[] {
  const due: Reminder[] = [];
  for (const event of events) {
    if (event.remind === null) continue;
    const shift = event.remind * 60_000;
    const day = (moment: number) => localText(new Date(moment + shift)).slice(0, 10);
    for (const occurrence of occurrences([event], addDays(day(after), -1), addDays(day(before), 1))) {
      const at = toMoment(occurrence.start) - shift;
      if (at > after && at <= before) due.push({ ...occurrence, at });
    }
  }
  return due.sort((a, b) => a.at - b.at);
}

// ─── Reading ──────────────────────────────────────────────────────────────────

interface Property { name: string; params: Record<string, string>; value: string }

function parseLine(line: string): Property | null {
  let quoted = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) { colon = i; break; }
  }
  if (colon < 1) return null;
  const [name, ...params] = line.slice(0, colon).split(';');
  return {
    name: name.toUpperCase(),
    params: Object.fromEntries(params.map((p) => {
      const at = p.indexOf('=');
      return [p.slice(0, at).toUpperCase(), p.slice(at + 1).replace(/^"|"$/g, '')];
    })),
    value: line.slice(colon + 1),
  };
}

const unescape = (text: string) => text.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
const escape = (text: string) => text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');

/** The moment of a wall-clock time in another time zone; null when the zone is unknown. */
function momentInZone(wall: number, zone: string): number | null {
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    const shown = (moment: number) => {
      const p = Object.fromEntries(format.formatToParts(moment).map((x) => [x.type, Number(x.value)]));
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    };
    // Twice: the first guess can be on the other side of a clock change
    let moment = wall - (shown(wall) - wall);
    moment += wall - shown(moment);
    return moment;
  } catch {
    return null;
  }
}

/** "20261224T150000Z" → wall-clock text where the user is. */
function parseTime({ value, params }: Pick<Property, 'value' | 'params'>): { text: string; allDay: boolean } | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, , utc] = m;
  const text = h === undefined ? `${y}-${mo}-${d}` : `${y}-${mo}-${d}T${h}:${mi}`;
  const wall = toNumber(text);
  if (Number.isNaN(wall) || toText(wall, h === undefined) !== text) return null;
  if (h === undefined) return { text, allDay: true };
  const moment = utc ? wall : params.TZID ? momentInZone(wall, params.TZID) : null;
  return { text: moment === null ? text : localText(new Date(moment)), allDay: false };
}

/** "-P1DT2H30M" in minutes. */
function parseDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return null;
  const minutes = Number(m[2] ?? 0) * 10_080 + Number(m[3] ?? 0) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0);
  return m[1] === '-' ? -minutes : minutes;
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const REPEATS: Record<string, Repeat> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' };

function readRule(event: CalendarEvent, value: string): void {
  const rule = Object.fromEntries(value.toUpperCase().split(';').map((part) => part.split('=') as [string, string]));
  const repeat = REPEATS[rule.FREQ];
  const days = (rule.BYDAY ?? '').split(',').filter(Boolean).map((d) => WEEKDAYS.indexOf(d));
  const start = event.start;
  // Rules like "the last Friday of the month" are shown on their first day only
  const simple = repeat && !rule.BYSETPOS && !rule.BYWEEKNO && !rule.BYYEARDAY && !rule.BYHOUR &&
    (!rule.BYDAY || (repeat === 'weekly' && !days.includes(-1))) &&
    (!rule.BYMONTHDAY || Number(rule.BYMONTHDAY) === Number(start.slice(8, 10))) &&
    (!rule.BYMONTH || Number(rule.BYMONTH) === Number(start.slice(5, 7)));
  if (!simple) return;
  event.repeat = repeat;
  event.interval = Math.max(1, Number(rule.INTERVAL) || 1);
  event.count = Number(rule.COUNT) || null;
  event.until = rule.UNTIL ? parseTime({ value: rule.UNTIL, params: {} })?.text.slice(0, 10) ?? null : null;
  event.days = repeat === 'weekly' ? days : [];
}

function readEvent(lines: string[]): { event: CalendarEvent; replaces: string | null } | null {
  const event: CalendarEvent = {
    id: '', title: '', allDay: false, start: '', end: '', repeat: 'none', interval: 1, until: null, count: null,
    days: [], skip: [], remind: null, location: '', notes: '', source: lines,
  };
  let rule = '';
  let length: number | null = null;
  let replaces: string | null = null;
  let depth = 0;
  for (const line of lines) {
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') depth++;
    else if (p.name === 'END') depth--;
    else if (depth > 0) { // an alarm
      if (p.name === 'TRIGGER' && event.remind === null && p.params.RELATED !== 'END') {
        const minutes = parseDuration(p.value);
        if (minutes !== null) event.remind = minutes === 0 ? 0 : -minutes;
      }
    } else if (p.name === 'UID') event.id = p.value;
    else if (p.name === 'SUMMARY') event.title = unescape(p.value);
    else if (p.name === 'LOCATION') event.location = unescape(p.value);
    else if (p.name === 'DESCRIPTION') event.notes = unescape(p.value);
    else if (p.name === 'DTSTART') {
      const time = parseTime(p);
      if (time) { event.start = time.text; event.allDay = time.allDay; }
    } else if (p.name === 'DTEND') event.end = parseTime(p)?.text ?? '';
    else if (p.name === 'DURATION') length = parseDuration(p.value);
    else if (p.name === 'RRULE') rule = p.value;
    else if (p.name === 'EXDATE') {
      for (const value of p.value.split(',')) {
        const time = parseTime({ value, params: p.params });
        if (time) event.skip.push(time.text);
      }
    } else if (p.name === 'RECURRENCE-ID') replaces = parseTime(p)?.text ?? null;
  }
  if (!event.start) return null;
  if (event.end && event.allDay) event.end = addDays(event.end, -1); // the file has the day after
  if (!event.end && length !== null) event.end = toText(toNumber(event.start) + length * 60_000 - (event.allDay ? DAY : 0), event.allDay);
  if (!event.end || event.end < event.start || event.end.length !== event.start.length) event.end = event.start;
  if (rule) readRule(event, rule);
  return { event, replaces };
}

export function parseIcs(text: string): Calendar {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => l.trim());
  const calendar: Calendar = { events: [], other: [] };
  const changed: Array<{ id: string; start: string }> = [];
  let current: string[] | null = null;
  for (const line of lines) {
    const mark = line.trim().toUpperCase();
    if (current) {
      if (mark !== 'END:VEVENT') { current.push(line); continue; }
      const read = readEvent(current);
      if (read) {
        // One changed repeat of a series is an event of its own
        if (read.replaces) {
          changed.push({ id: read.event.id, start: read.replaces });
          read.event.id += `/${read.replaces}`;
        }
        read.event.id ||= newEventId();
        calendar.events.push(read.event);
      } else calendar.other.push('BEGIN:VEVENT', ...current, 'END:VEVENT'); // not understood: kept
      current = null;
    } else if (mark === 'BEGIN:VEVENT') current = [];
    else if (mark !== 'BEGIN:VCALENDAR' && mark !== 'END:VCALENDAR') calendar.other.push(line);
  }
  for (const { id, start } of changed) calendar.events.find((e) => e.id === id)?.skip.push(start);
  if (calendar.other.length === 0) calendar.other = emptyCalendar().other;
  return calendar;
}

// ─── Writing ──────────────────────────────────────────────────────────────────

export const newEventId = (): string => `${globalThis.crypto.randomUUID()}@browseros`;

const stamp = (text: string) => text.replace(/[-:]/g, '') + (text.length > 10 ? '00' : '');
const timeLine = (name: string, text: string) => `${name}${text.length > 10 ? '' : ';VALUE=DATE'}:${stamp(text)}`;
const OWN = new Set(['UID', 'DTSTAMP', 'SUMMARY', 'LOCATION', 'DESCRIPTION', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'EXDATE', 'LAST-MODIFIED']);

function writeEvent(event: CalendarEvent, now: Date): string[] {
  const lines = [
    `UID:${event.id.split('/')[0]}`,
    `DTSTAMP:${stamp(now.toISOString().slice(0, 16))}Z`,
    timeLine('DTSTART', event.start),
    timeLine('DTEND', event.allDay ? addDays(event.end, 1) : event.end),
    `SUMMARY:${escape(event.title)}`,
  ];
  if (event.location) lines.push(`LOCATION:${escape(event.location)}`);
  if (event.notes) lines.push(`DESCRIPTION:${escape(event.notes)}`);
  if (event.repeat !== 'none') {
    const rule = [`FREQ=${event.repeat.toUpperCase()}`];
    if (event.interval > 1) rule.push(`INTERVAL=${event.interval}`);
    if (event.days.length > 0) rule.push(`BYDAY=${event.days.map((d) => WEEKDAYS[d]).join(',')}`);
    if (event.count !== null) rule.push(`COUNT=${event.count}`);
    // Must be of the same kind as the start
    else if (event.until) rule.push(`UNTIL=${stamp(event.until)}${event.allDay ? '' : 'T235900'}`);
    lines.push(`RRULE:${rule.join(';')}`);
    for (const start of event.skip) lines.push(timeLine('EXDATE', start));
  }
  // Properties this app does not know stay
  let depth = 0;
  for (const line of event.source ?? []) {
    const p = parseLine(line);
    if (p?.name === 'BEGIN') depth++;
    else if (p?.name === 'END') depth--;
    else if (depth === 0 && p && !OWN.has(p.name)) lines.push(line);
  }
  if (event.remind !== null) {
    const minutes = Math.abs(event.remind);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(event.title)}`, `TRIGGER:${event.remind > 0 ? '-' : ''}PT${minutes}M`, 'END:VALARM');
  }
  return lines;
}

/** The event with changes: it is written anew instead of as it was in the file. */
export const editEvent = (event: CalendarEvent, changes: Partial<CalendarEvent>, now = new Date()): CalendarEvent => {
  const edited = { ...event, ...changes };
  return { ...edited, source: writeEvent(edited, now) };
};

/** Lines may be at most 75 bytes long; longer ones go on after a line break and a space. */
function fold(line: string): string {
  let out = '';
  let bytes = 0;
  for (const char of line) {
    const code = char.codePointAt(0)!;
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes + size > 74) { out += '\r\n '; bytes = 1; }
    out += char;
    bytes += size;
  }
  return out;
}

export function writeIcs(calendar: Calendar, now = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', ...calendar.other];
  for (const event of calendar.events) lines.push('BEGIN:VEVENT', ...(event.source ?? writeEvent(event, now)), 'END:VEVENT');
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
