'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppWindowProps } from '@/registry/app-registry';
import { useIsMobile } from '@/hooks/useIsMobile';
import { showToast } from '@/components/ui/Toast';
import { createTextFile, deleteNodes, ensureHomeFolder, listFolder, notifyFsChanged, onFsChanged, type NodeRef } from '@/lib/client/fs';
import { TextSaver, type SaveStatus } from '@/lib/client/text-saver';
import { freeNoteName, isNamedAfter, noteLabel, noteTitle, NOTES_FOLDER, NOTE_EXTENSION } from '@/lib/notes';

type NoteFile = NodeRef & { updatedAt?: string };

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'Saved', unsaved: '', saving: 'Saving…',
  error: 'Not saved yet: trying again', gone: 'This note was deleted',
};

const isNote = (n: NodeRef) => n.type === 'FILE' && !n.storageKey && n.name.endsWith(NOTE_EXTENSION);
const newestFirst = (a: NoteFile, b: NoteFile) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');

// Notes used to be kept in the window and were lost when it was closed. Those
// still found there become files, once.
const moving = new Set<string>();
async function moveOldNotes(old: Array<{ content?: unknown }>, folderId: string): Promise<typeof old> {
  const left: typeof old = [];
  for (const note of [...old].reverse()) {
    const text = typeof note.content === 'string' ? note.content : '';
    if (!text.trim()) continue;
    try {
      await createTextFile(folderId, noteTitle(text) + NOTE_EXTENSION, text);
    } catch {
      left.unshift(note);
    }
  }
  return left;
}

