import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editEvent, emptyCalendar, newEventId, occurrences, parseIcs, remindersBetween, toMoment, writeIcs, type CalendarEvent } from '@/lib/calendar/ics';

const make = (changes: Partial<CalendarEvent>): CalendarEvent => ({
  id: newEventId(), title: 'Event', allDay: false, start: '2026-12-24T09:00', end: '2026-12-24T10:00', repeat: 'none', interval: 1,
  until: null, count: null, days: [], skip: [], remind: null, location: '', notes: '', ...changes,
});
const days = (event: CalendarEvent, from: string, to: string) => occurrences([event], from, to).map((o) => o.start.slice(0, 10));
const ics = (...lines: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:1', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

test('events are written and read back the same', () => {
  const event = make({ title: 'Coffee; with "Zoë", 9:00 \\ ☕', notes: 'one\ntwo, three', location: 'Café '.repeat(30).trim(), repeat: 'weekly', interval: 2, days: [1, 3], until: '2027-03-01', skip: ['2026-12-28T09:00'], remind: 15 });
  const text = writeIcs({ ...emptyCalendar(), events: [event] });
  assert.ok(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75), 'no line is too long');
  const { source: _source, ...read } = parseIcs(text).events[0];
  assert.deepEqual(read, event);
});

test('whole days end on the day after in the file, and keep their last day here', () => {
  const text = writeIcs({ ...emptyCalendar(), events: [make({ allDay: true, start: '2026-12-30', end: '2027-01-02' })] });
  assert.match(text, /DTSTART;VALUE=DATE:20261230\r\nDTEND;VALUE=DATE:20270103/);
  const [event] = parseIcs(text).events;
  assert.equal(event.end, '2027-01-02');
  assert.deepEqual(days(event, '2027-01-02', '2027-01-02'), ['2026-12-30']);
  assert.deepEqual(days(event, '2027-01-03', '2027-01-09'), []);
});

test('repeats', () => {
  assert.deepEqual(days(make({ repeat: 'daily', interval: 3 }), '2026-12-20', '2027-01-01'), ['2026-12-24', '2026-12-27', '2026-12-30']);
  assert.deepEqual(days(make({ repeat: 'weekly', days: [1, 4, 5] }), '2026-12-20', '2027-01-01'), ['2026-12-24', '2026-12-25', '2026-12-28', '2026-12-31', '2027-01-01']);
  assert.deepEqual(days(make({ repeat: 'weekly', interval: 2 }), '2026-12-25', '2027-01-31'), ['2027-01-07', '2027-01-21']);
  assert.deepEqual(days(make({ start: '2026-12-31T09:00', end: '2026-12-31T10:00', repeat: 'monthly' }), '2027-01-01', '2027-05-31'), ['2027-01-31', '2027-03-31', '2027-05-31']);
  assert.deepEqual(days(make({ start: '2024-02-29', end: '2024-02-29', allDay: true, repeat: 'yearly' }), '2024-01-01', '2032-12-31'), ['2024-02-29', '2028-02-29', '2032-02-29']);
  assert.deepEqual(days(make({ repeat: 'daily', count: 3 }), '2026-12-25', '2027-12-31'), ['2026-12-25', '2026-12-26']);
  assert.deepEqual(days(make({ repeat: 'daily', until: '2026-12-26', skip: ['2026-12-25T09:00'] }), '2026-12-01', '2027-12-31'), ['2026-12-24', '2026-12-26']);
  // Far from the first one, without walking through all of them
  assert.deepEqual(days(make({ start: '1990-01-01T09:00', end: '1990-01-01T10:00', repeat: 'daily' }), '2090-05-05', '2090-05-05'), ['2090-05-05']);
  assert.deepEqual(days(make({ start: '1990-01-15T09:00', end: '1990-01-15T10:00', repeat: 'monthly' }), '2090-05-01', '2090-05-31'), ['2090-05-15']);
});

test('events over midnight are on both days, but not on the next when they end at midnight', () => {
  assert.equal(days(make({ start: '2026-12-24T22:00', end: '2026-12-25T02:00' }), '2026-12-25', '2026-12-25').length, 1);
  assert.equal(days(make({ start: '2026-12-24T22:00', end: '2026-12-25T00:00' }), '2026-12-25', '2026-12-25').length, 0);
  assert.equal(days(make({ start: '2026-12-25T00:00', end: '2026-12-25T00:00' }), '2026-12-25', '2026-12-25').length, 1);
});

