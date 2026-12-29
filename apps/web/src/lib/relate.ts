import type { NewRelation } from '@/hooks/use-tree';

import type { Person } from './api';
import { lineageOf, type Family } from './family';

export type RelativeKind =
  | 'child'
  | 'adopted'
  | 'step-child'
  | 'parent'
  | 'adopted-parent'
  | 'step-parent'
  | 'spouse'
  | 'sibling'
  | 'half-sibling'
  | 'pet'
  | 'none';

export const birthParents = (family: Family, id: string) =>
  family.parents(id).filter((l) => lineageOf(l.rel.type) === 'birth');

/** The connections that make `id` a relative of `person`. */
export function relationsFor(
  family: Family,
  person: Person,
  kind: RelativeKind,
  id: string,
  { otherParent = '', sharedParent = '' } = {},
): NewRelation[] {
  const parentOf = (a: string, b: string, type: string) => ({
    person_a_id: a,
    person_b_id: b,
    type,
  });
  switch (kind) {
    case 'pet':
    case 'none':
      return [];
    case 'child':
    case 'adopted':
      return [person.id, otherParent].filter(Boolean).map((p) => parentOf(p, id, kind));
    case 'step-child':
      return [parentOf(person.id, id, kind)];
    case 'parent':
    case 'adopted-parent':
    case 'step-parent':
      return [parentOf(id, person.id, kind)];
    case 'spouse':
      return [parentOf(person.id, id, 'spouse')];
    default: {
      // Siblings share parents. Without any on the tree, record the sibling link itself.
      const birth = birthParents(family, person.id);
      const shared = kind === 'sibling' ? birth : birth.filter((l) => l.id === sharedParent);
      return shared.length > 0
        ? shared.map((l) => parentOf(l.id, id, 'child'))
        : [parentOf(person.id, id, kind)];
    }
  }
}

/** The clan a new relative most likely belongs to: a brother's or sister's, or the father's. */
export function likelyClan(
  family: Family,
  person: Person,
  kind: RelativeKind,
  otherParent = '',
): string {
  const clanOf = (p?: Person) => String(p?.metadata.clan ?? '');
  if (kind === 'sibling') return clanOf(person);
  if (kind !== 'child') return '';
  const father = [person, family.byId.get(otherParent)].find((p) => p?.gender === 'male');
  return clanOf(father);
}
