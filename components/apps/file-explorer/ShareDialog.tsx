'use client';

import { useCallback, useEffect, useState } from 'react';
import { notifyFsChanged } from '@/lib/client/fs';
import { showToast } from '@/components/ui/Toast';
import { WindowDialog } from '@/components/ui/WindowDialog';
import { useAuthStore } from '@/store/auth.store';

interface Person { id: string; username: string; displayName: string }
type Level = 'VIEWER' | 'EDITOR';
interface Access { permissions: Array<{ user: Person; level: Level }>; inherited: Array<{ user: Person; level: Level; folder: string }> }

/** Pick friends who may view or edit a file or folder. Changes apply at once. */
export function ShareDialog({ node, onClose }: { node: { id: string; name: string; type: 'FILE' | 'DIRECTORY' }; onClose: () => void }) {
  const me = useAuthStore((s) => s.user?.id);
  const [friends, setFriends] = useState<Person[] | null>(null);
  const [access, setAccess] = useState<Access>({ permissions: [], inherited: [] });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [friendsRes, accessRes] = await Promise.all([
        fetch('/api/social/friends', { credentials: 'include' }),
        fetch(`/api/fs/${node.id}/permissions`, { credentials: 'include' }),
      ]);
      const [friendsBody, accessBody] = await Promise.all([friendsRes.json(), accessRes.json()]);
      if (!friendsRes.ok || !accessRes.ok) throw new Error(accessBody.error ?? friendsBody.error);
      setFriends(
        friendsBody.friendships
          .filter((f: { status: string }) => f.status === 'ACCEPTED')
          .map((f: { user: Person; friend: Person }) => (f.user.id === me ? f.friend : f.user))
      );
      setAccess(accessBody.data);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not load who has access');
    }
  }, [node.id, me]);

  useEffect(() => { load(); }, [load]);

  async function setLevel(person: Person, level: Level | '') {
    setSaving(person.id);
    try {
      const res = level
        ? await fetch(`/api/fs/${node.id}/permissions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ userId: person.id, level }),
          })
        : await fetch(`/api/fs/${node.id}/permissions?userId=${person.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast({ type: 'error', message: body?.error ?? 'Could not change access' });
      }
      await load();
      notifyFsChanged();
    } catch {
      showToast({ type: 'error', message: 'Could not change access: no connection' });
    } finally {
      setSaving(null);
    }
  }

  // Friends, then anyone else who has it (people in a group chat it was sent to)
  const levels = new Map(access.permissions.map((p) => [p.user.id, p.level]));
  const people = [...(friends ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName));
  for (const p of access.permissions) if (!people.some((f) => f.id === p.user.id)) people.push(p.user);

  return (
    <WindowDialog title={`Share "${node.name}"`} onClose={onClose}>
      {error ? (
        <p style={{ color: '#f38ba8' }}>{error}</p>
      ) : friends === null ? (
        <p style={{ color: '#7f849c' }}>Loading…</p>
      ) : (
        <>
          {people.length === 0 ? (
            <p style={{ color: '#a6adc8' }}>You can share with friends. Add some in Messenger first.</p>
          ) : (
            <ul className="space-y-1">
              {people.map((person) => (
                <li key={person.id} className="flex items-center gap-3 py-1">
                  <span
                    className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0"
                    style={{ background: '#89b4fa', color: '#1e1e2e' }}
                    aria-hidden
                  >
                    {person.displayName[0]?.toUpperCase() ?? '?'}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{person.displayName}</span>
                    <span className="block truncate text-xs" style={{ color: '#7f849c' }}>@{person.username}</span>
                  </span>
                  <select
                    aria-label={`Access for ${person.displayName}`}
                    value={levels.get(person.id) ?? ''}
                    disabled={saving !== null}
                    onChange={(e) => setLevel(person, e.target.value as Level | '')}
                    className="rounded-lg px-2 py-1 text-xs outline-none disabled:opacity-50"
                    style={{ background: '#313244', color: '#cdd6f4' }}
                  >
                    <option value="">No access</option>
                    <option value="VIEWER">Can view</option>
                    <option value="EDITOR">Can edit</option>
                  </select>
                </li>
              ))}
            </ul>
          )}
          {access.inherited.length > 0 && (
            <div className="mt-3 text-xs space-y-0.5" style={{ color: '#a6adc8' }}>
              {access.inherited.map((p) => (
                <p key={p.user.id + p.folder}>
                  {p.user.displayName} can {p.level === 'EDITOR' ? 'edit' : 'view'} it through the folder &ldquo;{p.folder}&rdquo;
                </p>
              ))}
            </div>
          )}
          {people.length > 0 && (
            <p className="mt-3 text-xs leading-relaxed" style={{ color: '#7f849c' }}>
              {node.type === 'DIRECTORY'
                ? 'Sharing a folder shares everything in it. People who can edit can also add, rename and delete files inside; deleted ones go to your Trash.'
                : 'People who can edit can change the text and the name. Only you can delete it.'}
            </p>
          )}
        </>
      )}
      <div className="flex justify-end mt-4">
        <button onClick={onClose} className="px-3 py-1.5 rounded-lg font-medium" style={{ background: '#89b4fa', color: '#11111b' }}>Done</button>
      </div>
    </WindowDialog>
  );
}
