import { Elysia } from 'elysia';

import { HttpError, isUuid, patch, requirePeople, requireTree, str } from '../lib/access';
import {
  auditFor,
  lockTree,
  personLabel,
  personNames,
  resolveActor,
  type Actor,
} from '../lib/audit';
import { aggregateCombined, isCombinedTree } from '../lib/combined';
import { pool, transaction } from '../lib/db';
import { fieldKey, fieldLabel, RESERVED_METADATA } from '../lib/fields';
import { diffPerson, recordHistory, recordRelationship, type Db } from '../lib/history';

export const toPerson = (r: any) => ({
  id: r.id,
  tree_id: r.organization_id,
  first_name: r.first_name,
  last_name: r.last_name,
  gender: r.gender,
  date_of_birth: r.birth_date,
  date_of_death: r.death_date,
  bio: r.bio,
  avatar_url: r.avatar_url,
  is_deceased: r.is_deceased,
  metadata: r.metadata,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

export const toRelationship = (r: any) => ({
  id: r.id,
  tree_id: r.organization_id,
  person_a_id: r.person_a_id,
  person_b_id: r.person_b_id,
  type: r.type,
  metadata: r.metadata,
  created_at: r.created_at,
});

export const PERSON_COLUMNS = {
  first_name: 'first_name',
  last_name: 'last_name',
  gender: 'gender',
  date_of_birth: 'birth_date',
  date_of_death: 'death_date',
  bio: 'bio',
  avatar_url: 'avatar_url',
  is_deceased: 'is_deceased',
  metadata: 'metadata',
};

// In every one of these, person_a is the parent and person_b the child.
export const BIRTH_TYPES = ['parent', 'child'];
export const LINEAGE_TYPES = [
  ...BIRTH_TYPES,
  'adopted',
  'adopted-parent',
  'step-parent',
  'step-child',
];
export const RELATIONSHIP_TYPES = [...LINEAGE_TYPES, 'spouse', 'sibling', 'half-sibling'];

export async function isAncestor(treeId: string, ancestor: string, of: string, db: Db = pool) {
  const { rows } = await db.query(
    `WITH RECURSIVE up(id) AS (
       SELECT $2::uuid
       UNION
       SELECT r.person_a_id FROM relationships r JOIN up ON r.person_b_id = up.id
       WHERE r.organization_id = $1 AND r.type = ANY($4) AND r.deleted_at IS NULL
     ) SELECT 1 FROM up WHERE id = $3 LIMIT 1`,
    [treeId, of, ancestor, LINEAGE_TYPES],
  );
  return rows.length > 0;
}

async function checkRelationship(
  treeId: string,
  a: string,
  b: string,
  type: string,
  db: Db = pool,
) {
  const { rows } = await db.query(
    `SELECT type FROM relationships WHERE organization_id = $1 AND deleted_at IS NULL
     AND ((person_a_id = $2 AND person_b_id = $3) OR (person_a_id = $3 AND person_b_id = $2))`,
    [treeId, a, b],
  );
  if (rows.length > 0) throw new HttpError(409, 'These two people are already connected');

  if (LINEAGE_TYPES.includes(type) && (await isAncestor(treeId, b, a, db))) {
    throw new HttpError(400, 'A descendant cannot also be a parent');
  }
  if (
    type === 'spouse' &&
    ((await isAncestor(treeId, a, b, db)) || (await isAncestor(treeId, b, a, db)))
  ) {
    throw new HttpError(400, 'Cannot create a spouse relationship with a descendant');
  }
  if (BIRTH_TYPES.includes(type)) {
    const { rows: parents } = await db.query(
      `SELECT count(*)::int AS n FROM relationships r JOIN persons p ON p.id = r.person_a_id
       WHERE r.organization_id = $1 AND r.person_b_id = $2 AND r.type = ANY($3)
       AND r.deleted_at IS NULL AND p.deleted_at IS NULL`,
      [treeId, b, BIRTH_TYPES],
    );
    if (parents[0].n >= 2) throw new HttpError(409, 'This person already has two birth parents');
  }
}

type RelationshipInput = {
  id?: unknown;
  person_a_id?: unknown;
  person_b_id?: unknown;
  type?: unknown;
  metadata?: unknown;
};

/** Inserts a connection and both of its history entries in one round trip. */
async function insertRelationship(
  db: Db,
  treeId: string,
  userId: string,
  rel: {
    id: string;
    person_a_id: string;
    person_b_id: string;
    type: string;
    metadata: unknown;
  },
  actor?: Actor | null,
) {
  const { rows } = await db.query(
    `WITH rel AS (
       INSERT INTO relationships (id, organization_id, person_a_id, person_b_id, type, metadata)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *
     ), hist AS (
       INSERT INTO person_history (
         organization_id, person_id, created_by, action, changes,
         api_key_id, api_key_name, api_key_prefix, client, tool
       )
       SELECT $2, h.person_id, $7, 'connected',
         jsonb_build_object('other', h.other, 'type', $5, 'parent', h.parent),
         $8, $9, $10, $11, $12
       FROM (VALUES ($3::uuid, $4::uuid, false), ($4::uuid, $3::uuid, true)) AS h(person_id, other, parent)
       RETURNING id
     )
     SELECT * FROM rel`,
    [
      rel.id,
      treeId,
      rel.person_a_id,
      rel.person_b_id,
      rel.type,
      JSON.stringify(rel.metadata ?? {}),
      userId,
      actor?.apiKeyId ?? null,
      actor?.apiKeyName ?? null,
      actor?.apiKeyPrefix ?? null,
      actor?.client ?? 'web',
      actor?.tool ?? null,
    ],
  );
  return rows[0];
}

async function createRelationship(
  treeId: string,
  userId: string,
  body: RelationshipInput,
  db: Db = pool,
  actor?: Actor | null,
) {
  const { person_a_id: a, person_b_id: b, type } = body as Record<string, any>;
  if (!RELATIONSHIP_TYPES.includes(type)) {
    throw new HttpError(
      400,
      `Invalid relationship type. Must be one of: ${RELATIONSHIP_TYPES.join(', ')}`,
    );
  }
  if (a === b) throw new HttpError(400, 'A person cannot be related to themselves');
  await requirePeople(treeId, [a, b], db);
  await checkRelationship(treeId, a, b, type, db);
  if (body.id !== undefined && body.id !== null && body.id !== '' && !isUuid(body.id)) {
    throw new HttpError(400, 'Invalid relationship id');
  }
  const id = isUuid(body.id) ? body.id : crypto.randomUUID();
  return insertRelationship(
    db,
    treeId,
    userId,
    {
      id,
      person_a_id: a,
      person_b_id: b,
      type,
      metadata: body.metadata,
    },
    actor,
  );
}

type NewRelationship = {
  id: string;
  person_a_id: string;
  person_b_id: string;
  type: string;
  metadata: unknown;
};

/**
 * Checks the connections of a brand-new person. Since every connection touches that person,
 * no existing connection is between the same pair, and the common one-direction cases don't
 * need to walk the existing ancestor graph.
 */
function prepareNewRelationships(id: string, raw: unknown[]): NewRelationship[] {
  const prepared: NewRelationship[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (!value || typeof value !== 'object') throw new HttpError(400, 'Invalid relationship');
    const r = value as RelationshipInput;
    const a = typeof r.person_a_id === 'string' ? r.person_a_id.toLowerCase() : r.person_a_id;
    const b = typeof r.person_b_id === 'string' ? r.person_b_id.toLowerCase() : r.person_b_id;
    const type = r.type;
    if (a !== id && b !== id) {
      throw new HttpError(400, 'A new relative must be part of each connection');
    }
    if (typeof type !== 'string' || !RELATIONSHIP_TYPES.includes(type)) {
      throw new HttpError(
        400,
        `Invalid relationship type. Must be one of: ${RELATIONSHIP_TYPES.join(', ')}`,
      );
    }
    if (a === b) throw new HttpError(400, 'A person cannot be related to themselves');
    if (!isUuid(a) || !isUuid(b)) throw new HttpError(400, 'Invalid person id');
    const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(pair)) throw new HttpError(409, 'These two people are already connected');
    seen.add(pair);
    if (r.id !== undefined && r.id !== null && r.id !== '' && !isUuid(r.id)) {
      throw new HttpError(400, 'Invalid relationship id');
    }
    prepared.push({
      id: isUuid(r.id) ? r.id.toLowerCase() : crypto.randomUUID(),
      person_a_id: a,
      person_b_id: b,
      type,
      metadata: r.metadata ?? {},
    });
  }
  return prepared;
}

const uuidParam = (id: string) => {
  if (!isUuid(id)) throw new HttpError(404, 'Not found');
  return id;
};

export async function listTreePersons(treeId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM persons WHERE organization_id = $1 AND deleted_at IS NULL ORDER BY created_at, id`,
    [treeId],
  );
  return rows.map(toPerson);
}

export async function listTreeRelationships(treeId: string) {
  const { rows } = await pool.query(
    `SELECT r.* FROM relationships r
     JOIN persons a ON a.id = r.person_a_id AND a.deleted_at IS NULL
     JOIN persons b ON b.id = r.person_b_id AND b.deleted_at IS NULL
     WHERE r.organization_id = $1 AND r.deleted_at IS NULL ORDER BY r.created_at, r.id`,
    [treeId],
  );
  return rows.map(toRelationship);
}

export const personRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/persons', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'read');
    if (await isCombinedTree(treeId)) {
      return (await aggregateCombined(context, treeId)).persons;
    }
    return listTreePersons(treeId);
  })
  .post('/persons', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const body = (context.body ?? {}) as Record<string, any>;
    if (body.id !== undefined && body.id !== null && body.id !== '' && !isUuid(body.id)) {
      throw new HttpError(400, 'Invalid person id');
    }
    // Let a client choose the id up front so it can show the new card before the server answers.
    const id = isUuid(body.id) ? body.id.toLowerCase() : crypto.randomUUID();
    const personFields: (string | boolean)[] = [
      id,
      treeId,
      str(body.first_name, 200),
      str(body.last_name, 200),
      str(body.gender, 20),
      str(body.date_of_birth, 60),
      str(body.date_of_death, 60),
      str(body.bio),
      str(body.avatar_url, 8_000_000),
      !!body.is_deceased || !!body.date_of_death,
      JSON.stringify(body.metadata ?? {}),
      user!.id,
    ];

    const rawRelationships = Array.isArray(body.relationships) ? body.relationships : [];
    if (rawRelationships.length === 0) {
      const created = await transaction(async (db) => {
        await lockTree(db, treeId);
        const { rows } = await db.query(
          `INSERT INTO persons (id, organization_id, first_name, last_name, gender, birth_date, death_date, bio, avatar_url, is_deceased, metadata, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
          personFields,
        );
        const person = rows[0];
        await auditFor(context, treeId, 'person.create', {
          db,
          actor,
          entityType: 'person',
          entityId: person.id,
          summary: `added ${personLabel(person)}`,
          changes: {
            first_name: ['', person.first_name],
            last_name: ['', person.last_name],
            metadata: ['', person.metadata],
          },
        });
        return person;
      });
      return toPerson(created);
    }

    const relationships = prepareNewRelationships(id, rawRelationships);
    const existingIds = [
      ...new Set(
        relationships
          .flatMap((r) => [r.person_a_id, r.person_b_id])
          .filter((personId) => personId !== id),
      ),
    ];

    // One query checks that every other person is in the tree and counts their birth parents.
    const { rows: existingRows } = await pool.query(
      `SELECT p.id,
         (SELECT count(*)::int FROM relationships r
          JOIN persons par ON par.id = r.person_a_id AND par.deleted_at IS NULL
          WHERE r.organization_id = $1 AND r.person_b_id = p.id
            AND r.type = ANY($3) AND r.deleted_at IS NULL) AS birth_parents
       FROM persons p
       WHERE p.organization_id = $1 AND p.id = ANY($2) AND p.deleted_at IS NULL`,
      [treeId, existingIds, BIRTH_TYPES],
    );
    if (existingRows.length !== existingIds.length) {
      throw new HttpError(400, 'Person is not in this tree');
    }
    const birthParents = new Map<string, number>(
      existingRows.map((row: any) => [row.id, row.birth_parents]),
    );

    const lineage = relationships.filter((r) => LINEAGE_TYPES.includes(r.type));
    const hasSpouse = relationships.some((r) => r.type === 'spouse');
    const directions = new Set(lineage.map((r) => (r.person_a_id === id ? 'out' : 'in')));
    // Same-direction links around a new person can't form a cycle. Mixed links or a spouse
    // next to a lineage link need the existing ancestor graph between the other people.
    const needGraph = (hasSpouse && lineage.length > 0) || directions.size > 1;

    const nodes = [id, ...existingIds];
    const descendants = new Map<string, Set<string>>(nodes.map((node) => [node, new Set([node])]));
    if (needGraph) {
      const { rows: reachRows } = await pool.query(
        `WITH RECURSIVE up(descendant, ancestor) AS (
           SELECT id, id FROM unnest($2::uuid[]) AS id
           UNION
           SELECT up.descendant, r.person_a_id
           FROM up
           JOIN relationships r ON r.person_b_id = up.ancestor
           WHERE r.organization_id = $1 AND r.type = ANY($3) AND r.deleted_at IS NULL
         )
         SELECT descendant, ancestor FROM up WHERE ancestor = ANY($2::uuid[])`,
        [treeId, existingIds, LINEAGE_TYPES],
      );
      for (const row of reachRows as { descendant: string; ancestor: string }[]) {
        descendants.get(row.ancestor)!.add(row.descendant);
      }
    }
    const isAncestorOf = (ancestor: string, descendant: string) =>
      descendants.get(ancestor)?.has(descendant) ?? false;
    const addLineage = (parent: string, child: string) => {
      if (!needGraph) return;
      const from = nodes.filter((x) => x === parent || isAncestorOf(x, parent));
      const to = nodes.filter((y) => y === child || isAncestorOf(child, y));
      for (const x of from) {
        const set = descendants.get(x)!;
        for (const y of to) set.add(y);
      }
    };

    const addedBirthParents = new Map<string, number>();
    for (const r of relationships) {
      if (needGraph && LINEAGE_TYPES.includes(r.type)) {
        if (isAncestorOf(r.person_b_id, r.person_a_id)) {
          throw new HttpError(400, 'A descendant cannot also be a parent');
        }
        addLineage(r.person_a_id, r.person_b_id);
      } else if (
        needGraph &&
        r.type === 'spouse' &&
        (isAncestorOf(r.person_a_id, r.person_b_id) || isAncestorOf(r.person_b_id, r.person_a_id))
      ) {
        throw new HttpError(400, 'Cannot create a spouse relationship with a descendant');
      }
      if (BIRTH_TYPES.includes(r.type)) {
        const existing = r.person_b_id === id ? 0 : (birthParents.get(r.person_b_id) ?? 0);
        const added = addedBirthParents.get(r.person_b_id) ?? 0;
        if (existing + added >= 2) {
          throw new HttpError(409, 'This person already has two birth parents');
        }
        addedBirthParents.set(r.person_b_id, added + 1);
      }
    }

    // Person, relationships, history and audit/revision all commit together.
    const created = await transaction(async (db) => {
      await lockTree(db, treeId);
      const { rows } = await db.query(
        `WITH new_person AS (
         INSERT INTO persons (id, organization_id, first_name, last_name, gender, birth_date, death_date, bio, avatar_url, is_deceased, metadata, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *
       ), new_relationships AS (
         INSERT INTO relationships (id, organization_id, person_a_id, person_b_id, type, metadata)
         SELECT (r->>'id')::uuid, $2, (r->>'person_a_id')::uuid, (r->>'person_b_id')::uuid,
           r->>'type', coalesce(r->'metadata', '{}'::jsonb)
         FROM jsonb_array_elements($13::jsonb) AS r
         RETURNING id, organization_id, person_a_id, person_b_id, type
       ), new_history AS (
         INSERT INTO person_history (
           organization_id, person_id, created_by, action, changes,
           api_key_id, api_key_name, api_key_prefix, client, tool
         )
         SELECT nr.organization_id, h.person_id, $12, 'connected',
           jsonb_build_object('other', h.other, 'type', nr.type, 'parent', h.parent),
           $14, $15, $16, $17, $18
         FROM new_relationships nr
         CROSS JOIN LATERAL (
           VALUES (nr.person_a_id, nr.person_b_id, false), (nr.person_b_id, nr.person_a_id, true)
         ) AS h(person_id, other, parent)
         RETURNING id
       )
         SELECT * FROM new_person`,
        [
          ...personFields,
          JSON.stringify(relationships),
          actor.apiKeyId,
          actor.apiKeyName,
          actor.apiKeyPrefix,
          actor.client,
          actor.tool,
        ],
      );
      const person = rows[0];
      await auditFor(context, treeId, 'person.create', {
        db,
        actor,
        entityType: 'person',
        entityId: person.id,
        summary:
          relationships.length > 0
            ? `added ${personLabel(person)} with ${relationships.length} connection${relationships.length === 1 ? '' : 's'}`
            : `added ${personLabel(person)}`,
        changes: {
          first_name: ['', person.first_name],
          last_name: ['', person.last_name],
          metadata: ['', person.metadata],
        },
        metadata: { relationships: relationships.length },
      });
      return person;
    });
    return toPerson(created);
  })
  .put('/persons/:personId', async (context) => {
    const { id: treeId, personId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const { sets, values } = patch(context.body as Record<string, unknown>, PERSON_COLUMNS);
    const updated = await transaction(async (db) => {
      await lockTree(db, treeId);
      const before = await db.query(
        `SELECT * FROM persons WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [uuidParam(personId), treeId],
      );
      if (before.rows.length === 0) throw new HttpError(404, 'Person not found');
      const { rows } = await db.query(
        `UPDATE persons SET ${sets}, updated_at = now() WHERE id = $${values.length + 1} RETURNING *`,
        [...values, personId],
      );
      const changes = diffPerson(before.rows[0], rows[0]);
      if (Object.keys(changes).length > 0) {
        await recordHistory(db, {
          treeId,
          userId: user!.id,
          personId,
          action: 'edited',
          changes,
          actor,
        });
        await auditFor(context, treeId, 'person.update', {
          db,
          actor,
          entityType: 'person',
          entityId: personId,
          summary: `edited ${personLabel(rows[0])}`,
          changes,
        });
      }
      return rows[0];
    });
    return toPerson(updated);
  })
  .delete('/persons/:personId', async (context) => {
    const { id: treeId, personId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    await setDeleted(context, 'persons', treeId, personId, true, user!.id, actor);
    return { success: true };
  })
  .post('/persons/:personId/restore', async (context) => {
    const { id: treeId, personId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    await setDeleted(context, 'persons', treeId, personId, false, user!.id, actor);
    return { success: true };
  })
  .get('/relationships', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'read');
    if (await isCombinedTree(treeId)) {
      return (await aggregateCombined(context, treeId)).relationships;
    }
    return listTreeRelationships(treeId);
  })
  .post('/relationships', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const body = (context.body ?? {}) as RelationshipInput;
    const row = await transaction(async (db) => {
      await lockTree(db, treeId);
      const created = await createRelationship(treeId, user!.id, body, db, actor);
      const names = await personNames(db, treeId, [created.person_a_id, created.person_b_id]);
      const label = (id: string) => names.get(id) ?? 'someone';
      await auditFor(context, treeId, 'relationship.create', {
        db,
        actor,
        entityType: 'relationship',
        entityId: created.id,
        summary: `connected ${label(created.person_a_id)} and ${label(created.person_b_id)} (${created.type})`,
        changes: { type: ['', created.type], metadata: ['', created.metadata] },
      });
      return created;
    });
    return toRelationship(row);
  })
  .put('/relationships/:relationshipId', async (context) => {
    const { id: treeId, relationshipId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    const id = uuidParam(relationshipId);
    const { sets, values } = patch(context.body as Record<string, unknown>, {
      metadata: 'metadata',
    });
    const { metadata } = context.body as { metadata: Record<string, unknown> };
    const updated = await transaction(async (db) => {
      await lockTree(db, treeId);
      const before = await db.query(
        `SELECT * FROM relationships
         WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [id, treeId],
      );
      if (before.rows.length === 0) throw new HttpError(404, 'Relationship not found');
      const { rows } = await db.query(
        `UPDATE relationships SET ${sets}
         WHERE id = $2 AND organization_id = $3 AND deleted_at IS NULL RETURNING *`,
        [...values, id, treeId],
      );
      if (rows.length === 0) throw new HttpError(404, 'Relationship not found');
      await recordRelationship(db, rows[0], user!.id, 'relationship', { metadata }, actor);
      const names = await personNames(db, treeId, [rows[0].person_a_id, rows[0].person_b_id]);
      const label = (pid: string) => names.get(pid) ?? 'someone';
      await auditFor(context, treeId, 'relationship.update', {
        db,
        actor,
        entityType: 'relationship',
        entityId: id,
        summary: `updated the connection between ${label(rows[0].person_a_id)} and ${label(rows[0].person_b_id)}`,
        changes: { metadata: [before.rows[0].metadata, rows[0].metadata] },
      });
      return rows[0];
    });
    return toRelationship(updated);
  })
  .delete('/relationships/:relationshipId', async (context) => {
    const { id: treeId, relationshipId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    await setDeleted(context, 'relationships', treeId, relationshipId, true, user!.id, actor);
    return { success: true };
  })
  .post('/relationships/:relationshipId/restore', async (context) => {
    const { id: treeId, relationshipId } = context.params;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    await setDeleted(context, 'relationships', treeId, relationshipId, false, user!.id, actor);
    return { success: true };
  })
  .post('/import', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    return importPeople(context, treeId, user!.id, context.body as ImportBody, actor);
  })
  .delete('/imports/:importId', async (context) => {
    const { id: treeId, importId } = context.params;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);
    await undoImport(context, treeId, uuidParam(importId), actor);
    return { success: true };
  });

