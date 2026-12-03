// The line under the board table: the ledger file, what the fold made of it, and when the
// file last changed. Pure, and free of Node code: the frontend imports it.
import { clock } from './layouthint.js';
import type { BoardView } from './protocol.js';

export interface FooterPart { text: string; warn: boolean }

/** How many line numbers of malformed rows are written out before "…". */
export const SKIPPED_SHOWN = 5;

const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const two = (n: number): string => String(n).padStart(2, '0');

/** `HH:MM:SS` for a time on the day of `now`, with the date in front for any other day. */
export function changedAt(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? clock(at) : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock(at)}`;
}

/** `(line 17)`, `(lines 3, 9)`, and with more than `SKIPPED_SHOWN`: `(lines 1, 2, 3, 4, 5, …)`. */
export function skippedLines(skipped: number[], malformed: number): string {
  if (skipped.length === 0) return '';
  const shown = skipped.slice(0, SKIPPED_SHOWN).join(', ');
  return ` (line${malformed === 1 ? '' : 's'} ${shown}${malformed > SKIPPED_SHOWN ? ', …' : ''})`;
}

/** The parts of the footer, in order; the frontend joins them with " · ". */
export function boardFooter(board: Pick<BoardView, 'rel' | 'rows' | 'malformed' | 'lines' | 'skipped' | 'mtime'> & Partial<Pick<BoardView, 'fenced' | 'ignored' | 'ignoredCount' | 'unreadEvents'>>, now = Date.now()): FooterPart[] {
  const parts: FooterPart[] = [{ text: board.rel, warn: false }];
  if (board.mtime === null) return [...parts, { text: 'no ledger file yet', warn: false }];
  parts.push({ text: `${count(board.lines, 'row')} folded to ${count(board.rows.length, 'task')}`, warn: false });
  if (board.malformed > 0) {
    parts.push({ text: `${count(board.malformed, 'malformed row')} skipped${skippedLines(board.skipped, board.malformed)}`, warn: true });
  }
  // A fenced ledger: rows that were not legal changed nothing, and events wait to be read.
  if (board.fenced) parts.push({ text: 'fenced', warn: false });
  if (board.ignoredCount) {
    const lines = (board.ignored ?? []).map((r) => r.line);
    parts.push({ text: `${count(board.ignoredCount, 'row')} ignored${skippedLines(lines.slice(-SKIPPED_SHOWN), board.ignoredCount)}`, warn: true });
  }
  if (board.unreadEvents) parts.push({ text: `${count(board.unreadEvents, 'unread event')} (wrk events)`, warn: true });
  parts.push({ text: `updated ${changedAt(board.mtime, now)}`, warn: false });
  return parts;
}
