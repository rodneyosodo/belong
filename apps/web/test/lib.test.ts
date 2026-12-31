import { describe, expect, test } from 'bun:test';

import { mediaUrl, type Person, Relationship } from '../src/lib/api';
import { buildBook, DEFAULT_BOOK_OPTIONS } from '../src/lib/book';
import { ageOf, dateKey, formatDate, lifespan, normalizeDate } from '../src/lib/dates';
import { findDuplicates, pairKey } from '../src/lib/duplicates';
import { Family, initialsOf, isYounger, nameOf, shorten, splitName } from '../src/lib/family';
import { findMatch, fromGedcomDate, parseGedcom, toGedcom, toGedcomDate } from '../src/lib/gedcom';
import {
  autoLayout,
  CARD_H,
  CARD_W,
  edgeShape,
  familyColor,
  nameSize,
  placeMissing,
} from '../src/lib/layout';
import { paginate, type PrintSetup } from '../src/lib/print';
import { likelyClan, relationsFor } from '../src/lib/relate';
import { buildScene } from '../src/lib/scene';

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
  created_at: '',
  updated_at: '',
  ...extra,
});
const rel = (a: string, type: string, b: string, metadata = {}): Relationship => ({
  id: `${a}-${type}-${b}`,
  tree_id: 't',
  person_a_id: a,
  person_b_id: b,
  type,
  metadata,
  created_at: '',
});

describe('dates', () => {
  test.each([
    ['1960-5-4', '1960-05-04', '4 May 1960'],
    ['14 May 1960', '1960-05-14', '14 May 1960'],
    ['May 14, 1960', '1960-05-14', '14 May 1960'],
    ['1960-05', '1960-05', 'May 1960'],
    ['1960', '1960', '1960'],
    ['1940s', 'c. 1940s', 'c. 1940s'],
    ['about 1940', 'c. 1940', 'c. 1940'],
    ['BEF 1900', 'before 1900', 'before 1900'],
    ['aft. 3 Mar 1900', 'after 1900-03-03', 'after 3 Mar 1900'],
    ['during the war', 'during the war', 'during the war'],
    ['1961-02-29', '1961-02-29', '1961-02-29'],
    ['', '', ''],
  ])('%p', (input, stored, shown) => {
    expect(normalizeDate(input)).toBe(stored);
    expect(normalizeDate(stored)).toBe(stored);
    expect(formatDate(input)).toBe(shown);
  });

  test('sorting puts undated last', () => {
    const dates = ['', '1960-05', 'c. 1940s', '1960', '1959-12-31'];
    expect(dates.toSorted((a, b) => dateKey(a).localeCompare(dateKey(b)))).toEqual([
      'c. 1940s',
      '1959-12-31',
      '1960',
      '1960-05',
      '',
    ]);
  });

  test('age', () => {
    const today = new Date(2026, 5, 15);
    const age = (b: string, d = '', dead = false) =>
      ageOf({ date_of_birth: b, date_of_death: d, is_deceased: dead }, today)?.years ?? null;
    expect(age('2000-06-15')).toBe(26);
    expect(age('2000-06-16')).toBe(25);
    expect(age('1907-07-06', '1954-07-13')).toBe(47);
    expect(age('1900', '1950')).toBe(50);
    expect(age('1900')).toBeNull();
    expect(age('1950', '', true)).toBeNull();
    expect(age('1950', '1940')).toBeNull();
    expect(age('')).toBeNull();
  });

  test('lifespan', () => {
    const span = (b: string, d = '', dead = false) =>
      lifespan({ date_of_birth: b, date_of_death: d, is_deceased: dead });
    expect(span('1907-07-06', '1954')).toBe('1907 – 1954');
    expect(span('c. 1940s')).toBe('b. c. 1940s');
    expect(span('1940', '', true)).toBe('1940 – ?');
    expect(span('', '1941')).toBe('d. 1941');
    expect(span('')).toBe('');
  });
});

// Gran+Gramps → Mum, Uncle; Mum+Dad → Me, Sis; Uncle+Aunt → Cousin → CousinKid; Me+Wife → Kid
const people = [
  ...['gran', 'mum', 'sis', 'aunt', 'wife', 'wifeMum'].map((n) => person(n, { gender: 'female' })),
  ...[
    'gramps',
    'uncle',
    'dad',
    'me',
    'cousin',
    'kid',
    'cousinKid',
    'step',
    'half',
    'greatUncle',
    'gg',
  ].map((n) => person(n, { gender: 'male' })),
  person('loner'),
];
const rels = [
  rel('gg', 'child', 'gramps'),
  rel('gg', 'child', 'greatUncle'),
  rel('gran', 'spouse', 'gramps'),
  ...['mum', 'uncle'].flatMap((c) => [rel('gran', 'child', c), rel('gramps', 'parent', c)]),
  rel('mum', 'spouse', 'dad'),
  ...['me', 'sis'].flatMap((c) => [rel('mum', 'child', c), rel('dad', 'child', c)]),
  rel('uncle', 'spouse', 'aunt'),
  rel('uncle', 'child', 'cousin'),
  rel('aunt', 'child', 'cousin'),
  rel('cousin', 'child', 'cousinKid'),
  rel('me', 'spouse', 'wife'),
  rel('me', 'child', 'kid'),
  rel('wife', 'child', 'kid'),
  rel('wifeMum', 'child', 'wife'),
  rel('step', 'step-parent', 'me'),
  rel('mum', 'child', 'half'),
  rel('step', 'child', 'half'),
];
const family = new Family(people, rels);

