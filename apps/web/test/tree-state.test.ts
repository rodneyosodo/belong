import { describe, expect, test } from 'bun:test';

import type { Person, Relationship } from '../src/lib/api';
import {
  applyPersonPatch,
  applyRelationshipPatch,
  makePerson,
  makeRelationship,
  previousMetadata,
  previousPersonPatch,
  revertPersonPatch,
  revertRelationshipPatch,
} from '../src/lib/tree-state';

const person = (id: string, extra: Partial<Person> = {}): Person => ({
  id,
  tree_id: 't',
  first_name: id,
  last_name: '',
  gender: '',
  date_of_birth: '',
  date_of_death: '',
  bio: '',
  avatar_url: '',
  is_deceased: false,
  metadata: {},
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...extra,
});

const rel = (id: string, a: string, type: string, b: string, metadata = {}): Relationship => ({
  id,
  tree_id: 't',
  person_a_id: a,
  person_b_id: b,
  type,
  metadata,
  created_at: '2026-01-01T00:00:00.000Z',
});

describe('optimistic tree state', () => {
  test('a new relative appears with the fields the server would store', () => {
    const now = '2026-01-01T00:00:00.000Z';
    const p = makePerson(
      'tree',
      'new',
      { first_name: '  Ada  ', last_name: ' Lovelace ', metadata: { clan: 'Byron' } },
      now,
    );
    expect(p).toEqual({
      id: 'new',
      tree_id: 'tree',
      first_name: 'Ada',
      last_name: 'Lovelace',
      gender: '',
      date_of_birth: '',
      date_of_death: '',
      bio: '',
      avatar_url: '',
      is_deceased: false,
      metadata: { clan: 'Byron' },
      created_at: now,
      updated_at: now,
    });
    expect(makePerson('t', 'p', { date_of_death: '1950' }).is_deceased).toBe(true);
    const r = makeRelationship('tree', 'r', {
      person_a_id: 'a',
      person_b_id: 'new',
      type: 'spouse',
    });
    expect(r).toMatchObject({ id: 'r', tree_id: 'tree', person_a_id: 'a', person_b_id: 'new' });
  });

  test('editing a name updates the card before any request finishes', () => {
    const before = person('a', { first_name: 'Ada', metadata: { clan: 'Byron' } });
    const patch = { first_name: ' Augusta ', metadata: { middle_name: 'Ada' } };
    const after = applyPersonPatch(before, patch, '2026-01-01T00:00:01.000Z');
    expect(after.first_name).toBe('Augusta');
    expect(after.metadata).toEqual({ clan: 'Byron', middle_name: 'Ada' });
    expect(before.first_name).toBe('Ada');
    expect(before.metadata).toEqual({ clan: 'Byron' });

    const previous = previousPersonPatch(before, patch);
    expect(previous).toEqual({ first_name: 'Ada', metadata: { middle_name: '' } });
    const undone = applyPersonPatch(after, previous);
    expect(undone.first_name).toBe('Ada');
    expect(undone.metadata.middle_name).toBe('');
  });

  test('a failed edit rolls back only what it changed', () => {
    const applied = { first_name: 'Augusta' };
    const current = person('a', { first_name: 'Augusta', gender: 'male' });
    expect(revertPersonPatch(current, applied, { first_name: 'Ada' }).gender).toBe('male');
    expect(revertPersonPatch(current, applied, { first_name: 'Ada' }).first_name).toBe('Ada');
    // A newer edit to the same field is kept.
    const newer = person('a', { first_name: 'Grace' });
    expect(revertPersonPatch(newer, applied, { first_name: 'Ada' }).first_name).toBe('Grace');
  });

  test('relationship fields save and roll back without losing other keys', () => {
    const before = rel('r', 'a', 'spouse', 'b', { status: 'married', place: 'Nyeri' });
    const patch = { status: 'divorced' };
    const after = applyRelationshipPatch(before, patch);
    expect(after.metadata).toEqual({ status: 'divorced', place: 'Nyeri' });
    const previous = previousMetadata(before, patch);
    expect(previous).toEqual({ status: 'married' });
    expect(revertRelationshipPatch(after, patch, previous).metadata.status).toBe('married');
    expect(revertRelationshipPatch(after, patch, previous).metadata.place).toBe('Nyeri');
  });
});
