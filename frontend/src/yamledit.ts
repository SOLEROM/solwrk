// Edits to a YAML text made by the Config forms. The text stays the single source: a form
// change is applied to the parsed document and written back, so comments and the order of
// keys survive (the layout of a touched value may be normalised).
import { isMap, isScalar, isSeq, parseDocument, type Document } from 'yaml';

export type Path = (string | number)[];

export interface Parsed { data: unknown; error: string | null }

export function parseYaml(text: string): Parsed {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    const e = doc.errors[0];
    return { data: null, error: `line ${e.linePos?.[0].line ?? 1}: ${e.message.split('\n')[0]}` };
  }
  try {
    return { data: doc.toJS() as unknown, error: null };
  } catch (err) {
    return { data: null, error: (err as Error).message.split('\n')[0] }; // a file that abuses aliases
  }
}

/** Apply `change` to the document behind `text`. A text that does not parse is returned as it is. */
export function mutate(text: string, change: (doc: Document) => void): string {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) return text;
  try {
    change(doc);
  } catch (err) {
    console.error('solwrk: form edit not applied:', err);
    return text;
  }
  // Keep the file's own habit for one-line lists: `[a, b]` or `[ a, b ]`.
  const tight = (text.match(/[[{]\S/g) ?? []).length >= (text.match(/[[{] /g) ?? []).length;
  return doc.toString({ lineWidth: 0, flowCollectionPadding: !tight });
}

/** A node for `value`; a list of plain values is written on one line: `[a, b]`. */
function nodeFor(doc: Document, value: unknown): unknown {
  const node = doc.createNode(value);
  if (isSeq(node) && node.items.every((item) => isScalar(item))) node.flow = true;
  return node;
}

/** Set the value at `path`, or remove the key when `value` is undefined. */
export function setAt(text: string, path: Path, value: unknown): string {
  return mutate(text, (doc) => {
    if (value === undefined) {
      if (!doc.hasIn(path)) return;
      doc.deleteIn(path);
      // `defaults:` left without keys says nothing: drop it too
      const top = path[0];
      const parent = path.length === 2 ? doc.get(top, true) : null;
      if (isMap(parent) && parent.items.length === 0) doc.delete(top);
      return;
    }
    const parentPath = path.slice(0, -1);
    const parent = parentPath.length > 0 ? doc.getIn(parentPath, true) : doc.contents;
    const last = path[path.length - 1];
    if (parentPath.length > 0 && parent !== undefined && !isMap(parent) && !isSeq(parent) && typeof last === 'string') {
      // the parent is there but empty (`board:` with nothing under it): make it a mapping
      doc.setIn(parentPath, doc.createNode({ [last]: value }));
      return;
    }
    doc.setIn(path, nodeFor(doc, value));
  });
}

/** Append an item to the list at `path`, creating the list if needed. */
export function addAt(text: string, path: Path, value: unknown): string {
  return mutate(text, (doc) => {
    if (isSeq(doc.getIn(path, true))) doc.addIn(path, doc.createNode(value));
    else doc.setIn(path, doc.createNode([value]));
  });
}

/** Swap two neighbours in the list at `path`. */
export function moveAt(text: string, path: Path, index: number, by: -1 | 1): string {
  return mutate(text, (doc) => {
    const seq = doc.getIn(path, true);
    const to = index + by;
    if (!isSeq(seq) || to < 0 || to >= seq.items.length) return;
    [seq.items[index], seq.items[to]] = [seq.items[to], seq.items[index]];
  });
}

/** Rename a key of the mapping at `path`, keeping its place and its value. */
export function renameKey(text: string, path: Path, from: string, to: string): string {
  return mutate(text, (doc) => {
    const map = doc.getIn(path, true);
    if (!isMap(map) || map.has(to)) return;
    const pair = map.items.find((p) => isScalar(p.key) && p.key.value === from);
    if (pair) pair.key = doc.createNode(to);
  });
}
