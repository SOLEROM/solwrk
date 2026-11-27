// Search across the state folders of a workload: a word or a phrase in every finding and
// report. This file holds the pure parts: what may be searched for, the matching lines of
// one text, the limits of one search and the words that tell about them. The backend walks
// the folders (backend/src/statesearch.ts). Free of Node code: the frontend imports it.
//
// Not to be mixed up with find.ts, which is find in a terminal's history, done by tmux.
//
// The text searched for is text, never a pattern: no regular expression is built from it,
// so no input can make the server backtrack.
import type { StateSearchFile, StateSearchHit, StateSearchLimit, StateSearchResult } from './protocol.js';

export interface StateSearchLimits {
  /** Characters of the text searched for, after the blanks around it are taken away. */
  queryMin: number;
  queryMax: number;
  /** A larger file is not read. The same size the files panel shows of a file. */
  fileBytes: number;
  /** Files read in one search. */
  files: number;
  /** Bytes read in one search, over all files. */
  totalBytes: number;
  /** Matching lines returned in one search. */
  matches: number;
  /** Matching lines returned of one file. */
  perFile: number;
  /** Characters of a matching line that are returned, and how many of them come before the first hit of a longer line. */
  snippet: number;
  lead: number;
}

export const STATE_SEARCH: StateSearchLimits = {
  queryMin: 2, queryMax: 200, fileBytes: 512 * 1024, files: 1000, totalBytes: 16 * 1024 * 1024,
  matches: 200, perFile: 20, snippet: 240, lead: 60,
};

/** The text to search for, or null when it cannot be searched: not one line of text, too short or too long. */
export function stateQuery(value: unknown, limits: StateSearchLimits = STATE_SEARCH): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length < limits.queryMin || text.length > limits.queryMax) return null;
  return /[\u0000-\u001f\u007f]/.test(text) ? null : text;
}

/** Lower case with every character in its place: a letter whose lower case has another length is kept. */
export function foldCase(text: string): string {
  const low = text.toLowerCase();
  if (low.length === text.length) return low;
  let out = '';
  for (const ch of text) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

/**
 * The lines of `text` that hold `query`, case ignored, at most `room` of them. `more` says
 * that at least one further line matches. A line counts once, with every hit marked.
 */
export function lineMatches(text: string, query: string, room: number, limits: StateSearchLimits = STATE_SEARCH): { matches: StateSearchHit[]; more: boolean } {
  const matches: StateSearchHit[] = [];
  const needle = foldCase(query);
  if (needle === '') return { matches, more: false };
  const low = foldCase(text);
  let line = 1;
  let counted = 0; // the newlines before this place are in `line`
  for (let at = low.indexOf(needle); at !== -1;) {
    if (matches.length >= room) return { matches, more: true };
    const start = low.lastIndexOf('\n', at - 1) + 1;
    const nl = low.indexOf('\n', at);
    const stop = nl === -1 ? low.length : nl;
    for (let i = low.indexOf('\n', counted); i !== -1 && i < start; i = low.indexOf('\n', i + 1)) line += 1;
    counted = start;
    const end = stop > start && text[stop - 1] === '\r' ? stop - 1 : stop;
    const hits: [number, number][] = [];
    for (let h = at; h !== -1 && h + needle.length <= end; h = low.indexOf(needle, h + needle.length)) hits.push([h - start, h - start + needle.length]);
    matches.push(snippet(text.slice(start, end), hits, limits));
    matches[matches.length - 1].line = line;
    at = nl === -1 ? -1 : low.indexOf(needle, nl + 1);
  }
  return { matches, more: false };
}

/** A whole line, or the window of a long one that starts a little before its first hit. */
function snippet(lineText: string, hits: [number, number][], limits: StateSearchLimits): StateSearchHit {
  if (lineText.length <= limits.snippet) return { line: 0, text: lineText, hits, cutStart: false, cutEnd: false };
  const from = Math.max(0, Math.min(hits[0][0] - limits.lead, lineText.length - limits.snippet));
  const to = from + limits.snippet;
  return {
    line: 0, text: lineText.slice(from, to),
    hits: hits.filter(([a, b]) => b > from && a < to).map(([a, b]): [number, number] => [Math.max(a, from) - from, Math.min(b, to) - from]),
    cutStart: from > 0, cutEnd: to < lineText.length,
  };
}

/** A matching line as plain and marked parts, in order. */
export function hitParts(hit: StateSearchHit): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [a, b] of hit.hits) {
    if (a > at) parts.push({ text: hit.text.slice(at, a), hit: false });
    parts.push({ text: hit.text.slice(a, b), hit: true });
    at = b;
  }
  if (at < hit.text.length || parts.length === 0) parts.push({ text: hit.text.slice(at), hit: false });
  return parts;
}

