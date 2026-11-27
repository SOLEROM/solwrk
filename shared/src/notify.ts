// Notifications: which changes between two snapshots are worth telling the user about while
// the cockpit tab is in the background, and what is then said. Pure, and free of Node code:
// the frontend imports it.
import type { Snapshot } from './protocol.js';

/** `needs`: a role began to wait for the user. `exited`: a role that was running ended by itself. */
export type NoticeKind = 'needs' | 'exited';

export interface Notice {
  kind: NoticeKind;
  workload: string;
  role: string;
  terminalId: string;
  /** For `needs`: the question the role waits on. */
  question: string | null;
  /** For `exited`: the exit status, when tmux reported one. */
  exitStatus: number | null;
}

/**
 * The roles that changed from `before` to `after` in a way worth a notification:
 *
 * - a role that is up and was not waiting now waits for the user (`attention` is set);
 * - a role that was up is now `exited`.
 *
 * Only changes count. `before` is null at page load, and a role that `before` does not hold
 * (a workload that was just added) is taken as it is. A role stopped with `wrk down` (the
 * cockpit's "Stop role…") is `missing` afterwards, not `exited`, so it is not reported; a
 * restart keeps the role `up`.
 */
export function transitions(before: Snapshot | null, after: Snapshot): Notice[] {
  if (before === null) return [];
  const was = new Map(before.workloads.flatMap((w) => w.roles.map((r) => [`${w.id}\n${r.id}`, r] as const)));
  const out: Notice[] = [];
  for (const workload of after.workloads) {
    for (const role of workload.roles) {
      const old = was.get(`${workload.id}\n${role.id}`);
      if (!old) continue;
      const base = { workload: workload.id, role: role.id, terminalId: role.terminalId };
      if (old.runtime === 'up' && role.runtime === 'exited') out.push({ ...base, kind: 'exited', question: null, exitStatus: role.exitStatus });
      else if (role.runtime === 'up' && role.attention !== null && old.attention === null) out.push({ ...base, kind: 'needs', question: role.attention, exitStatus: null });
    }
  }
  return out;
}

/** The words of a browser notification. One `tag` per role: a newer one takes the place of the older. */
export function noticeText(notice: Notice): { title: string; body: string; tag: string } {
  const tag = `solwrk:${notice.terminalId}`;
  if (notice.kind === 'needs') return { title: `${notice.role} needs you · ${notice.workload}`, body: notice.question ?? '', tag };
  const status = notice.exitStatus === null ? '' : ` (status ${notice.exitStatus})`;
  return { title: `${notice.role} exited${status} · ${notice.workload}`, body: 'The session is kept: its last screen can still be read.', tag };
}

const MARK = /^\(\d+\) /;
/** The tab title with the count of unseen notices before it: `(2) solWrk cockpit`. A count of 0 takes the mark off. */
export function titleMark(title: string, count: number): string {
  const plain = title.replace(MARK, '');
  return count > 0 ? `(${count}) ${plain}` : plain;
}

/**
 * Whether this browser can show a notification here. `insecure`: the page is not a secure
 * context (a `--public` plain-HTTP address), where browsers refuse the Notification API.
 * `ask`: the permission was neither given nor refused yet.
 */
export type BrowserNotice = 'granted' | 'ask' | 'denied' | 'insecure' | 'unsupported';

export function browserNotice(env: { secure: boolean; api: boolean; permission: string | null }): BrowserNotice {
  if (!env.secure) return 'insecure';
  if (!env.api) return 'unsupported';
  if (env.permission === 'granted') return 'granted';
  return env.permission === 'denied' ? 'denied' : 'ask';
}

const WHY_TITLE_ONLY: Record<Exclude<BrowserNotice, 'granted'>, string> = {
  insecure: 'Browser notifications are not available on this address: it is plain HTTP, and browsers allow them only on https or on 127.0.0.1 / localhost.',
  unsupported: 'This browser does not have browser notifications.',
  denied: 'Browser notifications are blocked for this address in the browser. Allow them in the site settings (the icon left of the address), then turn this off and on.',
  ask: 'The browser has not been asked for the permission to show notifications. Turn this off and on to be asked.',
};
const WHEN = 'when a role starts to need you or exits while this tab is in the background';

/** The switch in the top bar: its text, its tooltip, and whether it is drawn as a warning. */
export function notifySwitch(on: boolean, browser: BrowserNotice): { text: string; title: string; warn: boolean } {
  if (!on) {
    const limit = browser === 'insecure' || browser === 'unsupported' ? `\n${WHY_TITLE_ONLY[browser]} Only the tab title will be marked.` : '';
    return { text: 'notify: off', warn: false, title: `Notifications are off. Click to be told ${WHEN}.${limit}` };
  }
  if (browser === 'granted') {
    return { text: 'notify: on', warn: false, title: `A browser notification and a count in the tab title ${WHEN}. No sound. Click to turn off.` };
  }
  return { text: 'notify: title only', warn: true, title: `Only a count in the tab title ${WHEN}.\n${WHY_TITLE_ONLY[browser]}\nClick to turn off.` };
}
