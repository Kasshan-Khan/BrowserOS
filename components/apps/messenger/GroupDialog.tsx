'use client';

import { useState } from 'react';
import { WindowDialog } from '@/components/ui/WindowDialog';
import { showToast } from '@/components/ui/Toast';
import { otherPerson, type Friendship, type Person } from '@/lib/client/friends';

export interface Group { id: string; name: string; ownerId: string; members: { user: Person }[] }

const MAX_MEMBERS = 10;

/** Who is in a group; its owner can add and remove people. */
export function GroupDialog({ group, myId, friends, onLeave, onClose }: {
  group: Group;
  myId: string;
  friends: Friendship[];
  onLeave: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const isOwner = group.ownerId === myId;
  const members = group.members.map((m) => m.user);
  const addable = isOwner && members.length < MAX_MEMBERS
    ? friends.map(otherPerson).filter((f) => !members.some((m) => m.id === f.id))
    : [];

  // The list itself is updated by the event every member gets
  async function change(action: 'ADD_MEMBER' | 'REMOVE_MEMBER', memberId: string) {
    setBusy(true);
    const res = await fetch('/api/social/groups', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: group.id, action, memberId }),
    }).catch(() => null);
    if (!res?.ok) showToast({ type: 'error', message: (await res?.json().catch(() => null))?.error ?? 'The group could not be changed. Check your connection' });
    setBusy(false);
  }

  return (
    <WindowDialog title={group.name} onClose={onClose}>
      <h3 className="mb-1 text-xs" style={{ color: '#a6adc8' }}>{members.length} members</h3>
      <ul className="mb-3">
        {members.map((person) => (
          <li key={person.id} className="flex items-center justify-between gap-2 py-1.5">
            <span className="truncate">
              {person.displayName}
              {person.id === myId && ' (you)'}
              {person.id === group.ownerId && <span style={{ color: '#a6adc8' }}> · owner</span>}
            </span>
            {isOwner && person.id !== myId && (
              <button disabled={busy} onClick={() => change('REMOVE_MEMBER', person.id)} aria-label={`Remove ${person.displayName}`} className="shrink-0 px-2 py-1 rounded-md text-xs hover:bg-white/10 disabled:opacity-50" style={{ color: '#f38ba8' }}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {addable.length > 0 && (
        <>
          <h3 className="mb-1 text-xs" style={{ color: '#a6adc8' }}>Add a friend</h3>
          <ul className="mb-3 max-h-32 overflow-y-auto">
            {addable.map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="truncate">{person.displayName}</span>
                <button disabled={busy} onClick={() => change('ADD_MEMBER', person.id)} aria-label={`Add ${person.displayName}`} className="shrink-0 px-2 py-1 rounded-md text-xs hover:bg-white/10 disabled:opacity-50" style={{ color: '#89b4fa' }}>
                  Add
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex justify-between gap-2 pt-1">
        <button onClick={onLeave} className="px-3 py-1.5 rounded-lg" style={{ background: 'rgba(243,139,168,0.15)', color: '#f38ba8' }}>
          {isOwner ? 'Delete group…' : 'Leave group…'}
        </button>
        <button onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/10">Close</button>
      </div>
    </WindowDialog>
  );
}
