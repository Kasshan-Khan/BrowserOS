'use client';

import { useState } from 'react';
import { useAuthStore } from '@/store/auth.store';

/** Starts a guest desktop, on the sign-in and sign-up pages. */
export function TryButton({ onError }: { onError: (message: string) => void }) {
  const setUser = useAuthStore((s) => s.setUser);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    onError('');
    try {
      const res = await fetch('/api/auth/guest', { method: 'POST', credentials: 'include' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Could not start a guest desktop');
      setUser(body.data.user);
      window.location.assign('/desktop');
    } catch (err) {
      onError(err instanceof TypeError ? 'No connection' : (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 pt-5 text-center" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="w-full py-2.5 rounded-lg text-sm font-semibold transition-all hover:bg-white/10 disabled:opacity-50"
        style={{ background: 'rgba(166,227,161,0.12)', color: '#a6e3a1', border: '1px solid rgba(166,227,161,0.35)' }}
      >
        {busy ? 'Preparing your desktop…' : 'Try it without an account'}
      </button>
      <p className="mt-2 text-xs" style={{ color: '#7f849c' }}>No email needed. The desktop is deleted after 24 hours unless you keep it.</p>
    </div>
  );
}
