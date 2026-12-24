import { promisify } from 'node:util';
import { deflateRaw } from 'node:zlib';

// Writes zip files piece by piece, so that a folder can be downloaded without
// holding all of it in memory. Only what is needed here: no zip64 (the caller
// limits size and count), no encryption.

const deflate = promisify(deflateRaw);

export interface ZipEntry {
  /** With "/" between folders; a folder itself ends with "/" */
  path: string;
  data: Uint8Array;
  modified: Date;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * A name that is one harmless path segment on every system: "..\\x" is a valid
 * name here, but would leave the folder when unpacked on Windows.
 */
export function zipName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, (end) => '_'.repeat(end.length));
  return safe || '_';
}

/** Adds a number when a path was used before (names may differ only in replaced characters). */
export function uniquePath(path: string, used: Set<string>): string {
  const slash = path.endsWith('/') ? '/' : '';
  const plain = slash ? path.slice(0, -1) : path;
  const dot = slash ? -1 : plain.lastIndexOf('.');
  const at = dot > plain.lastIndexOf('/') + 1 ? dot : plain.length;
  let result = plain;
  for (let i = 2; used.has(result.toLowerCase()); i++) result = `${plain.slice(0, at)} (${i})${plain.slice(at)}`;
  used.add(result.toLowerCase());
  return result + slash;
}

const dosTime = (d: Date) => (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1);
const dosDate = (d: Date) => (Math.max(0, d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();

/** Sizes, checksum and so on: the same in the entry and in the list at the end. */
function commonFields(entry: ZipEntry, method: number, crc: number, packed: number, nameLength: number): Buffer {
  const b = Buffer.alloc(26);
  b.writeUInt16LE(20, 0); // version needed: 2.0
  b.writeUInt16LE(0x0800, 2); // names are UTF-8
  b.writeUInt16LE(method, 4);
  b.writeUInt16LE(dosTime(entry.modified), 6);
  b.writeUInt16LE(dosDate(entry.modified), 8);
  b.writeUInt32LE(crc, 10);
  b.writeUInt32LE(packed, 14);
  b.writeUInt32LE(entry.data.byteLength, 18);
  b.writeUInt16LE(nameLength, 22);
  return b;
}

export async function* zip(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Buffer> {
  const list: Buffer[] = [];
  let offset = 0;
  for await (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8');
    const deflated = entry.data.byteLength > 0 ? await deflate(entry.data) : null;
    // Photos and the like do not get smaller: keep them as they are
    const packed = deflated && deflated.byteLength < entry.data.byteLength ? deflated : Buffer.from(entry.data);
    const common = commonFields(entry, packed === deflated ? 8 : 0, crc32(entry.data), packed.byteLength, name.byteLength);

    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, name]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(entry.path.endsWith('/') ? 0x10 : 0, 6); // folder
    rest.writeUInt32LE(offset, 10);
    list.push(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 0]), common, rest, name]));

    offset += local.byteLength + packed.byteLength;
    yield local;
    if (packed.byteLength > 0) yield packed;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(list.length, 8);
  end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(directory.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  yield directory;
  yield end;
}
