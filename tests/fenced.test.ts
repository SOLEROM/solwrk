// The fenced board end to end: the `wrk` commands against a real tmux server, with
// tests/fake-claude.sh in the agents' panes. Nothing here is a real Claude: a "native send"
// is not made at all, and a role's own commands are run with the environment its pane has.
import { execFile, execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, makeProject, sleep, tmuxRaw, until, wrk, WRK } from './helpers.js';

const { dir, socket } = isolate('fenced');
const YAML = `name: fen
root: .
activity_hooks: true
board:
  file: ops/board/queue.jsonl
  fenced: true
state:
  findings: ops/findings
roles:
  - { id: mgr, prompt: "builtin:mgr", boot: "builtin:mgr", pin: true }
  - { id: wrk, prompt: "builtin:worker", boot: "builtin:worker", fronts: [alpha, beta] }
  - { id: sh, kind: shell, command: "exec sh" }
`;
const file = makeProject(dir, YAML);
const root = join(dir, 'project');
const ledger = join(root, 'ops', 'board', 'queue.jsonl');
const { loadWorkload, parseWorkload, renderRole } = await import('../shared/src/spec.js');
const { readBoard } = await import('../shared/src/boardops.js');
const { eventsFile, readEvents, unread, unreadFor } = await import('../shared/src/events.js');
const { activityFile } = await import('../shared/src/activity.js');
const { reconcile, WAKE_MARK } = await import('../runner/src/reconcile.js');
const { snapshotPanes, snapshotStatus, TMUX_TIMEOUT_CODE } = await import('../shared/src/tmux.js');
const { boardView } = await import('../backend/src/files.js');
const { Registry } = await import('../backend/src/registry.js');
const { boardFooter } = await import('../shared/src/boardfooter.js');

const inst = (role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=fen__${role}:`, '#{@solwrk_instance}']).trim();
const pid = (role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=fen__${role}:`, '#{pane_pid}']).trim();
const screen = (role: string): string => tmuxRaw(socket, ['capture-pane', '-p', '-t', `=fen__${role}:`]);
/** The environment a role's pane gives its commands. */
const envOf = (role: string, instance = inst(role)): NodeJS.ProcessEnv => ({ ...process.env, WRK_FILE: file, WRK_WORKLOAD: 'fen', WRK_ROLE: role, WRK_INSTANCE: instance });
/** Run `wrk` as a role would in its pane (or, without a role, as a person in the project folder). */
function as(role: string | null, args: string[], instance?: string, input?: string): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(WRK, args, { cwd: root, encoding: 'utf8', env: role ? envOf(role, instance) : process.env, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] }) };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
const later = (role: string | null, args: string[]): Promise<number> =>
  new Promise((r) => execFile(WRK, args, { cwd: root, env: role ? envOf(role) : process.env }, (err) => r(err ? ((err as { code?: number }).code ?? 1) : 0)));
const task = (id: string): Record<string, unknown> => readBoard(ledger).rows.find((r) => r.id === id) as Record<string, unknown>;
const lines = (): string[] => readFileSync(ledger, 'utf8').trim().split('\n');
const events = () => readEvents(ledger);
const MGR = { workload: 'fen', role: 'mgr' };
const load = () => loadWorkload(file);
let n = 0;
/** A new open task on a front, claimed for that front's worker by the manager. Returns its id. */
function claimed(front: 'alpha' | 'beta', extra: string[] = []): string {
  const id = `c${++n}`;
  expect(as(null, ['task', id, `title=task ${id}`, `target=${front}`, ...extra]).code).toBe(0);
  const res = as('mgr', ['claim', id, '--for', `wrk-${front}`]);
  expect(res.out).toContain(`claimed ${id} attempt 1 for wrk-${front}`);
  return id;
}
const finding = (name: string): string => {
  writeFileSync(join(root, 'ops', 'findings', name), '# finding\n');
  return `ops/findings/${name}`;
};

beforeAll(() => killServer(socket));
afterAll(() => killServer(socket));

describe('the workload file of a fenced board', () => {
  it('needs activity hooks and the five statuses', () => {
    expect(() => parseWorkload(YAML.replace('activity_hooks: true\n', ''), file)).toThrow(/board\.fenced needs `activity_hooks: true`/);
    expect(() => parseWorkload(YAML.replace('fenced: true', 'fenced: true\n  status_enum: [open, done]'), file)).toThrow(/must include "claimed" on a fenced board/);
    expect(load().board).toMatchObject({ fenced: true, fields: expect.arrayContaining(['attempt', 'idempotent', 'max_attempts']) });
  });

  it('gives the library roles their fenced wording, and an unfenced workload the old one', () => {
    const fenced = load();
    const plain = parseWorkload(YAML.replace('  fenced: true\n', ''), file);
    const prompt = (w: typeof fenced, id: string): string => renderRole(w, w.roles.find((r) => r.id === id)!).prompt;
    expect(prompt(fenced, 'mgr')).toContain('wrk claim --next <front> --for <worker>');
    expect(prompt(fenced, 'wrk-alpha')).toContain('wrk complete <id> --attempt <n>');
    expect(prompt(plain, 'mgr')).toContain('status=claimed owner=<worker name>');
    expect(prompt(plain, 'wrk-alpha')).not.toContain('wrk complete');
    expect(renderRole(fenced, fenced.roles[0]).boot).toContain('`wrk events`, then `wrk status`');
  });
});

