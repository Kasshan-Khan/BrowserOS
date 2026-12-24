import type { Socket } from 'socket.io-client';
import { showToast } from '@/components/ui/Toast';
import { documentTitle, openNode } from '@/lib/client/fs';
import { openApp } from '@/lib/client/open-app';
import { usePresenceStore } from '@/store/presence.store';
import { useAuthStore } from '@/store/auth.store';
import { filesFrom, messagesFrom, messageText, requestFrom, useNotificationStore, type Notification } from '@/store/notifications.store';
import { useWindowStore } from '@/store/window.store';
import type { DesktopBoot } from '@/types/desktop';

/** Opens what a notification is about. */
export async function openNotification({ id, appId, chatId, nodeId }: Omit<Notification, 'at' | 'seen'>): Promise<void> {
  const store = useNotificationStore.getState();
  store.remove(id);
  if (nodeId) {
    const res = await fetch(`/api/fs/${nodeId}`, { credentials: 'include' }).catch(() => null);
    const node = res?.ok ? (await res.json()).data.node : null;
    if (node) return openNode(useWindowStore.getState().openWindow, node);
    showToast({ type: 'error', message: 'This file is no longer there, or no longer shared with you' });
    return;
  }
  if (chatId) store.setWantedChat(chatId);
  const { windows, focusWindow } = useWindowStore.getState();
  const open = windows.find((w) => w.appId === appId);
  if (open) focusWindow(open.instanceId);
  else openApp(appId);
}

/** Notifies the user: in the notification centre, on the desktop, and outside the browser if they want that. */
export function notify(item: Omit<Notification, 'at' | 'seen'>, detail = item.text): void {
  useNotificationStore.getState().notify(item);
  showToast({ type: 'info', message: detail, duration: 6000, action: { label: 'Open', onClick: () => openNotification(item) } });
  if (document.visibilityState !== 'hidden' || !('Notification' in window) || window.Notification.permission !== 'granted') return;
  try {
    // One per conversation: a new message replaces the one before
    const shown = new window.Notification('BrowserOS', { body: detail, icon: '/icons/icon-192.png', tag: item.id });
    shown.onclick = () => { window.focus(); shown.close(); openNotification(item); };
  } catch { /* phones only allow this from a service worker */ }
}

/** Tells the server that the messages of a friend were read. */
export function markChatRead(friendId: string): void {
  fetch('/api/social/messages', {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ readFrom: friendId }),
  }).catch(() => {});
}

const shorten = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

interface Person { id: string; displayName: string }
interface IncomingMessage { senderId: string; content: string; sender?: Person }

function messageArrived(chatId: string, chatName: string, { content, sender }: IncomingMessage): void {
  const store = useNotificationStore.getState();
  if (store.openChat === chatId) return; // Messenger shows it
  store.addUnread(chatId);
  const count = useNotificationStore.getState().unread[chatId];
  const from = sender && sender.displayName !== chatName ? `${sender.displayName} in ${chatName}` : chatName;
  notify({ id: messagesFrom(chatId), icon: '💬', text: messageText(chatName, count), appId: 'messenger', chatId }, `${from}: ${shorten(content)}`);
}

/** Asks what is waiting. `about`: this friend may have nothing waiting now. */
async function catchUp(about?: string): Promise<void> {
  const res = await fetch('/api/social/waiting', { credentials: 'include' }).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) : null;
  if (!body) return;
  const { waiting } = body.data as Pick<DesktopBoot, 'waiting'>;
  const store = useNotificationStore.getState();
  if (about && !waiting.some((p) => p.id === about && p.unread > 0)) store.readChat(about);
  store.catchUp(waiting);
}

export function registerNotifications(socket: Socket): void {
  const me = () => useAuthStore.getState().user?.id;

  socket.on('messenger:message_received', ({ message }: { message: IncomingMessage }) => {
    if (message.senderId !== me()) messageArrived(message.senderId, message.sender?.displayName ?? 'a friend', message);
  });
  socket.on('group:message_received', ({ message, group }: { message: IncomingMessage; group: { id: string; name: string } }) => {
    if (message.senderId !== me()) messageArrived(group.id, group.name, message);
  });
  // Read in another tab or on another device
  socket.on('messenger:read', ({ friendId }: { friendId: string }) => useNotificationStore.getState().readChat(friendId));

  socket.on('messenger:friend_request', ({ friendship }: { friendship: { status: string; userId: string; user: Person; friend: Person } }) => {
    const asked = friendship.userId === me();
    if (friendship.status === 'PENDING' && !asked) {
      notify({ id: requestFrom(friendship.user.id), icon: '👋', text: `${friendship.user.displayName} wants to be your friend`, appId: 'messenger' });
    } else if (friendship.status === 'ACCEPTED' && asked) {
      notify({ id: requestFrom(friendship.friend.id), icon: '🤝', text: `${friendship.friend.displayName} is now your friend`, appId: 'messenger', chatId: friendship.friend.id });
    }
  });

  socket.on('fs:shared', ({ nodeId, name, from }: { nodeId: string; name: string; from: string }) =>
    notify({ id: `shared:${nodeId}`, icon: '📁', text: `${from} shared "${name}" with you. It is in File Explorer, under Shared with me`, appId: 'file-explorer', nodeId }));
  socket.on('doc:commented', ({ nodeId, name, from }: { nodeId: string; name: string; from: string }) =>
    notify({ id: `comment:${nodeId}`, icon: '📝', text: `${from} commented on "${documentTitle(name)}"`, appId: 'documents', nodeId }));

  socket.on('airdrop:request', ({ transfer }: { transfer: { fileName: string; sender: Person } }) =>
    notify({ id: filesFrom(transfer.sender.id), icon: '📡', text: `${transfer.sender.displayName} wants to send you "${transfer.fileName}"`, appId: 'airdrop' }));

  // No longer friends: nothing of theirs is waiting any more
  socket.on('messenger:friend_removed', ({ userId, friendId }: { userId: string; friendId: string }) => {
    const other = userId === me() ? friendId : userId;
    const store = useNotificationStore.getState();
    store.readChat(other);
    store.remove(requestFrom(other));
    usePresenceStore.getState().setOffline(other);
  });
  // A deleted message is not waiting any more either
  socket.on('messenger:message_deleted', ({ senderId, receiverId }: { senderId: string; receiverId: string | null }) => {
    if (receiverId === me() && useNotificationStore.getState().unread[senderId]) void catchUp(senderId);
  });

  // Messages that were sent while the connection was lost
  let connectedBefore = false;
  socket.on('connect', () => {
    if (connectedBefore) {
      void catchUp();
    }
    connectedBefore = true;
  });
}
