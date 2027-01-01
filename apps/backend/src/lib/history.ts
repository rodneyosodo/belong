import type { Pool, PoolClient } from 'pg';

import type { Actor } from './audit';

export type Db = Pool | PoolClient;
export type Changes = Record<string, [unknown, unknown]>;

const FIELDS: Record<string, string> = {
  first_name: 'first_name',
  last_name: 'last_name',
  gender: 'gender',
  birth_date: 'date_of_birth',
  death_date: 'date_of_death',
  bio: 'bio',
  avatar_url: 'avatar_url',
  is_deceased: 'is_deceased',
};

// Older photos are stored inline; the history only notes that there was one.
const keep = (value: unknown) =>
  typeof value === 'string' && value.startsWith('data:') ? 'data:' : (value ?? '');

/** What differs between two versions of a person's row, named the way the API names fields. */
export function diffPerson(before: any, after: any): Changes {
  const changes: Changes = {};
  for (const [column, name] of Object.entries(FIELDS)) {
    if (before[column] !== after[column]) {
      changes[name] = [keep(before[column]), keep(after[column])];
    }
  }
  for (const key of new Set([...Object.keys(before.metadata), ...Object.keys(after.metadata)])) {
    const [old, now] = [before.metadata[key] ?? '', after.metadata[key] ?? ''];
    if (JSON.stringify(old) !== JSON.stringify(now)) changes[`metadata.${key}`] = [old, now];
  }
  return changes;
}

export async function recordHistory(
  db: Db,
  entry: {
    treeId: string;
    userId: string;
    personId: string;
    action: string;
    changes?: Record<string, unknown>;
    ref?: string;
    actor?: Actor | null;
  },
) {
  const actor = entry.actor;
  await db.query(
    `INSERT INTO person_history (
       organization_id, person_id, created_by, action, changes, ref,
       api_key_id, api_key_name, api_key_prefix, client, tool
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      entry.treeId,
      entry.personId,
      entry.userId,
      entry.action,
      JSON.stringify(entry.changes ?? {}),
      entry.ref ?? null,
      actor?.apiKeyId ?? null,
      actor?.apiKeyName ?? null,
      actor?.apiKeyPrefix ?? null,
      actor?.client ?? 'web',
      actor?.tool ?? null,
    ],
  );
}

/** A relationship is part of the history of both people in it. */
export async function recordRelationship(
  db: Db,
  rel: any,
  userId: string,
  action: 'connected' | 'disconnected' | 'relationship',
  changes: Record<string, unknown> = {},
  actor?: Actor | null,
) {
  for (const [personId, other] of [
    [rel.person_a_id, rel.person_b_id],
    [rel.person_b_id, rel.person_a_id],
  ]) {
    await recordHistory(db, {
      treeId: rel.organization_id,
      userId,
      personId,
      action,
      changes: { ...changes, other, type: rel.type, parent: personId === rel.person_b_id },
      actor,
    });
  }
}
