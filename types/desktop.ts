import type { NodeRef } from '@/lib/client/fs';
import type { WindowInstance } from '@/store/window.store';

export interface DesktopLayoutData {
  wallpaper: string;
  iconLayout: Array<{ appId: string; x: number; y: number }>;
  taskbarApps: string[];
}

/** The files in /home/Desktop and the folders they are in. */
export interface DesktopFolderData {
  home: NodeRef;
  folder: NodeRef;
  files: NodeRef[];
}

/** What the desktop page is sent with (lib/desktop-boot.ts). */
export interface DesktopBoot {
  layout: DesktopLayoutData;
  windows: WindowInstance[];
  /** Null when the Desktop folder does not exist (yet) */
  desktop: DesktopFolderData | null;
  /** The file of the user's calendar, if there is one */
  calendarId: string | null;
  onlineFriends: string[];
  /** Friends with unread messages or files to accept, and people who ask to be a friend */
  waiting: Array<{ id: string; name: string; isFriend: boolean; unread: number; files: number }>;
}
