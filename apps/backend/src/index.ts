/* eslint-disable no-console */
import { app } from './app';
import { transaction } from './lib/db';
import { deleteStoredMedia, retryPendingObjectDeletions } from './lib/files';
import { runMigrations } from './lib/migrate';

console.log('Running migrations...');
await runMigrations();
console.log('Migrations complete.');

await retryPendingObjectDeletions().catch((err) => {
  console.error('Failed to retry pending object deletions:', err);
});
const cleanupTimer = setInterval(() => {
  retryPendingObjectDeletions().catch((err) => {
    console.error('Failed to retry pending object deletions:', err);
  });
}, 60_000);
cleanupTimer.unref();

const purgedMediaKeys = await transaction(async (db) => {
  const { rows } = await db.query(
    `SELECT m.storage_key FROM media m JOIN persons p ON p.id = m.person_id
     WHERE p.deleted_at < now() - interval '30 days' AND m.storage_key IS NOT NULL`,
  );
  await db.query(`DELETE FROM relationships WHERE deleted_at < now() - interval '30 days'`);
  await db.query(`DELETE FROM persons WHERE deleted_at < now() - interval '30 days'`);
  return rows.map((row) => row.storage_key as string);
});
await deleteStoredMedia(purgedMediaKeys);

app.listen(Number(Bun.env.BELONG_PORT) || 5090);
console.log(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
