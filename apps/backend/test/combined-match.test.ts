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

  test('never folds two people from the same source tree together', () => {
    const map = resolveMatches([
      person('a1', 'tree-1'),
      person('a2', 'tree-1'),
      person('b1', 'tree-2'),
    ]);
    expect(map.get('b1')).toBe('a1');
    expect(map.get('a2')).toBe('a2');
  });

  test('manual same and different rules override automatic matching', () => {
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

  test('reads common birth date spellings', () => {
    expect(parseBirthDate('14 May 1960')).toEqual({ year: 1960, month: 5, day: 14 });
    expect(parseBirthDate('1960-05-14')).toEqual({ year: 1960, month: 5, day: 14 });
    expect(parseBirthDate('May 1960')).toEqual({ year: 1960, month: 5, day: null });
    expect(parseBirthDate('about 1960')).toEqual({ year: 1960, month: null, day: null });
    expect(parseBirthDate('')).toBeNull();
  });
});
