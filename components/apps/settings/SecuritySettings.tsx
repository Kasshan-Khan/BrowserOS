'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { describeDevice } from '@/lib/device';
import { useAuthStore } from '@/store/auth.store';

interface Device {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
}

type Message = { type: 'ok' | 'error'; text: string } | null;

const devices = (n: number) => `${n} other ${n === 1 ? 'device' : 'devices'}`;

/** Change the password, and see and sign out signed-in devices. */
export function SecuritySettings() {
  const [sessions, setSessions] = useState<Device[] | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/sessions', { credentials: 'include' });
      if (!res.ok) throw new Error();
      const { data } = await res.json();
      setSessions(data.sessions);
      setCurrentId(data.currentSessionId);
    } catch {
      setMessage({ type: 'error', text: 'Your devices could not be loaded' });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function signOut(id?: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/auth/sessions${id ? `/${id}` : ''}`, { method: 'DELETE', credentials: 'include' });
      const body = await res.json().catch(() => null);
      setMessage(res.ok
        ? { type: 'ok', text: id ? 'Signed out that device' : `Signed out ${devices(body.data.ended)}` }
        : { type: 'error', text: body?.error ?? 'Could not sign out' });
      await load();
    } catch {
      setMessage({ type: 'error', text: 'Could not sign out: no connection' });
    } finally {
      setBusy(false);
    }
  }

  const isGuest = useAuthStore((s) => !!s.user?.guestUntil);
  const list = [...(sessions ?? [])].sort((a, b) =>
    a.id === currentId ? -1 : b.id === currentId ? 1 : b.lastSeenAt.localeCompare(a.lastSeenAt));

  return (
    <div className="space-y-8 max-w-xl">
      <h2 className="text-lg font-semibold">Security</h2>

      {isGuest
        ? <p className="text-sm" style={{ color: '#a6adc8' }}>This is a guest desktop. Choose &quot;Keep my desktop&quot; in the taskbar to set an email and a password.</p>
        : <PasswordForm onChanged={load} />}

      <section aria-labelledby="devices-title">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 id="devices-title" className="text-sm font-medium" style={{ color: '#6c7086' }}>SIGNED-IN DEVICES</h3>
          {list.length > 1 && (
            <button
              onClick={() => signOut()}
              disabled={busy}
              className="px-3 py-1 rounded-lg text-xs font-medium disabled:opacity-50"
              style={{ background: 'rgba(243,139,168,0.15)', color: '#f38ba8' }}
            >
              Sign out all other devices
            </button>
          )}
        </div>
        <Note message={message} />
        {sessions === null ? (
          <p className="text-sm" style={{ color: '#6c7086' }}>{message ? '' : 'Loading…'}</p>
        ) : (
          <ul className="space-y-2">
            {list.map((s) => {
              const device = describeDevice(s.userAgent);
              const isThis = s.id === currentId;
              return (
                <li key={s.id} className="flex items-center gap-3 p-3 rounded-xl" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span className="text-2xl" aria-hidden>{device.isPhone ? '📱' : '💻'}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">
                      {device.name}
                      {isThis && <span className="ml-2 px-1.5 py-0.5 rounded text-xs" style={{ background: 'rgba(166,227,161,0.15)', color: '#a6e3a1' }}>This device</span>}
                    </p>
                    <p className="text-xs break-words" style={{ color: '#7f849c' }}>
                      {/* lastSeenAt is saved at most once an hour */}
                      {isThis ? 'Active now' : `Active ${formatDistanceToNow(new Date(s.lastSeenAt), { addSuffix: true })}`}
                      {s.ipAddress && ` · ${s.ipAddress}`}
                      {` · signed in ${new Date(s.createdAt).toLocaleDateString()}`}
                    </p>
                  </div>
                  {!isThis && (
                    <button
                      onClick={() => signOut(s.id)}
                      disabled={busy}
                      aria-label={`Sign out ${device.name}`}
                      className="px-2.5 py-1 rounded-lg text-xs disabled:opacity-50 hover:bg-red-500/20 flex-shrink-0"
                      style={{ color: '#f38ba8' }}
                    >
                      Sign out
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function PasswordForm({ onChanged }: { onChanged: () => void }) {
  const email = useAuthStore((s) => s.user?.email);
  const empty = { current: '', next: '', repeat: '' };
  const [form, setForm] = useState(empty);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.next.length < 8) return setMessage({ type: 'error', text: 'The new password must be at least 8 characters' });
    if (form.next !== form.repeat) return setMessage({ type: 'error', text: 'The new passwords do not match' });
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ currentPassword: form.current, newPassword: form.next }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = Object.values((body?.details ?? {}) as Record<string, string[]>)[0]?.[0];
        return setMessage({ type: 'error', text: detail ?? body?.error ?? 'Could not change the password' });
      }
      setForm(empty);
      const { ended } = body.data;
      setMessage({ type: 'ok', text: `Password changed${ended > 0 ? `. Signed out ${devices(ended)}` : ''}` });
      onChanged();
    } catch {
      setMessage({ type: 'error', text: 'Could not change the password: no connection' });
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof form, label: string, autoComplete: string) => (
    <label className="block">
      <span className="block text-xs mb-1" style={{ color: '#a6adc8' }}>{label}</span>
      <input
        type="password"
        required
        maxLength={128}
        autoComplete={autoComplete}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="w-full px-3 py-2 rounded-lg text-sm outline-none focus:ring-1 focus:ring-[#89b4fa]"
        style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' }}
      />
    </label>
  );

  return (
    <form onSubmit={submit} aria-labelledby="password-title" className="space-y-3">
      <h3 id="password-title" className="text-sm font-medium" style={{ color: '#6c7086' }}>CHANGE PASSWORD</h3>
      <Note message={message} />
      {/* Tells password managers which account this is */}
      <input type="text" name="username" autoComplete="username" value={email ?? ''} readOnly hidden />
      {field('current', 'Current password', 'current-password')}
      {field('next', 'New password (at least 8 characters)', 'new-password')}
      {field('repeat', 'Repeat new password', 'new-password')}
      <button
        type="submit"
        disabled={busy}
        className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
        style={{ background: '#89b4fa', color: '#11111b' }}
      >
        {busy ? 'Changing…' : 'Change password'}
      </button>
      <p className="text-xs" style={{ color: '#7f849c' }}>Changing it signs out all your other devices.</p>
    </form>
  );
}

function Note({ message }: { message: Message }) {
  if (!message) return null;
  const ok = message.type === 'ok';
  return (
    <p
      role={ok ? 'status' : 'alert'}
      className="mb-3 text-sm px-3 py-2 rounded-lg"
      style={{ background: ok ? 'rgba(166,227,161,0.15)' : 'rgba(243,139,168,0.15)', color: ok ? '#a6e3a1' : '#f38ba8' }}
    >
      {message.text}
    </p>
  );
}
