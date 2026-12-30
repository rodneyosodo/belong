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
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

type Birth = { year: number; month: number | null; day: number | null };

/** Pulls out whatever birth date parts are written, so "1960", "May 1960" and "14 May 1960" compare. */
export function parseBirthDate(value: unknown): Birth | null {
  const raw = String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
  const text = clean(value);
  if (!text) return null;
  const yearMatch = text.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  if (!yearMatch) return null;
  const year = Number(yearMatch[1]);
  const iso = raw.match(/\b(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?\b/);
  if (iso) {
    const month = Number(iso[2]);
    const day = iso[3] ? Number(iso[3]) : null;
    if (month >= 1 && month <= 12) return { year, month, day };
  }
  const tokens = text.split(' ');
  const monthAt = tokens.findIndex((token) => token in MONTHS);
  if (monthAt >= 0) {
    const month = MONTHS[tokens[monthAt]];
    const nearby = [tokens[monthAt - 1], tokens[monthAt + 1]]
      .map((t) => (t && /^\d{1,2}$/.test(t) ? Number(t) : null))
      .filter((n): n is number => n !== null && n >= 1 && n <= 31);
    return { year, month, day: nearby[0] ?? null };
  }
  const numeric = raw.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](1[0-9]{3}|20[0-9]{2})\b/);
  if (numeric) {
    const [a, b] = [Number(numeric[1]), Number(numeric[2])];
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) return { year, month: a, day: b };
    if (b >= 1 && b <= 12 && a >= 1 && a <= 31) return { year, month: b, day: a };
  }
  return { year, month: null, day: null };
}

function datesCompatible(a: Birth | null, b: Birth | null): boolean {
  // A missing date on one side is not a disagreement. Known parts must not clash.
  if (!a || !b) return true;
  if (a.year !== b.year) return false;
  if (a.month && b.month && a.month !== b.month) return false;
  if (a.day && b.day && a.day !== b.day) return false;
  return true;
}

function nameKey(p: MatchPerson): string {
  return clean(`${p.first_name} ${p.last_name}`);
}

function looksLikePet(p: MatchPerson): boolean {
  return !!p.metadata?.species;
}

/**
 * Works out which people across source trees are the same person.
 *
 * Exact names plus compatible birth dates match automatically. Manual "same" rules force a
 * match, manual "different" rules keep a pair apart, and two people from the same source tree
 * are never folded together. The canonical id is the copy from the earliest source.
 */
export function resolveMatches(
  persons: MatchPerson[],
  rules: MatchRule[] = [],
): Map<string, string> {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const parent = new Map<string, string>(persons.map((p) => [p.id, p.id]));
  const trees = new Map<string, Set<string>>(persons.map((p) => [p.id, new Set([p.tree_id])]));
  const different = new Set<string>();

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

  const union = (a: string, b: string): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return true;
    const [ta, tb] = [trees.get(ra)!, trees.get(rb)!];
    for (const tree of ta) if (tb.has(tree)) return false;
    // Keep the earlier person's root, so the canonical choice follows source order.
    parent.set(rb, ra);
    for (const tree of tb) ta.add(tree);
    return true;
  };

  for (const rule of rules) {
    if (rule.relation !== 'same') continue;
    const { person_a_id: a, person_b_id: b } = rule;
    if (!byId.has(a) || !byId.has(b) || different.has(pairKey(a, b))) continue;
    union(a, b);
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
        if (different.has(pairKey(a.id, b.id))) continue;
        if (find(a.id) === find(b.id)) continue;
        if (looksLikePet(a) !== looksLikePet(b)) continue;
        if (a.gender && b.gender && a.gender !== b.gender) continue;
        if (!datesCompatible(parseBirthDate(a.date_of_birth), parseBirthDate(b.date_of_birth)))
          continue;
        union(a.id, b.id);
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
