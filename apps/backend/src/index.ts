/* eslint-disable no-console */
import { app } from './app';
import { pool } from './lib/db';
import { runMigrations } from './lib/migrate';

console.log('Running migrations...');
await runMigrations();
console.log('Migrations complete.');

for (const table of ['relationships', 'persons']) {
  await pool.query(`DELETE FROM ${table} WHERE deleted_at < now() - interval '30 days'`);
}

app.listen(Number(Bun.env.BELONG_PORT) || 5090);
console.log(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
