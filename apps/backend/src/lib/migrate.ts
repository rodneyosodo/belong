/* eslint-disable no-console */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { pool } from './db';
import { migrationRunsOutsideTransaction, splitSqlStatements } from './sql';

const migrationDirs = [
  join(import.meta.dir, '../../better-auth_migrations'),
  join(import.meta.dir, '../../migrations'),
];

const completedTable = 'migrations';
const MIGRATION_LOCK = `select pg_advisory_lock(hashtext('belong:migrations')::bigint)`;
const MIGRATION_UNLOCK = `select pg_advisory_unlock(hashtext('belong:migrations')::bigint)`;

function loadMigrations() {
  const files: { name: string; dir: string }[] = [];

  for (const dir of migrationDirs) {
    for (const f of readdirSync(dir)) {
      if (f.endsWith('.sql')) {
        files.push({ name: f, dir });
      }
    }
  }

  files.sort((a, b) => {
    const dirOrder = migrationDirs.indexOf(a.dir) - migrationDirs.indexOf(b.dir);
    if (dirOrder !== 0) return dirOrder;
    return a.name.localeCompare(b.name);
  });
  return files;
}

export async function runMigrations() {
  const client = await pool.connect();
  try {
    // Serialize startup across multiple instances before reading what has already run.
    await client.query(MIGRATION_LOCK);
    await client.query(
      `create table if not exists "${completedTable}" ("name" text primary key, "run_at" timestamptz not null default current_timestamp)`,
    );

    const { rows: completed } = await client.query(`select "name" from "${completedTable}"`);
    const completedNames = new Set(completed.map((r: { name: string }) => r.name));

    const migrations = loadMigrations();

    for (const { name, dir } of migrations) {
      if (completedNames.has(name)) {
        continue;
      }

      const sql = readFileSync(join(dir, name), 'utf-8');

      if (migrationRunsOutsideTransaction(sql)) {
        for (const statement of splitSqlStatements(sql)) {
          await client.query(statement);
        }
        await client.query(`insert into "${completedTable}" ("name") values ($1)`, [name]);
      } else {
        await client.query('begin');
        try {
          await client.query(sql);
          await client.query(`insert into "${completedTable}" ("name") values ($1)`, [name]);
          await client.query('commit');
        } catch (err) {
          await client.query('rollback').catch(() => {});
          throw err;
        }
      }
      console.log(`  ✓ ${name}`);
    }
  } finally {
    await client.query(MIGRATION_UNLOCK).catch(() => {});
    client.release();
  }
}
