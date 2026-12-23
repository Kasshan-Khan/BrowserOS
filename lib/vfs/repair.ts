// Plans the repair of damage done by the old file-system code (before
// 48295db), which found a folder's contents by matching paths. Every user has
// folders with the same paths, so it also hit other users' files:
//
// - Deleting a folder soft-deleted every node, of any user, whose path started
//   with "<folder path>/". All of them got the same deletedAt timestamp.
// - Renaming or moving a folder rewrote the path of every node, of any user,
//   whose path started with the folder's path (even "/Docs2" for "/Docs").
//
// parentId and name were only ever changed on the right node, so they are the
// truth: paths are recomputed from them, and a soft-deleted node is restored
// when it was not inside the folder that was actually deleted.
//
// This module is pure: scripts/repair-vfs.ts reads the database and applies
// the plan.

export interface RepairNode {
  id: string;
  name: string;
  parentId: string | null;
  ownerId: string;
  path: string;
  isDeleted: boolean;
  deletedAt: Date | null;
}

/** One FS_DELETE audit record: someone deliberately deleted this node. */
export interface DeleteRecord {
  nodeId: string;
}

export interface RepairPlan {
  /** Wrongly deleted nodes to bring back; newName is set when the old name is now taken. */
  restore: Array<{ id: string; ownerId: string; path: string; deletedAt: Date; newName?: string }>;
  /** Wrongly deleted nodes that cannot be brought back. */
  skipped: Array<{ id: string; ownerId: string; path: string; reason: string }>;
  /** Nodes whose stored path does not match their place in the tree. */
  paths: Array<{ id: string; ownerId: string; from: string; to: string }>;
  /** Deletes where the deleted folder could not be identified (nothing restored for them). */
  unclearDeletes: Array<{ deletedAt: Date; nodes: number }>;
  /** Nodes whose parent chain loops back on itself (left untouched). */
  loops: string[];
}

