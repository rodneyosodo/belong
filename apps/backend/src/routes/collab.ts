import { createHash } from 'node:crypto';

import { Elysia } from 'elysia';

import { HttpError, isUuid, requireTree, requireUser, str } from '../lib/access';
import { auditFor, lockTree, resolveActor } from '../lib/audit';
import { personName, pool, transaction } from '../lib/db';

const inviteAuditId = (token: string) =>
  `invite:${createHash('sha256').update(token).digest('hex').slice(0, 16)}`;

const MESSAGE_QUERY = `
  SELECT m.id, m.user_id, u.name AS author, u.image AS author_image, m.body, m.reactions, m.created_at
  FROM messages m JOIN "user" u ON u.id = m.user_id`;

const EMOJI = ['❤️', '👍', '😂', '😮', '😢'];

// What was added lately. Things one person adds on the same day are told as one item.
const UPDATES_QUERY = `
  WITH items AS (
    SELECT CASE WHEN import_id IS NULL THEN 'person' ELSE 'import' END AS kind, id AS target,
           ${personName('persons')} AS name, created_by, created_at,
           COALESCE(import_id::text, created_at::date::text) AS batch
    FROM persons WHERE organization_id = $1 AND deleted_at IS NULL
    UNION ALL
    SELECT 'memory', id, title, created_by, created_at, created_at::date::text
    FROM memories WHERE organization_id = $1
    UNION ALL
    SELECT 'place', id, name, created_by, created_at, created_at::date::text
    FROM places WHERE organization_id = $1
    UNION ALL
    SELECT 'media', p.id, ${personName('p')}, m.created_by, m.created_at, m.created_at::date::text
    FROM media m JOIN persons p ON p.id = m.person_id
    WHERE m.organization_id = $1 AND m.deleted_at IS NULL AND p.deleted_at IS NULL
    UNION ALL
    SELECT * FROM (
      SELECT DISTINCT ON (p.id) 'removed', p.id, ${personName('p')}, h.created_by, h.created_at, h.id::text
      FROM person_history h JOIN persons p ON p.id = h.person_id
      WHERE h.organization_id = $1 AND h.action = 'removed' AND p.deleted_at IS NOT NULL
      ORDER BY p.id, h.created_at DESC
    ) gone
    UNION ALL
    SELECT 'merged', m.kept_id, ${personName('p')}, m.created_by, m.created_at, m.id::text
    FROM person_merges m JOIN persons p ON p.id = m.kept_id
    WHERE m.organization_id = $1 AND m.undone_at IS NULL AND p.deleted_at IS NULL
  )
  SELECT concat_ws('-', i.kind, i.batch, i.created_by) AS id, i.kind, i.created_by AS user_id, u.name AS author,
         max(i.created_at) AS created_at, count(*)::int AS count, count(DISTINCT i.target)::int AS total,
         (array_agg(DISTINCT i.name))[1:3] AS names,
         (array_agg(i.target ORDER BY i.created_at DESC))[1] AS target
  FROM items i LEFT JOIN "user" u ON u.id = i.created_by
  GROUP BY i.kind, i.batch, i.created_by, u.name
  ORDER BY created_at DESC LIMIT 50`;

async function findLink(token: string) {
  const { rows } = await pool.query(
    `SELECT l.organization_id, l.role, o.name FROM invite_links l JOIN organization o ON o.id = l.organization_id
     WHERE l.token = $1 AND l.expires_at > now()`,
    [token],
  );
  if (rows.length === 0) throw new HttpError(404, 'This invite link is invalid or has expired');
  return rows[0];
}

