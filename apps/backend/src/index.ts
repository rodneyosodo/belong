/* eslint-disable no-console */
import { app } from './app';
import { transaction } from './lib/db';
import { deleteStoredMedia, purgeDeletedMedia, retryPendingObjectDeletions } from './lib/files';
import { runMigrations } from './lib/migrate';
import { ensureBaselineRevisions } from './lib/versions';

console.log('Running migrations...');
await runMigrations();
console.log('Migrations complete.');
await ensureBaselineRevisions();

await retryPendingObjectDeletions().catch((err) => {
  console.error('Failed to retry pending object deletions:', err);
});

const RETENTION_DAYS = 30;

/** Frees rows and objects kept for undo windows that have passed and no revision needs. */
async function purgeExpiredContent() {
  const purgedMediaKeys = await transaction(async (db) => {
    await db.query(
      `DELETE FROM relationships rel
       WHERE rel.deleted_at < now() - interval '30 days'
         AND NOT EXISTS (
           SELECT 1 FROM tree_revisions r
           WHERE r.organization_id = rel.organization_id
             AND r.snapshot->'relationships' @> jsonb_build_array(jsonb_build_object('id', rel.id::text))
         )`,
    );
    const oldPeople = await db.query(
      `SELECT p.id FROM persons p
       WHERE p.deleted_at < now() - interval '30 days'
         AND NOT EXISTS (
           SELECT 1 FROM tree_revisions r
           WHERE r.organization_id = p.organization_id
             AND r.snapshot->'persons' @> jsonb_build_array(jsonb_build_object('id', p.id::text))
         )`,
    );
    const ids = oldPeople.rows.map((row) => row.id as string);
    let media: { storage_key: string | null }[] = [];
    if (ids.length > 0) {
      const result = await db.query(
        `SELECT storage_key FROM media
         WHERE person_id = ANY($1) AND storage_key IS NOT NULL`,
        [ids],
      );
      media = result.rows;
      await db.query(`DELETE FROM persons WHERE id = ANY($1)`, [ids]);
    }
    const deletedMediaKeys = await purgeDeletedMedia(db, RETENTION_DAYS);
    return [...media.map((row) => row.storage_key as string), ...deletedMediaKeys];
  });
  await deleteStoredMedia(purgedMediaKeys);
}

await purgeExpiredContent();
// Tombstones and failed object deletions are cleaned up without waiting for a restart.
const cleanupTimer = setInterval(() => {
  retryPendingObjectDeletions().catch((err) => {
    console.error('Failed to retry pending object deletions:', err);
  });
}, 60_000);
cleanupTimer.unref();
const purgeTimer = setInterval(
  () => {
    purgeExpiredContent().catch((err) => {
      console.error('Failed to purge expired tree content:', err);
    });
  },
  6 * 60 * 60 * 1000,
);
purgeTimer.unref();

app.listen(Number(Bun.env.BELONG_PORT) || 5090);
console.log(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
