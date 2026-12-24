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
    <div className="auth-guest">
      <button type="button" onClick={start} disabled={busy} className="auth-button auth-button-plain">
        {busy ? 'Preparing your desktop…' : 'Try it without an account'}
      </button>
      <p>Deleted after 24 hours, unless you keep it.</p>
    </div>
  );
}
