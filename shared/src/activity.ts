// Hook-based activity: what a Claude role is doing, told by Claude itself.
//
// A workload with `activity_hooks: true` starts each Claude role with a small settings
// object (`claude --settings …`). Its hooks run runner/activity-hook.sh, which appends one
// line per event to <state dir>/activity/<workload>/<role>.jsonl:
//
//   {"ts":1795700725,"e":"prompt"}
//
// A line holds a time and one of the words below, nothing else: the hook never reads the
// prompt or the tool payload, never prints (so nothing enters Claude's context), and always
// exits 0 (so it cannot block a tool or a turn).
//
// Checked on this host with Claude Code 2.1.332 (README, "Checked with real Claude sessions"):
// a peer's SendMessage fires UserPromptSubmit in the woken session, a permission or question
// dialog fires PermissionRequest, and Esc in the middle of a turn fires nothing at all.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, stateDir } from './paths.js';

export type HookEvent = 'start' | 'prompt' | 'tool' | 'ask' | 'stop' | 'idle' | 'end';
export type HookState = 'working' | 'idle' | 'attention' | 'ended';
export interface HookActivity { state: HookState; /** Seconds since the epoch of the last event. */ ts: number }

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
const WORDS: readonly string[] = ['start', 'prompt', 'tool', 'ask', 'stop', 'idle', 'end'];
const HOOK_TIMEOUT_S = 5;
const TAIL_BYTES = 4096;

export const activityDir = (): string => join(stateDir(), 'activity');
export const activityFile = (workload: string, role: string): string => join(activityDir(), workload, `${role}.jsonl`);
export const hookScript = (): string => join(repoRoot(), 'runner', 'activity-hook.sh');
/** The environment variable that tells the hook script where to write. Set by `wrk launch`. */
export const ACTIVITY_ENV = 'SOLWRK_ACTIVITY_FILE';

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** The settings object given to `claude --settings`: hooks only, nothing else is changed. */
export function hookSettings(script = hookScript()): { hooks: Record<string, unknown[]> } {
  const hooks: Record<string, unknown[]> = {};
  for (const { event, word, matcher } of HOOKS) {
    const entry = { hooks: [{ type: 'command', command: `${shellQuote(script)} ${word}`, timeout: HOOK_TIMEOUT_S }] };
    hooks[event] = [matcher ? { matcher, ...entry } : entry];
  }
  return { hooks };
}

/** The line the launcher writes first, so that a fresh file means "hooks are on, nothing happened yet". */
export const activityLine = (word: HookEvent, now = Date.now()): string => `${JSON.stringify({ ts: Math.floor(now / 1000), e: word })}\n`;

/**
 * Fold event lines into the state they leave. Lines that are not events are skipped.
 * Returns null when no event is found.
 */
export function foldActivity(text: string): HookActivity | null {
  let state: HookState | null = null;
  let ts = 0;
  for (const line of text.split('\n')) {
    let row: { ts?: unknown; e?: unknown };
    try {
      row = JSON.parse(line) as typeof row;
    } catch {
      continue; // an empty line, or the first line of a tail that starts mid-line
    }
    if (row === null || typeof row !== 'object' || typeof row.e !== 'string' || !WORDS.includes(row.e)) continue;
    if (typeof row.ts === 'number' && Number.isFinite(row.ts)) ts = row.ts;
    state = next(state, row.e as HookEvent);
  }
  return state === null ? null : { state, ts };
}

function next(state: HookState | null, word: HookEvent): HookState {
  switch (word) {
    case 'prompt': return 'working';
    case 'ask': return 'attention';
    case 'start': case 'stop': case 'idle': return 'idle';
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
