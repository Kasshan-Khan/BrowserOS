'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { EditorContent, useEditor } from '@tiptap/react';
import Collaboration from '@tiptap/extension-collaboration';
import { Placeholder } from '@tiptap/extensions';
import { Clock, Files, MessageSquare, Printer, Download, UserPlus } from 'lucide-react';
import type * as Y from 'yjs';
import { documentTitle, notifyFsChanged } from '@/lib/client/fs';
import { DOC_EXTENSION, DOC_FIELD } from '@/lib/docs/format';
import { showToast } from '@/components/ui/Toast';
import { ShareDialog } from '@/components/apps/file-explorer/ShareDialog';
import { VersionHistory } from '@/components/files/VersionHistory';
import { useAuthStore } from '@/store/auth.store';
import { Annotations, setAnnotations, toRelative, type RemoteCursor } from './annotations';
import { CommentsPanel, useComments, type Draft } from './Comments';
import { documentExtensions } from './extensions';
import { downloadAsHtml, printDocument } from './export';
import { Toolbar, ToolButton } from './Toolbar';
import { useDocument, type Access, type Peer } from './useDocument';

const PEER_COLORS = ['#f38ba8', '#a6e3a1', '#fab387', '#94e2d5', '#cba6f7', '#f9e2af', '#89dceb'];
const colorOf = (userId: string) => PEER_COLORS[[...userId].reduce((sum, c) => sum + c.charCodeAt(0), 0) % PEER_COLORS.length];

const Message = ({ children }: { children: React.ReactNode }) => (
  <div className="h-full flex items-center justify-center p-6 text-center text-sm" style={{ background: '#1e1e2e', color: '#a6adc8' }}>{children}</div>
);

/** Loads a document and keeps it live; the editor itself is below. */
export function DocumentEditor({ nodeId, fallbackName, socket, onRenamed, onLeave }: {
  nodeId: string;
  fallbackName: string;
  socket: Socket | null;
  onRenamed: (name: string) => void;
  /** Shows the list of documents */
  onLeave: () => void;
}) {
  const live = useDocument(socket, nodeId);
  if (live.gone) return <Message>{live.gone}<button onClick={onLeave} className="ml-2 underline" style={{ color: '#89b4fa' }}>All documents</button></Message>;
  if (!live.doc || !socket) return <Message>{live.error || 'Opening the document…'}</Message>;
  return (
    <Editor
      key={live.doc.guid}
      nodeId={nodeId}
      socket={socket}
      doc={live.doc}
      access={live.access}
      peers={live.peers}
      name={live.name || fallbackName}
      status={live.error || (live.saveState === 'offline' ? 'Offline: your changes are sent when you are back' : live.saveState === 'saving' ? 'Saving…' : 'Saved')}
      isError={!!live.error}
      onRenamed={(name) => { live.setName(name); onRenamed(name); }}
      onLeave={onLeave}
    />
  );
}

