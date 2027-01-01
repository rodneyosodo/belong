import { HttpError, readableTreeIds } from './access';
import { resolveMatches, type MatchPerson, type MatchRule } from './combined-match';
import { pool } from './db';
import type { Db } from './history';

type Ctx = { request: Request };

export type CombinedSource = {
  id: string;
  name: string;
  is_public: boolean;
  position: number;
};

export type TreeSourceDetail = {
  id: string;
  name: string;
  available: boolean;
  person_count: number;
};

export async function isCombinedTree(treeId: string, db: Db = pool) {
  const { rows } = await db.query(
    `SELECT 1 FROM combined_trees WHERE organization_id = $1 LIMIT 1`,
    [treeId],
  );
  return rows.length > 0;
}

export async function combinedSources(treeId: string, db: Db = pool): Promise<CombinedSource[]> {
  const { rows } = await db.query(
    `SELECT s.source_tree_id AS id, s.position, o.name, o."isPublic" AS is_public
     FROM combined_tree_sources s JOIN organization o ON o.id = s.source_tree_id
     WHERE s.organization_id = $1
     ORDER BY s.position, s.created_at`,
    [treeId],
  );
  return rows;
}

export async function combinedSourceIds(treeId: string, db: Db = pool) {
  return (await combinedSources(treeId, db)).map((s) => s.id);
}

/**
 * Serializes visibility changes and source replacement so a combined tree can never be
 * published with private sources, and making a source private also privatizes dependants.
 */
