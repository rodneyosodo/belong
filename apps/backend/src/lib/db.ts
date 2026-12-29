import { Pool, type PoolClient } from 'pg';

export const pool = new Pool({
  connectionString:
    (Bun.env.BELONG_DB_URI as string) || 'postgresql://belong:belong@localhost:5432/belong',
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
