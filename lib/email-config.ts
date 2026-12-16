// Email settings, kept free of server-only imports so they can be unit tested.

export function isEmailConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.BREVO_API_KEY);
}

/** "BrowserOS <me@gmail.com>" or "me@gmail.com" → { name?, email } */
export function parseSender(value: string | undefined): { name?: string; email: string } | null {
  const v = (value ?? '').trim();
  const match = v.match(/^(?:"?([^"<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>$/) ?? v.match(/^()([^<>\s]+@[^<>\s]+)$/);
  if (!match) return null;
  const name = match[1]?.trim();
  return name ? { name, email: match[2] } : { email: match[2] };
}
