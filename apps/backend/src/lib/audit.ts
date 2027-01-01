import {
  getSessionCached,
  rememberRequestSession,
  rememberedRequestSession,
  type Session,
} from './auth';
import { pool, transaction } from './db';
import type { Db } from './history';
import { captureTreeSnapshot, snapshotCounts } from './versions';

export type Actor = {
  userId: string | null;
  name: string;
  email: string;
  apiKeyId: string | null;
  apiKeyName: string | null;
  apiKeyPrefix: string | null;
  client: string;
  tool: string | null;
};

export type AuditInput = {
  request?: Request;
  db?: Db;
  actor?: Actor | null;
  treeId: string;
  action: string;
  entityType?: string;
  entityId?: string | null;
  summary: string;
  changes?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /** Set false for actions that don't change tree content (chat, links, members). */
  version?: boolean;
};

export const SYSTEM_ACTOR: Actor = {
  userId: null,
  name: 'System',
  email: '',
  apiKeyId: null,
  apiKeyName: null,
  apiKeyPrefix: null,
  client: 'system',
  tool: null,
};

export function apiKeyFromHeaders(headers: Headers) {
  const dedicated = headers.get('x-api-key')?.trim();
  if (dedicated) return dedicated;
  const authorization = headers.get('authorization');
  if (authorization?.toLowerCase().startsWith('bearer ')) {
    const token = authorization.slice(7).trim();
    if (token.startsWith('belong_')) return token;
  }
  return null;
}

const safeToken = (value: string | null, max = 80) => {
  const trimmed = value?.trim() ?? '';
  return /^[\w .:@/-]{1,80}$/.test(trimmed) && trimmed.length <= max ? trimmed : null;
};

/** Works out who is behind a request, including which API key and client they used. */
export async function resolveActor(request?: Request, db: Db = pool): Promise<Actor> {
  if (!request) return SYSTEM_ACTOR;
  const headers = request.headers;
  const apiKey = apiKeyFromHeaders(headers);
  const remembered = rememberedRequestSession(request);
  const session: Session = remembered.known ? remembered.session : await getSessionCached(headers);
  if (!remembered.known && session) rememberRequestSession(request, session);
  const user = session?.user;
  let key: { id: string; name: string | null; start: string | null; prefix: string | null } | null =
    null;
  if (apiKey && session?.session?.id) {
    const found = await db.query(
      `SELECT id, name, start, prefix FROM apikey WHERE id = $1 LIMIT 1`,
      [session.session.id],
    );
    key = found.rows[0] ?? null;
  }
  const clientHeader = safeToken(headers.get('x-belong-client'), 24)?.toLowerCase();
  const client =
    clientHeader && ['web', 'mcp', 'api', 'cli'].includes(clientHeader)
      ? clientHeader
      : apiKey
        ? 'api'
        : 'web';
  return {
    userId: user?.id ?? null,
    name: user?.name ?? (apiKey ? 'API key' : 'Someone'),
    email: user?.email ?? '',
    apiKeyId: apiKey ? (session?.session?.id ?? null) : null,
    apiKeyName: key?.name || (apiKey ? 'API key' : null),
    apiKeyPrefix: key?.start ?? key?.prefix ?? null,
    client,
    tool: safeToken(headers.get('x-belong-tool'), 80),
  };
}

/** Keeps audit values readable and bounded; large blobs are represented by a marker. */
function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return 'data:';
    return value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth > 4) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitize(item, depth + 1));
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .slice(0, 100)
      .map(([key, item]) => [key, sanitize(item, depth + 1)]);
    return Object.fromEntries(entries);
  }
  return String(value);
}

const revisionLimit = () => {
  const configured = Number(Bun.env.BELONG_MAX_TREE_REVISIONS);
  return Number.isInteger(configured) && configured > 0 ? configured : 200;
};

