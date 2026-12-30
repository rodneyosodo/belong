export type MatchPerson = {
  id: string;
  tree_id: string;
  first_name: string;
  last_name: string;
  gender: string;
  date_of_birth: string;
  metadata?: Record<string, unknown> | null;
};

export type MatchRule = {
  person_a_id: string;
  person_b_id: string;
  relation: 'same' | 'different';
};

const clean = (text: unknown) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

export type BirthDate =
  | { kind: 'range'; min: number; max: number; month: number | null; day: number | null }
  | { kind: 'unknown'; text: string };

const monthOf = (word: string) => MONTHS[word.toLowerCase().slice(0, 3)] ?? null;

function unusableDate(value: unknown): BirthDate {
  return { kind: 'unknown', text: clean(value) || String(value ?? '').trim() };
}

/**
 * Reads the date forms the app stores: 1960, 0960, 1960-05-14, 14 May 1960, May 1960,
 * 1940s, and optional c./about/before/after qualifiers. A non-empty value that cannot be
 * read stays "unknown" rather than becoming a missing date that matches everyone.
 */
export function parseBirthDate(value: unknown): BirthDate | null {
  const raw = String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  if (!raw) return null;

  let qualifier: '' | 'about' | 'before' | 'after' = '';
  let text = raw;
  const prefix = text.match(
    /^(circa|about|before|after|ca\.?|c\.?|abt\.?|bef\.?|aft\.?|est\.?|cal\.?|~)\s*/,
  );
  if (prefix) {
    const word = prefix[1];
    qualifier = word.startsWith('bef') ? 'before' : word.startsWith('aft') ? 'after' : 'about';
    text = text.slice(prefix[0].length).trim();
  }

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;
  let decade = false;

  let match = text.match(/^(\d{3,4})s$/);
  if (match) {
    year = Number(match[1]);
    decade = true;
    if (!qualifier) qualifier = 'about';
  }
  if (year === null) {
    match = text.match(/^(\d{3,4})$/);
    if (match) year = Number(match[1]);
  }
  if (year === null) {
    match = text.match(/^(\d{3,4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
      day = match[3] ? Number(match[3]) : null;
    }
  }
  if (year === null) {
    match = text.match(/^(?:(\d{1,2})\s+)?([a-z]{3,9})\.?\s+(\d{3,4})$/);
    if (match) {
      month = monthOf(match[2]);
      if (month) {
        year = Number(match[3]);
        day = match[1] ? Number(match[1]) : null;
      }
    }
  }
  if (year === null) {
    match = text.match(/^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{3,4})$/);
    if (match) {
      month = monthOf(match[1]);
      if (month) {
        year = Number(match[3]);
        day = Number(match[2]);
      }
    }
  }
  if (year === null) {
    match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{3,4})$/);
    if (match) {
      const [a, b] = [Number(match[1]), Number(match[2])];
      if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
        year = Number(match[3]);
        month = a;
        day = b;
      } else if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
        year = Number(match[3]);
        month = b;
        day = a;
      }
    }
  }
  if (year === null) return unusableDate(value);
  if (month !== null && (month < 1 || month > 12)) return unusableDate(value);
  if (day !== null && (day < 1 || day > 31)) return unusableDate(value);

  let min = year;
  let max = decade ? year + 9 : year;
  if (decade) {
    month = null;
    day = null;
  }
  if (qualifier === 'before') {
    max = min - 1;
    min = Number.NEGATIVE_INFINITY;
    month = null;
    day = null;
  } else if (qualifier === 'after') {
    min = max + 1;
    max = Number.POSITIVE_INFINITY;
    month = null;
    day = null;
  } else if (qualifier === 'about' && !decade) {
    min = year - 5;
    max = year + 5;
  }
  return { kind: 'range', min, max, month, day };
}

function datesCompatible(a: BirthDate, b: BirthDate): boolean {
  if (a.kind === 'unknown' || b.kind === 'unknown') {
    return a.kind === 'unknown' && b.kind === 'unknown' && a.text === b.text;
  }
  if (a.max < b.min || b.max < a.min) return false;
  if (a.month !== null && b.month !== null && a.month !== b.month) return false;
  if (a.day !== null && b.day !== null && a.day !== b.day) return false;
  return true;
}

