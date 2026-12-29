import type { Person, Relationship } from './api';

export type NewRelation = {
  person_a_id: string;
  person_b_id: string;
  type: string;
  metadata?: Record<string, unknown>;
};

export const PERSON_STRING_FIELDS = [
  'first_name',
  'last_name',
  'gender',
  'date_of_birth',
  'date_of_death',
  'bio',
  'avatar_url',
] as const;

type PersonStringField = (typeof PERSON_STRING_FIELDS)[number];

/** The fields the server would actually store, so a local card matches the saved row. */
export function normalizePersonPatch(patch: Partial<Person>): Partial<Person> {
  const next: Partial<Person> = {};
  for (const key of PERSON_STRING_FIELDS) {
    const value = patch[key];
    if (typeof value === 'string') next[key] = value.trim();
  }
  if (typeof patch.is_deceased === 'boolean') next.is_deceased = patch.is_deceased;
  if (patch.metadata !== undefined && patch.metadata !== null) {
    next.metadata = { ...patch.metadata };
  }
  return next;
}

export function makePerson(
  treeId: string,
  id: string,
  input: Partial<Person>,
  now = new Date().toISOString(),
): Person {
  const normalized = normalizePersonPatch(input);
  return {
    id,
    tree_id: treeId,
    first_name: normalized.first_name ?? '',
    last_name: normalized.last_name ?? '',
    gender: normalized.gender ?? '',
    date_of_birth: normalized.date_of_birth ?? '',
    date_of_death: normalized.date_of_death ?? '',
    bio: normalized.bio ?? '',
    avatar_url: normalized.avatar_url ?? '',
    is_deceased: !!input.is_deceased || !!input.date_of_death,
    metadata: input.metadata ? { ...input.metadata } : {},
    created_at: now,
    updated_at: now,
  };
}

export function makeRelationship(
  treeId: string,
  id: string,
  input: NewRelation,
  now = new Date().toISOString(),
): Relationship {
  return {
    id,
    tree_id: treeId,
    person_a_id: input.person_a_id,
    person_b_id: input.person_b_id,
    type: input.type,
    metadata: input.metadata ? { ...input.metadata } : {},
    created_at: now,
  };
}

export function applyPersonPatch(
  person: Person,
  patch: Partial<Person>,
  now = new Date().toISOString(),
): Person {
  const normalized = normalizePersonPatch(patch);
  const next: Person = { ...person, ...normalized, updated_at: now };
  if (normalized.metadata) next.metadata = { ...person.metadata, ...normalized.metadata };
  return next;
}

/** What to send the server to put an optimistic edit back the way it was. */
export function previousPersonPatch(person: Person, patch: Partial<Person>): Partial<Person> {
  const normalized = normalizePersonPatch(patch);
  const previous: Partial<Person> = {};
  for (const key of PERSON_STRING_FIELDS) {
    if (key in normalized) previous[key] = person[key];
  }
  if ('is_deceased' in normalized) previous.is_deceased = person.is_deceased;
  if (normalized.metadata) {
    previous.metadata = Object.fromEntries(
      Object.keys(normalized.metadata).map((key) => [key, person.metadata[key] ?? '']),
    );
  }
  return previous;
}

/** Reverts only the fields that still hold the value this failed request tried to save. */
export function revertPersonPatch(
  current: Person,
  applied: Partial<Person>,
  previous: Partial<Person>,
  now = new Date().toISOString(),
): Person {
  const a = normalizePersonPatch(applied);
  const p = normalizePersonPatch(previous);
  let next = current;
  let changed = false;
  for (const key of PERSON_STRING_FIELDS) {
    if (key in a && next[key as PersonStringField] === a[key]) {
      next = { ...next, [key]: p[key] ?? next[key] };
      changed = true;
    }
  }
  if ('is_deceased' in a && next.is_deceased === a.is_deceased) {
    next = { ...next, is_deceased: !!p.is_deceased };
    changed = true;
  }
  if (a.metadata) {
    const metadata = { ...next.metadata };
    for (const [key, value] of Object.entries(a.metadata)) {
      if (metadata[key] !== value) continue;
      metadata[key] = p.metadata?.[key] ?? '';
      changed = true;
    }
    if (changed) next = { ...next, metadata };
  }
  return changed ? { ...next, updated_at: now } : current;
}

export function applyRelationshipPatch(
  rel: Relationship,
  metadata: Record<string, unknown>,
): Relationship {
  return { ...rel, metadata: { ...rel.metadata, ...metadata } };
}

export function previousMetadata(rel: Relationship, metadata: Record<string, unknown>) {
  return Object.fromEntries(Object.keys(metadata).map((key) => [key, rel.metadata[key] ?? '']));
}

export function revertRelationshipPatch(
  current: Relationship,
  applied: Record<string, unknown>,
  previous: Record<string, unknown>,
): Relationship {
  const metadata = { ...current.metadata };
  let changed = false;
  for (const [key, value] of Object.entries(applied)) {
    if (metadata[key] !== value) continue;
    metadata[key] = previous[key];
    changed = true;
  }
  return changed ? { ...current, metadata } : current;
}
