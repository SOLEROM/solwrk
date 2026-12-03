// Hook-based activity: what a Claude role is doing, told by Claude itself.
//
// A workload with `activity_hooks: true` starts each Claude role with a small settings
// object (`claude --settings …`). Its hooks run runner/activity-hook.sh, which appends one
// line per event to <state dir>/activity/<workload>/<role>.jsonl:
//
//   {"ts":1795700725,"e":"prompt","i":"<role instance>"}
//
// A line holds a time, one of the words below and the role instance (`WRK_INSTANCE`: one
// start of the role's process), nothing else: the hook never reads the
// prompt or the tool payload, never prints (so nothing enters Claude's context), and always
// exits 0 (so it cannot block a tool or a turn).
//
// Checked on this host with Claude Code 2.1.332 (README, "Checked with real Claude sessions"):
// a peer's SendMessage fires UserPromptSubmit in the woken session, a permission or question
// dialog fires PermissionRequest, and Esc in the middle of a turn fires nothing at all.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { binDir, repoRoot, stateDir } from './paths.js';

export type HookEvent = 'start' | 'prompt' | 'tool' | 'ask' | 'stop' | 'idle' | 'end' | 'fail';
export type HookState = 'working' | 'idle' | 'attention' | 'ended';
/** A turn that an API error ended: Claude's error type, and the first words of the error text. */
export interface HookFailure {
  error: string;
  detail: string;
  /** Seconds since the epoch. */
  ts: number;
  /** Whether the manager was told: true, false (nobody could be told), or absent while `wrk role-failed` is still at it. */
  told?: boolean;
}
export interface HookActivity {
  state: HookState;
  /** Seconds since the epoch of the last event. */
  ts: number;
  /** Set from the turn an API error ended until the role's next turn starts. */
  failure?: HookFailure;
}

/** Claude hook event → the word the hook writes. `matcher` narrows an event that has kinds. */
const HOOKS: { event: string; word: HookEvent; matcher?: string }[] = [
  { event: 'UserPromptSubmit', word: 'prompt' }, // typed by you, sent by a peer, or a turn Claude starts itself
  { event: 'PreToolUse', word: 'tool' },
  { event: 'PostToolUse', word: 'tool' },
  { event: 'PostToolUseFailure', word: 'tool' },
  { event: 'PermissionRequest', word: 'ask' }, // a permission, a plan approval, a question with choices
  { event: 'Elicitation', word: 'ask' },
  { event: 'ElicitationResult', word: 'tool' },
  { event: 'Stop', word: 'stop' },
  { event: 'StopFailure', word: 'stop' },
  { event: 'Notification', word: 'idle', matcher: 'idle_prompt' },
  { event: 'SessionEnd', word: 'end' },
];
const WORDS: readonly string[] = ['start', 'prompt', 'tool', 'ask', 'stop', 'idle', 'end', 'fail'];
const HOOK_TIMEOUT_S = 5;
/**
 * The event of a turn that an API error ended (a rate limit, a refused request, a server
 * error). Besides the activity word it runs `wrk role-failed`, which reads the error from
 * the hook's input, writes a `fail` line and tells the manager (runner/src/failed.ts).
 * Checked with Claude Code 2.1.332: a request that the model's safeguards flag ends the
 * turn with this event, `error` "invalid_request".
 */
const FAILURE_EVENT = 'StopFailure';
export const FAILURE_COMMAND = 'role-failed';
/**
 * The same for a session Claude PAUSES instead of ending the turn. Checked with 2.1.332: in
 * an interactive session a request the model's safeguards flag opens the dialog "Session
 * paused" (switch the model, or edit the prompt) and fires no StopFailure, only, some
 * seconds later, the Notification `permission_prompt` with the message "Session paused".
 * `wrk role-failed paused` takes that one notification and leaves every other alone.
 */
const PAUSE_NOTIFICATION = 'permission_prompt';
export const PAUSED_ARG = 'paused';
/**
 * The session of a role ended (`SessionEnd`). On a fenced board the runner then looks, a
 * moment later, whether the role's process is gone while it held a task
 * (`wrk role-failed ended` starts that pass; runner/src/failed.ts).
 */
const END_EVENT = 'SessionEnd';
export const ENDED_ARG = 'ended';
export const FAILURE_TIMEOUT_S = 30; // a Node start, and one line typed into the manager's pane
const TAIL_BYTES = 4096;