function nameKey(p: MatchPerson): string {
  return clean(`${p.first_name} ${p.last_name}`);
}

function looksLikePet(p: MatchPerson): boolean {
  return !!p.metadata?.species;
}

const genderOf = (p: MatchPerson) => p.gender.trim().toLowerCase();

type Component = {
  trees: Set<string>;
  members: string[];
  genders: Set<string>;
  pets: Set<boolean>;
  births: BirthDate[];
};

function canShareGroup(a: Component, b: Component): boolean {
  for (const tree of a.trees) if (b.trees.has(tree)) return false;
  for (const petA of a.pets) for (const petB of b.pets) if (petA !== petB) return false;
  for (const genderA of a.genders) {
    for (const genderB of b.genders) if (genderA !== genderB) return false;
  }
  for (const birthA of a.births) {
    for (const birthB of b.births) if (!datesCompatible(birthA, birthB)) return false;
  }
  return true;
}

function mergeComponent(target: Component, source: Component) {
  for (const tree of source.trees) target.trees.add(tree);
  target.members.push(...source.members);
  for (const gender of source.genders) target.genders.add(gender);
  for (const pet of source.pets) target.pets.add(pet);
  target.births.push(...source.births);
}

/**
 * Works out which people across source trees are the same person.
 *
 * Exact names plus compatible birth dates match automatically, comparing constraints across
 * the whole group so an undated record cannot bridge conflicting people. Manual "same" rules
 * override date and gender differences but never a stored "different" rule. Two people from
 * the same source tree are never folded together. The canonical id is the copy from the
 * earliest source.
 */
export function resolveMatches(
  persons: MatchPerson[],
  rules: MatchRule[] = [],
): Map<string, string> {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const parent = new Map<string, string>(persons.map((p) => [p.id, p.id]));
  const components = new Map<string, Component>();
  const different = new Set<string>();

  for (const person of persons) {
    const birth = parseBirthDate(person.date_of_birth);
    components.set(person.id, {
      trees: new Set([person.tree_id]),
      members: [person.id],
      genders: new Set(genderOf(person) ? [genderOf(person)] : []),
      pets: new Set([looksLikePet(person)]),
      births: birth ? [birth] : [],
    });
  }

  for (const rule of rules) {
    if (!byId.has(rule.person_a_id) || !byId.has(rule.person_b_id)) continue;
    if (rule.relation === 'different') different.add(pairKey(rule.person_a_id, rule.person_b_id));
  }

  const find = (id: string): string => {
    const up = parent.get(id)!;
    if (up === id) return id;
    const root = find(up);
    parent.set(id, root);
    return root;
  };

  const union = (a: string, b: string, mode: 'manual' | 'auto'): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return true;
    const ca = components.get(ra)!;
    const cb = components.get(rb)!;
    for (const tree of ca.trees) if (cb.trees.has(tree)) return false;
    if (mode === 'auto' && !canShareGroup(ca, cb)) return false;
    for (const memberA of ca.members) {
      for (const memberB of cb.members) {
        if (different.has(pairKey(memberA, memberB))) return false;
      }
    }
    // Keep the earlier person's root, so the canonical choice follows source order.
    parent.set(rb, ra);
    mergeComponent(ca, cb);
    components.delete(rb);
    return true;
  };

  for (const rule of rules) {
    if (rule.relation !== 'same') continue;
    const { person_a_id: a, person_b_id: b } = rule;
    if (!byId.has(a) || !byId.has(b)) continue;
    union(a, b, 'manual');
  }

  const groups = new Map<string, MatchPerson[]>();
  for (const person of persons) {
    const key = nameKey(person);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(person);
    else groups.set(key, [person]);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j];
        if (a.tree_id === b.tree_id) continue;
        if (find(a.id) === find(b.id)) continue;
        union(a.id, b.id, 'auto');
      }
    }
  }

  const canonical = new Map<string, string>();
  for (const person of persons) {
    const root = find(person.id);
    if (!canonical.has(root)) canonical.set(root, person.id);
  }
  return new Map(persons.map((p) => [p.id, canonical.get(find(p.id))!]));
}
