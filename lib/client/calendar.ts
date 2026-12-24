import { showToast } from '@/components/ui/Toast';
import { emptyCalendar, parseIcs, remindersBetween, toMoment, writeIcs, type CalendarEvent, type Occurrence } from '@/lib/calendar/ics';
import { CALENDAR_FILE } from '@/lib/files';
import { createTextFile, listFolder, onNodeChanged } from '@/lib/client/fs';
import { notify } from '@/lib/client/notifications';
import { useCalendarStore } from '@/store/calendar.store';

// The calendar is one file, Calendar.ics in the home folder.

async function readFile(id: string): Promise<{ content: string; updatedAt: string } | null> {
  const res = await fetch(`/api/fs/${id}`, { credentials: 'include' });
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error();
  return (await res.json()).data.node;
}

const homeFolder = async () => (await listFolder(null))?.find((n) => n.name === 'home' && n.type === 'DIRECTORY');

async function findFile(): Promise<string | null> {
  const home = await homeFolder();
  if (!home) throw new Error();
  const files = await listFolder(home.id);
  if (!files) throw new Error();
  return files.find((n) => n.name === CALENDAR_FILE && n.type === 'FILE')?.id ?? null;
}

let loading: Promise<void> | null = null;

/** Loads the calendar; the id saves looking for the file. */
export function loadCalendar(knownId = useCalendarStore.getState().nodeId): Promise<void> {
  loading ??= (async () => {
    try {
      let nodeId = knownId;
      let file = nodeId ? await readFile(nodeId) : null;
      if (!file) {
        nodeId = await findFile();
        file = nodeId ? await readFile(nodeId) : null;
      }
      useCalendarStore.setState({
        status: 'ready', nodeId: file ? nodeId : null, version: file?.updatedAt ?? null,
        calendar: file ? parseIcs(file.content ?? '') : emptyCalendar(),
      });
    } catch {
      // Without a connection what is shown stays
      if (useCalendarStore.getState().status === 'idle') useCalendarStore.setState({ status: 'failed' });
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/** Another tab or device changed a file: loads the calendar again if it is that. */
function calendarFileChanged(node: { id: string; updatedAt?: string }): void {
  const { nodeId, version } = useCalendarStore.getState();
  if (node.id === nodeId && saving === 0 && (!node.updatedAt || node.updatedAt !== version)) void loadCalendar();
}

let saving = 0;
let queue: Promise<unknown> = Promise.resolve();

/**
 * Changes the events: shown at once, then made in the newest version of the
 * file, so that a change from another device in the meantime is not undone.
 */
export function changeEvents(change: (events: CalendarEvent[]) => CalendarEvent[]): Promise<boolean> {
  const { calendar } = useCalendarStore.getState();
  useCalendarStore.setState({ calendar: { ...calendar, events: change(calendar.events) } });
  saving++;
  const save = queue.then(async () => {
    const nodeId = useCalendarStore.getState().nodeId ?? (await findFile());
    const file = nodeId ? await readFile(nodeId) : null;
    const newest = file ? parseIcs(file.content ?? '') : emptyCalendar();
    const content = writeIcs({ ...newest, events: change(newest.events) });
    if (!nodeId || !file) {
      const home = await homeFolder();
      const made = (await createTextFile(home?.id ?? null, CALENDAR_FILE, content, 'text/calendar')) as { id: string; updatedAt?: string };
      useCalendarStore.setState({ nodeId: made.id, version: made.updatedAt ?? null });
      return;
    }
    const res = await fetch(`/api/fs/${nodeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ content }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error);
    useCalendarStore.setState({ nodeId, version: body.data.node.updatedAt });
  });
  queue = save.catch(() => {});
  return save.then(() => true, (err: Error) => {
    showToast({ type: 'error', message: `The change to your calendar was not saved${err.message && !(err instanceof TypeError) ? `: ${err.message}` : ': no connection'}`, duration: 6000 });
    return false;
  }).finally(() => {
    saving--;
    if (saving === 0) void loadCalendar();
  });
}

/** The events in another calendar file. */
export async function eventsIn(nodeId: string): Promise<CalendarEvent[] | null> {
  const file = await readFile(nodeId).catch(() => null);
  return file ? parseIcs(file.content ?? '').events : null;
}

// ─── Reminders ────────────────────────────────────────────────────────────────

const HOUR = 3_600_000;
const SHOWN_KEY = 'browseros:reminded';

export const timeOf = (text: string) => new Date(toMoment(text)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "Today at 15:00", "Tomorrow", "Friday 25 December at 15:00" */
export function whenText({ event, start }: Occurrence, now = new Date()): string {
  const day = new Date(toMoment(start.slice(0, 10)));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const away = Math.round((day.getTime() - today.getTime()) / (24 * HOUR));
  const name = away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  return event.allDay ? name : `${name} at ${timeOf(start)}`;
}

/** Reminds of events while the desktop is open; also of those that came due shortly before it was. */
export function startReminders(calendarId: string | null): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checked = Date.now() - 24 * HOUR;

  const check = () => {
    clearTimeout(timer);
    const { status, calendar } = useCalendarStore.getState();
    if (status !== 'ready') return;
    const now = Date.now();
    // Kept for this tab, so that loading the page again does not repeat them
    const shown: string[] = JSON.parse(sessionStorage.getItem(SHOWN_KEY) ?? '[]');
    for (const reminder of remindersBetween(calendar.events, checked, now)) {
      const id = `event:${reminder.event.id}:${reminder.start}`;
      const over = Math.max(toMoment(reminder.end) + (reminder.event.allDay ? 24 * HOUR : 0), reminder.at + HOUR / 12);
      if (over < now || shown.includes(id)) continue;
      shown.push(id);
      notify({ id, icon: '📅', text: `${reminder.event.title || 'Event'} · ${whenText(reminder)}`, appId: 'calendar' });
    }
    sessionStorage.setItem(SHOWN_KEY, JSON.stringify(shown.slice(-50)));
    checked = now;
    const next = remindersBetween(calendar.events, now, now + 24 * HOUR)[0];
    timer = setTimeout(check, Math.min(HOUR, next ? next.at - now + 50 : HOUR));
  };

  const unsubscribe = useCalendarStore.subscribe((s, before) => { if (s.calendar !== before.calendar || s.status !== before.status) check(); });
  // Timers stand still while the computer sleeps
  const visible = () => { if (document.visibilityState === 'visible') check(); };
  document.addEventListener('visibilitychange', visible);
  const stop = onNodeChanged(calendarFileChanged);
  if (calendarId) void loadCalendar(calendarId);
  return () => {
    stop();
    clearTimeout(timer);
    unsubscribe();
    document.removeEventListener('visibilitychange', visible);
  };
}
