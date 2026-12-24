/**
 * Application registration entry point.
 * Import this file once in the client layout to register all built-in apps.
 */
import { lazy } from 'react';
import { appRegistry } from './app-registry';

// Lazy-load all apps for code splitting
const FileExplorer = lazy(() => import('@/components/apps/file-explorer/FileExplorer'));
const Terminal = lazy(() => import('@/components/apps/terminal/Terminal'));
const TextEditor = lazy(() => import('@/components/apps/text-editor/TextEditor'));
const Notes = lazy(() => import('@/components/apps/notes/Notes'));
const Calculator = lazy(() => import('@/components/apps/calculator/Calculator'));
const Settings = lazy(() => import('@/components/apps/settings/Settings'));
const Browser = lazy(() => import('@/components/apps/browser/Browser'));
const Messenger = lazy(() => import('@/components/apps/messenger/Messenger'));
const CollabEditor = lazy(() => import('@/components/apps/collab-editor/CollabEditor'));
const VideoCall = lazy(() => import('@/components/apps/video-call/VideoCall'));
const AirDrop = lazy(() => import('@/components/apps/airdrop/AirDrop'));
const Trash = lazy(() => import('@/components/apps/trash/Trash'));
const Code = lazy(() => import('@/components/apps/code/Code'));
const Documents = lazy(() => import('@/components/apps/documents/Documents'));
const FileViewer = lazy(() => import('@/components/apps/file-viewer/FileViewer'));

export function registerBuiltinApps(): void {
  appRegistry.register({
    id: 'file-explorer',
    name: 'File Explorer',
    icon: '📁',
    description: 'Browse and manage your files and folders',
    defaultSize: { width: 900, height: 600 },
    minSize: { width: 500, height: 350 },
    allowMultiple: true,
    component: FileExplorer,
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
    component: Terminal,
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
    component: TextEditor,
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
    component: Documents,
    categories: ['documents', 'writing', 'word', 'editor', 'collab', 'comments'],
  });

  appRegistry.register({
    id: 'code',
    name: 'Code',
    icon: '👨‍💻',
    description: 'Write and run Python, JavaScript and web pages',
    defaultSize: { width: 1000, height: 680 },
    minSize: { width: 420, height: 360 },
    allowMultiple: true,
    component: Code,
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
    component: Notes,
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
    component: Calculator,
    categories: ['calculator', 'math'],
  });

  appRegistry.register({
    id: 'settings',
    name: 'Settings',
    icon: '⚙️',
    description: 'System preferences and account settings',
    defaultSize: { width: 850, height: 600 },
    minSize: { width: 600, height: 450 },
    allowMultiple: false,
    component: Settings,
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
    component: Browser,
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
    component: Messenger,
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
    component: CollabEditor,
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
    component: VideoCall,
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
    component: AirDrop,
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
    component: Trash,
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
    component: FileViewer,
    hidden: true,
  });
}
