'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import type { AppWindowProps } from '@/registry/app-registry';
import { notifyFsChanged, onFsChanged } from '@/lib/client/fs';
import { VersionHistory } from '@/components/files/VersionHistory';

export default function TextEditor({ instanceId, appState, onStateChange, onClose }: AppWindowProps) {
  const [content, setContent] = useState((appState.content as string) ?? '');
  const [fileId, setFileId] = useState<string | null>((appState.fileId as string) ?? null);
  const [fileName, setFileName] = useState<string>((appState.fileName as string) ?? 'Untitled');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  // Why the file cannot be edited: shared as view only, or gone
  const [locked, setLocked] = useState<'view-only' | 'gone' | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Edits made, and how many of them are saved. Text from the server is only
  // shown while there is nothing unsaved it could overwrite.
  const edits = useRef(0);
  const savedEdits = useRef(0);

  // Load the file, and again when it changes elsewhere (another device, or
  // someone it is shared with)
  useEffect(() => {
    if (!fileId) return;
    let closed = false;
    const load = async () => {
      const at = edits.current;
      try {
        const res = await fetch(`/api/fs/${fileId}`, { credentials: 'include' });
        if (closed) return;
        if (res.status === 403 || res.status === 404) return setLocked('gone');
        if (!res.ok) return;
        const { data } = await res.json();
        if (closed) return;
        setLocked(data.access === 'VIEWER' ? 'view-only' : null);
        setFileName(data.node.name);
        if (edits.current === at && savedEdits.current === at) setContent(data.node.content ?? '');
      } catch { /* offline: keep what is shown */ }
    };
    load();
    const stop = onFsChanged(load);
    return () => { closed = true; stop(); };
  }, [fileId]);

  // Auto-save debounce
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = useCallback(async (contentToSave: string) => {
    if (!fileId) return;
    const at = edits.current;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/fs/${fileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ content: contentToSave }),
      });
      if (res.ok) {
        savedEdits.current = Math.max(savedEdits.current, at);
        setIsDirty(edits.current !== at);
        setSaveError('');
        setSaveMessage('Saved');
        setTimeout(() => setSaveMessage(''), 2000);
      } else {
        const body = await res.json().catch(() => null);
        setSaveError(`Not saved: ${body?.error ?? 'try again'}`);
      }
    } catch {
      setSaveError('Not saved: no connection');
    } finally {
      setIsSaving(false);
    }
  }, [fileId]);

  function handleChange(value: string) {
    edits.current++;
    setContent(value);
    setIsDirty(true);
    onStateChange({ ...appState, content: value, fileId, fileName });

    // Debounced auto-save
    if (fileId) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => save(value), 1500);
    }
  }

  async function handleSaveAs() {
    const name = prompt('File name:', fileName);
    if (!name) return;

    setIsSaving(true);
    try {
      const res = await fetch('/api/fs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name,
          type: 'FILE',
          content,
          mimeType: 'text/plain',
        }),
      });
      if (res.ok) {
        const { data } = await res.json();
        savedEdits.current = edits.current;
        setFileId(data.node.id);
        setFileName(data.node.name);
        setIsDirty(false);
        setSaveError('');
        notifyFsChanged();
        onStateChange({ ...appState, fileId: data.node.id, fileName: data.node.name, content });
        setSaveMessage('Saved');
        setTimeout(() => setSaveMessage(''), 2000);
      } else {
        const body = await res.json().catch(() => null);
        setSaveError(`Not saved: ${body?.error ?? 'try again'}`);
      }
    } catch {
      setSaveError('Not saved: no connection');
    } finally {
      setIsSaving(false);
    }
  }

  // Handle Ctrl/Cmd+S
  function handleKeyDown(e: React.KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      if (locked) return;
      if (fileId) save(content);
      else handleSaveAs();
    }
  }

  const lineCount = content.split('\n').length;
  const charCount = content.length;

  return (
    <div className="relative flex flex-col h-full" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      {fileId && showHistory && (
        <VersionHistory node={{ id: fileId, name: fileName }} onClose={() => setShowHistory(false)} />
      )}
      {/* Toolbar */}
      <div
        className="flex items-center gap-2 px-3 py-1.5 flex-shrink-0"
        style={{ background: 'rgba(0,0,0,0.2)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
      >
        <span className="text-sm font-medium truncate max-w-[200px]" style={{ color: isDirty ? '#f9e2af' : '#cdd6f4' }}>
          {fileName}{isDirty ? ' •' : ''}
        </span>
        {locked && (
          <span className="px-2 py-0.5 rounded text-xs truncate" style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}>
            {locked === 'view-only' ? 'View only' : 'This file was deleted or is no longer shared with you'}
          </span>
        )}
        <div className="flex-1" />
        {saveError && !locked && (
          <span className="text-xs truncate" role="alert" style={{ color: '#f38ba8' }} title={saveError}>{saveError}</span>
        )}
        {saveMessage && !saveError && (
          <span className="text-xs" style={{ color: '#a6e3a1' }}>{saveMessage}</span>
        )}
        {fileId && !locked && (
          <button
            onClick={() => setShowHistory(true)}
            className="px-2.5 py-1 rounded text-xs hover:bg-white/10 transition-colors"
            title="Version history"
            aria-label="Version history"
          >
            🕘
          </button>
        )}
        <button
          onClick={fileId ? () => save(content) : handleSaveAs}
          disabled={isSaving || locked !== null || (!isDirty && !!fileId)}
          className="px-2.5 py-1 rounded text-xs font-medium disabled:opacity-40 hover:bg-white/10 transition-colors"
          style={{ color: '#89b4fa' }}
          title="Save (Ctrl+S)"
        >
          {isSaving ? 'Saving…' : 'Save'}
        </button>
        {!fileId && (
          <button
            onClick={handleSaveAs}
            className="px-2.5 py-1 rounded text-xs hover:bg-white/10 transition-colors"
            style={{ color: '#89b4fa' }}
          >
            Save As
          </button>
        )}
      </div>

      {/* Editor */}
      <div className="flex-1 overflow-hidden flex">
        {/* Line numbers */}
        <div
          className="py-3 px-2 text-right text-xs leading-6 select-none flex-shrink-0 overflow-hidden"
          style={{ background: 'rgba(0,0,0,0.15)', color: '#6c7086', minWidth: 40 }}
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i} style={{ height: 24 }}>{i + 1}</div>
          ))}
        </div>

        <textarea
          ref={textareaRef}
          value={content}
          readOnly={locked !== null}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className="flex-1 resize-none outline-none p-3 font-mono text-sm leading-6"
          style={{
            background: '#1e1e2e',
            color: '#cdd6f4',
            caretColor: '#89b4fa',
            tabSize: 2,
          }}
          spellCheck={false}
          placeholder="Start typing…"
        />
      </div>

      {/* Status bar */}
      <div
        className="px-3 py-1 text-xs flex items-center gap-4 flex-shrink-0"
        style={{ borderTop: '1px solid rgba(255,255,255,0.06)', color: '#6c7086' }}
      >
        <span>Lines: {lineCount}</span>
        <span>Chars: {charCount}</span>
        {fileId && <span style={{ color: '#a6e3a1' }}>●</span>}
      </div>
    </div>
  );
}
