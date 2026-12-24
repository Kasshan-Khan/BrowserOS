/**
 * Application registration entry point.
 * Import this file once in the client layout to register all built-in apps.
 */
import { lazy, type ComponentType } from 'react';
import { appRegistry, type AppWindowProps } from './app-registry';

// Every app is a download of its own, made when it is first opened, or a little
// earlier with preload()
function app(load: () => Promise<{ default: ComponentType<AppWindowProps> }>) {
  return { component: lazy(load), preload: load };
}

const FileExplorer = app(() => import('@/components/apps/file-explorer/FileExplorer'));
const Terminal = app(() => import('@/components/apps/terminal/Terminal'));
const TextEditor = app(() => import('@/components/apps/text-editor/TextEditor'));
const Notes = app(() => import('@/components/apps/notes/Notes'));
const Calculator = app(() => import('@/components/apps/calculator/Calculator'));
const Settings = app(() => import('@/components/apps/settings/Settings'));
const Calendar = app(() => import('@/components/apps/calendar/Calendar'));
const Browser = app(() => import('@/components/apps/browser/Browser'));
const Messenger = app(() => import('@/components/apps/messenger/Messenger'));
const CollabEditor = app(() => import('@/components/apps/collab-editor/CollabEditor'));
const VideoCall = app(() => import('@/components/apps/video-call/VideoCall'));
const AirDrop = app(() => import('@/components/apps/airdrop/AirDrop'));
const Trash = app(() => import('@/components/apps/trash/Trash'));
const Sheets = app(() => import('@/components/apps/sheets/Sheets'));
const Paint = app(() => import('@/components/apps/paint/Paint'));
const Code = app(() => import('@/components/apps/code/Code'));
const Documents = app(() => import('@/components/apps/documents/Documents'));
const FileViewer = app(() => import('@/components/apps/file-viewer/FileViewer'));

