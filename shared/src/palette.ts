// The command palette's filter: which entries match what was typed, and in what order.
// Pure, and free of Node code: the frontend imports it.

export interface PaletteEntry {
  title: string;
  /** Words that find the entry without being shown in its title: its kind, its workload. */
  keywords?: string;
}
export interface Ranked<T> {
  item: T;
  score: number;
  /** The positions in the title of the letters that matched, ascending. */
  marks: number[];
}

/** How many entries the palette lists at most. */
export const PALETTE_MAX = 60;

const WORD_START = /[\s\-_.:/·(]/;
const range = (from: number, length: number): number[] => Array.from({ length }, (_, i) => from + i);

/** Where `word` begins in `title` at the start of a word, or -1. */
function atWordStart(title: string, word: string): number {
  for (let at = title.indexOf(word); at !== -1; at = title.indexOf(word, at + 1)) {
    if (at === 0 || WORD_START.test(title[at - 1])) return at;
  }
  return -1;
}

/** The letters of `word` in order somewhere in `title`: their positions, or null. */
function inOrder(title: string, word: string): number[] | null {
  const at: number[] = [];
  let from = 0;
  for (const letter of word) {
    const found = title.indexOf(letter, from);
    if (found === -1) return null;
    at.push(found);
    from = found + 1;
  }
  return at;
}

/** How well one word of the query fits an entry, with the letters it matched; null if it does not fit. */
function fit(title: string, keywords: string, word: string): { score: number; marks: number[] } | null {
  if (title === word) return { score: 120, marks: range(0, word.length) };
  if (title.startsWith(word)) return { score: 100, marks: range(0, word.length) };
  const start = atWordStart(title, word);
  if (start !== -1) return { score: 80, marks: range(start, word.length) };
  const inside = title.indexOf(word);
  if (inside !== -1) return { score: 60, marks: range(inside, word.length) };
  if (keywords.includes(word)) return { score: 20, marks: [] };
  const spread = word.length >= 2 ? inOrder(title, word) : null;
  if (spread) return { score: Math.max(40 - (spread[spread.length - 1] - spread[0] + 1 - word.length), 21), marks: spread };
  return null;
}

/**
 * The entries that match `query`, best first. Every word of the query must fit: as the
 * start of the title, the start of a word in it, a part of it, a keyword, or as letters in
 * order. Equal fits keep the order given, the shorter title first. Without a query: all,
 * in the order given.
 */
export function rankEntries<T extends PaletteEntry>(items: readonly T[], query: string, limit = PALETTE_MAX): Ranked<T>[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return items.slice(0, limit).map((item) => ({ item, score: 0, marks: [] }));
  const out: (Ranked<T> & { order: number })[] = [];
  items.forEach((item, order) => {
    const title = item.title.toLowerCase();
    const keywords = (item.keywords ?? '').toLowerCase();
    let score = 0;
    const marks = new Set<number>();
    for (const word of words) {
      const got = fit(title, keywords, word);
      if (!got) return;
      score += got.score;
      got.marks.forEach((m) => marks.add(m));
    }
    out.push({ item, score: score / words.length, marks: [...marks].sort((a, b) => a - b), order });
  });
  out.sort((a, b) => b.score - a.score || a.item.title.length - b.item.title.length || a.order - b.order);
  return out.slice(0, limit).map(({ item, score, marks }) => ({ item, score, marks }));
}

/** A title cut into the parts that matched and the parts that did not, to mark the first. */
export function markParts(title: string, marks: readonly number[]): { text: string; hit: boolean }[] {
  const hits = new Set(marks);
  const parts: { text: string; hit: boolean }[] = [];
  [...title].forEach((letter, i) => {
    const hit = hits.has(i);
    const last = parts[parts.length - 1];
    if (last && last.hit === hit) last.text += letter;
    else parts.push({ text: letter, hit });
  });
  return parts;
}

/** The selected row after an arrow key: it wraps at both ends, and stays inside a list that got shorter. */
export function moveSelection(index: number, by: number, count: number): number {
  if (count <= 0) return 0;
  const at = Math.min(Math.max(index, 0), count - 1);
  return by === 0 ? at : (at + by + count) % count;
}
