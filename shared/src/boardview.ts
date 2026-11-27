// What the board panel shows of the folded board: which rows (filters, search) and in which
// order (sort). Pure, and free of Node code: the frontend imports it. Nothing here changes
// the rows or the list it is given.

export type BoardRow = Record<string, unknown>;
export type SortDir = 'asc' | 'desc';
export interface BoardSort { column: string; dir: SortDir }

/**
 * The view of one board. `sort: null` is the order the rows come in. Each filter is a list of
 * alternatives; an empty list filters nothing. The value `''` stands for "has none".
 */
export interface BoardViewState { sort: BoardSort | null; status: string[]; front: string[]; owner: string[]; search: string }
export interface ViewRules { statusEnum: string[]; frontField: string }
export interface FacetValue { value: string; count: number }

export const EMPTY_VIEW: BoardViewState = { sort: null, status: [], front: [], owner: [], search: '' };
/** The fields the search box looks in. */
export const SEARCH_FIELDS = ['id', 'title', 'objective'];
export const OWNER_FIELD = 'owner';
/** How a row without a value is named in a filter. */
export const NONE_LABEL = '(none)';

/** What a table cell shows: text as it is, anything else as JSON, nothing for a missing value. */
export const cellText = (value: unknown): string =>
  value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value);

// Digits inside text count as numbers (T2 before T10); case and accents do not count.
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** A header click: ascending, then descending, then no sort; another column starts ascending. */
export function nextSort(sort: BoardSort | null, column: string): BoardSort | null {
  if (!sort || sort.column !== column) return { column, dir: 'asc' };
  return sort.dir === 'asc' ? { column, dir: 'desc' } : null;
}

function compare(a: unknown, b: unknown, order: string[] | null): number {
  if (order) {
    const at = (v: unknown): number => {
      const i = order.indexOf(cellText(v));
      return i === -1 ? order.length : i;
    };
    const byOrder = at(a) - at(b);
    if (byOrder !== 0) return byOrder;
  }
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number' || typeof b === 'number') return typeof a === 'number' ? -1 : 1; // numbers before text
  return natural.compare(cellText(a), cellText(b));
}

/**
 * The rows sorted by one column. Stable: rows that compare equal keep the order they came
 * in, in both directions. A row without a value is last, in both directions. The `status`
 * column follows `statusEnum`; a status outside it comes after those.
 */
export function sortRows<T extends BoardRow>(rows: T[], sort: BoardSort | null, statusEnum: string[]): T[] {
  if (!sort) return [...rows];
  const order = sort.column === 'status' ? statusEnum : null;
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = x[sort.column];
    const b = y[sort.column];
    const noA = cellText(a) === '';
    const noB = cellText(b) === '';
    if (noA || noB) return Number(noA) - Number(noB);
    return sign * compare(a, b, order);
  });
}

/**
 * The values of one field in the rows, each with the number of rows that have it, for a
 * filter to offer. In `order` first (status), then as a person reads them, "has none" last.
 * A chosen value that no row has any more stays on offer with a count of 0, so that a filter
 * in force can always be seen and taken away.
 */
export function facet(rows: BoardRow[], field: string, selected: string[], order: string[] = []): FacetValue[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = cellText(row[field]);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  for (const value of selected) if (!counts.has(value)) counts.set(value, 0);
  const rank = (value: string): number => {
    if (value === '') return order.length + 1;
    const i = order.indexOf(value);
    return i === -1 ? order.length : i;
  };
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => rank(a.value) - rank(b.value) || natural.compare(a.value, b.value));
}

const words = (search: string): string[] => search.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the search is somewhere in the row's id, title or objective. */
export function matchesSearch(row: BoardRow, search: string): boolean {
  const wanted = words(search);
  if (wanted.length === 0) return true;
  const text = SEARCH_FIELDS.map((f) => cellText(row[f])).join('\n').toLowerCase();
  return wanted.every((w) => text.includes(w));
}

const passes = (row: BoardRow, field: string, wanted: string[]): boolean =>
  wanted.length === 0 || wanted.includes(cellText(row[field]));

/** The rows the view lets through, in the view's order. */
export function applyView<T extends BoardRow>(rows: T[], view: BoardViewState, rules: ViewRules): T[] {
  const kept = rows.filter((row) =>
    passes(row, 'status', view.status) && passes(row, rules.frontField, view.front) && passes(row, OWNER_FIELD, view.owner) &&
    matchesSearch(row, view.search));
  return sortRows(kept, view.sort, rules.statusEnum);
}

/** A filter list with one value switched: added if it was missing, taken out if it was there. */
export const toggle = (list: string[], value: string): string[] =>
  (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

/** True when the view can hold rows back. A sort alone does not. */
export const isFiltered = (view: BoardViewState): boolean =>
  view.status.length > 0 || view.front.length > 0 || view.owner.length > 0 || view.search.trim() !== '';

/** True when there is nothing to clear. */
export const isDefault = (view: BoardViewState): boolean => !isFiltered(view) && view.sort === null && view.search === '';

/** `3 of 40 tasks`. */
export const countText = (shown: number, total: number): string => `${shown} of ${total} task${total === 1 ? '' : 's'}`;

/** What holds rows back, in words: `status open or done`, `owner (none)`, `search "logs"`. */
export function activeFilters(view: BoardViewState, frontField: string): string[] {
  const named = (name: string, values: string[]): string[] =>
    (values.length === 0 ? [] : [`${name} ${values.map((v) => v || NONE_LABEL).join(' or ')}`]);
  const search = view.search.trim();
  return [
    ...named('status', view.status), ...named(frontField, view.front), ...named(OWNER_FIELD, view.owner),
    ...(search ? [`search "${search}"`] : []),
  ];
}

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : []);

/** A view read back from storage. Anything that is not a view, or a part that is not, is the plain one. */
export function parseView(text: string | null): BoardViewState {
  let raw: unknown = null;
  try { raw = text === null ? null : JSON.parse(text); } catch { /* not ours: the plain view */ }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_VIEW;
  const o = raw as Record<string, unknown>;
  const s = o.sort as Record<string, unknown> | null | undefined;
  const sort: BoardSort | null =
    typeof s === 'object' && s !== null && typeof s.column === 'string' && s.column !== '' && (s.dir === 'asc' || s.dir === 'desc')
      ? { column: s.column, dir: s.dir } : null;
  return { sort, status: strings(o.status), front: strings(o.front), owner: strings(o.owner), search: typeof o.search === 'string' ? o.search : '' };
}
