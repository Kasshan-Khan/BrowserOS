import { prisma } from '@/lib/db';

/** Why nobody new can sign up with these, or null. */
export async function takenReason({ email, username }: { email: string; username: string }): Promise<string | null> {
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) return 'An account with this email already exists';
  if (await prisma.user.findUnique({ where: { username }, select: { id: true } })) return 'This username is already taken';
  return null;
}
