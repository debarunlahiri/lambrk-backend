/** Reading the admin tables' filter and sort parameters. Anything malformed is ignored. */
type Query = Record<string, unknown>;

export const text = (value: unknown) =>
  String(value ?? '')
    .trim()
    .slice(0, 100);

export const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });

/** The ticked values of a filter, or undefined where nothing is ticked. */
export function ticked(value: unknown): string[] | undefined {
  const picked = text(value).split(',').filter(Boolean);
  return picked.length && !picked.includes('all') ? picked : undefined;
}

/** `<name>From` and `<name>To`, as whole days in UTC with the last one included. */
export function dayRange(query: Query, name: string): { gte?: Date; lt?: Date } | undefined {
  const day = (value: unknown) => {
    const v = text(value);
    const date = new Date(`${v}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(date.getTime()) ? date : undefined;
  };
  const gte = day(query[`${name}From`]);
  const to = day(query[`${name}To`]);
  if (!gte && !to) return undefined;
  return { ...(gte ? { gte } : {}), ...(to ? { lt: new Date(to.getTime() + 86_400_000) } : {}) };
}

/** `<name>Min` and `<name>Max`, in units of [unit]. */
export function numberRange(query: Query, name: string, unit = 1): { gte?: number; lte?: number } | undefined {
  const bound = (value: unknown) => (/^\d{1,9}$/.test(text(value)) ? Number(text(value)) * unit : undefined);
  const gte = bound(query[`${name}Min`]);
  const lte = bound(query[`${name}Max`]);
  if (gte === undefined && lte === undefined) return undefined;
  return { ...(gte === undefined ? {} : { gte }), ...(lte === undefined ? {} : { lte }) };
}

/** Sorting, limited to [columns] (table column name to field), with the id settling ties between pages. */
export function orderOf(query: Query, columns: Record<string, string>, fallback: string): any[] {
  const asked = text(query.sort);
  const column = Object.prototype.hasOwnProperty.call(columns, asked) ? asked : fallback;
  return [{ [columns[column]]: query.dir === 'asc' ? 'asc' : 'desc' }, { id: 'asc' }];
}
