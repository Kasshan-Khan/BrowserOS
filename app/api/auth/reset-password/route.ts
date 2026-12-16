import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { hashPassword } from '@/lib/auth/password';
import { destroyAllSessions } from '@/lib/auth/session';
import { checkRateLimit } from '@/lib/auth/rate-limit';
import { passwordResetRequestSchema, passwordResetSchema } from '@/lib/validations/auth';
import { audit } from '@/lib/audit';
import { ok, badRequest, tooManyRequests, handleApiError, getClientIp } from '@/lib/api';
import { randomBytes } from 'crypto';
import { addHours } from 'date-fns';
import { hashResetToken, resetEmail, RESET_TOKEN_HOURS } from '@/lib/auth/password-reset';
import { isEmailConfigured, sendEmail } from '@/lib/email';

// POST /api/auth/reset-password — Request a reset token
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);

  const rateLimit = await checkRateLimit(ip);
  if (!rateLimit.allowed) return tooManyRequests();

  try {
    const body = await request.json();

    // Check if it's a request or a reset
    if ('token' in body) {
      // Complete reset
      const input = passwordResetSchema.parse(body);

      const resetToken = await prisma.passwordResetToken.findUnique({
        where: { token: hashResetToken(input.token) },
        include: { user: true },
      });

      if (
        !resetToken ||
        resetToken.usedAt ||
        resetToken.expiresAt < new Date()
      ) {
        return badRequest('Invalid or expired reset token');
      }

      const passwordHash = await hashPassword(input.password);

      await prisma.$transaction([
        prisma.user.update({
          where: { id: resetToken.userId },
          data: { passwordHash },
        }),
        // This link and any other open link for the account stop working
        prisma.passwordResetToken.updateMany({
          where: { userId: resetToken.userId, usedAt: null },
          data: { usedAt: new Date() },
        }),
      ]);

      // Invalidate all sessions (security)
      await destroyAllSessions(resetToken.userId);

      await audit({
        userId: resetToken.userId,
        action: 'AUTH_PASSWORD_RESET_COMPLETE',
        ipAddress: ip,
        userAgent: request.headers.get('user-agent') ?? undefined,
      });

      return ok({ message: 'Password reset successfully. Please log in.' });
    } else {
      // Request token
      const input = passwordResetRequestSchema.parse(body);

      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });

      // Always return success to prevent email enumeration
      if (user) {
        const token = randomBytes(32).toString('hex');
        // A new link replaces any earlier one that was not used
        await prisma.$transaction([
          prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } }),
          prisma.passwordResetToken.create({
            data: {
              userId: user.id,
              token: hashResetToken(token),
              expiresAt: addHours(new Date(), RESET_TOKEN_HOURS),
            },
          }),
        ]);

        // Never built from the request: a forged Host header would put another site in the link
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || (process.env.NODE_ENV !== 'production' ? new URL(request.url).origin : '');
        const link = `${appUrl}/reset-password?token=${token}`;
        if (!appUrl) {
          console.warn('[Password Reset] NEXT_PUBLIC_APP_URL is not set: reset email not sent');
        } else if (isEmailConfigured()) {
          // Not awaited: the response must take as long whether or not the
          // account exists, or its timing would reveal registered emails
          void sendEmail({ to: input.email, ...resetEmail(link) }).catch((err) =>
            console.error('[Password Reset] Email not sent:', err instanceof Error ? err.message : err)
          );
        } else if (process.env.NODE_ENV !== 'production') {
          console.log(`[Password Reset] BREVO_API_KEY is not set. Reset link for ${input.email}: ${link}`);
        } else {
          // Never log the link in production: logs must not grant access
          console.warn('[Password Reset] BREVO_API_KEY is not set: reset email not sent');
        }

        await audit({
          userId: user.id,
          action: 'AUTH_PASSWORD_RESET_REQUEST',
          ipAddress: ip,
          userAgent: request.headers.get('user-agent') ?? undefined,
        });
      }

      return ok({
        message: 'If an account with that email exists, a reset link has been sent.',
      });
    }
  } catch (error) {
    return handleApiError(error);
  }
}
