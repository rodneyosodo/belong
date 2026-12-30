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

/** Built-in person detail keys. Custom fields may not reuse them. */
export const RESERVED_METADATA = new Set([
  'notes',
  'middle_name',
  'clan',
  'maiden_name',
  'nickname',
  'aliases',
  'birth_place',
  'death_place',
  'occupation',
  'education',
  'nationality',
  'religion',
  'contact',
  'species',
  'owner_id',
]);

/** "Clan / house" → "clan_house". Stable keys are what GEDCOM FACT/TYPE and metadata use. */
export function fieldKey(input: string) {
  const key = input
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  if (!key) return '';
  return (/^[a-z]/.test(key) ? key : `field_${key}`).slice(0, 40).replace(/_+$/g, '');
}

/** A readable label for a custom key that came from a GEDCOM file. */
export function fieldLabel(key: string) {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}