test('times with a zone become local time', () => {
  const [utc] = parseIcs(ics('DTSTART:20260701T120000Z', 'DTEND:20260701T130000Z')).events;
  assert.equal(toMoment(utc.start), Date.UTC(2026, 6, 1, 12));
  const [berlin] = parseIcs(ics('DTSTART;TZID=Europe/Berlin:20260701T140000', 'DURATION:PT1H30M')).events;
  assert.equal(toMoment(berlin.start), Date.UTC(2026, 6, 1, 12));
  assert.equal(toMoment(berlin.end), Date.UTC(2026, 6, 1, 13, 30));
  const [unknown] = parseIcs(ics('DTSTART;TZID="Custom: Zone":20260701T140000')).events;
  assert.equal(unknown.start, '2026-07-01T14:00');
});

test('what this app does not know stays in the file', () => {
  const text = ics('DTSTART:20260105T090000', 'SUMMARY:Board', 'ATTENDEE;CN="A: B":mailto:a@example.com', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR', 'X-COLOR:red').replace('VERSION:2.0', 'VERSION:2.0\r\nBEGIN:VTODO\r\nSUMMARY:Milk\r\nEND:VTODO');
  const calendar = parseIcs(text);
  assert.match(writeIcs(calendar), /RRULE:FREQ=MONTHLY;BYDAY=-1FR/); // untouched
  assert.match(writeIcs(calendar), /BEGIN:VTODO\r\nSUMMARY:Milk\r\nEND:VTODO/);
  const edited = writeIcs({ ...calendar, events: [editEvent(calendar.events[0], { title: 'Board meeting' })] });
  assert.match(edited, /SUMMARY:Board meeting/);
  assert.match(edited, /ATTENDEE;CN="A: B":mailto:a@example\.com/);
  assert.match(edited, /X-COLOR:red/);
  assert.equal(edited.match(/SUMMARY:/g)?.length, 2);
});

test('one changed repeat of a series replaces the original one', () => {
  const text = ics('DTSTART:20260105T090000', 'RRULE:FREQ=DAILY;COUNT=3').replace('END:VCALENDAR', 'BEGIN:VEVENT\r\nUID:1\r\nRECURRENCE-ID:20260106T090000\r\nDTSTART:20260106T150000\r\nEND:VEVENT\r\nEND:VCALENDAR');
  assert.deepEqual(occurrences(parseIcs(text).events, '2026-01-01', '2026-01-31').map((o) => o.start), ['2026-01-05T09:00', '2026-01-06T15:00', '2026-01-07T09:00']);
});

test('reminders', () => {
  const at = (text: string) => toMoment(text);
  const daily = make({ repeat: 'daily', remind: 30 });
  assert.deepEqual(remindersBetween([daily], at('2026-12-25T08:00'), at('2026-12-26T08:30')).map((r) => [r.start, r.at]), [
    ['2026-12-25T09:00', at('2026-12-25T08:30')], ['2026-12-26T09:00', at('2026-12-26T08:30')],
  ]);
  const birthday = make({ allDay: true, start: '2026-12-31', end: '2026-12-31', remind: -540 }); // at nine on the day
  assert.deepEqual(remindersBetween([birthday], at('2026-12-31T08:00'), at('2026-12-31T10:00')).map((r) => r.at), [at('2026-12-31T09:00')]);
  const early = make({ remind: 7 * 1440 });
  assert.deepEqual(remindersBetween([early], at('2026-12-17T08:59'), at('2026-12-17T09:00')).length, 1);
  assert.deepEqual(remindersBetween([make({})], 0, at('2030-01-01')), []);
});

test('damaged files do not break anything', () => {
  for (const text of ['', 'hello', 'BEGIN:VEVENT', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261399\nEND:VEVENT', ics('DTSTART:20260101', 'DTEND:20250101', 'RRULE:FREQ=DAILY;INTERVAL=0'), ics('DTSTART:20260101T000000', 'RRULE:FREQ=WEEKLY;BYDAY=XX')]) {
    const calendar = parseIcs(text);
    occurrences(calendar.events, '2026-01-01', '2026-12-31');
    parseIcs(writeIcs(calendar));
  }
});
