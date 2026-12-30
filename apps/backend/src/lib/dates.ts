// Dates are stored as text so an uncertain one survives: "1960-05-14", "1960-05", "1960",
// "1940s", each optionally prefixed with "c.", "before" or "after".

export type FamilyDate = {
  qualifier: '' | 'about' | 'before' | 'after';
  year: number;
  month?: number;
  day?: number;
  decade?: boolean;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = MONTHS.map((m) => m[0].toUpperCase() + m.slice(1));
const PREFIX = { '': '', about: 'c. ', before: 'before ', after: 'after ' };

const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function make(
  qualifier: FamilyDate['qualifier'],
  year: string,
  month?: number,
  day?: number,
): FamilyDate | null {
  if (month !== undefined && (month < 1 || month > 12)) return null;
  if (day !== undefined && (day < 1 || day > new Date(+year, month!, 0).getDate())) return null;
  return { qualifier, year: +year, month, day };
}

export function parseDate(input?: string): FamilyDate | null {
  let text = (input ?? '').trim();
  let qualifier: FamilyDate['qualifier'] = '';
  const prefix = text.match(
    /^(c\.?|ca\.?|circa|about|abt\.?|est\.?|cal\.?|before|bef\.?|after|aft\.?|~)\s*(?=\d|[a-z]{3})/i,
  );
  if (prefix) {
    const p = prefix[1].toLowerCase();
    qualifier = p.startsWith('bef') ? 'before' : p.startsWith('aft') ? 'after' : 'about';
    text = text.slice(prefix[0].length);
  }
  let m = text.match(/^(\d{3,4})s$/i);
  if (m) return { qualifier: qualifier || 'about', year: +m[1], decade: true };
  m = text.match(/^(\d{3,4})$/);
  if (m) return make(qualifier, m[1]);
  m = text.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) return make(qualifier, m[1], +m[2], m[3] ? +m[3] : undefined);
  m = text.match(/^(?:(\d{1,2})\s+)?([a-z]{3,9})\.?\s+(\d{3,4})$/i); // 14 May 1960
  if (m && monthOf(m[2])) return make(qualifier, m[3], monthOf(m[2]), m[1] ? +m[1] : undefined);
  m = text.match(/^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{3,4})$/i); // May 14, 1960
  if (m && monthOf(m[1])) return make(qualifier, m[3], monthOf(m[1]), +m[2]);
  return null;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** The text to store. Input that isn't a date we understand is kept as typed. */
export function normalizeDate(input: string): string {
  const d = parseDate(input);
  if (!d) return input.trim();
  if (d.decade) return `${PREFIX[d.qualifier]}${d.year}s`;
  const parts = [pad(d.year, 4), d.month && pad(d.month), d.day && pad(d.day)];
  return PREFIX[d.qualifier] + parts.filter(Boolean).join('-');
}

export function formatDate(input?: string): string {
  const d = parseDate(input);
  if (!d) return (input ?? '').trim();
  const body = d.decade
    ? `${d.year}s`
    : [d.day, d.month && MONTH_NAMES[d.month - 1], d.year].filter(Boolean).join(' ');
  return PREFIX[d.qualifier] + body;
}

export const yearOf = (input?: string) => parseDate(input)?.year;

/** Sorts chronologically; undated entries go last. */
export function dateKey(input?: string): string {
  const d = parseDate(input);
  if (!d) return '9999';
  return `${pad(d.year, 4)}-${pad(d.month ?? 0)}-${pad(d.day ?? 0)}`;
}

type Lived = { date_of_birth: string; date_of_death: string; is_deceased: boolean };

export const isDeceased = (p: Lived) => p.is_deceased || !!p.date_of_death;

/** "1907 – 1954", "b. 1957", "d. 1941" */
export function lifespan(p: Lived): string {
  const show = (date: string) => {
    const d = parseDate(date);
    if (!d) return date;
    return `${PREFIX[d.qualifier]}${d.year}${d.decade ? 's' : ''}`;
  };
  const born = p.date_of_birth && show(p.date_of_birth);
  const died = p.date_of_death && show(p.date_of_death);
  if (born && died) return `${born} – ${died}`;
  if (born) return isDeceased(p) ? `${born} – ?` : `b. ${born}`;
  return died ? `d. ${died}` : '';
}

/** Age today or at death; null when it can't be known. `exact` is false when only years are known. */
export function ageOf(p: Lived, today = new Date()): { years: number; exact: boolean } | null {
  const born = parseDate(p.date_of_birth);
  if (!born || (isDeceased(p) && !p.date_of_death)) return null;
  const end = p.date_of_death
    ? parseDate(p.date_of_death)
    : make('', String(today.getFullYear()), today.getMonth() + 1, today.getDate());
  if (!end) return null;
  let years = end.year - born.year;
  const exact = !!(born.day && end.day && !born.qualifier && !end.qualifier);
  if (born.month && end.month) {
    if (end.month < born.month || (end.month === born.month && (end.day ?? 31) < (born.day ?? 1))) {
      years--;
    }
  }
  // Nobody is living at 120: more likely the death was never recorded.
  if (years < 0 || (!p.date_of_death && years > 120)) return null;
  return { years, exact };
}
