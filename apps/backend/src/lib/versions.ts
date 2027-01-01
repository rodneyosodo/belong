import { HttpError } from './access';
import { pool, transaction } from './db';
import type { Db } from './history';

type Row = Record<string, any>;

const rows = async (db: Db, sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows as Row[];

const has = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Everything needed to rebuild a tree's content at this moment. Media bytes stay in place. */
export async function captureTreeSnapshot(treeId: string, db: Db) {
  // One statement reads every table from the same database snapshot, so links can never
  // reference a parent row that another concurrent transaction removed between queries.
  const captured = await db.query(
    `WITH tree AS (
       SELECT name, description, "coverImage" AS cover_image, "isPublic" AS is_public
       FROM organization WHERE id = $1
     ),
     persons_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, first_name, last_name, gender, birth_date, death_date, bio, avatar_url,
                is_deceased, metadata, created_by, import_id, created_at, updated_at, deleted_at
         FROM persons WHERE organization_id = $1
       ) p
     ),
     relationships_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at, r.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, person_a_id, person_b_id, type, metadata, import_id, created_at, deleted_at
         FROM relationships WHERE organization_id = $1
       ) r
     ),
     memories_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.created_at, m.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, type, title, date, body, pinned, created_by, created_at, updated_at
         FROM memories WHERE organization_id = $1
       ) m
     ),
     memory_people_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(mp) ORDER BY mp.memory_id, mp.person_id), '[]'::jsonb) AS data
       FROM (
         SELECT mp.memory_id, mp.person_id FROM memory_people mp
         JOIN memories m ON m.id = mp.memory_id
         WHERE m.organization_id = $1
       ) mp
     ),
     places_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, name, address, notes, created_by, created_at
         FROM places WHERE organization_id = $1
       ) p
     ),
     residences_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) AS data
       FROM (
         SELECT r.id, r.place_id, r.person_id, r.from_date, r.to_date FROM residences r
         JOIN places p ON p.id = r.place_id
         WHERE p.organization_id = $1
       ) r
     ),
     media_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.created_at, m.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, person_id, memory_id, name, mime, size, storage_key, created_by,
                created_at, deleted_at
         FROM media WHERE organization_id = $1
       ) m
     ),
     tree_fields_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(f) ORDER BY f.position, f.created_at, f.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, key, label, hint, position, created_at
         FROM tree_fields WHERE organization_id = $1
       ) f
     ),
     sources_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.created_at, s.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, person_id, title, url, note, import_id, created_by, created_at
         FROM sources WHERE organization_id = $1
       ) s
     ),
     tree_layouts_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.layout_mode), '[]'::jsonb) AS data
       FROM (
         SELECT layout_mode, node_positions, updated_at
         FROM tree_layouts WHERE organization_id = $1
       ) l
     ),
     imports_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, filled, created_at FROM imports WHERE organization_id = $1
       ) i
     ),
     person_merges_json AS (
       SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.created_at, m.id), '[]'::jsonb) AS data
       FROM (
         SELECT id, kept_id, removed_id, created_by, undo, undone_at, created_at
         FROM person_merges WHERE organization_id = $1
       ) m
     )
     SELECT jsonb_build_object(
       'format', 'belong-tree-snapshot',
       'version', 1,
       'captured_at', to_jsonb(clock_timestamp()),
       'tree', (SELECT to_jsonb(t) FROM tree t),
       'combined', jsonb_build_object(
         'is_combined', EXISTS (SELECT 1 FROM combined_trees WHERE organization_id = $1),
         'sources', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'source_tree_id', source_tree_id, 'position', position
           ) ORDER BY position, created_at)
           FROM combined_tree_sources WHERE organization_id = $1
         ), '[]'::jsonb),
         'matches', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'person_a_id', person_a_id, 'person_b_id', person_b_id, 'relation', relation,
             'created_by', created_by, 'created_at', created_at
           ) ORDER BY created_at, person_a_id, person_b_id)
           FROM combined_person_matches WHERE organization_id = $1
         ), '[]'::jsonb)
       ),
       'persons', (SELECT data FROM persons_json),
       'relationships', (SELECT data FROM relationships_json),
       'memories', (SELECT data FROM memories_json),
       'memory_people', (SELECT data FROM memory_people_json),
       'places', (SELECT data FROM places_json),
       'residences', (SELECT data FROM residences_json),
       'media', (SELECT data FROM media_json),
       'tree_fields', (SELECT data FROM tree_fields_json),
       'sources', (SELECT data FROM sources_json),
       'tree_layouts', (SELECT data FROM tree_layouts_json),
       'imports', (SELECT data FROM imports_json),
       'person_merges', (SELECT data FROM person_merges_json)
     ) AS snapshot`,
    [treeId],
  );
  const snapshot = captured.rows[0]?.snapshot;
  if (!snapshot?.tree) throw new HttpError(404, 'Tree not found');
  return snapshot;
}

const existingUserIds = async (db: Db, values: unknown[]) => {
  const ids = [...new Set(values.filter(has))];
  if (ids.length === 0) return new Set<string>();
  const found = await rows(db, `SELECT id FROM "user" WHERE id = ANY($1)`, [ids]);
  return new Set(found.map((row) => row.id as string));
};

const userId = (set: Set<string>, value: unknown) => (has(value) && set.has(value) ? value : null);

/** Replaces a tree's content with a snapshot. Audit and revision history are untouched. */
export async function restoreTreeSnapshot(
  treeId: string,
  raw: unknown,
  db: Db,
  options: { preserveOwnerSettings?: boolean } = {},
) {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Revision snapshot is damaged');
  const snapshot = raw as Record<string, any>;
  if (snapshot.format !== 'belong-tree-snapshot' || snapshot.version !== 1) {
    throw new HttpError(400, 'Revision snapshot is damaged');
  }
  const [current] = await rows(
    db,
    `SELECT name, description, "coverImage" AS cover_image, "isPublic" AS is_public
     FROM organization WHERE id = $1`,
    [treeId],
  );
  if (!current) throw new HttpError(404, 'Tree not found');
  const wasPublic = !!current.is_public;

  const users = await existingUserIds(db, [
    ...(snapshot.persons ?? []).map((p: Row) => p.created_by),
    ...(snapshot.memories ?? []).map((m: Row) => m.created_by),
    ...(snapshot.places ?? []).map((p: Row) => p.created_by),
    ...(snapshot.media ?? []).map((m: Row) => m.created_by),
    ...(snapshot.sources ?? []).map((s: Row) => s.created_by),
    ...(snapshot.combined?.matches ?? []).map((m: Row) => m.created_by),
    ...(snapshot.person_merges ?? []).map((m: Row) => m.created_by),
  ]);

  const combined = snapshot.combined ?? {};
  const combinedSourceIds: string[] = (combined.sources ?? [])
    .map((s: Row) => s.source_tree_id)
    .filter(has);
  const tree = snapshot.tree ?? {};
  const preserve = options.preserveOwnerSettings === true;

  if (!preserve && tree.is_public && combined.is_combined && combinedSourceIds.length > 0) {
    const privateSources = await rows(
      db,
      `SELECT name FROM organization WHERE id = ANY($1) AND NOT "isPublic" ORDER BY name`,
      [combinedSourceIds],
    );
    if (privateSources.length > 0) {
      throw new HttpError(
        400,
        `Make every source tree public first (${privateSources
          .map((r) => r.name as string)
          .join(', ')}), or restore this combined tree as private`,
      );
    }
  }

  let cover = typeof tree.cover_image === 'string' ? tree.cover_image : '';
  const imageId = /^\/api\/images\/([0-9a-f-]{36})$/i.exec(cover)?.[1];
  if (imageId) {
    const found = await rows(db, `SELECT 1 FROM images WHERE id = $1`, [imageId]);
    if (found.length === 0) cover = current.cover_image ?? '';
  }
  const nextName = preserve
    ? (current.name as string)
    : typeof tree.name === 'string' && tree.name.trim()
      ? tree.name
      : 'Family tree';
  const nextDescription = preserve
    ? (current.description ?? '')
    : typeof tree.description === 'string'
      ? tree.description
      : '';
  const nextCover = preserve ? (current.cover_image ?? '') : cover;
  const nextPublic = preserve ? wasPublic : !!tree.is_public;
  await db.query(
    `UPDATE organization
     SET name = $2, description = $3, "coverImage" = $4, "isPublic" = $5
     WHERE id = $1`,
    [treeId, nextName, nextDescription, nextCover, nextPublic],
  );

  // Combined configuration is cheap to replace first (its matches point into source trees).
  await db.query(`DELETE FROM combined_person_matches WHERE organization_id = $1`, [treeId]);
  await db.query(`DELETE FROM combined_tree_sources WHERE organization_id = $1`, [treeId]);
  await db.query(`DELETE FROM combined_trees WHERE organization_id = $1`, [treeId]);
  if (combined.is_combined) {
    await db.query(`INSERT INTO combined_trees (organization_id) VALUES ($1)`, [treeId]);
    const existingTrees = new Set(
      (await rows(db, `SELECT id FROM organization WHERE id = ANY($1)`, [combinedSourceIds])).map(
        (r) => r.id as string,
      ),
    );
    for (const source of combined.sources ?? []) {
      if (!has(source.source_tree_id) || !existingTrees.has(source.source_tree_id)) continue;
      await db.query(
        `INSERT INTO combined_tree_sources (organization_id, source_tree_id, position)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [treeId, source.source_tree_id, source.position ?? 0],
      );
    }
    const matchPeople = new Set(
      (
        await rows(db, `SELECT id FROM persons WHERE id = ANY($1)`, [
          [
            ...new Set(
              (combined.matches ?? []).flatMap((m: Row) => [m.person_a_id, m.person_b_id]),
            ),
          ],
        ])
      ).map((r) => r.id as string),
    );
    for (const match of combined.matches ?? []) {
      if (!matchPeople.has(match.person_a_id) || !matchPeople.has(match.person_b_id)) continue;
      await db.query(
        `INSERT INTO combined_person_matches (
           organization_id, person_a_id, person_b_id, relation, created_by, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (organization_id, person_a_id, person_b_id)
         DO UPDATE SET relation = EXCLUDED.relation`,
        [
          treeId,
          match.person_a_id,
          match.person_b_id,
          match.relation,
          userId(users, match.created_by),
          match.created_at ?? new Date(),
        ],
      );
    }
  }

  // People are upserted and people added later are soft-deleted so history and media survive.
  const personIds = (snapshot.persons ?? []).map((p: Row) => p.id).filter(has);
  for (const p of snapshot.persons ?? []) {
    await db.query(
      `INSERT INTO persons (
         id, organization_id, first_name, last_name, gender, birth_date, death_date, bio,
         avatar_url, is_deceased, metadata, created_by, import_id, created_at, updated_at, deleted_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET
         organization_id = EXCLUDED.organization_id,
         first_name = EXCLUDED.first_name,
         last_name = EXCLUDED.last_name,
         gender = EXCLUDED.gender,
         birth_date = EXCLUDED.birth_date,
         death_date = EXCLUDED.death_date,
         bio = EXCLUDED.bio,
         avatar_url = EXCLUDED.avatar_url,
         is_deceased = EXCLUDED.is_deceased,
         metadata = EXCLUDED.metadata,
         created_by = EXCLUDED.created_by,
         import_id = EXCLUDED.import_id,
         created_at = EXCLUDED.created_at,
         updated_at = EXCLUDED.updated_at,
         deleted_at = EXCLUDED.deleted_at`,
      [
        p.id,
        treeId,
        p.first_name ?? '',
        p.last_name ?? '',
        p.gender ?? '',
        p.birth_date ?? '',
        p.death_date ?? '',
        p.bio ?? '',
        p.avatar_url ?? '',
        !!p.is_deceased,
        JSON.stringify(p.metadata ?? {}),
        userId(users, p.created_by),
        p.import_id ?? null,
        p.created_at ?? new Date(),
        p.updated_at ?? new Date(),
        p.deleted_at ?? null,
      ],
    );
  }
  await db.query(
    `UPDATE persons SET deleted_at = now()
     WHERE organization_id = $1 AND deleted_at IS NULL
       AND NOT (id = ANY($2::uuid[]))`,
    [treeId, personIds],
  );

  const relationshipIds = (snapshot.relationships ?? []).map((r: Row) => r.id).filter(has);
  for (const rel of snapshot.relationships ?? []) {
    await db.query(
      `INSERT INTO relationships (
         id, organization_id, person_a_id, person_b_id, type, metadata, import_id,
         created_at, deleted_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET
         organization_id = EXCLUDED.organization_id,
         person_a_id = EXCLUDED.person_a_id,
         person_b_id = EXCLUDED.person_b_id,
         type = EXCLUDED.type,
         metadata = EXCLUDED.metadata,
         import_id = EXCLUDED.import_id,
         created_at = EXCLUDED.created_at,
         deleted_at = EXCLUDED.deleted_at`,
      [
        rel.id,
        treeId,
        rel.person_a_id,
        rel.person_b_id,
        rel.type,
        JSON.stringify(rel.metadata ?? {}),
        rel.import_id ?? null,
        rel.created_at ?? new Date(),
        rel.deleted_at ?? null,
      ],
    );
  }
  await db.query(
    `UPDATE relationships SET deleted_at = now()
     WHERE organization_id = $1 AND deleted_at IS NULL
       AND NOT (id = ANY($2::uuid[]))`,
    [treeId, relationshipIds],
  );

  if (Array.isArray(snapshot.person_merges)) {
    await db.query(`DELETE FROM person_merges WHERE organization_id = $1`, [treeId]);
    for (const merge of snapshot.person_merges) {
      await db.query(
        `INSERT INTO person_merges (
           id, organization_id, kept_id, removed_id, created_by, undo, undone_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          merge.id,
          treeId,
          merge.kept_id,
          merge.removed_id,
          userId(users, merge.created_by),
          JSON.stringify(merge.undo ?? {}),
          merge.undone_at ?? null,
          merge.created_at ?? new Date(),
        ],
      );
    }
  }

  await db.query(`DELETE FROM tree_fields WHERE organization_id = $1`, [treeId]);
  for (const field of snapshot.tree_fields ?? []) {
    await db.query(
      `INSERT INTO tree_fields (id, organization_id, key, label, hint, position, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        field.id,
        treeId,
        field.key,
        field.label,
        field.hint ?? '',
        field.position ?? 0,
        field.created_at ?? new Date(),
      ],
    );
  }

  // Memories, places and sources have no tombstones; replace them from the snapshot.
  await db.query(`DELETE FROM memories WHERE organization_id = $1`, [treeId]);
  for (const memory of snapshot.memories ?? []) {
    await db.query(
      `INSERT INTO memories (
         id, organization_id, type, title, date, body, pinned, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        memory.id,
        treeId,
        memory.type ?? 'custom',
        memory.title ?? '',
        memory.date ?? '',
        memory.body ?? '',
        !!memory.pinned,
        userId(users, memory.created_by),
        memory.created_at ?? new Date(),
        memory.updated_at ?? new Date(),
      ],
    );
  }
  for (const link of snapshot.memory_people ?? []) {
    await db.query(
      `INSERT INTO memory_people (memory_id, person_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [link.memory_id, link.person_id],
    );
  }

  await db.query(`DELETE FROM places WHERE organization_id = $1`, [treeId]);
  for (const place of snapshot.places ?? []) {
    await db.query(
      `INSERT INTO places (id, organization_id, name, address, notes, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        place.id,
        treeId,
        place.name ?? '',
        place.address ?? '',
        place.notes ?? '',
        userId(users, place.created_by),
        place.created_at ?? new Date(),
      ],
    );
  }
  for (const residence of snapshot.residences ?? []) {
    await db.query(
      `INSERT INTO residences (id, place_id, person_id, from_date, to_date)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        residence.id,
        residence.place_id,
        residence.person_id,
        residence.from_date ?? '',
        residence.to_date ?? '',
      ],
    );
  }

  await db.query(`DELETE FROM sources WHERE organization_id = $1`, [treeId]);
  for (const source of snapshot.sources ?? []) {
    await db.query(
      `INSERT INTO sources (
         id, organization_id, person_id, title, url, note, import_id, created_by, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        source.id,
        treeId,
        source.person_id,
        source.title ?? '',
        source.url ?? '',
        source.note ?? '',
        source.import_id ?? null,
        userId(users, source.created_by),
        source.created_at ?? new Date(),
      ],
    );
  }

  // Media rows are never hard-deleted; soft-delete newer ones and restore old metadata.
  const mediaIds = (snapshot.media ?? []).map((m: Row) => m.id).filter(has);
  await db.query(
    `UPDATE media SET deleted_at = COALESCE(deleted_at, now())
     WHERE organization_id = $1 AND NOT (id = ANY($2::uuid[]))`,
    [treeId, mediaIds],
  );
  for (const media of snapshot.media ?? []) {
    await db.query(
      `UPDATE media SET
         person_id = $3, memory_id = $4, name = $5, mime = $6, size = $7,
         created_by = $8, created_at = $9, deleted_at = $10
       WHERE id = $1 AND organization_id = $2`,
      [
        media.id,
        treeId,
        media.person_id ?? null,
        media.memory_id ?? null,
        media.name ?? '',
        media.mime ?? 'application/octet-stream',
        media.size ?? 0,
        userId(users, media.created_by),
        media.created_at ?? new Date(),
        media.deleted_at ?? null,
      ],
    );
  }

  await db.query(`DELETE FROM imports WHERE organization_id = $1`, [treeId]);
  for (const entry of snapshot.imports ?? []) {
    await db.query(
      `INSERT INTO imports (id, organization_id, filled, created_at) VALUES ($1, $2, $3, $4)`,
      [entry.id, treeId, JSON.stringify(entry.filled ?? []), entry.created_at ?? new Date()],
    );
  }

  await db.query(`DELETE FROM tree_layouts WHERE organization_id = $1`, [treeId]);
  for (const layout of snapshot.tree_layouts ?? []) {
    await db.query(
      `INSERT INTO tree_layouts (organization_id, layout_mode, node_positions, updated_at)
       VALUES ($1, $2, $3, $4)`,
      [
        treeId,
        layout.layout_mode,
        JSON.stringify(layout.node_positions ?? {}),
        layout.updated_at ?? new Date(),
      ],
    );
  }
  return { wasPublic, isPublic: nextPublic };
}

/** Visible counts shown in history summaries; tombstones stay in the snapshot for restore. */
export function snapshotCounts(snapshot: Record<string, any>) {
  const persons = Array.isArray(snapshot.persons) ? snapshot.persons : [];
  const activePeople = new Set(
    persons.filter((p: Row) => !p.deleted_at).map((p: Row) => p.id as string),
  );
  const relationships = Array.isArray(snapshot.relationships) ? snapshot.relationships : [];
  const media = Array.isArray(snapshot.media) ? snapshot.media : [];
  return {
    person_count: activePeople.size,
    relationship_count: relationships.filter(
      (r: Row) =>
        !r.deleted_at && activePeople.has(r.person_a_id) && activePeople.has(r.person_b_id),
    ).length,
    memory_count: Array.isArray(snapshot.memories) ? snapshot.memories.length : 0,
    media_count: media.filter((m: Row) => !m.deleted_at).length,
  };
}

/**
 * Existing trees have no snapshot history from before this feature existed. Save one
 * starting point per tree so the first future change can still be rolled back.
 */
export async function ensureBaselineRevisions() {
  const organizations = await pool.query(
    `SELECT o.id FROM organization o
     WHERE NOT EXISTS (SELECT 1 FROM tree_revisions r WHERE r.organization_id = o.id)`,
  );
  for (const { id } of organizations.rows as { id: string }[]) {
    await transaction(async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [id]);
      const existing = await db.query(
        `SELECT 1 FROM tree_revisions WHERE organization_id = $1 LIMIT 1`,
        [id],
      );
      if (existing.rows.length > 0) return;
      const snapshot = await captureTreeSnapshot(id, db);
      const counts = snapshotCounts(snapshot as Record<string, any>);
      await db.query(
        `INSERT INTO tree_revisions (
           organization_id, revision, action, summary, created_by, actor_name, client,
           snapshot, person_count, relationship_count, memory_count, media_count
         ) VALUES ($1, 1, 'tree.baseline', 'saved the starting point of the tree',
           NULL, 'System', 'system', $2, $3, $4, $5, $6)`,
        [
          id,
          JSON.stringify(snapshot),
          counts.person_count,
          counts.relationship_count,
          counts.memory_count,
          counts.media_count,
        ],
      );
    });
  }
}
