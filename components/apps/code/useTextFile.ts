'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { notifyFsChanged, onFsChanged } from '@/lib/client/fs';

export interface TextFile {
  name: string;
  parentId: string | null;
  /** What the server has, to show in the editor; `version` changes with it */
  text: string;
  version: number;
  access: 'OWNER' | 'EDITOR' | 'VIEWER';
}

const SAVE_DELAY_MS = 1000;

/** Loads a text file, keeps it up to date and saves changes. */
export function useTextFile(fileId: string | null) {
  const [file, setFile] = useState<TextFile | null>(null);
  const [gone, setGone] = useState(false);
  const [state, setState] = useState<'saved' | 'unsaved' | 'saving'>('saved');
  const [error, setError] = useState('');

  // The text in the editor, and which edit of it was last saved. Text from the
  // server is only shown while there is nothing unsaved it could overwrite.
  const current = useRef({ text: '', edit: 0, saved: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!fileId) return;
    let closed = false;
    current.current = { text: '', edit: 0, saved: 0 };
    setFile(null);
    setGone(false);
    setError('');
    setState('saved');
    const load = async () => {
      const c = current.current;
      const at = c.edit;
      try {
        const res = await fetch(`/api/fs/${fileId}`, { credentials: 'include' });
        if (closed) return;
        if (res.status === 403 || res.status === 404) return setGone(true);
        if (!res.ok) return;
        const { node, access } = (await res.json()).data;
        if (closed) return;
        const isCurrent = c.edit === at && c.saved === at;
        const text = node.content ?? '';
        if (isCurrent) c.text = text;
        setGone(false);
        setFile((f) => ({
          name: node.name, parentId: node.parentId, access,
          text: isCurrent || !f ? text : f.text,
          version: (f?.version ?? 0) + (isCurrent ? 1 : 0),
        }));
      } catch { /* offline: keep what is shown */ }
    };
    void load();
    const stop = onFsChanged(load);
    return () => { closed = true; stop(); };
  }, [fileId]);

  const save = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    const c = current.current;
    if (!fileId || c.saved === c.edit) return true;
    const { edit, text } = c;
    setState('saving');
    try {
      const res = await fetch(`/api/fs/${fileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ content: text }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'try again');
      c.saved = Math.max(c.saved, edit);
      if (current.current !== c) return true; // another file is open by now
      setState(c.edit === c.saved ? 'saved' : 'unsaved');
      setError('');
      notifyFsChanged();
      return true;
    } catch (err) {
      if (current.current === c) {
        setState('unsaved');
        setError(`Not saved: ${(err as Error).message === 'Failed to fetch' ? 'no connection' : (err as Error).message}`);
      }
      return false;
    }
  }, [fileId]);

  const change = useCallback((text: string) => {
    current.current.text = text;
    current.current.edit++;
    setState('unsaved');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY_MS);
  }, [save]);

  // Before the file changes or the window closes
  useEffect(() => () => { void save(); }, [save]);

  return { file, gone, state, error, change, save, getText: () => current.current.text };
}
