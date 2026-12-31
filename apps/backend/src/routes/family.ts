import { Elysia } from 'elysia';

import { HttpError, isUuid, patch, requirePeople, requireTree, str } from '../lib/access';
import { aggregateCombined, isCombinedTree } from '../lib/combined';
import { pool, transaction } from '../lib/db';
import { deleteStoredMedia, readMediaBytes } from '../lib/files';
import { optimizeImage, webpName } from '../lib/images';
import { mediaObjectKey, putObject, storageEnabled } from '../lib/storage';

const MEMORY_QUERY = `
  SELECT m.id, m.organization_id AS tree_id, m.type, m.title, m.date, m.body, m.pinned, m.created_at, m.updated_at,
    u.name AS author,
    ARRAY(SELECT mp.person_id FROM memory_people mp JOIN persons p ON p.id = mp.person_id AND p.deleted_at IS NULL
          WHERE mp.memory_id = m.id ORDER BY p.created_at) AS person_ids
  FROM memories m LEFT JOIN "user" u ON u.id = m.created_by`;

const MEDIA_COLUMNS = `id, person_id, memory_id, name, mime, size, created_at`;

const PLACE_QUERY = `
  SELECT p.id, p.organization_id AS tree_id, p.name, p.address, p.notes, p.created_at,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('person_id', r.person_id, 'from_date', r.from_date, 'to_date', r.to_date) ORDER BY r.from_date)
      FROM residences r JOIN persons x ON x.id = r.person_id AND x.deleted_at IS NULL WHERE r.place_id = p.id), '[]') AS residences
  FROM places p`;

// Only types a browser displays without running script; SVG and HTML are deliberately absent.
const MEDIA_TYPES =
  /^(image\/(jpeg|png|webp|gif|avif)|application\/pdf|text\/plain|audio\/[\w.+-]+|video\/(mp4|webm|quicktime))$/;
const MAX_MEDIA = 10 * 1024 * 1024;
// Photos are resized and re-encoded as WebP so pages and stories stay light.
const MEDIA_IMAGE_MAX = 2048;
const MEDIA_IMAGE_QUALITY = 80;

type Db = Pick<typeof pool, 'query'>;

async function requireRow(table: 'memories' | 'places' | 'media', treeId: string, id: string) {
  if (isUuid(id)) {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM ${table} WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
    if (rowCount) return;
  }
  throw new HttpError(404, 'Not found');
}

const uniqueIds = (v: unknown) => (Array.isArray(v) ? [...new Set(v)] : []) as string[];

async function setMemoryPeople(db: Db, memoryId: string, ids: string[]) {
  await db.query(`DELETE FROM memory_people WHERE memory_id = $1`, [memoryId]);
  await db.query(`INSERT INTO memory_people (memory_id, person_id) SELECT $1, unnest($2::uuid[])`, [
    memoryId,
    ids,
  ]);
}

type Residence = { person_id: string; from_date?: string; to_date?: string };

async function setResidences(db: Db, placeId: string, residences: Residence[]) {
  await db.query(`DELETE FROM residences WHERE place_id = $1`, [placeId]);
  for (const r of residences) {
    await db.query(
      `INSERT INTO residences (place_id, person_id, from_date, to_date) VALUES ($1, $2, $3, $4)`,
      [placeId, r.person_id, str(r.from_date, 60), str(r.to_date, 60)],
    );
  }
}

const one = async (query: string, id: string) =>
  (await pool.query(`${query} WHERE ${query === PLACE_QUERY ? 'p' : 'm'}.id = $1`, [id])).rows[0];

