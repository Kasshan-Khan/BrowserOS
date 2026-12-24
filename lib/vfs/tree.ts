import { randomBytes } from 'node:crypto';
import { Prisma, type FsNode, type FsNodeType } from '@prisma/client';
import { prisma, sqlTime } from '@/lib/db';

// Reading and writing many items with one statement. The database can be far
// from the server: then the number of trips to it decides how fast things are,
// not how much is done in each.

/** An id like the ones Prisma makes, for rows that are written with SQL. */
export function newId(): string {
  return `c${Array.from(randomBytes(24), (b) => (b % 36).toString(36)).join('')}`;
}

/** Every column except the content, of a table that is named in the query. */
export const nodeColumns = (table: string) => Prisma.raw(
  ['id', 'name', 'type', 'parentId', 'ownerId', 'mimeType', 'size', 'storageKey', 'isDeleted', 'deletedAt', 'path', 'contentAt', 'contentById', 'createdAt', 'updatedAt']
    .map((column) => `${table}."${column}"`).join(', '),
);

export type NodeInfo = Omit<FsNode, 'content'>;

export interface NewNode {
  id: string;
  name: string;
  type: FsNodeType;
  parentId: string | null;
  ownerId: string;
  path: string;
  content?: string | null;
  mimeType?: string | null;
}

const NODE_FIELDS = Prisma.raw('id, name, type, "parentId", "ownerId", path, content, "mimeType", size, "storageKey", "contentAt", "contentById", "createdAt", "updatedAt"');

/** The rows of fs_nodes an INSERT made, after giving their owners the right to them. */
const withOwners = (insert: Prisma.Sql, createdBy: string, now: Date) => Prisma.sql`
  WITH made AS (${insert} RETURNING *), granted AS (
    INSERT INTO fs_permissions (id, "nodeId", "userId", level, "grantedBy", "createdAt", "updatedAt")
    SELECT 'c' || substr(md5(id || 'owner'), 1, 24), id, "ownerId", 'OWNER', ${createdBy}::text, ${sqlTime(now)}, ${sqlTime(now)} FROM made
  )
  SELECT * FROM made`;

/** Creates items; folders may be in the same list as what is in them. */
export async function insertNodes(nodes: NewNode[], createdBy: string): Promise<FsNode[]> {
  const now = new Date();
  const values = nodes.map((n) => {
    const isFile = n.type === 'FILE';
    return Prisma.sql`(${n.id}::text, ${n.name}::text, ${n.type}::"FsNodeType", ${n.parentId}::text, ${n.ownerId}::text, ${n.path}::text, ${n.content ?? null}::text, ${n.mimeType ?? null}::text,
      ${n.content ? Buffer.byteLength(n.content, 'utf8') : 0}::int, NULL::text, ${sqlTime(isFile ? now : null)}, ${isFile ? createdBy : null}::text, ${sqlTime(now)}, ${sqlTime(now)})`;
  });
  const made = await prisma.$queryRaw<FsNode[]>(withOwners(Prisma.sql`INSERT INTO fs_nodes (${NODE_FIELDS}) VALUES ${Prisma.join(values)}`, createdBy, now));
  // In the order they were given
  const byId = new Map(made.map((node) => [node.id, node]));
  return nodes.map((n) => byId.get(n.id)!);
}

export interface NodeCopy {
  sourceId: string;
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  storageKey: string | null;
}

/** Copies items inside the database: their contents do not travel to the server and back. */
export async function insertCopies(copies: NodeCopy[], ownerId: string, createdBy: string): Promise<FsNode[]> {
  const now = new Date();
  const values = copies.map((c) => Prisma.sql`(${c.sourceId}::text, ${c.id}::text, ${c.name}::text, ${c.parentId}::text, ${c.path}::text, ${c.storageKey}::text)`);
  return prisma.$queryRaw<FsNode[]>(withOwners(Prisma.sql`
    INSERT INTO fs_nodes (${NODE_FIELDS})
    SELECT c.id, c.name, s.type, c."parentId", ${ownerId}::text, c.path, s.content, s."mimeType", s.size, c."storageKey",
      CASE WHEN s.type = 'FILE' THEN ${sqlTime(now)} END, CASE WHEN s.type = 'FILE' THEN ${createdBy}::text END, ${sqlTime(now)}, ${sqlTime(now)}
    FROM (VALUES ${Prisma.join(values)}) AS c("sourceId", id, name, "parentId", path, "storageKey")
    JOIN fs_nodes s ON s.id = c."sourceId"`, createdBy, now));
}