async function setDeleted(
  context: { request: Request },
  table: 'persons' | 'relationships',
  treeId: string,
  id: string,
  deleted: boolean,
  userId: string,
  actor?: Actor | null,
) {
  return transaction(async (db) => {
    await lockTree(db, treeId);
    const { rows } = await db.query(
      `SELECT * FROM ${table} WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
      [uuidParam(id), treeId],
    );
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Not found');
    if (!!row.deleted_at === deleted) return null;
    if (table === 'persons' && !deleted) {
      // Their relatives and memories now belong to whoever they were merged into.
      const merged = await db.query(
        `SELECT 1 FROM person_merges WHERE removed_id = $1 AND undone_at IS NULL`,
        [id],
      );
      if (merged.rows.length > 0)
        throw new HttpError(409, 'This person was merged. Undo the merge');
    }
    await db.query(`UPDATE ${table} SET deleted_at = ${deleted ? 'now()' : 'NULL'} WHERE id = $1`, [
      id,
    ]);
    if (table === 'persons') {
      const action = deleted ? 'removed' : 'restored';
      await recordHistory(db, { treeId, userId, personId: id, action, actor });
      await auditFor(context, treeId, deleted ? 'person.delete' : 'person.restore', {
        db,
        actor,
        entityType: 'person',
        entityId: id,
        summary: `${deleted ? 'removed' : 'restored'} ${personLabel(row)}`,
      });
    } else {
      await recordRelationship(db, row, userId, deleted ? 'disconnected' : 'connected', {}, actor);
      await auditFor(context, treeId, deleted ? 'relationship.delete' : 'relationship.restore', {
        db,
        actor,
        entityType: 'relationship',
        entityId: id,
        summary: `${deleted ? 'removed' : 'restored'} a ${row.type} connection`,
      });
    }
    return row;
  });
}

type ImportBody = {
  persons: {
    /** Fill the gaps of this person instead of adding a new one. */
    existing_id?: string;
    first_name?: string;
    last_name?: string;
    gender?: string;
    date_of_birth?: string;
    date_of_death?: string;
    is_deceased?: boolean;
    metadata?: Record<string, unknown>;
    sources?: { title?: string; url?: string; note?: string }[];
  }[];
  /** person_a_id and person_b_id are indexes into `persons`. */
  relationships: {
    person_a_id: number;
    person_b_id: number;
    type: string;
    metadata?: Record<string, unknown>;
  }[];
};

const FILLABLE = ['first_name', 'last_name', 'gender', 'birth_date', 'death_date'] as const;

async function importPeople(
  context: { request: Request },
  treeId: string,
  userId: string,
  body: ImportBody,
  actor?: Actor | null,
) {
  if (!body?.persons?.length) throw new HttpError(400, 'No persons to import');
  const relationships = body.relationships ?? [];
  for (const r of relationships) {
    if (!RELATIONSHIP_TYPES.includes(r.type)) {
      throw new HttpError(400, `Invalid relationship type: ${r.type}`);
    }
    if (!body.persons[r.person_a_id] || !body.persons[r.person_b_id]) {
      throw new HttpError(400, 'A relationship refers to a person that is not in the import');
    }
  }
  const existing = body.persons.flatMap((p) => (p.existing_id ? [p.existing_id] : []));
  await requirePeople(treeId, existing);

  return transaction(async (db) => {
    await lockTree(db, treeId);
    const importId = crypto.randomUUID();
    const ids = body.persons.map((p) => p.existing_id ?? crypto.randomUUID());
    const rows = body.persons.map((p, i) => ({
      id: ids[i],
      first_name: str(p.first_name, 200),
      last_name: str(p.last_name, 200),
      gender: str(p.gender, 20),
      birth_date: str(p.date_of_birth, 60),
      death_date: str(p.date_of_death, 60),
      is_deceased: !!p.is_deceased || !!p.date_of_death,
      metadata: p.metadata ?? {},
    }));

    const added = rows.filter((_, i) => !body.persons[i].existing_id);
    await db.query(
      `INSERT INTO persons (id, organization_id, import_id, created_by, first_name, last_name, gender, birth_date, death_date, is_deceased, metadata)
       SELECT id, $1, $2, $4, first_name, last_name, gender, birth_date, death_date, is_deceased, metadata
       FROM jsonb_to_recordset($3::jsonb) AS t(id uuid, first_name text, last_name text, gender text, birth_date text, death_date text, is_deceased boolean, metadata jsonb)`,
      [treeId, importId, JSON.stringify(added), userId],
    );

    // Custom details that arrived as GEDCOM FACT/TYPE become editable fields on this tree.
    const customKeys = new Set<string>();
    for (const row of rows) {
      for (const [key, value] of Object.entries(row.metadata ?? {})) {
        if (!value || RESERVED_METADATA.has(key)) continue;
        const normalized = fieldKey(key);
        if (normalized) customKeys.add(normalized);
      }
    }
    for (const key of customKeys) {
      await db.query(
        `INSERT INTO tree_fields (organization_id, key, label, position)
         SELECT $1, $2, $3,
           (SELECT COALESCE(max(position), 0) + 1 FROM tree_fields WHERE organization_id = $1)
         WHERE NOT EXISTS (
           SELECT 1 FROM tree_fields WHERE organization_id = $1 AND key = $2
         )
         ON CONFLICT (organization_id, key) DO NOTHING`,
        [treeId, key, fieldLabel(key)],
      );
    }

    const sourceRows = body.persons.flatMap((p, i) =>
      (Array.isArray(p.sources) ? p.sources : []).flatMap((s) => {
        const title = str(s?.title, 300);
        if (!title) return [];
        return [
          {
            id: crypto.randomUUID(),
            person_id: ids[i],
            title,
            url: str(s.url, 1000),
            note: str(s.note, 10_000),
          },
        ];
      }),
    );
    if (sourceRows.length > 0) {
      await db.query(
        `INSERT INTO sources (id, organization_id, person_id, import_id, created_by, title, url, note)
         SELECT id, $1, person_id, $2, $3, title, url, note
         FROM jsonb_to_recordset($4::jsonb) AS t(id uuid, person_id uuid, title text, url text, note text)`,
        [treeId, importId, userId, JSON.stringify(sourceRows)],
      );
    }

    // Remember which fields were empty, so undoing the import can empty them again.
    const filled: { id: string; columns: string[]; keys: string[]; deceased: boolean }[] = [];
    for (const row of rows.filter((_, i) => body.persons[i].existing_id)) {
      const { rows: found } = await db.query(`SELECT * FROM persons WHERE id = $1 FOR UPDATE`, [
        row.id,
      ]);
      const current = found[0];
      // Files keep all given names together, so other names already here are part of theirs.
      const named = !!current.metadata.middle_name;
      const columns = FILLABLE.filter(
        (c) => !current[c] && row[c] && !(c === 'first_name' && named),
      );
      const keys = Object.keys(row.metadata).filter((k) => !current.metadata[k] && row.metadata[k]);
      const deceased = row.is_deceased && !current.is_deceased;
      if (columns.length + keys.length === 0 && !deceased) continue;
      filled.push({ id: row.id, columns, keys, deceased });
      const extra = Object.fromEntries(keys.map((k) => [k, row.metadata[k]]));
      const updated = await db.query(
        `UPDATE persons SET ${columns.map((c, i) => `${c} = $${i + 4}, `).join('')}
         metadata = metadata || $2::jsonb, is_deceased = is_deceased OR $3, updated_at = now() WHERE id = $1 RETURNING *`,
        [row.id, JSON.stringify(extra), deceased, ...columns.map((c) => row[c])],
      );
      await recordHistory(db, {
        treeId,
        userId,
        personId: row.id,
        action: 'edited',
        changes: diffPerson(current, updated.rows[0]),
        ref: importId,
        actor,
      });
    }

    const { rowCount } = await db.query(
      `INSERT INTO relationships (organization_id, import_id, person_a_id, person_b_id, type, metadata)
       SELECT DISTINCT ON (least(a, b), greatest(a, b)) $1, $2::uuid, a, b, type, metadata
       FROM jsonb_to_recordset($3::jsonb) AS t(a uuid, b uuid, type text, metadata jsonb)
       WHERE a <> b AND NOT EXISTS (
         SELECT 1 FROM relationships r WHERE r.organization_id = $1 AND r.deleted_at IS NULL
         AND ((r.person_a_id = a AND r.person_b_id = b) OR (r.person_a_id = b AND r.person_b_id = a)))`,
      [
        treeId,
        importId,
        JSON.stringify(
          relationships.map((r) => ({
            a: ids[r.person_a_id],
            b: ids[r.person_b_id],
            type: r.type,
            metadata: r.metadata ?? {},
          })),
        ),
      ],
    );
    await db.query(`INSERT INTO imports (id, organization_id, filled) VALUES ($1, $2, $3)`, [
      importId,
      treeId,
      JSON.stringify(filled),
    ]);
    const result = {
      success: true,
      import_id: importId,
      person_count: added.length,
      merged_count: existing.length,
      relationship_count: rowCount ?? 0,
    };
    await auditFor(context, treeId, 'import.create', {
      db,
      actor,
      entityType: 'import',
      entityId: importId,
      summary: `imported ${result.person_count} ${result.person_count === 1 ? 'person' : 'people'}`,
      changes: {},
      metadata: {
        import_id: importId,
        person_count: result.person_count,
        merged_count: result.merged_count,
        relationship_count: result.relationship_count,
      },
    });
    return result;
  });
}

async function undoImport(
  context: { request: Request },
  treeId: string,
  importId: string,
  actor?: Actor | null,
) {
  await transaction(async (db) => {
    await lockTree(db, treeId);
    const { rows } = await db.query(
      `DELETE FROM imports WHERE id = $1 AND organization_id = $2 RETURNING filled`,
      [importId, treeId],
    );
    if (rows.length === 0) throw new HttpError(404, 'Import not found or already undone');
    for (const table of ['persons', 'relationships']) {
      await db.query(
        `UPDATE ${table} SET deleted_at = now() WHERE import_id = $1 AND organization_id = $2 AND deleted_at IS NULL`,
        [importId, treeId],
      );
    }
    await db.query(`DELETE FROM sources WHERE import_id = $1 AND organization_id = $2`, [
      importId,
      treeId,
    ]);
    await db.query(`DELETE FROM person_history WHERE ref = $1 AND organization_id = $2`, [
      importId,
      treeId,
    ]);
    for (const f of rows[0].filled) {
      const columns = FILLABLE.filter((c) => f.columns.includes(c));
      await db.query(
        `UPDATE persons SET ${columns.map((c) => `${c} = '', `).join('')}
         metadata = metadata - $2::text[], is_deceased = is_deceased AND NOT $3, updated_at = now() WHERE id = $1`,
        [f.id, f.keys, f.deceased],
      );
    }
    await auditFor(context, treeId, 'import.undo', {
      db,
      actor,
      entityType: 'import',
      entityId: importId,
      summary: 'undid an import',
      metadata: { import_id: importId },
    });
  });
}

export const singletonPersonRoutes = new Elysia({ prefix: '/api/persons' }).get(
  '/:personId',
  async (context) => {
    const { rows } = await pool.query(
      `SELECT * FROM persons WHERE id = $1 AND deleted_at IS NULL`,
      [uuidParam(context.params.personId)],
    );
    if (rows.length === 0) throw new HttpError(404, 'Person not found');
    await requireTree(context, rows[0].organization_id, 'read');
    return toPerson(rows[0]);
  },
);