describe('wrk on a fenced board, against a real tmux server', () => {
  it('fences the ledger at the first up, and gives every pane an instance of its own', async () => {
    const res = wrk(['up', file, 'mgr', 'wrk-alpha', 'wrk-beta', 'sh']);
    expect(res.code).toBe(0);
    expect(res.out).toContain('note: this fenced workload has no role that runs `wrk reconcile --watch`');
    expect(readBoard(ledger)).toMatchObject({ fenced: true, frontField: 'target', rows: [] });
    const ids = ['mgr', 'wrk-alpha', 'wrk-beta', 'sh'].map(inst);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(4);
    expect(tmuxRaw(socket, ['show-environment', '-t', '=fen__mgr:', 'WRK_INSTANCE']).trim()).toBe(`WRK_INSTANCE=${ids[0]}`);
    // the launcher's first activity line names the instance
    await until(() => { try { return readFileSync(activityFile('fen', 'mgr'), 'utf8').includes(ids[0]); } catch { return false; } });
    expect(wrk(['board', 'init', '--workload', file]).out).toContain('fenced already');
  });

  it('creates and edits tasks with `wrk task`, and refuses a lifecycle field there', () => {
    expect(as(null, ['task', 't1', 'title=first', 'status=open', 'target=alpha', 'priority=1', 'acceptance=a table'])).toEqual({ code: 0, out: '' });
    expect(as(null, ['task', 't2', 'title=second', 'target=alpha', 'priority=2', 'depends_on=["t1"]']).code).toBe(0);
    expect(as(null, ['task', 't1', 'priority=3']).code).toBe(0);
    expect(task('t1')).toMatchObject({ status: 'open', attempt: 0, title: 'first', priority: 3 });
    const before = lines().length;
    for (const pair of ['status=done', 'owner=wrk-alpha', 'result=x.md', 'status=open']) {
      const res = as(null, ['task', 't1', pair]);
      expect(res.code).toBe(3);
      expect(res.out).toMatch(/refused: `wrk task` does not set \w+ on a fenced board\n {2}next: use wrk claim/);
    }
    expect(lines()).toHaveLength(before);
    expect(as(null, ['next', 'alpha']).out).toBe('t1\talpha\tfirst\n');
  });

  it('lets one of two dispatchers claim a task (case 1)', async () => {
    const codes = await Promise.all([later('mgr', ['claim', 't1', '--for', 'wrk-alpha']), later(null, ['claim', 't1', '--for', 'wrk-alpha'])]);
    expect(codes.sort()).toEqual([0, 3]);
    expect(lines().filter((l) => l.includes('"op":"claim"'))).toHaveLength(1);
    expect(task('t1')).toMatchObject({ status: 'claimed', attempt: 1, owner: 'wrk-alpha', owner_workload: 'fen', owner_role: 'wrk-alpha', instance: inst('wrk-alpha') });
    // whoever won asks again and gets the same claim; nobody gets a second task for a busy worker
    const by = task('t1').by_role === 'mgr' ? 'mgr' : null;
    const again = as(by, ['claim', '--next', 'alpha', '--for', 'wrk-alpha']);
    expect(again.out).toContain('no change: claimed t1 attempt 1 for wrk-alpha');
    expect(again.out).toContain('send: SendMessage(to="wrk-alpha", message="t1 attempt 1: first | acceptance: a table")');
    expect(as(by, ['claim', 't2', '--for', 'wrk-alpha']).out).toContain('refused: it depends on t1, which is not done');
    expect(lines().filter((l) => l.includes('"op":"claim"'))).toHaveLength(1);
    as(null, ['release', 't1', '--why', 'the test claims it as the manager']);
    expect(as('mgr', ['claim', 't1', '--for', 'wrk-alpha', '--json']).out).toMatch(/"task":"t1","attempt":2,"owner":"wrk-alpha","changed":true/);
  });

  it('checks who claims for whom before it writes', () => {
    const before = lines().length;
    expect(as('mgr', ['claim', 't2', '--for', 'nobody']).out).toMatch(/refused: "nobody" is not a role/);
    expect(as('mgr', ['claim', 't2', '--for', 'sh']).out).toContain('refused: sh is a shell, not an agent');
    expect(as('mgr', ['claim', 't2', '--for', 'wrk-beta']).out).toContain('refused: t2 is on target alpha, and wrk-beta works beta');
    expect(as('mgr', ['claim', '--next', 'beta', '--for', 'wrk-beta']).out).toContain('refused: no open task on target beta for wrk-beta');
    expect(as('mgr', ['claim', 't2']).code).toBe(2);
    expect(lines()).toHaveLength(before);
  });

  it('takes a completion only from the owner, for the attempt it was given (case 2)', () => {
    const result = finding('t1-first.md');
    const before = lines().length;
    const old = as('wrk-alpha', ['complete', 't1', '--attempt', '1', '--result', result]); // attempt 1 was released above
    expect(old.code).toBe(3);
    expect(old.out).toContain('refused: t1 attempt 1: attempt 1 is not current (current=2)');
    expect(old.out).toContain('next: t1 is now claimed (attempt 2, owner wrk-alpha); stop work on attempt 1 and tell fen:mgr');
    expect(as('wrk-alpha', ['complete', 't1', '--result', result]).out).toContain('needs --attempt N');
    expect(as('wrk-beta', ['complete', 't1', '--attempt', '2']).out).toContain('the task is owned by wrk-alpha');
    expect(as(null, ['complete', 't1', '--attempt', '2']).out).toContain("is the owner's command");
    expect(as('sh', ['complete', 't1', '--attempt', '2']).out).toContain("is the owner's command"); // a shell pane is a person
    expect(as('wrk-alpha', ['complete', 't1', '--attempt', '2'], 'not-the-instance').out).toContain('this is an older instance');
    expect(as('wrk-alpha', ['complete', 't1', '--attempt', '2', '--result', 'ops/findings/none.md']).out).toContain('does not exist');
    symlinkSync('/etc/hostname', join(root, 'ops', 'findings', 'out.md'));
    expect(as('wrk-alpha', ['complete', 't1', '--attempt', '2', '--result', 'ops/findings/out.md']).out).toContain('is outside the workload root');
    expect(as('wrk-alpha', ['complete', 't1', '--attempt', '2', '--result', 'ops/findings']).out).toContain('is not a file');
    expect(lines()).toHaveLength(before);
    expect(task('t1').status).toBe('claimed');

    expect(as('wrk-alpha', ['complete', 't1', '--attempt', '2', '--result', result]).out).toBe(`recorded: t1 attempt 2 is done @ ${result}\n`);
    expect(as('wrk-alpha', ['complete', 't1', '--attempt', '2', '--result', result]).out).toBe(`no change: recorded: t1 attempt 2 is done @ ${result}\n`);
    expect(lines()).toHaveLength(before + 1);
    expect(task('t1')).toMatchObject({ status: 'done', result, attempt: 2 });
  });

  it('tells the manager of the completion once, on its next board command', () => {
    // (when the manager won the race of the test before, it also hears that its attempt 1 was taken back)
    const mine = unreadFor(events(), MGR).filter((e) => e.type === 'completed');
    expect(mine.map((e) => [e.type, e.task, e.attempt])).toEqual([['completed', 't1', 2]]);
    const first = as('mgr', ['status']).out;
    expect(first).toMatch(/events for you \([12]\):/);
    expect(first).toMatch(/completed\s+done t1 attempt 2 by wrk-alpha @ ops\/findings\/t1-first\.md/);
    expect(first).toMatch(/^done\s+3\s+alpha\s+-\s+t1\s+first\s+2$/m);
    expect(as('mgr', ['status']).out).not.toContain('events for you');
    expect(unreadFor(events(), MGR)).toEqual([]);
    expect(screen('mgr')).not.toContain(WAKE_MARK); // the worker's own reply is the wake-up: nothing was typed
  });

  it('ignores a row appended by hand and says where it is (case 4)', () => {
    appendFileSync(ledger, '{"id":"t2","status":"done","result":"ops/findings/fake.md"}\n');
    const at = lines().length;
    expect(task('t2')).toMatchObject({ status: 'open' });
    expect(task('t2').result).toBeUndefined();
    const out = as(null, ['status']).out;
    expect(out).toContain('fenced, 1 row(s) ignored');
    expect(out).toContain(`ignored: line ${at} (t2): a row on a fenced board needs an op`);
    expect(JSON.parse(as(null, ['status', '--json']).out)).toMatchObject({
      workload: 'fen', board: { fenced: true, ignored: [{ line: at, id: 't2' }], next: { alpha: 't2' } },
      roles: expect.arrayContaining([{ id: 'wrk-alpha', name: 'wrk-alpha', kind: 'claude', front: 'alpha', runtime: 'up', instance: inst('wrk-alpha') }]),
    });
  });

  it('shows the cockpit the same board as `wrk status`: fenced, the ignored row, the unread events', () => {
    const view = boardView(load());
    const cli = JSON.parse(as(null, ['status', '--json']).out);
    expect(view.rows.map((r) => [r.id, r.status, r.attempt]).sort()).toEqual(cli.board.tasks.map((r: any) => [r.id, r.status, r.attempt]).sort());
    expect(view).toMatchObject({ fenced: true, ignoredCount: 1, ignored: [{ id: 't2', reason: 'a row on a fenced board needs an op' }], malformed: 0 });
    expect(view.unreadEvents).toBe(cli.events.unread);
    const footer = boardFooter(view).map((p) => `${p.warn ? '!' : ''}${p.text}`);
    expect(footer).toContain('fenced');
    expect(footer).toContain(`!1 row ignored (line ${view.ignored[0].line})`);
    expect(boardFooter({ ...view, fenced: false, ignoredCount: 0, unreadEvents: 0 }).map((p) => p.text)).not.toContain('fenced');
    expect(boardFooter({ ...view, unreadEvents: 2 }).map((p) => p.text)).toContain('2 unread events (wrk events)');
  });

  it('writes the event of a row whose writer died before the event (case 5)', async () => {
    as('mgr', ['claim', 't2', '--for', 'wrk-alpha']);
    // The ledger row of a completion, as `wrk complete` writes it, and then nothing: the writer was killed.
    appendFileSync(ledger, `${JSON.stringify({ id: 't2', op: 'complete', ts: new Date().toISOString(), actor: 'role', actor_workload: 'fen', actor_role: 'wrk-alpha', actor_instance: inst('wrk-alpha'), attempt: 1, instance: inst('wrk-alpha') })}\n`);
    expect(task('t2').status).toBe('done');
    expect(unreadFor(events(), MGR).filter((e) => e.task === 't2')).toEqual([]);
    const first = await reconcile(load(), { noWake: true });
    expect(first.events.map((e) => [e.type, e.task])).toEqual([['completed', 't2']]);
    expect(events().events.filter((e) => e.type === 'ignored_row' && e.task === 't2')).toHaveLength(1); // the claim above wrote it
    const [a, b] = await Promise.all([reconcile(load(), { noWake: true }), reconcile(load(), { noWake: true })]);
    expect([a.events, b.events, a.interrupted, b.interrupted]).toEqual([[], [], [], []]); // case 11
    expect(events().events.filter((e) => e.type === 'completed' && e.task === 't2')).toHaveLength(1);
    as('mgr', ['events']);
  });

  it('lets the owner say it cannot finish, and the manager decide', () => {
    const id = claimed('alpha');
    expect(as('wrk-alpha', ['fail', id, '--attempt', '1']).code).toBe(2);
    expect(as('wrk-alpha', ['fail', id, '--attempt', '1', '--error', 'blocked', '--detail', 'no input file']).out).toBe(`recorded: ${id} attempt 1 is blocked\n`);
    expect(task(id)).toMatchObject({ status: 'blocked', error: 'blocked: no input file' });
    const shown = as('mgr', ['events']).out;
    expect(shown).toMatch(new RegExp(`task_failed\\s+failed ${id} attempt 1 by wrk-alpha: blocked — no input file`));
    expect(shown).toContain('1 of them stay until you have acted');
    const event = unreadFor(events(), MGR).find((e) => e.task === id)!;
    expect(as('wrk-alpha', ['events', '--ack', event.id]).out).toContain(`refused: event ${event.id} is not addressed to wrk-alpha`);
    expect(as('mgr', ['events', '--ack', 'nosuchevent']).code).toBe(3);
    expect(as('mgr', ['events', '--ack', event.id]).out).toContain(`acknowledged: ${event.id}\nno unread events`);
    expect(as('mgr', ['reopen', id, '--why', 'input is there now']).out).toBe(`${id} is open\n`);
    expect(as('mgr', ['cancel', id, '--why', 'not needed']).out).toBe(`${id} is dropped\n`);
    expect(as('mgr', ['cancel', id, '--why', 'not needed']).out).toBe(`no change: ${id} is dropped\n`);
    expect(as('mgr', ['release', id, '--why', 'x']).out).toContain('refused: the task is dropped, not claimed');
  });

  it('tells a worker that its attempt was taken back', () => {
    const id = claimed('alpha');
    expect(as('mgr', ['release', id, '--attempt', '1', '--why', 'the human reordered']).out).toBe(`${id} is open\n`);
    expect(task(id)).toMatchObject({ status: 'open', attempt: 1, why: 'the human reordered' });
    const late = as('wrk-alpha', ['complete', id, '--attempt', '1']);
    expect(late.out).toContain(`next: ${id} is now open; stop work on attempt 1 and tell whoever dispatched it`);
    expect(as('wrk-alpha', ['events']).out).toMatch(new RegExp(`attempt_retired\\s+${id} attempt 1 was taken back \\(release\\)`));
    expect(as('wrk-alpha', ['events']).out).toBe('no unread events\n');
    as(null, ['cancel', id, '--why', 'end of this test']);
  });
});

