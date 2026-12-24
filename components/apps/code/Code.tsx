'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Clock, Eraser, FilePlus, PanelLeft, Play, Square, X } from 'lucide-react';
import type { AppWindowProps } from '@/registry/app-registry';
import { ScreenView } from '@/components/screen/ScreenView';
import { VersionHistory } from '@/components/files/VersionHistory';
import { showToast } from '@/components/ui/Toast';
import { createTextFile, ensureHomeFolder, openNode, type NodeRef } from '@/lib/client/fs';
import { opensInCode } from '@/lib/files';
import { isDocument } from '@/lib/docs/format';
import { languageOf, type RunningProgram } from '@/lib/run/program';
import { EXAMPLES, filesOf, isRunnable, loadProject } from '@/lib/run/project';
import { runInFolder } from '@/lib/run/run-file';
import { Screen } from '@/lib/run/screen';
import { useWindowStore } from '@/store/window.store';
import { FileTree } from './FileTree';
import { PagePreview } from './PagePreview';
import { useTextFile } from './useTextFile';

const CodeEditor = dynamic(() => import('./CodeEditor'), { ssr: false });

export default function Code({ instanceId, appState, onStateChange }: AppWindowProps) {
  const updateTitle = useWindowStore((s) => s.updateTitle);
  const fileId = (appState.fileId as string | undefined) ?? null;

  const open = useCallback((node: Pick<NodeRef, 'id' | 'name'>) => {
    onStateChange({ ...appState, fileId: node.id, fileName: node.name });
    updateTitle(instanceId, node.name);
  }, [appState, instanceId, onStateChange, updateTitle]);

  return fileId ? <Workspace fileId={fileId} onOpen={open} /> : <StartScreen onOpen={open} />;
}