export async function withVisibilityLock<T>(fn: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(6448492, 1)`);
    return await fn();
  } finally {
    await client.query(`SELECT pg_advisory_unlock(6448492, 1)`).catch(() => {});
    client.release();
  }
}

export async function assertCombinedCanPublish(treeId: string, detailed = true, db: Db = pool) {
  const { rows } = await db.query(
    `SELECT o.name FROM combined_tree_sources s
     JOIN organization o ON o.id = s.source_tree_id
     WHERE s.organization_id = $1 AND NOT o."isPublic"
     ORDER BY s.position, s.created_at`,
    [treeId],
  );
  if (rows.length === 0) return;
  throw new HttpError(
    400,
    detailed
      ? `Make every source tree public first (${rows.map((r: { name: string }) => r.name).join(', ')}), or keep this combined tree private`
      : 'Make every source tree public first, or keep this combined tree private',
  );
}

export async function assertSourcesPublic(sourceIds: string[], db: Db = pool) {
  const { rows } = await db.query(
    `SELECT o.name FROM organization o
     WHERE o.id = ANY($1) AND NOT o."isPublic"
     ORDER BY o.name`,
    [sourceIds],
  );
  if (rows.length > 0) {
    throw new HttpError(
      400,
      `Public combined trees can only use public source trees (${rows.map((r: { name: string }) => r.name).join(', ')})`,
    );
  }
}

/** Makes every public combined tree that uses this source private. */
export async function privatizeDependentCombinedTrees(sourceTreeId: string, db: Db = pool) {
  await db.query(
    `UPDATE organization SET "isPublic" = false
     WHERE "isPublic" = true AND id IN (
       SELECT organization_id FROM combined_tree_sources WHERE source_tree_id = $1
     )`,
    [sourceTreeId],
  );
}

/** Source trees with whether the current caller can read them and how many people they have. */
export async function treeSourceDetails(
  context: Ctx,
  treeId: string,
  role?: string | null,
): Promise<TreeSourceDetail[]> {
  const sources = await combinedSources(treeId);
  if (sources.length === 0) return [];
  const ids = sources.map((s) => s.id);
  const readable = await readableTreeIds(context, ids);
  const readableIds = ids.filter((id) => readable.has(id));
  const counts =
    readableIds.length === 0
      ? { rows: [] as { organization_id: string; n: number }[] }
      : await pool.query(
          `SELECT organization_id, count(*)::int AS n FROM persons
           WHERE organization_id = ANY($1) AND deleted_at IS NULL GROUP BY organization_id`,
          [readableIds],
        );
  const byTree = new Map<string, number>(
    counts.rows.map((r: { organization_id: string; n: number }) => [r.organization_id, r.n]),
  );
  const isOwner = role === 'owner';
  return sources.map((s) => {
    const available = readable.has(s.id);
    return {
      id: s.id,
      name: available || isOwner ? s.name : 'Unavailable source',
      available,
      person_count: available ? (byTree.get(s.id) ?? 0) : 0,
    };
  });
}

/** Checks that every id is a separate, readable, non-combined tree. */
export async function validateCombinedSourceIds(
  context: Ctx,
  raw: unknown,
  selfId?: string,
): Promise<string[]> {
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string' || !id.trim())) {
    throw new HttpError(400, 'Choose at least two trees to combine');
  }
  const ids = [...new Set(raw.map((id) => (id as string).trim()))];
  if (ids.length < 2) throw new HttpError(400, 'Choose at least two trees to combine');
  if (selfId && ids.includes(selfId)) {
    throw new HttpError(400, 'A combined tree cannot include itself');
  }

  const [readable, found] = await Promise.all([
    readableTreeIds(context, ids),
    pool.query(
      `SELECT o.id, EXISTS (
         SELECT 1 FROM combined_trees c WHERE c.organization_id = o.id
       ) AS is_combined
       FROM organization o WHERE o.id = ANY($1)`,
      [ids],
    ),
  ]);
  if (found.rows.length !== ids.length || ids.some((id) => !readable.has(id))) {
    throw new HttpError(400, 'You can only combine trees you can open');
  }
  if (found.rows.some((r: { is_combined: boolean }) => r.is_combined)) {
    throw new HttpError(400, 'A combined tree cannot be used as a source tree');
  }
  return ids;
}

export async function replaceCombinedSources(treeId: string, ids: string[], db: Db = pool) {
  await db.query(`DELETE FROM combined_tree_sources WHERE organization_id = $1`, [treeId]);
  for (const [position, sourceId] of ids.entries()) {
    await db.query(
      `INSERT INTO combined_tree_sources (organization_id, source_tree_id, position)
       VALUES ($1, $2, $3)`,
      [treeId, sourceId, position],
    );
  }
}

export async function markCombinedTree(treeId: string, ids: string[], db: Db = pool) {
  await db.query(`INSERT INTO combined_trees (organization_id) VALUES ($1)`, [treeId]);
  await replaceCombinedSources(treeId, ids, db);
}

const LINEAGE_KEY: Record<string, string> = {
  parent: 'parent',
  child: 'parent',
  adopted: 'adopted',
  'adopted-parent': 'adopted',
  'step-parent': 'step',
  'step-child': 'step',
};
const UNORDERED = new Set(['spouse', 'sibling', 'half-sibling']);

function relationshipKey(a: string, b: string, type: string) {
  const kind = LINEAGE_KEY[type] ?? type;
  if (!UNORDERED.has(type)) return `${a}|${b}|${kind}`;
  const [left, right] = a < b ? [a, b] : [b, a];
  return `${left}|${right}|${kind}`;
}

/** Builds the live, merged view of a combined tree from all source trees the caller can read. */
export async function aggregateCombined(context: Ctx, treeId: string) {
  const sourceTrees = await combinedSources(treeId);
  const readable = await readableTreeIds(
    context,
    sourceTrees.map((s) => s.id),
  );
  const accessible = sourceTrees.filter((s) => readable.has(s.id));
  const ids = accessible.map((s) => s.id);
  const names = new Map(accessible.map((s) => [s.id, s.name]));
  const empty = {
    persons: [],
    relationships: [],
    memories: [],
    places: [],
    media: [],
    fields: [],
    sources: [],
    layout: { layout_mode: 'TB', node_positions: {}, layouts: {} },
  };
  if (ids.length === 0) return empty;

  const [
    personResult,
    relResult,
    memoryResult,
    placeResult,
    mediaResult,
    fieldResult,
    sourceResult,
    matchResult,
  ] = await Promise.all([
    pool.query(
      `SELECT * FROM persons WHERE organization_id = ANY($1) AND deleted_at IS NULL
         ORDER BY array_position($1::text[], organization_id), created_at, id`,
      [ids],
    ),
    pool.query(
      `SELECT r.* FROM relationships r
         JOIN persons a ON a.id = r.person_a_id AND a.deleted_at IS NULL
         JOIN persons b ON b.id = r.person_b_id AND b.deleted_at IS NULL
         WHERE r.organization_id = ANY($1) AND r.deleted_at IS NULL
         ORDER BY array_position($1::text[], r.organization_id), r.created_at, r.id`,
      [ids],
    ),
    pool.query(
      `SELECT m.id, m.organization_id AS tree_id, m.type, m.title, m.date, m.body, m.pinned,
           m.created_at, m.updated_at, u.name AS author,
           ARRAY(
             SELECT mp.person_id FROM memory_people mp
             JOIN persons p ON p.id = mp.person_id AND p.deleted_at IS NULL
             WHERE mp.memory_id = m.id ORDER BY p.created_at
           ) AS person_ids
         FROM memories m LEFT JOIN "user" u ON u.id = m.created_by
         WHERE m.organization_id = ANY($1)
         ORDER BY array_position($1::text[], m.organization_id), m.created_at`,
      [ids],
    ),
    pool.query(
      `SELECT p.id, p.organization_id AS tree_id, p.name, p.address, p.notes, p.created_at,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'person_id', r.person_id, 'from_date', r.from_date, 'to_date', r.to_date
             ) ORDER BY r.from_date)
             FROM residences r JOIN persons x ON x.id = r.person_id AND x.deleted_at IS NULL
             WHERE r.place_id = p.id
           ), '[]') AS residences
         FROM places p WHERE p.organization_id = ANY($1)
         ORDER BY array_position($1::text[], p.organization_id), p.created_at`,
      [ids],
    ),
    pool.query(
      `SELECT id, organization_id AS tree_id, person_id, memory_id, name, mime, size, created_at
         FROM media WHERE organization_id = ANY($1) AND deleted_at IS NULL
         ORDER BY array_position($1::text[], organization_id), created_at`,
      [ids],
    ),
    pool.query(
      `SELECT * FROM tree_fields WHERE organization_id = ANY($1)
         ORDER BY array_position($1::text[], organization_id), position, created_at, id`,
      [ids],
    ),
    pool.query(
      `SELECT s.* FROM sources s JOIN persons p ON p.id = s.person_id AND p.deleted_at IS NULL
         WHERE s.organization_id = ANY($1)
         ORDER BY array_position($1::text[], s.organization_id), s.created_at, s.id`,
      [ids],
    ),
    pool.query(
      `SELECT person_a_id, person_b_id, relation FROM combined_person_matches
         WHERE organization_id = $1`,
      [treeId],
    ),
  ]);

  // Custom fields are per tree. Keep one field when the definitions agree; give conflicting
  // definitions their own key and remap people's metadata so values keep the right label.
  const reservedKeys = new Set<string>(fieldResult.rows.map((f: any) => f.key));
  const usedKeys = new Set<string>();
  const fieldByDefinition = new Map<string, string>();
  const fieldKeyByTree = new Map<string, Map<string, string>>();
  const fields: any[] = [];
  for (const f of fieldResult.rows) {
    let treeMap = fieldKeyByTree.get(f.organization_id);
    if (!treeMap) {
      treeMap = new Map();
      fieldKeyByTree.set(f.organization_id, treeMap);
    }
    const definition = `${f.key}\u0000${f.label}\u0000${f.hint}`;
    const collapsed = fieldByDefinition.get(definition);
    if (collapsed) {
      treeMap.set(f.key, collapsed);
      continue;
    }
    let targetKey = f.key;
    if (usedKeys.has(targetKey)) {
      const base = f.key.slice(0, 35);
      let n = 2;
      while (reservedKeys.has(`${base}_${n}`) || usedKeys.has(`${base}_${n}`)) n++;
      targetKey = `${base}_${n}`;
      reservedKeys.add(targetKey);
    }
    usedKeys.add(targetKey);
    fieldByDefinition.set(definition, targetKey);
    treeMap.set(f.key, targetKey);
    fields.push({
      id: f.id,
      tree_id: f.organization_id,
      key: targetKey,
      label: f.label,
      hint: f.hint,
      position: fields.length,
      created_at: f.created_at,
    });
  }

  const rawPersons = personResult.rows.map((r: any) => {
    const keyMap = fieldKeyByTree.get(r.organization_id);
    let metadata: Record<string, unknown> = { ...r.metadata };
    if (keyMap) {
      const remapped: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(metadata)) {
        const target = keyMap.get(key) ?? key;
        if (!(target in remapped) || remapped[target] === '' || remapped[target] == null) {
          remapped[target] = value;
        }
      }
      metadata = remapped;
    }
    return {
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
      metadata,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });
  const canonical = resolveMatches(rawPersons as MatchPerson[], matchResult.rows as MatchRule[]);

  const grouped = new Map<string, typeof rawPersons>();
  for (const person of rawPersons) {
    const id = canonical.get(person.id) ?? person.id;
    const group = grouped.get(id);
    if (group) group.push(person);
    else grouped.set(id, [person]);
  }

  const persons = [...grouped].map(([id, group]) => {
    const base = { ...group[0] };
    const metadata: Record<string, unknown> = { ...base.metadata };
    let created_at = base.created_at;
    let updated_at = base.updated_at;
    for (const other of group.slice(1)) {
      for (const key of [
        'first_name',
        'last_name',
        'gender',
        'date_of_birth',
        'date_of_death',
        'bio',
        'avatar_url',
      ] as const) {
        if (!base[key] && other[key]) base[key] = other[key];
      }
      if (!base.is_deceased && other.is_deceased) base.is_deceased = true;
      for (const [key, value] of Object.entries(other.metadata ?? {})) {
        if (value === undefined || value === null || value === '') continue;
        const current = metadata[key];
        if (current === undefined || current === null || current === '') metadata[key] = value;
      }
      if (new Date(other.created_at) < new Date(created_at)) created_at = other.created_at;
      if (new Date(other.updated_at) > new Date(updated_at)) updated_at = other.updated_at;
    }
    if (typeof metadata.owner_id === 'string') {
      metadata.owner_id = canonical.get(metadata.owner_id) ?? metadata.owner_id;
    }
    return {
      ...base,
      id,
      metadata,
      created_at,
      updated_at,
      origins: group.map((p) => ({
        tree_id: p.tree_id,
        tree_name: names.get(p.tree_id) ?? '',
        person_id: p.id,
      })),
    };
  });

  const seenRelationships = new Set<string>();
  const relationships = [];
  for (const r of relResult.rows) {
    const a = canonical.get(r.person_a_id) ?? r.person_a_id;
    const b = canonical.get(r.person_b_id) ?? r.person_b_id;
    if (a === b) continue;
    const key = relationshipKey(a, b, r.type);
    if (seenRelationships.has(key)) continue;
    seenRelationships.add(key);
    relationships.push({
      id: r.id,
      tree_id: r.organization_id,
      person_a_id: a,
      person_b_id: b,
      type: r.type,
      metadata: r.metadata ?? {},
      created_at: r.created_at,
    });
  }

  const remap = (id: string) => canonical.get(id) ?? id;
  const memories = memoryResult.rows.map((m: any) => ({
    ...m,
    person_ids: [...new Set<string>((m.person_ids ?? []).map(remap))],
  }));

  const places = placeResult.rows.map((p: any) => ({
    ...p,
    residences: (p.residences ?? []).map((r: any) => ({ ...r, person_id: remap(r.person_id) })),
  }));

  const media = mediaResult.rows.map((m: any) => ({
    ...m,
    person_id: m.person_id ? remap(m.person_id) : null,
  }));

  const citations = sourceResult.rows.map((s: any) => ({
    id: s.id,
    tree_id: s.organization_id,
    person_id: remap(s.person_id),
    title: s.title,
    url: s.url,
    note: s.note,
    created_at: s.created_at,
  }));

  return {
    persons,
    relationships,
    memories,
    places,
    media,
    fields,
    sources: citations,
    layout: empty.layout,
  };
}
