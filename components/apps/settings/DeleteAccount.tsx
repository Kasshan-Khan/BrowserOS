'use client';

import { useState } from 'react';
import { WindowDialog } from '@/components/ui/WindowDialog';
import { useAuthStore } from '@/store/auth.store';

/** Deletes the account (or the guest desktop) with everything in it. */
export function DeleteAccount() {
  const user = useAuthStore((s) => s.user);
  const [asking, setAsking] = useState(false);
  if (!user) return null;
  const isGuest = !!user.guestUntil;

  return (
    <section aria-labelledby="delete-title" className="p-4 rounded-xl space-y-2" style={{ background: 'rgba(243,139,168,0.06)', border: '1px solid rgba(243,139,168,0.2)' }}>
      <h3 id="delete-title" className="text-sm font-medium">{isGuest ? 'Delete this desktop' : 'Delete account'}</h3>
      <p className="text-xs leading-relaxed" style={{ color: '#a6adc8' }}>
        {isGuest
          ? 'Deletes this guest desktop and its files now, without waiting for the 24 hours.'
          : 'Deletes your files, notes, calendar, messages and friends for good. Files you shared disappear for the others too.'}
      </p>
      <button onClick={() => setAsking(true)} className="px-3 py-1.5 rounded-lg text-sm" style={{ background: 'rgba(243,139,168,0.15)', color: '#f38ba8' }}>
        {isGuest ? 'Delete desktop…' : 'Delete account…'}
      </button>
      {asking && <DeleteDialog isGuest={isGuest} email={user.email} onClose={() => setAsking(false)} />}
    </section>
  );
}

function DeleteDialog({ isGuest, email, onClose }: { isGuest: boolean; email: string; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/me', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ password }),
      });
      // A full page load: nothing of this user stays in memory
      if (res.ok) return window.location.assign('/login?deleted=1');
      setError((await res.json().catch(() => null))?.error ?? 'It could not be deleted. Try again.');
    } catch {
      setError('It could not be deleted: no connection');
    }
    setBusy(false);
  }

  return (
    <WindowDialog title={isGuest ? 'Delete this desktop?' : 'Delete your account?'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="leading-relaxed" style={{ color: '#a6adc8' }}>
          Everything in it is deleted for good. This cannot be undone, and nothing goes to the Trash. Download the files you want to keep first.
        </p>
        {/* Tells password managers which account this is */}
        {!isGuest && <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />}
        {!isGuest && (
          <label className="block">
            <span className="block mb-1 text-xs">Your password</span>
            <input
              type="password" required autoFocus maxLength={128} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg outline-none focus:ring-1 focus:ring-[#89b4fa]"
              style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' }}
            />
          </label>
        )}
        {error && <p role="alert" style={{ color: '#f38ba8' }}>{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/10">Cancel</button>
          <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg font-medium disabled:opacity-50" style={{ background: '#f38ba8', color: '#11111b' }}>
            {busy ? 'Deleting…' : 'Delete for good'}
          </button>
        </div>
      </form>
    </WindowDialog>
  );
}
