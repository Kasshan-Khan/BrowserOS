// One-time repair of the file-system damage described in lib/vfs/repair.ts.
//
//   npm run repair:vfs            preview only, changes nothing
//   npm run repair:vfs -- --apply make the changes (in one transaction)
//
// Uses DATABASE_URL from the shell, else from .env. Safe to run more than
// once: a second run finds nothing to do.

import { loadEnvConfig } from '@next/env';
import { PrismaClient } from '@prisma/client';
import { planRepair, type RepairPlan } from '../lib/vfs/repair';

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');

const apply = process.argv.includes('--apply');
const SHOW = 25;

function target(): string {
  try {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return `${url.hostname}${url.pathname}`; // no user name or password
  } catch {
    return '(DATABASE_URL is not set or not a URL)';
  }
}

function section<T>(title: string, rows: T[], line: (row: T) => string) {
  console.log(`\n${title}: ${rows.length}`);
  for (const row of rows.slice(0, SHOW)) console.log(`  ${line(row)}`);
  if (rows.length > SHOW) console.log(`  … and ${rows.length - SHOW} more`);
}

async function main() {
  console.log(`Database: ${target()}`);
  const prisma = new PrismaClient();
  try {
    const [nodes, audits, users] = await Promise.all([
      prisma.fsNode.findMany({
        select: { id: true, name: true, parentId: true, ownerId: true, path: true, isDeleted: true, deletedAt: true },
        orderBy: { id: 'asc' },
      }),
      prisma.auditLog.findMany({ where: { action: 'FS_DELETE' }, select: { resource: true } }),
      prisma.user.findMany({ select: { id: true, username: true } }),
    ]);
    const deletes = audits
      .map((a) => a.resource?.match(/^fs_node:(.+)$/)?.[1])
      .filter((id): id is string => Boolean(id))
      .map((nodeId) => ({ nodeId }));
    const who = new Map(users.map((u) => [u.id, `@${u.username}`]));
    const owner = (id: string) => who.get(id) ?? id;

    const plan: RepairPlan = planRepair(nodes, deletes);
    console.log(`Checked ${nodes.length} files and folders and ${deletes.length} delete records.`);

    section('Wrongly deleted, will be restored', plan.restore, (r) =>
      `${owner(r.ownerId)}  ${r.path}  (deleted ${r.deletedAt.toISOString()})` +
      (r.newName ? `  → restored as "${r.newName}", the name is taken` : ''));
    section('Wrongly deleted, cannot be restored', plan.skipped, (s) => `${owner(s.ownerId)}  ${s.path}  (${s.reason})`);
    section('Wrong paths, will be corrected', plan.paths, (p) => `${owner(p.ownerId)}  ${p.from}  →  ${p.to}`);
    section('Deletes left alone (deleted folder unclear)', plan.unclearDeletes, (u) => `${u.deletedAt.toISOString()}  ${u.nodes} items`);
    section('Folder loops left alone', plan.loops, (id) => id);

    const changes = new Map<string, { isDeleted?: false; deletedAt?: null; name?: string; path?: string }>();
    for (const r of plan.restore) changes.set(r.id, { isDeleted: false, deletedAt: null, ...(r.newName ? { name: r.newName } : {}) });
    for (const p of plan.paths) changes.set(p.id, { ...changes.get(p.id), path: p.to });

    if (changes.size === 0) {
      console.log('\nNothing to repair.');
      return;
    }
    if (!apply) {
      console.log(`\nPreview only: nothing was changed. Run again with --apply to change ${changes.size} items.`);
      return;
    }
    await prisma.$transaction(
      async (tx) => {
        for (const [id, data] of changes) await tx.fsNode.update({ where: { id }, data });
      },
      { maxWait: 20_000, timeout: 300_000 },
    );
    console.log(`\nDone: changed ${changes.size} items.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
