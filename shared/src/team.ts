// Team-wide actions: start, restart or stop every role of a workload at once. Which roles an
// action touches, what the cockpit asks before it, and how it sums up the result. Pure, and
// free of Node code: the runner, the backend and the frontend all use it.
import type { LifecycleVerb, Runtime, TeamResult } from './protocol.js';

export const TEAM_VERBS: readonly LifecycleVerb[] = ['up', 'restart', 'down'];

interface RoleState { id: string; runtime: Runtime; kind?: 'claude' | 'shell'; defaultUp?: boolean }

/**
 * The roles a team-wide action touches, in the order of the workload file.
 *
 * - `up` starts what is not running: a role without a session, and one whose program exited.
 * - `restart` and `down` take every role that has a session, running or exited. A restart of
 *   the team does not start a role that was not running.
 */
export function teamTargets<T extends RoleState>(verb: LifecycleVerb, roles: T[]): T[] {
  return roles.filter((r) => (verb === 'up' ? r.runtime !== 'up' : r.runtime !== 'missing'));
}

const WORD: Record<LifecycleVerb, { menu: string; action: string; ing: string; done: string }> = {
  up: { menu: 'Start all…', action: 'Start all', ing: 'starting', done: 'started' },
  restart: { menu: 'Restart all…', action: 'Restart all', ing: 'restarting', done: 'restarted' },
  down: { menu: 'Stop all…', action: 'Stop all', ing: 'stopping', done: 'stopped' },
};
export const teamWord = (verb: LifecycleVerb): (typeof WORD)[LifecycleVerb] => WORD[verb];

const count = (n: number, what = 'role'): string => `${n} ${what}${n === 1 ? '' : 's'}`;
const named = (roles: RoleState[]): string => {
  const ids = roles.map((r) => r.id);
  return ids.length > 8 ? `${ids.slice(0, 8).join(', ')} and ${ids.length - 8} more` : ids.join(', ');
};

export interface TeamQuestion { title: string; text: string; action: string; danger: boolean; count: number }

/** What the cockpit asks before a team-wide action. `count` 0: there is nothing to do, and the action is not offered. */
export function teamQuestion(verb: LifecycleVerb, workload: string, roles: RoleState[]): TeamQuestion {
  const hit = teamTargets(verb, roles);
  const agents = hit.filter((r) => r.kind === 'claude').length;
  const rest = roles.length - hit.length;
  const base = { action: WORD[verb].action, danger: verb !== 'up', count: hit.length };
  if (verb === 'up') {
    const extra = hit.filter((r) => r.defaultUp === false).length;
    return {
      ...base,
      title: `Start all of ${workload}: ${count(hit.length)}?`,
      text: `This starts the ${count(hit.length)} of ${workload} that ${hit.length === 1 ? 'is' : 'are'} not running: ${named(hit)}.`
        + (extra > 0 ? ` ${extra} of them ${extra === 1 ? 'is' : 'are'} outside the default set of wrk up.` : '')
        + (agents > 0 ? ` A Claude role begins with its boot turn (${count(agents, 'agent')}).` : '')
        + (rest > 0 ? ` The ${count(rest)} that ${rest === 1 ? 'is' : 'are'} up ${rest === 1 ? 'is' : 'are'} left alone.` : ''),
    };
  }
  const lost = agents > 0 ? ` ${agents === 1 ? 'The Claude role loses' : `The ${agents} Claude roles lose`} the conversation context; files and the board stay.` : '';
  if (verb === 'restart') {
    return {
      ...base,
      title: `Restart all of ${workload}: ${count(hit.length)}?`,
      text: `This kills the running program of ${count(hit.length)} of ${workload} and starts it again in the same tmux session: ${named(hit)}.${lost}`
        + (rest > 0 ? ` The ${count(rest)} that ${rest === 1 ? 'is' : 'are'} not running ${rest === 1 ? 'stays' : 'stay'} so.` : ''),
    };
  }
  return {
    ...base,
    title: `Stop all of ${workload}: ${count(hit.length)}?`,
    text: `This ends the tmux session of ${count(hit.length)} of ${workload}: ${named(hit)}.${lost}`,
  };
}

export interface TeamSummary { text: string; bad: boolean; lines: { text: string; bad: boolean }[] }

/** The result of a team-wide action in words: one line in all, and one line per role for the failures list. */
export function teamSummary(result: TeamResult): TeamSummary {
  const word = WORD[result.verb];
  const failed = result.roles.filter((r) => !r.ok);
  const lines = result.roles.map((r) => ({ text: `${r.role}: ${r.action}${r.detail ? ` — ${r.detail}` : ''}`, bad: !r.ok }));
  if (result.error) lines.push({ text: result.error, bad: true });
  const bad = failed.length > 0 || result.error !== null || result.code !== 0;
  const good = result.roles.length - failed.length;
  if (!bad) {
    return { bad, lines, text: result.roles.length === 0 ? `${word.action} of ${result.workload}: nothing to do.` : `${word.action} of ${result.workload}: ${count(good)} ${word.done}.` };
  }
  const what = failed.length > 0 ? `${failed.length} of ${count(result.roles.length)} failed` : 'the runner failed';
  return { bad, lines, text: `${word.action} of ${result.workload}: ${what}.` };
}

/** The mark on a workload while a team-wide action runs: `restarting 2/5`. */
export const teamBadge = (verb: LifecycleVerb, done: number, total: number | null): string =>
  total === null ? `${WORD[verb].ing}…` : `${WORD[verb].ing} ${done}/${total}`;
