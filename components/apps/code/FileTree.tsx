'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { DeleteButton } from '@/components/files/FileList';
import { deleteNodes, listFolder, nodeIcon, onFsChanged, type NodeRef } from '@/lib/client/fs';
import { useAuthStore } from '@/store/auth.store';

/** The files of a folder; folders open in place. */
export function FileTree({ folderId, currentId, onOpen, depth = 0 }: {
  folderId: string | null;
  currentId: string | null;
  onOpen: (node: NodeRef) => void;
  depth?: number;
}) {
  const userId = useAuthStore((s) => s.user?.id);
  const [nodes, setNodes] = useState<NodeRef[] | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(async () => {
    const found = await listFolder(folderId).catch(() => null);
    if (found) setNodes(found);
  }, [folderId]);
  useEffect(() => {
    void load();
    return onFsChanged(load);
  }, [load]);

  if (!nodes) return null;
  return (
    <ul>
      {nodes.length === 0 && depth > 0 && <li className="py-1 text-xs" style={{ paddingLeft: 26 + depth * 12, color: '#6c7086' }}>Empty</li>}
      {nodes.map((node) => {
        const isFolder = node.type === 'DIRECTORY';
        const isOpen = open.has(node.id);
        return (
          <li key={node.id}>
            <div className="flex items-center hover:bg-white/5" style={{ background: node.id === currentId ? 'rgba(137,180,250,0.15)' : undefined }}>
              <button
                onClick={() => {
                  if (!isFolder) return onOpen(node);
                  const next = new Set(open);
                  if (!next.delete(node.id)) next.add(node.id);
                  setOpen(next);
                }}
                aria-expanded={isFolder ? isOpen : undefined}
                aria-current={node.id === currentId ? 'true' : undefined}
                title={node.name}
                className="flex-1 min-w-0 flex items-center gap-1.5 py-1 text-left text-xs"
                style={{ paddingLeft: 8 + depth * 12 }}
              >
                <span className="w-3 flex-shrink-0">{isFolder && (isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}</span>
                <span className="flex-shrink-0">{nodeIcon(node)}</span>
                <span className="truncate">{node.name}</span>
              </button>
              {node.ownerId === userId && <DeleteButton size={12} label={`Delete ${node.name}`} onClick={() => void deleteNodes([node])} />}
            </div>
            {isFolder && isOpen && <FileTree folderId={node.id} currentId={currentId} onOpen={onOpen} depth={depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}
