// Find in a terminal's history. tmux keeps the history and does the search, in its copy
// mode; this file holds the pure parts: what may be searched for, how the text is handed
// to tmux, and the count of matches. Free of Node code: the frontend imports it.

export const FIND_MAX = 200;
export const FIND_STEPS = ['first', 'older', 'newer', 'close'] as const;
export type FindStep = (typeof FIND_STEPS)[number];

/** The text to search for, or null when it cannot be searched: empty, too long, or with a control character. */
export function findQuery(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > FIND_MAX) return null;
  return /[\u0000-\u001f\u007f]/.test(value) ? null : value;
}

/**
 * The search text as one tmux argument. tmux reads an argument that ends in `;` as the end
 * of the command and drops the `;`; with a backslash before it, it is text again.
 */
export const searchArg = (query: string): string => (query.endsWith(';') ? `${query.slice(0, -1)}\\;` : query);

/** tmux ignores case when the search text has no capital letter, and only then. */
export const ignoresCase = (query: string): boolean => query === query.toLowerCase();

/**
 * How many times the text occurs in the captured history, by tmux's rules: a match lies
 * within one row of the terminal (a long line that was wrapped is several rows), and case
 * counts only when the text has a capital letter.
 */
export function countMatches(history: string, query: string): number {
  if (query === '') return 0;
  const fold = ignoresCase(query);
  const needle = fold ? query.toLowerCase() : query;
  let count = 0;
  for (const row of history.split('\n')) {
    const text = fold ? row.toLowerCase() : row;
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count += 1;
  }
  return count;
}

/** What the find bar says after a search. `count` is null when the history could not be counted. */
export function findLabel(found: boolean, count: number | null): string {
  if (!found) return 'no match';
  if (count === null || count < 1) return 'found';
  return count === 1 ? '1 match' : `${count} matches`;
}
