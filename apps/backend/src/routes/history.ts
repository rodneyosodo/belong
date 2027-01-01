import { Elysia } from 'elysia';

import { HttpError, isUuid, requireTree } from '../lib/access';
import { lockTree, recordAudit, resolveActor } from '../lib/audit';
import {
  privatizeDependentCombinedTrees,
  validateCombinedSourceIds,
  withVisibilityLock,
} from '../lib/combined';
import { pool, transaction } from '../lib/db';
import { restoreTreeSnapshot } from '../lib/versions';

const clampLimit = (raw: string | null, fallback = 50) => {
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, 200);
};

const clampOffset = (raw: string | null) => {
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : 0;
};

const revisionQuery = `
  SELECT r.id, r.organization_id AS tree_id, r.revision, r.action, r.summary, r.audit_id,
         r.created_at, r.created_by AS user_id, r.actor_name, r.api_key_id, r.api_key_name,
         r.api_key_prefix, r.client, r.tool,
         COALESCE(a.changes, '{}'::jsonb) AS changes,
         r.person_count, r.relationship_count, r.memory_count, r.media_count
  FROM tree_revisions r
  LEFT JOIN audit_log a ON a.id = r.audit_id`;

const findRevision = async (treeId: string, revisionId: string) => {
  if (isUuid(revisionId)) {
    const { rows } = await pool.query(
      `${revisionQuery} WHERE r.organization_id = $1 AND r.id = $2`,
      [treeId, revisionId],
    );
    return rows[0] ?? null;
  }
  if (/^\d+$/.test(revisionId)) {
    const parsed = Number(revisionId);
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > 2_147_483_647) return null;
    const { rows } = await pool.query(
      `${revisionQuery} WHERE r.organization_id = $1 AND r.revision = $2`,
      [treeId, parsed],
    );
    return rows[0] ?? null;
  }
  return null;
};

export const historyRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/audit', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'member');
    const params = new URL(context.request.url).searchParams;
    const where = ['organization_id = $1'];
    const values: unknown[] = [treeId];
    const filter = (column: string, key: string) => {
      const value = params.get(key)?.trim();
      if (!value) return;
      values.push(value);
      where.push(`${column} = $${values.length}`);
    };
    filter('action', 'action');
    filter('entity_type', 'entity_type');
    filter('entity_id', 'entity_id');
    filter('client', 'client');
    filter('api_key_id', 'api_key_id');
    filter('actor_user_id', 'actor_user_id');
    const q = params.get('q')?.trim();
    if (q) {
      values.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      const p = `$${values.length}`;
      where.push(
        `(summary ILIKE ${p} OR action ILIKE ${p} OR actor_name ILIKE ${p} OR actor_email ILIKE ${p} OR api_key_name ILIKE ${p} OR entity_id ILIKE ${p})`,
      );
    }
    const limit = clampLimit(params.get('limit'), 50);
    const offset = clampOffset(params.get('offset'));
    values.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT id, organization_id AS tree_id, actor_user_id AS user_id, actor_name, actor_email,
              api_key_id, api_key_name, api_key_prefix, client, tool, action,
              entity_type, entity_id, summary, changes, metadata, created_at
       FROM audit_log
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return rows;
  })
  .get('/revisions', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'member');
    const params = new URL(context.request.url).searchParams;
    const limit = clampLimit(params.get('limit'), 100);
    const offset = clampOffset(params.get('offset'));
    const q = params.get('q')?.trim();
    const values: unknown[] = [treeId];
    let where = 'r.organization_id = $1';
    if (q) {
      values.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      const p = `$${values.length}`;
      where += ` AND (r.summary ILIKE ${p} OR r.action ILIKE ${p} OR r.actor_name ILIKE ${p} OR r.api_key_name ILIKE ${p} OR a.summary ILIKE ${p})`;
    }
    values.push(limit, offset);
    const { rows } = await pool.query(
      `${revisionQuery}
       WHERE ${where}
       ORDER BY r.revision DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return rows;
  })
  .get('/revisions/:revisionId', async (context) => {
    const { id: treeId, revisionId } = context.params;
    await requireTree(context, treeId, 'member');
    const revision = await findRevision(treeId, revisionId);
    if (!revision) throw new HttpError(404, 'Revision not found');
    const { rows } = await pool.query(
      `SELECT snapshot FROM tree_revisions WHERE id = $1 AND organization_id = $2`,
      [revision.id, treeId],
    );
    if (!rows[0]?.snapshot) throw new HttpError(404, 'Revision not found');
    return { ...revision, snapshot: rows[0].snapshot };
  })
  .post('/revisions/:revisionId/restore', async (context) => {
    const { id: treeId, revisionId } = context.params;
    const { role } = await requireTree(context, treeId, 'write', { allowCombinedOwner: true });
    const actor = await resolveActor(context.request);
    const revision = await findRevision(treeId, revisionId);
    if (!revision) throw new HttpError(404, 'Revision not found');
    const result = await withVisibilityLock(() =>
      transaction(async (db) => {
        await lockTree(db, treeId);
        const { rows } = await db.query(
          `SELECT snapshot FROM tree_revisions WHERE id = $1 AND organization_id = $2`,
          [revision.id, treeId],
        );
        if (rows.length === 0) throw new HttpError(404, 'Revision not found');
        const snapshot = rows[0].snapshot as Record<string, any>;
        if (snapshot.combined?.is_combined) {
          const sourceIds = (snapshot.combined.sources ?? [])
            .map((source: { source_tree_id?: unknown }) => source.source_tree_id)
            .filter((id: unknown): id is string => typeof id === 'string');
          await validateCombinedSourceIds(context, sourceIds, treeId);
        }
        const restored = await restoreTreeSnapshot(treeId, snapshot, db, {
          preserveOwnerSettings: role !== 'owner',
        });
        if (restored.wasPublic && !restored.isPublic) {
          await privatizeDependentCombinedTrees(treeId, db);
        }
        const audit = await recordAudit({
          request: context.request,
          db,
          actor,
          treeId,
          action: 'revision.restore',
          entityType: 'revision',
          entityId: revision.id,
          summary: `restored the tree to version ${revision.revision}`,
          metadata: { restored_revision_id: revision.id, restored_revision: revision.revision },
        });
        return audit;
      }),
    );
    return {
      success: true,
      restored_revision_id: revision.id,
      revision_id: result.revisionId,
      audit_id: result.auditId,
    };
  });
