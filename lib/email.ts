import 'server-only';
import { isEmailConfigured, parseSender } from '@/lib/email-config';

// Sends email through Brevo's HTTPS API (Render's free tier blocks SMTP ports).
// Needs no domain: set BREVO_API_KEY, and EMAIL_FROM to a sender address
// verified in Brevo (a Gmail address works; Brevo sends it from its own
// authenticated address). Free: 300 emails a day.

export { isEmailConfigured };

export async function sendEmail(message: { to: string; subject: string; html: string; text: string }): Promise<void> {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error('BREVO_API_KEY is not set');
  const sender = parseSender(process.env.EMAIL_FROM);
  if (!sender) throw new Error('EMAIL_FROM is not set or not a valid address');

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender,
      to: [{ email: message.to }],
      subject: message.subject,
      htmlContent: message.html,
      textContent: message.text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Brevo responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}
