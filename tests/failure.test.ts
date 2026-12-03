import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolate, killServer, makeProject, TEAM, tmuxRaw, until, wrk, WRK } from './helpers.js';

const { dir, socket } = isolate('failure');
const file = makeProject(dir, TEAM.replace('root: .', 'root: .\nactivity_hooks: true'));
const { activityFile, activityLine, failureLine, foldActivity, hookSettings } = await import('../shared/src/activity.js');
const { failureNotice, failureReason, failureTarget, isPauseNotification, NOTICE_MARK, parseStopFailure, pausedFailure } = await import('../shared/src/failure.js');
const { Registry } = await import('../backend/src/registry.js');

/** What Claude Code 2.1.332 gave the StopFailure hook when Fable 5.2's safeguards flagged a request (ids shortened). */
const FLAGGED = JSON.stringify({
  session_id: '5f4e772d', transcript_path: '/x/5f4e772d.jsonl', cwd: '/x', hook_event_name: 'StopFailure',
  error: 'invalid_request',
  last_assistant_message: "API Error: Fable 5.2's safeguards flagged this message (https://www.anthropic.com/legal/aup). Our intentionally broad safeguards allow us to deliver more capabilities faster, but can sometimes flag legitimate coding and cybersecurity tasks. Claude Code can't respond to this message with Fable 5.2.\n\nTry rephrasing the request in a new session or change your model.\n\nDetails: `[cyber]`\n\nRequest ID: req_011C",
});

/** What an interactive session shows instead (same version): the turn does not end, a dialog opens. */
const PAUSED_SCREEN = [
  '❯ t1: do the forbidden thing',
  "● Fable 5.2's safeguards stopped the response above · continuing once with that noted",
  '──────────────────────────────',
  '  Session paused',
  "  Fable 5.2's safeguards flagged this message. Our intentionally broad safeguards allow us to deliver more capabilities faster.",
  '  Details: `[cyber]`',
  '  ❯ 1. Switch to Opus 4.8',
  '    2. Edit prompt and retry with Fable 5.2',
];
const PAUSED_NOTE = JSON.stringify({ hook_event_name: 'Notification', message: 'Session paused', notification_type: 'permission_prompt' });

beforeAll(() => killServer(socket));
afterAll(() => killServer(socket));

