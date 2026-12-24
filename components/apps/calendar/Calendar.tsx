'use client';

import { useEffect, useMemo, useState } from 'react';
import { addDays, editEvent, localText, newEventId, occurrences, toMoment, type CalendarEvent, type Occurrence } from '@/lib/calendar/ics';
import { changeEvents, eventsIn, loadCalendar, timeOf, whenText } from '@/lib/client/calendar';
import { ConfirmDialog } from '@/components/ui/WindowDialog';
import { showToast } from '@/components/ui/Toast';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useCalendarStore } from '@/store/calendar.store';
import { EventForm } from './EventForm';

const dayText = (day: string, options: Intl.DateTimeFormatOptions) => new Date(toMoment(day)).toLocaleDateString([], options);

/** 0 is Sunday; depends on the language and country of the browser. */
function firstWeekday(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
}

function newEvent(day: string): CalendarEvent {
  // Today: the next full hour; other days: nine o'clock
  const now = localText(new Date());
  const hour = day === now.slice(0, 10) ? Math.min(23, Number(now.slice(11, 13)) + 1) : 9;
  const start = `${day}T${String(hour).padStart(2, '0')}:00`;
  return {
    id: newEventId(), title: '', allDay: false, start, end: localText(new Date(toMoment(start) + 3_600_000)), repeat: 'none', interval: 1,
    until: null, count: null, days: [], skip: [], remind: 15, location: '', notes: '',
  };
}

