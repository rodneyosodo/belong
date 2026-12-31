import { isUuid } from './access';
import { pool } from './db';
import { deleteObject, getObject, imageObjectKey, putObject, storageEnabled } from './storage';

export async function saveImage(bytes: Uint8Array, mime: string) {
  const id = crypto.randomUUID();
  const storageKey = storageEnabled() ? imageObjectKey(id) : null;
  if (storageKey) await putObject(storageKey, bytes, mime);
  try {
    await pool.query(
      `INSERT INTO images (id, mime, size, data, storage_key) VALUES ($1, $2, $3, $4, $5)`,
      [id, mime, bytes.length, storageKey ? null : Buffer.from(bytes), storageKey],
    );
  } catch (err) {
    if (storageKey) await deleteObject(storageKey);
    throw err;
  }
  return { id, url: `/api/images/${id}`, mime, size: bytes.length };
}

export async function readImage(id: string) {
  if (!isUuid(id)) return null;
  const { rows } = await pool.query(`SELECT mime, data, storage_key FROM images WHERE id = $1`, [
    id,
  ]);
  const row = rows[0];
  if (!row) return null;
  const data = row.storage_key
    ? await getObject(row.storage_key)
    : row.data
      ? new Uint8Array(row.data)
      : null;
  if (!data) return null;
  return { mime: row.mime as string, data };
}

export async function deleteImage(id: string) {
  if (!isUuid(id)) return;
  const { rows } = await pool.query(`DELETE FROM images WHERE id = $1 RETURNING storage_key`, [id]);
  if (rows[0]?.storage_key) await deleteObject(rows[0].storage_key);
}

/** Deletes the stored image behind an `/api/images/<id>` URL; other URLs are ignored. */
export async function deleteImageUrl(url: string | null | undefined) {
  const match = /^\/api\/images\/([0-9a-f-]{36})$/i.exec(url ?? '');
  if (match) await deleteImage(match[1]);
}

export async function readMediaBytes(row: { storage_key?: string | null; data?: unknown }) {
  if (row.storage_key) return getObject(row.storage_key);
  if (row.data) return new Uint8Array(row.data as Uint8Array);
  return null;
}

export async function deleteStoredMedia(keys: (string | null | undefined)[]) {
  const unique = [...new Set(keys.filter((key): key is string => !!key))];
  await Promise.all(unique.map((key) => deleteObject(key)));
}

export async function deleteMediaKeysForMemory(memoryId: string) {
  const { rows } = await pool.query(
    `DELETE FROM media WHERE memory_id = $1 RETURNING storage_key`,
    [memoryId],
  );
  await deleteStoredMedia(rows.map((r) => r.storage_key));
}

export async function treeMediaKeys(treeId: string) {
  const { rows } = await pool.query(
    `SELECT storage_key FROM media WHERE organization_id = $1 AND storage_key IS NOT NULL`,
    [treeId],
  );
  return rows.map((r) => r.storage_key as string);
}
