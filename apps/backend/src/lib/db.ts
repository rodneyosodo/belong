import { Pool, type PoolClient } from 'pg';

const configuredPoolMax = Number(Bun.env.BELONG_DB_POOL_MAX);
const poolMax =
  Number.isInteger(configuredPoolMax) && configuredPoolMax > 0
    ? Math.min(configuredPoolMax, 100)
    : 10;

export const pool = new Pool({
  connectionString:
    (Bun.env.BELONG_DB_URI as string) || 'postgresql://belong:belong@localhost:5432/belong',
  // Connections are opened lazily; idle ones are closed to keep small servers light.
  max: poolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

export async function transaction<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** SQL for a person's full name, however many names they have. */
export const personName = (table: string) =>
  `concat_ws(' ', nullif(${table}.first_name, ''), nullif(${table}.metadata->>'middle_name', ''), nullif(${table}.last_name, ''))`;
