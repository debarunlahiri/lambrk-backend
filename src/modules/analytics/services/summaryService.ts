/** The arithmetic of audience analytics, kept apart from the database so it can be checked on its own. */

/** Age, gender and place are only shown once this many people have watched, so no one can be picked out. */
export const MIN_AUDIENCE = 5;
/** A group smaller than this is folded into "Other". */
const MIN_GROUP = 3;

export interface Slice {
  label: string;
  count: number;
}

export interface Viewer {
  id: string;
  follows: boolean;
  /** Where they first saw it; see SOURCES. */
  source: string | null;
  dateOfBirth: Date | null;
  gender: string | null;
  country: string | null;
  region: string | null;
}

export const SOURCES = ['HOME', 'PROFILE', 'SEARCH', 'EXPLORE', 'COMMUNITY', 'LOOPMIX', 'POST', 'BOOKMARKS', 'OTHER'];
export const GENDERS = ['WOMAN', 'MAN', 'NONBINARY'];
const UNKNOWN = 'UNKNOWN';

export function ageBand(dateOfBirth: Date | null, now = new Date()): string {
  if (!dateOfBirth) return UNKNOWN;
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const month = now.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (month < 0 || (month === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) age--;
  if (age < 18) return 'Under 18';
  if (age < 25) return '18-24';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  return '55+';
}

function count(values: string[]): Slice[] {
  const by = new Map<string, number>();
  for (const value of values) by.set(value, (by.get(value) ?? 0) + 1);
  return [...by]
    .map(([label, n]) => ({ label, count: n }))
    .sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
}

/** [count], with the small groups added together under "OTHER". */
function grouped(values: string[]): Slice[] {
  const all = count(values);
  const big = all.filter((s) => s.count >= MIN_GROUP).slice(0, 8);
  const rest = values.length - big.reduce((sum, s) => sum + s.count, 0);
  return rest > 0 ? [...big, { label: 'OTHER', count: rest }] : big;
}

export function audienceOf(viewers: Viewer[], now = new Date()) {
  const enough = viewers.length >= MIN_AUDIENCE;
  const of = (pick: (v: Viewer) => string) => (enough ? grouped(viewers.map(pick)) : []);
  return {
    followers: viewers.filter((v) => v.follows).length,
    nonFollowers: viewers.filter((v) => !v.follows).length,
    sources: count(viewers.map((v) => v.source ?? 'OTHER')),
    enough,
    minimum: MIN_AUDIENCE,
    ages: of((v) => ageBand(v.dateOfBirth, now)),
    genders: of((v) => v.gender ?? UNKNOWN),
    countries: of((v) => v.country ?? UNKNOWN),
    regions: of((v) => v.region ?? UNKNOWN),
  };
}
