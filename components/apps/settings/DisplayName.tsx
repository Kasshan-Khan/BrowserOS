'use client';

import { useState } from 'react';
import { useAuthStore } from '@/store/auth.store';

/** Changes the name others see. */
export function DisplayName() {
  const user = useAuthStore((s) => s.user);
  const [name, setName] = useState(user?.displayName ?? '');
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ displayName: name.trim() }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) return setMessage({ text: body?.details?.displayName?.[0] ?? body?.error ?? 'Your name could not be changed', ok: false });
      const current = useAuthStore.getState();
      if (current.user) current.setUser({ ...current.user, displayName: body.data.displayName });
      setName(body.data.displayName);
      setMessage({ text: 'Name changed', ok: true });
    } catch {
      setMessage({ text: 'Your name could not be changed: no connection', ok: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="p-4 rounded-xl space-y-2" style={{ background: 'rgba(255,255,255,0.04)' }}>
      <label className="block text-sm" htmlFor="display-name">Your name, as others see it</label>
      <div className="flex gap-2">
        <input
          id="display-name" value={name} onChange={(e) => { setName(e.target.value); setMessage(null); }} maxLength={60} autoComplete="name"
          className="flex-1 min-w-0 rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-1 ring-blue-400"
          style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.1)' }}
        />
        <button type="submit" disabled={busy || !name.trim() || name.trim() === user.displayName} className="px-3 py-1.5 rounded-lg text-sm disabled:opacity-40" style={{ background: 'rgba(137,180,250,0.15)', color: '#89b4fa' }}>Save</button>
      </div>
      {message && <p role="status" className="text-xs" style={{ color: message.ok ? '#a6e3a1' : '#f38ba8' }}>{message.text}</p>}
    </form>
  );
}
