// The loop of an unattended workload: the `loop:` block of the workload file, what one look
// at the team says to do next (shared/src/loop.ts), and `wrk loop` against a real tmux server
// with the stand-in Claude. The stand-in fires no hooks, so a role's activity is what the
// launcher wrote (`start`: idle) and what a test appends.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, sleep, tmuxRaw, until, wrk, WRK } from './helpers.js';

const { dir, socket } = isolate('loop');
const { parseWorkload, loopPrompt, LOOP_MARK } = await import('../shared/src/spec.js');
const { countBoard, goal, loopLine, nextStep } = await import('../shared/src/loop.js');
const { activityFile, activityLine, failureLine } = await import('../shared/src/activity.js');
const { readLoopRecord } = await import('../runner/src/loop.js');
type LoopRole = import('../shared/src/loop.js').LoopRole;

const root = join(dir, 'project');
mkdirSync(root, { recursive: true });
writeFileSync(join(root, 'p.md'), 'You are {{name}}.\n');

const yaml = (name: string, loop: string, extra = ''): string => `name: ${name}
root: .
name_prefix: "${name}-"
activity_hooks: true
board:
  file: ${name}/queue.jsonl
loop:
${loop}
roles:
  - { id: mgr, prompt: "p.md"${extra} }
  - { id: worker, prompt: "p.md" }
  - { id: sh, kind: shell, command: "exec sh" }
`;
/** A workload of its own: its file, its ledger and its agent names. */
function team(name: string, loop: string, extra = ''): string {
  mkdirSync(join(root, name), { recursive: true });
  const file = join(root, `${name}.workload.yaml`);
  writeFileSync(file, yaml(name, loop, extra));
  return file;
}
const parse = (text: string): ReturnType<typeof parseWorkload> => parseWorkload(text, join(root, 'x.workload.yaml'));
const screen = (name: string, role: string): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-S', '-', '-t', `=${name}__${role}:`]);
const instance = (name: string, role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=${name}__${role}:`, '#{@solwrk_instance}']).trim();
const runtime = (file: string, role: string): string => (wrk(['status', file]).out.match(new RegExp(`^  ${role}\\s+(\\w+)`, 'm')) ?? [])[1] ?? '?';
/** `wrk loop` as a process of its own, quick: a look every 0.2 s, one second of quiet. */
const loopRun = (file: string): Promise<{ code: number; out: string }> =>
  new Promise((done) => execFile(WRK, ['loop', file, '--interval', '0.2', '--quiet', '1', '--settle', '0'], { cwd: root, env: process.env }, (err, stdout, stderr) =>
    done({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` })));
const fed = (name: string, n: number): boolean => screen(name, 'mgr').includes(`${LOOP_MARK} iteration ${n} of`);

beforeAll(() => killServer(socket));
afterAll(() => killServer(socket));

