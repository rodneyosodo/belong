import { Elysia } from 'elysia';
import type { PoolClient } from 'pg';

import { HttpError, isUuid, patch, requirePeople, requireTree } from '../lib/access';
import { auditFor, lockTree, personNames, resolveActor, type Actor } from '../lib/audit';
import { personName, pool, transaction } from '../lib/db';
import { diffPerson, recordHistory, type Changes } from '../lib/history';
import { BIRTH_TYPES, isAncestor, PERSON_COLUMNS } from './persons';

type Undo = {
  /** Columns and metadata keys of the kept person, before and after. */
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  movedRelationships: string[];
  droppedRelationships: string[];
  filledRelationships: { id: string; keys: string[] }[];
  memories: { id: string; shared: boolean }[];
  residences: string[];
  media: string[];
  sources: string[];
  pets: string[];
};

const PLAIN_COLUMNS = Object.values(PERSON_COLUMNS).filter((c) => c !== 'metadata');

async function merge(
  context: { request: Request },
  treeId: string,
  userId: string,
  keptId: string,
  body: any,
  actor?: Actor | null,
) {
  const removedId = body?.remove_id;
  if (keptId === removedId) throw new HttpError(400, 'Choose two different people');
  await requirePeople(treeId, [keptId, removedId]);

  return transaction(async (db) => {
    await lockTree(db, treeId);
    const { rows } = await db.query(
      `SELECT * FROM persons WHERE id = ANY($1) AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
      [[keptId, removedId]],
    );
    const kept = rows.find((r) => r.id === keptId);
    const removed = rows.find((r) => r.id === removedId);
    if (!kept || !removed) throw new HttpError(404, 'Person not found');
    if (!kept.metadata.species !== !removed.metadata.species) {
      throw new HttpError(400, 'A pet cannot be merged with a person');
    }
    if (
      (await isAncestor(treeId, keptId, removedId, db)) ||
      (await isAncestor(treeId, removedId, keptId, db))
    ) {
      throw new HttpError(400, 'One of them is a parent or ancestor of the other');
    }

    const undo: Undo = {
      before: {},
      after: {},
      movedRelationships: [],
      droppedRelationships: [],
      filledRelationships: [],
      memories: [],
      residences: [],
      media: [],
      sources: [],
      pets: [],
    };
    await mergeRelationships(db, treeId, keptId, removedId, undo);

    const memories = await db.query(
      `SELECT r.memory_id AS id, EXISTS (
         SELECT 1 FROM memory_people k WHERE k.memory_id = r.memory_id AND k.person_id = $1
       ) AS shared FROM memory_people r WHERE r.person_id = $2`,
      [keptId, removedId],
    );
    undo.memories = memories.rows;
    await db.query(
      `INSERT INTO memory_people (memory_id, person_id)
       SELECT memory_id, $1 FROM memory_people WHERE person_id = $2 ON CONFLICT DO NOTHING`,
      [keptId, removedId],
    );
    await db.query(`DELETE FROM memory_people WHERE person_id = $1`, [removedId]);
    for (const table of ['residences', 'media'] as const) {
      const moved = await db.query(
        `UPDATE ${table} SET person_id = $1 WHERE person_id = $2 RETURNING id`,
        [keptId, removedId],
      );
      undo[table] = moved.rows.map((r) => r.id);
    }
    const movedSources = await db.query(
      `UPDATE sources SET person_id = $1 WHERE person_id = $2 RETURNING id`,
      [keptId, removedId],
    );
    undo.sources = movedSources.rows.map((r) => r.id);
    const pets = await db.query(
      `UPDATE persons SET metadata = metadata || jsonb_build_object('owner_id', $1::text)
       WHERE organization_id = $3 AND metadata->>'owner_id' = $2 RETURNING id`,
      [keptId, removedId, treeId],
    );
    undo.pets = pets.rows.map((r) => r.id);

    let changes: Changes = {};
    if (body.person && Object.keys(body.person).length > 0) {
      const { sets, values } = patch(body.person, PERSON_COLUMNS);
      const updated = await db.query(
        `UPDATE persons SET ${sets}, updated_at = now() WHERE id = $${values.length + 1} RETURNING *`,
        [...values, keptId],
      );
      const after = updated.rows[0];
      changes = diffPerson(kept, after);
      for (const column of PLAIN_COLUMNS) {
        if (kept[column] === after[column]) continue;
        undo.before[column] = kept[column];
        undo.after[column] = after[column];
      }
      for (const key of Object.keys(body.person.metadata ?? {})) {
        undo.before[`metadata.${key}`] = kept.metadata[key] ?? null;
        undo.after[`metadata.${key}`] = after.metadata[key];
      }
    }

    await db.query(`UPDATE persons SET deleted_at = now() WHERE id = $1`, [removedId]);
    const saved = await db.query(
      `INSERT INTO person_merges (organization_id, kept_id, removed_id, created_by, undo) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [treeId, keptId, removedId, userId, JSON.stringify(undo)],
    );
    const id = saved.rows[0].id as string;
    await recordHistory(db, {
      treeId,
      userId,
      personId: keptId,
      action: 'merged',
      changes: { ...changes, other: removedId },
      ref: id,
      actor,
    });
    const names = await personNames(db, treeId, [keptId, removedId]);
    await auditFor(context, treeId, 'person.merge', {
      db,
      actor,
      entityType: 'person',
      entityId: keptId,
      summary: `merged ${names.get(removedId) ?? 'another person'} into ${names.get(keptId) ?? 'a person'}`,
      metadata: { merge_id: id, kept_id: keptId, removed_id: removedId },
    });
    return { id };
  });
}

