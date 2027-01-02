import { describe, expect, test } from 'bun:test';

import { purgeTreeContent } from '../src/lib/maintenance';

describe('purgeTreeContent', () => {
  test('coordinates with tree locks, preserves live media and merge undo, and queues outbox keys', async () => {
    const queries: { sql: string; values: unknown[] }[] = [];
    const db = {
      async query(sql: string, values: unknown[] = []) {
        queries.push({ sql, values });
        if (sql.includes('SELECT p.id FROM persons')) return { rows: [{ id: 'person-1' }] };
        if (sql.includes('DELETE FROM media m')) {
          return { rows: [{ storage_key: 'trees/t/media/1' }, { storage_key: null }] };
        }
        return { rows: [] };
      },
    };
    const result = await purgeTreeContent(
      db as unknown as Parameters<typeof purgeTreeContent>[0],
      'tree-1',
      30,
    );

    expect(result).toEqual({
      people: 1,
      media: 2,
      keys: ['trees/t/media/1'],
    });

    const find = (fragment: string) => {
      const index = queries.findIndex((q) => q.sql.includes(fragment));
      expect(index).toBeGreaterThanOrEqual(0);
      return { index, query: queries[index] };
    };

    const lock = find('pg_advisory_xact_lock');
    expect(lock.index).toBe(0);
    expect(lock.query.values).toEqual(['tree-1']);

    const rels = find('DELETE FROM relationships');
    expect(rels.query.sql).toContain("r.snapshot->'relationships'");
    expect(rels.query.sql).toContain('NOT EXISTS');

    const people = find('SELECT p.id FROM persons');
    expect(people.query.sql).toContain("r.snapshot->'persons'");
    expect(people.query.sql).toContain('person_merges');
    expect(people.query.sql).toContain('pm.undone_at IS NULL');
    expect(people.query.sql).toContain('FOR UPDATE');

    const detach = find('UPDATE media SET person_id = NULL');
    const deletePeople = find('DELETE FROM persons');
    expect(detach.index).toBeLessThan(deletePeople.index);

    const deleteMedia = find('DELETE FROM media m');
    expect(deleteMedia.query.sql).toContain("r.snapshot->'media'");
    expect(deleteMedia.query.sql).toContain('NOT EXISTS');

    const outbox = find('INSERT INTO object_deletions');
    expect(outbox.query.values).toEqual([['trees/t/media/1']]);
    expect(outbox.index).toBeGreaterThan(deleteMedia.index);
  });
});