function Editor({ nodeId, socket, doc, access, peers, name, status, isError, onRenamed, onLeave }: {
  nodeId: string;
  socket: Socket;
  doc: Y.Doc;
  access: Access;
  peers: Peer[];
  name: string;
  status: string;
  isError: boolean;
  onRenamed: (name: string) => void;
  onLeave: () => void;
}) {
  const me = useAuthStore((s) => s.user?.id);
  const canEdit = access !== 'VIEWER';
  const [panel, setPanel] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [history, setHistory] = useState(false);
  const { threads, reload } = useComments(nodeId, socket);
  const hasPeers = useRef(false);
  hasPeers.current = peers.length > 0;

  const extensions = useMemo(() => [
    ...documentExtensions,
    Collaboration.configure({ document: doc, field: DOC_FIELD }),
    Placeholder.configure({ placeholder: 'Start writing…' }),
    Annotations.configure({ onThreadClick: (id) => { setActiveThread(id); setPanel(true); } }),
  ], [doc]);

  const editor = useEditor({
    extensions,
    editable: canEdit,
    immediatelyRender: false,
    editorProps: { attributes: { class: 'doc-content', 'aria-label': 'Document text', role: 'textbox', 'aria-multiline': 'true' } },
  }, [extensions]);

  useEffect(() => { editor?.setEditable(canEdit); }, [editor, canEdit]);

  // ─── Cursors ──────────────────────────────────────────────────────────────

  const cursors = useRef(new Map<string, RemoteCursor>());
  const showCursors = useCallback(() => {
    if (editor) setAnnotations(editor, { cursors: [...cursors.current.values()] });
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tell = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!hasPeers.current || editor.isDestroyed || !socket.connected) return;
        const { anchor, head } = editor.state.selection;
        socket.emit('doc:cursor', editor.isFocused
          ? { nodeId, anchor: toRelative(editor.state, anchor), head: toRelative(editor.state, head) }
          : { nodeId });
      }, 120);
    };
    const onCursor = (data: { nodeId: string; peer: Peer; cursor: { anchor: string; head: string } | null }) => {
      if (data.nodeId !== nodeId) return;
      if (data.cursor) cursors.current.set(data.peer.peerId, { ...data.cursor, peerId: data.peer.peerId, name: data.peer.name, color: colorOf(data.peer.userId) });
      else cursors.current.delete(data.peer.peerId);
      showCursors();
    };
    editor.on('selectionUpdate', tell);
    editor.on('focus', tell);
    editor.on('blur', tell);
    socket.on('doc:cursor', onCursor);
    socket.on('doc:peer_joined', tell); // so they see where this cursor already is
    return () => {
      clearTimeout(timer);
      editor.off('selectionUpdate', tell);
      editor.off('focus', tell);
      editor.off('blur', tell);
      socket.off('doc:cursor', onCursor);
      socket.off('doc:peer_joined', tell);
    };
  }, [editor, socket, nodeId, showCursors]);

  useEffect(() => {
    const here = new Set(peers.map((p) => p.peerId));
    for (const id of cursors.current.keys()) if (!here.has(id)) cursors.current.delete(id);
    showCursors();
  }, [peers, showCursors]);

  // ─── Comments ─────────────────────────────────────────────────────────────

  const open = useMemo(() => threads.filter((t) => !t.resolvedAt), [threads]);
  useEffect(() => {
    if (!editor) return;
    setAnnotations(editor, {
      threads: panel || open.length > 0 ? open.flatMap((t) => (t.anchor ? [{ id: t.id, anchor: t.anchor }] : [])) : [],
      active: activeThread,
    });
  }, [editor, open, activeThread, panel]);

  function startComment() {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    const anchor = empty ? null : { from: toRelative(editor.state, from), to: toRelative(editor.state, to) };
    setDraft(anchor?.from && anchor.to
      ? { quote: editor.state.doc.textBetween(from, to, ' ').slice(0, 200), anchor: { from: anchor.from, to: anchor.to } }
      : {});
    setActiveThread(null);
    setPanel(true);
  }

  const people = [...new Map(peers.filter((p) => p.userId !== me).map((p) => [p.userId, p])).values()];

  return (
    <div
      className="relative h-full flex flex-col"
      style={{ background: '#1e1e2e', color: '#cdd6f4' }}
      onKeyDown={(e) => {
        // Ctrl+E is inline code here, not File Explorer
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && editor?.isFocused) e.stopPropagation();
      }}
    >
      <div className="flex items-center gap-2 px-3 py-1.5 flex-shrink-0" style={{ background: 'rgba(0,0,0,0.2)' }}>
        <ToolButton icon={Files} label="All documents" onClick={onLeave} />
        <TitleInput name={name} disabled={!canEdit} nodeId={nodeId} onRenamed={onRenamed} />
        <span className="text-xs truncate flex-shrink min-w-0" role={isError ? 'alert' : 'status'} style={{ color: isError ? '#f38ba8' : '#7f849c' }}>{status}</span>
        <div className="flex-1" />
        {people.length > 0 && (
          <div className="flex -space-x-1.5" role="group" aria-label={`Also here: ${people.map((p) => p.name).join(', ')}`}>
            {people.slice(0, 5).map((p) => (
              <span key={p.userId} title={p.name} className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold" style={{ background: colorOf(p.userId), color: '#11111b', border: '2px solid #1e1e2e' }}>
                {p.name[0]?.toUpperCase()}
              </span>
            ))}
          </div>
        )}
        {!canEdit && <span className="px-2 py-0.5 rounded text-xs flex-shrink-0" style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}>View only</span>}
        {access === 'OWNER' && <ToolButton icon={UserPlus} label="Share" onClick={() => setSharing(true)} />}
        {canEdit && <ToolButton icon={Clock} label="Version history" onClick={() => setHistory(true)} />}
        <ToolButton icon={Download} label="Download as web page" onClick={() => editor && downloadAsHtml(documentTitle(name), editor.getHTML())} />
        <ToolButton icon={Printer} label="Print or save as PDF" onClick={() => editor && printDocument(documentTitle(name), editor.getHTML())} />
        <ToolButton icon={MessageSquare} label={open.length > 0 ? `Comments (${open.length})` : 'Comments'} active={panel} onClick={() => setPanel(!panel)} />
      </div>

      <Toolbar editor={editor} canEdit={canEdit} onComment={startComment} />

      <div className="relative flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 overflow-auto" onClick={(e) => { if (e.target === e.currentTarget && canEdit) editor?.commands.focus('end'); }}>
          <EditorContent editor={editor} className="mx-auto max-w-[760px] px-5 sm:px-12 py-8" />
        </div>
        {panel && editor && (
          <CommentsPanel
            nodeId={nodeId}
            editor={editor}
            threads={threads}
            access={access}
            draft={draft}
            active={activeThread}
            onActivate={setActiveThread}
            onDraft={(d) => (d ? startComment() : setDraft(null))}
            onChanged={reload}
            onClose={() => { setPanel(false); setActiveThread(null); setDraft(null); }}
          />
        )}
      </div>

      {sharing && <ShareDialog node={{ id: nodeId, name, type: 'FILE' }} onClose={() => setSharing(false)} />}
      {history && <VersionHistory node={{ id: nodeId, name }} onClose={() => setHistory(false)} />}
    </div>
  );
}

function TitleInput({ name, nodeId, disabled, onRenamed }: { name: string; nodeId: string; disabled: boolean; onRenamed: (name: string) => void }) {
  const title = documentTitle(name);
  const [value, setValue] = useState(title);
  useEffect(() => setValue(title), [title]);

  async function commit() {
    const wanted = value.trim();
    if (!wanted || wanted === title) return setValue(title);
    const res = await fetch(`/api/fs/${nodeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ name: wanted + DOC_EXTENSION }),
    }).catch(() => null);
    if (res?.ok) {
      onRenamed(wanted + DOC_EXTENSION);
      notifyFsChanged();
      return;
    }
    const body = await res?.json().catch(() => null);
    showToast({ type: 'error', message: body?.error ?? 'Could not rename the document' });
    setValue(title);
  }

  return (
    <input
      value={value}
      disabled={disabled}
      aria-label="Document name"
      maxLength={200}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setValue(title);
      }}
      className="min-w-0 w-40 sm:w-56 px-1.5 py-0.5 rounded text-sm font-medium bg-transparent outline-none hover:bg-white/5 focus:bg-white/10 truncate"
    />
  );
}