describe('family', () => {
  test.each([
    ['me', 'me', 'the same person'],
    ['me', 'mum', 'mother'],
    ['me', 'step', 'stepfather'],
    ['me', 'gran', 'grandmother'],
    ['me', 'gg', 'great-grandfather'],
    ['me', 'sis', 'sister'],
    ['me', 'half', 'half-brother'],
    ['me', 'uncle', 'uncle'],
    ['me', 'greatUncle', 'great-uncle'],
    ['me', 'aunt', 'aunt by marriage'],
    ['me', 'cousin', 'first cousin'],
    ['me', 'cousinKid', 'first cousin once removed'],
    ['kid', 'cousinKid', 'second cousin'],
    ['me', 'wife', 'wife'],
    ['me', 'wifeMum', 'mother-in-law'],
    ['wife', 'sis', 'sister-in-law'],
    ['dad', 'wife', 'daughter-in-law'],
    ['gran', 'kid', 'great-grandson'],
    ['uncle', 'me', 'nephew'],
    ['me', 'loner', null],
  ])('to %s, %s is %p', (a, b, expected) => {
    expect(family.kinship(a, b)).toBe(expected as string);
  });

  test('siblings, branch, generations', () => {
    expect(family.siblings('me').map((s) => [s.id, s.half])).toEqual([
      ['sis', false],
      ['half', true],
    ]);
    expect(family.branch('me').has('uncle')).toBe(false);
    expect(family.branch('me').has('gg')).toBe(true);
    expect(family.generations()).toBe(5);
  });
});

