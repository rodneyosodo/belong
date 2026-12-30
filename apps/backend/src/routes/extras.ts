import { Elysia } from 'elysia';

import { HttpError, isUuid, requirePeople, requireTree, str } from '../lib/access';
import { aggregateCombined, isCombinedTree } from '../lib/combined';
import { pool } from '../lib/db';
import { fieldKey, RESERVED_METADATA } from '../lib/fields';

const toField = (r: any) => ({
  id: r.id,
  tree_id: r.organization_id,
  key: r.key,
  label: r.label,
  hint: r.hint,
  position: r.position,
  created_at: r.created_at,
});

const toSource = (r: any) => ({
  id: r.id,
  tree_id: r.organization_id,
  person_id: r.person_id,
  title: r.title,
  url: r.url,
  note: r.note,
  created_at: r.created_at,
});

const fieldIdParam = (id: string) => {
  if (!isUuid(id)) throw new HttpError(404, 'Field not found');
  return id;
};

const sourceIdParam = (id: string) => {
  if (!isUuid(id)) throw new HttpError(404, 'Source not found');
  return id;
};

const safeUrl = (value: string) => {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    // A bare domain or citation text is kept as written.
    return value.slice(0, 1000);
  }
};

export const fieldRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/fields', async (context) => {
    await requireTree(context, context.params.id, 'read');
    if (await isCombinedTree(context.params.id)) {
      return (await aggregateCombined(context, context.params.id)).fields;
    }
    const { rows } = await pool.query(
      `SELECT * FROM tree_fields WHERE organization_id = $1 ORDER BY position, created_at, id`,
      [context.params.id],
    );
    return rows.map(toField);
  })
  .post('/fields', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, unknown>;
    const label = str(body.label, 60);
    if (!label) throw new HttpError(400, 'Field name is required');
    const hint = str(body.hint, 160);
    const requested = str(body.key, 40);
    const base = fieldKey(requested || label);
    if (!base || RESERVED_METADATA.has(base)) {
      throw new HttpError(400, 'Choose a different field name');
    }
    // Pick a free key, so two fields with the same name don't collide in metadata.
    const { rows: existing } = await pool.query(
      `SELECT key, COALESCE(max(position), 0)::int AS position FROM tree_fields WHERE organization_id = $1 GROUP BY key`,
      [treeId],
    );
    const taken = new Set(existing.map((r) => r.key));
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base.slice(0, 37)}_${n}`;
    const position = Math.max(0, ...existing.map((r) => r.position)) + 1;
    const { rows } = await pool.query(
      `INSERT INTO tree_fields (organization_id, key, label, hint, position)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [treeId, key, label, hint, position],
    );
    return toField(rows[0]);
  })
  .put('/fields/:fieldId', async (context) => {
    const { id: treeId, fieldId } = context.params;
    await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, unknown>;
    const label = str(body.label, 60);
    const hint = str(body.hint, 160);
    const { rows } = await pool.query(
      `UPDATE tree_fields SET label = COALESCE(NULLIF($1, ''), label), hint = $2
       WHERE id = $3 AND organization_id = $4 RETURNING *`,
      [label, hint, fieldIdParam(fieldId), treeId],
    );
    if (rows.length === 0) throw new HttpError(404, 'Field not found');
    return toField(rows[0]);
  })
  .delete('/fields/:fieldId', async (context) => {
    const { id: treeId, fieldId } = context.params;
    await requireTree(context, treeId, 'write');
    const { rowCount } = await pool.query(
      `DELETE FROM tree_fields WHERE id = $1 AND organization_id = $2`,
      [fieldIdParam(fieldId), treeId],
    );
    if (!rowCount) throw new HttpError(404, 'Field not found');
    return { success: true };
  });

export const sourceRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/sources', async (context) => {
    await requireTree(context, context.params.id, 'read');
    if (await isCombinedTree(context.params.id)) {
      return (await aggregateCombined(context, context.params.id)).sources;
    }
    const { rows } = await pool.query(
      `SELECT s.* FROM sources s JOIN persons p ON p.id = s.person_id AND p.deleted_at IS NULL
       WHERE s.organization_id = $1 ORDER BY s.created_at, s.id`,
      [context.params.id],
    );
    return rows.map(toSource);
  })
  .post('/sources', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, any>;
    const personId = String(body.person_id ?? '');
    if (!isUuid(personId)) throw new HttpError(400, 'Person is required');
    await requirePeople(treeId, [personId]);
    const title = str(body.title, 300);
    if (!title) throw new HttpError(400, 'Source title is required');
    const { rows } = await pool.query(
      `INSERT INTO sources (organization_id, person_id, title, url, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [treeId, personId, title, safeUrl(str(body.url, 1000)), str(body.note, 10_000), user!.id],
    );
    return toSource(rows[0]);
  })
  .put('/sources/:sourceId', async (context) => {
    const { id: treeId, sourceId } = context.params;
    await requireTree(context, treeId, 'write');
    const body = (context.body ?? {}) as Record<string, unknown>;
    const title = str(body.title, 300);
    if (body.title !== undefined && !title) throw new HttpError(400, 'Source title is required');
    const { rows } = await pool.query(
      `UPDATE sources SET
         title = COALESCE(NULLIF($1, ''), title),
         url = COALESCE($2, url),
         note = COALESCE($3, note)
       WHERE id = $4 AND organization_id = $5 RETURNING *`,
      [
        title,
        body.url !== undefined ? safeUrl(str(body.url, 1000)) : null,
        body.note !== undefined ? str(body.note, 10_000) : null,
        sourceIdParam(sourceId),
        treeId,
      ],
    );
    if (rows.length === 0) throw new HttpError(404, 'Source not found');
    return toSource(rows[0]);
  })
  .delete('/sources/:sourceId', async (context) => {
    const { id: treeId, sourceId } = context.params;
    await requireTree(context, treeId, 'write');
    const { rowCount } = await pool.query(
      `DELETE FROM sources WHERE id = $1 AND organization_id = $2`,
      [sourceIdParam(sourceId), treeId],
    );
    if (!rowCount) throw new HttpError(404, 'Source not found');
    return { success: true };
  });
