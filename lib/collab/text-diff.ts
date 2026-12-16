// Shared by client and server. No dependencies.

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

export interface TextChange {
  index: number;
  deleteCount: number;
  insert: string;
}

/**
 * Describe the edit that turns `before` into `after` as a single splice.
 * A textarea change event is always one contiguous edit (typing, deleting,
 * pasting over a selection), so common prefix/suffix trimming is exact.
 * Returns null when the strings are equal.
 */
export function computeTextChange(before: string, after: string): TextChange | null {
  if (before === after) return null;

  let prefix = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (prefix < maxPrefix && before.charCodeAt(prefix) === after.charCodeAt(prefix)) {
    prefix++;
  }

  let suffix = 0;
  const maxSuffix = Math.min(before.length, after.length) - prefix;
  while (
    suffix < maxSuffix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix++;
  }

  // Never split a surrogate pair (emoji etc.): a lone half is not valid text
  if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) prefix--;
  if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) suffix--;

  return {
    index: prefix,
    deleteCount: before.length - prefix - suffix,
    insert: after.slice(prefix, after.length - suffix),
  };
}
