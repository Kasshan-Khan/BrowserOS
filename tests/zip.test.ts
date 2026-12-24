import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { crc32, uniquePath, zip, zipName, type ZipEntry } from '../lib/zip';

/** Reads a zip the way unpackers do: from the list at the end. */
function read(file: Buffer): Record<string, string> {
  const end = file.byteLength - 22;
  assert.equal(file.readUInt32LE(end), 0x06054b50);
  const found: Record<string, string> = {};
  let at = file.readUInt32LE(end + 16);
  for (let i = 0; i < file.readUInt16LE(end + 10); i++) {
    assert.equal(file.readUInt32LE(at), 0x02014b50);
    const [method, crc, packed, size, nameLength, local] = [file.readUInt16LE(at + 10), file.readUInt32LE(at + 16), file.readUInt32LE(at + 20), file.readUInt32LE(at + 24), file.readUInt16LE(at + 28), file.readUInt32LE(at + 42)];
    const name = file.toString('utf8', at + 46, at + 46 + nameLength);
    assert.equal(file.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const raw = file.subarray(start, start + packed);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(data.byteLength, size);
    assert.equal(crc32(data), crc);
    found[name] = data.toString('utf8');
    at += 46 + nameLength;
  }
  assert.equal(at, end);
  return found;
}

test('a zip holds files, folders and names in any language', async () => {
  const modified = new Date('2026-12-24T10:20:30Z');
  const long = 'hello '.repeat(1000);
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { path: 'Trip/', data: new Uint8Array(), modified };
    yield { path: 'Trip/plan.txt', data: Buffer.from(long), modified };
    yield { path: 'Trip/नमस्ते 🎉.txt', data: Buffer.from('hi'), modified };
    yield { path: 'empty.txt', data: new Uint8Array(), modified };
  }
  const parts: Buffer[] = [];
  for await (const part of zip(entries())) parts.push(part);
  const file = Buffer.concat(parts);
  assert.ok(file.byteLength < long.length);
  assert.deepEqual(read(file), { 'Trip/': '', 'Trip/plan.txt': long, 'Trip/नमस्ते 🎉.txt': 'hi', 'empty.txt': '' });
});

test('an empty zip is valid, and the checksum is the standard one', async () => {
  const parts: Buffer[] = [];
  for await (const part of zip((async function* () {})())) parts.push(part);
  assert.deepEqual(read(Buffer.concat(parts)), {});
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('names cannot leave the folder they are unpacked to', () => {
  assert.equal(zipName('..\\..\\evil.exe'), '.._.._evil.exe');
  assert.equal(zipName('C:\\x'), 'C__x');
  assert.equal(zipName('..'), '__');
  assert.equal(zipName('ends with dot.'), 'ends with dot_');
  assert.equal(zipName('fine name.txt'), 'fine name.txt');
});

test('two items never get the same path', () => {
  const used = new Set<string>();
  assert.equal(uniquePath('a/x_y.txt', used), 'a/x_y.txt');
  assert.equal(uniquePath('a/x_y.txt', used), 'a/x_y (2).txt');
  assert.equal(uniquePath('a/X_y.txt', used), 'a/X_y (3).txt');
  assert.equal(uniquePath('b/.env', used), 'b/.env');
  assert.equal(uniquePath('b/.env', used), 'b/.env (2)');
  assert.equal(uniquePath('c/', used), 'c/');
  assert.equal(uniquePath('c/', used), 'c (2)/');
});
