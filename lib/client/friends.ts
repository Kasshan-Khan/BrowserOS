import { useAuthStore } from '@/store/auth.store';
import { usePresenceStore } from '@/store/presence.store';

export interface Person { id: string; username: string; displayName: string; avatarUrl: string | null }

export interface Friendship {
  id: string;
  userId: string;
  friendId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  user: Person & { status?: string };
  friend: Person & { status?: string };
}

/** Friends and requests. Also updates who is online: a new friend was not known before. */
export async function loadFriendships(): Promise<Friendship[]> {
  const res = await fetch('/api/social/friends', { credentials: 'include' });
  if (!res.ok) throw new Error('Could not load your friends');
  const { friendships } = (await res.json()) as { friendships: Friendship[] };
  const accepted = friendships.filter((f) => f.status === 'ACCEPTED').flatMap((f) => [f.user, f.friend]);
  usePresenceStore.getState().setInitialOnline(accepted.filter((p) => p.status === 'ONLINE').map((p) => p.id));
  return friendships;
}

export const otherPerson = (f: Friendship): Person => (f.userId === useAuthStore.getState().user?.id ? f.friend : f.user);

export const loadFriends = async (): Promise<Person[]> =>
  (await loadFriendships()).filter((f) => f.status === 'ACCEPTED').map(otherPerson);