describe('the loop: block of a workload file', () => {
  it('has defaults: the manager, the board as the goal, 20 iterations, 120 minutes, one session, the team left up', () => {
    expect(parse(yaml('a', '  {}')).loop).toEqual({ role: 'mgr', prompt: null, until: null, maxIterations: 20, maxMinutes: 120, freshContext: false, onDone: 'leave' });
    expect(parse(yaml('a', '  {}').replace(/^loop:\n {2}\{\}\n/m, '')).loop).toBeNull();
  });

  it('takes every key', () => {
    const loop = parse(yaml('a', '  role: worker\n  prompt: "again: {{reason}} ({{iteration}}/{{max_iterations}}) for {{name}}"\n  until: "npm test"\n  max_iterations: 3\n  max_minutes: 10\n  fresh_context: true\n  on_done: down')).loop;
    expect(loop).toMatchObject({ role: 'worker', until: 'npm test', maxIterations: 3, maxMinutes: 10, freshContext: true, onDone: 'down' });
  });

  it('names the file and line of a mistake', () => {
    const bad = (loop: string, change: (text: string) => string = (t) => t): (() => unknown) => () => parse(change(yaml('a', loop)));
    expect(bad('  rolle: mgr')).toThrow(/:8: loop\.rolle is not a known key/);
    expect(bad('  role: nobody')).toThrow(/loop\.role names the role "nobody", which this workload does not have \(Claude roles: mgr, worker\)/);
    expect(bad('  role: sh')).toThrow(/loop\.role must be a Claude role; sh is a shell/);
    expect(bad('  max_iterations: 0')).toThrow(/loop\.max_iterations must be a whole number from 1 to 1000/);
    expect(bad('  max_minutes: 1.5')).toThrow(/loop\.max_minutes must be a whole number from 1 to 10080/);
    expect(bad('  on_done: explode')).toThrow(/loop\.on_done must be one of: leave, down/);
    expect(bad('  fresh_context: "yes"')).toThrow(/loop\.fresh_context must be true or false/);
    expect(bad('  until: "a\\nb"')).toThrow(/loop\.until must be one line/);
    expect(bad('  prompt: "go on {{nonsense}}"')).toThrow(/loop\.prompt .*unknown template variable\(s\) \{\{nonsense\}\}/);
    expect(bad('  prompt: "builtin:mgr"')).toThrow(/loop\.prompt takes text or a file path/);
    expect(bad('  {}', (t) => t.replace('activity_hooks: true', 'activity_hooks: false'))).toThrow(/loop needs `activity_hooks: true`/);
    // Without a board and without `until` the loop has no goal.
    expect(bad('  {}', (t) => t.replace(/^board:\n.*\n/m, ''))).toThrow(/loop needs a goal: a `board`.*or `until`/);
    expect(bad('  until: "true"', (t) => t.replace(/^board:\n.*\n/m, ''))).not.toThrow();
    // Without a role named `mgr` the role must be given.
    expect(bad('  {}', (t) => t.replace('id: mgr', 'id: boss'))).toThrow(/loop names the role "mgr", which this workload does not have/);
  });

  it('renders the line of an iteration: marked, one line, with the reason', () => {
    const plain = parse(yaml('a', '  max_iterations: 7'));
    const line = loopPrompt(plain, { iteration: 2, reason: '3 tasks open' });
    expect(line).toMatch(/^\[wrk loop\] iteration 2 of 7: the goal is not reached yet \(3 tasks open\)\. This line is from the runner\./);
    expect(line).toContain('do not wait for a human');
    const own = parse(yaml('a', '  prompt: "again,\\n  {{name}}: {{reason}} ({{iteration}}/{{max_iterations}})"'));
    expect(loopPrompt(own, { iteration: 4, reason: 'x\ty\u0007z' })).toBe('[wrk loop] again, a-mgr: x y z (4/20)');
    // A prompt can be a file beside the workload file.
    writeFileSync(join(root, 'again.md'), 'From the file:\n{{reason}}\n');
    expect(loopPrompt(parse(yaml('a', '  prompt: again.md')), { iteration: 1, reason: 'r' })).toBe('[wrk loop] From the file: r');
  });
});

describe('what one look at the team says', () => {
  const role = (id: string, over: Partial<LoopRole> = {}): LoopRole => ({ id, runtime: 'up', state: 'idle', at: 1000, paused: false, ...over });
  const look = (target: Partial<LoopRole> = {}, other: Partial<LoopRole> = {}, now = 60_000, actedAt = 0): ReturnType<typeof nextStep> =>
    nextStep({ now, actedAt, target: role('mgr', target), others: [role('worker', other)] }, 15_000);

  it('checks the goal only when the whole team has been idle for the quiet time', () => {
    expect(look()).toEqual({ do: 'check' });
    expect(look({}, { state: 'working' })).toEqual({ do: 'wait', why: 'worker is working' });
    expect(look({ state: 'working' })).toEqual({ do: 'wait', why: 'mgr is working' });
    expect(look({}, { at: 50_000 })).toEqual({ do: 'wait', why: 'the team has only just gone idle' });
    expect(look({}, {}, 60_000, 50_000)).toEqual({ do: 'wait', why: 'the team has only just gone idle' }); // its own turn was typed 10 s ago
    expect(look({}, { state: null })).toEqual({ do: 'wait', why: 'worker has not reported yet' });
  });

  it('never types into a dialog: it waits, and restarts a loop role that is paused', () => {
    expect(look({}, { state: 'attention' })).toEqual({ do: 'wait', why: 'worker shows a dialog' });
    expect(look({ state: 'attention' })).toEqual({ do: 'wait', why: 'mgr shows a dialog' });
    expect(look({ paused: true })).toEqual({ do: 'restart', why: 'its session is paused at a dialog' });
    expect(look({ state: 'ended' })).toEqual({ do: 'restart', why: 'its session ended' });
  });

  it('starts a loop role that is not running, and does not wait for a role that is not up', () => {
    expect(look({ runtime: 'missing' })).toEqual({ do: 'start' });
    expect(look({ runtime: 'exited' })).toEqual({ do: 'start' });
    expect(look({}, { runtime: 'missing', state: 'working' })).toEqual({ do: 'check' });
    expect(look({}, { state: 'ended' })).toEqual({ do: 'check' });
  });

  it('decides the goal: the board first, then the command, and blocked tasks end a loop without one', () => {
    const b = (open: number, claimed: number, blocked: number) => ({ open, claimed, blocked });
    expect(countBoard([{ id: 'a', status: 'open' }, { id: 'b', status: 'claimed' }, { id: 'c', status: 'done' }, { id: 'd', status: 'blocked' }, { id: 'e' }])).toEqual(b(1, 1, 1));
    expect(goal(b(0, 0, 0), null, false)).toEqual({ met: true });
    expect(goal(null, { ok: true, note: '' }, true)).toEqual({ met: true });
    expect(goal(b(2, 1, 0), null, false)).toEqual({ met: false, reason: '2 tasks open, 1 task claimed', stuck: false });
    expect(goal(b(1, 0, 0), { ok: true, note: '' }, true)).toMatchObject({ met: false, reason: '1 task open' });
    expect(goal(b(0, 0, 0), { ok: false, note: '`npm test` exited 1: 2 failed' }, true)).toEqual({ met: false, reason: '`npm test` exited 1: 2 failed', stuck: false });
    expect(goal(b(0, 0, 2), null, false)).toEqual({ met: false, reason: '2 tasks blocked, none open', stuck: true });
    // With a command the command decides, also about blocked tasks.
    expect(goal(b(0, 0, 2), { ok: true, note: '' }, true)).toEqual({ met: true });
    expect(goal(b(0, 0, 2), { ok: false, note: 'no' }, true)).toMatchObject({ met: false, stuck: false });
  });

  it('says in one line where the loop stands', () => {
    const rec = { pid: 1, state: 'running' as const, iteration: 3, maxIterations: 20, started: '', updated: '', note: '2 tasks open' };
    expect(loopLine(rec, true)).toBe('running, iteration 3 of 20 (2 tasks open)');
    expect(loopLine(rec, false)).toBe('not running: its process is gone (was at iteration 3 of 20)');
    expect(loopLine({ ...rec, state: 'done' }, false)).toBe('goal reached after 3 iterations');
    expect(loopLine({ ...rec, state: 'gave_up', note: '20 iterations are used up' }, false)).toBe('gave up at iteration 3 of 20: 20 iterations are used up');
  });
});

