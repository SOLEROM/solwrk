import { describe, expect, it } from 'vitest';
import type { TeamResult } from '../shared/src/protocol.js';
import { teamBadge, teamQuestion, teamSummary, teamTargets } from '../shared/src/team.js';

const role = (id: string, runtime: 'up' | 'exited' | 'missing', kind: 'claude' | 'shell' = 'claude', defaultUp = true) => ({ id, runtime, kind, defaultUp });
const TEAM = [role('mgr', 'up'), role('wrk-a', 'up'), role('wrk-b', 'missing', 'claude', false), role('sh', 'exited', 'shell'), role('logs', 'missing', 'shell')];

describe('the roles a team-wide action touches', () => {
  it('starts only what is not running, and restarts or stops only what has a session', () => {
    expect(teamTargets('up', TEAM).map((r) => r.id)).toEqual(['wrk-b', 'sh', 'logs']);
    expect(teamTargets('restart', TEAM).map((r) => r.id)).toEqual(['mgr', 'wrk-a', 'sh']);
    expect(teamTargets('down', TEAM).map((r) => r.id)).toEqual(['mgr', 'wrk-a', 'sh']);
    expect(teamTargets('up', TEAM.map((r) => ({ ...r, runtime: 'up' as const })))).toEqual([]);
    expect(teamTargets('down', [])).toEqual([]);
  });
});

describe('the question before a team-wide action', () => {
  it('names the workload and how many roles are affected', () => {
    const restart = teamQuestion('restart', 'demo', TEAM);
    expect(restart).toMatchObject({ title: 'Restart all of demo: 3 roles?', action: 'Restart all', danger: true, count: 3 });
    expect(restart.text).toContain('mgr, wrk-a, sh');
    expect(restart.text).toContain('The 2 Claude roles lose the conversation context');
    expect(restart.text).toContain('The 2 roles that are not running stay so.');

    const stop = teamQuestion('down', 'demo', TEAM);
    expect(stop).toMatchObject({ title: 'Stop all of demo: 3 roles?', action: 'Stop all', danger: true, count: 3 });
    expect(stop.text).toContain('ends the tmux session of 3 roles of demo');

    const start = teamQuestion('up', 'demo', TEAM);
    expect(start).toMatchObject({ title: 'Start all of demo: 3 roles?', action: 'Start all', danger: false, count: 3 });
    expect(start.text).toContain('wrk-b, sh, logs');
    expect(start.text).toContain('1 of them is outside the default set');
    expect(start.text).toContain('The 2 roles that are up are left alone.');
  });

  it('speaks of one role as one, and counts nothing when there is nothing to do', () => {
    const one = teamQuestion('down', 'demo', [role('sh', 'up', 'shell'), role('mgr', 'missing')]);
    expect(one.title).toBe('Stop all of demo: 1 role?');
    expect(one.text).not.toContain('conversation context');
    expect(teamQuestion('up', 'demo', [role('mgr', 'up')]).count).toBe(0);
    expect(teamQuestion('restart', 'demo', [role('mgr', 'missing')]).count).toBe(0);
  });

  it('shortens a long list of roles', () => {
    const many = Array.from({ length: 12 }, (_, i) => role(`w${i}`, 'up'));
    expect(teamQuestion('down', 'big', many).text).toContain('w7 and 4 more');
  });
});

describe('the summary of a team-wide action', () => {
  const result = (roles: TeamResult['roles'], code = 0, error: string | null = null): TeamResult => ({ workload: 'demo', verb: 'restart', code, roles, error });

  it('is one good line when every role went through', () => {
    const s = teamSummary(result([{ role: 'mgr', action: 'restarted', ok: true }, { role: 'sh', action: 'restarted (had exited)', ok: true }]));
    expect(s).toMatchObject({ bad: false, text: 'Restart all of demo: 2 roles restarted.' });
    expect(teamSummary(result([]))).toMatchObject({ bad: false, text: 'Restart all of demo: nothing to do.' });
  });

  it('lists each role and marks the ones that failed', () => {
    const s = teamSummary(result([{ role: 'mgr', action: 'restarted', ok: true }, { role: 'wrk-a', action: 'refused', ok: false, detail: 'name taken' }], 1));
    expect(s.bad).toBe(true);
    expect(s.text).toBe('Restart all of demo: 1 of 2 roles failed.');
    expect(s.lines).toEqual([{ text: 'mgr: restarted', bad: false }, { text: 'wrk-a: refused — name taken', bad: true }]);
  });

  it('says so when the runner failed as a whole', () => {
    const s = teamSummary(result([], 2, 'wrk: the file does not load'));
    expect(s).toMatchObject({ bad: true, text: 'Restart all of demo: the runner failed.' });
    expect(s.lines).toEqual([{ text: 'wrk: the file does not load', bad: true }]);
  });

  it('words the mark shown while it runs', () => {
    expect(teamBadge('up', 0, null)).toBe('starting…');
    expect(teamBadge('down', 2, 5)).toBe('stopping 2/5');
  });
});
