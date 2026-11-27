// Fronts of a worker role: a role with `fronts: [alpha, beta]` in the workload file is run
// once per front, as the roles `<id>-alpha` and `<id>-beta`. Here: the check of a new front's
// name, and the two edits of the workload file's text that add or remove one. The text is
// changed through its parsed document, as the Config forms do, so comments and the order of
// keys survive; where the list stands on one line, only that list is replaced in the text.
// Free of Node code: the frontend imports the checks.
import { isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
import { FRONT_ID, isId } from './ids.js';

export class FrontError extends Error {}

/** What the checks need of a role: its id and its front (null: a role without fronts). */
export interface RoleRef { id: string; front: string | null }

/** The id written in the workload file: `wrk` for the role `wrk-alpha`. */
export const baseOf = (role: RoleRef): string =>
  role.front === null ? role.id : role.id.slice(0, role.id.length - role.front.length - 1);

/** The fronts of the role written as `base`, in the order of the file. Empty: not a role with fronts. */
export const frontsOf = (roles: RoleRef[], base: string): string[] =>
  roles.filter((r) => r.front !== null && baseOf(r) === base).map((r) => r.front as string);

/** Why `front` cannot be added to the role `base`, or null if it can. */
export function frontProblem(roles: RoleRef[], base: string, front: string): string | null {
  const fronts = frontsOf(roles, base);
  if (fronts.length === 0) return `"${base}" is not a role with fronts`;
  if (front === '') return 'the front needs a name';
  if (!FRONT_ID.test(front)) return 'a front name is letters, digits, "-" and "_", begins with a letter or a digit, and has at most 24 characters';
  const same = fronts.find((f) => f.toLowerCase() === front.toLowerCase());
  if (same !== undefined) return same === front ? `${base} already has the front "${front}"` : `${base} already has the front "${same}", which differs only in capitals`;
  const id = `${base}-${front}`;
  if (!isId(id)) return `the role would be "${id}", and a role id has at most 40 characters`;
  if (roles.some((r) => r.id === id)) return `a role named "${id}" exists already`;
  return null;
}

/** The roles a workload file's data expands to, as far as the checks need them. Loose: the file may not be valid. */
function refsOf(data: unknown): RoleRef[] {
  const roles = (data as { roles?: unknown } | null)?.roles;
  if (!Array.isArray(roles)) return [];
  return roles.flatMap((raw): RoleRef[] => {
    const role = raw as { id?: unknown; fronts?: unknown } | null;
    if (typeof role?.id !== 'string') return [];
    const fronts = Array.isArray(role.fronts) ? role.fronts.filter((f): f is string => typeof f === 'string') : [];
    return fronts.length === 0 ? [{ id: role.id, front: null }] : fronts.map((front) => ({ id: `${role.id}-${front}`, front }));
  });
}

interface Opened { doc: Document; role: YAMLMap; fronts: YAMLSeq; names: string[]; refs: RoleRef[] }

function open(text: string, base: string): Opened {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) throw new FrontError('the workload file is not valid YAML; repair it in the Config view first');
  let data: unknown;
  try {
    data = doc.toJS();
  } catch {
    throw new FrontError('the workload file cannot be read as data; repair it in the Config view first');
  }
  const roles = doc.get('roles', true);
  const role = isSeq(roles) ? roles.items.find((item): item is YAMLMap => isMap(item) && item.get('id') === base) : undefined;
  const fronts = role?.get('fronts', true);
  if (!role || !isSeq(fronts) || fronts.items.length === 0) throw new FrontError(`"${base}" is not a role with fronts in the workload file`);
  const names = namesOf(fronts);
  return { doc, role, fronts, names, refs: refsOf(data) };
}

