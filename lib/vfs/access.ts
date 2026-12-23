// Who may do what with a file. Pure rules (no database), so they can be
// tested on their own; lib/rbac.ts loads the data for them.
//
// Access is inherited: sharing a folder shares everything inside it, and the
// owner of a folder owns what is in it. The highest level found wins.

export type AccessLevel = 'OWNER' | 'EDITOR' | 'VIEWER';

const RANK: Record<AccessLevel, number> = { OWNER: 3, EDITOR: 2, VIEWER: 1 };

export function atLeast(level: AccessLevel | null, required: AccessLevel): boolean {
  return level !== null && RANK[level] >= RANK[required];
}

/** One item on the way from a file up to the top: its owner, and what it grants the user directly. */
export interface AccessLink {
  id: string;
  ownerId: string;
  level: AccessLevel | null;
}

/** The user's level on the first item of the chain (the item itself, then its folders up to the top). */
export function levelFromChain(userId: string, chain: AccessLink[]): AccessLevel | null {
  let best: AccessLevel | null = null;
  for (const link of chain) {
    const level = link.ownerId === userId ? 'OWNER' : link.level;
    if (level && (!best || RANK[level] > RANK[best])) best = level;
  }
  return best;
}

/**
 * Deleting or moving an item changes the folder it is in, so it takes the
 * right to edit that folder. An item that was shared by itself can be edited
 * by others, but only its owner can take it away.
 */
export function canRemove(userId: string, chain: AccessLink[]): boolean {
  if (chain.length === 0) return false;
  return levelFromChain(userId, chain) === 'OWNER' || atLeast(levelFromChain(userId, chain.slice(1)), 'EDITOR');
}
