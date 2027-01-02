/* eslint-disable no-console */
import { isUuid } from './access';
import { pool } from './db';
import { deleteObject, getObject, imageObjectKey, putObject, storageEnabled } from './storage';

type Db = Pick<typeof pool, 'query'>;
type RemoveObject = (key: string) => Promise<void>;
type StorageDeps = { db?: Db; remove?: RemoveObject };

export type ImageOwner = { type: 'user' | 'tree'; id: string };

export async function saveImage(bytes: Uint8Array, mime: string, owner: ImageOwner) {
  const id = crypto.randomUUID();
  const storageKey = storageEnabled() ? imageObjectKey(id) : null;
  if (storageKey) await putObject(storageKey, bytes, mime);
  try {
    await pool.query(
      `INSERT INTO images (id, mime, size, data, storage_key, owner_type, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        mime,
        bytes.length,
        storageKey ? null : Buffer.from(bytes),
        storageKey,
        owner.type,
        owner.id,
      ],
    );
  } catch (err) {
    if (storageKey) await deleteStoredMedia([storageKey]);
    throw err;
  }
  return { id, url: `/api/images/${id}`, mime, size: bytes.length };
}

export async function readImage(id: string) {
  if (!isUuid(id)) return null;
  const { rows } = await pool.query(
    `SELECT mime, data, storage_key, owner_type, owner_id FROM images WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const data = row.storage_key
    ? await getObject(row.storage_key)
    : row.data
      ? new Uint8Array(row.data)
      : null;
  if (!data) return null;
  return {
    mime: row.mime as string,
    data,
    ownerType: row.owner_type as string | null,
    ownerId: row.owner_id as string | null,
  };
}

/** Deletes an image only when it belongs to `owner`; returns whether a row was removed. */
export async function deleteImage(id: string, owner: ImageOwner, deps: StorageDeps = {}) {
  if (!isUuid(id)) return false;
  const db = deps.db ?? pool;
  const { rows } = await db.query(
    `DELETE FROM images WHERE id = $1 AND owner_type = $2 AND owner_id = $3 RETURNING storage_key`,
    [id, owner.type, owner.id],
  );
  if (rows.length === 0) return false;
  await deleteStoredMedia([rows[0].storage_key], deps);
  return true;
}

/** Deletes every stored image owned by a tree or user, including retained cover versions. */
export async function deleteImagesForOwner(owner: ImageOwner, deps: StorageDeps = {}) {
  const db = deps.db ?? pool;
  const { rows } = await db.query(
    `DELETE FROM images WHERE owner_type = $1 AND owner_id = $2 RETURNING id, storage_key, size`,
    [owner.type, owner.id],
  );
  const keys = rows.filter((row) => row.size > 0).map((row) => row.storage_key as string | null);
  await deleteStoredMedia(keys, deps);
  return rows.length;
}

/** Deletes the stored image behind an `/api/images/<id>` URL when owned by `owner`. */
export async function deleteImageUrl(
  url: string | null | undefined,
  owner: ImageOwner,
  deps: StorageDeps = {},
) {
  const match = /^\/api\/images\/([0-9a-f-]{36})$/i.exec(url ?? '');
  if (!match) return false;
  return deleteImage(match[1], owner, deps);
}

export async function readMediaBytes(row: { storage_key?: string | null; data?: unknown }) {
  if (row.storage_key) return getObject(row.storage_key);
  if (row.data) return new Uint8Array(row.data as Uint8Array);
  return null;
}

/** Removes stored objects, persisting any failed deletion so it can be retried later. */
export async function deleteStoredMedia(
  keys: (string | null | undefined)[],
  deps: StorageDeps = {},
) {
  const db = deps.db ?? pool;
  const remove = deps.remove ?? deleteObject;
  const unique = [...new Set(keys.filter((key): key is string => !!key))];
  await Promise.all(
    unique.map(async (key) => {
      try {
        await remove(key);
      } catch (err) {
        console.error(`Failed to delete object ${key}; will retry:`, err);
        try {
          await db.query(
            `INSERT INTO object_deletions (storage_key, attempts, last_error)
             VALUES ($1, 1, $2)
             ON CONFLICT (storage_key) DO UPDATE
               SET attempts = object_deletions.attempts + 1, last_error = EXCLUDED.last_error,
                   next_attempt_at = current_timestamp`,
            [key, String(err).slice(0, 1000)],
          );
        } catch (queueErr) {
          console.error(`Failed to queue object deletion for ${key}:`, queueErr);
        }
      }
    }),
  );
}

/** Adds keys to the durable deletion outbox in the caller's transaction. */
export async function enqueueObjectDeletions(db: Db, keys: (string | null | undefined)[]) {
  const unique = [...new Set(keys.filter((key): key is string => !!key))];
  if (unique.length === 0) return 0;
  await db.query(
    `INSERT INTO object_deletions (storage_key)
     SELECT unnest($1::text[])
     ON CONFLICT (storage_key) DO NOTHING`,
    [unique],
  );
  return unique.length;
}

/** Retries failed storage deletions that are due, backing failed keys off exponentially. */
export async function retryPendingObjectDeletions(options: StorageDeps & { limit?: number } = {}) {
  if (!options.remove && !storageEnabled()) return;
  const db = options.db ?? pool;
  const remove = options.remove ?? deleteObject;
  const { rows } = await db.query(
    `SELECT storage_key, attempts FROM object_deletions
     WHERE next_attempt_at <= now()
     ORDER BY next_attempt_at, created_at
     LIMIT $1`,
    [options.limit ?? 100],
  );
  for (const row of rows) {
    const key = row.storage_key as string;
    try {
      await remove(key);
      await db.query(`DELETE FROM object_deletions WHERE storage_key = $1`, [key]);
    } catch (err) {
      const attempts = Number(row.attempts ?? 0) + 1;
      const backoffSeconds = Math.min(6 * 60 * 60, 60 * 2 ** Math.min(attempts - 1, 12));
      await db.query(
        `UPDATE object_deletions
         SET attempts = attempts + 1, last_error = $2,
             next_attempt_at = now() + make_interval(secs => $3)
         WHERE storage_key = $1`,
        [key, String(err).slice(0, 1000), backoffSeconds],
      );
      console.error(
        `Failed to delete object ${key} (attempt ${attempts}); retrying in ${backoffSeconds}s:`,
        err,
      );
    }
  }
}

export async function treeMediaKeys(treeId: string) {
  const { rows } = await pool.query(
    `SELECT storage_key FROM media WHERE organization_id = $1 AND storage_key IS NOT NULL`,
    [treeId],
  );
  return rows.map((r) => r.storage_key as string);
}
