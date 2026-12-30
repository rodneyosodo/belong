import type { Person } from './api';
import { formatDate } from './dates';

/** Extra details kept in a person's metadata, in the order they are shown. */
export const DETAILS: [string, string][] = [
  ['middle_name', 'Other names'],
  ['clan', 'Clan'],
  ['aliases', 'Also known as'],
  ['maiden_name', 'Birth surname'],
  ['nickname', 'Known as'],
  ['birth_place', 'Birthplace'],
  ['death_place', 'Place of death'],
  ['occupation', 'Occupation'],
  ['education', 'Education'],
  ['nationality', 'Nationality'],
  ['religion', 'Religion'],
  ['contact', 'Contact'],
];

/** Shown with the name; the rest sits under More details. */
const MAIN = ['middle_name', 'clan'];
export const MAIN_DETAILS = DETAILS.filter(([key]) => MAIN.includes(key));
export const MORE_DETAILS = DETAILS.filter(([key]) => !MAIN.includes(key));

const LABELS: Record<string, string> = {
  first_name: 'First name',
  last_name: 'Last name',
  gender: 'Gender',
  date_of_birth: 'Birth date',
  date_of_death: 'Death date',
  is_deceased: 'Living or deceased',
  avatar_url: 'Photo',
  bio: 'Notes',
  'metadata.notes': 'Notes',
  'metadata.species': 'Kind of animal',
  'metadata.owner_id': 'Owner',
  ...Object.fromEntries(DETAILS.map(([key, label]) => [`metadata.${key}`, label])),
};

export const MERGE_FIELDS = Object.keys(LABELS).filter(
  (f) => !['bio', 'is_deceased', 'metadata.owner_id'].includes(f),
);

export const labelOf = (field: string, custom: { key: string; label: string }[] = []) => {
  if (LABELS[field]) return LABELS[field];
  const key = field.startsWith('metadata.') ? field.slice('metadata.'.length) : '';
  const fieldDef = custom.find((f) => f.key === key);
  if (fieldDef) return fieldDef.label;
  return field.replace('metadata.', '').replaceAll('_', ' ');
};

export function readField(p: Person, field: string): string {
  if (field === 'metadata.notes') return String(p.metadata.notes || p.bio || '');
  const value = field.startsWith('metadata.')
    ? p.metadata[field.slice('metadata.'.length)]
    : p[field as keyof Person];
  return String(value ?? '');
}

/** Turns `{ 'metadata.notes': … }` into the nested shape the API takes. */
export function toPatch(values: Record<string, unknown>): Partial<Person> {
  const patch: Record<string, unknown> = {};
  const metadata: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(values)) {
    if (field.startsWith('metadata.')) metadata[field.slice('metadata.'.length)] = value;
    else patch[field] = value;
  }
  if (Object.keys(metadata).length > 0) patch.metadata = metadata;
  return patch;
}

export function showValue(field: string, value: unknown): string {
  if (value === '' || value === null || value === undefined) return 'empty';
  if (field === 'is_deceased') return value ? 'deceased' : 'living';
  if (field === 'avatar_url') return 'a photo';
  if (field.startsWith('date_of')) return formatDate(String(value));
  return String(value);
}
