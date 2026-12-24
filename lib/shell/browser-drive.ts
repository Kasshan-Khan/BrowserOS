import { notifyFsChanged } from '@/lib/client/fs';
import { isDocument, parseDocument } from '@/lib/docs/format';
import type { Drive, ShellNode } from './drive';

async function call(method: string, url: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'include',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('no connection');
  }
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? 'something went wrong');
  return json.data;
}

async function change(method: string, url: string, body?: unknown): Promise<any> {
  const data = await call(method, url, body);
  notifyFsChanged();
  return data;
}

/** The user's files, through the same API as every other app. */
export const browserDrive: Drive = {
  list: async (folderId) => (await call('GET', folderId ? `/api/fs?parentId=${folderId}` : '/api/fs')).nodes,
  read: async (node) => {
    if (node.storageKey) throw new Error('not a text file');
    const content: string = (await call('GET', `/api/fs/${node.id}`)).node.content ?? '';
    return isDocument(node) ? parseDocument(content)?.text ?? '' : content;
  },
  write: async (id, content) => { await change('PATCH', `/api/fs/${id}`, { content }); },
  create: async (parentId, name, type, content = '') =>
    (await change('POST', '/api/fs', { name, type, parentId, ...(type === 'FILE' ? { content, mimeType: 'text/plain' } : {}) })).node as ShellNode,
  rename: async (id, name) => { await change('PATCH', `/api/fs/${id}`, { name }); },
  move: async (id, newParentId) => { await change('POST', `/api/fs/${id}/move`, { newParentId }); },
  copy: async (id, newParentId, newName) => { await change('POST', `/api/fs/${id}/copy`, { newParentId, newName }); },
  remove: async (id) => { await change('DELETE', `/api/fs/${id}`); },
};