const MAX_DEPTH = 200;

/** An item and everything in it that is not deleted; folders come before what is in them. */
export async function subtree(rootId: string): Promise<NodeInfo[]> {
  return prisma.$queryRaw<NodeInfo[]>`
    WITH RECURSIVE tree AS (
      SELECT id, 0 AS depth FROM fs_nodes WHERE id = ${rootId} AND NOT "isDeleted"
      UNION ALL
      SELECT c.id, tree.depth + 1 FROM fs_nodes c JOIN tree ON c."parentId" = tree.id
      WHERE NOT c."isDeleted" AND tree.depth < ${MAX_DEPTH}
    )
    SELECT ${nodeColumns('n')} FROM tree JOIN fs_nodes n ON n.id = tree.id ORDER BY tree.depth`;
}

/** The ids of everything inside a folder, at any depth (not deleted), folders before what is in them. */
export async function descendantIds(rootId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE tree AS (
      SELECT ${rootId}::text AS id, 0 AS depth
      UNION ALL
      SELECT c.id, tree.depth + 1 FROM fs_nodes c JOIN tree ON c."parentId" = tree.id
      WHERE NOT c."isDeleted" AND tree.depth < ${MAX_DEPTH}
    )
    SELECT id FROM tree WHERE depth > 0 ORDER BY depth`;
  return rows.map((row) => row.id);
}

/** Corrects the paths of everything inside a folder after it moved or was renamed. */
export async function rewriteDescendantPaths(rootId: string, rootPath: string): Promise<void> {
  await prisma.$executeRaw`
    WITH RECURSIVE tree AS (
      SELECT ${rootId}::text AS id, ${rootPath}::text AS path, 0 AS depth
      UNION ALL
      SELECT c.id, tree.path || '/' || c.name, tree.depth + 1 FROM fs_nodes c JOIN tree ON c."parentId" = tree.id
      WHERE NOT c."isDeleted" AND tree.depth < ${MAX_DEPTH}
    )
    UPDATE fs_nodes n SET path = tree.path FROM tree
    WHERE n.id = tree.id AND tree.depth > 0 AND n.path <> tree.path`;
}

/**
 * Whether another item already has the name this one would get. Names are unique
 * in a folder, whoever owns the items; at the top level, among the owner's own.
 * Undefined: the name or the folder stays as it is.
 */
export async function nameTaken(nodeId: string, { name, parentId }: { name?: string; parentId?: string | null }): Promise<boolean> {
  const stays = parentId === undefined;
  const [{ taken }] = await prisma.$queryRaw<Array<{ taken: boolean }>>`
    WITH item AS (
      SELECT id, "ownerId", COALESCE(${name ?? null}::text, name) AS name,
        CASE WHEN ${stays}::boolean THEN "parentId" ELSE ${parentId ?? null}::text END AS "parentId"
      FROM fs_nodes WHERE id = ${nodeId}
    )
    SELECT EXISTS (
      SELECT 1 FROM item JOIN fs_nodes o ON o."parentId" = item."parentId"
      WHERE o.name = item.name AND NOT o."isDeleted" AND o.id <> item.id
    ) OR EXISTS (
      SELECT 1 FROM item JOIN fs_nodes o ON o."ownerId" = item."ownerId"
      WHERE item."parentId" IS NULL AND o."parentId" IS NULL AND o.name = item.name AND NOT o."isDeleted" AND o.id <> item.id
    ) AS taken`;
  return taken;
}