export function planRepair(nodes: RepairNode[], deletes: DeleteRecord[]): RepairPlan {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string, RepairNode[]>();
  for (const n of nodes) {
    if (!n.parentId) continue;
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  const deliberatelyDeleted = new Set(deletes.map((d) => d.nodeId));

  const subtree = (rootId: string): Set<string> => {
    const seen = new Set<string>([rootId]);
    const stack = [rootId];
    while (stack.length > 0) {
      for (const c of children.get(stack.pop()!) ?? []) {
        if (!seen.has(c.id)) { seen.add(c.id); stack.push(c.id); }
      }
    }
    return seen;
  };

  const hasDeletedAncestorOrSelf = (id: string): boolean => {
    const seen = new Set<string>();
    for (let cur = byId.get(id); cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
      if (deliberatelyDeleted.has(cur.id)) return true;
      seen.add(cur.id);
    }
    return false;
  };

  // ── 1. Wrongly deleted nodes ──
  // One delete request gave every node it touched the same deletedAt.
  const groups = new Map<number, RepairNode[]>();
  for (const n of nodes) {
    if (!n.isDeleted || !n.deletedAt) continue;
    const list = groups.get(n.deletedAt.getTime()) ?? [];
    list.push(n);
    groups.set(n.deletedAt.getTime(), list);
  }

  const unclearDeletes: RepairPlan['unclearDeletes'] = [];
  const candidates = new Set<string>();
  for (const [time, members] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const memberIds = new Set(members.map((m) => m.id));
    let roots = members.filter((m) => deliberatelyDeleted.has(m.id));
    if (roots.length === 0) {
      // No delete record: the deleted folder is the topmost node that every
      // other node of the request sits under, by path
      const tops = members.filter((m) => !m.parentId || !memberIds.has(m.parentId));
      const root = tops.filter((t) => tops.every((o) => o === t || o.path.startsWith(`${t.path}/`)));
      if (root.length !== 1) {
        unclearDeletes.push({ deletedAt: new Date(time), nodes: members.length });
        continue;
      }
      roots = root;
    }
    const intended = new Set<string>();
    for (const r of roots) for (const id of subtree(r.id)) intended.add(id);
    for (const m of members) {
      // Also keep deleted what its owner had deleted before (the old code
      // overwrote deletedAt on nodes that were already deleted)
      if (!intended.has(m.id) && !hasDeletedAncestorOrSelf(m.id)) candidates.add(m.id);
    }
  }

  // A restored node needs a folder that exists after the repair
  const skippedReason = new Map<string, string>();
  const restoring = new Set(candidates);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of restoring) {
      const n = byId.get(id)!;
      if (!n.parentId) continue;
      const parent = byId.get(n.parentId);
      const parentAlive = parent && (!parent.isDeleted || restoring.has(parent.id));
      if (!parentAlive) {
        restoring.delete(id);
        skippedReason.set(id, parent ? 'its folder is deleted' : 'its folder no longer exists');
        changed = true;
      }
    }
  }

  // ── 2. Names: a restored node may clash with something created since ──
  const finalName = new Map(nodes.map((n) => [n.id, n.name]));
  const scope = (n: RepairNode) => n.parentId ?? `root:${n.ownerId}`;
  const taken = new Map<string, Set<string>>();
  for (const n of nodes) {
    if (n.isDeleted) continue;
    const names = taken.get(scope(n)) ?? new Set<string>();
    names.add(n.name);
    taken.set(scope(n), names);
  }
  const restore: RepairPlan['restore'] = [];
  for (const n of nodes.filter((x) => restoring.has(x.id)).sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id))) {
    const names = taken.get(scope(n)) ?? new Set<string>();
    let name = n.name;
    for (let i = 1; names.has(name); i++) name = restoredName(n.name, i);
    names.add(name);
    taken.set(scope(n), names);
    if (name !== n.name) finalName.set(n.id, name);
    restore.push({ id: n.id, ownerId: n.ownerId, path: n.path, deletedAt: n.deletedAt!, ...(name !== n.name ? { newName: name } : {}) });
  }

  // ── 3. Paths, recomputed from parentId and name ──
  const computed = new Map<string, string | null>(); // null: part of a loop
  const loops: string[] = [];
  const pathOf = (start: RepairNode): string | null => {
    const chain: RepairNode[] = [];
    const onChain = new Set<string>();
    let cur: RepairNode | undefined = start;
    while (cur && !computed.has(cur.id)) {
      if (onChain.has(cur.id)) break; // loop
      onChain.add(cur.id);
      chain.push(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    let base: string | null;
    if (cur && computed.has(cur.id)) base = computed.get(cur.id)!;
    else if (cur) base = null; // loop
    else base = '';
    for (let i = chain.length - 1; i >= 0; i--) {
      const n = chain[i];
      const parentMissing = n.parentId !== null && !byId.has(n.parentId);
      // A node whose parent row is gone keeps its path (nothing to compute from)
      const p = parentMissing ? n.path : base === null ? null : `${base}/${finalName.get(n.id)}`;
      computed.set(n.id, p);
      if (p === null) loops.push(n.id);
      base = p;
    }
    return computed.get(start.id) ?? null;
  };
  const paths: RepairPlan['paths'] = [];
  for (const n of nodes) {
    const to = pathOf(n);
    if (to !== null && to !== n.path) paths.push({ id: n.id, ownerId: n.ownerId, from: n.path, to });
  }

  const skipped = [...skippedReason.entries()].map(([id, reason]) => {
    const n = byId.get(id)!;
    return { id, ownerId: n.ownerId, path: n.path, reason };
  });

  return { restore, skipped, paths, unclearDeletes, loops };
}

/** "notes.txt" → "notes (restored).txt", then "notes (restored 2).txt" */
export function restoredName(name: string, attempt: number): string {
  return withSuffix(name, attempt === 1 ? ' (restored)' : ` (restored ${attempt})`);
}

/** "photo.png" -> "photo (2).png" */
export function numberedName(name: string, n: number): string {
  return withSuffix(name, ` (${n})`);
}

/** Adds text to a name, before its extension. */
function withSuffix(name: string, suffix: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}${suffix}${name.slice(dot)}` : `${name}${suffix}`;
}
