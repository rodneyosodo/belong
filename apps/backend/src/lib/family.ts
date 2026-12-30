import { parseDate } from './dates';
import type { Person, Relationship } from './types';

// Lineage rows all read "person_a is a parent of person_b", whatever the type is called.
const LINEAGE: Record<string, 'birth' | 'adopted' | 'step'> = {
  parent: 'birth',
  child: 'birth',
  adopted: 'adopted',
  'adopted-parent': 'adopted',
  'step-parent': 'step',
  'step-child': 'step',
};

export const lineageOf = (type: string) => LINEAGE[type];

export type Link = { id: string; person: Person; rel: Relationship };

export const isPet = (p: Person) => !!p.metadata?.species;

type Named = Pick<Person, 'first_name' | 'last_name'> & { metadata?: Record<string, unknown> };

/** Every name in the order it is said. People can have as many as they like in the middle. */
export const fullName = (p: Named) =>
  [p.first_name, String(p.metadata?.middle_name ?? ''), p.last_name]
    .map((n) => n.trim())
    .filter(Boolean)
    .join(' ');

export const nameOf = (p: Named) => fullName(p) || 'Unnamed';

export const isUnnamed = (p: Person) => ['', 'Unnamed'].includes(fullName(p));

export function splitName(name: string): Partial<Person> {
  const words = name.trim().split(/\s+/);
  const first_name = words.shift()!;
  const last_name = words.pop() ?? '';
  return { first_name, last_name, metadata: words.length ? { middle_name: words.join(' ') } : {} };
}

/** Eldest first. People without a birth date stay in the order they were added, at the end. */
export function isYounger(a: Person, b: Person): boolean {
  const born = (p: Person) => {
    const d = parseDate(p.date_of_birth);
    return d ? d.year * 10_000 + (d.month ?? 0) * 100 + (d.day ?? 0) : Infinity;
  };
  const [x, y] = [born(a), born(b)];
  return x === y ? a.created_at > b.created_at : x > y;
}

export const initialsOf = (p: Person) =>
  nameOf(p)
    .split(/\s+/)
    .filter((_, i, all) => i === 0 || i === all.length - 1)
    .map((w) => [...w][0])
    .join('')
    .toUpperCase();

export class Family {
  readonly persons: Person[];
  readonly relationships: Relationship[];
  readonly byId: Map<string, Person>;
  readonly relationshipById: Map<string, Relationship>;
  private up = new Map<string, Link[]>();
  private down = new Map<string, Link[]>();
  private side = new Map<string, Link[]>();
  private declaredSiblings = new Map<string, Link[]>();

  constructor(persons: Person[], relationships: Relationship[]) {
    this.persons = persons;
    this.relationships = relationships;
    this.byId = new Map(persons.map((p) => [p.id, p]));
    this.relationshipById = new Map(relationships.map((r) => [r.id, r]));
    const add = (map: Map<string, Link[]>, from: string, to: string, rel: Relationship) => {
      const person = this.byId.get(to);
      if (!person || !this.byId.has(from)) return;
      map.set(from, [...(map.get(from) ?? []), { id: to, person, rel }]);
    };
    for (const rel of relationships) {
      const { person_a_id: a, person_b_id: b } = rel;
      if (lineageOf(rel.type)) {
        add(this.up, b, a, rel);
        add(this.down, a, b, rel);
      } else {
        const map = rel.type === 'spouse' ? this.side : this.declaredSiblings;
        add(map, a, b, rel);
        add(map, b, a, rel);
      }
    }
  }

  parents = (id: string) => this.up.get(id) ?? [];
  children = (id: string) => this.down.get(id) ?? [];
  spouses = (id: string) => this.side.get(id) ?? [];

