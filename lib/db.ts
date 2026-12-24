import 'server-only';
import { Prisma, PrismaClient } from '@prisma/client';

// One client per process: server.ts and the Next.js bundle each load this file,
// and so does every hot reload in development
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'development'
        ? ['query', 'error', 'warn']
        : ['error'],
  });

globalForPrisma.prisma = prisma;

/**
 * A time, for a query written in SQL. The columns hold UTC without saying so,
 * and Postgres would turn a plain date into the time zone it is set to.
 */
export const sqlTime = (time: Date | null) => Prisma.sql`(${time}::timestamptz AT TIME ZONE 'UTC')`;
