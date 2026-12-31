import { describe, expect, test } from 'bun:test';

import { deleteImageUrl, deleteStoredMedia, retryPendingObjectDeletions } from '../src/lib/files';

type ImageRow = {
  owner_type: string;
  owner_id: string;
  storage_key: string;
};

class FakeDb {
  images = new Map<string, ImageRow>();
  pending = new Map<string, { attempts: number; last_error: string }>();

  async query(sql: string, values: unknown[] = []) {
    if (sql.includes('DELETE FROM images')) {
      const [id, ownerType, ownerId] = values as string[];
      const row = this.images.get(id);
      if (!row || row.owner_type !== ownerType || row.owner_id !== ownerId) return { rows: [] };
      this.images.delete(id);
      return { rows: [{ storage_key: row.storage_key }] };
    }
    if (sql.includes('INSERT INTO object_deletions')) {
      const [key, error] = values as string[];
      const previous = this.pending.get(key);
      this.pending.set(key, {
        attempts: previous ? previous.attempts + 1 : 1,
        last_error: error,
      });
      return { rows: [] };
    }
    if (sql.includes('SELECT storage_key FROM object_deletions')) {
      const limit = Number(values[0] ?? 100);
      return {
        rows: [...this.pending.keys()].slice(0, limit).map((storage_key) => ({ storage_key })),
      };
    }
    if (sql.includes('DELETE FROM object_deletions')) {
      this.pending.delete(values[0] as string);
      return { rows: [] };
    }
    if (sql.includes('UPDATE object_deletions')) {
      const [key, error] = values as string[];
      const row = this.pending.get(key);
      if (row) {
        row.attempts += 1;
        row.last_error = error;
      }
      return { rows: [] };
    }
    throw new Error('Unexpected query: ' + sql);
  }
}

const dbDeps = (db: FakeDb, remove?: (key: string) => Promise<void>) => ({
  db: db as unknown as Parameters<typeof deleteStoredMedia>[1] extends infer T
    ? T extends { db?: infer D }
      ? D
      : never
    : never,
  remove,
});

describe('image ownership', () => {
  test('cleanup cannot delete an image owned by another resource', async () => {
    const db = new FakeDb();
    const imageA = '11111111-1111-4111-8111-111111111111';
    const imageB = '22222222-2222-4222-8222-222222222222';
    db.images.set(imageA, {
      owner_type: 'tree',
      owner_id: 'tree-a',
      storage_key: 'trees/tree-a/cover',
    });
    db.images.set(imageB, {
      owner_type: 'tree',
      owner_id: 'tree-b',
      storage_key: 'trees/tree-b/cover',
    });
    const removed: string[] = [];
    const remove = async (key: string) => {
      removed.push(key);
    };

    // Tree B pointing its cover at Tree A's image cannot delete Tree A's image.
    expect(
      await deleteImageUrl(
        `/api/images/${imageA}`,
        { type: 'tree', id: 'tree-b' },
        dbDeps(db, remove),
      ),
    ).toBe(false);
    expect(db.images.has(imageA)).toBe(true);
    expect(removed).toEqual([]);

    // The actual owner can still delete its own image.
    expect(
      await deleteImageUrl(
        `/api/images/${imageA}`,
        { type: 'tree', id: 'tree-a' },
        dbDeps(db, remove),
      ),
    ).toBe(true);
    expect(db.images.has(imageA)).toBe(false);
    expect(db.images.has(imageB)).toBe(true);
    expect(removed).toEqual(['trees/tree-a/cover']);
  });
});

describe('failed object deletions', () => {
  test('queues a failed deletion and removes it after a successful retry', async () => {
    const db = new FakeDb();
    const key = 'trees/tree-a/media/media-1';
    const removed: string[] = [];
    let fail = true;
    const remove = async (objectKey: string) => {
      if (fail) throw new Error('storage unavailable');
      removed.push(objectKey);
    };

    await deleteStoredMedia([key], dbDeps(db, remove));
    expect(removed).toEqual([]);
    expect(db.pending.get(key)?.attempts).toBe(1);

    // Still failing keeps the key queued with an incremented attempt count.
    await retryPendingObjectDeletions(dbDeps(db, remove));
    expect(db.pending.get(key)?.attempts).toBe(2);

    fail = false;
    await retryPendingObjectDeletions(dbDeps(db, remove));
    expect(removed).toEqual([key]);
    expect(db.pending.size).toBe(0);
  });
});
