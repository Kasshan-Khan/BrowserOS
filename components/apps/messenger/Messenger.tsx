'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  MessageSquare, UserPlus, UserMinus, Check, X, Send, Paperclip,
  Users, Phone, Video, Search, ChevronLeft, FileText, Download, Hash, Trash2,
} from 'lucide-react';
import { useSocket } from '@/hooks/useSocket';
import { useWebRTC } from '@/hooks/useWebRTC';
import { useAuthStore } from '@/store/auth.store';
import { usePresenceStore } from '@/hooks/usePresence';
import { useWindowStore } from '@/store/window.store';
import type { AppWindowProps } from '@/registry/app-registry';
import { showToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/WindowDialog';
import { loadFriendships, otherPerson, type Friendship, type Person } from '@/lib/client/friends';
import { GroupDialog, type Group } from './GroupDialog';
import { markChatRead } from '@/lib/client/notifications';
import { requestFrom, useNotificationStore } from '@/store/notifications.store';

// ─── Types ────────────────────────────────────────────────────────────────────

type Message = {
  id: string; senderId: string; receiverId?: string; groupId?: string;
  content: string; attachmentId?: string; attachmentName?: string;
  createdAt: string; isRead: boolean;
  sender?: Person;
};
type ChatTarget =
  | { type: 'dm'; user: Person }
  | { type: 'group'; group: Group };

/** What has to be confirmed first */
type Question = { title: string; message: string; confirmLabel: string; onConfirm: () => void };

// ─── Component ────────────────────────────────────────────────────────────────

const chatIdOf = (chat: ChatTarget) => (chat.type === 'dm' ? chat.user.id : chat.group.id);

/** Adds messages that are not there yet. */
const withMessages = (list: Message[], added: Message[]) => {
  const known = new Set(list.map((m) => m.id));
  return [...list, ...added.filter((m) => !known.has(m.id))];
};

const dayOf = (time: string) => new Date(time).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

export default function Messenger({ instanceId }: AppWindowProps) {
  const socket = useSocket();
  const { user: currentUser } = useAuthStore();
  const onlineUsers = usePresenceStore((s) => s.onlineUsers);
  const friendPresence = usePresenceStore((s) => s.friendPresence);
  const { initiateCall } = useWebRTC();
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [activeChat, setActiveChat] = useState<ChatTarget | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const unreadCounts = useNotificationStore((s) => s.unread);
  const wantedChat = useNotificationStore((s) => s.wantedChat);

  // UI states
  const [isLoading, setIsLoading] = useState(true);
  const [addMode, setAddMode] = useState<'friend' | 'group' | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [addFriendUsername, setAddFriendUsername] = useState('');
  const [addFriendStatus, setAddFriendStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [groupName, setGroupName] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [question, setQuestion] = useState<Question | null>(null);
  const [showGroup, setShowGroup] = useState(false);

  const messageList = useRef<HTMLDivElement>(null);
  const activeChatId = activeChat && chatIdOf(activeChat);
  // As it is now: people join and leave while it is open
  const activeGroup = activeChat?.type === 'group' ? groups.find((g) => g.id === activeChat.group.id) ?? activeChat.group : null;

  // ─── Scrolling ──────────────────────────────────────────────────────────────

  // New messages scroll to the end; older ones, added above, keep what is on
  // screen where it is
  const shown = useRef<{ chat: string | null; last?: string; height: number }>({ chat: null, height: 0 });
  useLayoutEffect(() => {
    const list = messageList.current;
    const last = messages.at(-1)?.id;
    if (list) {
      if (shown.current.chat !== activeChatId || !shown.current.last) list.scrollTop = list.scrollHeight;
      else if (shown.current.last !== last) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
      else list.scrollTop += list.scrollHeight - shown.current.height;
    }
    shown.current = { chat: activeChatId, last, height: list?.scrollHeight ?? 0 };
  }, [messages, activeChatId]);

  // ─── Data fetching ──────────────────────────────────────────────────────────

  useEffect(() => { fetchFriends(); fetchGroups(); }, []);

  const loadMessages = useCallback(async (chat: ChatTarget, before?: string) => {
    const res = await fetch(`/api/social/messages?${chat.type === 'dm' ? 'friendId' : 'groupId'}=${chatIdOf(chat)}${before ? `&before=${before}` : ''}`);
    if (!res.ok) throw new Error();
    return (await res.json()) as { messages: Message[]; more: boolean };
  }, []);

  // The conversation that is open now; answers for another one are ignored
  const current = useRef<string | null>(null);
  current.current = activeChatId;

  // The newest messages of conversations opened before, shown at once while
  // the current ones load
  const seen = useRef(new Map<string, { messages: Message[]; more: boolean }>());

  const openMessages = useCallback((chat: ChatTarget) => {
    loadMessages(chat).then(({ messages: list, more }) => {
      seen.current.set(chatIdOf(chat), { messages: list, more });
      if (current.current !== chatIdOf(chat)) return;
      // Messages that arrived meanwhile stay
      setMessages((prev) => withMessages(list, prev.filter((m) => m.createdAt > (list.at(-1)?.createdAt ?? ''))));
      setHasOlder(more);
    }).catch(() => showToast({ type: 'error', message: 'Could not load the messages. Check your connection and try again' }));
  }, [loadMessages]);

  useEffect(() => {
    setShowGroup(false);
    const before = activeChat && seen.current.get(chatIdOf(activeChat));
    setMessages(before?.messages ?? []);
    setHasOlder(before?.more ?? false);
    if (activeChat) openMessages(activeChat);
  }, [activeChat, openMessages]);

  const loadOlder = async () => {
    if (!activeChat || loadingOlder || !messages[0]) return;
    setLoadingOlder(true);
    try {
      const { messages: older, more } = await loadMessages(activeChat, messages[0].id);
      if (current.current === chatIdOf(activeChat)) {
        setMessages((prev) => withMessages(older, prev));
        setHasOlder(more);
      }
    } catch {
      showToast({ type: 'error', message: 'Could not load older messages' });
    } finally {
      setLoadingOlder(false);
    }
  };

  // What is on screen is read: not while the window is minimized or another
  // browser tab is in front
  const isMinimized = useWindowStore((s) => s.windows.find((w) => w.instanceId === instanceId)?.isMinimized ?? false);
  const [tabVisible, setTabVisible] = useState(true);
  useEffect(() => {
    const update = () => setTabVisible(document.visibilityState !== 'hidden');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const readingChat = !isMinimized && tabVisible ? activeChatId : null;
  useEffect(() => {
    const store = useNotificationStore.getState();
    store.setOpenChat(readingChat);
    if (!readingChat) return;
    if (store.unread[readingChat] && activeChat?.type === 'dm') markChatRead(readingChat);
    store.readChat(readingChat);
    return () => useNotificationStore.getState().setOpenChat(null);
  }, [readingChat, activeChat?.type]);

  // A notification was clicked: show its conversation
  useEffect(() => {
    if (!wantedChat) return;
    const friendship = friendships.find((f) => f.status === 'ACCEPTED' && (f.userId === wantedChat || f.friendId === wantedChat));
    const group = groups.find((g) => g.id === wantedChat);
    if (friendship) setActiveChat({ type: 'dm', user: friendship.userId === wantedChat ? friendship.user : friendship.friend });
    else if (group) setActiveChat({ type: 'group', group });
    else return;
    useNotificationStore.getState().setWantedChat(null);
  }, [wantedChat, friendships, groups]);

  const fetchFriends = async () => {
    try {
      setFriendships(await loadFriendships());
    } catch { /* tried again when the connection is back */ }
    finally { setIsLoading(false); }
  };

  const fetchGroups = async () => {
    try {
      const res = await fetch('/api/social/groups');
      if (res.ok) {
        const data = await res.json();
        setGroups(data.groups);
      }
    } catch { /* */ }
  };

  // ─── Socket listeners ──────────────────────────────────────────────────────

  useEffect(() => {
    if (!socket) return;

    const onFriendRequest = ({ friendship }: { friendship: Friendship }) => {
      setFriendships((prev) => {
        const exists = prev.find((f) => f.id === friendship.id);
        if (exists) return prev.map((f) => (f.id === friendship.id ? friendship : f));
        return [friendship, ...prev];
      });
      if (friendship.status === 'ACCEPTED') fetchFriends(); // says who of them is online
    };
    const onFriendRemoved = ({ friendshipId, userId, friendId }: { friendshipId: string; userId: string; friendId: string }) => {
      setFriendships((prev) => prev.filter((f) => f.id !== friendshipId));
      if (current.current === (userId === currentUser?.id ? friendId : userId)) setActiveChat(null);
    };
    const onMessageDeleted = ({ id }: { id: string }) => {
      setMessages((prev) => prev.filter((m) => m.id !== id));
      for (const [chat, kept] of seen.current) seen.current.set(chat, { ...kept, messages: kept.messages.filter((m) => m.id !== id) });
    };

    // The counts of other conversations are kept by lib/client/notifications.ts
    const received = (chatId: string, message: Message) => {
      if (current.current === chatId) setMessages((prev) => withMessages(prev, [message]));
    };
    const onMessageReceived = ({ message }: { message: Message }) => {
      const mine = message.senderId === currentUser?.id;
      received(mine ? message.receiverId! : message.senderId, message);
      if (!mine && useNotificationStore.getState().openChat === message.senderId) markChatRead(message.senderId);
    };
    const onGroupMessage = ({ message }: { message: Message }) => received(message.groupId!, message);

    const onMembersChanged = ({ groupId, userId, disbanded }: { groupId?: string; userId?: string; disbanded?: boolean }) => {
      if (groupId && (disbanded || userId === currentUser?.id) && current.current === groupId) setActiveChat(null);
      fetchGroups();
    };
    // Messages that were sent while the connection was lost
    const onConnect = () => {
      fetchFriends();
      fetchGroups();
      if (activeChat) openMessages(activeChat);
    };

    socket.on('messenger:friend_request', onFriendRequest);
    socket.on('messenger:friend_removed', onFriendRemoved);
    socket.on('messenger:message_deleted', onMessageDeleted);
    socket.on('messenger:message_received', onMessageReceived);
    socket.on('group:message_received', onGroupMessage);
    socket.on('group:member_joined', onMembersChanged);
    socket.on('group:member_left', onMembersChanged);
    socket.on('connect', onConnect);

    return () => {
      socket.off('messenger:friend_request', onFriendRequest);
      socket.off('messenger:friend_removed', onFriendRemoved);
      socket.off('messenger:message_deleted', onMessageDeleted);
      socket.off('messenger:message_received', onMessageReceived);
      socket.off('group:message_received', onGroupMessage);
      socket.off('group:member_joined', onMembersChanged);
      socket.off('group:member_left', onMembersChanged);
      socket.off('connect', onConnect);
    };
  }, [socket, activeChat, currentUser?.id, openMessages]);

  // ─── Actions ────────────────────────────────────────────────────────────────

  const sendFriendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addFriendUsername.trim()) return;
    setAddFriendStatus(null);
    try {
      const res = await fetch('/api/social/friends', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: addFriendUsername }),
      });
      const data = await res.json();
      if (res.ok) {
        setAddFriendStatus({ type: 'success', text: 'Request sent!' });
        setFriendships((prev) => [data.friendship, ...prev]);
        setAddFriendUsername('');
      } else {
        setAddFriendStatus({ type: 'error', text: data.error });
      }
    } catch {
      setAddFriendStatus({ type: 'error', text: 'An error occurred' });
    }
  };

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || selectedMembers.length === 0) return;
    try {
      const res = await fetch('/api/social/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: groupName, memberIds: selectedMembers }),
      });
      if (res.ok) {
        const data = await res.json();
        setGroups((prev) => [data.group, ...prev]);
        setGroupName('');
        setSelectedMembers([]);
        setAddMode(null);
        setActiveChat({ type: 'group', group: data.group });
        return;
      }
      showToast({ type: 'error', message: (await res.json().catch(() => null))?.error ?? 'The group could not be created' });
    } catch {
      showToast({ type: 'error', message: 'The group could not be created. Check your connection' });
    }
  };

  /** Changes something; says so if it did not work. */
  const change = async (method: 'PATCH' | 'DELETE', url: string, body?: unknown) => {
    const res = await fetch(url, {
      method,
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) showToast({ type: 'error', message: data?.error ?? 'That did not work. Check your connection and try again' });
    return res?.ok ? data : null;
  };

  const respondToRequest = async (friendshipId: string, action: 'ACCEPT' | 'REJECT') => {
    const data = await change('PATCH', '/api/social/friends', { friendshipId, action });
    if (!data) return;
    const from = friendships.find((f) => f.id === friendshipId)?.userId;
    if (from) useNotificationStore.getState().remove(requestFrom(from));
    setFriendships((prev) => (action === 'REJECT'
      ? prev.filter((f) => f.id !== friendshipId)
      : prev.map((f) => (f.id === friendshipId ? data.friendship : f))));
    if (action === 'ACCEPT') fetchFriends();
  };

  const removeFriendship = async (id: string) => {
    if (await change('DELETE', `/api/social/friends?id=${id}`)) setFriendships((prev) => prev.filter((f) => f.id !== id));
  };

  const askToRemoveFriend = (user: Person) => {
    const friendship = acceptedFriends.find((f) => otherPerson(f).id === user.id);
    if (!friendship) return;
    setQuestion({
      title: `Remove ${user.displayName}?`,
      message: 'You can no longer message or call each other. The messages come back if you become friends again. Files you shared stay shared until you stop sharing them in File Explorer.',
      confirmLabel: 'Remove friend',
      onConfirm: async () => { await removeFriendship(friendship.id); setActiveChat((chat) => (chat?.type === 'dm' && chat.user.id === user.id ? null : chat)); },
    });
  };

  const askToLeave = (group: Group) => {
    const isOwner = group.ownerId === currentUser?.id;
    setShowGroup(false);
    setQuestion({
      title: isOwner ? `Delete "${group.name}"?` : `Leave "${group.name}"?`,
      message: isOwner ? 'The group and all its messages are deleted for everyone in it. This cannot be undone.' : 'You no longer see its messages. The owner can add you again.',
      confirmLabel: isOwner ? 'Delete group' : 'Leave group',
      onConfirm: async () => {
        if (!(await change('PATCH', '/api/social/groups', { groupId: group.id, action: 'LEAVE' }))) return;
        setGroups((prev) => prev.filter((g) => g.id !== group.id));
        setActiveChat((chat) => (chat && chatIdOf(chat) === group.id ? null : chat));
      },
    });
  };

  const askToDelete = (message: Message) => setQuestion({
    title: 'Delete this message?',
    message: message.attachmentId
      ? 'It is deleted for everyone, and they can no longer open the file. The file stays in your files.'
      : 'It is deleted for everyone in this chat. This cannot be undone.',
    confirmLabel: 'Delete',
    onConfirm: async () => {
      if (await change('DELETE', `/api/social/messages?id=${message.id}`)) setMessages((prev) => prev.filter((m) => m.id !== message.id));
    },
  });

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageInput.trim() || !activeChat) return;

    const content = messageInput;
    setMessageInput('');

    try {
      const body: Record<string, string> = { content };
      if (activeChat.type === 'dm') body.receiverId = activeChat.user.id;
      else body.groupId = activeChat.group.id;

      const res = await fetch('/api/social/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error);
      if (current.current === chatIdOf(activeChat)) setMessages((prev) => withMessages(prev, [data.message]));
    } catch (err) {
      // Nothing that was written gets lost
      setMessageInput((typed) => typed || content);
      showToast({ type: 'error', message: (err as Error).message && !(err instanceof TypeError) ? (err as Error).message : 'The message could not be sent. Check your connection and try again' });
    }
  };

  // ─── Helpers ────────────────────────────────────────────────────────────────
  const downloadAttachment = async (id: string, name: string) => {
    const res = await fetch(`/api/fs/${id}/download`, { credentials: 'include' }).catch(() => null);
    if (!res?.ok) return showToast({ type: 'error', message: res ? 'This file is no longer there, or no longer shared with you' : 'No connection. Try again in a moment' });
    const url = URL.createObjectURL(await res.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const pendingRequests = friendships.filter((f) => f.status === 'PENDING');
  const acceptedFriends = friendships.filter((f) => f.status === 'ACCEPTED');
  const isOnline = (userId: string) => onlineUsers.has(userId);
  const getPresence = (userId: string) => friendPresence.get(userId);

  const filteredFriends = searchQuery
    ? acceptedFriends.filter((f) => {
        const other = otherPerson(f);
        return other.displayName.toLowerCase().includes(searchQuery.toLowerCase())
          || other.username.toLowerCase().includes(searchQuery.toLowerCase());
      })
    : acceptedFriends;

  const filteredGroups = searchQuery
    ? groups.filter((g) => g.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : groups;

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="relative flex h-full w-full overflow-hidden" style={{ background: '#0f0f17', color: '#e4e4ef' }}>

      {/* ─── Sidebar ─────────────────────────────────────────────────────── */}
      <div className={`${activeChat ? 'hidden md:flex' : 'flex'} w-full md:w-72 shrink-0 flex-col select-none`} style={{ borderRight: '1px solid rgba(255,255,255,0.06)', background: '#13131d' }}>

        {/* Header */}
        <div className="p-3 flex items-center justify-between shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <MessageSquare size={16} className="text-blue-400" />
            Messenger
          </h2>
          <div className="flex gap-1">
            <button
              onClick={() => setAddMode(addMode === 'friend' ? null : 'friend')}
              className="p-1.5 rounded-md transition-colors hover:bg-white/10"
              title="Add friend"
              aria-label="Add friend"
            >
              <UserPlus size={14} />
            </button>
            <button
              onClick={() => setAddMode(addMode === 'group' ? null : 'group')}
              className="p-1.5 rounded-md transition-colors hover:bg-white/10"
              title="New group"
              aria-label="New group"
            >
              <Users size={14} />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="px-3 py-2 shrink-0">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg" style={{ background: 'rgba(255,255,255,0.05)' }}>
            <Search size={13} className="text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="bg-transparent text-xs outline-none flex-1 placeholder:text-zinc-600"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-3">

          {/* Add Friend Form */}
          {addMode === 'friend' && (
            <div className="p-3 rounded-lg" style={{ background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.15)' }}>
              <form onSubmit={sendFriendRequest} className="space-y-2">
                <input
                  type="text" placeholder="Username"
                  value={addFriendUsername}
                  onChange={(e) => setAddFriendUsername(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md outline-none"
                  style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)' }}
                />
                <button type="submit" className="w-full py-1.5 bg-blue-600 text-white text-xs rounded-md hover:bg-blue-700 transition-colors font-medium">
                  Send Request
                </button>
                {addFriendStatus && (
                  <p className={`text-[11px] ${addFriendStatus.type === 'error' ? 'text-red-400' : 'text-emerald-400'}`}>
                    {addFriendStatus.text}
                  </p>
                )}
              </form>
            </div>
          )}

          {/* Create Group Form */}
          {addMode === 'group' && (
            <div className="p-3 rounded-lg" style={{ background: 'rgba(139,92,246,0.08)', border: '1px solid rgba(139,92,246,0.15)' }}>
              <form onSubmit={createGroup} className="space-y-2">
                <input
                  type="text" placeholder="Group name"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md outline-none"
                  style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)' }}
                />
                <div className="text-[11px] text-zinc-500 mb-1">Select members:</div>
                <div className="max-h-28 overflow-y-auto space-y-1">
                  {acceptedFriends.map((f) => {
                    const other = otherPerson(f);
                    const selected = selectedMembers.includes(other.id);
                    return (
                      <label key={other.id} className="flex items-center gap-2 px-2 py-1 rounded cursor-pointer hover:bg-white/5 text-xs">
                        <input
                          type="checkbox" checked={selected}
                          onChange={() => setSelectedMembers((prev) =>
                            selected ? prev.filter((id) => id !== other.id) : [...prev, other.id]
                          )}
                          className="rounded"
                        />
                        {other.displayName}
                      </label>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  disabled={!groupName.trim() || selectedMembers.length === 0}
                  className="w-full py-1.5 bg-violet-600 text-white text-xs rounded-md hover:bg-violet-700 transition-colors font-medium disabled:opacity-40"
                >
                  Create Group ({selectedMembers.length} members)
                </button>
              </form>
            </div>
          )}

          {/* Pending Requests */}
          {pendingRequests.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold text-zinc-500 mb-1.5 px-2 uppercase tracking-widest">Requests</div>
              {pendingRequests.map((req) => {
                const other = otherPerson(req);
                const isIncoming = req.userId !== currentUser?.id;
                return (
                  <div key={req.id} className="flex items-center justify-between p-2 rounded-lg hover:bg-white/5 transition-colors">
                    <div className="flex items-center gap-2 truncate">
                      <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs font-bold" style={{ background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)' }}>
                        {other.displayName[0]?.toUpperCase() ?? '?'}
                      </div>
                      <span className="text-xs truncate">{other.displayName}</span>
                    </div>
                    {isIncoming ? (
                      <div className="flex gap-1">
                        <button aria-label={`Accept ${other.displayName}`} title="Accept" onClick={() => respondToRequest(req.id, 'ACCEPT')} className="p-1 text-emerald-400 hover:bg-emerald-500/10 rounded transition-colors">
                          <Check size={14} />
                        </button>
                        <button aria-label={`Decline ${other.displayName}`} title="Decline" onClick={() => respondToRequest(req.id, 'REJECT')} className="p-1 text-red-400 hover:bg-red-500/10 rounded transition-colors">
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <button onClick={() => removeFriendship(req.id)} aria-label={`Cancel the request to ${other.displayName}`} className="shrink-0 px-2 py-1 rounded text-[11px] text-zinc-400 hover:bg-white/10 transition-colors">
                        Cancel
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Groups */}
          {filteredGroups.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold text-zinc-500 mb-1.5 px-2 uppercase tracking-widest">Groups</div>
              {filteredGroups.map((group) => {
                const unread = unreadCounts[group.id] ?? 0;
                const isActive = activeChat?.type === 'group' && activeChat.group.id === group.id;
                return (
                  <button
                    key={group.id}
                    onClick={() => setActiveChat({ type: 'group', group })}
                    className={`w-full flex items-center gap-2.5 p-2 rounded-lg transition-colors text-left ${isActive ? 'bg-violet-500/15' : 'hover:bg-white/5'}`}
                  >
                    <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs" style={{ background: 'linear-gradient(135deg, #8b5cf6, #ec4899)' }}>
                      <Hash size={14} />
                    </div>
                    <div className="flex-1 truncate">
                      <div className="text-xs font-medium">{group.name}</div>
                      <div className="text-[10px] text-zinc-500">{group.members.length} members</div>
                    </div>
                    {unread > 0 && (
                      <span className="bg-violet-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">{unread}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Friends */}
          <div>
            <div className="text-[10px] font-semibold text-zinc-500 mb-1.5 px-2 uppercase tracking-widest">
              Friends {acceptedFriends.length > 0 && `(${acceptedFriends.length})`}
            </div>
            {filteredFriends.length === 0 ? (
              <p className="text-[11px] text-zinc-500 px-2">{isLoading ? 'Loading…' : searchQuery ? 'Nobody found' : 'No friends yet. Add one with the button above'}</p>
            ) : (
              filteredFriends.map((friendship) => {
                const friend = otherPerson(friendship);
                const online = isOnline(friend.id);
                const presence = getPresence(friend.id);
                const unread = unreadCounts[friend.id] ?? 0;
                const isActive = activeChat?.type === 'dm' && activeChat.user.id === friend.id;
                return (
                  <button
                    key={friendship.id}
                    onClick={() => setActiveChat({ type: 'dm', user: friend })}
                    className={`w-full flex items-center gap-2.5 p-2 rounded-lg transition-colors text-left ${isActive ? 'bg-blue-500/15' : 'hover:bg-white/5'}`}
                  >
                    <div className="relative">
                      <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs font-bold" style={{ background: 'linear-gradient(135deg, #3b82f6, #06b6d4)' }}>
                        {friend.displayName[0]?.toUpperCase() ?? '?'}
                      </div>
                      <div className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 ${online ? 'bg-emerald-400' : 'bg-zinc-600'}`} style={{ borderColor: '#13131d' }} />
                    </div>
                    <div className="flex-1 truncate">
                      <div className="text-xs font-medium">{friend.displayName}</div>
                      <div className="text-[10px] text-zinc-500 truncate">
                        {!online
                          ? 'Offline'
                          : presence?.currentApp
                            ? `Using ${presence.currentApp}`
                            : presence?.statusText
                              ? presence.statusText
                              : 'Online'}
                      </div>
                    </div>
                    {unread > 0 && (
                      <span className="bg-blue-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">{unread}</span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* ─── Main Chat Area ──────────────────────────────────────────────── */}
      <div className={`${activeChat ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col`} style={{ background: '#0f0f17' }}>
        {activeChat ? (
          <>
            {/* Chat Header */}
            <div className="px-4 py-3 flex items-center justify-between shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)' }}>
              <div className="flex items-center gap-3 min-w-0 [&_h3]:truncate [&_p]:truncate">
                <button onClick={() => setActiveChat(null)} aria-label="Back to all chats" className="p-1 hover:bg-white/10 rounded-md transition-colors md:hidden">
                  <ChevronLeft size={16} />
                </button>
                {activeChat.type === 'dm' ? (
                  <>
                    <div className="relative">
                      <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold" style={{ background: 'linear-gradient(135deg, #3b82f6, #06b6d4)' }}>
                        {activeChat.user.displayName[0]?.toUpperCase() ?? '?'}
                      </div>
                      <div className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 ${isOnline(activeChat.user.id) ? 'bg-emerald-400' : 'bg-zinc-600'}`} style={{ borderColor: '#0f0f17' }} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">{activeChat.user.displayName}</h3>
                      <p className="text-[11px] text-zinc-500">@{activeChat.user.username}</p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm" style={{ background: 'linear-gradient(135deg, #8b5cf6, #ec4899)' }}>
                      <Hash size={16} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">{activeChat.group.name}</h3>
                      <p className="text-[11px] text-zinc-500">{activeGroup?.members.length} members</p>
                    </div>
                  </>
                )}
              </div>
              {activeChat.type === 'dm' && (
                <div className="flex gap-1">
                  <button className="p-2 hover:bg-white/10 rounded-md transition-colors" title="Voice call" aria-label="Voice call" onClick={() => initiateCall(activeChat.user, 'audio')}>
                    <Phone size={15} className="text-zinc-400" />
                  </button>
                  <button className="p-2 hover:bg-white/10 rounded-md transition-colors" title="Video call" aria-label="Video call" onClick={() => initiateCall(activeChat.user, 'video')}>
                    <Video size={15} className="text-zinc-400" />
                  </button>
                  <button className="p-2 hover:bg-white/10 rounded-md transition-colors" title="Remove friend" aria-label="Remove friend" onClick={() => askToRemoveFriend(activeChat.user)}>
                    <UserMinus size={15} className="text-zinc-400" />
                  </button>
                </div>
              )}
              {activeChat.type === 'group' && (
                <button className="p-2 hover:bg-white/10 rounded-md transition-colors" title="Members, leave" aria-label="Group members" onClick={() => setShowGroup(true)}>
                  <Users size={15} className="text-zinc-400" />
                </button>
              )}
            </div>

            {/* Messages */}
            <div ref={messageList} className="flex-1 overflow-y-auto px-4 py-4 space-y-3" role="log" aria-label="Messages">
              {hasOlder && (
                <button onClick={loadOlder} disabled={loadingOlder} className="block mx-auto px-3 py-1 rounded-full text-xs text-zinc-300 hover:bg-white/10 disabled:opacity-50" style={{ border: '1px solid rgba(255,255,255,0.1)' }}>
                  {loadingOlder ? 'Loading…' : 'Show older messages'}
                </button>
              )}
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-zinc-600 text-sm">
                  <div className="text-center">
                    <MessageSquare size={32} className="mx-auto mb-2 opacity-30" />
                    <p>No messages yet. Say hi!</p>
                  </div>
                </div>
              ) : (
                messages.map((msg, i) => {
                  const isMine = msg.senderId === currentUser?.id;
                  const newDay = i === 0 || dayOf(messages[i - 1].createdAt) !== dayOf(msg.createdAt);
                  return (
                    <React.Fragment key={msg.id}>
                    {newDay && <div className="text-center text-[11px] text-zinc-500">{dayOf(msg.createdAt)}</div>}
                    <div className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                      {/* Show sender name in groups */}
                      {activeChat.type === 'group' && !isMine && msg.sender && (
                        <span className="text-[10px] text-zinc-500 mb-0.5 ml-1">{msg.sender.displayName}</span>
                      )}
                      <div className={`max-w-[85%] md:max-w-[70%] flex items-center gap-1 ${isMine ? 'flex-row-reverse' : ''}`}>
                      <div className={`min-w-0 px-3.5 py-2 rounded-2xl text-sm break-words whitespace-pre-wrap ${
                        isMine
                          ? 'bg-blue-600 text-white rounded-br-sm'
                          : 'rounded-bl-sm text-zinc-100'
                      }`} style={isMine ? {} : { background: 'rgba(255,255,255,0.06)' }}>
                        {msg.content}
                        {msg.attachmentName && (
                          <div className="mt-1.5 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs" style={{ background: 'rgba(0,0,0,0.2)' }}>
                            <FileText size={13} />
                            <span className="truncate flex-1">{msg.attachmentName}</span>
                            <button onClick={() => downloadAttachment(msg.attachmentId!, msg.attachmentName!)} aria-label={`Download ${msg.attachmentName}`} title="Download" className="shrink-0 p-1 -m-1 opacity-70 hover:opacity-100">
                              <Download size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                      {isMine && (
                        <button onClick={() => askToDelete(msg)} aria-label={`Delete message: ${msg.content.slice(0, 40)}`} title="Delete" className="shrink-0 p-1.5 rounded-md text-zinc-600 hover:text-red-400 hover:bg-white/5 transition-colors">
                          <Trash2 size={13} />
                        </button>
                      )}
                      </div>
                      <span className="text-[10px] text-zinc-600 mt-0.5 mx-1">
                        {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {/* Input */}
            <div className="px-4 py-3 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
              <form onSubmit={sendMessage} className="flex items-center gap-2">
                <button type="button" className="p-2 hover:bg-white/10 rounded-md transition-colors" title="Attach file" aria-label="Attach file" onClick={() => fileInputRef.current?.click()}>
                  <Paperclip size={15} className="text-zinc-500" />
                </button>
                <input type="file" ref={fileInputRef} style={{ display: 'none' }} onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file || !activeChat) return;
                  const form = new FormData();
                  form.append('file', file);
                  if (activeChat.type === 'dm') form.append('receiverId', activeChat.user.id);
                  else form.append('groupId', activeChat.group.id);
                  e.target.value = '';
                  const res = await fetch('/api/social/messages', { method: 'POST', body: form }).catch(() => null);
                  const data = await res?.json().catch(() => null);
                  if (!res?.ok) return showToast({ type: 'error', message: data?.error ?? 'The file could not be sent' });
                  if (current.current === chatIdOf(activeChat)) setMessages((prev) => withMessages(prev, [data.message]));
                }} />
                <input
                  type="text" value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-xl text-sm outline-none placeholder:text-zinc-600"
                  style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.06)' }}
                />
                <button
                  type="submit" disabled={!messageInput.trim()} aria-label="Send"
                  className="p-2.5 rounded-xl bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Send size={14} />
                </button>
              </form>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-zinc-600">
            <MessageSquare size={48} className="mb-3 opacity-15" />
            <p className="text-sm">Select a conversation</p>
            <p className="text-xs text-zinc-700 mt-1">or add a friend to get started</p>
          </div>
        )}
      </div>

      {showGroup && activeGroup && currentUser && (
        <GroupDialog group={activeGroup} myId={currentUser.id} friends={acceptedFriends} onLeave={() => askToLeave(activeGroup)} onClose={() => setShowGroup(false)} />
      )}
      {question && <ConfirmDialog {...question} onClose={() => setQuestion(null)} />}
    </div>
  );
}
