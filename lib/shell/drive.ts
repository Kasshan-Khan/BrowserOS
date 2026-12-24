// The file operations the Terminal needs. The tests use a drive in memory.

export interface ShellNode {
  id: string;
  name: string;
  type: 'FILE' | 'DIRECTORY';
  parentId: string | null;
  size: number;
  updatedAt: string;
  mimeType?: string | null;
  storageKey?: string | null;
}

/** null is the top level. Problems are thrown as Errors with a message for the user. */
export interface Drive {
  list(folderId: string | null): Promise<ShellNode[]>;
  read(node: ShellNode): Promise<string>;
  write(id: string, content: string): Promise<void>;
  create(parentId: string | null, name: string, type: ShellNode['type'], content?: string): Promise<ShellNode>;
  rename(id: string, name: string): Promise<void>;
  move(id: string, parentId: string | null): Promise<void>;
  copy(id: string, parentId: string | null, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}
