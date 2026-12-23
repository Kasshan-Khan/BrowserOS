/** The bytes of a base64 data: URL; null for anything else. */
export function decodeDataUrl(content: string): Uint8Array<ArrayBuffer> | null {
  const match = /^data:[^,]{0,200};base64,/.exec(content);
  return match ? new Uint8Array(Buffer.from(content.slice(match[0].length), 'base64')) : null;
}
