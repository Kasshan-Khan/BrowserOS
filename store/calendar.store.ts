import { create } from 'zustand';
import type { Calendar } from '@/lib/calendar/ics';

interface CalendarState {
  status: 'idle' | 'ready' | 'failed';
  /** The file the calendar is kept in; null when there is none yet */
  nodeId: string | null;
  /** When the file was changed last, to know whether an event is about our own change */
  version: string | null;
  calendar: Calendar;
  /** A calendar file that was opened: its events can be added to the calendar */
  toImport: { id: string; name: string } | null;
}

/** The user's calendar, shared by the Calendar window and the reminders (lib/client/calendar.ts). */
export const useCalendarStore = create<CalendarState>(() => ({
  status: 'idle',
  nodeId: null,
  version: null,
  calendar: { events: [], other: [] },
  toImport: null,
}));
