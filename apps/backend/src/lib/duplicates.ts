import { parseDate, type FamilyDate } from './dates';
import { isPet, type Family } from './family';
import type { Person } from './types';

export type Duplicate = { a: Person; b: Person; reasons: string[]; score: number };

export const pairKey = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);

const clean = (text: unknown) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Whether two words differ by at most one letter added, dropped, changed or swapped. */
function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return (
    x.slice(1) === y ||
    x === y.slice(1) ||
    x.slice(1) === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}

type Card = {
  p: Person;
  first: string;
  firsts: string[];
  lasts: string[];
  born: FamilyDate | null;
  died: FamilyDate | null;
};

const cardOf = (p: Person): Card => {
  const first = clean(p.first_name);
  const words = [first.split(' ')[0], clean(p.metadata.nickname).split(' ')[0]];
  const aliasFirsts: string[] = [];
  const aliasLasts: string[] = [];
  for (const alias of String(p.metadata.aliases ?? '').split(/\r?\n/)) {
    const parts = clean(alias).split(' ').filter(Boolean);
    if (parts.length === 0) continue;
    aliasFirsts.push(parts[0]);
    if (parts.length > 1) aliasLasts.push(parts[parts.length - 1]);
  }
  return {
    p,
    first,
    firsts: [...new Set([...words, ...aliasFirsts].filter(Boolean))],
    lasts: [
      ...new Set(
        [clean(p.last_name), clean(p.metadata.maiden_name), ...aliasLasts].filter(Boolean),
      ),
    ],
    born: parseDate(p.date_of_birth),
    died: parseDate(p.date_of_death),
  };
};

/** Years apart, or null when either is unknown. `limit` is how far the dates may honestly differ. */
function compareDates(x: FamilyDate | null, y: FamilyDate | null) {
  if (!x || !y) return null;
  const vague = !!(x.qualifier || y.qualifier || x.decade || y.decade);
  const exact = !vague && !!x.day && x.year === y.year && x.month === y.month && x.day === y.day;
  const clash =
    !vague &&
    x.year === y.year &&
    !!x.month &&
    !!y.month &&
    x.month !== y.month &&
    (!!x.day || !!y.day);
  return { apart: Math.abs(x.year - y.year), limit: vague ? 10 : 2, vague, exact, clash };
}

function compare(x: Card, y: Card, family: Family): Duplicate | null {
  const [a, b] = [x.p, y.p];
  if (isPet(a) !== isPet(b)) return null;
  if (a.gender && b.gender && a.gender !== b.gender) return null;

  const sameFirst = x.first === y.first || x.firsts.some((f) => y.firsts.includes(f));
  if (!sameFirst && !x.firsts.some((f) => y.firsts.some((g) => nearly(f, g)))) return null;
  const known = x.lasts.length > 0 && y.lasts.length > 0;
  const sameLast = x.lasts.some((l) => y.lasts.includes(l));
  if (known && !sameLast && !x.lasts.some((l) => y.lasts.some((m) => nearly(l, m)))) return null;

  const reasons: string[] = [sameFirst && sameLast ? 'Same name' : 'Similar name'];
  let score = (sameFirst ? 2 : 1) + (sameLast ? 2 : known ? 1 : 0);

  for (const [field, word] of [
    ['born', 'birth'],
    ['died', 'death'],
  ] as const) {
    const dates = compareDates(x[field], y[field]);
    if (!dates) continue;
    if (dates.apart > dates.limit) return null;
    if (dates.exact) {
      score += 3;
      reasons.push(`same ${word} date`);
    } else if (dates.apart === 0 && !dates.clash) {
      score += dates.vague ? 1 : 2;
      reasons.push(`same ${word} year`);
    } else if (!dates.clash) {
      score += dates.vague ? 0 : 1;
    }
  }
  const place = clean(a.metadata.birth_place);
  if (place && place === clean(b.metadata.birth_place)) {
    score += 1;
    reasons.push('same birthplace');
  }

  // Relatives count when they are the same person, or have the same name on both sides.
  const names = (links: { person: Person }[]) =>
    new Map(links.map((l) => [clean(`${l.person.first_name} ${l.person.last_name}`), l.person]));
  for (const [of, word] of [
    [family.parents, 'parent'],
    [family.spouses, 'partner'],
    [family.children, 'child'],
  ] as const) {
    const [mine, theirs] = [names(of(a.id)), names(of(b.id))];
    const shared = [...mine.keys()].filter((n) => n && theirs.has(n));
    if (shared.length === 0) continue;
    score += 2;
    reasons.push(`same ${word}`);
  }
  // A first name alone says little, and a full name alone is worth a look but not a claim.
  return score >= 4 ? { a, b, reasons, score } : null;
}

/** Pairs that may be the same person entered twice, most likely first. */
export function findDuplicates(family: Family, distinct: Set<string>): Duplicate[] {
  // Only people who share a first name or a surname, give or take a letter, are compared.
  const groups = new Map<string, Card[]>();
  for (const p of family.persons) {
    const card = cardOf(p);
    if (card.firsts.length === 0) continue;
    for (const f of card.firsts) {
      // Index exact names and every one-letter deletion, so any single edit or swap
      // accepted by `nearly` still puts both cards in a shared bucket.
      const keys = new Set<string>([f]);
      for (let i = 0; i < f.length; i++) keys.add(`${f.slice(0, i)}${f.slice(i + 1)}`);
      for (const key of keys) {
        if (!key) continue;
        const list = groups.get(key);
        if (list) list.push(card);
        else groups.set(key, [card]);
      }
    }
  }
  const seen = new Set<string>();
  const found: Duplicate[] = [];
  const ancestors = new Map<string, Map<string, number>>();
  const above = (id: string) => {
    if (!ancestors.has(id)) ancestors.set(id, family.ancestors(id));
    return ancestors.get(id)!;
  };
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [x, y] = [group[i], group[j]];
        const match = compare(x, y, family);
        if (!match) continue;
        const key = pairKey(x.p.id, y.p.id);
        if (seen.has(key) || distinct.has(key)) continue;
        seen.add(key);
        // Namesakes in a direct line, and couples, are two people.
        if (above(x.p.id).has(y.p.id) || above(y.p.id).has(x.p.id)) continue;
        if (family.spouses(x.p.id).some((s) => s.id === y.p.id)) continue;
        found.push(match);
      }
    }
  }
  return found.toSorted((m, n) => n.score - m.score);
}
