// Notifications: while the cockpit tab is in the background, a role that starts to need you
// or exits is told by a browser notification and counted in the tab title. What counts as
// such a change, and every text, is in shared/src/notify.ts.
//
// The Notification API exists only in a secure context (https, or 127.0.0.1). On a
// plain-HTTP address (`--public`) the count in the tab title is all there is.
import { create } from 'zustand';
import { browserNotice, noticeText, notifySwitch, titleMark, transitions, type BrowserNotice, type Notice } from '../../shared/src/notify.js';
import { openTerminal, switchWorkload } from './dock.js';
import { toast, useStore } from './store.js';

const KEY = 'solwrk.notify'; // remembered per browser and per address, like the menu width

function savedOn(): boolean {
  try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/** What this browser allows here, read without asking for anything. */
function browserNow(): BrowserNotice {
  const api = typeof Notification !== 'undefined';
  return browserNotice({ secure: window.isSecureContext, api, permission: api ? Notification.permission : null });
}

const useNotify = create<{ on: boolean; browser: BrowserNotice }>(() => ({ on: savedOn(), browser: browserNow() }));

let unseen = 0;
const shown = new Set<Notification>();

/** Not in front of the user: another tab is shown, or another window has the keyboard. */
const inBackground = (): boolean => document.visibilityState === 'hidden' || !document.hasFocus();

function mark(count: number): void {
  unseen = count;
  document.title = titleMark(document.title, count);
}

/** The user is back: nothing is unseen any more. */
function seen(): void {
  if (inBackground()) return;
  for (const one of shown) one.close();
  shown.clear();
  if (unseen > 0) mark(0);
  // The permission may have been changed in the browser's site settings meanwhile.
  const browser = browserNow();
  if (browser !== useNotify.getState().browser) useNotify.setState({ browser });
}

function showPanel(notice: Notice): void {
  window.focus();
  void switchWorkload(notice.workload).then(() => openTerminal(notice.terminalId, notice.role));
}

function popUp(notice: Notice): void {
  const { title, body, tag } = noticeText(notice);
  try {
    const one = new Notification(title, { body, tag, silent: true });
    shown.add(one);
    one.onclick = () => { one.close(); showPanel(notice); };
    one.onclose = () => { shown.delete(one); };
  } catch {
    /* some browsers (Chrome on Android) have the API but not this constructor: the tab title is still marked */
  }
}

function tell(notices: Notice[]): void {
  const { on } = useNotify.getState();
  if (!on || notices.length === 0 || !inBackground()) return;
  mark(unseen + notices.length);
  if (browserNow() === 'granted') notices.forEach(popUp);
}

let started = false;
/** Watch the snapshots from now on. The one found at page load is the starting point, not news. */
export function startNotifications(): void {
  if (started) return;
  started = true;
  useStore.subscribe((state, prev) => {
    if (state.snapshot !== prev.snapshot && state.snapshot) tell(transitions(prev.snapshot, state.snapshot));
  });
  window.addEventListener('focus', seen);
  document.addEventListener('visibilitychange', seen);
}

function remember(on: boolean): void {
  try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* not remembered, still switched */ }
}

/** The switch. Turning it on is the one moment the browser is asked for its permission. */
export async function toggleNotifications(): Promise<void> {
  if (useNotify.getState().on) {
    remember(false);
    useNotify.setState({ on: false });
    for (const one of shown) one.close();
    shown.clear();
    mark(0);
    return;
  }
  remember(true);
  useNotify.setState({ on: true, browser: browserNow() });
  if (browserNow() === 'ask') {
    try {
      await Notification.requestPermission();
    } catch {
      /* the browser did not ask: the state below says what holds now */
    }
    useNotify.setState({ browser: browserNow() });
  }
  const browser = browserNow();
  if (browser === 'granted') toast('Notifications are on: a browser notification and a count in the tab title, while this tab is in the background.');
  else toast(`Notifications are on, but only as a count in the tab title.\n${notifySwitch(true, browser).title.split('\n')[1]}`, true);
}

/** The switch in the top bar. */
export function NotifySwitch(): React.ReactElement {
  const { on, browser } = useNotify();
  const view = notifySwitch(on, browser);
  return (
    <button className={`notify ${on ? 'on' : ''} ${view.warn ? 'warn' : ''}`} aria-pressed={on} title={view.title} onClick={() => void toggleNotifications()}>
      {view.text}
    </button>
  );
}
