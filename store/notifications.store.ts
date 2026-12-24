import { create } from 'zustand';
import type { DesktopBoot } from '@/types/desktop';

export interface Notification {
  id: string;
  icon: string;
  text: string;
  at: number;
  seen: boolean;
  /** What a click opens: an app, a conversation in Messenger, or a file */
  appId: string;
  chatId?: string;
  nodeId?: string;
}

const MAX_KEPT = 50;

interface NotificationState {
  items: Notification[];
  /** Unread messages: friend or group id → how many */
  unread: Record<string, number>;
  /** The conversation on screen: its messages are read as they arrive */
  openChat: string | null;
  /** The conversation Messenger should show next */
  wantedChat: string | null;

  /** What waited while this page was not there or had no connection */
  catchUp: (waiting: DesktopBoot['waiting']) => void;
  /** Adds a notification; one with the same id is replaced and is new again. */
  notify: (item: Omit<Notification, 'at' | 'seen'>) => void;
  markSeen: () => void;
  remove: (id: string) => void;
  clear: () => void;
  addUnread: (chatId: string) => void;
  readChat: (chatId: string) => void;
  setOpenChat: (chatId: string | null) => void;
  setWantedChat: (chatId: string | null) => void;
}

export const messagesFrom = (chatId: string) => `messages:${chatId}`;
export const requestFrom = (userId: string) => `request:${userId}`;

export const filesFrom = (userId: string) => `files:${userId}`;

export const messageText = (from: string, count: number) =>
  count <= 1 ? `New message from ${from}` : `${count} new messages from ${from}`;

export const useNotificationStore = create<NotificationState>((set) => ({
  items: [],
  unread: {},
  openChat: null,
  wantedChat: null,

  catchUp: (waiting) => set((s) => {
    const fresh = waiting.filter((p) => !p.isFriend || p.unread > 0).map((p): Notification => ({
      id: p.isFriend ? messagesFrom(p.id) : requestFrom(p.id),
      icon: p.isFriend ? '💬' : '👋',
      text: p.isFriend ? messageText(p.name, p.unread) : `${p.name} wants to be your friend`,
      at: Date.now(),
      seen: false,
      appId: 'messenger',
      ...(p.isFriend && { chatId: p.id }),
    }));
    for (const p of waiting) {
      if (p.files > 0) fresh.push({ id: filesFrom(p.id), icon: '📡', text: `${p.name} wants to send you ${p.files === 1 ? 'a file' : `${p.files} files`}`, at: Date.now(), seen: false, appId: 'airdrop' });
    }
    // What is known already keeps its time, and stays seen
    const known = new Map(s.items.map((i) => [i.id, i]));
    const items = fresh.map((item) => (known.get(item.id)?.text === item.text ? known.get(item.id)! : item));
    return {
      unread: { ...s.unread, ...Object.fromEntries(waiting.filter((p) => p.unread > 0).map((p) => [p.id, p.unread])) },
      items: [...items, ...s.items.filter((i) => !fresh.some((f) => f.id === i.id))].slice(0, MAX_KEPT),
    };
  }),

  notify: (item) => set((s) => ({
    items: [{ ...item, at: Date.now(), seen: false }, ...s.items.filter((i) => i.id !== item.id)].slice(0, MAX_KEPT),
  })),
  markSeen: () => set((s) => (s.items.every((i) => i.seen) ? s : { items: s.items.map((i) => (i.seen ? i : { ...i, seen: true })) })),
  remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
  clear: () => set({ items: [] }),

  addUnread: (chatId) => set((s) => ({ unread: { ...s.unread, [chatId]: (s.unread[chatId] ?? 0) + 1 } })),
  readChat: (chatId) => set((s) => {
    const { [chatId]: _read, ...unread } = s.unread;
    return { unread, items: s.items.filter((i) => i.id !== messagesFrom(chatId)) };
  }),
  setOpenChat: (openChat) => set({ openChat }),
  setWantedChat: (wantedChat) => set({ wantedChat }),
}));
