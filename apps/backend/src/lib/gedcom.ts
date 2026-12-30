import { isDeceased, normalizeDate, parseDate } from './dates';
import { Family, fullName, isPet, lineageOf } from './family';
import type { Person, Relationship, Source } from './types';

export type ParsedSource = { title: string; url: string; note: string };
export type ParsedPerson = {
  first_name: string;
  last_name: string;
  gender: string;
  date_of_birth: string;
  date_of_death: string;
  is_deceased: boolean;
  metadata: Record<string, string>;
  sources?: ParsedSource[];
};
/** The ids are indexes into `persons`. */
export type ParsedRelationship = {
  person_a_id: number;
  person_b_id: number;
  type: string;
  metadata?: Record<string, string>;
};
export type ParsedGedcom = {
  persons: ParsedPerson[];
  relationships: ParsedRelationship[];
  warnings: string[];
};

type Record_ = { tag: string; xref?: string; value: string; children: Record_[] };

function parseRecords(text: string): Record_[] {
  const root: Record_ = { tag: '', value: '', children: [] };
  const stack = [root];
  let skipped = 0;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    if (!line.trim()) continue;
    const m = line.match(/^\s*(\d+)\s+(?:(@[^@]+@)\s+)?(\w+)(?: (.*))?$/);
    // A line some program wrapped without a CONT tag, or plain noise.
    if (!m) {
      skipped++;
      continue;
    }
    const level = +m[1];
    const node: Record_ = { tag: m[3].toUpperCase(), xref: m[2], value: m[4] ?? '', children: [] };
    const parent = stack[Math.min(level, stack.length - 1)];
    if (node.tag === 'CONT') parent.value += `\n${node.value}`;
    else if (node.tag === 'CONC') parent.value += node.value;
    else {
      parent.children.push(node);
      stack.length = Math.min(level, stack.length - 1) + 1;
      stack.push(node);
    }
  }
  if (skipped > 0 && root.children.length === 0) throw new Error('This is not a GEDCOM file.');
  return root.children;
}

const child = (r: Record_ | undefined, tag: string) => r?.children.find((c) => c.tag === tag);
// "@@" is an escaped "@" in both GEDCOM versions.
const valueAt = (r: Record_ | undefined, ...path: string[]) =>
  (path.reduce(child, r) ?? { value: '' }).value.trim().replaceAll('@@', '@');