/**
 * One search: takes the files one by one and keeps every count inside its limit. The caller
 * asks `admit(size)` before it reads a file, hands the text to `add`, and stops when `done`.
 */
export class StateSearchRun {
  private readonly files: StateSearchFile[] = [];
  private readonly truncated: StateSearchLimit[] = [];
  private readonly skipped = { large: 0, binary: 0, unreadable: 0 };
  private total = 0;
  private scanned = 0;
  private bytes = 0;
  private stopped = false;

  constructor(private readonly query: string, private readonly limits: StateSearchLimits = STATE_SEARCH) {}

  /** Nothing more is read: a limit of the whole search was reached. */
  get done(): boolean { return this.stopped; }

  /** Note that a limit cut the result short. */
  cut(limit: StateSearchLimit): void {
    if (!this.truncated.includes(limit)) this.truncated.push(limit);
  }

  /** A file that was not read. */
  skip(why: keyof StateSearchRun['skipped']): void { this.skipped[why] += 1; }

  /** May a file of this size be read now? A file that is too large is left out and the search goes on. */
  admit(size: number): boolean {
    if (this.stopped) return false;
    if (size > this.limits.fileBytes) {
      this.skip('large');
      return false;
    }
    const over = this.scanned >= this.limits.files ? 'files' : this.bytes + size > this.limits.totalBytes ? 'bytes' : null;
    if (over === null) return true;
    this.cut(over);
    this.stopped = true;
    return false;
  }

  /** The text of one file that was read. */
  add(root: string, path: string, text: string): void {
    this.scanned += 1;
    this.bytes += text.length;
    const room = this.limits.matches - this.total;
    const { matches, more } = lineMatches(text, this.query, Math.min(room, this.limits.perFile), this.limits);
    if (more) {
      const whole = room <= this.limits.perFile; // the search is full, not only this file's share
      this.cut(whole ? 'matches' : 'perFile');
      if (whole) this.stopped = true;
    }
    if (matches.length === 0) return;
    this.total += matches.length;
    this.files.push({ root, path, matches, more });
  }

  result(roots: string[]): StateSearchResult {
    return {
      query: this.query, roots, files: [...this.files], total: this.total, scanned: this.scanned,
      skipped: { ...this.skipped }, truncated: [...this.truncated],
    };
  }
}

/** The files of a result under their state folders, in the order of the result. */
export function groupByRoot(result: StateSearchResult): { root: string; files: StateSearchFile[]; total: number }[] {
  const groups: { root: string; files: StateSearchFile[]; total: number }[] = [];
  for (const file of result.files) {
    let group = groups.find((g) => g.root === file.root);
    if (!group) groups.push(group = { root: file.root, files: [], total: 0 });
    group.files.push(file);
    group.total += file.matches.length;
  }
  return groups;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The count line of a result. A `+` says that there are more matching lines than are shown. */
export function summaryText(result: StateSearchResult): string {
  if (result.total === 0) return 'no matches';
  const more = result.truncated.includes('matches') || result.truncated.includes('perFile');
  return `${result.total}${more ? '+' : ''} matching line${result.total === 1 && !more ? '' : 's'} in ${plural(result.files.length, 'file')}`;
}

/** What to tell when a result is not whole; null when it is. */
export function truncationText(result: StateSearchResult, limits: StateSearchLimits = STATE_SEARCH): string | null {
  const said: Record<StateSearchLimit, string> = {
    matches: `Only the first ${limits.matches} matching lines are shown; search for something narrower.`,
    perFile: `Only the first ${limits.perFile} matching lines of a file are shown.`,
    files: `Only the first ${limits.files} files were searched.`,
    bytes: `The search stopped after ${Math.round(limits.totalBytes / (1024 * 1024))} MB of text.`,
    listing: 'A folder holds more files than the cockpit lists; the rest were not searched.',
  };
  const parts = result.truncated.map((limit) => said[limit]);
  const left = result.skipped.large + result.skipped.binary + result.skipped.unreadable;
  if (left > 0) parts.push(`${plural(left, 'file')} ${left === 1 ? 'was' : 'were'} not searched: too large, not text, or unreadable.`);
  return parts.length === 0 ? null : parts.join(' ');
}
