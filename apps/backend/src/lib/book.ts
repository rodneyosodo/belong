import { dateKey, lifespan } from './dates';
import { isPet, nameOf, type Family } from './family';
import { DETAILS } from './fields';
import type { Memory, Person, Place, Source, Tree, TreeField } from './types';

export type BookOptions = {
  photos: boolean;
  details: boolean;
  stories: boolean;
  sources: boolean;
  places: boolean;
};

export const DEFAULT_BOOK_OPTIONS: BookOptions = {
  photos: true,
  details: true,
  stories: true,
  sources: true,
  places: true,
};

export type BookDetail = { label: string; value: string };

export type BookChapter = {
  person: Person;
  name: string;
  lifespan: string;
  aliases: string[];
  details: BookDetail[];
  notes: string;
  stories: Memory[];
  sources: Source[];
};

export type BookPlace = {
  place: Place;
  residents: { name: string; from: string; to: string }[];
};

export type BookModel = {
  title: string;
  description: string;
  generatedAt: Date;
  chapters: BookChapter[];
  places: BookPlace[];
  counts: { people: number; stories: number; sources: number; places: number };
};

export const STORY_TYPE_LABELS: Record<string, string> = {
  custom: 'Story',
  education: 'Education',
  career: 'Work',
  residence: 'Home',
  military: 'Military',
  award: 'Achievement',
  medical: 'Health',
  travel: 'Travel',
};

export const aliasesOf = (p: Pick<Person, 'metadata'>) =>
  String(p.metadata?.aliases ?? '')
    .split(/\r?\n/)
    .map((a) => a.trim())
    .filter(Boolean);

export function buildBook(
  input: {
    tree: Pick<Tree, 'name' | 'description'>;
    family: Family;
    memories: Memory[];
    places: Place[];
    sources: Source[];
    fields: TreeField[];
  },
  options: BookOptions = DEFAULT_BOOK_OPTIONS,
  now: Date = new Date(),
): BookModel {
  const { tree, family, memories, places, sources, fields } = input;
  const people = family.persons
    .filter((p) => !isPet(p))
    .toSorted(
      (a, b) =>
        dateKey(a.date_of_birth).localeCompare(dateKey(b.date_of_birth)) ||
        nameOf(a).localeCompare(nameOf(b)),
    );
  const detailLabels = new Map(DETAILS.filter(([key]) => key !== 'aliases'));
  const labels = [
    'nickname',
    'maiden_name',
    'clan',
    'birth_place',
    'death_place',
    'occupation',
    'education',
    'nationality',
    'religion',
    'contact',
  ];
  const chapters: BookChapter[] = people.map((person) => {
    const meta = person.metadata ?? {};
    const details: BookDetail[] = [];
    if (options.details) {
      for (const key of labels) {
        const value = String(meta[key] ?? '').trim();
        if (value) details.push({ label: detailLabels.get(key) ?? key, value });
      }
      for (const field of fields) {
        const value = String(meta[field.key] ?? '').trim();
        if (value) details.push({ label: field.label, value });
      }
    }
    const stories = options.stories
      ? memories
          .filter((m) => m.person_ids.includes(person.id))
          .toSorted(
            (a, b) =>
              dateKey(a.date).localeCompare(dateKey(b.date)) || a.title.localeCompare(b.title),
          )
      : [];
    const personSources = options.sources ? sources.filter((s) => s.person_id === person.id) : [];
    return {
      person,
      name: nameOf(person),
      lifespan: lifespan(person),
      aliases: aliasesOf(person),
      details,
      notes: String(meta.notes || person.bio || '').trim(),
      stories,
      sources: personSources,
    };
  });
  const bookPlaces: BookPlace[] = options.places
    ? places
        .map((place) => ({
          place,
          residents: place.residences.flatMap((r) => {
            const person = family.byId.get(r.person_id);
            return person ? [{ name: nameOf(person), from: r.from_date, to: r.to_date }] : [];
          }),
        }))
        .toSorted((a, b) => a.place.name.localeCompare(b.place.name))
    : [];
  return {
    title: tree.name,
    description: tree.description ?? '',
    generatedAt: now,
    chapters,
    places: bookPlaces,
    counts: {
      people: chapters.length,
      stories: chapters.reduce((n, c) => n + c.stories.length, 0),
      sources: chapters.reduce((n, c) => n + c.sources.length, 0),
      places: bookPlaces.length,
    },
  };
}
