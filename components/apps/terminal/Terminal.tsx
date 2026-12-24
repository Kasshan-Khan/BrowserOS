'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AppWindowProps } from '@/registry/app-registry';
import { ScreenView } from '@/components/screen/ScreenView';
import { openNode } from '@/lib/client/fs';
import type { RunningProgram } from '@/lib/run/program';
import { runInFolder } from '@/lib/run/run-file';
import { Screen } from '@/lib/run/screen';
import { browserDrive } from '@/lib/shell/browser-drive';
import { Shell, type ShellHost } from '@/lib/shell/shell';
import { useAuthStore } from '@/store/auth.store';
import { useWindowStore } from '@/store/window.store';

export default function Terminal({ appState, onStateChange, onClose }: AppWindowProps) {
  const openWindow = useWindowStore((s) => s.openWindow);
  const username = useAuthStore((s) => s.user?.username);
  const [value, setValue] = useState('');
  const [cwd, setCwd] = useState((appState.path as string | undefined) ?? '/home');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false); // a program waits for a line
  const [status, setStatus] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const running = useRef<{ abort: AbortController; program?: RunningProgram } | null>(null);
  const recalled = useRef<{ index: number; draft: string } | null>(null);

  const screen = useMemo(() => {
    const s = new Screen();
    s.write('BrowserOS Terminal\nType "help" for the commands.\n\n', 'info');
    return s;
  }, []);

  // What commands need from this window; always the current one
  const host = useRef<ShellHost>(null!);
  host.current = {
    user: username ?? 'user',
    clear: () => screen.clear(),
    open: (node) => openNode(openWindow, node),
    close: onClose,
    runProgram: (request, output, signal) => runInFolder(
      { folderId: request.folderId, entry: request.entry, code: request.code },
      {
        language: request.language,
        args: request.args,
        stdin: request.stdin ?? undefined,
        onOutput: (stream, text) => output[stream](text),
        onInput: () => setAsking(true),
        onImage: (png) => screen.image(URL.createObjectURL(png)),
        onStatus: setStatus,
      },
      (program) => { if (running.current) running.current.program = program; },
      signal,
    ),
  };
  const shell = useMemo(() => {
    const current: ShellHost = {
      get user() { return host.current.user; },
      clear: () => host.current.clear(),
      open: (node) => host.current.open(node),
      close: () => host.current.close(),
      runProgram: (...args) => host.current.runProgram(...args),
    };
    return new Shell(browserDrive, current, (appState.path as string | undefined) ?? '/home');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => running.current?.abort.abort(), []);
  // While a program runs there is no input, but Ctrl+C must still arrive here
  useEffect(() => { (busy && !asking ? windowRef : inputRef).current?.focus({ preventScroll: true }); }, [busy, asking]);

  async function run(line: string) {
    screen.write(`${cwd}$ ${line}\n`, 'in');
    if (!line.trim()) return;
    const abort = new AbortController();
    running.current = { abort };
    setBusy(true);
    try {
      await shell.run(line, { out: (text) => screen.write(text), err: (text) => screen.write(text, 'err') }, abort.signal);
    } catch (err) {
      screen.writeLine((err as Error).message, 'err');
    }
    running.current = null;
    screen.freshLine();
    setBusy(false);
    setAsking(false);
    setStatus('');
    if (shell.cwd !== cwd) {
      setCwd(shell.cwd);
      onStateChange({ ...appState, path: shell.cwd });
    }
  }

  function submit() {
    const line = value;
    setValue('');
    recalled.current = null;
    if (asking) {
      setAsking(false);
      screen.write(`${line}\n`, 'in');
      running.current?.program?.input(line);
    } else if (!busy) void run(line);
  }

  function interrupt() {
    if (busy) {
      screen.write('^C\n', 'in');
      running.current?.abort.abort();
    } else {
      screen.write(`${cwd}$ ${value}^C\n`, 'in');
      setValue('');
    }
  }

  async function complete() {
    const { line, choices } = await shell.complete(value);
    if (line !== value) setValue(line);
    else if (choices.length > 1) {
      screen.write(`${cwd}$ ${value}\n`, 'in');
      screen.write(`${choices.slice(0, 60).join('  ')}\n`);
    }
  }

  function recall(step: number) {
    const { history } = shell;
    const from = recalled.current ?? { index: history.length, draft: value };
    const index = Math.min(Math.max(from.index + step, 0), history.length);
    recalled.current = { ...from, index };
    setValue(index === history.length ? from.draft : history[index]);
  }

  function handleKey(e: KeyboardEvent) {
    const copying = !!window.getSelection()?.toString() || (inputRef.current && inputRef.current.selectionStart !== inputRef.current.selectionEnd);
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c' && !copying) {
      e.preventDefault();
      interrupt();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'd' && asking) {
      e.preventDefault();
      setAsking(false);
      running.current?.program?.input(null);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      screen.clear();
    } else if (busy) return;
    else if (e.key === 'Tab' && !e.shiftKey && value) {
      e.preventDefault();
      void complete();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      recall(e.key === 'ArrowUp' ? -1 : 1);
    }
  }

  return (
    <div ref={windowRef} className="flex flex-col h-full outline-none" tabIndex={-1} onKeyDown={handleKey} style={{ background: '#11111b' }}>
      <ScreenView
        screen={screen}
        label="Terminal output"
        inputRef={inputRef}
        input={busy && !asking ? null : {
          prompt: asking ? undefined : `${cwd}$ `,
          label: asking ? 'Input for the program' : 'Command',
          value,
          onChange: setValue,
          onSubmit: submit,
        }}
      />
      {busy && (
        <div className="flex items-center gap-3 px-3 py-1.5 text-xs flex-shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.06)', color: '#a6adc8' }}>
          <span role="status" className="flex-1 truncate">{status || (asking ? 'Waiting for input' : 'Running…')}</span>
          <button onClick={interrupt} className="px-2 py-0.5 rounded hover:bg-white/10" style={{ color: '#f38ba8' }}>Stop</button>
        </div>
      )}
    </div>
  );
}
