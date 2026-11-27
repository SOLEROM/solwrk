// Find in a terminal's history. The history is in tmux, not in the browser: a panel is a
// tmux client and holds one screen. So tmux searches, in the copy mode of the pane, the
// same mode the mouse wheel uses: it scrolls to the match and marks it, in every client
// of the session. The program in the pane gets no key and keeps running.
import { countMatches, FIND_MAX, FIND_STEPS, findQuery, searchArg, type FindStep } from '../../shared/src/find.js';
import type { FindResult } from '../../shared/src/protocol.js';
import { captureHistory, tmux } from '../../shared/src/tmux.js';
import { FileError } from './files.js';
import type { Registry } from './registry.js';

/**
 * One step of a search in a role's or another terminal's pane:
 * `first` searches from where the pane is, towards older output, and counts the matches;
 * `older` and `newer` go to the next match in that direction (tmux wraps around at the ends);
 * `close` leaves the copy mode, back to the live screen.
 */
export async function findInTerminal(registry: Registry, terminalId: unknown, step: unknown, query: unknown): Promise<FindResult> {
  if (!FIND_STEPS.includes(step as FindStep)) throw new FileError(`step must be one of: ${FIND_STEPS.join(', ')}`);
  const known = (): ReturnType<Registry['target']> => (typeof terminalId === 'string' ? registry.target(terminalId) : undefined);
  if (!known()) await registry.refreshNow(); // a session that started a moment ago
  const target = known();
  if (!target) throw new FileError('unknown terminal, or it is not running', 404);
  const pane = `=${target.session}:`;
  const run = async (...args: string[]): Promise<string> => {
    const res = await tmux(args, target.socket);
    if (res.code !== 0) throw new FileError(`tmux could not search ${target.session}: ${res.stderr.trim() || `exit ${res.code}`}`, 500);
    return res.stdout.trim();
  };
  const state = async (): Promise<{ inMode: boolean; searching: boolean }> => {
    const [inMode, searching] = (await run('display-message', '-p', '-t', pane, '#{pane_in_mode}|#{search_present}')).split('|');
    return { inMode: inMode === '1', searching: searching === '1' };
  };

  const before = await state();
  if (step === 'close') {
    if (before.inMode) await run('send-keys', '-t', pane, '-X', 'cancel');
    return { found: false, count: null };
  }
  const text = findQuery(query);
  if (text === null) throw new FileError(`query must be 1 to ${FIND_MAX} characters of one line`);
  // A step needs the search that `first` started. If the pane left the copy mode since (a key
  // typed into the panel does that), the search starts again.
  if (step !== 'first' && before.inMode && before.searching) {
    await run('send-keys', '-t', pane, '-X', step === 'older' ? 'search-again' : 'search-reverse');
    return { found: true, count: null };
  }
  await run('copy-mode', '-t', pane);
  await run('send-keys', '-t', pane, '-X', 'search-backward-text', searchArg(text));
  const found = (await state()).searching;
  const history = found ? await captureHistory(target.session, target.socket) : null;
  return { found, count: history === null ? null : countMatches(history, text) };
}