export const familyRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/memories', async (context) => {
    await requireTree(context, context.params.id, 'read');
    if (await isCombinedTree(context.params.id)) {
      return (await aggregateCombined(context, context.params.id)).memories;
    }
    const { rows } = await pool.query(
      `${MEMORY_QUERY} WHERE m.organization_id = $1 ORDER BY m.created_at`,
      [context.params.id],
    );
    return rows;
  })
  .post('/memories', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, any>;
    const title = str(body.title, 300);
    if (!title) throw new HttpError(400, 'Title is required');
    const people = uniqueIds(body.person_ids);
    await requirePeople(treeId, people);
    const id = await transaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO memories (organization_id, type, title, date, body, pinned, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          treeId,
          str(body.type, 40) || 'custom',
          title,
          str(body.date, 60),
          str(body.body),
          !!body.pinned,
          user!.id,
        ],
      );
      await setMemoryPeople(db, rows[0].id, people);
      return rows[0].id;
    });
    return one(MEMORY_QUERY, id);
  })
  .put('/memories/:memoryId', async (context) => {
    const { id: treeId, memoryId } = context.params;
    await requireTree(context, treeId, 'write');
    await requireRow('memories', treeId, memoryId);
    const body = (context.body ?? {}) as Record<string, any>;
    if (body.title !== undefined && !str(body.title)) throw new HttpError(400, 'Title is required');
    const people = body.person_ids && uniqueIds(body.person_ids);
    if (people) await requirePeople(treeId, people);
    await transaction(async (db) => {
      const columns = {
        type: 'type',
        title: 'title',
        date: 'date',
        body: 'body',
        pinned: 'pinned',
      };
      if (Object.keys(columns).some((k) => body[k] !== undefined)) {
        const { sets, values } = patch(body, columns);
        await db.query(
          `UPDATE memories SET ${sets}, updated_at = now() WHERE id = $${values.length + 1}`,
          [...values, memoryId],
        );
      }
      if (people) await setMemoryPeople(db, memoryId, people);
    });
    return one(MEMORY_QUERY, memoryId);
  })
  .delete('/memories/:memoryId', async (context) => {
    const { id: treeId, memoryId } = context.params;
    await requireTree(context, treeId, 'write');
    await requireRow('memories', treeId, memoryId);
    const mediaKeys = await transaction(async (db) => {
      const { rows } = await db.query(
        `DELETE FROM media WHERE memory_id = $1 RETURNING storage_key`,
        [memoryId],
      );
      await db.query(`DELETE FROM memories WHERE id = $1`, [memoryId]);
      return rows.map((row) => row.storage_key as string | null);
    });
    await deleteStoredMedia(mediaKeys);
    return { success: true };
  })
  .get('/places', async (context) => {
    await requireTree(context, context.params.id, 'read');
    if (await isCombinedTree(context.params.id)) {
      return (await aggregateCombined(context, context.params.id)).places;
    }
    const { rows } = await pool.query(
      `${PLACE_QUERY} WHERE p.organization_id = $1 ORDER BY p.created_at`,
      [context.params.id],
    );
    return rows;
  })
  .post('/places', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, any>;
    const name = str(body.name, 300);
    if (!name) throw new HttpError(400, 'Name is required');
    const residences: Residence[] = body.residences ?? [];
    await requirePeople(
      treeId,
      residences.map((r) => r.person_id),
    );
    const id = await transaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO places (organization_id, name, address, notes, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [treeId, name, str(body.address, 500), str(body.notes), user!.id],
      );
      await setResidences(db, rows[0].id, residences);
      return rows[0].id;
    });
    return one(PLACE_QUERY, id);
  })
  .put('/places/:placeId', async (context) => {
    const { id: treeId, placeId } = context.params;
    await requireTree(context, treeId, 'write');
    await requireRow('places', treeId, placeId);
    const body = (context.body ?? {}) as Record<string, any>;
    if (body.name !== undefined && !str(body.name)) throw new HttpError(400, 'Name is required');
    const residences: Residence[] | undefined = body.residences;
    if (residences) {
      await requirePeople(
        treeId,
        residences.map((r) => r.person_id),
      );
    }
    await transaction(async (db) => {
      const columns = { name: 'name', address: 'address', notes: 'notes' };
      if (Object.keys(columns).some((k) => body[k] !== undefined)) {
        const { sets, values } = patch(body, columns);
        await db.query(`UPDATE places SET ${sets} WHERE id = $${values.length + 1}`, [
          ...values,
          placeId,
        ]);
      }
      if (residences) await setResidences(db, placeId, residences);
    });
    return one(PLACE_QUERY, placeId);
  })
  .delete('/places/:placeId', async (context) => {
    const { id: treeId, placeId } = context.params;
    await requireTree(context, treeId, 'write');
    await requireRow('places', treeId, placeId);
    await pool.query(`DELETE FROM places WHERE id = $1`, [placeId]);
    return { success: true };
  })
  .get('/media', async (context) => {
    await requireTree(context, context.params.id, 'read');
    if (await isCombinedTree(context.params.id)) {
      return (await aggregateCombined(context, context.params.id)).media;
    }
    const { rows } = await pool.query(
      `SELECT ${MEDIA_COLUMNS} FROM media WHERE organization_id = $1 ORDER BY created_at`,
      [context.params.id],
    );
    return rows;
  })
  .post('/media', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, any>;
    const file = body.file;
    if (!(file instanceof File)) throw new HttpError(400, 'No file provided');
    const mime = file.type.split(';')[0];
    if (!MEDIA_TYPES.test(mime)) {
      throw new HttpError(400, 'Use a photo, PDF, text, audio or video file');
    }
    if (file.size > MAX_MEDIA) throw new HttpError(400, 'File must be under 10MB');
    if (body.person_id) await requirePeople(treeId, [body.person_id]);
    if (body.memory_id) await requireRow('memories', treeId, body.memory_id);

    let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
    let finalMime = mime;
    let name = str(file.name, 300);
    const optimized = await optimizeImage(bytes, mime, {
      maxDimension: MEDIA_IMAGE_MAX,
      quality: MEDIA_IMAGE_QUALITY,
    });
    if (optimized) {
      bytes = optimized.data;
      finalMime = optimized.mime;
      name = webpName(name);
    }

    // Store bytes in S3-compatible storage when configured; otherwise keep them in Postgres.
    const id = crypto.randomUUID();
    const storageKey = storageEnabled() ? mediaObjectKey(treeId, id) : null;
    if (storageKey) await putObject(storageKey, bytes, finalMime);
    try {
      const { rows } = await pool.query(
        `INSERT INTO media (id, organization_id, person_id, memory_id, name, mime, size, data, storage_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${MEDIA_COLUMNS}`,
        [
          id,
          treeId,
          body.person_id || null,
          body.memory_id || null,
          name,
          finalMime,
          bytes.length,
          storageKey ? null : Buffer.from(bytes),
          storageKey,
          user!.id,
        ],
      );
      return rows[0];
    } catch (err) {
      if (storageKey) await deleteStoredMedia([storageKey]);
      throw err;
    }
  })
  .delete('/media/:mediaId', async (context) => {
    const { id: treeId, mediaId } = context.params;
    await requireTree(context, treeId, 'write');
    await requireRow('media', treeId, mediaId);
    const { rows } = await pool.query(`DELETE FROM media WHERE id = $1 RETURNING storage_key`, [
      mediaId,
    ]);
    await deleteStoredMedia([rows[0]?.storage_key]);
    return { success: true };
  });

export const mediaRoutes = new Elysia().get('/api/media/:mediaId', async (context) => {
  const { mediaId } = context.params;
  if (!isUuid(mediaId)) throw new HttpError(404, 'Not found');
  const { rows } = await pool.query(
    `SELECT organization_id, name, mime, data, storage_key FROM media WHERE id = $1`,
    [mediaId],
  );
  if (rows.length === 0) throw new HttpError(404, 'Not found');
  await requireTree(context, rows[0].organization_id, 'read');
  const bytes = await readMediaBytes(rows[0]);
  if (!bytes) throw new HttpError(404, 'Not found');
  context.set.headers['content-type'] = rows[0].mime;
  context.set.headers['content-disposition'] =
    `inline; filename*=UTF-8''${encodeURIComponent(rows[0].name)}`;
  context.set.headers['content-length'] = String(bytes.length);
  context.set.headers['x-content-type-options'] = 'nosniff';
  context.set.headers['cache-control'] = 'private, max-age=86400';
  return bytes;
});
