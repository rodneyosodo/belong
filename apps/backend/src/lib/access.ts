import { getSessionCached, rememberRequestSession } from './auth';
import { pool } from './db';
import type { Db } from './history';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Ctx = { request: Request };
export type Level = 'read' | 'member' | 'write' | 'owner';

// better-auth's organization roles: owner, admin (shown as "Editor") and member ("Viewer").
const ALLOWED: Record<Exclude<Level, 'read'>, string[]> = {
  member: ['owner', 'admin', 'member'],
  write: ['owner', 'admin'],
  owner: ['owner'],
};

export async function requireUser(context: Ctx) {
  const session = rememberRequestSession(
    context.request,
    await getSessionCached(context.request.headers),
  );
  if (!session?.user) throw new HttpError(401, 'Unauthorized');
  return session.user;
}

/** Throws unless the caller has `level` on the tree. Public trees grant `read` to anyone. */
export async function requireTree(
  context: Ctx,
  treeId: string,
  level: Level,
  options: { allowCombinedOwner?: boolean } = {},
) {
  const session = rememberRequestSession(
    context.request,
    await getSessionCached(context.request.headers),
  );
  const { rows } = await pool.query(
    `SELECT o."isPublic", m.role,
       EXISTS (SELECT 1 FROM combined_trees c WHERE c.organization_id = o.id) AS "isCombined"
     FROM organization o
     LEFT JOIN member m ON m."organizationId" = o.id AND m."userId" = $2
     WHERE o.id = $1`,
    [treeId, session?.user?.id ?? null],
  );
  const tree = rows[0];
  const role: string | null = tree?.role ?? null;

  if (level === 'read' ? tree?.isPublic || role : role && ALLOWED[level].includes(role)) {
    // Combined trees are live views. Their content lives in the source trees, though owners may
    // still restore the combined tree's saved configuration/history.
    if (level === 'write' && tree?.isCombined) {
      if (!(options.allowCombinedOwner && role === 'owner')) {
        throw new HttpError(403, 'This is a combined tree. Edit its source trees instead.');
      }
    }
    return { role, user: session?.user ?? null, isCombined: !!tree?.isCombined };
  }
  if (!session?.user) throw new HttpError(401, 'Unauthorized');
  if (!tree || (!role && !tree.isPublic)) throw new HttpError(404, 'Tree not found');
  throw new HttpError(403, 'You do not have permission to do that');
}

/** Which of these trees the caller may read, either as a member or because they are public. */
export async function readableTreeIds(context: Ctx, ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const session = rememberRequestSession(
    context.request,
    await getSessionCached(context.request.headers),
  );
  const { rows } = await pool.query(
    `SELECT o.id FROM organization o
     LEFT JOIN member m ON m."organizationId" = o.id AND m."userId" = $2
     WHERE o.id = ANY($1) AND (o."isPublic" OR m.role IS NOT NULL)`,
    [ids, session?.user?.id ?? null],
  );
  return new Set<string>(rows.map((r: { id: string }) => r.id));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Throws unless every id is a live person in the tree, so rows can't point across trees. */
export async function requirePeople(treeId: string, ids: unknown[], db: Db = pool) {
  const unique = [...new Set(ids)];
  if (!unique.every(isUuid)) throw new HttpError(400, 'Invalid person id');
  if (unique.length === 0) return;
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM persons WHERE organization_id = $1 AND id = ANY($2) AND deleted_at IS NULL`,
    [treeId, unique],
  );
  if (rows[0].n !== unique.length) throw new HttpError(400, 'Person is not in this tree');
}

export const str = (v: unknown, max = 20_000) =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

/** Builds `a = $1, b = $2` for the columns present in `body`. Objects merge into jsonb columns. */
export function patch(body: Record<string, unknown>, columns: Record<string, string>) {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, col] of Object.entries(columns)) {
    const value = body[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'object') {
      values.push(JSON.stringify(value));
      sets.push(`${col} = ${col} || $${values.length}::jsonb`);
    } else {
      values.push(typeof value === 'string' ? value.trim() : value);
      sets.push(`${col} = $${values.length}`);
    }
  }
  if (sets.length === 0) throw new HttpError(400, 'No fields to update');
  return { sets: sets.join(', '), values };
}
