// Runs Python and JavaScript programs in the browser. A program gets a hidden
// frame with an opaque origin (public/sandbox/run.html): it cannot reach the
// user's session, this page or the network, only the files it is given. What it
// sends back is not trusted either: see the checks in lib/run/project.ts.

/** Where the Python runtime (Pyodide) and packages like NumPy are loaded from. Same version as in package.json, which the tests use. */
export const PYTHON_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';

export type Language = 'python' | 'javascript';
export type Stream = 'out' | 'err';

export function languageOf(name: string): Language | null {
  if (/\.py$/i.test(name)) return 'python';
  if (/\.([mc]?js|ts)$/i.test(name)) return 'javascript';
  return null;
}

export interface ProgramOptions {
  language: Language;
  /** The program, as a path inside the folder */
  entry: string;
  /** What the program sees as the folder it runs in */
  cwd: string;
  /** Text files of that folder by path */
  files: Record<string, string>;
  args?: string[];
  /** Everything the program can read; without it, onInput is asked for lines */
  stdin?: string;
  onOutput: (stream: Stream, text: string) => void;
  onInput?: () => void;
  onImage?: (png: Blob) => void;
  /** What is being loaded, or '' */
  onStatus?: (text: string) => void;
}

export interface ProgramResult {
  code: number;
  stopped: boolean;
  /** Files it created or changed; bytes for files that are not text */
  files: Record<string, string | Uint8Array>;
  /** Files that are too large to keep, or outside the folder */
  skipped: string[];
  deleted: string[];
}

export interface RunningProgram {
  /** Answers onInput; null means there is no more input. */
  input: (line: string | null) => void;
  stop: () => void;
  done: Promise<ProgramResult>;
}

const LOAD_TIMEOUT_MS = 20_000;

export function startProgram(options: ProgramOptions): RunningProgram {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = 'Program';
  frame.style.display = 'none';
  frame.src = '/sandbox/run.html';

  let finish: (result: Partial<ProgramResult>) => void = () => {};
  const done = new Promise<ProgramResult>((resolve) => {
    finish = (result) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame.remove(); // ends the program if it still runs
      resolve({ code: 1, stopped: false, files: {}, skipped: [], deleted: [], ...result });
    };
  });
  const fail = (message: string) => {
    options.onOutput('err', `${message}\n`);
    finish({});
  };
  const timer = setTimeout(() => fail('The program runner did not start. Check your connection and try again.'), LOAD_TIMEOUT_MS);
  const send = (message: unknown) => frame.contentWindow?.postMessage(message, '*');

  async function begin() {
    clearTimeout(timer);
    const { language, entry, cwd, files, args = [], stdin } = options;
    const compiled = language === 'javascript' ? (await import('./javascript')).compileAll(files) : undefined;
    send({ type: 'run', language, entry, cwd, files, args, stdin, compiled, python: PYTHON_URL });
  }

  function onMessage(e: MessageEvent) {
    if (e.source !== frame.contentWindow) return;
    const message = e.data as Record<string, unknown> | null;
    switch (message?.type) {
      case 'ready':
        begin().catch((err) => fail((err as Error).message));
        break;
      case 'output':
        options.onOutput(message.stream === 'err' ? 'err' : 'out', String(message.text));
        break;
      case 'status':
        options.onStatus?.(String(message.text));
        break;
      case 'input':
        options.onInput?.();
        break;
      case 'image':
        if (message.png instanceof Uint8Array) options.onImage?.(new Blob([message.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
        break;
      case 'failed':
        fail(String(message.message));
        break;
      case 'exit':
        finish({
          code: Number(message.code) || 0,
          files: Object.fromEntries(Object.entries(message.files ?? {}).filter(([, data]) => typeof data === 'string' || data instanceof Uint8Array)),
          skipped: Array.isArray(message.skipped) ? message.skipped.map(String) : [],
          deleted: Array.isArray(message.deleted) ? message.deleted.map(String) : [],
        });
    }
  }
  window.addEventListener('message', onMessage);
  document.body.append(frame);

  return {
    input: (text) => send({ type: 'input', text }),
    stop: () => finish({ stopped: true, code: 130 }),
    done,
  };
}
