// A turn that an API error ended: what Claude's StopFailure hook says about it, and the one
// line that tells the manager. Pure text; runner/src/failed.ts does the writing and typing.
//
// The hook's input, as Claude Code 2.1.332 sends it for a request the model's safeguards
// flagged:
//
//   {"hook_event_name":"StopFailure","error":"invalid_request",
//    "last_assistant_message":"API Error: Fable 5.2's safeguards flagged this message (…). …"}
//
// `error` is one of Claude's error types (rate_limit, overloaded, authentication_failed,
// billing_error, invalid_request, model_not_found, server_error, max_output_tokens, unknown,
// …); `error_details` and `last_assistant_message` are optional.

export interface StopFailure { error: string; detail: string }

// A session that Claude pauses does not end its turn: it shows a dialog and waits.
//
//   Session paused
//   Fable 5.2's safeguards flagged this message. Our intentionally broad safeguards …
//   Details: `[cyber]`
//   ❯ 1. Switch to Opus 4.8
//     2. Edit prompt and retry with Fable 5.2
//
// The only signal is a Notification hook with this message; the reason is on the screen.
export const PAUSED_MESSAGE = 'Session paused';
/** The error type solWrk gives a paused session. Claude has no type for it. */
export const PAUSED_ERROR = 'session_paused';

/** The role id of the manager: the role every built-in prompt names as the task authority (`{{mgr}}`). */
export const MANAGER_ROLE = 'mgr';
const DETAIL_MAX = 240;
const ERROR_TYPE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * One line of plain text, at most `max` characters. The text comes from an API answer and is
 * typed into a terminal, so control characters go, and so does everything from the first
 * line break on that would not fit.
 */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** Read the input of a StopFailure hook. Anything unreadable is the error `unknown` with no text. */
export function parseStopFailure(input: string): StopFailure {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(input);
  } catch {
    /* not JSON: unknown */
  }
  if (parsed === null || typeof parsed !== 'object') return { error: 'unknown', detail: '' };
  const row = parsed as { error?: unknown; error_details?: unknown; last_assistant_message?: unknown };
  const error = typeof row.error === 'string' && ERROR_TYPE.test(row.error) ? row.error : 'unknown';
  const text = [row.last_assistant_message, row.error_details].find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? '';
  return { error, detail: oneLine(text.replace(/^\s*API Error:\s*/i, ''), DETAIL_MAX) };
}

/** True for the input of the Notification hook that says the session was paused. */
export function isPauseNotification(input: string): boolean {
  try {
    const row = JSON.parse(input) as { message?: unknown } | null;
    return row !== null && typeof row === 'object' && typeof row.message === 'string' && row.message.trim() === PAUSED_MESSAGE;
  } catch {
    return false;
  }
}

/**
 * The failure of a paused session, with the reason read from what its terminal shows: the
 * lines between the last "Session paused" and the menu. A screen that does not show the
 * dialog (any more) still gives the failure, without a reason.
 */
export function pausedFailure(screen: string): StopFailure {
  const lines = screen.split('\n').map((l) => l.replace(/^[\s│|]*/, '').trimEnd());
  const at = lines.lastIndexOf(PAUSED_MESSAGE);
  if (at < 0) return { error: PAUSED_ERROR, detail: '' };
  const rest = lines.slice(at + 1);
  const menu = rest.findIndex((l) => /^(❯\s*)?\d+\.\s+\S/.test(l));
  return { error: PAUSED_ERROR, detail: oneLine(rest.slice(0, menu < 0 ? 6 : menu).join(' '), DETAIL_MAX) };
}

/** The failure in a few words, as the cockpit shows it beside the role. */
export const failureReason = (error: string, detail: string): string =>
  `stopped on an API error (${error})${detail ? `: ${detail}` : ''}`;

/** Added to the reason once it is known who has the failure in hand. Neither is a question to the user: the role shows no dialog. */
export const MANAGER_TOLD = 'The manager was told and decides.';
export const NOBODY_TOLD = 'No manager was told: send it a new prompt, restart it, or leave it.';

/**
 * The role that is told when `roleId` fails: the manager, which hands out the work. A
 * manager that fails itself has nobody above it but you; the cockpit marks it.
 */
export const failureTarget = (roleId: string, roleIds: readonly string[]): string | null =>
  roleId !== MANAGER_ROLE && roleIds.includes(MANAGER_ROLE) ? MANAGER_ROLE : null;

/** The line typed into the manager's terminal. It begins with a fixed mark, so a prompt can name it. */
export const NOTICE_MARK = '[wrk failure]';
export function failureNotice(who: { name: string; role: string }, failure: StopFailure): string {
  const next = failure.error === PAUSED_ERROR
    ? `Its session is paused at a dialog and it will not reply. Decide: \`wrk restart ${who.role}\` and send it a task (a changed one, if the task was the cause), or skip the task and record why.`
    : `Its turn ended and it will not reply. Decide: send the task again, \`wrk restart ${who.role}\` and send it again, or skip the task and record why.`;
  return oneLine(
    `${NOTICE_MARK} agent ${who.name} (role ${who.role}) stopped on an API error: ${failure.error}${failure.detail ? ` — "${failure.detail}"` : ''}. ${next}`,
    700,
  );
}