  siblings(id: string): { id: string; person: Person; half: boolean }[] {
    const birth = (x: string) => this.parents(x).filter((l) => lineageOf(l.rel.type) !== 'step');
    const mine = new Set(birth(id).map((l) => l.id));
    const found = new Map<string, { id: string; person: Person; half: boolean }>();
    for (const parent of mine) {
      for (const c of this.children(parent)) {
        if (c.id === id || found.has(c.id) || lineageOf(c.rel.type) === 'step') continue;
        const theirs = birth(c.id).map((l) => l.id);
        const shared = theirs.filter((x) => mine.has(x)).length;
        // Half only when both sets of parents are known and differ.
        const half = shared === 1 && theirs.length === 2 && mine.size === 2;
        found.set(c.id, { id: c.id, person: c.person, half });
      }
    }
    for (const l of this.declaredSiblings.get(id) ?? []) {
      if (!found.has(l.id)) {
        found.set(l.id, { id: l.id, person: l.person, half: l.rel.type === 'half-sibling' });
      }
    }
    return [...found.values()];
  }

  private walk(id: string, next: (id: string) => Link[]) {
    const depth = new Map([[id, 0]]);
    for (const current of depth.keys()) {
      for (const l of next(current)) {
        if (!depth.has(l.id)) depth.set(l.id, depth.get(current)! + 1);
      }
    }
    return depth;
  }

  /** Generations up to each ancestor, including the person themselves at 0. */
  ancestors = (id: string) => this.walk(id, this.parents);
  descendants = (id: string) => this.walk(id, this.children);

  /** Direct line of a person: ancestors, descendants, and the partners of all of them. */
  branch(id: string): Set<string> {
    const line = [...this.ancestors(id).keys(), ...this.descendants(id).keys()];
    const partners = [id, ...this.descendants(id).keys()].flatMap((x) =>
      this.spouses(x).map((s) => s.id),
    );
    return new Set([...line, ...partners, ...this.siblings(id).map((s) => s.id)]);
  }

  /** Number of generations covered by the longest line in the tree. */
  generations(): number {
    const memo = new Map<string, number>();
    const depth = (id: string, seen: Set<string>): number => {
      if (memo.has(id)) return memo.get(id)!;
      if (seen.has(id)) return 0;
      seen.add(id);
      const d = 1 + Math.max(0, ...this.parents(id).map((p) => depth(p.id, seen)));
      seen.delete(id);
      memo.set(id, d);
      return d;
    };
    return Math.max(0, ...this.persons.map((p) => depth(p.id, new Set())));
  }

  /** What `other` is to `id`: "grandmother", "second cousin once removed", "mother-in-law"… */
  kinship(id: string, other: string): string | null {
    if (id === other) return 'the same person';
    const person = this.byId.get(other);
    if (!person || !this.byId.has(id)) return null;
    const spouse = this.spouses(id).find((s) => s.id === other);
    if (spouse) return partnerWord(spouse.rel, person);
    const direct = [...this.parents(id), ...this.children(id)].find((l) => l.id === other);
    const kind = direct && lineageOf(direct.rel.type);

    const blood = this.bloodKinship(id, other);
    if (blood) {
      return kind === 'step' ? `step${blood}` : kind === 'adopted' ? `adoptive ${blood}` : blood;
    }
    // Through my partner: their relatives are my in-laws.
    for (const s of this.spouses(id)) {
      const via = this.bloodKinship(s.id, other);
      if (via) return /^(son|daughter|child)$/.test(via) ? `step${via}` : inLaw(via);
    }
    // Through their partner: whoever married my relatives.
    for (const s of this.spouses(other)) {
      const via = this.bloodKinship(id, s.id);
      if (!via) continue;
      const mine = this.bloodKinship(id, s.id, person)!;
      if (/(father|mother|parent)$/.test(via)) return `step${mine}`;
      return /uncle|aunt/.test(mine) ? `${mine} by marriage` : inLaw(mine);
    }
    return null;
  }

