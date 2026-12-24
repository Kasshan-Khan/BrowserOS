'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { WindowDialog } from '@/components/ui/WindowDialog';
import { timeLeft } from '@/lib/auth/guest';
import { useAuthStore } from '@/store/auth.store';

/** In the taskbar of a guest: how long the desktop stays, and how to keep it. */
export function GuestBadge() {
  const guestUntil = useAuthStore((s) => s.user?.guestUntil);
  const [open, setOpen] = useState(false);
  const [, refresh] = useState(0);

  useEffect(() => {
    if (!guestUntil) return;
    const timer = setInterval(() => refresh((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, [guestUntil]);

  if (!guestUntil) return null;
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Keep my desktop"
        title={`This guest desktop is deleted in ${timeLeft(guestUntil)}`}
        className="flex-shrink-0 mr-1 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap hover:brightness-110"
        style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}
      >
        Keep<span className="hidden sm:inline"> my desktop</span><span className="hidden sm:inline" style={{ opacity: 0.75 }}> · {timeLeft(guestUntil)} left</span>
      </button>
      {open && createPortal(
        <div className="fixed inset-0" style={{ zIndex: 100_000 }}><KeepDialog onClose={() => setOpen(false)} /></div>,
        document.body,
      )}
    </>
  );
}

const FIELDS = [
  { key: 'displayName', label: 'Display name', type: 'text', autoComplete: 'name' },
  { key: 'username', label: 'Username', type: 'text', autoComplete: 'username' },
  { key: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
  { key: 'password', label: 'Password', type: 'password', autoComplete: 'new-password' },
] as const;

function KeepDialog({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ displayName: '', username: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError('');
    try {
      const res = await fetch('/api/auth/guest/keep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(form),
      });
      if (res.ok) return window.location.reload(); // every app then knows the new name
      const body = await res.json().catch(() => null);
      if (body?.details) setErrors(body.details);
      else setError(body?.error ?? 'Could not create the account');
    } catch {
      setError('No connection');
    }
    setBusy(false);
  }

  return (
    <WindowDialog title="Keep my desktop" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p style={{ color: '#a6adc8' }}>Create an account and go on where you are: your files, windows and settings stay.</p>
        {error && <p role="alert" style={{ color: '#f38ba8' }}>{error}</p>}
        {FIELDS.map(({ key, label, type, autoComplete }) => (
          <label key={key} className="block">
            <span className="block mb-1 text-xs">{label}</span>
            <input
              type={type}
              required
              autoComplete={autoComplete}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              className="w-full px-3 py-2 rounded-lg outline-none"
              style={{ background: 'rgba(255,255,255,0.05)', border: `1px solid ${errors[key] ? 'rgba(243,139,168,0.6)' : 'rgba(255,255,255,0.1)'}` }}
            />
            {errors[key] && <span className="block mt-1 text-xs" style={{ color: '#f38ba8' }}>{errors[key][0]}</span>}
          </label>
        ))}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/10">Not now</button>
          <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg font-medium disabled:opacity-50" style={{ background: '#89b4fa', color: '#11111b' }}>
            {busy ? 'Creating…' : 'Create account'}
          </button>
        </div>
      </form>
    </WindowDialog>
  );
}
