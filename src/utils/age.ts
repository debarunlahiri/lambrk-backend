/** Lambrk is for adults only (India's DPDP Act treats anyone under 18 as a child). */
export const MINIMUM_AGE = 18;

/** Marks an account closed for being under age. */
export const UNDERAGE_REASON = "Under the minimum age";

/** A real past date written as YYYY-MM-DD, or null. */
export function parseBirthDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  // "2001-02-30" would roll over into March: refuse it instead.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  if (date.getUTCFullYear() < 1900 || date.getTime() > Date.now()) return null;
  return date;
}

export function ageOn(birth: Date, today = new Date()): number {
  const years = today.getUTCFullYear() - birth.getUTCFullYear();
  const birthdayPassed =
    today.getUTCMonth() > birth.getUTCMonth() ||
    (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() >= birth.getUTCDate());
  return birthdayPassed ? years : years - 1;
}

export const isAdult = (birth: Date) => ageOn(birth) >= MINIMUM_AGE;