export function fromGedcomDate(value: string): string {
  let text = value.replace(/^@#D[^@]+@\s*|^GREGORIAN\s+/i, '').trim();
  // A range or period becomes its start, marked approximate.
  const range = text.match(/^(?:BET|FROM)\s+(.+?)(?:\s+(?:AND|TO)\s+.+)?$/i);
  if (range) text = /^BET/i.test(text) ? `ABT ${range[1]}` : range[1];
  text = text.replace(/^TO\s+/i, 'BEF ').replace(/^INT\s+(.+?)\s*\(.*$/i, 'ABT $1');
  return normalizeDate(text.replace(/^\((.*)\)$/, '$1'));
}

const GEDCOM_MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');

/** Built-in profile details that have their own GEDCOM tags, so they aren't exported as FACT. */
const BUILT_IN_METADATA = new Set([
  'notes',
  'middle_name',
  'clan',
  'nickname',
  'aliases',
  'birth_place',
  'death_place',
  'occupation',
  'education',
  'nationality',
  'religion',
  'species',
  'owner_id',
]);

const customKey = (type: string) => {
  const key = type
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  if (!key) return '';
  return (/^[a-z]/.test(key) ? key : `field_${key}`).slice(0, 40).replace(/_+$/g, '');
};

const CUSTOM_FACT_PREFIX = 'belong:';

/** Application-control metadata keys must never be set by an imported FACT. */
const factTarget = (key: string) => (key === 'species' || key === 'owner_id' ? `fact_${key}` : key);

const noteValue = (node: Record_ | undefined, notes?: Map<string, string>) => {
  const raw = node?.value ?? '';
  const resolved = notes && /^@.+@$/.test(raw.trim()) ? (notes.get(raw.trim()) ?? raw) : raw;
  return resolved.replaceAll('@@', '@').trim();
};

export function toGedcomDate(date: string): string {
  const d = parseDate(date);
  if (!d) return '';
  if (d.decade) {
    if (d.qualifier === 'before') return `BEF ${d.year}`;
    if (d.qualifier === 'after') return `AFT ${d.year + 9}`;
    return `BET ${d.year} AND ${d.year + 9}`;
  }
  const qualifier = { '': '', about: 'ABT ', before: 'BEF ', after: 'AFT ' }[d.qualifier];
  const month = d.month ? GEDCOM_MONTHS[d.month - 1] : '';
  return qualifier + [d.day, month, d.year].filter(Boolean).join(' ');
}

export function parseGedcom(text: string): ParsedGedcom {
  if (!text.trim()) throw new Error('This file is empty.');
  const records = parseRecords(text);
  const warnings: string[] = [];
  const notes = new Map(
    records.filter((r) => /^S?NOTE$/.test(r.tag) && r.xref).map((r) => [r.xref!, r.value]),
  );
  const sourceRecords = new Map<string, ParsedSource>();
  for (const r of records) {
    if (r.tag !== 'SOUR' || !r.xref) continue;
    const noteNode = child(r, 'NOTE');
    const note = noteValue(noteNode, notes);
    const title =
      valueAt(r, 'TITL') || valueAt(r, 'TEXT') || note || r.value.trim().replaceAll('@@', '@');
    if (!title) continue;
    sourceRecords.set(r.xref, {
      title,
      url: valueAt(r, '_URL') || valueAt(r, 'WWW') || valueAt(r, 'URL'),
      note: valueAt(r, 'TITL') ? note : '',
    });
  }
  const index = new Map<string, number>();
  const pedigree = new Map<string, string>();
  const persons: ParsedPerson[] = [];

  for (const r of records) {
    if (r.tag !== 'INDI' || !r.xref) continue;
    index.set(r.xref, persons.length);
    const nameNodes = r.children.filter((c) => c.tag === 'NAME');
    const nameType = (n: Record_) => valueAt(n, 'TYPE').toLowerCase();
    const primaryName =
      nameNodes.find(
        (n) => !['aka', 'nick', 'nickname', 'married', 'maiden'].includes(nameType(n)),
      ) ?? nameNodes[0];
    const readName = (n: Record_ | undefined) => {
      const raw = valueAt(n);
      const slashed = raw.match(/^([^/]*)\/([^/]*)\/?(.*)$/);
      const first = valueAt(n, 'GIVN') || (slashed ? slashed[1] : raw).trim();
      const last = valueAt(n, 'SURN') || (slashed?.[2] ?? '').trim();
      return { first: first.trim(), last: last.trim() };
    };
    const { first, last } = readName(primaryName);
    if (!first && !last) warnings.push(`${r.xref.replaceAll('@', '')} has no name.`);
    const sex = valueAt(r, 'SEX');
    const note = r.children
      .filter((c) => /^S?NOTE$/.test(c.tag))
      .map((c) => notes.get(c.value) ?? c.value)
      .join('\n\n')
      .replaceAll('@@', '@')
      .trim();
    const metadata: Record<string, string> = {
      notes: note,
      birth_place: valueAt(r, 'BIRT', 'PLAC'),
      death_place: valueAt(r, 'DEAT', 'PLAC'),
      occupation: valueAt(r, 'OCCU'),
      education: valueAt(r, 'EDUC'),
      religion: valueAt(r, 'RELI'),
      nationality: valueAt(r, 'NATI'),
    };
    const nickname = valueAt(primaryName, 'NICK') || valueAt(r, 'NICK');
    if (nickname) metadata.nickname = nickname;
    const primaryFull = [first, last].filter(Boolean).join(' ');
    const aliases = nameNodes
      .filter((n) => n !== primaryName)
      .map((n) => {
        const p = readName(n);
        return [p.first, p.last].filter(Boolean).join(' ').trim();
      })
      .filter((a) => a && a !== primaryFull);
    if (aliases.length > 0) metadata.aliases = [...new Set(aliases)].join('\n');
    // GEDCOM has no clan or custom fields, so they travel as facts with a type every program keeps.
    for (const fact of r.children.filter((c) => c.tag === 'FACT')) {
      const type = valueAt(fact, 'TYPE');
      const value = valueAt(fact);
      if (!type || !value) continue;
      if (type.toLowerCase().startsWith(CUSTOM_FACT_PREFIX)) {
        const key = customKey(type.slice(CUSTOM_FACT_PREFIX.length));
        const target = key ? factTarget(key) : '';
        if (target && !metadata[target]) metadata[target] = value;
        continue;
      }
      if (/^(clan|tribe)$/i.test(type)) {
        if (!metadata.clan) metadata.clan = value;
        continue;
      }
      const key = customKey(type);
      const target = key ? factTarget(key) : '';
      if (target && !metadata[target]) metadata[target] = value;
    }
    const refs = r.children
      .filter((c) => c.tag === 'SOUR')
      .flatMap((c): ParsedSource[] => {
        const raw = valueAt(c);
        if (!raw) return [];
        if (/^@.+@$/.test(raw)) {
          const found = sourceRecords.get(raw);
          if (!found) return [];
          const citationNote = noteValue(child(c, 'NOTE'), notes);
          return [{ ...found, note: [found.note, citationNote].filter(Boolean).join('\n\n') }];
        }
        return [{ title: raw, url: '', note: noteValue(child(c, 'NOTE'), notes) }];
      });
    persons.push({
      first_name: first,
      last_name: last,
      gender: { M: 'male', F: 'female', X: 'other' }[sex] ?? '',
      date_of_birth: fromGedcomDate(valueAt(r, 'BIRT', 'DATE')),
      date_of_death: fromGedcomDate(valueAt(r, 'DEAT', 'DATE')),
      is_deceased: !!child(r, 'DEAT') || !!child(r, 'BURI'),
      metadata: Object.fromEntries(Object.entries(metadata).filter(([, v]) => v)),
      ...(refs.length > 0 ? { sources: refs } : {}),
    });
    for (const famc of r.children.filter((c) => c.tag === 'FAMC')) {
      const type = `${valueAt(famc, 'PEDI')} ${valueAt(famc, 'PEDI', 'PHRASE')}`
        .trim()
        .toLowerCase();
      if (type) pedigree.set(`${r.xref} ${famc.value}`, type);
    }
  }
  if (persons.length === 0) throw new Error('No people found in this file.');

  const siblingLinks: { a: number; b: number; type: string }[] = [];
  for (const r of records) {
    if (r.tag !== 'INDI' || !r.xref) continue;
    const from = index.get(r.xref);
    if (from === undefined) continue;
    for (const asso of r.children.filter((c) => c.tag === 'ASSO')) {
      const to = index.get(asso.value.trim());
      if (to === undefined || to === from) continue;
      const rela = valueAt(asso, 'RELA').toLowerCase();
      if (!/sibling/.test(rela)) continue;
      siblingLinks.push({
        a: from,
        b: to,
        type: /half/.test(rela) ? 'half-sibling' : 'sibling',
      });
    }
  }

  const relationships = new Map<string, ParsedRelationship>();
  const relate = (a: number, b: number, type: string, metadata = {}) => {
    const key = [a, b].toSorted((x, y) => x - y).join();
    if (a !== b && !relationships.has(key)) {
      relationships.set(key, { person_a_id: a, person_b_id: b, type, metadata });
    }
  };
  for (const r of records) {
    if (r.tag !== 'FAM') continue;
    const find = (tag: string) =>
      r.children
        .filter((c) => c.tag === tag && c.value !== '@VOID@')
        .flatMap((c) => {
          const i = index.get(c.value.trim());
          if (i === undefined) {
            warnings.push(
              `A family refers to ${c.value.replaceAll('@', '')}, who is not in the file.`,
            );
            return [];
          }
          return [{ i, node: c }];
        });
    const parents = [
      ...find('HUSB').map((p) => ({ ...p, role: 'father' as const })),
      ...find('WIFE').map((p) => ({ ...p, role: 'mother' as const })),
    ];
    const coupleFlag = child(r, '_BELONG_COUPLE')?.value.trim().toUpperCase();
    if (parents.length === 2 && coupleFlag !== 'N') {
      const status = (
        valueAt(r, '_BELONG_STATUS') || (child(r, 'DIV') ? 'divorced' : '')
      ).toLowerCase();
      const marriage = {
        date: fromGedcomDate(valueAt(r, 'MARR', 'DATE')),
        place: valueAt(r, 'MARR', 'PLAC'),
        status,
      };
      relate(
        parents[0].i,
        parents[1].i,
        'spouse',
        Object.fromEntries(Object.entries(marriage).filter(([, v]) => v)),
      );
    }
    for (const { i, node } of find('CHIL')) {
      const pedi = pedigree.get(`${node.value.trim()} ${r.xref}`) ?? '';
      for (const parent of parents) {
        // Family Tree Maker and Ancestry put the relationship on CHIL, per parent.
        const own = valueAt(node, parent.role === 'father' ? '_FREL' : '_MREL').toLowerCase();
        const kind = own || pedi;
        relate(
          parent.i,
          i,
          /adopt/.test(kind) ? 'adopted' : /step/.test(kind) ? 'step-parent' : 'child',
        );
      }
    }
  }
  for (const link of siblingLinks) relate(link.a, link.b, link.type);
  return { persons, relationships: [...relationships.values()], warnings: [...new Set(warnings)] };
}

export function toGedcom(
  allPersons: Person[],
  relationships: Relationship[],
  version: '5.5.1' | '7.0' = '7.0',
  allSources: Source[] = [],
): string {
  const persons = allPersons.filter((p) => !isPet(p));
  const family = new Family(persons, relationships);
  const xref = new Map(persons.map((p, i) => [p.id, `@I${i + 1}@`]));
  const sources = allSources.filter((s) => xref.has(s.person_id) && s.title.trim().length > 0);
  const sourceXref = new Map(sources.map((s, i) => [s.id, `@S${i + 1}@`]));
  const v7 = version === '7.0';
  const lines: string[] = [];
  const TEXT_TAGS = new Set([
    'NOTE',
    'PLAC',
    'OCCU',
    'EDUC',
    'RELI',
    'NATI',
    'NAME',
    'GIVN',
    'SURN',
    'NICK',
    'FACT',
    'TITL',
    '_URL',
  ]);
  const put = (level: number, tag: string, value = '') => {
    const [head, ...rest] = (TEXT_TAGS.has(tag) ? value.replaceAll('@', '@@') : value).split(
      /\r?\n/,
    );
    lines.push(`${level} ${tag}${head ? ` ${head}` : ''}`);
    for (const line of rest) lines.push(`${level + 1} CONT${line ? ` ${line}` : ''}`);
  };

  // One family per distinct set of parents, plus one per childless couple.
  type Fam = { parents: string[]; children: { id: string; kind: string }[]; couple?: Relationship };
  const fams = new Map<string, Fam>();
  const famOf = (parents: string[]) => {
    const key = parents.toSorted().join();
    if (!fams.has(key)) fams.set(key, { parents, children: [] });
    return fams.get(key)!;
  };
  for (const r of relationships) {
    if (r.type === 'spouse' && xref.has(r.person_a_id) && xref.has(r.person_b_id)) {
      famOf([r.person_a_id, r.person_b_id]).couple = r;
    }
  }
  for (const p of persons) {
    for (const kind of ['birth', 'adopted', 'step']) {
      const parents = family.parents(p.id).filter((l) => lineageOf(l.rel.type) === kind);
      // A family record holds two parents at most.
      for (let i = 0; i < parents.length; i += 2) {
        famOf(parents.slice(i, i + 2).map((l) => l.id)).children.push({ id: p.id, kind });
      }
    }
  }
  const famList = [...fams.values()].map((f, i) => ({ ...f, xref: `@F${i + 1}@` }));

  put(0, 'HEAD');
  if (v7) {
    put(1, 'GEDC');
    put(2, 'VERS', '7.0');
    put(1, 'SOUR', 'Belong');
  } else {
    put(1, 'SOUR', 'Belong');
    put(2, 'NAME', 'Belong');
    put(1, 'SUBM', '@U1@');
    put(1, 'GEDC');
    put(2, 'VERS', '5.5.1');
    put(2, 'FORM', 'LINEAGE-LINKED');
    put(1, 'CHAR', 'UTF-8');
  }

  const event = (level: number, tag: string, date = '', place = '', always = false) => {
    if (!date && !place && !always) return;
    const value = toGedcomDate(date);
    put(level, tag, value || place ? '' : 'Y');
    if (value) put(level + 1, 'DATE', value);
    if (place) put(level + 1, 'PLAC', place);
  };

  const explicitSiblings = new Map<string, { id: string; type: string }[]>();
  for (const r of relationships) {
    if (
      (r.type !== 'sibling' && r.type !== 'half-sibling') ||
      !xref.has(r.person_a_id) ||
      !xref.has(r.person_b_id)
    ) {
      continue;
    }
    for (const [from, to] of [
      [r.person_a_id, r.person_b_id],
      [r.person_b_id, r.person_a_id],
    ]) {
      const list = explicitSiblings.get(from) ?? [];
      if (!list.some((s) => s.id === to)) list.push({ id: to, type: r.type });
      explicitSiblings.set(from, list);
    }
  }

  for (const s of sources) {
    lines.push(`0 ${sourceXref.get(s.id)} SOUR`);
    put(1, 'TITL', s.title.trim());
    if (s.url.trim()) put(1, '_URL', s.url.trim());
    if (s.note.trim()) put(1, 'NOTE', s.note.trim());
  }
  for (const p of persons) {
    const meta = p.metadata as Record<string, string | undefined>;
    lines.push(`0 ${xref.get(p.id)} INDI`);
    const given = fullName({ ...p, last_name: '' });
    put(1, 'NAME', `${given} /${p.last_name}/`.trim());
    if (given) put(2, 'GIVN', given);
    if (p.last_name) put(2, 'SURN', p.last_name);
    if (meta.nickname) put(2, 'NICK', meta.nickname);
    for (const alias of String(meta.aliases ?? '').split(/\r?\n/)) {
      const value = alias.trim();
      if (!value) continue;
      put(1, 'NAME', value);
      put(2, 'TYPE', 'aka');
    }
    const sex = { male: 'M', female: 'F', other: v7 ? 'X' : 'U' }[p.gender];
    if (sex) put(1, 'SEX', sex);
    event(1, 'BIRT', p.date_of_birth, meta.birth_place);
    event(1, 'DEAT', p.date_of_death, meta.death_place, isDeceased(p));
    if (meta.occupation) put(1, 'OCCU', meta.occupation);
    if (meta.education) put(1, 'EDUC', meta.education);
    if (meta.religion) put(1, 'RELI', meta.religion);
    if (meta.nationality) put(1, 'NATI', meta.nationality);
    if (meta.clan) {
      put(1, 'FACT', meta.clan);
      put(2, 'TYPE', 'Clan');
    }
    for (const [key, value] of Object.entries(meta)) {
      if (!value || BUILT_IN_METADATA.has(key)) continue;
      // Tree-defined custom fields travel in both GEDCOM versions as FACT/TYPE.
      if (!/^[a-z][a-z0-9_]*$/.test(key) || typeof value !== 'string') continue;
      put(1, 'FACT', value);
      put(2, 'TYPE', `${CUSTOM_FACT_PREFIX}${key}`);
    }
    const note = [p.bio, meta.notes].filter(Boolean).join('\n\n');
    if (note) put(1, 'NOTE', note);
    for (const s of sources) {
      if (s.person_id === p.id) put(1, 'SOUR', sourceXref.get(s.id)!);
    }
    for (const f of famList) {
      if (f.parents.includes(p.id)) put(1, 'FAMS', f.xref);
      const c = f.children.find((x) => x.id === p.id);
      if (!c) continue;
      put(1, 'FAMC', f.xref);
      if (c.kind === 'adopted') put(2, 'PEDI', v7 ? 'ADOPTED' : 'adopted');
      if (c.kind === 'step') {
        // Neither version has a "step" pedigree; 7.0 allows OTHER with a phrase.
        put(2, 'PEDI', v7 ? 'OTHER' : 'step');
        if (v7) put(3, 'PHRASE', 'step');
      }
    }
    for (const sib of explicitSiblings.get(p.id) ?? []) {
      put(1, 'ASSO', xref.get(sib.id)!);
      put(2, 'RELA', sib.type === 'half-sibling' ? 'half-sibling' : 'sibling');
    }
  }
  for (const f of famList) {
    lines.push(`0 ${f.xref} FAM`);
    const people = f.parents.map((id) => family.byId.get(id)!);
    const husband =
      people.find((p) => p.gender === 'male') ?? people.find((p) => p.gender !== 'female');
    for (const p of people) put(1, p === husband ? 'HUSB' : 'WIFE', xref.get(p.id));
    for (const c of f.children) put(1, 'CHIL', xref.get(c.id));
    const marriage = (f.couple?.metadata ?? {}) as Record<string, string | undefined>;
    put(1, '_BELONG_COUPLE', f.couple ? 'Y' : 'N');
    if (f.couple) {
      if (marriage.status) put(1, '_BELONG_STATUS', marriage.status);
      const partner = marriage.status === 'partner';
      if (!partner || marriage.date || marriage.place) {
        event(1, 'MARR', marriage.date, marriage.place, !partner);
      }
      if (marriage.status === 'divorced') put(1, 'DIV', 'Y');
    }
  }
  if (!v7) {
    lines.push('0 @U1@ SUBM', '1 NAME Belong');
  }
  put(0, 'TRLR');
  return `${v7 ? '\uFEFF' : ''}${lines.join('\n')}\n`;
}

/** Existing person who is very likely the same as an imported one: same name, compatible birth year. */
export function findMatch(p: ParsedPerson, existing: Person[]): Person | undefined {
  const normalize = (text: string) =>
    text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const names = (x: Person | ParsedPerson) =>
    [
      fullName(x),
      ...String(x.metadata?.aliases ?? '')
        .split(/\r?\n/)
        .map((a) => a.trim())
        .filter(Boolean),
    ]
      .map(normalize)
      .filter(Boolean);
  const mine = names(p);
  if (mine.length === 0) return undefined;
  const year = parseDate(p.date_of_birth)?.year;
  const matches = existing.filter((e) => {
    if (!names(e).some((n) => mine.includes(n))) return false;
    const other = parseDate(e.date_of_birth)?.year;
    return !year || !other || Math.abs(year - other) <= 1;
  });
  // Two candidates means we can't tell which one is meant.
  return matches.length === 1 ? matches[0] : undefined;
}