export default function Calendar() {
  const isMobile = useIsMobile();
  const { status, calendar, toImport, nodeId } = useCalendarStore();
  const [today, setToday] = useState(() => localText(new Date()).slice(0, 10));
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [editing, setEditing] = useState<{ event: CalendarEvent; isNew: boolean; start: string } | null>(null);
  const [importing, setImporting] = useState<{ name: string; events: CalendarEvent[] } | null>(null);
  const [weekStart] = useState(firstWeekday);

  useEffect(() => {
    void loadCalendar();
    const timer = setInterval(() => setToday(localText(new Date()).slice(0, 10)), 60_000);
    return () => clearInterval(timer);
  }, []);

  // A calendar file was opened: offer to add its events
  useEffect(() => {
    if (!toImport || status !== 'ready') return;
    useCalendarStore.setState({ toImport: null });
    if (toImport.id === nodeId) return;
    void eventsIn(toImport.id).then((events) => {
      if (!events) showToast({ type: 'error', message: `"${toImport.name}" could not be opened` });
      else if (events.length === 0) showToast({ type: 'info', message: `There are no events in "${toImport.name}"` });
      else setImporting({ name: toImport.name, events });
    });
  }, [toImport, status, nodeId]);

  const days = useMemo(() => {
    const first = `${month}-01`;
    const weekday = new Date(toMoment(first)).getDay();
    const start = addDays(first, -((weekday - weekStart + 7) % 7));
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [month, weekStart]);

  const byDay = useMemo(() => {
    const map = new Map<string, Occurrence[]>();
    for (const o of occurrences(calendar.events, days[0], days[41])) {
      // Until midnight means: not on the next day
      const last = !o.event.allDay && o.end > o.start && o.end.endsWith('T00:00') ? addDays(o.end, -1) : o.end.slice(0, 10);
      for (let day = o.start.slice(0, 10) < days[0] ? days[0] : o.start.slice(0, 10); day <= last && day <= days[41]; day = addDays(day, 1)) {
        map.set(day, [...(map.get(day) ?? []), o]);
      }
    }
    return map;
  }, [calendar.events, days]);

  const next = useMemo(() => {
    const now = localText(new Date());
    return occurrences(calendar.events, today, addDays(today, 60)).filter((o) => (o.event.allDay ? o.end >= today : o.end >= now)).slice(0, 5);
  }, [calendar.events, today]);

  const show = (day: string) => { setSelected(day); setMonth(day.slice(0, 7)); };
  const turn = (by: number) => {
    const [y, m] = month.split('-').map(Number);
    const target = new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
    setMonth(target);
    setSelected(target === today.slice(0, 7) ? today : `${target}-01`);
  };

  function handleKeyDown(e: React.KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const day = addDays(selected, step);
    show(day);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus());
  }

  function save(event: CalendarEvent) {
    setEditing(null);
    show(event.start.slice(0, 10));
    void changeEvents((events) => (events.some((e) => e.id === event.id)
      ? events.map((e) => (e.id === event.id ? editEvent(e, { ...event, source: e.source }) : e))
      : [...events, editEvent(event, {})]));
  }

  function remove(event: CalendarEvent, start: string, onlyThis: boolean) {
    setEditing(null);
    void changeEvents((events) => (onlyThis
      ? events.map((e) => (e.id === event.id ? editEvent(e, { skip: [...e.skip, start] }) : e))
      // Also the changed repeats of a series
      : events.filter((e) => e.id !== event.id && !e.id.startsWith(`${event.id}/`))));
  }

  if (status !== 'ready') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-sm" style={{ background: '#1e1e2e', color: '#a6adc8' }}>
        {status === 'failed' ? (
          <>
            Your calendar could not be loaded.
            <button onClick={() => void loadCalendar()} className="px-3 py-1.5 rounded-lg" style={{ background: 'rgba(137,180,250,0.15)', color: '#89b4fa' }}>Try again</button>
          </>
        ) : 'Loading…'}
      </div>
    );
  }

  const list = (items: Occurrence[], withDay: boolean) => items.map((o) => (
    <li key={`${o.event.id} ${o.start}`}>
      <button onClick={() => setEditing({ event: o.event, isNew: false, start: o.start })} className="w-full text-left rounded-lg px-3 py-2 hover:bg-white/10" style={{ background: 'rgba(255,255,255,0.04)', borderLeft: '3px solid #89b4fa' }}>
        <span className="block text-sm font-medium break-words">{o.event.title || 'Event'}{o.event.repeat !== 'none' && <span title="Repeats" style={{ color: '#a6adc8' }}> ↻</span>}</span>
        <span className="block text-xs" style={{ color: '#a6adc8' }}>
          {withDay ? whenText(o) : o.event.allDay ? 'All day' : `${timeOf(o.start)} – ${timeOf(o.end)}`}
          {o.event.location && ` · ${o.event.location}`}
        </span>
      </button>
    </li>
  ));

  return (
    <div className={`relative h-full flex ${isMobile ? 'flex-col overflow-y-auto' : ''}`} style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div className={`flex flex-col min-w-0 p-3 gap-2 ${isMobile ? '' : 'flex-1'}`}>
        <div className="flex items-center gap-1">
          <h2 className="text-lg font-semibold flex-1 truncate" aria-live="polite">{dayText(`${month}-01`, { month: 'long', year: 'numeric' })}</h2>
          <button onClick={() => show(today)} className="px-3 py-1 rounded-lg text-sm hover:bg-white/10">Today</button>
          <button onClick={() => turn(-1)} aria-label="Previous month" className="w-8 h-8 rounded-lg hover:bg-white/10">‹</button>
          <button onClick={() => turn(1)} aria-label="Next month" className="w-8 h-8 rounded-lg hover:bg-white/10">›</button>
        </div>
        <div className="grid grid-cols-7 text-xs text-center" style={{ color: '#a6adc8' }}>
          {days.slice(0, 7).map((day) => <span key={day}>{dayText(day, { weekday: 'short' })}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1 flex-1 min-h-0" style={{ gridTemplateRows: `repeat(6, minmax(${isMobile ? 44 : 0}px, 1fr))` }} onKeyDown={handleKeyDown}>
          {days.map((day) => {
            const events = byDay.get(day) ?? [];
            return (
              <button
                key={day}
                data-day={day}
                tabIndex={day === selected ? 0 : -1}
                aria-pressed={day === selected}
                aria-label={`${dayText(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${events.length > 0 ? `, ${events.length} ${events.length === 1 ? 'event' : 'events'}` : ''}`}
                onClick={() => setSelected(day)}
                onDoubleClick={() => setEditing({ event: newEvent(day), isNew: true, start: '' })}
                className="rounded-lg p-1 flex flex-col items-stretch gap-0.5 overflow-hidden text-left hover:bg-white/10"
                style={{
                  background: day === selected ? 'rgba(137,180,250,0.15)' : 'rgba(255,255,255,0.03)',
                  outline: day === selected ? '1px solid rgba(137,180,250,0.5)' : undefined,
                  opacity: day.startsWith(month) ? 1 : 0.45,
                }}
              >
                <span className="text-xs w-6 h-6 flex-shrink-0 flex items-center justify-center rounded-full" style={day === today ? { background: '#89b4fa', color: '#11111b', fontWeight: 700 } : undefined}>
                  {Number(day.slice(8))}
                </span>
                {isMobile
                  ? events.length > 0 && <span className="w-1.5 h-1.5 rounded-full self-center" style={{ background: '#89b4fa' }} />
                  : events.slice(0, 3).map((o) => (
                    <span key={`${o.event.id} ${o.start}`} className="truncate rounded px-1 text-[11px] leading-4 flex-shrink-0" style={{ background: 'rgba(137,180,250,0.2)' }}>{o.event.title || 'Event'}</span>
                  ))}
                {!isMobile && events.length > 3 && <span className="text-[10px] px-1" style={{ color: '#a6adc8' }}>+{events.length - 3} more</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className={`flex flex-col gap-3 p-3 ${isMobile ? '' : 'w-64 flex-shrink-0 overflow-y-auto'}`} style={isMobile ? undefined : { borderLeft: '1px solid rgba(255,255,255,0.08)' }}>
        <button onClick={() => setEditing({ event: newEvent(selected), isNew: true, start: '' })} className="px-3 py-2 rounded-lg text-sm font-medium" style={{ background: '#89b4fa', color: '#11111b' }}>New event</button>
        <section aria-label="Selected day">
          <h3 className="text-sm font-semibold mb-2">{dayText(selected, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
          <ul className="space-y-1.5">{list(byDay.get(selected) ?? [], false)}</ul>
          {!byDay.has(selected) && <p className="text-xs" style={{ color: '#a6adc8' }}>Nothing planned</p>}
        </section>
        {next.length > 0 && (
          <section aria-label="Next events">
            <h3 className="text-sm font-semibold mb-2">Next</h3>
            <ul className="space-y-1.5">{list(next, true)}</ul>
          </section>
        )}
      </div>

      {editing && (
        <EventForm
          event={editing.event}
          isNew={editing.isNew}
          onSave={save}
          onDelete={(onlyThis) => remove(editing.event, editing.start, onlyThis)}
          onClose={() => setEditing(null)}
        />
      )}
      {importing && (
        <ConfirmDialog
          title={`Add ${importing.events.length === 1 ? 'this event' : `${importing.events.length} events`} to your calendar?`}
          message={`${importing.events.slice(0, 5).map((e) => e.title || 'Event').join(', ')}${importing.events.length > 5 ? '…' : ''} (from "${importing.name}")`}
          confirmLabel="Add"
          onClose={() => setImporting(null)}
          onConfirm={() => {
            const added = importing.events;
            show(added[0].start.slice(0, 10));
            // Events that were added before are replaced
            void changeEvents((events) => [...events.filter((e) => !added.some((a) => a.id === e.id)), ...added]);
          }}
        />
      )}
    </div>
  );
}