export const activityDir = (): string => join(stateDir(), 'activity');
export const activityFile = (workload: string, role: string): string => join(activityDir(), workload, `${role}.jsonl`);
export const hookScript = (): string => join(repoRoot(), 'runner', 'activity-hook.sh');
/** The environment variable that tells the hook script where to write. Set by `wrk launch`. */
export const ACTIVITY_ENV = 'SOLWRK_ACTIVITY_FILE';

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** The settings object given to `claude --settings`: hooks only, nothing else is changed. */
export function hookSettings(script = hookScript(), wrk = join(binDir(), 'wrk')): { hooks: Record<string, unknown[]> } {
  const hooks: Record<string, unknown[]> = {};
  for (const { event, word, matcher } of HOOKS) {
    const commands = [{ type: 'command', command: `${shellQuote(script)} ${word}`, timeout: HOOK_TIMEOUT_S }];
    if (event === FAILURE_EVENT) commands.push({ type: 'command', command: `${shellQuote(wrk)} ${FAILURE_COMMAND}`, timeout: FAILURE_TIMEOUT_S });
    if (event === END_EVENT) commands.push({ type: 'command', command: `${shellQuote(wrk)} ${FAILURE_COMMAND} ${ENDED_ARG}`, timeout: HOOK_TIMEOUT_S });
    hooks[event] = [matcher ? { matcher, hooks: commands } : { hooks: commands }];
  }
  const paused = { type: 'command', command: `${shellQuote(wrk)} ${FAILURE_COMMAND} ${PAUSED_ARG}`, timeout: FAILURE_TIMEOUT_S };
  hooks.Notification = [...(hooks.Notification ?? []), { matcher: PAUSE_NOTIFICATION, hooks: [paused] }];
  return { hooks };
}

/** The line the launcher writes first, so that a fresh file means "hooks are on, nothing happened yet". */
export const activityLine = (word: HookEvent, now = Date.now(), instance?: string): string => `${JSON.stringify({ ts: Math.floor(now / 1000), e: word, ...(instance ? { i: instance } : {}) })}\n`;

/**
 * The line `wrk role-failed` writes: the `fail` word with the error type and the error text.
 * It writes the line twice: at once, without `told`, and again when it knows whether the
 * manager was told. The later line takes the place of the earlier one.
 */
export const failureLine = (error: string, detail: string, now = Date.now(), told?: boolean): string =>
  `${JSON.stringify({ ts: Math.floor(now / 1000), e: 'fail', error, detail, ...(told === undefined ? {} : { told }) })}\n`;

/**
 * Fold event lines into the state they leave. Lines that are not events are skipped.
 * Returns null when no event is found.
 */
export function foldActivity(text: string): HookActivity | null {
  let state: HookState | null = null;
  let ts = 0;
  let failure: HookFailure | undefined;
  for (const line of text.split('\n')) {
    let row: { ts?: unknown; e?: unknown; error?: unknown; detail?: unknown; told?: unknown };
    try {
      row = JSON.parse(line) as typeof row;
    } catch {
      continue; // an empty line, or the first line of a tail that starts mid-line
    }
    if (row === null || typeof row !== 'object' || typeof row.e !== 'string' || !WORDS.includes(row.e)) continue;
    // The second line of `wrk role-failed` only says whether the manager was told. When the
    // role's next turn has started meanwhile (the manager was quick), it says nothing any more.
    if (row.e === 'fail' && typeof row.told === 'boolean' && !failure) continue;
    if (typeof row.ts === 'number' && Number.isFinite(row.ts)) ts = row.ts;
    state = next(state, row.e as HookEvent);
    // The failure stays through the `stop` of the same turn (the two hooks of the event run
    // side by side, in no order) and ends when the role is started or starts its next turn.
    if (row.e === 'fail') failure = { error: typeof row.error === 'string' ? row.error : 'unknown', detail: typeof row.detail === 'string' ? row.detail : '', ts, ...(typeof row.told === 'boolean' ? { told: row.told } : {}) };
    else if (row.e === 'prompt' || row.e === 'start') failure = undefined;
  }
  return state === null ? null : { state, ts, ...(failure ? { failure } : {}) };
}

function next(state: HookState | null, word: HookEvent): HookState {
  switch (word) {
    case 'prompt': return 'working';
    case 'ask': return 'attention';
    case 'start': case 'stop': case 'idle': case 'fail': return 'idle';
    case 'end': return 'ended';
    // A tool event continues a turn; it does not start one. Every turn starts with a
    // prompt event, so a tool event after a stop is a background agent finishing its
    // work and does not make the role "working" again.
    case 'tool': return state === 'idle' || state === 'ended' ? state : 'working';
  }
}

/** The state a role's activity file leaves, or null if there is no usable file. Reads the end of the file only. */
export function readActivity(file: string): HookActivity | null {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, size - length);
    return foldActivity(buf.toString('utf8'));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
