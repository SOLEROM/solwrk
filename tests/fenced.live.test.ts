// The fenced demo with REAL Claude sessions. It costs money and needs a logged-in `claude`,
// so it runs only when asked:
//
//   SOLWRK_LIVE=1 npx vitest run tests/fenced.live.test.ts
//
// A copy of workloads/demo (its prompts, its sample files, its legacy ledger) is started in
// a folder of its own, with its own tmux socket, state folder and agent names. What the
// other tests simulate is real here: the manager claims with `wrk claim` and sends the line
// it printed with SendMessage, the worker is woken by that message and records its result
// with `wrk complete --attempt N`, and its reply wakes the manager. What must hold at the
// end is on the board and in the event file, not on a screen:
//
//   - the ledger was fenced by `wrk up`, and every task is done at attempt 1 with a result;
//   - no row was ignored: both agents wrote only through the commands of their prompts;
//   - the manager was told of each completion once, and nothing waits unread for it;
//   - when the worker's process dies while it holds a task, the task is blocked, the manager
//     is woken by the runner's hint alone, and what it then does the board accepts.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, REPO, sleep, tmuxRaw, until, wrk, WRK } from './helpers.js';

const LIVE = process.env.SOLWRK_LIVE === '1';
const { dir, socket } = isolate('live-fenced');
delete process.env.SOLWRK_CLAUDE; // the real `claude`, not the stand-in
const { activityFile, foldActivity } = await import('../shared/src/activity.js');
const { readBoard } = await import('../shared/src/boardops.js');
const { readEvents, unreadFor } = await import('../shared/src/events.js');

const MODEL = process.env.SOLWRK_LIVE_MODEL ?? 'claude-haiku-5-5';
const NAME = 'livefen';
const prefix = `lz${process.pid}-`; // agent names are shared by every Claude session of the user
const root = join(dir, 'project');
const file = join(root, 'workload.yaml');
const ledger = join(root, 'board', 'queue.jsonl');
const TASKS = ['d001', 'd002', 'd003'];

const screen = (role: string): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-S', '-', '-t', `=${NAME}__${role}:`]);
const tail = (role: string, n = 30): string => screen(role).split('\n').filter((l) => l.trim()).slice(-n).join('\n');
const activity = (role: string): ReturnType<typeof foldActivity> => {
  try {
    return foldActivity(readFileSync(activityFile(NAME, role), 'utf8'));
  } catch {
    return null;
  }
};
const prompts = (role: string): number => {
  try {
    return readFileSync(activityFile(NAME, role), 'utf8').split('"e":"prompt"').length - 1;
  } catch {
    return 0;
  }
};
/** A new folder is not trusted yet: Claude asks once, with "yes" chosen. The folder is this test's own. */
const trust = (role: string): void => {
  if (/trust (this|the files in this) folder/i.test(screen(role).split('\n').slice(-30).join('\n'))) tmuxRaw(socket, ['send-keys', '-t', `=${NAME}__${role}:`, 'Enter']);
};
/**
 * A model sometimes reaches for a tool that is not in the role's list (a connector of the
 * user's account, say), and Claude then asks whether it may. The person at the pane says no:
 * the turn goes on without it. Nothing a role of this workload needs asks first.
 */
const declined: string[] = [];
const decline = (role: string): void => {
  const last = screen(role).split('\n').slice(-30).join('\n');
  const no = /Do you want to proceed\?[\s\S]*?\b(\d)\. No\b/.exec(last);
  if (!no) return;
  declined.push(`${role}: ${/^\s*(.+(?:Tool|command).*)$/m.exec(last)?.[1]?.trim() ?? 'a tool'}`);
  tmuxRaw(socket, ['send-keys', '-t', `=${NAME}__${role}:`, no[1]]);
};
const booted = (role: string): boolean => (trust(role), prompts(role) >= 1 && activity(role)?.state === 'idle');
const status = (id: string): unknown => readBoard(ledger).rows.find((r) => r.id === id)?.status;
const instance = (role: string): string => tmuxRaw(socket, ['display-message', '-p', '-t', `=${NAME}__${role}:`, '#{@solwrk_instance}']).trim();
/** `wrk` as a role runs it in its pane: with the pane's environment. */
const asRole = (role: string, args: string[]): string =>
  execFileSync(WRK, args, { cwd: root, encoding: 'utf8', env: { ...process.env, WRK_FILE: file, WRK_WORKLOAD: NAME, WRK_ROLE: role, WRK_INSTANCE: instance(role) } });