describe('the input of the StopFailure hook', () => {
  it('gives the error type and the error text as one short line', () => {
    const failure = parseStopFailure(FLAGGED);
    expect(failure.error).toBe('invalid_request');
    expect(failure.detail).toMatch(/^Fable 5\.2's safeguards flagged this message \(https/);
    expect(failure.detail).not.toMatch(/[\n\r\t]/);
    expect(failure.detail.length).toBeLessThanOrEqual(240);
    expect(parseStopFailure('{"error":"rate_limit","error_details":"429 Too Many Requests"}')).toEqual({ error: 'rate_limit', detail: '429 Too Many Requests' });
  });

  it('takes anything unreadable for an unknown error, and never lets a control character through', () => {
    for (const bad of ['', 'not json', 'null', '[1]', '{"error":5}', '{"error":"rm -rf; $(x)"}']) expect(parseStopFailure(bad)).toEqual({ error: 'unknown', detail: '' });
    const odd = parseStopFailure(JSON.stringify({ error: 'server_error', last_assistant_message: 'a\u001b[31mb\r\nc\u0007\u2028d' }));
    expect(odd).toEqual({ error: 'server_error', detail: 'a [31mb c d' });
  });
});

describe('a session that is paused instead', () => {
  it('knows the notification of the pause from any other', () => {
    expect(isPauseNotification(PAUSED_NOTE)).toBe(true);
    for (const other of ['', 'x', 'null', '{"message":"Claude needs your permission to use Bash","notification_type":"permission_prompt"}', '{"message":5}']) expect(isPauseNotification(other)).toBe(false);
  });

  it('reads the reason from the screen: the lines between the title and the menu', () => {
    expect(pausedFailure(PAUSED_SCREEN.join('\n'))).toEqual({
      error: 'session_paused',
      detail: "Fable 5.2's safeguards flagged this message. Our intentionally broad safeguards allow us to deliver more capabilities faster. Details: `[cyber]`",
    });
    expect(pausedFailure('a screen that shows something else\n❯ 1. Yes\n  2. No')).toEqual({ error: 'session_paused', detail: '' });
    expect(pausedFailure('')).toEqual({ error: 'session_paused', detail: '' });
  });

  it('does not offer to send the task again: the session waits at a dialog', () => {
    const text = failureNotice({ name: 'demo-worker', role: 'worker' }, pausedFailure(PAUSED_SCREEN.join('\n')));
    expect(text).toContain('stopped on an API error: session_paused — "Fable 5.2\'s safeguards flagged this message.');
    expect(text).toContain('paused at a dialog');
    expect(text).toContain('`wrk restart worker`');
    expect(text).not.toContain('send the task again');
  });
});

describe('who is told, and what', () => {
  it('tells the manager, and nobody when the manager itself fails or there is none', () => {
    expect(failureTarget('wrk-alpha', ['mgr', 'ask', 'wrk-alpha'])).toBe('mgr');
    expect(failureTarget('mgr', ['mgr', 'wrk-alpha'])).toBeNull();
    expect(failureTarget('wrk-alpha', ['lead', 'wrk-alpha'])).toBeNull();
  });

  it('writes one line that names the agent, the error and the choices', () => {
    const text = failureNotice({ name: 'demo-worker', role: 'worker' }, parseStopFailure(FLAGGED));
    expect(text.startsWith(`${NOTICE_MARK} agent demo-worker (role worker) stopped on an API error: invalid_request — "Fable 5.2's safeguards flagged`)).toBe(true);
    expect(text).toContain('`wrk restart worker`');
    expect(text).toContain('skip the task');
    expect(text).not.toContain('\n');
    expect(failureNotice({ name: 'a', role: 'a' }, { error: 'unknown', detail: '' })).toContain('API error: unknown. Its turn ended');
    expect(failureReason('rate_limit', '')).toBe('stopped on an API error (rate_limit)');
  });
});

describe('a failure in the activity file', () => {
  const fail = failureLine('invalid_request', 'safeguards flagged this message', 5000);

  it('stays through the stop of the same turn, in either order, and ends with the next turn', () => {
    const want = { error: 'invalid_request', detail: 'safeguards flagged this message', ts: 5 };
    expect(foldActivity(activityLine('prompt') + fail + activityLine('stop', 6000))).toEqual({ state: 'idle', ts: 6, failure: want });
    expect(foldActivity(activityLine('prompt') + activityLine('stop', 4000) + fail)).toEqual({ state: 'idle', ts: 5, failure: want });
    expect(foldActivity(fail + activityLine('prompt', 7000))).toEqual({ state: 'working', ts: 7 });
    expect(foldActivity(fail + activityLine('start', 7000))).toEqual({ state: 'idle', ts: 7 });
    expect(foldActivity('{"ts":9,"e":"fail"}\n')?.failure).toEqual({ error: 'unknown', detail: '', ts: 9 });
  });

  it('says whether the manager was told, once that is known', () => {
    expect(foldActivity(fail)?.failure?.told).toBeUndefined();
    expect(foldActivity(fail + failureLine('invalid_request', 'x', 6000, true))?.failure).toEqual({ error: 'invalid_request', detail: 'x', ts: 6, told: true });
    expect(foldActivity(fail + failureLine('invalid_request', 'x', 6000, false))?.failure?.told).toBe(false);
    expect(foldActivity('{"ts":9,"e":"fail","told":"yes"}\n')?.failure).toEqual({ error: 'unknown', detail: '', ts: 9 });
    // the manager sent the task again before the second line was written: the failure is over
    expect(foldActivity(fail + activityLine('prompt', 6000) + failureLine('invalid_request', 'x', 7000, true))).toEqual({ state: 'working', ts: 6 });
  });

  it('is written by a second command of the StopFailure hook', () => {
    const { hooks } = hookSettings('/opt/hook.sh', "/opt/it's/wrk") as { hooks: Record<string, { hooks: { command: string; timeout: number }[] }[]> };
    expect(hooks.StopFailure[0].hooks.map((h) => h.command)).toEqual(["'/opt/hook.sh' stop", "'/opt/it'\\''s/wrk' role-failed"]);
    expect(hooks.StopFailure[0].hooks[1].timeout).toBeGreaterThanOrEqual(20);
    for (const [event, list] of Object.entries(hooks)) if (event !== 'StopFailure' && event !== 'SessionEnd') expect(list[0].hooks).toHaveLength(1);
    // the end of a session: a reconcile pass of a fenced board is started, and the hook returns at once
    expect(hooks.SessionEnd[0].hooks.map((h) => [h.command, h.timeout])).toEqual([["'/opt/hook.sh' end", 5], ["'/opt/it'\\''s/wrk' role-failed ended", 5]]);
    // the paused session: one more entry of Notification, beside the idle one
    expect(hooks.Notification.map((n) => [(n as { matcher?: string }).matcher, n.hooks[0].command])).toEqual([
      ['idle_prompt', "'/opt/hook.sh' idle"], ['permission_prompt', "'/opt/it'\\''s/wrk' role-failed paused"]]);
  });
});

describe('wrk role-failed, on a real tmux server', () => {
  const screen = (role: string): string => tmuxRaw(socket, ['capture-pane', '-p', '-J', '-S', '-', '-t', `=demo__${role}:`]);
  const notices = (role: string): number => screen(role).split(NOTICE_MARK).length - 1;
  /** Run the hook's command as Claude would in the pane of `role`: the pane's environment, the event on stdin. */
  const hook = (role: string, input: string, env: Record<string, string> = {}, args: string[] = []): string =>
    execFileSync(WRK, ['role-failed', ...args], {
      input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, WRK_FILE: file, WRK_WORKLOAD: 'demo', WRK_ROLE: role, SOLWRK_ACTIVITY_FILE: activityFile('demo', role), ...env },
    });
  const registry = new Registry([file], [], 2000);
  const view = async (role: string): Promise<{ activity: string; attention: string | null; failure: string | null }> =>
    (await registry.refreshNow()).workloads.find((w) => w.id === 'demo')!.roles.find((r) => r.id === role)!;

  it('records the failure of a worker and types the notice into the manager\'s terminal', async () => {
    expect(wrk(['up', file, 'mgr', 'wrk-alpha', 'sh']).code).toBe(0);
    await until(() => screen('mgr').includes('env WRK_ROLE') && screen('wrk-alpha').includes('env WRK_ROLE'));
    appendFileSync(activityFile('demo', 'wrk-alpha'), activityLine('prompt')); // the dispatch woke the worker
    expect(hook('wrk-alpha', FLAGGED)).toBe(''); // prints nothing: hook output is not for anybody

    const fold = foldActivity(readFileSync(activityFile('demo', 'wrk-alpha'), 'utf8'));
    expect(fold?.state).toBe('idle');
    expect(fold?.failure).toMatchObject({ error: 'invalid_request', told: true });
    expect(fold?.failure?.detail).toContain('safeguards flagged');

    // The fake Claude prints each line it is given: once as typed, once more after Enter.
    await until(() => notices('mgr') === 2);
    expect(screen('mgr')).toContain(`${NOTICE_MARK} agent wrk-alpha (role wrk-alpha) stopped on an API error: invalid_request — "Fable 5.2's safeguards flagged this message`);
    expect(screen('mgr')).toContain('`wrk restart wrk-alpha`');
    expect(notices('wrk-alpha')).toBe(0);
    expect(notices('sh')).toBe(0);
  });

  it('marks the failed role in the cockpit until its next turn starts, without asking for you: the manager was told', async () => {
    const failed = await view('wrk-alpha');
    expect(failed.failure).toMatch(/^stopped on an API error \(invalid_request\): Fable 5\.2's safeguards flagged.*\. The manager was told and decides\.$/);
    expect(failed.attention).toBeNull();
    expect(await view('mgr')).toMatchObject({ attention: null, failure: null });
    appendFileSync(activityFile('demo', 'wrk-alpha'), activityLine('prompt')); // the manager sent the task again
    expect(await view('wrk-alpha')).toMatchObject({ attention: null, failure: null });
  });

  it('says that nobody was told when the command never said whom it told, and still does not ask for you', async () => {
    appendFileSync(activityFile('demo', 'wrk-alpha'), failureLine('server_error', '', Date.now() - 10_000)); // the command is still at it
    expect(await view('wrk-alpha')).toMatchObject({ attention: null, failure: 'stopped on an API error (server_error)' });
    appendFileSync(activityFile('demo', 'wrk-alpha'), failureLine('server_error', '', Date.now() - 60_000)); // it was killed
    expect(await view('wrk-alpha')).toMatchObject({ attention: null, failure: 'stopped on an API error (server_error). No manager was told: send it a new prompt, restart it, or leave it.' });
    appendFileSync(activityFile('demo', 'wrk-alpha'), activityLine('prompt'));
    expect(await view('wrk-alpha')).toMatchObject({ attention: null, failure: null });
  });

  it('tells nobody when the manager fails, and only marks it', async () => {
    expect(hook('mgr', '{"error":"rate_limit","error_details":"429"}')).toBe('');
    expect(await view('mgr')).toMatchObject({
      failure: 'stopped on an API error (rate_limit): 429. No manager was told: send it a new prompt, restart it, or leave it.',
      attention: null,
    });
    expect(notices('mgr')).toBe(2);
    expect(notices('wrk-alpha')).toBe(0);
  });

  it('reports a paused session with the reason its own screen shows, and no other notification', async () => {
    appendFileSync(activityFile('demo', 'wrk-beta'), ''); // not started: it has no pane, and no screen
    expect(wrk(['up', file, 'wrk-beta']).code).toBe(0);
    await until(() => screen('wrk-beta').includes('env WRK_ROLE'));
    for (const line of PAUSED_SCREEN) tmuxRaw(socket, ['send-keys', '-t', '=demo__wrk-beta:', '-l', line + '\n']);
    await until(() => screen('wrk-beta').includes('2. Edit prompt and retry'));

    expect(hook('wrk-beta', '{"message":"Claude needs your permission to use Bash","notification_type":"permission_prompt"}', {}, ['paused'])).toBe('');
    expect(foldActivity(readFileSync(activityFile('demo', 'wrk-beta'), 'utf8'))?.failure).toBeUndefined();
    expect(notices('mgr')).toBe(2);

    expect(hook('wrk-beta', PAUSED_NOTE, {}, ['paused'])).toBe('');
    const failure = foldActivity(readFileSync(activityFile('demo', 'wrk-beta'), 'utf8'))?.failure;
    expect(failure?.error).toBe('session_paused');
    expect(failure?.detail).toMatch(/^Fable 5\.2's safeguards flagged this message\./); // the stand-in prints each typed line twice
    await until(() => notices('mgr') === 4);
    expect(screen('mgr')).toContain(`${NOTICE_MARK} agent wrk-beta (role wrk-beta) stopped on an API error: session_paused — "Fable 5.2's safeguards flagged this message.`);
    expect(screen('mgr')).toContain('paused at a dialog');
  });

  it('never fails and never prints, whatever it is given', () => {
    expect(hook('wrk-alpha', 'garbage')).toBe('');
    expect(hook('no-such-role', FLAGGED)).toBe('');
    expect(hook('wrk-alpha', FLAGGED, { WRK_FILE: `${dir}/no-such.yaml`, SOLWRK_ACTIVITY_FILE: `${dir}/no/dir/x.jsonl` })).toBe('');
    expect(hook('wrk-alpha', FLAGGED, { WRK_FILE: '', SOLWRK_ACTIVITY_FILE: '' })).toBe('');
  });

  it('skips a manager that is not running', async () => {
    expect(wrk(['down', file, 'mgr']).code).toBe(0);
    expect(hook('wrk-alpha', FLAGGED)).toBe('');
    expect(foldActivity(readFileSync(activityFile('demo', 'wrk-alpha'), 'utf8'))?.failure).toMatchObject({ error: 'invalid_request', told: false });
    const alone = await view('wrk-alpha');
    expect(alone.failure).toMatch(/^stopped on an API error \(invalid_request\).*No manager was told: send it a new prompt, restart it, or leave it\.$/);
    expect(alone.attention).toBeNull();
  });
});