export const collabRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/people', async (context) => {
    await requireTree(context, context.params.id, 'member');
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.image, m.role FROM member m JOIN "user" u ON u.id = m."userId" WHERE m."organizationId" = $1 ORDER BY u.name`,
      [context.params.id],
    );
    return rows;
  })
  .get('/updates', async (context) => {
    await requireTree(context, context.params.id, 'member');
    return (await pool.query(UPDATES_QUERY, [context.params.id])).rows;
  })
  .get('/messages', async (context) => {
    await requireTree(context, context.params.id, 'member');
    const { rows } = await pool.query(
      `SELECT * FROM (${MESSAGE_QUERY} WHERE m.organization_id = $1 ORDER BY m.created_at DESC LIMIT 200) t ORDER BY created_at`,
      [context.params.id],
    );
    return rows;
  })
  .post('/messages', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'member');
    const actor = await resolveActor(context.request);
    const body = str((context.body as { body?: string })?.body, 4000);
    if (!body) throw new HttpError(400, 'Message is empty');
    const id = await transaction(async (db) => {
      await lockTree(db, treeId);
      const { rows } = await db.query(
        `INSERT INTO messages (organization_id, user_id, body) VALUES ($1, $2, $3) RETURNING id`,
        [treeId, user!.id, body],
      );
      await auditFor(context, treeId, 'message.create', {
        db,
        actor,
        entityType: 'message',
        entityId: rows[0].id,
        summary: 'sent a message in family chat',
        changes: { body: ['', body] },
        version: false,
      });
      return rows[0].id as string;
    });
    return (await pool.query(`${MESSAGE_QUERY} WHERE m.id = $1`, [id])).rows[0];
  })
  .post('/messages/:messageId/reactions', async (context) => {
    const { id: treeId, messageId } = context.params;
    const { user } = await requireTree(context, treeId, 'member');
    const actor = await resolveActor(context.request);
    const emoji = (context.body as { emoji?: string })?.emoji ?? '';
    if (!EMOJI.includes(emoji)) throw new HttpError(400, 'Unknown reaction');
    if (!isUuid(messageId)) throw new HttpError(404, 'Message not found');
    await transaction(async (db) => {
      await lockTree(db, treeId);
      const { rowCount } = await db.query(
        `UPDATE messages SET reactions = jsonb_set(reactions, ARRAY[$1::text],
           CASE WHEN COALESCE(reactions->$1, '[]') ? $2 THEN (reactions->$1) - $2::text
                ELSE COALESCE(reactions->$1, '[]') || to_jsonb($2::text) END)
         WHERE id = $3 AND organization_id = $4`,
        [emoji, user!.id, messageId, treeId],
      );
      if (!rowCount) throw new HttpError(404, 'Message not found');
      await auditFor(context, treeId, 'message.react', {
        db,
        actor,
        entityType: 'message',
        entityId: messageId,
        summary: `reacted ${emoji} to a message`,
        metadata: { emoji },
        version: false,
      });
    });
    return (await pool.query(`${MESSAGE_QUERY} WHERE m.id = $1`, [messageId])).rows[0];
  })
  .delete('/messages/:messageId', async (context) => {
    const { id: treeId, messageId } = context.params;
    const { user, role } = await requireTree(context, treeId, 'member');
    const actor = await resolveActor(context.request);
    if (!isUuid(messageId)) throw new HttpError(404, 'Message not found');
    await transaction(async (db) => {
      await lockTree(db, treeId);
      const { rowCount } = await db.query(
        `DELETE FROM messages WHERE id = $1 AND organization_id = $2 AND (user_id = $3 OR $4)`,
        [messageId, treeId, user!.id, role === 'owner'],
      );
      if (!rowCount) throw new HttpError(404, 'Message not found');
      await auditFor(context, treeId, 'message.delete', {
        db,
        actor,
        entityType: 'message',
        entityId: messageId,
        summary: 'deleted a chat message',
        version: false,
      });
    });
    return { success: true };
  })
  .get('/links', async (context) => {
    await requireTree(context, context.params.id, 'owner');
    const { rows } = await pool.query(
      `SELECT token, role, expires_at FROM invite_links WHERE organization_id = $1 AND expires_at > now() ORDER BY created_at`,
      [context.params.id],
    );
    return rows;
  })
  .post('/links', async (context) => {
    await requireTree(context, context.params.id, 'owner');
    const actor = await resolveActor(context.request);
    const role = (context.body as { role?: string })?.role;
    if (role !== 'admin' && role !== 'member') throw new HttpError(400, 'Invalid role');
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');
    return transaction(async (db) => {
      await lockTree(db, context.params.id);
      const { rows } = await db.query(
        `INSERT INTO invite_links (token, organization_id, role, expires_at) VALUES ($1, $2, $3, now() + interval '30 days') RETURNING token, role, expires_at`,
        [token, context.params.id, role],
      );
      await auditFor(context, context.params.id, 'invite_link.create', {
        db,
        actor,
        entityType: 'invite_link',
        entityId: inviteAuditId(token),
        summary: `created a ${role === 'admin' ? 'contributor' : 'viewer'} invite link`,
        changes: { role: ['', role] },
        version: false,
      });
      return rows[0];
    });
  })
  .delete('/links/:token', async (context) => {
    await requireTree(context, context.params.id, 'owner');
    const actor = await resolveActor(context.request);
    await transaction(async (db) => {
      await lockTree(db, context.params.id);
      const result = await db.query(
        `DELETE FROM invite_links WHERE token = $1 AND organization_id = $2`,
        [context.params.token, context.params.id],
      );
      if (result.rowCount) {
        await auditFor(context, context.params.id, 'invite_link.delete', {
          db,
          actor,
          entityType: 'invite_link',
          entityId: inviteAuditId(context.params.token),
          summary: 'turned off an invite link',
          version: false,
        });
      }
    });
    return { success: true };
  });

export const joinRoutes = new Elysia({ prefix: '/api/join' })
  .get('/:token', async (context) => {
    const link = await findLink(context.params.token);
    return { tree_name: link.name, role: link.role };
  })
  .post('/:token', async (context) => {
    const user = await requireUser(context);
    const actor = await resolveActor(context.request);
    const link = await findLink(context.params.token);
    // An existing member keeps the role they already have.
    await transaction(async (db) => {
      await lockTree(db, link.organization_id);
      const result = await db.query(
        `INSERT INTO member (id, "organizationId", "userId", role, "createdAt")
         SELECT $1, $2, $3, $4, now() WHERE NOT EXISTS (SELECT 1 FROM member WHERE "organizationId" = $2 AND "userId" = $3)`,
        [crypto.randomUUID(), link.organization_id, user.id, link.role],
      );
      if (result.rowCount) {
        await auditFor(context, link.organization_id, 'member.join', {
          db,
          actor,
          entityType: 'member',
          entityId: user.id,
          summary: `joined the tree as ${link.role === 'admin' ? 'a contributor' : 'a viewer'}`,
          metadata: { role: link.role },
          version: false,
        });
      }
    });
    return { tree_id: link.organization_id };
  });
