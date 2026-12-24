'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Download, FileText, RefreshCw, Send, Wifi, X } from 'lucide-react';
import { useSocket } from '@/hooks/useSocket';
import { usePresenceStore } from '@/store/presence.store';
import { filesFrom, useNotificationStore } from '@/store/notifications.store';
import { loadFriends, type Person } from '@/lib/client/friends';
import { openApp } from '@/lib/client/open-app';
import { onFsChanged, type NodeRef } from '@/lib/client/fs';
import { showToast } from '@/components/ui/Toast';

interface Transfer {
  id: string;
  fileName: string;
  fileSize: number;
  sender: { id: string; displayName: string };
}

interface OwnFile extends NodeRef { path: string; size: number }

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

const failed = async (res: Response | null, message: string) =>
  showToast({ type: 'error', message: (await res?.json().catch(() => null))?.error ?? `${message}. Check your connection and try again` });

const send = (method: 'POST' | 'PATCH', body: unknown) =>
  fetch('/api/social/airdrop', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);

const get = async <T,>(url: string): Promise<T | null> => {
  const res = await fetch(url, { credentials: 'include' }).catch(() => null);
  return res?.ok ? res.json() : null;
};

export default function AirDrop() {
  const socket = useSocket();
  const onlineUsers = usePresenceStore((s) => s.onlineUsers);

  const [friends, setFriends] = useState<Person[] | null>(null);
  const [to, setTo] = useState<Person | null>(null);
  const [files, setFiles] = useState<OwnFile[]>([]);
  const [fileId, setFileId] = useState('');
  const [incoming, setIncoming] = useState<Transfer[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [people, waiting] = await Promise.all([
      loadFriends().catch(() => null),
      get<{ transfers: Transfer[] }>('/api/social/airdrop'),
    ]);
    setFriends((now) => people ?? now ?? []);
    if (waiting) setIncoming(waiting.transfers);
  }, []);

  const loadFiles = useCallback(async () => {
    const body = await get<{ data: { nodes: OwnFile[] } }>('/api/fs/recent?limit=200');
    if (body) setFiles(body.data.nodes);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { void loadFiles(); return onFsChanged(loadFiles); }, [loadFiles]);

  useEffect(() => {
    if (!socket) return;
    const onRequest = ({ transfer }: { transfer: Transfer }) =>
      setIncoming((prev) => [transfer, ...prev.filter((t) => t.id !== transfer.id)]);
    const onComplete = ({ fileName }: { fileName: string }) => showToast({ type: 'success', message: `"${fileName}" was accepted` });
    const onRejected = ({ fileName }: { fileName: string }) => showToast({ type: 'info', message: `"${fileName}" was declined` });
    socket.on('airdrop:request', onRequest);
    socket.on('airdrop:complete', onComplete);
    socket.on('airdrop:rejected', onRejected);
    socket.on('connect', refresh);
    return () => {
      socket.off('airdrop:request', onRequest);
      socket.off('airdrop:complete', onComplete);
      socket.off('airdrop:rejected', onRejected);
      socket.off('connect', refresh);
    };
  }, [socket, refresh]);

  async function sendFile() {
    const file = files.find((f) => f.id === fileId);
    if (!to || !file) return;
    setBusy('send');
    const res = await send('POST', { receiverId: to.id, fileNodeId: file.id });
    setBusy(null);
    if (!res?.ok) return failed(res, 'The file could not be sent');
    showToast({ type: 'success', message: `"${file.name}" was sent. ${to.displayName} has to accept it` });
    setFileId('');
  }

  async function respond(transfer: Transfer, action: 'ACCEPT' | 'REJECT') {
    setBusy(transfer.id);
    const res = await send('PATCH', { transferId: transfer.id, action });
    setBusy(null);
    if (!res?.ok) return failed(res, 'That did not work');
    const rest = incoming.filter((t) => t.id !== transfer.id);
    setIncoming(rest);
    if (!rest.some((t) => t.sender.id === transfer.sender.id)) useNotificationStore.getState().remove(filesFrom(transfer.sender.id));
    if (action === 'ACCEPT') {
      const { node } = await res.json();
      showToast({
        type: 'success',
        message: `"${node.name}" is in your home folder`,
        action: { label: 'Show files', onClick: () => openApp('file-explorer') },
      });
    }
  }

  const isOnline = (friend: Person) => onlineUsers.has(friend.id);
  const online = friends?.filter(isOnline) ?? [];
  const people = [...online, ...(friends?.filter((f) => !isOnline(f)) ?? [])];

  return (
    <div className="flex flex-col h-full" style={{ background: '#0a0a1a', color: '#e4e4ef' }}>
      <div className="px-4 py-3 flex items-center gap-3 shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
        <Wifi size={18} className="text-cyan-400" />
        <div className="flex-1">
          <h2 className="text-sm font-semibold">AirDrop</h2>
          <p className="text-xs text-zinc-400">{online.length === 1 ? '1 friend' : `${online.length} friends`} online</p>
        </div>
        <button onClick={refresh} aria-label="Refresh" title="Refresh" className="p-1.5 hover:bg-white/10 rounded-md transition-colors">
          <RefreshCw size={14} className="text-zinc-400" />
        </button>
      </div>

      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-y-auto md:overflow-hidden">
        <div className="md:flex-1 flex flex-col items-center gap-4 p-4 md:overflow-y-auto">
          <Radar people={online} selected={to} onSelect={setTo} />

          <div className="w-full max-w-xs">
            {friends === null ? (
              <p className="text-center text-xs text-zinc-400">Loading…</p>
            ) : people.length === 0 ? (
              <div className="text-center text-xs text-zinc-400 space-y-2">
                <p>Files can be sent to friends. Add one in Messenger first.</p>
                <button onClick={() => openApp('messenger')} className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white">Open Messenger</button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-xs text-zinc-400">
                  Send to
                  <select
                    value={to?.id ?? ''} onChange={(e) => setTo(people.find((f) => f.id === e.target.value) ?? null)}
                    className="mt-1 w-full px-3 py-2 rounded-lg text-sm text-white" style={{ background: '#16162a', border: '1px solid rgba(255,255,255,0.1)' }}
                  >
                    <option value="">Choose a friend…</option>
                    {people.map((f) => <option key={f.id} value={f.id}>{f.displayName}{isOnline(f) ? '' : ' (offline: gets it later)'}</option>)}
                  </select>
                </label>
                <label className="block text-xs text-zinc-400">
                  File
                  <select
                    value={fileId} onChange={(e) => setFileId(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg text-sm text-white" style={{ background: '#16162a', border: '1px solid rgba(255,255,255,0.1)' }}
                  >
                    <option value="">{files.length === 0 ? 'You have no files yet' : 'Choose a file…'}</option>
                    {files.map((f) => <option key={f.id} value={f.id}>{f.path.replace(/^\//, '')} ({formatSize(f.size)})</option>)}
                  </select>
                </label>
                <button
                  onClick={sendFile} disabled={!to || !fileId || busy === 'send'}
                  className="w-full py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-opacity disabled:opacity-40"
                  style={{ background: 'linear-gradient(135deg, #0e7490, #2563eb)', color: '#fff' }}
                >
                  <Send size={14} />
                  {busy === 'send' ? 'Sending…' : 'Send file'}
                </button>
              </div>
            )}
          </div>
        </div>

        <section aria-label="Incoming files" className="md:w-60 shrink-0 flex flex-col border-t md:border-t-0 md:border-l border-white/10 md:min-h-0">
          <h3 className="px-3 py-2.5 text-xs font-semibold text-zinc-400 shrink-0 flex items-center gap-1.5">
            <Download size={12} /> Incoming
          </h3>
          <div className="flex-1 md:overflow-y-auto p-2 pt-0 space-y-2">
            {incoming.length === 0 ? (
              <p className="text-center text-zinc-400 text-xs py-6">No files waiting</p>
            ) : (
              incoming.map((t) => (
                <div key={t.id} className="p-2.5 rounded-lg space-y-2" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div className="flex items-start gap-2">
                    <FileText size={14} className="text-cyan-400 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate" title={t.fileName}>{t.fileName}</div>
                      <div className="text-xs text-zinc-400 truncate">{formatSize(t.fileSize)} from {t.sender.displayName}</div>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => respond(t, 'ACCEPT')} disabled={busy === t.id} aria-label={`Accept ${t.fileName}`}
                      className="flex-1 py-1.5 rounded text-xs font-medium bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-colors flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      <Check size={12} /> Accept
                    </button>
                    <button
                      onClick={() => respond(t, 'REJECT')} disabled={busy === t.id} aria-label={`Decline ${t.fileName}`}
                      className="flex-1 py-1.5 rounded text-xs font-medium bg-red-500/15 text-red-300 hover:bg-red-500/25 transition-colors flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      <X size={12} /> Decline
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/** The friends who are online, around the user. */
function Radar({ people, selected, onSelect }: { people: Person[]; selected: Person | null; onSelect: (friend: Person) => void }) {
  return (
    <div className="relative w-48 h-48 shrink-0">
      {[1, 0.7, 0.4].map((scale) => (
        <div key={scale} className="absolute inset-0 rounded-full" style={{ border: '1px solid rgba(6,182,212,0.15)', transform: `scale(${scale})` }} />
      ))}
      <div className="absolute inset-0 rounded-full motion-safe:animate-[spin_5.4s_linear_infinite]" style={{ background: 'conic-gradient(transparent 0deg, rgba(6,182,212,0.15) 30deg, transparent 60deg)' }} />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold" style={{ background: 'linear-gradient(135deg, #06b6d4, #3b82f6)', boxShadow: '0 0 20px rgba(6,182,212,0.4)' }}>
        You
      </div>
      {people.map((friend, i) => {
        const angle = (i / people.length) * 2 * Math.PI;
        const radius = 62 + (i % 2) * 14;
        const isSelected = selected?.id === friend.id;
        return (
          <button
            key={friend.id} onClick={() => onSelect(friend)} aria-pressed={isSelected} aria-label={`Send to ${friend.displayName}`} title={friend.displayName}
            className={`absolute w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold transition-transform ${isSelected ? 'ring-2 ring-cyan-400 scale-110' : 'hover:scale-105'}`}
            style={{
              top: `calc(50% + ${Math.sin(angle) * radius}px - 20px)`,
              left: `calc(50% + ${Math.cos(angle) * radius}px - 20px)`,
              background: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
            }}
          >
            {friend.displayName[0]?.toUpperCase() ?? '?'}
          </button>
        );
      })}
    </div>
  );
}