export default function Notes({ instanceId, appState, onStateChange }: AppWindowProps) {
  const isMobile = useIsMobile();
  const [folderId, setFolderId] = useState<string | null>(null);
  const [notes, setNotes] = useState<NoteFile[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>((appState.selectedId as string) ?? null);
  const [text, setText] = useState<string | null>(null); // null: loading
  const [readOnly, setReadOnly] = useState(false);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState(false);
  const saver = useRef<TextSaver | null>(null);
  const notesRef = useRef<NoteFile[]>([]);
  notesRef.current = notes ?? [];

  // ─── The list ─────────────────────────────────────────────────────────────

  const loadList = useCallback(async (id: string) => {
    const nodes = await listFolder(id).catch(() => null);
    if (nodes) setNotes((nodes as NoteFile[]).filter(isNote).sort(newestFirst));
    return nodes;
  }, []);

  const oldNotes = useRef(appState.notes);
  useEffect(() => {
    let closed = false;
    (async () => {
      const found = await ensureHomeFolder(NOTES_FOLDER).catch(() => null);
      if (closed) return;
      if (!found) return setFailed(true);
      const old = oldNotes.current;
      if (Array.isArray(old) && old.length > 0 && !moving.has(instanceId)) {
        moving.add(instanceId);
        const left = await moveOldNotes(old, found.folder.id);
        moving.delete(instanceId);
        oldNotes.current = left;
        onStateChange(left.length > 0 ? { notes: left } : {});
        if (left.length > 0) showToast({ type: 'error', message: 'Some notes could not be saved as files yet. Open Notes again to retry.' });
      }
      await loadList(found.folder.id);
      if (!closed) setFolderId(found.folder.id);
    })();
    return () => { closed = true; };
  }, [instanceId, loadList, onStateChange]);

  useEffect(() => (folderId ? onFsChanged(() => void loadList(folderId)) : undefined), [folderId, loadList]);

  // ─── The open note ────────────────────────────────────────────────────────

  useEffect(() => {
    if (!selectedId) return;
    let closed = false;
    let savedText = '';
    setText(null);
    setStatus('saved');

    /** Names the file after its first line, unless it was given a name of its own. */
    const rename = async (before: string, after: string) => {
      const note = notesRef.current.find((n) => n.id === selectedId);
      if (!note || noteTitle(before) === noteTitle(after) || !isNamedAfter(note.name, before)) return;
      const name = freeNoteName(noteTitle(after), notesRef.current.filter((n) => n.id !== selectedId).map((n) => n.name));
      const res = await fetch(`/api/fs/${selectedId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name }),
      }).catch(() => null);
      if (res?.ok) setNotes((list) => list && list.map((n) => (n.id === selectedId ? { ...n, name } : n)));
    };

    const current = new TextSaver(selectedId, (next, saved) => {
      if (!closed) setStatus(next);
      if (saved === undefined) return;
      const before = savedText;
      savedText = saved;
      void rename(before, saved).then(() => notifyFsChanged());
    });
    saver.current = current;

    const load = async () => {
      if (current.hasUnsaved) return;
      const res = await fetch(`/api/fs/${selectedId}`, { credentials: 'include' }).catch(() => null);
      if (closed || current.hasUnsaved || !res) return;
      if (res.status === 403 || res.status === 404) return setSelectedId(null);
      if (!res.ok) return;
      const { data } = await res.json();
      if (closed || current.hasUnsaved) return;
      savedText = data.node.content ?? '';
      setReadOnly(data.access === 'VIEWER');
      setText(savedText);
    };
    void load();
    const stop = onFsChanged(() => void load());
    const leaving = () => { if (document.visibilityState === 'hidden') void current.flush(true); };
    document.addEventListener('visibilitychange', leaving);
    return () => {
      closed = true;
      stop();
      document.removeEventListener('visibilitychange', leaving);
      void current.flush(); // goes on after the window is closed
    };
  }, [selectedId]);

  function select(id: string | null) {
    setSelectedId(id);
    onStateChange({ ...(Array.isArray(oldNotes.current) && oldNotes.current.length > 0 && { notes: oldNotes.current }), selectedId: id });
  }

  async function createNote() {
    if (!folderId) return;
    try {
      const node = await createTextFile(folderId, noteTitle('') + NOTE_EXTENSION);
      setNotes((list) => [node, ...(list ?? []).filter((n) => n.id !== node.id)]);
      setQuery('');
      select(node.id);
    } catch (err) {
      showToast({ type: 'error', message: (err as Error).message || 'Could not create the note' });
    }
  }

  async function deleteNote(note: NoteFile) {
    if (note.id === selectedId) await saver.current?.flush();
    const deleted = await deleteNodes([note]);
    if (deleted.length === 0) return;
    setNotes((list) => list && list.filter((n) => n.id !== note.id));
    if (note.id === selectedId) select(null);
  }

  function edit(value: string) {
    setText(value);
    saver.current?.edit(value);
  }

  const shown = (notes ?? []).filter((n) => noteLabel(n.name).toLowerCase().includes(query.trim().toLowerCase()));
  const selected = notes?.find((n) => n.id === selectedId);
  const showList = !isMobile || !selectedId;
  const showEditor = !isMobile || !!selectedId;

  return (
    <div className="flex h-full" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      {/* Sidebar */}
      {showList && (
        <div className={`${isMobile ? 'w-full' : 'w-52'} flex flex-col flex-shrink-0`} style={{ borderRight: '1px solid rgba(255,255,255,0.08)' }}>
          <div className="px-3 py-2 flex items-center gap-2" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes"
              aria-label="Search notes"
              className="flex-1 min-w-0 rounded px-2 py-1 text-xs outline-none"
              style={{ background: 'rgba(255,255,255,0.06)' }}
            />
            <button
              onClick={createNote}
              disabled={!folderId}
              className="w-6 h-6 rounded flex items-center justify-center text-lg hover:bg-white/10 disabled:opacity-40"
              title="New note"
              aria-label="New note"
            >+</button>
          </div>

          <div className="flex-1 overflow-auto py-1" role="list" aria-label="Notes">
            {failed ? (
              <p className="text-xs text-center py-6 px-3" style={{ color: '#f38ba8' }}>Your notes could not be loaded. Close Notes and open it again.</p>
            ) : notes === null ? (
              <p className="text-xs text-center py-6" style={{ color: '#a6adc8' }}>Loading…</p>
            ) : shown.length === 0 ? (
              <p className="text-xs text-center py-6" style={{ color: '#a6adc8' }}>{query ? 'Nothing found' : 'No notes yet'}</p>
            ) : (
              shown.map((note) => (
                <div
                  key={note.id}
                  role="listitem"
                  className="group relative"
                  style={{
                    background: selectedId === note.id ? 'rgba(137,180,250,0.15)' : 'transparent',
                    borderLeft: selectedId === note.id ? '2px solid #89b4fa' : '2px solid transparent',
                  }}
                >
                  <button onClick={() => select(note.id)} className="w-full text-left pl-3 pr-8 py-2 cursor-default">
                    <span className="block text-sm font-medium truncate">{noteLabel(note.name)}</span>
                    <span className="block text-xs truncate mt-0.5" style={{ color: '#a6adc8' }}>
                      {note.updatedAt && new Date(note.updatedAt).toLocaleDateString()}
                    </span>
                  </button>
                  <button
                    onClick={() => void deleteNote(note)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity text-sm px-1"
                    style={{ color: '#f38ba8' }}
                    title="Move to the Trash"
                    aria-label={`Delete ${noteLabel(note.name)}`}
                  >×</button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Editor */}
      {showEditor && (
        <div className="flex-1 min-w-0 flex flex-col">
          {selectedId ? (
            <>
              <div className="flex items-center gap-2 px-3 py-1.5 text-xs" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', color: '#a6adc8' }}>
                {isMobile && <button onClick={() => select(null)} className="px-2 py-0.5 rounded hover:bg-white/10" aria-label="All notes">←</button>}
                <span className="flex-1 truncate">{selected ? noteLabel(selected.name) : ''}</span>
                <span role="status" style={{ color: status === 'error' || status === 'gone' ? '#f38ba8' : undefined }}>
                  {readOnly ? 'View only' : STATUS_TEXT[status]}
                </span>
              </div>
              <textarea
                key={selectedId}
                value={text ?? ''}
                readOnly={text === null || readOnly || status === 'gone'}
                autoFocus={!isMobile}
                onChange={(e) => edit(e.target.value)}
                aria-label="Note"
                className="flex-1 resize-none outline-none p-4 text-sm leading-relaxed"
                style={{ background: '#1e1e2e', color: '#cdd6f4', caretColor: '#89b4fa' }}
                placeholder={text === null ? 'Loading…' : 'Start writing…'}
              />
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3" style={{ color: '#a6adc8' }}>
              <span className="text-4xl">🗒️</span>
              <p className="text-sm">Select a note or create a new one</p>
              <button
                onClick={createNote}
                disabled={!folderId}
                className="px-4 py-2 rounded-lg text-sm disabled:opacity-50"
                style={{ background: '#89b4fa', color: '#1e1e2e' }}
              >
                New note
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
