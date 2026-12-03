import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, makeProject, TEAM, tmuxRaw, until, wrk } from './helpers.js';

const { dir, socket } = isolate('activity');
const file = makeProject(dir, TEAM.replace('root: .', 'root: .\nactivity_hooks: true'));
const { activityFile, activityLine, foldActivity, hookScript, hookSettings, readActivity } = await import('../shared/src/activity.js');
const { Registry } = await import('../backend/src/registry.js');

const lines = (...words: string[]): string => words.map((e, i) => JSON.stringify({ ts: 100 + i, e })).join('\n') + '\n';
const stateAfter = (...words: string[]): string | undefined => foldActivity(lines(...words))?.state;

beforeAll(() => killServer(socket));
afterAll(() => killServer(socket));

describe('hook events folded into a state', () => {
  it('follows a turn: prompt, tools, stop', () => {
    expect(stateAfter('start')).toBe('idle');
    expect(stateAfter('start', 'prompt')).toBe('working');
    expect(stateAfter('start', 'prompt', 'tool', 'tool')).toBe('working');
    expect(foldActivity(lines('start', 'prompt', 'tool', 'tool', 'stop'))).toEqual({ state: 'idle', ts: 104 });
  });

  it('shows a question until it is answered or the turn ends', () => {
    expect(stateAfter('prompt', 'tool', 'ask')).toBe('attention');
    expect(stateAfter('prompt', 'tool', 'ask', 'tool')).toBe('working'); // allowed, or refused: the turn goes on
    expect(stateAfter('prompt', 'tool', 'ask', 'stop')).toBe('idle');
  });

  it('does not take a late tool event of a background agent for a new turn', () => {
    expect(stateAfter('prompt', 'stop', 'tool', 'tool')).toBe('idle');
    expect(stateAfter('prompt', 'stop', 'tool', 'prompt')).toBe('working');
    expect(stateAfter('prompt', 'idle')).toBe('idle');
    expect(stateAfter('prompt', 'end', 'tool')).toBe('ended');
  });

  it('skips what is not an event, and has no state without one', () => {
    expect(foldActivity('')).toBeNull();
    expect(foldActivity('"e":"prompt"}\nnot json\n{"ts":1,"e":"bogus"}\n[1]\nnull\n')).toBeNull();
    expect(foldActivity(`s":5,"e":"stop"}\n${lines('prompt')}garbage`)).toEqual({ state: 'working', ts: 100 });
    expect(readActivity(join(dir, 'no-such-file'))).toBeNull();
  });

  it('reads only the end of a long file', () => {
    const long = join(dir, 'long.jsonl');
    writeFileSync(long, lines(...Array.from({ length: 2000 }, () => 'tool'), 'ask'));
    expect(readActivity(long)?.state).toBe('attention');
  });
});

