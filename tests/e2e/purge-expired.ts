// Runs the Trash cleanup as if it were a later day, for one user only.
// Started by run.cjs: tsx --conditions react-server purge-expired.ts <user id> <ISO date>
import '../../env';
import { prisma } from '@/lib/db';
import { purgeExpired } from '@/lib/vfs/trash';

const [userId, date] = process.argv.slice(2);
if (!userId || !date) throw new Error('usage: purge-expired.ts <user id> <ISO date>');

purgeExpired(new Date(date), userId)
  .then((purged) => console.log(JSON.stringify({ purged })))
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
