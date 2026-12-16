import { createHash } from 'crypto';

/** Reset links are valid for this long. */
export const RESET_TOKEN_HOURS = 1;

/**
 * Only a hash of the token is stored, so the database (or a backup of it)
 * cannot be used to reset passwords. The raw token exists only in the email.
 */
export function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function resetEmail(link: string): { subject: string; html: string; text: string } {
  const subject = 'Reset your BrowserOS password';
  const text =
    `Someone asked to reset the password of your BrowserOS account.\n\n` +
    `Open this link to choose a new password (valid for ${RESET_TOKEN_HOURS} hour):\n${link}\n\n` +
    `If it wasn't you, ignore this email: your password stays the same.`;
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#11111b;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#cdd6f4">
  <div style="max-width:480px;margin:0 auto;background:#1e1e2e;border-radius:12px;padding:28px">
    <h1 style="margin:0 0 12px;font-size:20px">Reset your password</h1>
    <p style="margin:0 0 20px;line-height:1.5;color:#bac2de">Someone asked to reset the password of your BrowserOS account. This link is valid for ${RESET_TOKEN_HOURS} hour.</p>
    <a href="${link}" style="display:inline-block;background:#89b4fa;color:#11111b;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px">Choose a new password</a>
    <p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:#7f849c">If it wasn't you, ignore this email: your password stays the same.</p>
  </div>
</body></html>`;
  return { subject, html, text };
}
