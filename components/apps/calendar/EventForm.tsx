'use client';

import { useState } from 'react';
import { localText, toMoment, type CalendarEvent, type Repeat } from '@/lib/calendar/ics';
import { WindowDialog } from '@/components/ui/WindowDialog';

const REPEATS: Array<{ value: string; label: string; repeat: Repeat; interval: number }> = [
  { value: 'none', label: 'Does not repeat', repeat: 'none', interval: 1 },
  { value: 'daily', label: 'Every day', repeat: 'daily', interval: 1 },
  { value: 'weekly', label: 'Every week', repeat: 'weekly', interval: 1 },
  { value: 'weekly2', label: 'Every 2 weeks', repeat: 'weekly', interval: 2 },
  { value: 'monthly', label: 'Every month', repeat: 'monthly', interval: 1 },
  { value: 'yearly', label: 'Every year', repeat: 'yearly', interval: 1 },
];

const REMINDERS: Array<[number | null, string]> = [
  [null, 'No reminder'], [0, 'When it starts'], [5, '5 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'],
  [60, '1 hour before'], [1440, '1 day before'],
];
// Whole days start at midnight
const DAY_REMINDERS: Array<[number | null, string]> = [[null, 'No reminder'], [-540, 'On the day at 9:00'], [900, 'The day before at 9:00'], [10_080 - 540, 'A week before at 9:00']];

const field = 'w-full rounded-lg px-2.5 py-1.5 text-sm outline-none focus:ring-1 ring-blue-400';
const fieldStyle = { background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.1)', colorScheme: 'dark' } as const;

export function EventForm({ event, isNew, onSave, onDelete, onClose }: {
  event: CalendarEvent;
  isNew: boolean;
  onSave: (event: CalendarEvent) => void;
  onDelete: (onlyThis: boolean) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState(event);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const set = (changes: Partial<CalendarEvent>) => { setForm((f) => ({ ...f, ...changes })); setError(''); };

  // A new start moves the end along
  function setStart(start: string) {
    if (!start) return;
    const length = toMoment(form.end) - toMoment(form.start);
    const end = localText(new Date(toMoment(start) + length));
    set({ start, end: form.allDay ? end.slice(0, 10) : end, ...(form.days.length > 0 && { days: [] }) });
  }

  function setAllDay(allDay: boolean) {
    if (allDay) set({ allDay, start: form.start.slice(0, 10), end: form.end.slice(0, 10), remind: form.remind === null ? null : -540, skip: [] });
    else set({ allDay, start: `${form.start}T09:00`, end: `${form.end}T10:00`, remind: form.remind === null ? null : 15, skip: [] });
  }

  const known = REPEATS.find((r) => r.repeat === form.repeat && r.interval === form.interval && form.days.length <= 1);
  const reminders = form.allDay ? DAY_REMINDERS : REMINDERS;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) return setError('Give the event a name');
    if (!form.start || !form.end || form.end < form.start) return setError('The end is before the start');
    if (form.repeat !== 'none' && form.until && form.until < form.start.slice(0, 10)) return setError('The repeats end before the event starts');
    onSave({ ...form, title: form.title.trim(), location: form.location.trim(), notes: form.notes.trim() });
  }

  const type = form.allDay ? 'date' : 'datetime-local';
  return (
    <WindowDialog title={isNew ? 'New event' : 'Edit event'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <input autoFocus value={form.title} onChange={(e) => set({ title: e.target.value })} aria-label="Name" placeholder="Name" maxLength={200} className={field} style={fieldStyle} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.allDay} onChange={(e) => setAllDay(e.target.checked)} /> All day
        </label>
        <div className="grid grid-cols-1 gap-2">
          <label className="text-xs space-y-1"><span>Starts</span><input type={type} value={form.start} onChange={(e) => setStart(e.target.value)} required className={field} style={fieldStyle} /></label>
          <label className="text-xs space-y-1"><span>Ends</span><input type={type} value={form.end} onChange={(e) => set({ end: e.target.value })} required className={field} style={fieldStyle} /></label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs space-y-1"><span>Repeats</span>
            <select
              value={known?.value ?? 'custom'}
              onChange={(e) => {
                const chosen = REPEATS.find((r) => r.value === e.target.value);
                if (chosen) set({ repeat: chosen.repeat, interval: chosen.interval, days: [], count: null, skip: [], ...(chosen.repeat === 'none' && { until: null }) });
              }}
              className={field} style={fieldStyle}
            >
              {!known && <option value="custom">As set before</option>}
              {REPEATS.map((r) => <option key={r.value} value={r.value} style={{ background: '#181825' }}>{r.label}</option>)}
            </select>
          </label>
          {form.repeat !== 'none' && (
            <label className="text-xs space-y-1"><span>Until (optional)</span>
              <input type="date" value={form.until ?? ''} min={form.start.slice(0, 10)} onChange={(e) => set({ until: e.target.value || null, count: null })} className={field} style={fieldStyle} />
            </label>
          )}
        </div>
        <label className="block text-xs space-y-1"><span>Reminder</span>
          <select value={form.remind ?? ''} onChange={(e) => set({ remind: e.target.value === '' ? null : Number(e.target.value) })} className={field} style={fieldStyle}>
            {!reminders.some(([minutes]) => minutes === form.remind) && <option value={form.remind ?? ''}>{form.remind} minutes before</option>}
            {reminders.map(([minutes, label]) => <option key={label} value={minutes ?? ''} style={{ background: '#181825' }}>{label}</option>)}
          </select>
        </label>
        <input value={form.location} onChange={(e) => set({ location: e.target.value })} aria-label="Place" placeholder="Place" maxLength={200} className={field} style={fieldStyle} />
        <textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} aria-label="Notes" placeholder="Notes" rows={2} maxLength={5000} className={field} style={fieldStyle} />
        {!isNew && event.repeat !== 'none' && !deleting && <p className="text-xs" style={{ color: '#a6adc8' }}>Changes apply to every repeat of this event.</p>}
        {error && <p role="alert" className="text-xs" style={{ color: '#f38ba8' }}>{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {!isNew && (deleting ? (
            <>
              <button type="button" onClick={() => onDelete(true)} className="px-3 py-1.5 rounded-lg hover:bg-white/10" style={{ color: '#f38ba8' }}>Only this one</button>
              <button type="button" onClick={() => onDelete(false)} className="px-3 py-1.5 rounded-lg hover:bg-white/10 mr-auto" style={{ color: '#f38ba8' }}>All of them</button>
            </>
          ) : (
            <button type="button" onClick={() => (event.repeat === 'none' ? onDelete(false) : setDeleting(true))} className="px-3 py-1.5 rounded-lg hover:bg-white/10 mr-auto" style={{ color: '#f38ba8' }}>Delete</button>
          ))}
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/10">Cancel</button>
          <button type="submit" className="px-3 py-1.5 rounded-lg font-medium" style={{ background: '#89b4fa', color: '#11111b' }}>Save</button>
        </div>
      </form>
    </WindowDialog>
  );
}