describe('layout', () => {
  test.each(['TB', 'LR'] as const)(
    '%s: nobody overlaps, partners are level, children follow',
    (mode) => {
      const pos = autoLayout(family, mode);
      const all = people.map((p) => pos[p.id]);
      expect(all.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
      all.forEach((a, i) =>
        all.slice(i + 1).forEach((b) => {
          expect(Math.abs(a.x - b.x) >= CARD_W || Math.abs(a.y - b.y) >= CARD_H).toBe(true);
        }),
      );
      const axis = mode === 'TB' ? 'y' : 'x';
      for (const r of rels) {
        const [a, b] = [pos[r.person_a_id][axis], pos[r.person_b_id][axis]];
        if (r.type === 'spouse') expect(a).toBeCloseTo(b);
        else expect(b).toBeGreaterThan(a);
        expect(edgeShape(family, pos, r.id, mode === 'LR')!.path).not.toContain('NaN');
      }
    },
  );

  test('new people get a free spot in a hand-made layout', () => {
    const pos = placeMissing(family, { me: { x: 0, y: 0 } });
    expect(Object.keys(pos)).toHaveLength(people.length);
    expect(new Set(Object.values(pos).map((p) => `${p.x},${p.y}`)).size).toBe(people.length);
    expect(pos.me).toEqual({ x: 0, y: 0 });
  });

  test('copes with 2,000 people', () => {
    const many = Array.from({ length: 2000 }, (_, i) => person(`p${i}`));
    const links = many.slice(1).map((_, i) => rel(`p${i >> 1}`, 'child', `p${i + 1}`));
    const started = performance.now();
    autoLayout(new Family(many, links), 'TB');
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 20_000);
});

describe('family lines', () => {
  const f = new Family(
    ['dad', 'mum', 'a', 'b'].map((id) => person(id)),
    ['a', 'b'].flatMap((c) => [rel('dad', 'child', c), rel('mum', 'child', c)]),
  );
  const bars = (pos: Record<string, { x: number; y: number }>, horizontal: boolean) =>
    f.relationships.map((r) => edgeShape(f, pos, r.id, horizontal)!.bar!);

  test('siblings at different heights share one bar, between parents and the nearest child', () => {
    const down = bars(
      { dad: { x: 0, y: 0 }, mum: { x: 208, y: 0 }, a: { x: -100, y: 360 }, b: { x: 460, y: 290 } },
      false,
    );
    expect(new Set(down).size).toBe(1);
    expect(down[0]).toBeGreaterThan(CARD_H);
    expect(down[0]).toBeLessThan(290);
    const across = bars(
      { dad: { x: 0, y: 0 }, mum: { x: 0, y: 224 }, a: { x: 400, y: 0 }, b: { x: 300, y: 224 } },
      true,
    );
    expect(new Set(across).size).toBe(1);
    expect(across[0]).toBeGreaterThan(CARD_W);
    expect(across[0]).toBeLessThan(300);
  });

  test('parents at different heights, a tight gap, and children above still share a bar', () => {
    const uneven = bars(
      { dad: { x: 0, y: 0 }, mum: { x: 208, y: 80 }, a: { x: 0, y: 284 }, b: { x: 460, y: 500 } },
      false,
    );
    expect(new Set(uneven).size).toBe(1);
    expect(uneven[0]).toBeGreaterThan(80 + CARD_H);
    expect(uneven[0]).toBeLessThan(284);
    const above = bars(
      {
        dad: { x: 0, y: 900 },
        mum: { x: 208, y: 900 },
        a: { x: 0, y: 100 },
        b: { x: 400, y: 300 },
      },
      false,
    );
    expect(new Set(above).size).toBe(1);
    expect(above[0]).toBeGreaterThan(300 + CARD_H);
    expect(above[0]).toBeLessThan(900);
  });
});

describe('a home with several wives', () => {
  const wives = ['w1', 'w2', 'w3', 'w4'];
  const born: [string, string, string][] = wives.flatMap((w, i) =>
    [3, 1, 2].map((n): [string, string, string] => [`${w}-c${n}`, w, `${1950 + i * 8 + n}`]),
  );
  const f = new Family(
    [
      ...['mzee', ...wives].map((id) => person(id)),
      ...born.map(([id, , year]) => person(id, { date_of_birth: year })),
      person('bride'),
    ],
    [
      ...wives.map((w) => rel('mzee', 'spouse', w)),
      ...born.flatMap(([id, mother]) => [rel('mzee', 'child', id), rel(mother, 'child', id)]),
      rel('w2-c1', 'spouse', 'bride'),
    ],
  );

  test.each(['TB', 'LR'] as const)('%s: children stay with their mother, eldest first', (mode) => {
    const pos = autoLayout(f, mode);
    const axis = mode === 'TB' ? 'x' : 'y';
    const inOrder = (ids: string[]) => ids.toSorted((a, b) => pos[a][axis] - pos[b][axis]);
    expect(inOrder(['mzee', ...wives])).toEqual(['w1', 'w2', 'mzee', 'w3', 'w4']);
    expect(inOrder(born.map(([id]) => id))).toEqual(
      wives.flatMap((w) => [1, 2, 3].map((n) => `${w}-c${n}`)),
    );
  });

  test('every mother has her own color and height, and hangs her children below her', () => {
    const pos = autoLayout(f, 'TB');
    const lines = wives.map((w) => edgeShape(f, pos, `${w}-child-${w}-c1`, false)!);
    expect(new Set(lines.map((l) => l.color)).size).toBe(4);
    expect(new Set(lines.map((l) => l.bar)).size).toBe(4);
    lines.forEach((l, i) =>
      expect(l.path).toStartWith(`M ${pos[wives[i]].x + CARD_W / 2} ${pos[wives[i]].y + CARD_H}`),
    );
    // No bar passes through the line that drops from another mother.
    wives.forEach((w, i) => {
      const x = pos[w].x + CARD_W / 2;
      wives.forEach((other, k) => {
        if (i === k) return;
        const at = [pos[other].x, ...[1, 2, 3].map((n) => pos[`${other}-c${n}`].x)].map(
          (left) => left + CARD_W / 2,
        );
        const passes = x > Math.min(...at) && x < Math.max(...at);
        expect(passes && lines[k].bar! < lines[i].bar!).toBe(false);
      });
    });
    const fathers = edgeShape(f, pos, 'mzee-child-w1-c1', false)!;
    expect(fathers.path).toBe(lines[0].path);
  });

  test('a marriage line passes over the wives in between, not behind them', () => {
    const pos = autoLayout(f, 'TB');
    const heart = (w: string) => edgeShape(f, pos, `mzee-spouse-${w}`, false)!.heart!;
    expect(heart('w1').y).toBeLessThan(pos.w1.y);
    expect(heart('w4').y).toBeLessThan(pos.w4.y);
    expect(heart('w2').y).toBe(pos.w2.y + CARD_H / 2);
  });

  test('a marriage line hangs onto the top of a wife placed well below', () => {
    const line = (y: number) =>
      edgeShape(f, { mzee: { x: 0, y: 0 }, w1: { x: 400, y } }, 'mzee-spouse-w1', false)!;
    expect(line(400).path).toStartWith(`M ${CARD_W} ${CARD_H / 2}`);
    expect(line(400).path).toEndWith(`${400 + CARD_W / 2} 400`);
    expect(line(100).path).toEndWith(`400 ${100 + CARD_H / 2}`);
  });

  test('it keeps clear of the line from the parents of the wife', () => {
    const born = new Family(
      ['a', 'b', 'mum'].map((id) => person(id)),
      [rel('a', 'spouse', 'b'), rel('mum', 'child', 'b')],
    );
    const line = (x: number) =>
      edgeShape(
        born,
        { a: { x: 0, y: 0 }, b: { x, y: 400 }, mum: { x, y: 100 } },
        'a-spouse-b',
        false,
      )!;
    expect(line(400).path).toEndWith(`${400 + CARD_W / 2 - 56} 400`);
    expect(line(-400).path).toEndWith(`${-400 + CARD_W / 2 + 56} 400`);
  });
});

describe('names, clans and new relatives', () => {
  const barack = person('b', {
    first_name: 'Barack',
    last_name: 'Obama',
    gender: 'male',
    metadata: { middle_name: 'Hussein Onyango', clan: 'Jok’Obama' },
  });

  test('a shortened name never ends in half a character', () => {
    expect(shorten('Christopher田山', 13)).toBe('Christopher田山');
    expect(shorten('Christopher𠮷田', 13)).toBe('Christopher𠮷田');
    expect(shorten('Christopher𠮷田中', 13)).toBe('Christopher𠮷…');
    expect(shorten('Wolfeschlegelstein', 13)).toBe('Wolfeschlege…');
  });

  test('a long name, or one long word, is set smaller on the card', () => {
    expect(nameSize('Grace Were')).toBe(15);
    expect(nameSize('Bernadette Christine Wanyama')).toBe(13);
    expect(nameSize('Wolfeschlegelstein')).toBe(13);
  });

  test('people can have any number of names', () => {
    expect(nameOf(barack)).toBe('Barack Hussein Onyango Obama');
    expect(initialsOf(barack)).toBe('BO');
    expect(nameOf(person('x', { first_name: '' }))).toBe('Unnamed');
    expect(initialsOf(person('x', { first_name: '', last_name: 'Obama' }))).toBe('O');
    expect(splitName('Barack Hussein Onyango Obama')).toEqual({
      first_name: 'Barack',
      last_name: 'Obama',
      metadata: { middle_name: 'Hussein Onyango' },
    });
    expect(splitName('Zawadi')).toEqual({ first_name: 'Zawadi', last_name: '', metadata: {} });
  });

  test.each(['5.5.1', '7.0'] as const)('GEDCOM %s keeps every name and the clan', (version) => {
    const [back] = parseGedcom(toGedcom([barack], [], version)).persons;
    expect(nameOf(back)).toBe('Barack Hussein Onyango Obama');
    expect(back.metadata.clan).toBe('Jok’Obama');
    expect(findMatch(back, [barack])).toBe(barack);
  });

  test('a year alone comes after every date in the year before', () => {
    const born = (date_of_birth: string) => person(date_of_birth, { date_of_birth });
    expect(isYounger(born('1951'), born('1950-12-01'))).toBe(true);
    expect(isYounger(born('1950-12-01'), born('1951'))).toBe(false);
    expect(isYounger(born('1950-02-28'), born('1950-02-03'))).toBe(true);
  });

  test('an adopted child’s card matches the line above it, and a blank clan still prints', () => {
    const f = new Family(
      [person('p'), person('c', { metadata: { clan: '   ' } })],
      [rel('p', 'adopted', 'c')],
    );
    const pos = autoLayout(f, 'TB');
    const line = edgeShape(f, pos, 'p-adopted-c', false)!;
    expect(line.color).toBe(familyColor(f, 'c'));
    expect(line.dash).toBeDefined();
    const show = { photos: true, dates: true, ages: true, clans: true, notes: true, pets: true };
    const o = { ...show, horizontal: false, hidden: new Set<string>() };
    expect(() => buildScene(f, pos, new Map(), o)).not.toThrow();
  });

  test('a child follows the father’s clan, a sibling shares the parents', () => {
    const f = new Family(
      [barack, person('m', { gender: 'female' }), person('c')],
      [rel('b', 'spouse', 'm'), rel('b', 'child', 'c'), rel('m', 'child', 'c')],
    );
    expect(likelyClan(f, f.byId.get('m')!, 'child', 'b')).toBe('Jok’Obama');
    expect(likelyClan(f, f.byId.get('m')!, 'spouse')).toBe('');
    const links = relationsFor(f, f.byId.get('c')!, 'sibling', 'new');
    expect(links.map((l) => [l.person_a_id, l.person_b_id, l.type])).toEqual([
      ['b', 'new', 'child'],
      ['m', 'new', 'child'],
    ]);
  });
});

describe('duplicates', () => {
  const find = (people: Person[], rels: Relationship[] = [], distinct = new Set<string>()) =>
    findDuplicates(new Family(people, rels), distinct).map((d) => [d.a.id, d.b.id].join());
  const p = (id: string, first_name: string, last_name = '', extra: Partial<Person> = {}) =>
    person(id, { first_name, last_name, ...extra });

  test('finds the same person despite accents, typos, nicknames and maiden names', () => {
    const born = { date_of_birth: '1907-07-06' };
    expect(find([p('1', 'José', 'Núñez'), p('2', 'Jose', 'Nunez')])).toEqual(['1,2']);
    expect(
      find([p('1', 'Matilde', 'Calderon', born), p('2', 'Matlide', 'Calderon', born)]),
    ).toEqual(['1,2']);
    expect(find([p('1', 'Katherine', 'Lee', born), p('2', 'Catherine', 'Lee', born)])).toEqual([
      '1,2',
    ]);
    expect(
      find([
        p('1', 'Elizabeth', 'Stone', { metadata: { nickname: 'Betty' } }),
        p('2', 'Betty', 'King', { metadata: { maiden_name: 'Stone' } }),
      ]),
    ).toEqual(['1,2']);
    expect(
      find([
        p('1', 'Ann', '', { date_of_birth: '1950' }),
        p('2', 'Ann', 'Lee', { date_of_birth: '1950' }),
      ]),
    ).toEqual(['1,2']);
  });

  test('leaves namesakes alone', () => {
    const two = [p('1', 'John', 'Doe'), p('2', 'John', 'Doe')];
    expect(find(two)).toEqual(['1,2']);
    expect(find(two, [rel('1', 'child', '2')])).toEqual([]);
    expect(find([...two, p('3', 'Mid')], [rel('1', 'child', '3'), rel('3', 'child', '2')])).toEqual(
      [],
    );
    expect(find(two, [], new Set([pairKey('2', '1')]))).toEqual([]);
    const with_ = (a: Partial<Person>, b: Partial<Person>) =>
      find([p('1', 'John', 'Doe', a), p('2', 'John', 'Doe', b)]);
    expect(with_({ date_of_birth: '1900' }, { date_of_birth: '1930' })).toEqual([]);
    expect(with_({ gender: 'male' }, { gender: 'female' })).toEqual([]);
    expect(with_({ metadata: { species: 'Dog' } }, {})).toEqual([]);
    expect(find([p('1', 'Ann'), p('2', 'Ann')])).toEqual([]);
    expect(find([p('1', 'Ann', 'Lee'), p('2', 'Ann', 'Smith')])).toEqual([]);
    expect(find([p('1', 'Ann', 'Lee'), p('2', 'Tom', 'Lee')])).toEqual([]);
  });

  test('shared relatives and dates put the likeliest first', () => {
    const people = [
      p('mum', 'Mary', 'Lee'),
      p('1', 'Ann', 'Lee', { date_of_birth: '1950-01-02' }),
      p('2', 'Ann', 'Lee', { date_of_birth: '1950-01-02' }),
      p('3', 'Tom', 'Ray'),
      p('4', 'Tom', 'Ray'),
    ];
    const found = findDuplicates(
      new Family(people, [rel('mum', 'child', '1'), rel('mum', 'child', '2')]),
      new Set(),
    );
    expect(found.map((d) => d.a.id)).toEqual(['1', '3']);
    expect(found[0].reasons).toEqual(['Same name', 'same birth date', 'same parent']);
  });

  test('copes with 3,000 people', () => {
    const people = Array.from({ length: 3000 }, (_, i) =>
      p(String(i), ['Ann', 'John', 'Mary', 'Peter'][i % 4], `Fam${i}`, {
        date_of_birth: String(1800 + (i % 200)),
      }),
    );
    const start = performance.now();
    findDuplicates(new Family(people, []), new Set());
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('gedcom', () => {
  test('dates', () => {
    for (const [ged, ours] of [
      ['14 MAY 1960', '1960-05-14'],
      ['ABT 1850', 'c. 1850'],
      ['BET 1850 AND 1855', 'c. 1850'],
      ['BEF 12 JAN 1800', 'before 1800-01-12'],
      ['@#DGREGORIAN@ 1 FEB 1901', '1901-02-01'],
      ['(spring)', 'spring'],
    ]) {
      expect(fromGedcomDate(ged)).toBe(ours);
    }
    expect(toGedcomDate('c. 1850')).toBe('ABT 1850');
    expect(toGedcomDate('1960-05-14')).toBe('14 MAY 1960');
    expect(toGedcomDate('c. 1940s')).toBe('BET 1940 AND 1949');
    expect(toGedcomDate('during the war')).toBe('');
  });

  test('reads both parents, notes, marriages and adoption', () => {
    const { persons, relationships, warnings } = parseGedcom(
      [
        '\uFEFF0 HEAD',
        '1 GEDC',
        '2 VERS 5.5.1',
        '0 @I1@ INDI',
        '1 NAME John /Doe/',
        '1 SEX M',
        '1 BIRT',
        '2 DATE 1 JAN 1900',
        '2 PLAC Leeds, England',
        '1 NOTE First line',
        '2 CONT second',
        '2 CONC  half',
        '1 DEAT Y',
        '0 @I2@ INDI',
        '1 NAME Jane /Roe/',
        '1 SEX F',
        '1 NOTE @N1@',
        '0 @I3@ INDI',
        '1 NAME /Doe/',
        '1 FAMC @F1@',
        '2 PEDI adopted',
        '0 @I4@ INDI',
        '1 NAME Zoë',
        '1 FAMC @F1@',
        '0 @N1@ NOTE Shared',
        '0 @F1@ FAM',
        '1 HUSB @I1@',
        '1 WIFE @I2@',
        '1 CHIL @I3@',
        '1 CHIL @I4@',
        '1 CHIL @I9@',
        '1 MARR',
        '2 DATE 1925',
        '1 DIV Y',
        '0 TRLR',
      ].join('\r\n'),
    );
    expect(persons[0]).toEqual({
      first_name: 'John',
      last_name: 'Doe',
      gender: 'male',
      date_of_birth: '1900-01-01',
      date_of_death: '',
      is_deceased: true,
      metadata: { notes: 'First line\nsecond half', birth_place: 'Leeds, England' },
    });
    expect(persons[1].metadata.notes).toBe('Shared');
    expect(persons[2]).toMatchObject({ first_name: '', last_name: 'Doe' });
    expect(persons[3]).toMatchObject({ first_name: 'Zoë', last_name: '' });
    expect(relationships.map((r) => [r.person_a_id, r.type, r.person_b_id])).toEqual([
      [0, 'spouse', 1],
      [0, 'adopted', 2],
      [1, 'adopted', 2],
      [0, 'child', 3],
      [1, 'child', 3],
    ]);
    expect(relationships[0].metadata).toEqual({ date: '1925', status: 'divorced' });
    expect(warnings).toEqual(['A family refers to I9, who is not in the file.']);
  });

  test('rejects files that are not GEDCOM', () => {
    expect(() => parseGedcom('')).toThrow('empty');
    expect(() => parseGedcom('hello\nworld')).toThrow('not a GEDCOM');
    expect(() => parseGedcom('0 HEAD\n0 TRLR')).toThrow('No people');
  });

  test.each(['5.5.1', '7.0'] as const)('%s survives a round trip', (version) => {
    const source = [
      person('Ann', {
        last_name: 'O’Neil',
        gender: 'female',
        date_of_birth: 'c. 1901',
        metadata: { notes: '@home\n\nline 3', occupation: 'Baker' },
      }),
      person('Bob', {
        last_name: 'Ray',
        gender: 'male',
        date_of_death: '1950-02-03',
        is_deceased: true,
        metadata: { death_place: 'Oslo' },
      }),
      person('Cy', { gender: 'other' }),
      person('Di', { last_name: 'Ray' }),
      person('Ed'),
      person('Rex', { metadata: { species: 'dog', owner_id: 'Ann' } }),
    ];
    const links = [
      rel('Ann', 'spouse', 'Bob', { date: '1925-06-01', place: 'Bergen' }),
      rel('Ann', 'child', 'Cy'),
      rel('Bob', 'parent', 'Cy'),
      rel('Ann', 'adopted', 'Di'),
      rel('Ed', 'step-parent', 'Di'),
      rel('Cy', 'child', 'Ed'),
    ];
    const text = toGedcom(source, links, version);
    expect(text).toContain(`2 VERS ${version}`);
    expect(text.trimEnd().endsWith('0 TRLR')).toBe(true);
    const back = parseGedcom(text);
    expect(back.warnings).toEqual([]);
    expect(back.persons).toEqual(
      source.slice(0, 5).map((p) => ({
        first_name: p.first_name,
        last_name: p.last_name,
        gender: p.gender === 'other' && version === '5.5.1' ? '' : p.gender,
        date_of_birth: p.date_of_birth,
        date_of_death: p.date_of_death,
        is_deceased: p.is_deceased,
        metadata: p.metadata as Record<string, string>,
      })),
    );
    const kind = (t: string) => (t === 'parent' ? 'child' : t);
    const flat = (a: string, t: string, b: string) => `${a} ${kind(t)} ${b}`;
    expect(
      back.relationships
        .map((r) => flat(source[r.person_a_id].id, r.type, source[r.person_b_id].id))
        .toSorted(),
    ).toEqual(
      links
        .map((r) => flat(r.person_a_id, r.type, r.person_b_id))
        .map((x) => (x === 'Ann spouse Bob' ? 'Bob spouse Ann' : x))
        .toSorted(),
    );
    expect(back.relationships.find((r) => r.type === 'spouse')!.metadata).toEqual({
      date: '1925-06-01',
      place: 'Bergen',
    });
  });

  test.each(['5.5.1', '7.0'] as const)(
    '%s keeps alternate names, custom facts and sources',
    (version) => {
      const ann = person('Ann', {
        first_name: 'Ann',
        last_name: 'Doe',
        metadata: { nickname: 'Nan', aliases: 'Annie\nA. Doe', house: 'Red House' },
      });
      const source = {
        id: 's1',
        tree_id: 't',
        person_id: 'Ann',
        title: 'Parish register',
        url: 'https://example.test/register',
        note: 'page 4',
        created_at: '',
      };
      const back = parseGedcom(toGedcom([ann], [], version, [source]));
      expect(back.persons[0].metadata).toEqual({
        nickname: 'Nan',
        aliases: 'Annie\nA. Doe',
        house: 'Red House',
      });
      expect(back.persons[0].sources).toEqual([
        { title: 'Parish register', url: 'https://example.test/register', note: 'page 4' },
      ]);
      expect(findMatch(back.persons[0], [ann])).toBe(ann);
    },
  );

  test('reads multiple names and nickname from another program', () => {
    const { persons } = parseGedcom(
      [
        '0 HEAD',
        '0 @I1@ INDI',
        '1 NAME Ann /Doe/',
        '2 GIVN Ann',
        '2 SURN Doe',
        '2 NICK Nan',
        '1 NAME Annie /Smith/',
        '2 TYPE aka',
        '1 FACT Red House',
        '2 TYPE house',
        '1 SOUR @S1@',
        '0 @S1@ SOUR',
        '1 TITL Parish register',
        '1 NOTE page 4',
        '0 TRLR',
      ].join('\r\n'),
    );
    expect(persons[0].metadata).toEqual({
      nickname: 'Nan',
      aliases: 'Annie Smith',
      house: 'Red House',
    });
    expect(persons[0].sources).toEqual([{ title: 'Parish register', url: '', note: 'page 4' }]);
  });

  test.each(['5.5.1', '7.0'] as const)(
    '%s round-trips @ signs, tribe fields and source details',
    (version) => {
      const ann = person('Ann', {
        first_name: 'Ann',
        last_name: 'Doe',
        metadata: {
          nickname: 'A@@B',
          aliases: 'Alias @ Home',
          clan: 'Abamucheka',
          tribe: 'Marachi',
          house: 'A@B',
        },
      });
      const source = {
        id: 's1',
        tree_id: 't',
        person_id: 'Ann',
        title: 'Register @ home',
        url: 'https://example.test/@@record',
        note: 'See @note',
        created_at: '',
      };
      const text = toGedcom([ann], [], version, [source]);
      expect(text).toContain('2 TYPE belong:tribe');
      const back = parseGedcom(text);
      expect(back.persons[0].metadata).toEqual({
        nickname: 'A@@B',
        aliases: 'Alias @ Home',
        clan: 'Abamucheka',
        tribe: 'Marachi',
        house: 'A@B',
      });
      expect(back.persons[0].sources).toEqual([
        {
          title: 'Register @ home',
          url: 'https://example.test/@@record',
          note: 'See @note',
        },
      ]);
    },
  );

  test('FACT Species stays a custom fact, and citations keep their own notes', () => {
    const { persons } = parseGedcom(
      [
        '0 HEAD',
        '0 @I1@ INDI',
        '1 NAME Ann /Doe/',
        '1 FACT Homo sapiens',
        '2 TYPE Species',
        '1 FACT Archivist',
        '2 TYPE Occupation',
        '1 FACT Legacy',
        '2 TYPE Tribe',
        '1 SOUR @S1@',
        '2 NOTE Citation page 4',
        '0 @S1@ SOUR',
        '1 TITL Parish register',
        '1 NOTE Shared source note',
        '0 TRLR',
      ].join('\r\n'),
    );
    expect(persons[0].metadata).toEqual({
      fact_species: 'Homo sapiens',
      occupation: 'Archivist',
      clan: 'Legacy',
    });
    expect(persons[0].metadata.species).toBeUndefined();
    expect(persons[0].sources).toEqual([
      {
        title: 'Parish register',
        url: '',
        note: 'Shared source note\n\nCitation page 4',
      },
    ]);
  });

  test('custom field keys are stable after truncation', () => {
    const type = `${'a'.repeat(39)} b`;
    const { persons } = parseGedcom(
      ['0 HEAD', '0 @I1@ INDI', '1 NAME Ann', '1 FACT Value', `2 TYPE ${type}`, '0 TRLR'].join(
        '\r\n',
      ),
    );
    expect(persons[0].metadata['a'.repeat(39)]).toBe('Value');
    expect(Object.keys(persons[0].metadata)).toEqual(['a'.repeat(39)]);
  });

  test('matches an imported person to an existing one', () => {
    const existing = [
      person('1', { first_name: 'Zoë', last_name: 'Doe', date_of_birth: '1900' }),
      person('2', { first_name: 'Sam', last_name: 'Doe' }),
      person('3', { first_name: 'Sam', last_name: 'Doe' }),
    ];
    const match = (first_name: string, date_of_birth = '') =>
      findMatch(
        {
          first_name,
          last_name: 'doe',
          date_of_birth,
          gender: '',
          date_of_death: '',
          is_deceased: false,
          metadata: {},
        },
        existing,
      )?.id;
    expect(match('zoe', '1901-04-01')).toBe('1');
    expect(match('zoe', '1950')).toBeUndefined();
    expect(match('sam')).toBeUndefined();
  });
});

describe('book', () => {
  const ada = person('ada', {
    first_name: 'Ada',
    last_name: 'Lovelace',
    date_of_birth: '1815-12-10',
    metadata: { house: 'Red House', aliases: 'Augusta\nCountess' },
  });
  const grace = person('grace', {
    first_name: 'Grace',
    last_name: 'Hopper',
    date_of_birth: '1906-12-09',
  });
  const f = new Family([grace, ada], []);
  const memory = (id: string, personId: string, title: string, date: string) => ({
    id,
    type: 'custom',
    title,
    date,
    body: 'A memory',
    pinned: false,
    author: null,
    person_ids: [personId],
    created_at: '',
  });
  const place = {
    id: 'p1',
    tree_id: 't',
    name: 'Enango',
    address: '',
    notes: 'Family home',
    residences: [{ person_id: 'ada', from_date: '1815', to_date: '1852' }],
  };
  const source = {
    id: 's1',
    tree_id: 't',
    person_id: 'ada',
    title: 'Notes',
    url: '',
    note: '',
    created_at: '',
  };
  const field = {
    id: 'f1',
    tree_id: 't',
    key: 'house',
    label: 'House',
    hint: '',
    position: 1,
    created_at: '',
  };
  const build = (options = DEFAULT_BOOK_OPTIONS) =>
    buildBook(
      {
        tree: { name: 'Test family', description: 'A history' },
        family: f,
        memories: [memory('m2', 'ada', 'Later', '1850'), memory('m1', 'ada', 'Earlier', '1840')],
        places: [place],
        sources: [source],
        fields: [field],
      },
      options,
      new Date('2026-01-02'),
    );

  test('orders chapters by birth and packs in details, stories, sources and places', () => {
    const book = build();
    expect(book.title).toBe('Test family');
    expect(book.chapters.map((c) => c.name)).toEqual(['Ada Lovelace', 'Grace Hopper']);
    const first = book.chapters[0];
    expect(first.aliases).toEqual(['Augusta', 'Countess']);
    expect(first.details).toContainEqual({ label: 'House', value: 'Red House' });
    expect(first.stories.map((s) => s.title)).toEqual(['Earlier', 'Later']);
    expect(first.sources).toHaveLength(1);
    expect(book.places[0].residents).toEqual([{ name: 'Ada Lovelace', from: '1815', to: '1852' }]);
    expect(book.counts).toEqual({ people: 2, stories: 2, sources: 1, places: 1 });
  });

  test('respects the section toggles', () => {
    const book = build({
      ...DEFAULT_BOOK_OPTIONS,
      details: false,
      stories: false,
      sources: false,
      places: false,
    });
    expect(book.chapters[0].details).toEqual([]);
    expect(book.chapters[0].stories).toEqual([]);
    expect(book.chapters[0].sources).toEqual([]);
    expect(book.places).toEqual([]);
    expect(book.chapters[0].aliases).toEqual(['Augusta', 'Countess']);
  });
});

describe('print', () => {
  const setup: PrintSetup = {
    paper: 'a4',
    landscape: true,
    margin: 10,
    overlap: 10,
    cols: 3,
    rows: 2,
  };
  const scene = { x: -50, y: 20, width: 3000, height: 900 };

  test('tiles cover the whole tree and overlap', () => {
    const { pages, scale, area } = paginate(scene, setup);
    expect(pages).toHaveLength(6);
    const [first, last] = [pages[0].region, pages[5].region];
    expect(first.x).toBeLessThanOrEqual(scene.x + 1e-6);
    expect(first.y).toBeLessThanOrEqual(scene.y + 1e-6);
    expect(last.x + last.width).toBeGreaterThanOrEqual(scene.x + scene.width - 1e-6);
    expect(last.y + last.height).toBeGreaterThanOrEqual(scene.y + scene.height - 1e-6);
    expect((first.x + first.width - pages[1].region.x) * scale).toBeCloseTo(10);
    expect(first.width * scale).toBeCloseTo(area.w);
  });

  test('sheets that would be blank are left out', () => {
    const tall = { x: 0, y: 0, width: 100, height: 1000 };
    const { cols, rows, pages } = paginate(tall, {
      paper: 'a4',
      landscape: true,
      margin: 10,
      overlap: 10,
      cols: 3,
      rows: 2,
    });
    expect([cols, rows, pages.length]).toEqual([1, 2, 2]);
  });

  test('the drawing escapes names and honours the toggles', () => {
    const f = new Family(
      [person('a', { first_name: '<b>&', metadata: { notes: 'Secret' } }), person('b')],
      [rel('a', 'spouse', 'b')],
    );
    const o = {
      photos: true,
      dates: true,
      ages: true,
      clans: true,
      notes: false,
      pets: true,
      horizontal: false,
    };
    const draw = (extra = {}) =>
      buildScene(f, autoLayout(f, 'TB'), new Map(), { ...o, hidden: new Set<string>(), ...extra })
        .body;
    expect(draw()).toContain('&#60;b&#62;&#38;');
    expect(draw()).not.toContain('Secret');
    expect(draw({ notes: true })).toContain('Secret');
    expect(draw()).toContain('#C4748A');
    // Ages read the same as on the canvas: a number, for the living and the dead.
    const aged = buildScene(
      new Family(
        [
          person('dead', { date_of_birth: '1931', date_of_death: '2014', is_deceased: true }),
          person('alive', { date_of_birth: '1950' }),
        ],
        [],
      ),
      { dead: { x: 0, y: 0 }, alive: { x: 300, y: 0 } },
      new Map(),
      { ...o, ages: true, hidden: new Set<string>() },
    ).body;
    expect(aged).toContain('>83</text>');
    expect(aged).toContain(`>${ageOf(person('alive', { date_of_birth: '1950' }))!.years}</text>`);
    expect(aged).not.toMatch(/lived|yrs/);
    // A long title is set smaller and cut, so it stays on the page.
    expect(draw({ title: 'Were' })).toContain('font-size="34"');
    const long = draw({ title: 'Wolfeschlegelstein '.repeat(12) });
    expect(long).toContain('font-size="18"');
    expect(long).toContain('…');
    expect(draw({ hidden: new Set(['b']) })).not.toContain('#C4748A');
  });
});

describe('media URLs', () => {
  test('prefixes API paths but leaves absolute and protocol-relative URLs alone', () => {
    expect(mediaUrl('/api/media/abc')).toBe('http://localhost:5090/api/media/abc');
    expect(mediaUrl('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
    expect(mediaUrl('//images.example.com/a.jpg')).toBe('//images.example.com/a.jpg');
    expect(mediaUrl('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
  });
});
