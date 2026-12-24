import { create } from 'zustand';

// ─── Presence store ───────────────────────────────────────────────────────────

interface FriendPresence {
  status: string;
  statusText: string | null;
  currentApp: string | null;
}

interface PresenceState {
  onlineUsers: Set<string>;
  friendPresence: Map<string, FriendPresence>;

  setOnline: (userId: string) => void;
  setOffline: (userId: string) => void;
  updatePresence: (userId: string, data: Partial<FriendPresence>) => void;
  setInitialOnline: (userIds: string[]) => void;
}

export const usePresenceStore = create<PresenceState>((set) => ({
  onlineUsers: new Set<string>(),
  friendPresence: new Map<string, FriendPresence>(),

  setOnline: (userId) =>
    set((state) => {
      const next = new Set(state.onlineUsers);
      next.add(userId);
      return { onlineUsers: next };
    }),

  setOffline: (userId) =>
    set((state) => {
      const next = new Set(state.onlineUsers);
      next.delete(userId);
      return { onlineUsers: next };
    }),

  updatePresence: (userId, data) =>
    set((state) => {
      const next = new Map(state.friendPresence);
      const existing = next.get(userId) ?? { status: 'ONLINE', statusText: null, currentApp: null };
      next.set(userId, { ...existing, ...data });
      return { friendPresence: next };
    }),

  setInitialOnline: (userIds) =>
    set((state) => {
      const next = new Set(state.onlineUsers);
      userIds.forEach((id) => next.add(id));
      return { onlineUsers: next };
    }),
}));
