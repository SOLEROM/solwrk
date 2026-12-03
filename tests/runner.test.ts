import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachCommand } from '../shared/src/ids.js';
import { parsePanes, uncollected, type PaneInfo } from '../shared/src/tmux.js';
import { roleStates } from '../runner/src/ops.js';
import { loadWorkload } from '../shared/src/spec.js';
import { isolate, killServer, makeProject, sleep, tmuxRaw, until, wrk, WRK } from './helpers.js';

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
    expect(text).toContain('disallowed= Agent');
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

  it('refuses an agent whose name already runs in another workload, until a prefix sets them apart', async () => {
    const other = join(dir, 'other', 'workload.yaml');
    mkdirSync(join(dir, 'other'));
    const team = (prefix: string): string => `name: other\n${prefix}roles:\n  - { id: mgr, prompt: "builtin:mgr" }\n  - { id: sh, kind: shell, command: "exec sh" }\n`;
    writeFileSync(other, team(''));
    expect(state('mgr')).toBe('up');
    const res = wrk(['up', other]);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/mgr\s+refused — an agent named "mgr" already runs in workload demo/);
    expect(res.out).toMatch(/sh\s+started/); // a shell has no agent name
    expect(wrk(['restart', other, 'mgr']).out).toMatch(/mgr\s+refused/);
    expect(tmuxRaw(socket, ['list-sessions', '-F', '#{session_name}'])).not.toContain('other__mgr');
    writeFileSync(other, team('name_prefix: "o-"\n'));
    expect(wrk(['up', other]).out).toMatch(/mgr\s+started/);
    expect(tmuxRaw(socket, ['display-message', '-p', '-t', '=other__mgr:', '#{@solwrk_name}']).trim()).toBe('o-mgr');
    // and the other way round: demo may not take a name that `other` now holds
    wrk(['down', 'demo', 'ask']);
    writeFileSync(other, team('').replace('id: mgr', 'id: ask'));
    expect(wrk(['up', other, 'ask']).out).toMatch(/ask\s+started/);
    expect(wrk(['up', 'demo', 'ask']).out).toMatch(/ask\s+refused — an agent named "ask" already runs in workload other/);
    wrk(['down', other]);
    tmuxRaw(socket, ['kill-session', '-t', '=other__mgr']);
    expect(wrk(['up', 'demo', 'ask']).out).toMatch(/ask\s+started/);
  });

  it('refuses a second workload file with the name of one that runs', () => {
    const twin = join(dir, 'twin', 'workload.yaml');
    mkdirSync(join(dir, 'twin'));
    writeFileSync(twin, 'name: demo\nname_prefix: "tw-"\nroles:\n  - { id: extra, kind: shell, command: "exec sh" }\n  - { id: mgr, prompt: "builtin:mgr" }\n');
    expect(state('mgr')).toBe('up');
    for (const verb of ['up', 'restart']) {
      const res = wrk([verb, twin, 'extra']);
      expect(res.code).toBe(1);
      expect(res.out).toMatch(new RegExp(`extra\\s+refused — a workload named "demo" already runs from ${file.replace(/[.]/g, '\\.')}`));
    }
    expect(tmuxRaw(socket, ['list-sessions', '-F', '#{session_name}'])).not.toContain('demo__extra');
  });

  it('runs two `wrk up` at once one after the other: each role is started once', async () => {
    wrk(['down', 'demo', 'ask', 'wrk-beta']);
    const run = (): Promise<string> => new Promise((r) => execFile(WRK, ['up', 'demo', 'ask', 'wrk-beta'], (_err, out) => r(String(out))));
    const [a, b] = await Promise.all([run(), run()]);
    for (const role of ['ask', 'wrk-beta']) {
      const said = [a, b].map((out) => (out.match(new RegExp(`${role}\\s+(started|already up)`)) ?? [])[1]).sort();
      expect(said).toEqual(['already up', 'started']);
    }
    expect(tmuxRaw(socket, ['list-sessions', '-F', '#{session_name}']).split('\n').filter((n) => n === 'demo__ask')).toHaveLength(1);
    const tag = (role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=demo__${role}:`, '#{@solwrk_instance}']).trim();
    expect(tag('ask')).toMatch(/^[0-9a-f-]{36}$/);
    const before = tag('ask');
    wrk(['restart', 'demo', 'ask']);
    expect(tag('ask')).not.toBe(before); // a restart is a new instance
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

  it('takes the attach command the cockpit copies: workload name, then the role', () => {
    // No terminal here, so attach itself cannot be shown; a role that is down proves the words are read.
    const res = wrk(attachCommand('demo', 'ask').split(' ').slice(1));
    expect(res.code).toBe(1);
    expect(res.out).toContain('ask is not running. Start it: wrk up demo ask');
    expect(wrk(attachCommand('demo', 'nobody').split(' ').slice(1)).code).toBe(2);
  });

  it('records when a role was started, and a restart moves that time', async () => {
    const times = async (role: string) => (await roleStates(loadWorkload(file))).find((s) => s.role.id === role)!;
    wrk(['up', 'demo', 'sh']);
    const created = Number(tmuxRaw(socket, ['display-message', '-p', '-t', '=demo__sh:', '#{session_created}']));
    const first = await times('sh');
    expect(first.runtime).toBe('up');
    expect(Math.abs(first.startedAt! / 1000 - created)).toBeLessThan(30); // a new session: both clocks agree
    expect(first.exitedAt).toBeNull();
    await sleep(20);
    expect(wrk(['restart', 'demo', 'sh']).out).toMatch(/sh\s+restarted/);
    const second = await times('sh');
    expect(second.startedAt!).toBeGreaterThan(first.startedAt!);
    expect(Number(tmuxRaw(socket, ['display-message', '-p', '-t', '=demo__sh:', '#{session_created}']))).toBe(created); // tmux's own clock did not move
    expect(wrk(['status', file]).out).toMatch(/^  sh\s+up\s+shell {2}\(up \d+s\)$/m);
  });

  it('tells when an exited role ended, and no uptime for a session without a start time', async () => {
    wrk(['up', 'demo', 'quick']);
    await until(() => state('quick') === 'exited');
    const quick = (await roleStates(loadWorkload(file))).find((s) => s.role.id === 'quick')!;
    expect(quick.startedAt).toBeNull();
    expect(Math.abs(quick.exitedAt! - Date.now())).toBeLessThan(60_000);
    expect(wrk(['status', file]).out).toMatch(/^  quick\s+exited\s+shell {2}\(exited \d+s ago\)$/m);
    // A role started by a wrk from before the start time was recorded has no such tag.
    tmuxRaw(socket, ['set-option', '-u', '-t', '=demo__sh:', '@solwrk_started']);
    expect((await roleStates(loadWorkload(file))).find((s) => s.role.id === 'sh')).toMatchObject({ runtime: 'up', startedAt: null });
    expect(wrk(['status', file]).out).toMatch(/^  sh\s+up\s+shell$/m);
  });
});

describe('the pane listing', () => {
  const line = (...f: string[]): string => f.join('|||');

  it('reads the start time and the time of death before the file', () => {
    const [up, dead, old] = parsePanes([
      line('demo__mgr', '0', '', '1', '1000', 'node', 'demo', 'mgr', 'demo-mgr', '1800000000123', '', '1', 'i-1', '/p/a|||b/workload.yaml'),
      line('demo__quick', '1', '3', '0', '990', 'sh', 'demo', 'quick', '', '1799999999000', '1800000001', '0', '', '/p/workload.yaml'),
      line('demo__old', '0', '', '0', '0', 'sh', 'demo', 'old', '', '', '', '', '', '/p/workload.yaml'),
      line('too', 'short'),
    ].join('\n'), 1010);
    expect(up).toMatchObject({ session: 'demo__mgr', dead: false, quietFor: 10, name: 'demo-mgr', startedAt: 1800000000123, diedAt: null, piped: true, instance: 'i-1', file: '/p/a|||b/workload.yaml' });
    expect(dead).toMatchObject({ dead: true, exitStatus: 3, startedAt: 1799999999000, diedAt: 1800000001000, piped: false, file: '/p/workload.yaml' });
    expect(old).toMatchObject({ role: 'old', startedAt: null, diedAt: null, quietFor: null, file: '/p/workload.yaml' });
  });

  it('tells a closed pane whose process tmux has not collected', () => {
    // tmux then prints pane_dead=1 with neither a status nor a time of death; listPanes makes it collect
    const row = (dead: string, status: string, died: string): PaneInfo => parsePanes(line('demo__quick', dead, status, '0', '990', 'sh', 'demo', 'quick', '', '1799999999000', died, '0', '', '/p/workload.yaml'), 1010)[0];
    expect(uncollected(row('1', '', ''))).toBe(true);
    expect(row('1', '', '')).toMatchObject({ dead: true, exitStatus: null, diedAt: null });
    expect(uncollected(row('1', '3', '1800000001'))).toBe(false);
    expect(uncollected(row('1', '', '1800000001'))).toBe(false); // ended by a signal: no status, but a time
    expect(uncollected(row('1', '0', ''))).toBe(false); // a tmux without pane_dead_time
    expect(uncollected(row('0', '', ''))).toBe(false);
  });

  it('takes a start time that is not a number as not known', () => {
    const [pane] = parsePanes(line('s', '0', '', '0', '5', 'sh', 'demo', 'r', '', 'soon', 'x', '', '', ''), 10);
    expect(pane).toMatchObject({ startedAt: null, diedAt: null, file: '' });
  });
});

describe('the board commands with --workload', () => {
  // A second project with a board and one without, and `dir` as a folder outside both: no
  // workload.yaml above it, and more than one known workload, so nothing is picked by default.
  const project = (name: string, board: string): string => {
    const root = join(dir, name);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'workload.yaml'), `name: ${name}\n${board}roles:\n  - { id: sh, kind: shell, command: "exec sh" }\n`);
    return join(root, 'workload.yaml');
  };
  const side = project('side', 'board:\n  file: queue.jsonl\n');
  const bare = project('bare', '');
  const ids = (res: { out: string }): string[] => (JSON.parse(res.out) as { id: string }[]).map((r) => r.id);
  const NONE = /^wrk: no workload: pass a workload file, run inside a directory/;

  it('reaches a workload by name and by file from a folder outside it', () => {
    expect(wrk(['add', side]).code).toBe(0);
    expect(wrk(['add', bare]).code).toBe(0);
    expect(wrk(['fold'], dir)).toMatchObject({ code: 2, out: expect.stringMatching(NONE) });
    // task: the option before the id, between the pairs, and as --workload=
    expect(wrk(['task', '--workload', 'side', 's1', 'title=by name', 'status=open', 'target=alpha', 'priority=2'], dir)).toEqual({ code: 0, out: '' });
    expect(wrk(['task', 's2', 'title=by file', '--workload', side, 'status=open', 'target=beta', 'priority=1'], dir)).toEqual({ code: 0, out: '' });
    expect(wrk(['task', 's3', 'status=open', 'title=a=b', 'priority=3', `--workload=${side}`], dir)).toEqual({ code: 0, out: '' });
    // fold
    expect(ids(wrk(['fold', '--workload', 'side'], dir)).sort()).toEqual(['s1', 's2', 's3']);
    expect(ids(wrk(['fold', `--workload=${side}`], dir)).sort()).toEqual(['s1', 's2', 's3']);
    expect(wrk(['fold', '--workload', side], dir).out).toContain('"title": "a=b"');
    // next: without a front, and with the front on either side of the option
    expect(wrk(['next', '--workload', 'side'], dir)).toEqual({ code: 0, out: 's2\tbeta\tby file\n' });
    expect(wrk(['next', '--workload', side, 'alpha'], dir)).toEqual({ code: 0, out: 's1\talpha\tby name\n' });
    expect(wrk(['next', 'alpha', '--workload=side'], dir)).toEqual({ code: 0, out: 's1\talpha\tby name\n' });
    // the checks of `wrk task` are those of the named workload
    expect(wrk(['task', 's1', 'status=bogus', '--workload', 'side'], dir).code).toBe(2);
  });

  it('lets the option win over $WRK_FILE and over the folder', () => {
    process.env.WRK_FILE = file;
    try {
      expect(ids(wrk(['fold', '--workload', 'side'], dir)).sort()).toEqual(['s1', 's2', 's3']);
      expect(wrk(['next', '--workload', side], dir).out).toBe('s2\tbeta\tby file\n');
      expect(wrk(['task', 's4', 'status=open', '--workload', 'side'], dir).code).toBe(0);
      expect(ids(wrk(['fold'], dir))).not.toContain('s4'); // $WRK_FILE still decides without the option
    } finally {
      delete process.env.WRK_FILE;
    }
    expect(ids(wrk(['fold', '--workload', 'side'], join(dir, 'project')))).toContain('s4');
    expect(ids(wrk(['fold'], join(dir, 'project')))).not.toContain('s4');
  });

  it('says in one line what is wrong with the option, with status 2', () => {
    const one = (args: string[], line: string): void => expect(wrk(args, dir)).toEqual({ code: 2, out: `${line}\n` });
    const missing = 'wrk: --workload needs a value: a workload file or the name of a known workload';
    one(['fold', '--workload'], missing);
    one(['next', '--workload='], missing);
    one(['task', 't9', 'status=open', '--workload'], missing);
    const unknown = 'wrk: no workload "nosuch": --workload takes a workload file or the name of a known workload (`wrk ls`)';
    for (const cmd of ['fold', 'next']) one([cmd, '--workload', 'nosuch'], unknown);
    one(['task', '--workload=nosuch', 't9', 'status=open'], unknown);
    // an unknown name never falls back to the folder's own workload
    expect(wrk(['fold', '--workload', 'nosuch'], join(dir, 'project'))).toEqual({ code: 2, out: `${unknown}\n` });
    const gone = wrk(['fold', '--workload', join(dir, 'nosuch.yaml')], dir);
    expect(gone.code).toBe(2);
    expect(gone.out.trim().split('\n')).toHaveLength(1);
    for (const args of [['fold', '--workload', 'bare'], ['next', `--workload=${bare}`], ['task', 't9', 'status=open', '--workload', 'bare']]) {
      one(args, 'wrk: workload bare declares no board');
    }
    one(['task', '--workload', 'side'], 'wrk: usage: wrk task ID key=value …');
    expect(ids(wrk(['fold', '--workload', 'side'], dir))).not.toContain('t9');
  });

  it('leaves the three commands as they were without the option', () => {
    const root = join(dir, 'plain');
    const plain = project('plain', 'board:\n  file: queue.jsonl\n');
    expect(wrk(['next'], root)).toEqual({ code: 0, out: '' });
    expect(wrk(['fold'], root)).toEqual({ code: 0, out: '[]\n' });
    expect(wrk(['task', 'p1', 'title=one', 'status=open', 'target=alpha', 'priority=1'], root)).toEqual({ code: 0, out: '' });
    expect(wrk(['task', 'p1', 'odd=1'], root)).toEqual({ code: 0, out: '' }); // a warning on stderr, and the row is written
    expect(wrk(['next'], root)).toEqual({ code: 0, out: 'p1\talpha\tone\n' });
    expect(wrk(['next', 'alpha'], root)).toEqual({ code: 0, out: 'p1\talpha\tone\n' });
    expect(wrk(['next', 'beta'], root)).toEqual({ code: 0, out: '' });
    const rows = JSON.parse(wrk(['fold'], root).out) as Record<string, unknown>[];
    expect(rows).toEqual([{ id: 'p1', ts: expect.any(String), title: 'one', status: 'open', target: 'alpha', priority: 1, odd: 1 }]);
    expect(wrk(['fold'], root).out).toBe(JSON.stringify(rows, null, 2) + '\n');
    expect(wrk(['task'], root)).toEqual({ code: 2, out: 'wrk: usage: wrk task ID key=value …\n' });
    expect(wrk(['task', 'a=b'], root)).toEqual({ code: 2, out: 'wrk: usage: wrk task ID key=value …\n' });
    expect(wrk(['task', 'p1', 'status=bogus'], root).code).toBe(2);
    process.env.WRK_FILE = plain;
    try {
      expect(wrk(['next'], dir)).toEqual({ code: 0, out: 'p1\talpha\tone\n' });
    } finally {
      delete process.env.WRK_FILE;
    }
  });
});
