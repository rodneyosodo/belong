import { describe, expect, test } from 'bun:test';

import { purgeDeletedMedia } from '../src/lib/files';

describe('purgeDeletedMedia', () => {
  test('removes only old tombstones no retained revision still references', async () => {
    const queries: { sql: string; values: unknown[] }[] = [];
    const db = {
      async query(sql: string, values: unknown[] = []) {
        queries.push({ sql, values });
        return { rows: [{ storage_key: 'trees/t/media/1' }, { storage_key: null }] };
      },
    };
    const keys = await purgeDeletedMedia(
      db as unknown as Parameters<typeof purgeDeletedMedia>[0],
      30,
    );
    expect(keys).toEqual(['trees/t/media/1']);
    expect(queries).toHaveLength(1);
    expect(queries[0].values).toEqual([30]);
    const sql = queries[0].sql;
    expect(sql).toContain('DELETE FROM media m');
    expect(sql).toContain('m.deleted_at < now()');
    expect(sql).toContain("r.snapshot->'media'");
    expect(sql).toContain('NOT EXISTS');
  });
});
