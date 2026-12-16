import path from 'node:path';
import { loadEnvConfig } from '@next/env';
import { defineConfig } from 'prisma/config';

// With a config file, the Prisma CLI no longer reads .env by itself.
// Load it the same way Next.js and the server do. Variables already set in
// the environment (Render, CI, or `$env:DATABASE_URL = ...` in a terminal)
// are never overwritten by the file.
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');

export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  migrations: {
    path: path.join('prisma', 'migrations'),
    seed: 'tsx prisma/seed.ts',
  },
});
