/* eslint-disable no-console */
import { runMigrations } from '../lib/migrate';
import { ensureBaselineRevisions } from '../lib/versions';

const main = async () => {
  console.log('Running migrations...');
  await runMigrations();
  await ensureBaselineRevisions();
  console.log('Migrations complete.');
  process.exit(0);
};

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
