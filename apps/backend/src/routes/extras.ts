import { Elysia } from 'elysia';

import { HttpError, isUuid, requirePeople, requireTree, str } from '../lib/access';
import { auditFor, resolveActor } from '../lib/audit';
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
    const actor = await resolveActor(context.request);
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
    await auditFor(context, treeId, 'field.create', {
      actor,
      entityType: 'field',
      entityId: rows[0].id,
      summary: `added custom field “${label}”`,
      changes: { key: ['', key], label: ['', label], hint: ['', hint] },
    });
    return toField(rows[0]);
  })
  .put('/fields/:fieldId', async (context) => {
    const { id: treeId, fieldId } = context.params;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const id = fieldIdParam(fieldId);
    const before = await pool.query(
      `SELECT * FROM tree_fields WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
    const body = (context.body ?? {}) as Record<string, unknown>;
    const label = str(body.label, 60);
    const hint = str(body.hint, 160);
    const { rows } = await pool.query(
      `UPDATE tree_fields SET label = COALESCE(NULLIF($1, ''), label), hint = $2
       WHERE id = $3 AND organization_id = $4 RETURNING *`,
      [label, hint, id, treeId],
    );
    if (rows.length === 0) throw new HttpError(404, 'Field not found');
    const changes: Record<string, unknown> = {};
    if (before.rows[0] && before.rows[0].label !== rows[0].label)
      changes.label = [before.rows[0].label, rows[0].label];
    if (before.rows[0] && before.rows[0].hint !== rows[0].hint)
      changes.hint = [before.rows[0].hint, rows[0].hint];
    if (Object.keys(changes).length > 0) {
      await auditFor(context, treeId, 'field.update', {
        actor,
        entityType: 'field',
        entityId: id,
        summary: `edited custom field “${rows[0].label}”`,
        changes,
      });
    }
    return toField(rows[0]);
  })
  .delete('/fields/:fieldId', async (context) => {
    const { id: treeId, fieldId } = context.params;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const id = fieldIdParam(fieldId);
    const before = await pool.query(
      `SELECT * FROM tree_fields WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
    const { rowCount } = await pool.query(
      `DELETE FROM tree_fields WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
    if (!rowCount) throw new HttpError(404, 'Field not found');
    await auditFor(context, treeId, 'field.delete', {
      actor,
      entityType: 'field',
      entityId: id,
      summary: `deleted custom field “${before.rows[0]?.label ?? 'field'}”`,
      metadata: { key: before.rows[0]?.key ?? null, label: before.rows[0]?.label ?? null },
    });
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
    const actor = await resolveActor(context.request);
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
    await auditFor(context, treeId, 'source.create', {
      actor,
      entityType: 'source',
      entityId: rows[0].id,
      summary: `added source “${title}”`,
      changes: {
        title: ['', rows[0].title],
        url: ['', rows[0].url],
        note: ['', rows[0].note],
        person_id: ['', personId],
      },
    });
    return toSource(rows[0]);
  })
  .put('/sources/:sourceId', async (context) => {
    const { id: treeId, sourceId } = context.params;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const id = sourceIdParam(sourceId);
    const before = await pool.query(
      `SELECT * FROM sources WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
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
        id,
        treeId,
      ],
    );
    if (rows.length === 0) throw new HttpError(404, 'Source not found');
    const changes: Record<string, unknown> = {};
    for (const key of ['title', 'url', 'note']) {
      if (before.rows[0] && before.rows[0][key] !== rows[0][key])
        changes[key] = [before.rows[0][key], rows[0][key]];
    }
    if (Object.keys(changes).length > 0) {
      await auditFor(context, treeId, 'source.update', {
        actor,
        entityType: 'source',
        entityId: id,
        summary: `edited source “${rows[0].title}”`,
        changes,
      });
    }
    return toSource(rows[0]);
  })
  .delete('/sources/:sourceId', async (context) => {
    const { id: treeId, sourceId } = context.params;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const id = sourceIdParam(sourceId);
    const before = await pool.query(
      `SELECT * FROM sources WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
    const { rowCount } = await pool.query(
      `DELETE FROM sources WHERE id = $1 AND organization_id = $2`,
      [id, treeId],
    );
    if (!rowCount) throw new HttpError(404, 'Source not found');
    await auditFor(context, treeId, 'source.delete', {
      actor,
      entityType: 'source',
      entityId: id,
      summary: `deleted source “${before.rows[0]?.title ?? 'source'}”`,
      metadata: { source_id: id, title: before.rows[0]?.title ?? null },
    });
    return { success: true };
  });
