import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, makeProject, sleep, tmuxRaw, until, wrk } from './helpers.js';

const { dir, socket } = isolate('runner');
const file = makeProject(dir);
const pane = (role: string): string => tmuxRaw(socket, ['capture-pane', '-p', '-t', `=demo__${role}:`]);
const state = (role: string): string => (wrk(['status', file]).out.match(new RegExp(`^  ${role}\\s+(\\w+)`, 'm')) ?? [])[1] ?? '?';
const pid = (role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=demo__${role}:`, '#{pane_pid}']).trim();

beforeAll(() => killServer(socket));
afterAll(() => killServer(socket));

describe('wrk against a real tmux server', () => {
  it('starts the default set, one tagged session per role', async () => {
    const res = wrk(['up', file]);
    expect(res.code).toBe(0);
    const sessions = tmuxRaw(socket, ['list-sessions', '-F', '#{session_name} #{@solwrk_workload} #{@solwrk_role} #{session_windows}']).trim().split('\n').sort();
    expect(sessions).toEqual(['demo__ask demo ask 1', 'demo__mgr demo mgr 1', 'demo__sh demo sh 1', 'demo__wrk-alpha demo wrk-alpha 1']);
    await until(() => pane('wrk-alpha').includes('env WRK_ROLE'));
    const text = pane('wrk-alpha');
    expect(text).toContain('name=wrk-alpha');
    expect(text).toContain('mode=acceptEdits');
    expect(text).toContain('tools= Bash Read Write Edit Grep Glob');
    expect(text).toContain('WRK_ROLE=wrk-alpha WRK_FRONT=alpha');
    expect(text).toMatch(/cwd=.*\/project/);
    expect(state('wrk-beta')).toBe('missing');
  });

  it('is additive: a second up leaves running roles alone and adds the new one', async () => {
    const before = pid('mgr');
    const res = wrk(['up', 'demo', 'wrk-beta', 'mgr']);
    expect(res.out).toMatch(/wrk-beta\s+started/);
    expect(res.out).toMatch(/mgr\s+already up/);
    expect(pid('mgr')).toBe(before);
  });

  it('shows an exited role and restarts one role without touching the others', async () => {
    wrk(['up', 'demo', 'quick']);
    await until(() => state('quick') === 'exited');
    const mgr = pid('mgr');
    const ask = pid('ask');
    expect(wrk(['restart', 'demo', 'ask']).out).toMatch(/ask\s+restarted/);
    await until(() => pid('ask') !== '' && pid('ask') !== ask);
    expect(pid('mgr')).toBe(mgr);
    expect(state('ask')).toBe('up');
  });

  it('lets a pane use wrk for the board without naming the workload', async () => {
    tmuxRaw(socket, ['send-keys', '-t', '=demo__sh:', 'wrk task t1 title=hello status=open target=alpha priority=1 && wrk next alpha', 'Enter']);
    await until(() => pane('sh').includes('t1\talpha\thello') || /t1\s+alpha\s+hello/.test(pane('sh')));
    expect(wrk(['status', file]).out).toMatch(/open\s+1\s+alpha\s+-\s+t1\s+hello/);
    expect(wrk(['task', 't1', 'status=bogus'], dir + '/project').code).toBe(2);
  });

  it('stops one role, then the whole workload, and resumes from the ledger', async () => {
    expect(wrk(['down', 'demo', 'ask']).out).toMatch(/ask\s+stopped/);
    expect(state('ask')).toBe('missing');
    expect(state('mgr')).toBe('up');
    wrk(['down', 'demo']);
    await sleep(200);
    expect(tmuxRaw(socket, ['list-sessions']).trim()).toBe('');
    expect(wrk(['up', 'demo', 'mgr']).code).toBe(0);
    expect(wrk(['status', 'demo']).out).toContain('t1');
    expect(wrk(['up', 'demo', 'nobody']).code).toBe(2);
  });
});
