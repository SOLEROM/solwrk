import { describe, expect, it } from 'vitest';
import type { Runtime } from '../shared/src/protocol.js';
import { exitedNote, formatDuration, runCounts, topBarCounts, uptimeNote, workloadCrumb, workloadRunState } from '../shared/src/runstate.js';

const roles = (...runtimes: Runtime[]): { runtime: Runtime }[] => runtimes.map((runtime) => ({ runtime }));

describe('what the tree says beside a workload', () => {
  it('says stopped when no role has a terminal', () => {
    expect(workloadRunState(roles('missing', 'missing', 'missing'))).toEqual({ stopped: true, up: 0, total: 3, label: 'stopped' });
  });

  it('keeps the count while some roles are up', () => {
    expect(workloadRunState(roles('up', 'missing', 'up')).label).toBe('2/3 up');
    expect(workloadRunState(roles('up', 'exited', 'missing'))).toEqual({ stopped: false, up: 1, total: 3, label: '1/3 up' });
    expect(workloadRunState(roles('up', 'up')).label).toBe('2/2 up');
  });

  it('keeps the count when nothing is up but a role exited: its window is still there', () => {
    expect(workloadRunState(roles('exited', 'missing'))).toEqual({ stopped: false, up: 0, total: 2, label: '0/2 up' });
  });

  it('says stopped for a workload without roles', () => {
    expect(workloadRunState([]).label).toBe('stopped');
  });
});

describe('the counts in the top bar', () => {
  it('counts roles by runtime', () => {
    expect(runCounts(roles('up', 'exited', 'missing', 'up'))).toEqual({ up: 2, exited: 1, total: 4 });
  });

  it('speaks of the selected workload: N of M roles up, and who exited', () => {
    expect(topBarCounts(roles('up', 'up', 'up', 'up', 'up', 'up', 'exited'), true)).toBe('6 of 7 roles up · 1 exited');
    expect(topBarCounts(roles('up', 'missing'), true)).toBe('1 of 2 roles up');
    expect(topBarCounts(roles('missing'), true)).toBe('0 of 1 role up');
    expect(topBarCounts([], true)).toBe('0 of 0 roles up');
  });

  it('keeps the overall counts when no workload is selected', () => {
    expect(topBarCounts(roles('up', 'exited', 'missing'), false)).toBe('1 up · 1 exited');
    expect(topBarCounts([], false)).toBe('0 up · 0 exited');
  });
});

describe('the project / workload breadcrumb', () => {
  it('takes the project from the name of the root folder', () => {
    expect(workloadCrumb({ id: 'orchard', root: '/srv/orchard-platform' })).toEqual({ project: 'orchard-platform', workload: 'orchard' });
    expect(workloadCrumb({ id: 'orchard', root: '/srv/orchard-platform/' }).project).toBe('orchard-platform');
  });

  it('has no project when the root is not known or is the file system root', () => {
    expect(workloadCrumb({ id: 'invalid-1', root: '' })).toEqual({ project: null, workload: 'invalid-1' });
    expect(workloadCrumb({ id: 'x', root: '/' }).project).toBeNull();
  });
});

describe('the line below the terminal of a role that exited', () => {
  it('names the exit status, zero too', () => {
    expect(exitedNote(3).head).toBe('Exited (status 3)');
    expect(exitedNote(0).head).toBe('Exited (status 0)');
  });

  it('leaves the status out when tmux did not report one', () => {
    expect(exitedNote(null).head).toBe('Exited');
    expect(exitedNote(undefined).head).toBe('Exited');
  });

  it('says that the session is kept', () => {
    expect(exitedNote(1).rest).toBe(' — the session is kept so you can read the last screen.');
  });
});

describe('how long a role has been up', () => {
  const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;

  it('writes a length of time in at most two units', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45 * S + 999)).toBe('45s');
    expect(formatDuration(60 * S)).toBe('1m');
    expect(formatDuration(12 * M + 59 * S)).toBe('12m');
    expect(formatDuration(H)).toBe('1h 0m');
    expect(formatDuration(2 * H + 14 * M + 30 * S)).toBe('2h 14m');
    expect(formatDuration(D - 1)).toBe('23h 59m');
    expect(formatDuration(3 * D + 4 * H + 50 * M)).toBe('3d 4h');
  });

  it('never shows a time below zero or a broken one', () => {
    expect(formatDuration(-5 * M)).toBe('0s'); // the browser's clock is behind the server's
    expect(formatDuration(Number.NaN)).toBe('0s');
  });

  it('tells the uptime of a role that is up and when an exited one ended', () => {
    const now = 1_800_000_000_000;
    expect(uptimeNote({ runtime: 'up', startedAt: now - 2 * H - 14 * M, exitedAt: null }, now)).toBe('up 2h 14m');
    expect(uptimeNote({ runtime: 'exited', startedAt: null, exitedAt: now - 5 * M }, now)).toBe('exited 5m ago');
  });

  it('says nothing when the time is not known', () => {
    const now = 1_800_000_000_000;
    expect(uptimeNote({ runtime: 'up', startedAt: null, exitedAt: null }, now)).toBe(''); // started by an older wrk
    expect(uptimeNote({ runtime: 'up' }, now)).toBe(''); // a snapshot from an older backend
    expect(uptimeNote({ runtime: 'exited', startedAt: null, exitedAt: null }, now)).toBe('');
    expect(uptimeNote({ runtime: 'missing', startedAt: now - M, exitedAt: now - M }, now)).toBe('');
  });
});