  private bloodKinship(id: string, other: string, gender = this.byId.get(other)!): string | null {
    const mine = this.ancestors(id);
    const theirs = this.ancestors(other);
    let best: [number, number] | null = null;
    for (const [ancestor, up] of mine) {
      const down = theirs.get(ancestor);
      if (down !== undefined && (!best || up + down < best[0] + best[1])) best = [up, down];
    }
    const sibling = this.siblings(id).find((s) => s.id === other);
    if (sibling && (!best || (best[0] === 1 && best[1] === 1))) {
      return (sibling.half ? 'half-' : '') + word(gender, 'brother', 'sister', 'sibling');
    }
    // Declared sibling links connect people indirectly even when no parent is recorded.
    let viaSibling: [number, number] | null = null;
    for (const sib of this.declaredSiblings.get(id) ?? []) {
      const down = this.descendants(sib.id).get(other);
      if (down !== undefined && down > 0) {
        viaSibling = [1, down + 1];
        break;
      }
      const up = this.ancestors(sib.id).get(other);
      if (up !== undefined && up > 0) {
        viaSibling = [up, 0];
        break;
      }
    }
    if (!viaSibling) {
      for (const [ancestor, up] of this.ancestors(id)) {
        if (ancestor === id) continue;
        if (this.declaredSiblings.get(ancestor)?.some((s) => s.id === other)) {
          viaSibling = [up + 1, 1];
          break;
        }
      }
    }
    if (viaSibling && (!best || viaSibling[0] + viaSibling[1] < best[0] + best[1])) {
      best = viaSibling;
    }
    if (!best) return null;
    return describe(best[0], best[1], gender);
  }
}

function word(p: Person, male: string, female: string, neutral: string) {
  return p.gender === 'male' ? male : p.gender === 'female' ? female : neutral;
}

const inLaw = (relation: string) => `${relation}-in-law`;

function partnerWord(rel: Relationship, p: Person) {
  const status = rel.metadata?.status;
  if (status === 'partner') return 'partner';
  return (status === 'divorced' ? 'former ' : '') + word(p, 'husband', 'wife', 'spouse');
}

const greats = (n: number) => 'great-'.repeat(Math.max(0, n));

const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
const TIMES = ['', ' once removed', ' twice removed'];

/** `up` generations from me to the shared ancestor, then `down` to them. */
function describe(up: number, down: number, p: Person): string {
  if (down === 0) {
    const parent = word(p, 'father', 'mother', 'parent');
    return up === 1 ? parent : `${greats(up - 2)}grand${parent}`;
  }
  if (up === 0) {
    const child = word(p, 'son', 'daughter', 'child');
    return down === 1 ? child : `${greats(down - 2)}grand${child}`;
  }
  if (up === 1 && down === 1) return word(p, 'brother', 'sister', 'sibling');
  if (down === 1) return greats(up - 2) + word(p, 'uncle', 'aunt', 'aunt or uncle');
  if (up === 1) return greats(down - 2) + word(p, 'nephew', 'niece', 'niece or nephew');
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  return `${ORDINALS[degree] ?? `${degree}th`} cousin${TIMES[removed] ?? ` ${removed} times removed`}`;
}

/** How complete a profile is, and the most useful thing to add next. */
export function completeness(p: Person, family: Family, memories: number) {
  const meta = p.metadata ?? {};
  const steps: [boolean, number, string][] = [
    [!!p.first_name && p.first_name !== 'Unnamed', 20, 'a name'],
    [!!p.avatar_url, 20, 'a photo'],
    [!!p.date_of_birth, 20, 'a birth date'],
    [memories > 0, 15, 'a first memory'],
    [family.parents(p.id).length > 0 || isPet(p), 10, 'their parents'],
    [!!(meta.notes || p.bio), 10, 'a few notes'],
    [!!(meta.birth_place || meta.occupation || isPet(p)), 5, 'a birthplace or occupation'],
  ];
  return {
    percent: steps.reduce((sum, [done, weight]) => sum + (done ? weight : 0), 0),
    next: steps.find(([done]) => !done)?.[2] ?? null,
  };
}

/** Cuts a name to `max` characters, never through the middle of one. */
export function shorten(name: string, max: number): string {
  const chars = [...name];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : name;
}