/** The text of the changed document, with the file's own habit for one-line lists: `[a, b]` or `[ a, b ]`. */
function written(doc: Document, text: string): string {
  const tight = (text.match(/[[{]\S/g) ?? []).length >= (text.match(/[[{] /g) ?? []).length;
  return doc.toString({ lineWidth: 0, flowCollectionPadding: !tight });
}

const plain = (name: string): string => {
  const back = parseDocument(name);
  return back.errors.length === 0 && back.toJS() === name ? name : JSON.stringify(name);
};
const namesOf = (seq: YAMLSeq): string[] => seq.items.map((item) => (isScalar(item) ? String(item.value) : ''));

/**
 * Writing the whole document again keeps the comments but not their columns, and brings
 * every one-line list to one habit. So a list that stands on one line, `[alpha, beta]`, is
 * replaced in the text itself, and nothing else in the file moves. `lists` are the lists to
 * replace with their new items. Null when one of them is not such a list.
 */
function inPlace(text: string, lists: { seq: YAMLSeq; names: string[] }[]): string | null {
  let out = text;
  for (const { seq, names } of [...lists].sort((x, y) => (y.seq.range?.[0] ?? 0) - (x.seq.range?.[0] ?? 0))) {
    if (!seq.range || !seq.flow) return null;
    const [from, to] = seq.range;
    const was = text.slice(from, to);
    if (!/^\[[^\]\n#&*!]*\]$/.test(was)) return null;
    const pad = /^\[\s/.test(was) ? ' ' : '';
    out = `${out.slice(0, from)}[${pad}${names.map(plain).join(', ')}${pad}]${out.slice(to)}`;
  }
  return out;
}

/** `near` if it is the same data as the changed document, else the document written anew. */
function finish(doc: Document, text: string, near: string | null): string {
  if (near !== null) {
    const check = parseDocument(near);
    try {
      if (check.errors.length === 0 && JSON.stringify(check.toJS()) === JSON.stringify(doc.toJS())) return near;
    } catch {
      /* not comparable: write the document */
    }
  }
  return written(doc, text);
}

/**
 * The workload file's text with `front` added to the fronts of the role `base`.
 *
 * `defaultUp` says whether the new role belongs to the default set of `wrk up`. Without a
 * `default_up` key every front is in the set, so the key is written only when it is needed:
 * to keep the new front out, it is set to the fronts there were.
 */
export function addFront(text: string, base: string, front: string, defaultUp: boolean): string {
  const { doc, role, fronts, names, refs } = open(text, base);
  const problem = frontProblem(refs, base, front);
  if (problem) throw new FrontError(problem);
  const up = role.get('default_up', true);
  const lists = [{ seq: fronts, names: [...names, front] }];
  let near: string | null = null;
  if (isSeq(up)) {
    if (defaultUp) lists.push({ seq: up, names: [...namesOf(up), front] });
    near = inPlace(text, lists);
    if (defaultUp) up.add(doc.createNode(front));
  } else if (up === undefined) {
    if (defaultUp) near = inPlace(text, lists);
    else {
      const before = doc.createNode(names) as YAMLSeq;
      before.flow = true;
      role.set('default_up', before);
    }
  }
  fronts.add(doc.createNode(front));
  return finish(doc, text, near);
}

/** The workload file's text without `front` in the role `base`. The last front of a role stays: `fronts` must not be empty. */
export function removeFront(text: string, base: string, front: string): string {
  const { doc, role, fronts, names } = open(text, base);
  const at = names.indexOf(front);
  if (at < 0) throw new FrontError(`${base} has no front "${front}" in the workload file`);
  if (names.length === 1) throw new FrontError(`"${front}" is the last front of ${base}, and a role with fronts needs one. Change the role itself in the Config view.`);
  const up = role.get('default_up', true);
  const lists = [{ seq: fronts, names: names.filter((n) => n !== front) }];
  if (isSeq(up) && namesOf(up).includes(front)) lists.push({ seq: up, names: namesOf(up).filter((n) => n !== front) });
  const near = inPlace(text, lists);
  fronts.items.splice(at, 1);
  if (isSeq(up)) {
    const i = up.items.findIndex((item) => isScalar(item) && item.value === front);
    if (i >= 0) up.items.splice(i, 1);
  }
  return finish(doc, text, near);
}
