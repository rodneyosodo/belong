import { describe, expect, test } from 'bun:test';

import { parseBirthDate, resolveMatches, type MatchPerson } from '../src/lib/combined-match';

const person = (id: string, tree: string, extra: Partial<MatchPerson> = {}): MatchPerson => ({
  id,
  tree_id: tree,
  first_name: 'Alex',
  last_name: 'Mbeki',
  gender: 'female',
  date_of_birth: '1990-05-14',
  metadata: {},
  ...extra,
});

describe('combined tree matching', () => {
  test('matches the same name and birth date across two trees', () => {
    const map = resolveMatches([person('a1', 'tree-1'), person('b1', 'tree-2')]);
    expect(map.get('a1')).toBe('a1');
    expect(map.get('b1')).toBe('a1');
  });

  test('matches same-named people when dates are missing or partial', () => {
    const map = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: '14 May 1990' }),
      person('b1', 'tree-2', { date_of_birth: '1990' }),
      person('c1', 'tree-3', { date_of_birth: '' }),
    ]);
    expect(new Set(map.values())).toEqual(new Set(['a1']));
  });

  test('keeps people apart when dates or gender disagree', () => {
    const map = resolveMatches([
      person('a1', 'tree-1'),
      person('b1', 'tree-2', { date_of_birth: '1992-05-14' }),
      person('c1', 'tree-3', { gender: 'male' }),
    ]);
    expect(map.get('a1')).toBe('a1');
    expect(map.get('b1')).toBe('b1');
    expect(map.get('c1')).toBe('c1');
  });

  test('never folds two people from the same source tree together, even manually', () => {
    const map = resolveMatches([
      person('a1', 'tree-1'),
      person('a2', 'tree-1'),
      person('b1', 'tree-2'),
    ]);
    expect(map.get('b1')).toBe('a1');
    expect(map.get('a2')).toBe('a2');

    const manual = resolveMatches(
      [person('a1', 'tree-1'), person('a2', 'tree-1'), person('b1', 'tree-2')],
      [{ person_a_id: 'a2', person_b_id: 'b1', relation: 'same' }],
    );
    expect(manual.get('b1')).toBe('a2');
    expect(manual.get('a2')).toBe('a2');
    expect(manual.get('a1')).toBe('a1');
  });

  test('manual same and different rules shape automatic matching', () => {
    const linked = resolveMatches(
      [person('a1', 'tree-1'), person('b1', 'tree-2', { first_name: 'Alexandra' })],
      [{ person_a_id: 'a1', person_b_id: 'b1', relation: 'same' }],
    );
    expect(linked.get('b1')).toBe('a1');

    const separated = resolveMatches(
      [person('a1', 'tree-1'), person('b1', 'tree-2')],
      [{ person_a_id: 'a1', person_b_id: 'b1', relation: 'different' }],
    );
    expect(separated.get('b1')).toBe('b1');
  });

  test('manual same can bridge conflicting dates and genders', () => {
    const map = resolveMatches(
      [
        person('a1', 'tree-1', { date_of_birth: '1960-01-01', gender: 'female' }),
        person('b1', 'tree-2', { date_of_birth: '1970-02-02', gender: 'male' }),
      ],
      [{ person_a_id: 'a1', person_b_id: 'b1', relation: 'same' }],
    );
    expect(map.get('b1')).toBe('a1');
  });

  test('joins three trees through one shared person and keeps the earliest copy', () => {
    const map = resolveMatches([
      person('b1', 'tree-2'),
      person('a1', 'tree-1'),
      person('c1', 'tree-3'),
    ]);
    expect(map.get('b1')).toBe('b1');
    expect(map.get('a1')).toBe('b1');
    expect(map.get('c1')).toBe('b1');
  });

  test('a third source cannot bridge a stored different rule', () => {
    const map = resolveMatches(
      [person('a1', 'tree-1'), person('b1', 'tree-2'), person('c1', 'tree-3')],
      [{ person_a_id: 'a1', person_b_id: 'b1', relation: 'different' }],
    );
    expect(map.get('c1')).toBe('a1');
    expect(map.get('b1')).toBe('b1');
  });

  test('a third source cannot bridge conflicting birth dates', () => {
    const map = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: '1960-01-01' }),
      person('b1', 'tree-2', { date_of_birth: '1970-01-01' }),
      person('c1', 'tree-3', { date_of_birth: '' }),
    ]);
    expect(map.get('c1')).toBe('a1');
    expect(map.get('b1')).toBe('b1');
  });

  test('a third source cannot bridge conflicting genders', () => {
    const map = resolveMatches([
      person('a1', 'tree-1', { gender: 'male' }),
      person('b1', 'tree-2', { gender: 'female' }),
      person('c1', 'tree-3', { gender: '' }),
    ]);
    expect(map.get('c1')).toBe('a1');
    expect(map.get('b1')).toBe('b1');
  });

  test('a manual match does not let a third source bridge a remaining conflict', () => {
    const map = resolveMatches(
      [
        person('a1', 'tree-1', { date_of_birth: '1960-01-01' }),
        person('b1', 'tree-2', { date_of_birth: '1970-01-01' }),
        person('c1', 'tree-3', { date_of_birth: '1960-01-01' }),
      ],
      [{ person_a_id: 'a1', person_b_id: 'b1', relation: 'same' }],
    );
    expect(map.get('b1')).toBe('a1');
    // C is compatible with A, but not with the manually merged group containing B (1970).
    expect(map.get('c1')).toBe('c1');
  });

  test('does not treat an unsupported date as an unrestricted date', () => {
    const map = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: 'during the war' }),
      person('b1', 'tree-2', { date_of_birth: '1970-01-01' }),
    ]);
    expect(map.get('a1')).toBe('a1');
    expect(map.get('b1')).toBe('b1');

    const same = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: 'during the war' }),
      person('b1', 'tree-2', { date_of_birth: 'during the war' }),
    ]);
    expect(same.get('b1')).toBe('a1');
  });

  test('reads stored birth date spellings, including short years and decades', () => {
    expect(parseBirthDate('14 May 1960')).toEqual({
      kind: 'range',
      min: 1960,
      max: 1960,
      month: 5,
      day: 14,
    });
    expect(parseBirthDate('1960-05-14')).toEqual({
      kind: 'range',
      min: 1960,
      max: 1960,
      month: 5,
      day: 14,
    });
    expect(parseBirthDate('May 1960')).toEqual({
      kind: 'range',
      min: 1960,
      max: 1960,
      month: 5,
      day: null,
    });
    expect(parseBirthDate('about 1960')).toEqual({
      kind: 'range',
      min: 1955,
      max: 1965,
      month: null,
      day: null,
    });
    expect(parseBirthDate('0960')).toEqual({
      kind: 'range',
      min: 960,
      max: 960,
      month: null,
      day: null,
    });
    expect(parseBirthDate('1940s')).toEqual({
      kind: 'range',
      min: 1940,
      max: 1949,
      month: null,
      day: null,
    });
    expect(parseBirthDate('c. 1940s')).toEqual({
      kind: 'range',
      min: 1940,
      max: 1949,
      month: null,
      day: null,
    });
    expect(parseBirthDate('before 1900')).toEqual({
      kind: 'range',
      min: Number.NEGATIVE_INFINITY,
      max: 1899,
      month: null,
      day: null,
    });
    expect(parseBirthDate('after 1900')).toEqual({
      kind: 'range',
      min: 1901,
      max: Number.POSITIVE_INFINITY,
      month: null,
      day: null,
    });
    expect(parseBirthDate('during the war')).toEqual({
      kind: 'unknown',
      text: 'during the war',
    });
    expect(parseBirthDate('')).toBeNull();
  });

  test('compares decade bounds and historical years', () => {
    const decadeMatch = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: '1940s' }),
      person('b1', 'tree-2', { date_of_birth: '1945' }),
    ]);
    expect(decadeMatch.get('b1')).toBe('a1');

    const shortYear = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: '0960' }),
      person('b1', 'tree-2', { date_of_birth: '1970' }),
    ]);
    expect(shortYear.get('b1')).toBe('b1');

    const before = resolveMatches([
      person('a1', 'tree-1', { date_of_birth: 'before 1900' }),
      person('b1', 'tree-2', { date_of_birth: '1890' }),
    ]);
    expect(before.get('b1')).toBe('a1');
  });
});
