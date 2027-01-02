/* eslint-disable no-console */
import { app } from './app';
import { retryPendingObjectDeletions } from './lib/files';
import { purgeExpiredContent } from './lib/maintenance';
import { runMigrations } from './lib/migrate';
import { ensureBaselineRevisions } from './lib/versions';

console.log('Running migrations...');
await runMigrations();
console.log('Migrations complete.');
await ensureBaselineRevisions();

await retryPendingObjectDeletions().catch((err) => {
  console.error('Failed to retry pending object deletions:', err);
});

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
