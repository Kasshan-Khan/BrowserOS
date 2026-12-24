import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextFile, decodeText, isInlineSafe, viewerKind, contentDisposition, opensInViewer, formatBytes, copyName, sortNodes } from '../lib/files';
import { decodeDataUrl } from '../lib/data-url';

test('text files are recognised by type or extension', () => {
  assert.equal(isTextFile('notes.txt', 'text/plain'), true);
  assert.equal(isTextFile('data.json', 'application/json'), true);
  assert.equal(isTextFile('main.ts', 'application/octet-stream'), true); // browsers often send no type
  assert.equal(isTextFile('photo.png', 'image/png'), false);
  assert.equal(isTextFile('archive.zip', 'application/zip'), false);
});

test('only valid UTF-8 without NUL bytes is kept as text', () => {
  assert.equal(decodeText(new TextEncoder().encode('héllo ✓')), 'héllo ✓');
  assert.equal(decodeText(new Uint8Array([0x68, 0x00, 0x69])), null);
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0xfd])), null);
});

test('only types that cannot run scripts are shown inline', () => {
  for (const ok of ['image/png', 'image/jpeg', 'application/pdf', 'video/mp4', 'audio/mpeg', 'text/plain']) {
    assert.equal(isInlineSafe(ok), true, ok);
  }
  for (const bad of ['text/html', 'image/svg+xml', 'application/xml', 'text/xml', 'application/javascript', 'application/octet-stream', '', null]) {
    assert.equal(isInlineSafe(bad), false, String(bad));
  }
});

test('viewer kind follows the safe type', () => {
  assert.equal(viewerKind('image/webp'), 'image');
  assert.equal(viewerKind('application/pdf'), 'pdf');
  assert.equal(viewerKind('audio/ogg'), 'audio');
  assert.equal(viewerKind('video/webm'), 'video');
  assert.equal(viewerKind('image/svg+xml'), 'other');
});

test('content disposition survives any file name', () => {
  assert.equal(contentDisposition('inline', 'a.png'), `inline; filename="a.png"; filename*=UTF-8''a.png`);
  const tricky = contentDisposition('attachment', 'é"\\\r\n.txt');
  assert.ok(!/[\r\n]/.test(tricky));
  assert.ok(tricky.startsWith('attachment; filename="'));
  assert.ok(tricky.includes(`filename*=UTF-8''${encodeURIComponent('é"\\\r\n.txt')}`));
});

test('files sent in chats open in the viewer, text in the editor', () => {
  assert.equal(opensInViewer({ name: 'photo.png', mimeType: 'image/png', storageKey: null }), true);
  assert.equal(opensInViewer({ name: 'notes.txt', mimeType: 'text/plain', storageKey: null }), false);
  assert.equal(opensInViewer({ name: 'New File.txt', mimeType: null, storageKey: null }), false);
  assert.equal(opensInViewer({ name: 'big.txt', mimeType: 'text/plain', storageKey: 'user/node' }), true); // too large for the database
});

test('data: URLs decode to their bytes, other text does not', () => {
  assert.deepEqual([...decodeDataUrl('data:image/png;base64,iVBOR/8=')!], [0x89, 0x50, 0x4e, 0x47, 0xff]);
  assert.equal(decodeDataUrl('hello'), null);
  assert.equal(decodeDataUrl('data:text/plain,hello'), null);
});

test('copies get a free name before the extension', () => {
  assert.equal(copyName('a.txt', 0), 'a.txt');
  assert.equal(copyName('a.txt', 1), 'a (copy).txt');
  assert.equal(copyName('a.txt', 2), 'a (copy 2).txt');
  assert.equal(copyName('v1.2', 1, true), 'v1.2 (copy)');
  assert.equal(copyName('.env', 1), '.env (copy)');
});

test('files are sorted the way people expect, folders first', () => {
  const file = (name: string, size = 0, updatedAt = '') => ({ name, type: 'FILE' as const, size, updatedAt });
  const items = [file('b10.txt', 5, '2026-01-03'), file('B2.txt', 9, '2026-01-01'), { name: 'z', type: 'DIRECTORY' as const }, file('a.md', 1, '2026-01-02')];
  const names = (...args: [key: 'name' | 'size' | 'updatedAt' | 'type', descending?: boolean]) => sortNodes(items, ...args).map((n) => n.name);
  assert.deepEqual(names('name'), ['z', 'a.md', 'B2.txt', 'b10.txt']);
  assert.deepEqual(names('name', true), ['z', 'b10.txt', 'B2.txt', 'a.md']);
  assert.deepEqual(names('size', true), ['z', 'B2.txt', 'b10.txt', 'a.md']);
  assert.deepEqual(names('updatedAt'), ['z', 'B2.txt', 'a.md', 'b10.txt']);
  assert.deepEqual(names('type'), ['z', 'a.md', 'B2.txt', 'b10.txt']);
  assert.equal(items[0].name, 'b10.txt'); // the list itself is not changed
});

test('sizes are readable', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(100 * 1024 * 1024), '100 MB');
});
