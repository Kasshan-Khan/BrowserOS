'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Share2, Save, Users, Circle, Code, FileText, X, UserPlus,
} from 'lucide-react';
import { useSocket } from '@/hooks/useSocket';
import { LineNumbers, countLines, moveNumbers } from '@/components/files/LineNumbers';
import { useAuthStore } from '@/store/auth.store';
import type { AppWindowProps } from '@/registry/app-registry';
import type * as YModule from 'yjs';
import { computeTextChange } from '@/lib/collab/text-diff';

// ─── Types ────────────────────────────────────────────────────────────────────

interface RemoteCursor {
  userId: string;
  username: string;
  line: number;
  column: number;
  color: string;
}

interface CollabSession {
  sessionId: string;
  fileId: string;
  fileName: string;
}

type CollabJoinResponse =
  | { ok: true; state: ArrayBuffer | Uint8Array }
  | { ok: false; error?: string };

const REMOTE_ORIGIN = 'remote';
const LOCAL_ORIGIN = 'local';

function toUint8Array(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

let yjsPromise: Promise<typeof YModule> | null = null;
const loadYjs = () => (yjsPromise ??= import('yjs'));

function updateHasChanges(Y: typeof YModule, update: Uint8Array): boolean {
  const decoded = Y.decodeUpdate(update);
  return decoded.structs.length > 0 || decoded.ds.clients.size > 0;
}

const CURSOR_COLORS = [
  '#f43f5e', '#8b5cf6', '#06b6d4', '#f59e0b', '#10b981', '#ec4899', '#6366f1',
];

// ─── Component ────────────────────────────────────────────────────────────────

export default function CollabEditor({ instanceId, appState, onStateChange, onClose }: AppWindowProps) {
  const socket = useSocket();
  const { user: currentUser } = useAuthStore();

  const [content, setContent] = useState((appState.content as string) ?? '');
  const [fileId, setFileId] = useState<string | null>((appState.fileId as string) ?? null);
  const [fileName, setFileName] = useState<string>((appState.fileName as string) ?? 'Untitled');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  // Collab state
  const [session, setSession] = useState<CollabSession | null>(
    appState.collabSession ? (appState.collabSession as CollabSession) : null
  );
  const [remoteCursors, setRemoteCursors] = useState<RemoteCursor[]>([]);
  const [participants, setParticipants] = useState<string[]>([]);
  const [showShareModal, setShowShareModal] = useState(false);
  const [friends, setFriends] = useState<Array<{ id: string; username: string; displayName: string }>>([]);

  // Typing into a file that is not there yet would replace what is in it
  const [loaded, setLoaded] = useState(!fileId);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const numbersRef = useRef<HTMLPreElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ─── Load file ──────────────────────────────────────────────────────────────

  useEffect(() => {
    if (fileId && !session) {
      fetch(`/api/fs/${fileId}`, { credentials: 'include' })
        .then((r) => r.json())
        .then(({ data }) => {
          if (data?.node) {
            setContent(data.node.content ?? '');
            setFileName(data.node.name);
            setLoaded(true);
          }
        })
        .catch(() => {});
    }
  }, [fileId, session]);

  // ─── Collaborative document (Yjs CRDT) ─────────────────────────────────────
  // Every edit is sent as a small Yjs update instead of the whole text, so
  // people typing at the same time merge cleanly instead of overwriting.

  const ydocRef = useRef<YModule.Doc | null>(null);
  const saveRef = useRef<(value: string) => void>(() => {});
  const appStateRef = useRef(appState);
  appStateRef.current = appState;
  const [collabReady, setCollabReady] = useState(false);
  const [collabError, setCollabError] = useState('');

  const scheduleAutosave = (value: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => saveRef.current(value), 2000);
  };

  useEffect(() => {
    if (!socket || !session) return;

    let stopped = false;
    let teardown: (() => void) | null = null;
    setCollabReady(false);
    setCollabError('');

    // Yjs is loaded in the browser only (never during server rendering)
    const startCollab = (Y: typeof YModule): (() => void) => {
      const sessionId = session.sessionId;
      const doc = new Y.Doc();
      const ytext = doc.getText('content');
      ydocRef.current = doc;
      let disposed = false;

      // Apply an update from the server and show it, keeping the local cursor
      // where it was relative to the surrounding text.
      const applyRemote = (update: Uint8Array) => {
        const ta = textareaRef.current;
        const hadFocus = !!ta && document.activeElement === ta;
        const relStart = ta ? Y.createRelativePositionFromTypeIndex(ytext, Math.min(ta.selectionStart, ytext.length)) : null;
        const relEnd = ta ? Y.createRelativePositionFromTypeIndex(ytext, Math.min(ta.selectionEnd, ytext.length)) : null;

        Y.applyUpdate(doc, update, REMOTE_ORIGIN);

        const text = ytext.toString();
        if (ta && ta.value !== text) {
          // Write to the DOM right away so the next keystroke is diffed
          // against what the user actually sees.
          ta.value = text;
          if (hadFocus && relStart && relEnd) {
            const start = Y.createAbsolutePositionFromRelativePosition(relStart, doc)?.index ?? text.length;
            const end = Y.createAbsolutePositionFromRelativePosition(relEnd, doc)?.index ?? start;
            ta.setSelectionRange(start, end);
          }
        }
        setContent(text);
        return text;
      };

      const onDocUpdate = (update: Uint8Array, origin: unknown) => {
        if (origin === REMOTE_ORIGIN) return;
        socket.emit('collab:update', { sessionId, update });
      };
      doc.on('update', onDocUpdate);

      const join = (attempt = 0) => {
        socket.timeout(5000).emit('collab:join', { sessionId }, (err: Error | null, res: CollabJoinResponse) => {
          if (disposed) return;
          if (err) {
            // No answer: retry a few times; a reconnect also triggers a re-join
            if (attempt < 3 && socket.connected) join(attempt + 1);
            return;
          }
          if (!res?.ok) {
            // Session ended or expired: fall back to normal editing
            setCollabError(res?.error ?? 'Could not join the session');
            setSession(null);
            onStateChange({ ...appStateRef.current, collabSession: null });
            return;
          }
          const serverState = toUint8Array(res.state);
          applyRemote(serverState);

          // Send whatever we have that the server doesn't (edits made offline)
          const missing = Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(serverState));
          if (updateHasChanges(Y, missing)) socket.emit('collab:update', { sessionId, update: missing });

          setCollabReady(true);
        });
      };

      const rejoin = () => join();
      if (socket.connected) join();
      socket.on('connect', rejoin); // re-join after a reconnect

      const onRemoteUpdate = ({ update }: { userId: string; update: ArrayBuffer | Uint8Array }) => {
        const text = applyRemote(toUint8Array(update));
        scheduleAutosave(text);
      };

      const onCursorMove = ({ userId, username, line, column }: {
        userId: string; username: string; line: number; column: number;
      }) => {
        if (userId === currentUser?.id) return;
        setRemoteCursors((prev) => {
          const existing = prev.find((c) => c.userId === userId);
          const color = existing?.color ?? CURSOR_COLORS[prev.length % CURSOR_COLORS.length];
          return [
            ...prev.filter((c) => c.userId !== userId),
            { userId, username, line, column, color },
          ];
        });
      };

      const onJoin = ({ username }: { userId: string; username: string }) => {
        setParticipants((prev) => [...new Set([...prev, username])]);
      };

      const onLeave = ({ userId, username }: { userId: string; username: string }) => {
        setParticipants((prev) => prev.filter((p) => p !== username));
        setRemoteCursors((prev) => prev.filter((c) => c.userId !== userId));
      };

      const onInvite = ({ sessionId: newSessionId, fileId: fId, fileName: fName }: {
        sessionId: string; fileId: string; fileName: string; fromDisplayName: string;
      }) => {
        // Auto-join if we receive an invite while editor is open
        setSession({ sessionId: newSessionId, fileId: fId, fileName: fName });
        setFileId(fId);
        setFileName(fName);
      };

      socket.on('collab:update', onRemoteUpdate);
      socket.on('collab:cursor_move', onCursorMove);
      socket.on('collab:join', onJoin);
      socket.on('collab:leave', onLeave);
      socket.on('collab:invite', onInvite);

      return () => {
        disposed = true;
        socket.emit('collab:leave', { sessionId });
        socket.off('connect', rejoin);
        socket.off('collab:update', onRemoteUpdate);
        socket.off('collab:cursor_move', onCursorMove);
        socket.off('collab:join', onJoin);
        socket.off('collab:leave', onLeave);
        socket.off('collab:invite', onInvite);
        doc.off('update', onDocUpdate);
        doc.destroy();
        ydocRef.current = null;
      };
    };

    loadYjs()
      .then((Y) => {
        if (!stopped) teardown = startCollab(Y);
      })
      .catch((err) => {
        console.error('[Collab] Failed to load the live editor:', err);
        if (!stopped) setCollabError('Could not load the live editor');
      });

    return () => {
      stopped = true;
      teardown?.();
      setCollabReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, session, currentUser?.id]);

  // ─── Handlers ───────────────────────────────────────────────────────────────

  const handleChange = (value: string) => {
    if (session) {
      const doc = ydocRef.current;
      if (!doc || !collabReady) return; // read-only until the first sync
      const ytext = doc.getText('content');
      const change = computeTextChange(ytext.toString(), value);
      if (change) {
        doc.transact(() => {
          if (change.deleteCount > 0) ytext.delete(change.index, change.deleteCount);
          if (change.insert) ytext.insert(change.index, change.insert);
        }, LOCAL_ORIGIN);
      }
    }

    setContent(value);
    setIsDirty(true);
    // Only a text without a file is kept in the window; a file has its own copy
    if (!fileId) onStateChange({ ...appState, content: value, fileName });

    // Auto-save
    if (fileId) scheduleAutosave(value);
  };

  const handleCursorMove = () => {
    if (!socket || !session || !textareaRef.current) return;
    const pos = textareaRef.current.selectionStart;
    const lines = content.substring(0, pos).split('\n');
    socket.emit('collab:cursor_move', {
      sessionId: session.sessionId,
      line: lines.length,
      column: lines[lines.length - 1].length,
    });
  };

  // Becomes false once the server refuses a save (no permission to the file).
  const canSaveRef = useRef(true);
  const liveSessionIdRef = useRef<string | null>(null);
  liveSessionIdRef.current = session?.sessionId ?? null;

  const save = useCallback(async (contentToSave: string) => {
    if (!fileId || !canSaveRef.current) return;
    setIsSaving(true);
    try {
      // In a live session the server saves its merged copy of the shared
      // document, so any member (not only the file's owner) can save it.
      const liveSessionId = liveSessionIdRef.current;
      const res = liveSessionId
        ? await fetch(`/api/social/collab?sessionId=${encodeURIComponent(liveSessionId)}`, {
            method: 'PUT',
            credentials: 'include',
          })
        : await fetch(`/api/fs/${fileId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ content: contentToSave }),
          });
      if (res.ok) {
        setIsDirty(false);
        setSaveMsg('Saved');
        setTimeout(() => setSaveMsg(''), 2000);
      } else if (res.status === 403 || res.status === 410 || (liveSessionId && res.status === 404)) {
        canSaveRef.current = false;
        setIsDirty(false);
        setSaveMsg(
          res.status === 410 ? 'The file was deleted'
            : liveSessionId ? 'Session ended: changes not saved'
            : 'Read-only: no permission to save'
        );
      } else {
        setSaveMsg('Save failed');
      }
    } catch {
      setSaveMsg('Save failed');
    } finally {
      setIsSaving(false);
    }
  }, [fileId]);

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    canSaveRef.current = true;
  }, [fileId, session?.sessionId]);

  const handleSaveAs = async () => {
    const name = prompt('File name:', fileName);
    if (!name) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/fs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name, type: 'FILE', content, mimeType: 'text/plain' }),
      });
      if (res.ok) {
        const { data } = await res.json();
        setFileId(data.node.id);
        setFileName(data.node.name);
        setIsDirty(false);
        const { content: _kept, ...rest } = appState;
        onStateChange({ ...rest, fileId: data.node.id, fileName: data.node.name });
        setSaveMsg('Saved');
        setTimeout(() => setSaveMsg(''), 2000);
      }
    } catch {
      setSaveMsg('Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const startCollab = async (inviteeId: string) => {
    if (!fileId) {
      alert('Save the file first before sharing.');
      return;
    }
    try {
      const res = await fetch('/api/social/collab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, inviteeId }),
      });
      if (res.ok) {
        const data = await res.json();
        setSession(data);
        onStateChange({ ...appState, collabSession: data });
        setShowShareModal(false);
      }
    } catch { /* */ }
  };

  const fetchFriends = async () => {
    try {
      const res = await fetch('/api/social/friends');
      if (res.ok) {
        const data = await res.json();
        const accepted = data.friendships
          .filter((f: any) => f.status === 'ACCEPTED')
          .map((f: any) => {
            const other = f.userId === currentUser?.id ? f.friend : f.user;
            return { id: other.id, username: other.username, displayName: other.displayName };
          });
        setFriends(accepted);
      }
    } catch { /* */ }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      if (fileId) save(content);
      else handleSaveAs();
    }
  };

  const lineCount = countLines(content);

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full" style={{ background: '#1a1a2e', color: '#e2e8f0' }}>
      {/* Toolbar */}
      <div
        className="flex items-center gap-2 px-3 py-1.5 shrink-0"
        style={{ background: 'rgba(0,0,0,0.3)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
      >
        <Code size={14} className="text-violet-400 shrink-0" />
        <span className="text-xs font-medium truncate max-w-[180px]" style={{ color: isDirty ? '#fbbf24' : '#e2e8f0' }}>
          {fileName}{isDirty ? ' •' : ''}
        </span>
        <div className="flex-1" />

        {/* Participants */}
        {session && (
          <div className="flex items-center gap-1 mr-2">
            {remoteCursors.map((c) => (
              <div key={c.userId} className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]" style={{ background: `${c.color}20`, color: c.color }}>
                <Circle size={6} fill={c.color} />
                {c.username}
              </div>
            ))}
          </div>
        )}

        {saveMsg && <span className="text-[11px] text-emerald-400">{saveMsg}</span>}

        {/* Share button */}
        <button
          onClick={() => { fetchFriends(); setShowShareModal(true); }}
          className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium hover:bg-white/10 transition-colors"
          style={{ color: session ? '#8b5cf6' : '#94a3b8' }}
          title="Share & collaborate"
        >
          <Share2 size={12} />
          {session ? 'Live' : 'Share'}
        </button>

        <button
          onClick={fileId ? () => save(content) : handleSaveAs}
          disabled={isSaving || (!isDirty && !!fileId)}
          className="px-2 py-1 rounded text-[11px] font-medium disabled:opacity-30 hover:bg-white/10 transition-colors"
          style={{ color: '#60a5fa' }}
        >
          {isSaving ? 'Saving…' : 'Save'}
        </button>
      </div>

      {/* Editor */}
      <div className="flex-1 overflow-hidden flex">
        {/* Line numbers */}
        <LineNumbers count={lineCount} numbers={numbersRef} />

        <div className="relative flex-1">
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => handleChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onClick={handleCursorMove}
            onKeyUp={handleCursorMove}
            readOnly={session ? !collabReady : !loaded}
            wrap="off"
            onScroll={moveNumbers(numbersRef)}
            className="w-full h-full resize-none outline-none p-3 font-mono text-sm leading-6"
            style={{ background: '#1a1a2e', color: '#e2e8f0', caretColor: '#8b5cf6', tabSize: 2 }}
            spellCheck={false}
            placeholder={session || loaded ? 'Start typing…' : 'Loading…'}
          />

          {/* Remote cursor indicators (shown as colored lines at the top) */}
          {remoteCursors.length > 0 && (
            <div className="absolute top-0 right-2 flex gap-1 p-1">
              {remoteCursors.map((c) => (
                <div key={c.userId} className="text-[9px] px-1.5 py-0.5 rounded-b font-medium" style={{ background: c.color, color: '#fff' }}>
                  {c.username} L{c.line}:{c.column}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Status bar */}
      <div
        className="px-3 py-1 text-[11px] flex items-center gap-4 shrink-0"
        style={{ borderTop: '1px solid rgba(255,255,255,0.06)', color: '#475569' }}
      >
        <span>Lines: {lineCount}</span>
        <span>Chars: {content.length}</span>
        {session && (
          <span className="flex items-center gap-1 text-violet-400">
            <Users size={10} />
            {collabReady ? `Collaborative (${remoteCursors.length + 1} editing)` : 'Connecting…'}
          </span>
        )}
        {!session && collabError && (
          <span className="text-amber-400">Live session ended: {collabError}</span>
        )}
        {fileId && <span className="text-emerald-400">●</span>}
      </div>

      {/* Share Modal */}
      {showShareModal && (
        <div className="absolute inset-0 flex items-center justify-center z-50" style={{ background: 'rgba(0,0,0,0.6)' }}>
          <div className="rounded-xl p-5 w-80" style={{ background: '#1e1e30', border: '1px solid rgba(255,255,255,0.1)' }}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <UserPlus size={14} className="text-violet-400" />
                Share with a friend
              </h3>
              <button onClick={() => setShowShareModal(false)} className="p-1 hover:bg-white/10 rounded">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {friends.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-4">No friends to invite</p>
              ) : (
                friends.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => startCollab(f.id)}
                    className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-white/5 transition-colors text-left"
                  >
                    <div className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold" style={{ background: 'linear-gradient(135deg, #8b5cf6, #06b6d4)' }}>
                      {f.displayName[0]?.toUpperCase() ?? '?'}
                    </div>
                    <div>
                      <div className="text-xs font-medium">{f.displayName}</div>
                      <div className="text-[10px] text-zinc-500">@{f.username}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
