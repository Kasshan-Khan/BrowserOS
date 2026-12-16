import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useWindowStore } from '../store/window.store';

const base = { title: 't', x: 0, y: 0, width: 100, height: 100, isMinimized: false, isMaximized: false };
const store = () => useWindowStore.getState();

beforeEach(() => useWindowStore.setState({ windows: [], maxZIndex: 100 }));

test('two different files open in two windows of the same app', () => {
  store().openWindow({ ...base, instanceId: 'text-editor-a', appId: 'text-editor', appState: { fileId: 'a' } });
  store().openWindow({ ...base, instanceId: 'text-editor-b', appId: 'text-editor', appState: { fileId: 'b' } });
  assert.deepEqual(store().windows.map((w) => w.instanceId), ['text-editor-a', 'text-editor-b']);
});

test('opening the same file again focuses and restores its window', () => {
  store().openWindow({ ...base, instanceId: 'text-editor-a', appId: 'text-editor', appState: { fileId: 'a' } });
  store().openWindow({ ...base, instanceId: 'text-editor-b', appId: 'text-editor', appState: { fileId: 'b' } });
  store().minimizeWindow('text-editor-a');
  store().openWindow({ ...base, instanceId: 'text-editor-a', appId: 'text-editor', appState: { fileId: 'a' } });
  const windows = store().windows;
  assert.equal(windows.length, 2);
  const a = windows.find((w) => w.instanceId === 'text-editor-a')!;
  assert.equal(a.isMinimized, false);
  assert.ok(a.zIndex > windows.find((w) => w.instanceId === 'text-editor-b')!.zIndex);
});

test('a second collab invite opens its own window', () => {
  const invite = (sessionId: string, fileId: string) =>
    store().openWindow({ ...base, instanceId: `collab-${sessionId}`, appId: 'collab-editor', appState: { fileId, collabSession: { sessionId } } });
  invite('s1', 'f1');
  invite('s2', 'f2'); // different file
  invite('s3', 'f1'); // same file, new session
  invite('s1', 'f1'); // repeated invite
  assert.deepEqual(store().windows.map((w) => w.instanceId), ['collab-s1', 'collab-s2', 'collab-s3']);
});

test('launching an app without a file still focuses its open window', () => {
  store().openWindow({ ...base, instanceId: 'calc-1', appId: 'calculator', appState: {} });
  store().openWindow({ ...base, instanceId: 'calc-2', appId: 'calculator', appState: {} });
  assert.equal(store().windows.length, 1);
});