async function mergeRelationships(
  db: PoolClient,
  treeId: string,
  keptId: string,
  removedId: string,
  undo: Undo,
) {
  // Links to people who are themselves removed are left alone.
  const { rows } = await db.query(
    `SELECT r.* FROM relationships r
     JOIN persons a ON a.id = r.person_a_id AND a.deleted_at IS NULL
     JOIN persons b ON b.id = r.person_b_id AND b.deleted_at IS NULL
     WHERE r.organization_id = $1 AND r.deleted_at IS NULL
     AND (r.person_a_id = ANY($2) OR r.person_b_id = ANY($2)) ORDER BY r.created_at, r.id`,
    [treeId, [keptId, removedId]],
  );
  const otherEnd = (r: any, id: string) => (r.person_a_id === id ? r.person_b_id : r.person_a_id);
  const has = (r: any, id: string) => r.person_a_id === id || r.person_b_id === id;
  const mine = new Map(rows.filter((r) => has(r, keptId)).map((r) => [otherEnd(r, keptId), r]));
  let birthParents = rows.filter(
    (r) => r.person_b_id === keptId && BIRTH_TYPES.includes(r.type),
  ).length;

  for (const r of rows.filter((x) => has(x, removedId))) {
    const other = otherEnd(r, removedId);
    const same = mine.get(other);
    if (other === keptId || same) {
      // Both had this link. Keep one, with whatever only the other one knew about it.
      if (same && other !== keptId && same.type === r.type) {
        const keys = Object.keys(r.metadata).filter((k) => r.metadata[k] && !same.metadata[k]);
        if (keys.length > 0) {
          const extra = Object.fromEntries(keys.map((k) => [k, r.metadata[k]]));
          await db.query(
            `UPDATE relationships SET metadata = metadata || $2::jsonb WHERE id = $1`,
            [same.id, JSON.stringify(extra)],
          );
          undo.filledRelationships.push({ id: same.id, keys });
        }
      }
      undo.droppedRelationships.push(r.id);
      continue;
    }
    if (r.person_b_id === removedId && BIRTH_TYPES.includes(r.type) && ++birthParents > 2) {
      throw new HttpError(
        409,
        'They have different birth parents. Merge the parents first, or disconnect one of them',
      );
    }
    undo.movedRelationships.push(r.id);
  }
  await db.query(`UPDATE relationships SET deleted_at = now() WHERE id = ANY($1)`, [
    undo.droppedRelationships,
  ]);
  await repoint(db, undo.movedRelationships, removedId, keptId);
}