describe('wrk loop against a real tmux server', () => {
  it('refuses a workload without a loop block, and `wrk check` shows the block', () => {
    const none = join(root, 'none.workload.yaml');
    writeFileSync(none, yaml('none', '  {}').replace(/^loop:\n {2}\{\}\n/m, ''));
    const res = wrk(['loop', none]);
    expect(res.code).toBe(2);
    expect(res.out).toMatch(/workload none declares no loop/);
    const check = wrk(['check', team('chk', '  until: "test -f DONE"\n  max_iterations: 4')]).out;
    expect(check).toContain('loop: role mgr, until no task open or claimed and `test -f DONE` exits 0; at most 4 iterations, 120 min; one session; on_done leave');
    expect(check).toMatch(/note: no role runs `wrk loop`/);
    expect(wrk(['status', join(root, 'chk.workload.yaml')]).out).toContain('loop: not started (wrk loop chk)');
  });

  it('starts the team, waits while a role works, feeds the idle manager, and ends 0 when the board is empty', async () => {
    const file = team('la', '  max_iterations: 5');
    expect(wrk(['task', 't1', 'title=one', 'status=open', '--workload', file]).code).toBe(0);
    expect(wrk(['task', 't2', 'title=two', 'status=open', '--workload', file]).code).toBe(0);
    expect(wrk(['up', file]).code).toBe(0);
    await until(() => existsSync(activityFile('la', 'worker')) && existsSync(activityFile('la', 'mgr')));
    // The worker is in a turn: the manager is idle, and a turn typed now would change nothing.
    appendFileSync(activityFile('la', 'worker'), activityLine('prompt'));
    const running = loopRun(file);
    await until(() => readLoopRecord('la')?.state === 'running');
    await sleep(3000);
    expect(fed('la', 1)).toBe(false);
    expect(wrk(['status', file]).out).toMatch(/loop: running, iteration 0 of 5/);
    // A second loop on the same workload does nothing.
    const second = wrk(['loop', file, '--interval', '0.2']);
    expect(second.code).toBe(2);
    expect(second.out).toMatch(/another wrk loop runs already/);
    appendFileSync(activityFile('la', 'worker'), activityLine('stop'));
    await until(() => fed('la', 1));
    expect(screen('la', 'mgr')).toContain('[wrk loop] iteration 1 of 5: the goal is not reached yet (2 tasks open)');
    expect(screen('la', 'worker')).not.toContain(LOOP_MARK);
    wrk(['task', 't1', 'status=done', '--workload', file]);
    wrk(['task', 't2', 'status=done', '--workload', file]);
    const res = await running;
    expect(res.out).not.toMatch(/loop la: started/); // the team was up already
    expect(res.out).toMatch(/iteration 1 of 5: 2 tasks open -> fed mgr/);
    expect(res.out).toMatch(/loop la: goal reached after \d iterations?/);
    expect(res.code).toBe(0);
    expect(readLoopRecord('la')).toMatchObject({ state: 'done' });
    expect(wrk(['status', file]).out).toMatch(/loop: goal reached after/);
    // on_done: leave — the team is as it was.
    expect(runtime(file, 'mgr')).toBe('up');
    wrk(['down', file]);
  });

  it('gives up with status 1 when the iterations are used up', async () => {
    const file = team('lb', '  max_iterations: 2');
    wrk(['task', 't1', 'title=one', 'status=open', '--workload', file]);
    const res = await loopRun(file);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/loop lb: started mgr, worker, sh/); // the default set, as `wrk up` starts it
    expect(res.out).toMatch(/iteration 2 of 2: 1 task open -> fed mgr/);
    expect(res.out).not.toMatch(/iteration 3/);
    expect(res.out).toMatch(/goal NOT reached after 2 iterations: 2 iterations are used up \(max_iterations\); 1 task open\. The team is left as it is\./);
    expect(readLoopRecord('lb')).toMatchObject({ state: 'gave_up', iteration: 2 });
    expect(runtime(file, 'mgr')).toBe('up');
    wrk(['down', file]);
  });

  it('asks the `until` command, puts its last line into the turn, and stops the team with on_done: down', async () => {
    const file = team('lc', '  until: "test -f lc/DONE || { echo 2 tests failed; exit 1; }"\n  on_done: down');
    const running = loopRun(file);
    await until(() => fed('lc', 1));
    expect(screen('lc', 'mgr')).toContain('exited 1: 2 tests failed)');
    writeFileSync(join(root, 'lc', 'DONE'), '');
    const res = await running;
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/on_done: down — stopped mgr, worker, sh/);
    expect(['mgr', 'worker', 'sh'].map((r) => runtime(file, r))).toEqual(['missing', 'missing', 'missing']);
  });

  it('ends with status 1, without a turn, when only blocked tasks are left', async () => {
    const file = team('ld', '  {}');
    wrk(['task', 't1', 'title=one', 'status=blocked', '--workload', file]);
    wrk(['task', 't2', 'title=two', 'status=done', '--workload', file]);
    const res = await loopRun(file);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/goal NOT reached after 0 iterations: 1 task blocked, none open: a further turn cannot unblock them/);
    expect(fed('ld', 1)).toBe(false);
    expect(readLoopRecord('ld')).toMatchObject({ state: 'stuck' });
    wrk(['down', file]);
  });

  it('starts a loop role that is not running, and with fresh_context restarts it before each turn', async () => {
    const file = team('le', '  max_iterations: 2\n  fresh_context: true', ', default_up: false');
    wrk(['task', 't1', 'title=one', 'status=open', '--workload', file]);
    const running = loopRun(file);
    await until(() => instance('le', 'mgr') !== ''); // straight from tmux: the restart of iteration 2 is a second away
    const first = instance('le', 'mgr');
    const res = await running;
    expect(res.out).toMatch(/iteration 1 of 2: mgr is not running -> started/);
    expect(res.out).toMatch(/iteration 2 of 2: 1 task open -> restarted and fed mgr/);
    expect(res.code).toBe(1);
    expect(instance('le', 'mgr')).not.toBe(first);
    // The line went to the new process: the pane of the restarted role shows it.
    await until(() => fed('le', 2));
    wrk(['down', file]);
  });

  it('restarts a loop role whose session is paused at a dialog instead of typing into it', async () => {
    const file = team('lf', '  max_iterations: 1');
    wrk(['task', 't1', 'title=one', 'status=open', '--workload', file]);
    expect(wrk(['up', file]).code).toBe(0);
    await until(() => existsSync(activityFile('lf', 'mgr')));
    const before = instance('lf', 'mgr');
    appendFileSync(activityFile('lf', 'mgr'), failureLine('session_paused', 'safeguards flagged this message'));
    const res = await loopRun(file);
    expect(res.out).toMatch(/iteration 1 of 1: mgr: its session is paused at a dialog -> restarted/);
    expect(res.out).not.toMatch(/fed mgr/);
    expect(res.code).toBe(1);
    expect(instance('lf', 'mgr')).not.toBe(before);
    wrk(['down', file]);
  });
});