describe('the hook settings and script', () => {
  it('asks Claude for command hooks only, each a call of the script with one known word', () => {
    const { hooks } = hookSettings('/opt/it\'s here/hook.sh');
    expect(Object.keys(hooks).sort()).toEqual(['Elicitation', 'ElicitationResult', 'Notification', 'PermissionRequest', 'PostToolUse',
      'PostToolUseFailure', 'PreToolUse', 'SessionEnd', 'Stop', 'StopFailure', 'UserPromptSubmit']);
    for (const [event, list] of Object.entries(hooks) as [string, any[]][]) {
      expect(list).toHaveLength(event === 'Notification' ? 2 : 1); // and the paused session: tests/failure.test.ts
      expect(list[0].hooks).toHaveLength(event === 'StopFailure' || event === 'SessionEnd' ? 2 : 1); // and `wrk role-failed`: tests/failure.test.ts
      expect(list[0].hooks[0]).toMatchObject({ type: 'command', timeout: 5 });
      expect(list[0].hooks[0].command).toMatch(/^'\/opt\/it'\\''s here\/hook\.sh' (prompt|tool|ask|stop|idle|end)$/);
      expect(list[0].matcher).toBe(event === 'Notification' ? 'idle_prompt' : undefined);
    }
  });

  it('appends a time and a word, prints nothing, never reads its input and never fails', () => {
    const out = join(dir, 'hook.jsonl');
    const run = (args: string[], env: Record<string, string>): string => {
      try {
        return execFileSync(hookScript(), args, { env: { PATH: process.env.PATH ?? '', ...env }, input: '{"prompt":"a secret"}', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (err) {
        // The script ended before its input was handed over, which it never reads anyway (seen when many test files run at once).
        if ((err as { code?: string }).code !== 'EPIPE') throw err;
        return String((err as { stdout?: unknown }).stdout ?? '');
      }
    };
    expect(run(['prompt'], { SOLWRK_ACTIVITY_FILE: out })).toBe('');
    expect(run(['stop'], { SOLWRK_ACTIVITY_FILE: out })).toBe('');
    expect(run(['$(touch x); rm -rf'], { SOLWRK_ACTIVITY_FILE: out })).toBe(''); // not a known word: nothing is written
    expect(run(['prompt'], {})).toBe(''); // no file named: nothing to do
    expect(run(['prompt'], { SOLWRK_ACTIVITY_FILE: join(dir, 'no', 'such', 'dir', 'x.jsonl') })).toBe('');
    const text = readFileSync(out, 'utf8');
    expect(text).toMatch(/^\{"ts":\d{10},"e":"prompt"\}\n\{"ts":\d{10},"e":"stop"\}\n$/);
    expect(text).not.toContain('secret');
    expect(foldActivity(text)?.state).toBe('idle');
  });
});

describe('a workload with activity hooks, on a real tmux server', () => {
  const log = activityFile('demo', 'mgr');
  const registry = new Registry([file], [], 2000);
  const mgr = async (): Promise<{ activity: string; attention: string | null }> =>
    (await registry.refreshNow()).workloads.find((w) => w.id === 'demo')!.roles.find((r) => r.id === 'mgr')!;
  const type = (): string => tmuxRaw(socket, ['send-keys', '-t', '=demo__mgr:', 'x', 'Enter']); // the pane prints: it is not silent

  it('starts a Claude role with the hooks and a fresh activity file; a shell role gets neither', async () => {
    expect(wrk(['check', file]).out).toContain('activity hooks on');
    expect(wrk(['up', file, 'mgr', 'sh']).code).toBe(0);
    await until(() => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', '=demo__mgr:']).includes('env WRK_ROLE'));
    expect(tmuxRaw(socket, ['capture-pane', '-p', '-J', '-t', '=demo__mgr:'])).toContain('boot=--settings');
    expect(foldActivity(readFileSync(log, 'utf8'))?.state).toBe('idle');
    expect(existsSync(activityFile('demo', 'sh'))).toBe(false);
    expect(await mgr()).toMatchObject({ activity: 'idle', attention: null });
  });

  it('shows working, needs you and idle as the hooks report them', async () => {
    appendFileSync(log, activityLine('prompt'));
    type();
    expect(await mgr()).toMatchObject({ activity: 'working', attention: null });
    appendFileSync(log, activityLine('ask'));
    expect(await mgr()).toMatchObject({ activity: 'idle', attention: 'is waiting for your answer' });
    appendFileSync(log, activityLine('tool') + activityLine('stop'));
    expect(await mgr()).toMatchObject({ activity: 'idle', attention: null });
  });

  it('takes a role that says working but whose screen stands still for interrupted', async () => {
    writeFileSync(log, activityLine('prompt'));
    type();
    expect((await mgr()).activity).toBe('working');
    // tmux counts silence in whole seconds from the pane's last output
    await until(async () => (await mgr()).activity === 'idle', 40_000);
  });

  it('falls back on terminal output without a file, and after a restart with hooks off', async () => {
    writeFileSync(log, 'nothing useful\n');
    expect(['active', 'quiet']).toContain((await mgr()).activity);
    writeFileSync(file, TEAM);
    writeFileSync(log, activityLine('prompt'));
    expect(wrk(['restart', file, 'mgr']).code).toBe(0);
    await until(() => !existsSync(log));
    expect(['active', 'quiet', 'unknown']).toContain((await mgr()).activity);
  });
});