describe('recovery', () => {
  it('retires a claim before it restarts the owner, and wakes the manager (cases 3 and 7)', async () => {
    const id = claimed('alpha');
    const old = inst('wrk-alpha');
    const before = pid('wrk-alpha');
    const refused = wrk(['restart', file, 'wrk-alpha', '--expect-instance', 'someone-else']);
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/wrk-alpha\s+refused — it does not run as instance someone-else/);
    expect(pid('wrk-alpha')).toBe(before);
    expect(task(id).status).toBe('claimed');

    const res = wrk(['restart', file, 'wrk-alpha', '--expect-instance', old]);
    expect(res.out).toMatch(/wrk-alpha\s+restarted/);
    expect(res.out).toContain('reconcile fen:');
    expect(inst('wrk-alpha')).not.toBe(old);
    expect(task(id)).toMatchObject({ status: 'blocked', error: 'interrupted: restart', attempt: 1 });
    expect(lines().at(-1)).toContain(`"op":"interrupt"`);
    // the process from before the restart cannot complete it, nor can the new one with the old attempt's claim
    expect(as('wrk-alpha', ['complete', id, '--attempt', '1'], old).code).toBe(3);
    expect(as('wrk-alpha', ['complete', id, '--attempt', '1']).code).toBe(3);
    const event = unreadFor(events(), MGR).find((e) => e.task === id)!;
    expect(event).toMatchObject({ type: 'recovery_required', detail: 'restart', subject: { role: 'wrk-alpha', instance: old } });
    expect(events().wakes.get(event.id)).toMatchObject({ count: 1 });
    await until(() => screen('mgr').includes(`${WAKE_MARK} 1 unread event — run: wrk events`));
    expect(as('mgr', ['events', '--ack', event.id]).code).toBe(0);
    as('mgr', ['cancel', id, '--why', 'end of this test']);
  });

  it('blocks the task of a worker whose pane is gone, and reopens one that may be repeated (case 6)', async () => {
    const once = claimed('alpha');
    const again = claimed('beta', ['idempotent=true', 'max_attempts=2']);
    const gone = { alpha: inst('wrk-alpha'), beta: inst('wrk-beta') };
    tmuxRaw(socket, ['kill-session', '-t', '=fen__wrk-alpha']);
    tmuxRaw(socket, ['kill-session', '-t', '=fen__wrk-beta']);
    const out = wrk(['reconcile', file]).out;
    expect(out).toMatch(new RegExp(`reconcile fen: retired the claim of (${once}, ${again}|${again}, ${once}); 4 new events; woke fen:mgr`));
    expect(task(once)).toMatchObject({ status: 'blocked', error: 'interrupted: exit_observed' });
    expect(task(again)).toMatchObject({ status: 'open', attempt: 1 });
    expect(task(again).owner).toBeUndefined();
    const mine = unreadFor(events(), MGR);
    expect(mine.filter((e) => e.task === once).map((e) => e.type).sort()).toEqual(['recovery_required', 'role_exited']);
    expect(mine.filter((e) => e.task === again).map((e) => e.type).sort()).toEqual(['attempt_retired', 'role_exited']);
    expect(mine.find((e) => e.type === 'role_exited' && e.task === once)!.subject).toMatchObject({ instance: gone.alpha });
    expect(wrk(['reconcile', file]).out).toBe('reconcile fen: nothing to do\n');
    // the second interruption of the repeatable task spends its budget
    wrk(['up', file, 'wrk-alpha', 'wrk-beta']);
    expect(as('mgr', ['claim', again, '--for', 'wrk-beta']).out).toContain(`claimed ${again} attempt 2 for wrk-beta`);
    tmuxRaw(socket, ['kill-session', '-t', '=fen__wrk-beta']);
    await reconcile(load(), { noWake: true });
    expect(task(again)).toMatchObject({ status: 'blocked', attempt: 2 });
    wrk(['up', file, 'wrk-beta']);
    for (const e of unreadFor(events(), MGR)) as('mgr', ['events', '--ack', e.id]);
    as('mgr', ['events']);
    for (const id of [once, again]) as('mgr', ['cancel', id, '--why', 'end of this test']);
  });

  it('touches no claim while tmux does not answer (case 8)', async () => {
    const id = claimed('alpha');
    const before = lines().length;
    const blind = await reconcile(load(), { snapshot: { status: 'failed', panes: [], error: 'tmux did not answer in time' }, noWake: true });
    expect(blind).toMatchObject({ fenced: true, snapshot: 'failed', interrupted: [] });
    expect(task(id).status).toBe('claimed');
    expect(lines()).toHaveLength(before);
    // a server that is not there is knowledge: nothing runs on the socket
    const empty = await reconcile(load(), { snapshot: { status: 'no-server', panes: [], error: '' }, noWake: true });
    expect(empty.interrupted).toEqual([id]);
    expect(lines().at(-1)).toContain('"reason":"no_server"');
    for (const e of unreadFor(events(), MGR)) as('mgr', ['events', '--ack', e.id]);
    as('mgr', ['cancel', id, '--why', 'end of this test']);
  });

  it('retires the claim of a dead worker once when two passes run at once (case 11)', async () => {
    const id = claimed('alpha');
    tmuxRaw(socket, ['kill-session', '-t', '=fen__wrk-alpha']);
    const [a, b] = await Promise.all([reconcile(load(), { noWake: true }), reconcile(load(), { noWake: true })]);
    expect([...a.interrupted, ...b.interrupted]).toEqual([id]);
    expect(lines().filter((l) => l.includes(`"id":"${id}"`) && l.includes('"op":"interrupt"'))).toHaveLength(1);
    const about = [...a.events, ...b.events].filter((e) => e.task === id).map((e) => e.type).sort();
    expect(about).toEqual(['recovery_required', 'role_exited']);
    expect(events().events.filter((e) => e.task === id && e.type === 'recovery_required')).toHaveLength(1);
    const third = await reconcile(load(), { noWake: true });
    expect([third.interrupted, third.events]).toEqual([[], []]);
    wrk(['up', file, 'wrk-alpha']);
    for (const e of unreadFor(events(), MGR)) as('mgr', ['events', '--ack', e.id]);
    as('mgr', ['cancel', id, '--why', 'end of this test']);
  });

  it('tells a tmux that failed from one that has no server, and starts nothing on the first', () => {
    expect(snapshotStatus({ code: 0, stdout: '', stderr: '' })).toBe('ok');
    expect(snapshotStatus({ code: 1, stdout: '', stderr: 'no server running on /tmp/tmux-1000/x' })).toBe('no-server');
    expect(snapshotStatus({ code: 1, stdout: '', stderr: 'error connecting to /tmp/tmux-1000/x (No such file or directory)' })).toBe('no-server');
    expect(snapshotStatus({ code: 1, stdout: '', stderr: 'server exited unexpectedly' })).toBe('failed');
    // a socket that cannot be reached is not a socket without a server
    expect(snapshotStatus({ code: 1, stdout: '', stderr: 'error connecting to /tmp/tmux-1000/x (Permission denied)' })).toBe('failed');
    expect(snapshotStatus({ code: 1, stdout: '', stderr: 'open terminal failed: No such file or directory' })).toBe('failed');
    expect(snapshotStatus({ code: TMUX_TIMEOUT_CODE, stdout: '', stderr: 'no server running' })).toBe('failed');
    const broken = join(dir, 'broken-tmux');
    writeFileSync(broken, '#!/bin/sh\necho "lost server" >&2\nexit 1\n', { mode: 0o755 });
    process.env.SOLWRK_TMUX = broken;
    try {
      const id = `c${++n}`;
      as(null, ['task', id, 'title=blind', 'target=alpha']);
      const before = lines().length;
      for (const verb of ['up', 'restart', 'down']) {
        const res = wrk([verb, file, 'wrk-alpha']);
        expect(res.code).toBe(1);
        expect(res.out).toMatch(/wrk-alpha\s+failed — tmux did not answer \(lost server\); nothing was changed/);
      }
      expect(as('mgr', ['claim', id, '--for', 'wrk-alpha'], 'x').out).toContain('refused: tmux did not answer (lost server), so it is not known whether wrk-alpha is up');
      expect(wrk(['reconcile', file]).out).toContain('tmux did not answer: no claim was touched');
      expect(lines()).toHaveLength(before);
      as(null, ['cancel', id, '--why', 'end of this test']);
    } finally {
      delete process.env.SOLWRK_TMUX;
    }
    expect(pid('wrk-alpha')).not.toBe('');
  });

  it('keeps the cockpit\'s last picture of the roles when tmux does not answer', async () => {
    const registry = new Registry([file], [], 2000);
    const up = (snap: Awaited<ReturnType<typeof registry.refresh>>): string[] => snap.workloads.find((w) => w.id === 'fen')!.roles.filter((r) => r.runtime === 'up').map((r) => r.id).sort();
    const good = up(await registry.refresh());
    expect(good).toEqual(expect.arrayContaining(['mgr', 'wrk-alpha']));
    const broken = join(dir, 'broken-tmux');
    process.env.SOLWRK_TMUX = broken;
    try {
      expect(up(await registry.refresh())).toEqual(good); // not "every role is missing"
      expect(registry.target('term:fen/mgr')).toBeDefined();
    } finally {
      delete process.env.SOLWRK_TMUX;
    }
    expect(up(await registry.refresh())).toEqual(good);
  });

  it('offers an unread event again when the wake was lost, with longer and longer waits (case 9)', async () => {
    const id = claimed('alpha');
    as('wrk-alpha', ['fail', id, '--attempt', '1', '--error', 'blocked']);
    const event = unreadFor(events(), MGR).find((e) => e.task === id)!;
    const at = Date.parse(event.ts);
    const typed: string[] = [];
    const pass = (after: number, ok: boolean) => reconcile(load(), { now: at + after * 1000, typeHint: async (pane, text) => { typed.push(`${pane.role}: ${text}`); return ok; } });
    expect((await pass(5, true)).woken).toEqual([]); // the worker's reply is on its way: no hint yet
    expect((await pass(31, false)).woken).toEqual([]); // typed, and tmux said no
    expect(typed).toEqual([`mgr: ${WAKE_MARK} 1 unread event — run: wrk events`]);
    expect(events().wakes.get(event.id)).toMatchObject({ count: 1 });
    expect(unreadFor(events(), MGR).map((e) => e.id)).toContain(event.id); // a hint is never a receipt
    expect((await pass(40, true)).woken).toEqual([]); // 60 s after the first try, not before
    expect((await pass(92, true)).woken).toEqual(['fen:mgr']);
    expect((await pass(150, true)).woken).toEqual([]); // then 120 s
    expect((await pass(215, true)).woken).toEqual(['fen:mgr']);
    expect(typed).toHaveLength(3);
    expect(unreadFor(events(), MGR).map((e) => e.id)).toContain(event.id);
  });

  it('keeps unread events across a restart of the manager (case 10)', async () => {
    const waiting = unreadFor(events(), MGR).map((e) => e.id);
    expect(waiting.length).toBeGreaterThan(0);
    const old = inst('mgr');
    expect(wrk(['restart', file, 'mgr']).out).toMatch(/mgr\s+restarted/);
    expect(inst('mgr')).not.toBe(old);
    const shown = as('mgr', ['events']).out;
    for (const id of waiting) expect(shown).toContain(id);
    expect(as('mgr', ['events', '--ack', ...waiting]).out).toContain('no unread events');
    expect(as('mgr', ['events', '--all']).out).toContain('read]');
    for (const row of readBoard(ledger).rows.filter((r) => r.status === 'blocked')) as('mgr', ['cancel', row.id, '--why', 'end of this test']);
  });

  it('says so once when a claim sees no turn, goes quiet, or its session ends; and changes no task for it', async () => {
    const id = claimed('alpha');
    const t = task(id);
    const at = Date.parse(String(t.claimed_ts));
    const act = activityFile('fen', 'wrk-alpha');
    const kinds = async (after: number): Promise<string[]> => (await reconcile(load(), { now: at + after * 1000, noWake: true })).events.map((e) => e.type);
    const say = (word: string, after: number, instance = String(t.instance)): void => appendFileSync(act, `${JSON.stringify({ ts: Math.floor(at / 1000) + after, e: word, i: instance })}\n`);
    expect(await kinds(60)).toEqual([]);
    expect(await kinds(121)).toEqual(['claim_no_activity']);
    expect(await kinds(300)).toEqual([]); // once per claim
    say('prompt', 400, 'an-older-instance'); // a late line of the process from before a restart is not this claim's
    say('prompt', 400);
    say('tool', 500);
    expect(await kinds(900)).toEqual([]);
    expect(await kinds(500 + 1201)).toEqual(['claim_stalled']);
    say('end', 2000);
    expect(await kinds(2001)).toEqual(['session_ended']);
    expect(task(id)).toMatchObject({ status: 'claimed', attempt: 1 });
    expect(unreadFor(events(), MGR).find((e) => e.type === 'session_ended')).toMatchObject({ task: id, attempt: 1, subject: { role: 'wrk-alpha', instance: t.instance } });
    for (const e of unreadFor(events(), MGR)) as('mgr', ['events', '--ack', e.id]);
    as('mgr', ['cancel', id, '--why', 'end of this test']);
  });

  it('keeps a failed turn as an event for the manager, and types only the hint', async () => {
    tmuxRaw(socket, ['send-keys', '-t', '=fen__mgr:', 'clear', 'Enter']);
    const instance = inst('wrk-beta');
    const hook = JSON.stringify({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 Too Many Requests' });
    expect(as('wrk-beta', ['role-failed'], undefined, hook)).toEqual({ code: 0, out: '' });
    const event = unreadFor(events(), MGR).find((e) => e.type === 'role_failed')!;
    expect(event).toMatchObject({ error: 'rate_limit', detail: '429 Too Many Requests', subject: { workload: 'fen', role: 'wrk-beta', name: 'wrk-beta', instance } });
    expect(event.task).toBeUndefined(); // a hook that runs late cannot know which claim was current
    await until(() => new RegExp(`\\${WAKE_MARK} \\d+ unread events? — run: wrk events`).test(screen('mgr')));
    expect(screen('mgr')).not.toContain('[wrk failure]');
    expect(as('mgr', ['events']).out).toMatch(/role_failed\s+agent wrk-beta stopped on an API error: rate_limit — "429 Too Many Requests"/);
    // a second failure of the same kind is a second event
    await sleep(5);
    as('wrk-beta', ['role-failed'], undefined, hook);
    expect(unreadFor(events(), MGR).filter((e) => e.type === 'role_failed')).toHaveLength(2);
    // the manager's own failure has nobody above it but the person
    as('mgr', ['role-failed'], undefined, hook);
    expect(unread(events()).filter((e) => e.type === 'role_failed' && e.to === 'operator')).toHaveLength(1);
    expect(as(null, ['status']).out).toMatch(/\d+ unread events?: wrk events/);
  });

  it('refuses a plain row on a fenced ledger from a workload file that does not say fenced', () => {
    const other = join(root, 'plain.workload.yaml');
    writeFileSync(other, YAML.replace('name: fen', 'name: fenplain').replace('  fenced: true\n', ''));
    const before = lines().length;
    const res = wrk(['task', 'p1', 'status=open', 'title=plain', '--workload', other], root);
    expect(res.code).toBe(3);
    expect(res.out).toContain('refused: this ledger is fenced');
    expect(wrk(['claim', 't1', '--for', 'mgr', '--workload', other], root).out).toContain('refused: the board of fenplain is not fenced');
    expect(lines()).toHaveLength(before);
    expect(JSON.parse(wrk(['fold', '--workload', other], root).out).find((r: { id: string }) => r.id === 't1')).toMatchObject({ status: 'done', attempt: 2 }); // read as fenced all the same
  });

  it('will not fence a legacy ledger while a task is claimed', () => {
    const legacy = join(dir, 'legacy');
    mkdirSync(join(legacy, 'ops', 'board'), { recursive: true });
    const lfile = join(legacy, 'workload.yaml');
    writeFileSync(lfile, YAML.replace('name: fen', 'name: fenold').replace('builtin:mgr", boot: "builtin:mgr", pin: true', 'builtin:mgr", name_x: 1').replace(', name_x: 1', ''));
    const q = join(legacy, 'ops', 'board', 'queue.jsonl');
    writeFileSync(q, '{"id":"o1","status":"claimed","owner":"old-wrk"}\n{"id":"o2","status":"done"}\n');
    const no = wrk(['board', 'init', '--workload', lfile], legacy);
    expect(no.code).toBe(3);
    expect(no.out).toMatch(/refused: o1 is claimed, and a legacy claim does not say which session holds it\n {2}next: settle it first/);
    expect(wrk(['up', lfile, 'sh'], legacy).code).toBe(3); // and no role starts on it
    expect(readFileSync(q, 'utf8').split('\n').filter(Boolean)).toHaveLength(2);
    expect(wrk(['task', 'o1', 'status=open', '--workload', lfile], legacy)).toEqual({ code: 0, out: '' }); // a plain row, while the ledger is not fenced
    expect(wrk(['board', 'init', '--workload', lfile], legacy).out).toContain('fenced. Restart roles that were up');
    expect(readBoard(q).rows.map((r) => [r.id, r.status, r.attempt])).toEqual([['o1', 'open', 0], ['o2', 'done', 0]]);
    expect(snapshotPanes).toBeTypeOf('function');
  });
});

describe('stopping a role', () => {
  it('retires its claim first, like a restart', async () => {
    const id = claimed('alpha');
    expect(wrk(['down', file, 'wrk-alpha']).out).toMatch(/wrk-alpha\s+stopped/);
    expect(task(id)).toMatchObject({ status: 'blocked', error: 'interrupted: down' });
    expect(eventsFile(ledger)).toContain(join(dir, 'state', 'events'));
    expect(wrk(['down', file]).code).toBe(0);
  });
});