async function createRevision(tx: Db, input: AuditInput, actor: Actor, auditId: string) {
  // Serialize revision numbering per tree; this lock is tied to the transaction.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [input.treeId]);
  const { rows } = await tx.query(
    `SELECT COALESCE(max(revision), 0)::int + 1 AS next
     FROM tree_revisions WHERE organization_id = $1`,
    [input.treeId],
  );
  const revision = rows[0].next as number;
  const snapshot = await captureTreeSnapshot(input.treeId, tx);
  const counts = snapshotCounts(snapshot as Record<string, any>);
  const saved = await tx.query(
    `INSERT INTO tree_revisions (
       organization_id, revision, action, summary, audit_id, created_by,
       api_key_id, api_key_name, api_key_prefix, actor_name, client, tool, snapshot,
       person_count, relationship_count, memory_count, media_count
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     RETURNING id`,
    [
      input.treeId,
      revision,
      input.action,
      input.summary,
      auditId,
      actor.userId,
      actor.apiKeyId,
      actor.apiKeyName,
      actor.apiKeyPrefix,
      actor.name,
      actor.client,
      actor.tool,
      JSON.stringify(snapshot),
      counts.person_count,
      counts.relationship_count,
      counts.memory_count,
      counts.media_count,
    ],
  );
  await tx.query(
    `DELETE FROM tree_revisions
     WHERE organization_id = $1
       AND id NOT IN (
         SELECT id FROM tree_revisions
         WHERE organization_id = $1
         ORDER BY revision DESC
         LIMIT $2
       )`,
    [input.treeId, revisionLimit()],
  );
  return saved.rows[0].id as string;
}

/** Serializes mutations on one tree for the current transaction (re-entrant for revisions). */
export const lockTree = (db: Db, treeId: string) =>
  db.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [treeId]);

/** Records one action in the audit trail and, by default, saves a restorable revision. */
export async function recordAudit(input: AuditInput) {
  const actor = input.actor ?? (await resolveActor(input.request));
  const run = async (db: Db) => {
    const changes = sanitize(input.changes ?? {});
    const metadata = sanitize(input.metadata ?? {});
    const { rows } = await db.query(
      `INSERT INTO audit_log (
         organization_id, actor_user_id, actor_name, actor_email,
         api_key_id, api_key_name, api_key_prefix, client, tool,
         action, entity_type, entity_id, summary, changes, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING id`,
      [
        input.treeId,
        actor.userId,
        actor.name,
        actor.email,
        actor.apiKeyId,
        actor.apiKeyName,
        actor.apiKeyPrefix,
        actor.client,
        actor.tool,
        input.action,
        input.entityType ?? '',
        input.entityId ?? null,
        input.summary,
        JSON.stringify(changes),
        JSON.stringify(metadata),
      ],
    );
    const auditId = rows[0].id as string;
    let revisionId: string | null = null;
    if (input.version !== false) {
      revisionId = await createRevision(db, input, actor, auditId);
    }
    return { auditId, revisionId };
  };
  if (input.db) return run(input.db);
  return transaction(run);
}

/** Convenience for Elysia handlers that carry `context.request`. */
export const auditFor = (
  context: { request: Request },
  treeId: string,
  action: string,
  details: Omit<AuditInput, 'request' | 'treeId' | 'action'>,
) => recordAudit({ request: context.request, treeId, action, ...details });

/** Short human-readable label for a person, for audit summaries. */
export const personLabel = (person: { first_name?: string; last_name?: string }) =>
  [person.first_name, person.last_name].filter(Boolean).join(' ').trim() || 'Unnamed person';

/** Resolves display names for a set of person ids in one tree. */
export async function personNames(db: Db, treeId: string, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { rows } = await db.query(
    `SELECT id, first_name, last_name FROM persons WHERE organization_id = $1 AND id = ANY($2)`,
    [treeId, unique],
  );
  for (const row of rows) map.set(row.id, personLabel(row));
  return map;
}
