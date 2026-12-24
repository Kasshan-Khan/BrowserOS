import { create } from 'zustand';
import { copyName } from '@/lib/files';
import { showToast } from '@/components/ui/Toast';
import { moveNode, notifyFsChanged, type NodeRef } from '@/lib/client/fs';

/** Files that were copied or cut, to be pasted in any File Explorer window. */
export const useFileClipboard = create<{ mode: 'copy' | 'cut'; nodes: NodeRef[] }>(() => ({ mode: 'copy', nodes: [] }));

export const putOnClipboard = (mode: 'copy' | 'cut', nodes: NodeRef[]) => {
  if (nodes.length > 0) useFileClipboard.setState({ mode, nodes });
};

export const clearClipboard = () => useFileClipboard.setState({ nodes: [] });

/** Pastes into a folder; a copy gets another name where its own is taken. */
export async function pasteInto(folderId: string | null): Promise<void> {
  const { mode, nodes } = useFileClipboard.getState();
  if (mode === 'cut') {
    clearClipboard();
    for (const node of nodes) await moveNode(node, folderId);
    return;
  }
  let copied = 0;
  for (const node of nodes) if (await pasteCopy(node, folderId)) copied++;
  if (copied > 0) {
    notifyFsChanged();
    showToast({ type: 'success', message: copied === 1 ? 'Copied' : `Copied ${copied} items` });
  }
}

async function pasteCopy(node: NodeRef, folderId: string | null): Promise<boolean> {
  try {
    for (let i = node.parentId === folderId ? 1 : 0; ; i++) {
      const res = await fetch(`/api/fs/${node.id}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ newParentId: folderId, newName: copyName(node.name, i, node.type === 'DIRECTORY') }),
      });
      if (res.ok) return true;
      if (res.status === 409 && i < 50) continue; // the name is taken
      const body = await res.json().catch(() => null);
      showToast({ type: 'error', message: `"${node.name}": ${body?.error ?? 'could not be copied'}` });
      return false;
    }
  } catch {
    showToast({ type: 'error', message: `"${node.name}": no connection` });
    return false;
  }
}

/** Saves files on the computer: one file as it is, more or a folder as a zip. */
export async function downloadNodes(nodes: NodeRef[]): Promise<void> {
  if (nodes.length === 0) return;
  const single = nodes.length === 1 && nodes[0].type === 'FILE' ? nodes[0] : null;
  if (!single) showToast({ type: 'info', message: 'Preparing the download…' });
  try {
    const res = await fetch(single ? `/api/fs/${single.id}/download?download=1` : `/api/fs/zip?ids=${nodes.map((n) => n.id).join(',')}`, { credentials: 'include' });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      return showToast({ type: 'error', message: body?.error ?? 'Could not download it' });
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = single ? single.name : `${nodes.length === 1 ? nodes[0].name : 'files'}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showToast({ type: 'error', message: 'Could not download it: the connection was lost' });
  }
}