const repoint = (db: PoolClient, ids: string[], from: string, to: string) =>
  db.query(
    `UPDATE relationships SET
       person_a_id = CASE WHEN person_a_id = $2 THEN $3::uuid ELSE person_a_id END,
       person_b_id = CASE WHEN person_b_id = $2 THEN $3::uuid ELSE person_b_id END
     WHERE id = ANY($1)`,
    [ids, from, to],
  );

async function undoMerge(
  context: { request: Request },
  treeId: string,
  userId: string,
  mergeId: string,
  actor?: Actor | null,
) {
  if (!isUuid(mergeId)) throw new HttpError(404, 'Merge not found');
  await transaction(async (db) => {
    await lockTree(db, treeId);
    const { rows } = await db.query(
      `UPDATE person_merges SET undone_at = now() WHERE id = $1 AND organization_id = $2 AND undone_at IS NULL RETURNING *`,
      [mergeId, treeId],
    );
    if (rows.length === 0) throw new HttpError(404, 'Merge not found or already undone');
    const { kept_id: keptId, removed_id: removedId } = rows[0];
    const undo = rows[0].undo as Undo;
    const people = await db.query(
      `SELECT * FROM persons WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [keptId],
    );
    const kept = people.rows[0];
    if (!kept) {
      throw new HttpError(409, 'The merged person was removed or merged again. Undo that first');
    }

    await db.query(`UPDATE persons SET deleted_at = NULL WHERE id = $1`, [removedId]);
    await repoint(db, undo.movedRelationships, keptId, removedId);
    await db.query(`UPDATE relationships SET deleted_at = NULL WHERE id = ANY($1)`, [
      undo.droppedRelationships,
    ]);
    for (const f of undo.filledRelationships) {
      await db.query(`UPDATE relationships SET metadata = metadata - $2::text[] WHERE id = $1`, [
        f.id,
        f.keys,
      ]);
    }
    await db.query(
      `INSERT INTO memory_people (memory_id, person_id)
       SELECT id, $2 FROM memories WHERE id = ANY($1) ON CONFLICT DO NOTHING`,
      [undo.memories.map((m) => m.id), removedId],
    );
    await db.query(`DELETE FROM memory_people WHERE person_id = $1 AND memory_id = ANY($2)`, [
      keptId,
      undo.memories.filter((m) => !m.shared).map((m) => m.id),
    ]);
    for (const table of ['residences', 'media'] as const) {
      await db.query(`UPDATE ${table} SET person_id = $1 WHERE person_id = $2 AND id = ANY($3)`, [
        removedId,
        keptId,
        undo[table],
      ]);
    }
    await db.query(`UPDATE sources SET person_id = $1 WHERE person_id = $2 AND id = ANY($3)`, [
      removedId,
      keptId,
      undo.sources ?? [],
    ]);
    await db.query(
      `UPDATE persons SET metadata = metadata || jsonb_build_object('owner_id', $1::text)
       WHERE id = ANY($2) AND metadata->>'owner_id' = $3`,
      [removedId, undo.pets, keptId],
    );

    // Anything edited since the merge stays as it was edited.
    const metadata = { ...kept.metadata };
    for (const [field, before] of Object.entries(undo.before)) {
      const key = field.startsWith('metadata.') ? field.slice('metadata.'.length) : null;
      if (key !== null) {
        if (JSON.stringify(metadata[key]) !== JSON.stringify(undo.after[field])) continue;
        if (before === null) delete metadata[key];
        else metadata[key] = before;
      } else if (PLAIN_COLUMNS.includes(field) && kept[field] === undo.after[field]) {
        await db.query(`UPDATE persons SET ${field} = $2 WHERE id = $1`, [keptId, before]);
      }
    }
    await db.query(`UPDATE persons SET metadata = $2, updated_at = now() WHERE id = $1`, [
      keptId,
      JSON.stringify(metadata),
    ]);
    await recordHistory(db, {
      treeId,
      userId,
      personId: keptId,
      action: 'unmerged',
      changes: { other: removedId },
      actor,
    });
    await auditFor(context, treeId, 'person.unmerge', {
      db,
      actor,
      entityType: 'merge',
      entityId: mergeId,
      summary: 'undid a merge',
      metadata: { merge_id: mergeId },
    });
  });
}

export const mergeRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/persons/:personId/history', async (context) => {
    const { id: treeId, personId } = context.params;
    await requireTree(context, treeId, 'member');
    if (!isUuid(personId)) throw new HttpError(404, 'Person not found');
    const { rows } = await pool.query(
      `SELECT h.id, h.action, h.changes, h.created_at, h.created_by AS user_id, u.name AS author,
              ${personName('o')} AS other_name,
              CASE WHEN m.undone_at IS NULL THEN m.id END AS merge_id,
              h.api_key_id, h.api_key_name, h.api_key_prefix, h.client, h.tool
       FROM person_history h
       LEFT JOIN "user" u ON u.id = h.created_by
       LEFT JOIN persons o ON o.id = (h.changes->>'other')::uuid
       LEFT JOIN person_merges m ON m.id = h.ref AND h.action = 'merged'
       WHERE h.organization_id = $1 AND h.person_id = $2
       UNION ALL
       SELECT p.id, CASE WHEN p.import_id IS NULL THEN 'added' ELSE 'imported' END, '{}'::jsonb,
              p.created_at, p.created_by, u.name, NULL, NULL,
              a.api_key_id, a.api_key_name, a.api_key_prefix, COALESCE(a.client, 'web'), a.tool
       FROM persons p LEFT JOIN "user" u ON u.id = p.created_by
       LEFT JOIN LATERAL (
         SELECT api_key_id, api_key_name, api_key_prefix, client, tool
         FROM audit_log
         WHERE organization_id = $1
           AND (
             (action = 'person.create' AND entity_type = 'person' AND entity_id = p.id::text)
             OR (action = 'import.create' AND entity_type = 'import'
                 AND entity_id = p.import_id::text)
           )
         ORDER BY CASE WHEN action = 'person.create' THEN 0 ELSE 1 END, created_at
         LIMIT 1
       ) a ON true
       WHERE p.organization_id = $1 AND p.id = $2
       ORDER BY created_at DESC LIMIT 300`,
      [treeId, personId],
    );
    if (rows.length === 0) throw new HttpError(404, 'Person not found');
    return rows;
  })
  .post('/persons/:personId/merge', async (context) => {
    const { id: treeId, personId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const body = context.body as any;
    return merge(context, treeId, user!.id, personId, body, actor);
  })
  .delete('/merges/:mergeId', async (context) => {
    const { id: treeId, mergeId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    await undoMerge(context, treeId, user!.id, mergeId, actor);
    return { success: true };
  })
  .get('/distinct', async (context) => {
    await requireTree(context, context.params.id, 'write');
    const { rows } = await pool.query(
      `SELECT person_a_id, person_b_id FROM distinct_people WHERE organization_id = $1`,
      [context.params.id],
    );
    return rows;
  })
  .post('/distinct', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const { person_a_id: a, person_b_id: b } = (context.body ?? {}) as Record<string, string>;
    if (a === b) throw new HttpError(400, 'Choose two different people');
    await requirePeople(treeId, [a, b]);
    await transaction(async (db) => {
      await lockTree(db, treeId);
      await db.query(
        `INSERT INTO distinct_people (organization_id, person_a_id, person_b_id)
         VALUES ($1, least($2::uuid, $3::uuid), greatest($2::uuid, $3::uuid)) ON CONFLICT DO NOTHING`,
        [treeId, a, b],
      );
      const names = await personNames(db, treeId, [a, b]);
      await auditFor(context, treeId, 'distinct.create', {
        db,
        actor,
        entityType: 'person',
        entityId: a,
        summary: `marked ${names.get(a) ?? 'someone'} and ${names.get(b) ?? 'someone'} as different people`,
        version: false,
        metadata: { person_a_id: a, person_b_id: b },
      });
    });
    return { success: true };
  });
