'use client';

import { Trash2 } from 'lucide-react';
import { deleteNodes } from '@/lib/client/fs';
import { useAuthStore } from '@/store/auth.store';
import type { FsNodeClient } from '@/store/fs.store';

/** The files an app can open, on its first page. Own files can be deleted here. */
export function FileList({ files, icon, title, onOpen }: {
  files: FsNodeClient[];
  icon: string;
  title: (name: string) => string;
  onOpen: (id: string, name: string) => void;
}) {
  const userId = useAuthStore((s) => s.user?.id);
  return (
    <ul className="space-y-0.5">
      {files.map((node) => (
        <li key={node.id} className="flex items-center rounded-lg hover:bg-white/5">
          <button onClick={() => onOpen(node.id, node.name)} className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2 text-left">
            <span className="text-xl">{icon}</span>
            <span className="flex-1 min-w-0 truncate text-sm">{title(node.name)}</span>
            <span className="text-xs flex-shrink-0" style={{ color: '#a6adc8' }}>{new Date(node.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
          </button>
          {node.ownerId === userId
            ? <DeleteButton label={`Delete ${title(node.name)}`} onClick={() => void deleteNodes([node])} />
            : <span className="w-9 flex-shrink-0" />}
        </li>
      ))}
    </ul>
  );
}

/** Always visible: on touch screens there is no hovering. */
export function DeleteButton({ label, onClick, size = 15 }: { label: string; onClick: () => void; size?: number }) {
  return (
    <button onClick={onClick} aria-label={label} title="Move to the Trash" className="flex-shrink-0 p-2 rounded-lg text-[#8b90a8] hover:text-[#f38ba8] hover:bg-red-500/10 focus-visible:text-[#f38ba8]">
      <Trash2 size={size} />
    </button>
  );
}
