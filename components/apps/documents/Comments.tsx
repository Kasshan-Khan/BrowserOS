'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Editor } from '@tiptap/react';
import { formatDistanceToNow } from 'date-fns';
import { Check, MessageSquarePlus, RotateCcw, Trash2, X } from 'lucide-react';
import { useAuthStore } from '@/store/auth.store';
import { showToast } from '@/components/ui/Toast';
import { rangeOf, type Anchor } from './annotations';
import type { Access } from './useDocument';

interface Comment {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; username: string; displayName: string };
}

export interface Thread extends Comment {
  quote: string | null;
  anchor: Anchor | null;
  resolvedAt: string | null;
  replies: Comment[];
}

/** A comment being written; without a quote it is about the whole document. */
export interface Draft {
  quote?: string;
  anchor?: Anchor;
}

export function useComments(nodeId: string, socket: Socket) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/fs/${nodeId}/comments`, { credentials: 'include' });
      if (res.ok) setThreads((await res.json()).data.threads);
    } catch { /* offline: loaded again on reconnect */ }
  }, [nodeId]);

  useEffect(() => {
    const onChange = (data: { nodeId: string }) => { if (data.nodeId === nodeId) reload(); };
    reload();
    socket.on('doc:comments_changed', onChange);
    socket.on('connect', reload);
    return () => {
      socket.off('doc:comments_changed', onChange);
      socket.off('connect', reload);
    };
  }, [nodeId, socket, reload]);

  return { threads, reload };
}

export function CommentsPanel({ nodeId, editor, threads, access, draft, active, onActivate, onDraft, onChanged, onClose }: {
  nodeId: string;
  editor: Editor;
  threads: Thread[];
  access: Access;
  draft: Draft | null;
  active: string | null;
  onActivate: (id: string | null) => void;
  onDraft: (start: boolean) => void;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const me = useAuthStore((s) => s.user?.id);
  const [showResolved, setShowResolved] = useState(false);
  const resolved = threads.filter((t) => t.resolvedAt);

  // In the order of the text they are about, then the ones about everything
  const shown = useMemo(() => {
    const position = (t: Thread) => rangeOf(editor.state, t.anchor)?.from ?? Number.MAX_SAFE_INTEGER;
    return threads.filter((t) => !t.resolvedAt || showResolved).sort((a, b) => position(a) - position(b));
  }, [threads, showResolved, editor]);

  async function send(method: string, path: string, body?: unknown): Promise<boolean> {
    try {
      const res = await fetch(`/api/fs/${nodeId}/comments${path}`, {
        method,
        credentials: 'include',
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Try again');
      await onChanged();
      return true;
    } catch (err) {
      showToast({ type: 'error', message: (err as Error).message || 'No connection' });
      return false;
    }
  }

  function show(thread: Thread) {
    onActivate(thread.id);
    const range = rangeOf(editor.state, thread.anchor);
    if (!range) return;
    const { node } = editor.view.domAtPos(range.from);
    (node instanceof HTMLElement ? node : node.parentElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  return (
    <aside
      aria-label="Comments"
      className="absolute inset-y-0 right-0 z-10 sm:static w-full max-w-[290px] flex flex-col flex-shrink-0 text-sm"
      style={{ background: '#181825', borderLeft: '1px solid rgba(255,255,255,0.08)' }}
    >
      <div className="flex items-center gap-1 px-3 py-2 flex-shrink-0">
        <h2 className="font-semibold flex-1">Comments</h2>
        <button onClick={() => onDraft(true)} className="p-1.5 rounded hover:bg-white/10" title="New comment" aria-label="New comment"><MessageSquarePlus size={14} /></button>
        <button onClick={onClose} className="p-1.5 rounded hover:bg-white/10" title="Close comments" aria-label="Close comments"><X size={14} /></button>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-2">
        {draft && (
          <div className="rounded-lg p-2.5" style={{ background: '#1e1e2e', border: '1px solid #89b4fa' }}>
            {draft.quote && <QuoteText>{draft.quote}</QuoteText>}
            <CommentForm
              label="Comment"
              placeholder={draft.quote ? 'Comment on this text' : 'Comment on the document'}
              autoFocus
              onCancel={() => onDraft(false)}
              onSubmit={async (body) => {
                const sent = await send('POST', '', { body, quote: draft.quote, anchor: draft.anchor });
                if (sent) onDraft(false);
                return sent;
              }}
            />
          </div>
        )}
        {shown.length === 0 && !draft && (
          <p className="py-4 text-center text-xs leading-relaxed" style={{ color: '#a6adc8' }}>
            No comments. Select some text and choose Add comment.
          </p>
        )}
        {shown.map((thread) => (
          <article
            key={thread.id}
            onClick={() => show(thread)}
            className="rounded-lg p-2.5 cursor-default"
            style={{
              background: '#1e1e2e',
              border: `1px solid ${active === thread.id ? '#f9e2af' : 'transparent'}`,
              opacity: thread.resolvedAt ? 0.65 : 1,
            }}
          >
            {thread.quote && <QuoteText>{thread.quote}</QuoteText>}
            {[thread, ...thread.replies].map((c, i) => (
              <div key={c.id} className={i > 0 ? 'mt-2 pt-2' : ''} style={i > 0 ? { borderTop: '1px solid rgba(255,255,255,0.06)' } : undefined}>
                <div className="flex items-center gap-1 text-xs">
                  <span className="font-semibold truncate">{c.author.displayName}</span>
                  <span className="flex-1 truncate" style={{ color: '#7f849c' }}>{formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}</span>
                  {i === 0 && (access !== 'VIEWER' || c.author.id === me) && (
                    <IconButton
                      label={thread.resolvedAt ? 'Open again' : 'Resolve'}
                      onClick={() => send('PATCH', `/${thread.id}`, { resolved: !thread.resolvedAt })}
                    >
                      {thread.resolvedAt ? <RotateCcw size={13} /> : <Check size={13} />}
                    </IconButton>
                  )}
                  {(c.author.id === me || access === 'OWNER') && (
                    <IconButton label={i === 0 ? 'Delete thread' : 'Delete reply'} onClick={() => send('DELETE', `/${c.id}`)}><Trash2 size={13} /></IconButton>
                  )}
                </div>
                <p className="mt-0.5 whitespace-pre-wrap break-words" style={{ userSelect: 'text' }}>{c.body}</p>
              </div>
            ))}
            {active === thread.id && (
              <div className="mt-2">
                <CommentForm label="Reply" placeholder="Reply" onSubmit={(body) => send('POST', '', { body, threadId: thread.id })} />
              </div>
            )}
          </article>
        ))}
        {resolved.length > 0 && (
          <button onClick={() => setShowResolved(!showResolved)} className="w-full py-1.5 rounded text-xs hover:bg-white/5" style={{ color: '#89b4fa' }}>
            {showResolved ? 'Hide resolved' : `Show ${resolved.length} resolved`}
          </button>
        )}
      </div>
    </aside>
  );
}

const QuoteText = ({ children }: { children: React.ReactNode }) => (
  <blockquote className="mb-1.5 pl-2 text-xs line-clamp-2 break-words" style={{ borderLeft: '2px solid #f9e2af', color: '#a6adc8' }}>{children}</blockquote>
);

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={label} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }} className="p-1 rounded hover:bg-white/10" style={{ color: '#a6adc8' }}>
      {children}
    </button>
  );
}

function CommentForm({ label, placeholder, autoFocus, onSubmit, onCancel }: {
  label: string;
  placeholder: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  async function submit() {
    if (!text.trim() || sending) return;
    setSending(true);
    if (await onSubmit(text.trim())) setText('');
    setSending(false);
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} onClick={(e) => e.stopPropagation()}>
      <textarea
        value={text}
        autoFocus={autoFocus}
        rows={2}
        maxLength={2000}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
          if (e.key === 'Escape') onCancel?.();
        }}
        className="w-full px-2 py-1.5 rounded text-sm resize-none outline-none"
        style={{ background: '#11111b', color: '#cdd6f4' }}
      />
      <div className="flex justify-end gap-1.5 mt-1">
        {onCancel && <button type="button" onClick={onCancel} className="px-2 py-1 rounded text-xs hover:bg-white/10">Cancel</button>}
        <button type="submit" disabled={!text.trim() || sending} className="px-2.5 py-1 rounded text-xs font-medium disabled:opacity-40" style={{ background: '#89b4fa', color: '#11111b' }}>
          {label}
        </button>
      </div>
    </form>
  );
}
