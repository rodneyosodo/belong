import { pool, transaction } from './db';
import { enqueueObjectDeletions, retryPendingObjectDeletions } from './files';

type Db = Pick<typeof pool, 'query'>;

export const RETENTION_DAYS = 30;

/**
 * Purges expired rows for one tree inside the caller's transaction, taking the same advisory
 * lock as tree mutations so no revision or restore can race the eligibility checks.
 */
export async function purgeTreeContent(db: Db, treeId: string, days = RETENTION_DAYS) {
  const retention = Math.max(1, Math.floor(days));

  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [treeId]);

  await db.query(
    `DELETE FROM relationships rel
     WHERE rel.organization_id = $1
       AND rel.deleted_at < now() - make_interval(days => $2)
       AND NOT EXISTS (
         SELECT 1 FROM tree_revisions r
         WHERE r.organization_id = rel.organization_id
           AND r.snapshot->'relationships' @> jsonb_build_array(jsonb_build_object('id', rel.id::text))
       )`,
    [treeId, retention],
  );

  const oldPeople = await db.query(
    `SELECT p.id FROM persons p
     WHERE p.organization_id = $1
       AND p.deleted_at < now() - make_interval(days => $2)
       AND NOT EXISTS (
         SELECT 1 FROM tree_revisions r
         WHERE r.organization_id = p.organization_id
           AND r.snapshot->'persons' @> jsonb_build_array(jsonb_build_object('id', p.id::text))
       )
       AND NOT EXISTS (
         SELECT 1 FROM person_merges pm
         WHERE (pm.removed_id = p.id OR pm.kept_id = p.id)
           AND pm.undone_at IS NULL
       )
     FOR UPDATE`,
    [treeId, retention],
  );
  const ids = oldPeople.rows.map((row) => row.id as string);
  if (ids.length > 0) {
    // Media can also belong to memories, so detach instead of letting the person cascade delete it.
    await db.query(`UPDATE media SET person_id = NULL WHERE person_id = ANY($1)`, [ids]);
    await db.query(`DELETE FROM persons WHERE id = ANY($1)`, [ids]);
  }

  const deletedMedia = await db.query(
    `DELETE FROM media m
     WHERE m.organization_id = $1
       AND m.deleted_at < now() - make_interval(days => $2)
       AND NOT EXISTS (
         SELECT 1 FROM tree_revisions r
         WHERE r.organization_id = m.organization_id
           AND r.snapshot->'media' @> jsonb_build_array(jsonb_build_object('id', m.id::text))
       )
     RETURNING m.storage_key`,
    [treeId, retention],
  );
  const keys = deletedMedia.rows
    .map((row) => row.storage_key as string | null)
    .filter((key): key is string => !!key);
  await enqueueObjectDeletions(db, keys);
  return { people: ids.length, media: deletedMedia.rows.length, keys };
}

/**
 * Finds trees with old tombstones and purges each under the same advisory lock tree mutations
 * use, so revisions and restores are never interleaved with cleanup.
 */
export async function purgeExpiredContent(options: { days?: number; db?: Db } = {}) {
  const db = options.db ?? pool;
  const days = options.days ?? RETENTION_DAYS;
  const retention = Math.max(1, Math.floor(days));
  const { rows } = await db.query(
    `SELECT DISTINCT organization_id FROM (
       SELECT organization_id FROM persons
       WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)
       UNION ALL
       SELECT organization_id FROM relationships
       WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)
       UNION ALL
       SELECT organization_id FROM media
       WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)
     ) old`,
    [retention],
  );
  for (const row of rows) {
    await transaction(async (tx) => {
      await purgeTreeContent(tx, row.organization_id as string, retention);
    });
  }
  if (rows.length > 0) await retryPendingObjectDeletions({ db });
  return rows.length;
}
