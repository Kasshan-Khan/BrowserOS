// The files a program works with: its folder is loaded before it runs, and what
// it wrote is saved after it ended, through the same API as every other change
// (so permissions, quotas and version history apply).

import type { Language, ProgramResult } from './program';
import { notifyFsChanged } from '@/lib/client/fs';

export interface Project {
  /** null: the top level */
  folderId: string | null;
  /** What programs see as their folder */
  cwd: string;
  files: Array<{ id: string; path: string; content: string }>;
  folders: Array<{ id: string; path: string }>;
  /** Not all files fit */
  truncated: boolean;
}

const MAX_FILES_WRITTEN = 100;

/** Programs run on their own disk, where /home is free but folders like /lib are not. */
export function mountPoint(path: string): string {
  if (path === '/home' || path.startsWith('/home/')) return path;
  return path === '/' ? '/files' : `/files${path}`;
}

export async function loadProject(folderId: string | null): Promise<Project> {
  const res = await fetch(`/api/fs/files${folderId ? `?folderId=${folderId}` : ''}`, { credentials: 'include' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.error ?? 'Could not load the files of this folder'), { status: res.status });
  const { path, files, folders, truncated } = body.data;
  return { folderId, cwd: mountPoint(path), files, folders, truncated };
}

/** A file that was shared by itself: its folder cannot be read. */
export const singleFileProject = (file: { id: string; name: string; content: string }): Project => ({
  folderId: null,
  cwd: '/files',
  files: [{ id: file.id, path: file.name, content: file.content }],
  folders: [],
  truncated: false,
});

export const filesOf = (project: Project): Record<string, string> =>
  Object.fromEntries(project.files.map((f) => [f.path, f.content]));

/** The path comes from a program, so it is checked here; the server checks names and access again. */
function safeParts(path: string): string[] | null {
  const parts = path.split('/');
  return parts.length <= 10 && parts.every((p) => p && p !== '.' && p !== '..' && p.length <= 255) ? parts : null;
}

async function send(method: string, url: string, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    ...(body instanceof FormData ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? 'could not be saved');
  return json.data;
}

/** Saves what a program wrote. Returns what the user should know about it. */
export async function saveResults(project: Project, result: ProgramResult, single = false): Promise<string[]> {
  const messages: string[] = [];
  const ids = new Map(project.files.map((f) => [f.path, f.id]));
  const folders = new Map(project.folders.map((f) => [f.path, f.id]));
  const entries = Object.entries(result.files);
  let saved = 0;

  for (const [path, data] of entries.slice(0, MAX_FILES_WRITTEN)) {
    const parts = safeParts(path);
    if (!parts) {
      messages.push(`${path}: not a valid file name`);
      continue;
    }
    try {
      const id = ids.get(path);
      if (id && typeof data === 'string') {
        await send('PATCH', `/api/fs/${id}`, { content: data });
        saved++;
        continue;
      }
      if (single) throw new Error('not saved: you only have access to the program itself');
      if (id) throw new Error('not saved: it was a text file and is not any more');

      const name = parts.pop()!;
      let parentId = project.folderId;
      for (let i = 0; i < parts.length; i++) {
        const folder = parts.slice(0, i + 1).join('/');
        if (!folders.has(folder)) {
          const { node } = await send('POST', '/api/fs', { name: parts[i], type: 'DIRECTORY', parentId });
          folders.set(folder, node.id);
        }
        parentId = folders.get(folder)!;
      }
      if (typeof data === 'string') {
        await send('POST', '/api/fs', { name, type: 'FILE', parentId, content: data, mimeType: 'text/plain' });
      } else {
        const form = new FormData();
        form.append('file', new File([data as Uint8Array<ArrayBuffer>], name));
        if (parentId) form.append('parentId', parentId);
        await send('POST', '/api/fs/upload', form);
      }
      saved++;
    } catch (err) {
      messages.push(`${path}: ${(err as Error).message}`);
    }
  }

  if (entries.length > MAX_FILES_WRITTEN) messages.push(`Only the first ${MAX_FILES_WRITTEN} of ${entries.length} files were saved`);
  if (result.skipped.length > 0) messages.push(`Not saved (too large, or outside the program's folder): ${result.skipped.slice(0, 5).join(', ')}`);
  if (result.deleted.length > 0) messages.push(`Programs cannot delete your files, so these were kept: ${result.deleted.slice(0, 5).join(', ')}`);
  if (saved > 0) notifyFsChanged();
  return messages;
}

export const EXAMPLES: Record<'python' | 'javascript' | 'web', { label: string; name: string; content: string }> = {
  python: {
    label: 'Python program',
    name: 'main.py',
    content: `name = input("What is your name? ")
print(f"Hello, {name}!")

for i in range(1, 6):
    print(i, "squared is", i ** 2)
`,
  },
  javascript: {
    label: 'JavaScript program',
    name: 'main.js',
    content: `const name = await prompt('What is your name? ');
console.log(\`Hello, \${name}!\`);

const numbers = [1, 2, 3, 4, 5];
console.log(numbers.map((n) => n ** 2));
`,
  },
  web: {
    label: 'Web page',
    name: 'index.html',
    content: `<!DOCTYPE html>
<html>
  <head>
    <title>My page</title>
    <style>
      body { font-family: sans-serif; text-align: center; padding: 40px; }
      button { font-size: 18px; padding: 8px 20px; }
    </style>
  </head>
  <body>
    <h1>Hello!</h1>
    <button id="button">Clicked 0 times</button>
    <script>
      let clicks = 0;
      const button = document.getElementById('button');
      button.addEventListener('click', () => {
        clicks++;
        button.textContent = \`Clicked \${clicks} times\`;
        console.log('Click', clicks);
      });
    </script>
  </body>
</html>
`,
  },
};

export const isRunnable = (language: Language | null, name: string) => language !== null || /\.html?$/i.test(name);