/** What a person types into a pane: the text, then Enter a moment later (together they are taken for a paste). */
async function say(role: string, text: string): Promise<void> {
  tmuxRaw(socket, ['send-keys', '-t', `=${NAME}__${role}:`, '-l', text]);
  await sleep(500);
  tmuxRaw(socket, ['send-keys', '-t', `=${NAME}__${role}:`, 'Enter']);
}

describe.skipIf(!LIVE)('the fenced demo with real agents', () => {
  beforeAll(() => {
    killServer(socket);
    cpSync(join(REPO, 'workloads', 'demo'), root, { recursive: true });
    const yaml = readFileSync(file, 'utf8');
    const own = yaml
      .replace(/^name: .*$/m, `name: ${NAME}`)
      .replace(/^name_prefix: .*$/m, `name_prefix: "${prefix}"`)
      .replace(/^defaults:\n/m, `defaults:\n  model: ${MODEL}\n`);
    expect(own).toContain(`name: ${NAME}`);
    expect(own).toContain(`  model: ${MODEL}`);
    expect(own).toContain('fenced: true');
    writeFileSync(file, own);
    // The demo's manager prompt names its one worker in full.
    const mgr = join(root, 'prompts', 'mgr.md');
    writeFileSync(mgr, readFileSync(mgr, 'utf8').replaceAll('demo-worker', `${prefix}worker`));
    // The ledger as the repository ships it: three legacy rows, not fenced yet.
    writeFileSync(ledger, TASKS.map((id) => readFileSync(ledger, 'utf8').split('\n').find((l) => l.includes(`"id":"${id}"`) && !l.includes('"op"'))).join('\n') + '\n');
    expect(readBoard(ledger)).toMatchObject({ fenced: false, rows: TASKS.map((id) => expect.objectContaining({ id, status: 'open' })) });
  });
  afterAll(() => {
    if (process.env.SOLWRK_LIVE_KEEP === '1') return console.log(`kept: tmux -L ${socket} attach -t ${NAME}__mgr   (folder ${root})`);
    wrk(['down', file]);
    killServer(socket);
  });

  it('fences the ledger at the first up and brings both agents to their idle boot state', async () => {
    expect(wrk(['up', file]).code).toBe(0);
    expect(readBoard(ledger)).toMatchObject({ fenced: true, ignored: [] });
    expect(TASKS.map(status)).toEqual(['open', 'open', 'open']);
    await until(() => booted('mgr') && booted('worker'), 180_000);
    // Booting dispatched nothing: the manager waits for the human's go.
    expect(TASKS.map(status)).toEqual(['open', 'open', 'open']);
  }, 240_000);

  it('runs the three tasks through claim, dispatch, complete and the reply, with no row refused', async () => {
    await say('mgr', 'Go: work through every open task on the board, one at a time, until none is left. Do not ask me in between.');
    try {
      let looked = 0;
      await until(() => {
        if (Date.now() - looked > 3000) { // a look at both panes every few seconds is enough
          looked = Date.now();
          for (const role of ['mgr', 'worker']) decline(role);
        }
        return TASKS.every((id) => status(id) === 'done');
      }, 840_000);
    } catch (err) {
      console.log(`board:\n${wrk(['status', file]).out}\nmanager:\n${tail('mgr')}\nworker:\n${tail('worker')}`);
      throw err;
    }
    const fold = readBoard(ledger);
    console.log(wrk(['status', file]).out);
    if (declined.length > 0) console.log(`permission dialogs answered with no:\n  ${declined.join('\n  ')}`);
    expect(fold.ignored).toEqual([]);
    expect(fold.malformed).toBe(0);
    for (const id of TASKS) {
      const task = fold.rows.find((r) => r.id === id)!;
      expect(task, id).toMatchObject({ status: 'done', attempt: 1, owner: `${prefix}worker`, owner_role: 'worker', claimed_by: `${NAME}:mgr` });
      expect(typeof task.result, `${id} has a result`).toBe('string');
      expect(existsSync(join(root, String(task.result))), `${id}: ${String(task.result)} exists`).toBe(true);
    }
    // The ledger itself says how each task got there: one claim and one completion, by the right hands.
    const ops = fold.ops.filter((o) => TASKS.includes(o.id)).map((o) => `${o.id} ${o.op} ${o.actor}:${o.actorRole}`);
    for (const id of TASKS) expect(ops.filter((o) => o.startsWith(id))).toEqual([`${id} claim role:mgr`, `${id} complete role:worker`]);
    // d003 waited for both of its dependencies.
    const at = (id: string, op: string): number => fold.ops.find((o) => o.id === id && o.op === op)!.line;
    expect(at('d003', 'claim')).toBeGreaterThan(Math.max(at('d001', 'complete'), at('d002', 'complete')));
  }, 900_000);

  it('told the manager of each completion once, and leaves nothing unread for it', async () => {
    const mgr = { workload: NAME, role: 'mgr' };
    const done = readEvents(ledger).events.filter((e) => e.type === 'completed');
    expect(done.map((e) => e.task).sort()).toEqual(TASKS);
    expect(done.every((e) => e.to !== 'operator' && e.to.role === 'mgr')).toBe(true);
    // The last completion is read at the manager's next board command; its closing turn runs one.
    await until(() => activity('mgr')?.state === 'idle', 180_000);
    const left = unreadFor(readEvents(ledger), mgr);
    console.log(`manager:\n${tail('mgr', 20)}\nunread for the manager: ${left.map((e) => `${e.type} ${e.task ?? ''}`).join(', ') || 'none'}`);
    expect(left.filter((e) => e.type !== 'completed')).toEqual([]);
  }, 200_000);

  it('blocks the task of a worker that died, wakes the manager with a hint, and takes what the manager then does', async () => {
    const mgr = { workload: NAME, role: 'mgr' };
    const urgent = (): string[] => unreadFor(readEvents(ledger), mgr).filter((e) => e.type !== 'completed' && e.type !== 'attempt_retired').map((e) => `${e.type} ${e.task ?? ''}`);
    expect(wrk(['task', 'r001', 'title=Name the longest word in sample/north.txt', 'priority=1', 'acceptance=the word and its length', '--workload', file]).code).toBe(0);
    // The manager's claim, without the dispatch: the worker holds the task and has not begun.
    expect(asRole('mgr', ['claim', 'r001', '--for', 'worker'])).toContain('claimed r001 attempt 1');
    const held = instance('worker');
    const before = prompts('mgr');
    tmuxRaw(socket, ['kill-session', '-t', `=${NAME}__worker`]);
    // Nobody runs a command now: the `recon` pane sees it at its next pass.
    await until(() => status('r001') === 'blocked', 120_000);
    expect(readBoard(ledger).rows.find((r) => r.id === 'r001')).toMatchObject({ status: 'blocked', attempt: 1, error: 'interrupted: exit_observed' });
    expect(urgent().sort()).toEqual(['recovery_required r001', 'role_exited r001']);
    // The hint is all the manager gets; no peer replies for a dead worker. Its prompt lets it
    // repair or hand the decision to the human; either way it has then acted and acknowledges.
    const settled = async (check: () => boolean, ms: number): Promise<void> => {
      try {
        await until(() => (decline('mgr'), decline('worker'), check()), ms);
      } catch (err) {
        console.log(`board:\n${wrk(['status', file]).out}\nunread: ${urgent().join(', ')}\nmanager:\n${tail('mgr', 40)}\nworker:\n${tail('worker', 15)}`);
        throw err;
      }
    };
    await settled(() => prompts('mgr') > before && activity('mgr')?.state === 'idle' && urgent().length === 0, 240_000);
    expect(readBoard(ledger).ignored).toEqual([]);
    console.log(`the manager after the hint: r001 is ${String(status('r001'))}\n${tail('mgr', 14)}`);
    // The human decides, in the manager's pane, as on any other day.
    if (status('r001') !== 'done') await say('mgr', 'Bring the worker back with `wrk up`, then reopen r001 and give it to the worker again.');
    await settled(() => status('r001') === 'done', 360_000);
    const fold = readBoard(ledger);
    const task = fold.rows.find((r) => r.id === 'r001')!;
    console.log(wrk(['status', file]).out);
    expect(fold.ignored).toEqual([]);
    // A new attempt by a new instance: nothing of the dead one counts.
    expect(task).toMatchObject({ status: 'done', attempt: 2, owner_role: 'worker' });
    expect(task.instance).not.toBe(held);
    expect(existsSync(join(root, String(task.result)))).toBe(true);
    expect(fold.ops.filter((o) => o.id === 'r001').map((o) => o.op)).toEqual(['create', 'claim', 'interrupt', 'reopen', 'claim', 'complete']);
  }, 700_000);
});