export function registerBuiltinApps(): void {
  appRegistry.register({
    id: 'file-explorer',
    name: 'File Explorer',
    icon: '📁',
    description: 'Browse and manage your files and folders',
    defaultSize: { width: 900, height: 600 },
    minSize: { width: 500, height: 350 },
    allowMultiple: true,
    ...FileExplorer,
    categories: ['files', 'documents', 'folders'],
    shortcut: 'Meta+E',
  });

  appRegistry.register({
    id: 'terminal',
    name: 'Terminal',
    icon: '🖥️',
    description: 'Command-line interface for your virtual filesystem',
    defaultSize: { width: 800, height: 500 },
    minSize: { width: 400, height: 300 },
    allowMultiple: true,
    ...Terminal,
    categories: ['terminal', 'shell', 'command'],
    shortcut: 'Meta+T',
  });

  appRegistry.register({
    id: 'text-editor',
    name: 'Text Editor',
    icon: '📝',
    description: 'Edit plain text and code files',
    defaultSize: { width: 900, height: 650 },
    minSize: { width: 500, height: 400 },
    allowMultiple: true,
    ...TextEditor,
    categories: ['editor', 'text', 'code', 'files'],
  });

  appRegistry.register({
    id: 'documents',
    name: 'Documents',
    icon: '📃',
    description: 'Write formatted documents with friends, with comments and version history',
    defaultSize: { width: 960, height: 680 },
    minSize: { width: 420, height: 360 },
    allowMultiple: true,
    ...Documents,
    categories: ['documents', 'writing', 'word', 'editor', 'collab', 'comments'],
  });

  appRegistry.register({
    id: 'sheets',
    name: 'Sheets',
    icon: '📊',
    description: 'Spreadsheets with formulas, saved as .csv files',
    defaultSize: { width: 960, height: 640 },
    minSize: { width: 420, height: 320 },
    allowMultiple: true,
    ...Sheets,
    categories: ['spreadsheet', 'excel', 'csv', 'table', 'formulas', 'numbers'],
  });

  appRegistry.register({
    id: 'paint',
    name: 'Paint',
    icon: '🎨',
    description: 'Draw, and save it as a picture',
    defaultSize: { width: 980, height: 700 },
    minSize: { width: 360, height: 320 },
    allowMultiple: true,
    ...Paint,
    categories: ['draw', 'drawing', 'picture', 'sketch', 'whiteboard'],
  });

  appRegistry.register({
    id: 'code',
    name: 'Code',
    icon: '👨‍💻',
    description: 'Write and run Python, JavaScript and web pages',
    defaultSize: { width: 1000, height: 680 },
    minSize: { width: 420, height: 360 },
    allowMultiple: true,
    ...Code,
    categories: ['development', 'code', 'python', 'javascript', 'html', 'run', 'program'],
  });

  appRegistry.register({
    id: 'notes',
    name: 'Notes',
    icon: '🗒️',
    description: 'Quick notes and memos',
    defaultSize: { width: 600, height: 500 },
    minSize: { width: 350, height: 300 },
    allowMultiple: false,
    ...Notes,
    categories: ['notes', 'memo', 'writing'],
  });

  appRegistry.register({
    id: 'calculator',
    name: 'Calculator',
    icon: '🧮',
    description: 'Basic and scientific calculator',
    defaultSize: { width: 320, height: 520 },
    minSize: { width: 280, height: 460 },
    allowMultiple: false,
    ...Calculator,
    categories: ['calculator', 'math'],
  });

  appRegistry.register({
    id: 'calendar',
    name: 'Calendar',
    icon: '📅',
    description: 'Events with repeats and reminders, kept as an .ics file',
    defaultSize: { width: 920, height: 640 },
    minSize: { width: 620, height: 460 },
    allowMultiple: false,
    ...Calendar,
    categories: ['calendar', 'events', 'dates', 'reminder', 'schedule'],
  });

  appRegistry.register({
    id: 'settings',
    name: 'Settings',
    icon: '⚙️',
    description: 'System preferences and account settings',
    defaultSize: { width: 850, height: 600 },
    minSize: { width: 600, height: 450 },
    allowMultiple: false,
    ...Settings,
    categories: ['settings', 'preferences', 'system', 'account'],
    shortcut: 'Meta+,',
  });

  appRegistry.register({
    id: 'browser',
    name: 'Browser',
    icon: '🌐',
    description: 'Surf the web within BrowserOS',
    defaultSize: { width: 1000, height: 700 },
    minSize: { width: 600, height: 400 },
    allowMultiple: true,
    ...Browser,
    categories: ['browser', 'web', 'internet'],
  });

  appRegistry.register({
    id: 'messenger',
    name: 'Messenger',
    icon: '💬',
    description: 'Chat with friends in real-time',
    defaultSize: { width: 800, height: 600 },
    minSize: { width: 600, height: 400 },
    allowMultiple: false,
    ...Messenger,
    categories: ['social', 'chat', 'messenger'],
  });

  appRegistry.register({
    id: 'collab-editor',
    name: 'Collab Editor',
    icon: '👥',
    description: 'Collaboratively edit files with friends in real-time',
    defaultSize: { width: 950, height: 650 },
    minSize: { width: 600, height: 400 },
    allowMultiple: true,
    ...CollabEditor,
    categories: ['editor', 'collab', 'social', 'code'],
  });

  appRegistry.register({
    id: 'video-call',
    name: 'Video Call',
    icon: '📹',
    description: 'Voice and video calls with friends',
    defaultSize: { width: 640, height: 480 },
    minSize: { width: 400, height: 350 },
    allowMultiple: false,
    ...VideoCall,
    categories: ['social', 'call', 'video', 'voice'],
  });

  appRegistry.register({
    id: 'airdrop',
    name: 'AirDrop',
    icon: '📡',
    description: 'Send files to nearby friends instantly',
    defaultSize: { width: 700, height: 500 },
    minSize: { width: 550, height: 400 },
    allowMultiple: false,
    ...AirDrop,
    categories: ['social', 'files', 'transfer', 'share'],
  });

  appRegistry.register({
    id: 'trash',
    name: 'Trash',
    icon: '🗑️',
    description: 'Restore deleted files, or delete them for good',
    defaultSize: { width: 760, height: 520 },
    minSize: { width: 420, height: 320 },
    allowMultiple: false,
    ...Trash,
    categories: ['files', 'deleted', 'restore', 'recycle bin'],
  });

  appRegistry.register({
    id: 'file-viewer',
    name: 'File Viewer',
    icon: '🖼️',
    description: 'Shows uploaded images, PDFs, audio and video',
    defaultSize: { width: 800, height: 600 },
    minSize: { width: 320, height: 240 },
    allowMultiple: true,
    ...FileViewer,
    hidden: true,
  });
}