function StartScreen({ onOpen }: { onOpen: (node: NodeRef) => void }) {
  const [busy, setBusy] = useState(false);

  async function create(kind: keyof typeof EXAMPLES) {
    setBusy(true);
    try {
      const folder = (await ensureHomeFolder('Code'))?.folder ?? null;
      onOpen(await createTextFile(folder?.id ?? null, EXAMPLES[kind].name, EXAMPLES[kind].content));
    } catch (err) {
      showToast({ type: 'error', message: (err as Error).message || 'No connection' });
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-auto flex flex-col items-center justify-center gap-5 p-6 text-center" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div>
        <h1 className="text-lg font-semibold">Write and run code</h1>
        <p className="mt-1 text-sm max-w-md" style={{ color: '#a6adc8' }}>
          Programs run in your browser, with the files of their folder. New ones are saved in /home/Code.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {(Object.keys(EXAMPLES) as Array<keyof typeof EXAMPLES>).map((kind) => (
          <button key={kind} disabled={busy} onClick={() => create(kind)} className="px-4 py-2 rounded-lg text-sm font-medium hover:brightness-110 disabled:opacity-50" style={{ background: '#313244' }}>
            New {EXAMPLES[kind].label}
          </button>
        ))}
      </div>
      <p className="text-xs" style={{ color: '#7f849c' }}>Or open a .py, .js, .ts or .html file from File Explorer.</p>
    </div>
  );
}

function Workspace({ fileId, onOpen }: { fileId: string; onOpen: (node: Pick<NodeRef, 'id' | 'name'>) => void }) {
  const openWindow = useWindowStore((s) => s.openWindow);
  const { file, gone, state, error, change, save, getText } = useTextFile(fileId);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [showFiles, setShowFiles] = useState<boolean | null>(null); // null: when there is room
  const [showHistory, setShowHistory] = useState(false);
  const [panel, setPanel] = useState<'output' | 'page' | null>(null);
  const [page, setPage] = useState<{ html: string; run: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState('');
  const [line, setLine] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const screen = useMemo(() => new Screen(), []);
  const program = useRef<{ abort: AbortController; running?: RunningProgram } | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => program.current?.abort.abort(), []);
  useEffect(() => { if (asking) inputRef.current?.focus({ preventScroll: true }); }, [asking]);

  const canEdit = !!file && file.access !== 'VIEWER' && !gone;
  const language = file ? languageOf(file.name) : null;
  const isPage = !!file && /\.html?$/i.test(file.name);
  const isNarrow = width < 620;
  const filesShown = showFiles ?? !isNarrow;

  async function run() {
    if (!file || program.current || !isRunnable(language, file.name)) return;
    const abort = new AbortController();
    program.current = { abort };
    screen.clear();
    if (canEdit) void save();
    try {
      if (isPage) {
        const { buildPage } = await import('@/lib/run/page');
        const files = await loadProject(file.parentId).then(filesOf).catch(() => ({}));
        setPage((p) => ({ html: buildPage(getText(), file.name, files), run: (p?.run ?? 0) + 1 }));
        setPanel('page');
        return;
      }
      setPanel('output');
      setRunning(true);
      const code = await runInFolder(
        { folderId: file.parentId, entry: file.name, code: getText(), file: { id: fileId, name: file.name } },
        {
          language: language!,
          onOutput: (stream, text) => screen.write(text, stream),
          onInput: () => setAsking(true),
          onImage: (png) => screen.image(URL.createObjectURL(png)),
          onStatus: setStatus,
        },
        (started) => { if (program.current) program.current.running = started; },
        abort.signal,
      );
      screen.writeLine(abort.signal.aborted ? 'Stopped' : code === 0 ? 'Finished' : `Ended with code ${code}`, 'info');
    } catch (err) {
      screen.writeLine((err as Error).message, 'err');
    } finally {
      program.current = null;
      setRunning(false);
      setAsking(false);
      setStatus('');
    }
  }

  async function newFile() {
    const name = window.prompt('File name:', 'untitled.py')?.trim();
    if (!name) return;
    try {
      onOpen(await createTextFile(file?.parentId ?? null, name));
    } catch (err) {
      showToast({ type: 'error', message: (err as Error).message });
    }
  }

  const openFromTree = (node: NodeRef) => {
    if (isDocument(node) || node.storageKey || !(opensInCode(node.name) || /\.(txt|md|csv|ya?ml|toml|ini|xml|svg|sql|sh)$/i.test(node.name))) openNode(openWindow, node);
    else if (!running) onOpen(node);
    else showToast({ type: 'info', message: 'Stop the program first' });
    if (isNarrow) setShowFiles(false);
  };

  const sideBySide = panel === 'page' && width >= 860;
  const buttonClass = 'flex-shrink-0 p-1.5 rounded hover:bg-white/10 disabled:opacity-40';

  return (
    <div ref={root} className="relative h-full flex flex-col" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div className="flex items-center gap-1.5 px-2 py-1.5 flex-shrink-0" style={{ background: 'rgba(0,0,0,0.2)' }}>
        <button className={buttonClass} onClick={() => setShowFiles(!filesShown)} aria-pressed={filesShown} title="Files" aria-label="Files"><PanelLeft size={15} /></button>
        <span className="text-sm font-medium truncate">{file?.name ?? ''}</span>
        {gone ? <Badge>This file was deleted or is no longer shared with you</Badge> : file?.access === 'VIEWER' && <Badge>View only</Badge>}
        <span role={error ? 'alert' : 'status'} className="text-xs truncate" style={{ color: error ? '#f38ba8' : '#7f849c' }}>
          {error || (canEdit ? { saved: 'Saved', unsaved: 'Editing…', saving: 'Saving…' }[state] : '')}
        </span>
        <div className="flex-1" />
        <button className={buttonClass} onClick={newFile} title="New file" aria-label="New file"><FilePlus size={15} /></button>
        {canEdit && <button className={buttonClass} onClick={async () => { if (await save()) setShowHistory(true); }} title="Version history" aria-label="Version history"><Clock size={15} /></button>}
        {file && isRunnable(language, file.name) && (running ? (
          <button onClick={() => program.current?.abort.abort()} className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold" style={{ background: '#f38ba8', color: '#11111b' }}>
            <Square size={11} fill="currentColor" /> Stop
          </button>
        ) : (
          <button onClick={run} title="Run (Ctrl+Enter)" className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold" style={{ background: '#a6e3a1', color: '#11111b' }}>
            <Play size={11} fill="currentColor" /> {isPage ? 'Preview' : 'Run'}
          </button>
        ))}
      </div>

      <div className="relative flex-1 min-h-0 flex">
        {filesShown && file && (
          <nav aria-label="Files" className={`w-44 flex-shrink-0 overflow-auto py-1 ${isNarrow ? 'absolute inset-y-0 left-0 z-10 shadow-2xl' : ''}`} style={{ background: '#181825' }}>
            <FileTree key={file.parentId ?? 'top'} folderId={file.parentId} currentId={fileId} onOpen={openFromTree} />
          </nav>
        )}
        <div className={`flex-1 min-w-0 flex ${sideBySide ? 'flex-row' : 'flex-col'}`}>
          <div className="flex-1 min-h-0 min-w-0">
            {file && <CodeEditor name={file.name} text={file.text} version={file.version} readOnly={!canEdit} onChange={change} onRun={run} onSave={save} />}
          </div>
          {panel && (
            <section aria-label={panel === 'page' ? 'Preview' : 'Output'} className={`flex flex-col min-h-0 ${sideBySide ? 'w-1/2' : 'h-[45%]'}`} style={{ borderTop: sideBySide ? undefined : '1px solid rgba(255,255,255,0.1)', borderLeft: sideBySide ? '1px solid rgba(255,255,255,0.1)' : undefined }}>
              <div className="flex items-center gap-2 px-3 py-1 text-xs flex-shrink-0" style={{ background: '#181825', color: '#a6adc8' }}>
                <span className="font-semibold">{panel === 'page' ? 'Preview' : 'Output'}</span>
                <span role="status" className="flex-1 truncate">{status || (asking ? 'Waiting for input' : running ? 'Running…' : '')}</span>
                {panel === 'output' && <button className={buttonClass} onClick={() => screen.clear()} title="Clear" aria-label="Clear output"><Eraser size={13} /></button>}
                <button className={buttonClass} onClick={() => { program.current?.abort.abort(); setPanel(null); }} title="Close" aria-label="Close panel"><X size={13} /></button>
              </div>
              {panel === 'page' && page && <PagePreview key={page.run} html={page.html} screen={screen} />}
              {(panel === 'output' || panel === 'page') && (
                <div className={panel === 'page' ? 'h-24 flex flex-col flex-shrink-0' : 'flex-1 min-h-0 flex flex-col'}>
                  <ScreenView
                    screen={screen}
                    label="Program output"
                    inputRef={inputRef}
                    input={asking ? {
                      label: 'Input for the program',
                      value: line,
                      onChange: setLine,
                      onSubmit: () => {
                        setAsking(false);
                        setLine('');
                        screen.write(`${line}\n`, 'in');
                        program.current?.running?.input(line);
                      },
                    } : null}
                  />
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {showHistory && file && <VersionHistory node={{ id: fileId, name: file.name }} onClose={() => setShowHistory(false)} />}
    </div>
  );
}

const Badge = ({ children }: { children: React.ReactNode }) => (
  <span className="px-2 py-0.5 rounded text-xs truncate" style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}>{children}</span>
);
