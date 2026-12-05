// The layouts a user saves under names of their own, per workload. Pure, and free of Node
// code: the frontend imports it. A layout is stored as the dock serializes it, with the list
// of hidden panels inside (see hidepanel.ts); this file never looks into it.

/** The longest name, in characters. */
export const NAME_MAX = 40;
/** How many named layouts one workload can have. */
export const LAYOUTS_MAX = 30;
/** The name the one layout of the old "Save layout" gets when it is taken over. */
export const MIGRATED_NAME = 'Saved layout';

export interface NamedLayout { name: string; /** When it was stored, ms since 1970; 0 if not known. */ at: number; layout: object }
/** What the bottom bar needs of a layout. */
export interface NamedLayoutInfo { name: string; at: number }
/** The content of one workload's file. */
export interface NamedStore { layouts: NamedLayout[] }

export type LayoutErrorCode = 'invalid' | 'duplicate' | 'missing' | 'full';
export type StoreResult = { ok: true; store: NamedStore } | { ok: false; code: LayoutErrorCode; error: string };

const fail = (code: LayoutErrorCode, error: string): StoreResult => ({ ok: false, code, error });
const key = (name: string): string => name.toLocaleLowerCase();
/** Two names are the same when they differ only in case. */
export const sameName = (a: string, b: string): boolean => key(a) === key(b);
const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A name as it is stored: trimmed, runs of blanks as one space. Not a string: empty. */
export function cleanName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Why a name cannot be used, or null. `taken`: the names of the other layouts of the
 * workload. `reserved`: the built-in layouts shown beside them on the bar, where their names
 * are not to be taken by accident (a rename); saving under one on purpose is `overrideOf`.
 */
export function nameProblem(raw: unknown, taken: string[], reserved: string[] = []): string | null {
  const name = cleanName(raw);
  if (name === '') return 'Give the layout a name.';
  if ([...name].length > NAME_MAX) return `The name is too long: at most ${NAME_MAX} characters.`;
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'The name has a character that cannot be used.';
  if (reserved.some((r) => sameName(r, name))) return `"${name}" is the name of a built-in layout.`;
  const other = taken.find((t) => sameName(t, name));
  if (other !== undefined) return `A layout named "${other}" already exists.`;
  return null;
}

/**
 * A layout saved under the name of a built-in one stands in for it: the built-in's button on
 * the bar applies the saved one, until that is deleted or renamed. The one for `builtIn`, or null.
 */
export const overrideOf = (builtIn: string, list: NamedLayoutInfo[]): NamedLayoutInfo | null =>
  list.find((l) => sameName(l.name, builtIn)) ?? null;

/** The layouts that get a button of their own: all but those standing in for a built-in one. */
export const ownLayouts = (list: NamedLayoutInfo[], builtIns: string[]): NamedLayoutInfo[] =>
  list.filter((l) => !builtIns.some((b) => sameName(b, l.name)));

export const findLayout = (store: NamedStore, name: unknown): NamedLayout | null =>
  store.layouts.find((l) => sameName(l.name, cleanName(name))) ?? null;

export const infos = (store: NamedStore): NamedLayoutInfo[] => store.layouts.map(({ name, at }) => ({ name, at }));

/**
 * Store a layout under a name. A name that exists is refused (`duplicate`) unless
 * `overwrite` is set; then the layout is replaced in place and the name keeps its spelling.
 */
export function putLayout(store: NamedStore, rawName: unknown, layout: unknown, at: number, overwrite: boolean): StoreResult {
  if (!isObject(layout)) return fail('invalid', 'A layout must be a JSON object.');
  const name = cleanName(rawName);
  const existing = findLayout(store, name);
  const problem = nameProblem(name, existing && overwrite ? [] : store.layouts.map((l) => l.name));
  if (problem) return fail(existing ? 'duplicate' : 'invalid', problem);
  if (existing) return { ok: true, store: { layouts: store.layouts.map((l) => (l === existing ? { name: l.name, at, layout } : l)) } };
  if (store.layouts.length >= LAYOUTS_MAX) return fail('full', `A workload can have at most ${LAYOUTS_MAX} named layouts. Delete one first.`);
  return { ok: true, store: { layouts: [...store.layouts, { name, at, layout }] } };
}

/** Give a layout another name; its place in the list and its time stay. */
export function renameLayout(store: NamedStore, from: unknown, rawTo: unknown): StoreResult {
  const existing = findLayout(store, from);
  if (!existing) return fail('missing', `There is no layout named "${cleanName(from)}".`);
  const to = cleanName(rawTo);
  const others = store.layouts.filter((l) => l !== existing).map((l) => l.name);
  const problem = nameProblem(to, others);
  if (problem) return fail(others.some((o) => sameName(o, to)) ? 'duplicate' : 'invalid', problem);
  return { ok: true, store: { layouts: store.layouts.map((l) => (l === existing ? { ...l, name: to } : l)) } };
}

export function removeLayout(store: NamedStore, name: unknown): StoreResult {
  const existing = findLayout(store, name);
  if (!existing) return fail('missing', `There is no layout named "${cleanName(name)}".`);
  return { ok: true, store: { layouts: store.layouts.filter((l) => l !== existing) } };
}

/** Move a layout one place up (-1) or down (1) in the list. */
export function reorderLayout(store: NamedStore, name: unknown, direction: -1 | 1): StoreResult {
  const existing = findLayout(store, name);
  if (!existing) return fail('missing', `There is no layout named "${cleanName(name)}".`);
  const index = store.layouts.indexOf(existing);
  const target = index + direction;
  if (target < 0 || target >= store.layouts.length) return fail('invalid', 'The layout is already at that end of the list.');
  const layouts = [...store.layouts];
  layouts[index] = layouts[target];
  layouts[target] = existing;
  return { ok: true, store: { layouts } };
}

/** The content of a file of named layouts. The file is outside data: what does not fit is dropped. */
export function readStore(value: unknown): NamedStore {
  const list = (value as { layouts?: unknown } | null)?.layouts;
  if (!Array.isArray(list)) return { layouts: [] };
  const layouts: NamedLayout[] = [];
  for (const entry of list as unknown[]) {
    if (!isObject(entry)) continue;
    const { name: rawName, at, layout } = entry as Partial<NamedLayout>;
    const name = cleanName(rawName);
    if (!isObject(layout) || nameProblem(name, layouts.map((l) => l.name)) !== null) continue;
    layouts.push({ name, at: typeof at === 'number' && Number.isFinite(at) ? at : 0, layout });
    if (layouts.length === LAYOUTS_MAX) break;
  }
  return { layouts };
}

/** The one layout of the old "Save layout", as the first named layout. Nothing saved: an empty store. */
export function migrateLegacy(legacy: unknown, at: number): NamedStore {
  return isObject(legacy) ? { layouts: [{ name: MIGRATED_NAME, at, layout: legacy }] } : { layouts: [] };
}

/** The bottom bar has room for `room` named layouts; the others are reached through the list. */
export function barSplit(list: NamedLayoutInfo[], room: number): { shown: NamedLayoutInfo[]; more: number } {
  const shown = list.slice(0, Math.max(room, 0));
  return { shown, more: list.length - shown.length };
}
