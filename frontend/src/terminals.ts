// Terminal sessions live outside React: one xterm.js instance and one WebSocket per open
// panel, kept in a map so that moving a panel around the dock never recreates them.
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import { findLabel, findQuery, FIND_MAX, type FindStep } from '../../shared/src/find.js';
import { isClick, openableUrl, screenText } from '../../shared/src/links.js';
import { isAfterMiddleClick, osc52Text } from '../../shared/src/osc52.js';
import type { FindResult, Runtime, TermServerMsg } from '../../shared/src/protocol.js';
import { exitedNote } from '../../shared/src/runstate.js';
import { api, openSocket } from './api.js';
import { copyText } from './clipboard.js';
import { askLifecycle, roleByTerminal, store, toast } from './store.js';

const THEME = {
  background: '#0b0e13', foreground: '#c9d1d9', cursor: '#79c0ff', selectionBackground: '#264f78',
  black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922', blue: '#58a6ff',
  magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4', brightBlack: '#6e7681', brightRed: '#ffa198',
  brightGreen: '#56d364', brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd', brightWhite: '#f0f6fc',
};

type Link = 'idle' | 'connecting' | 'attached' | 'detached';

export class TermSession {
  readonly element = document.createElement('div');
  private readonly host = document.createElement('div');
  private readonly overlay = document.createElement('div');
  /** The line below the terminal of a program that exited. It takes its own room: the last screen stays whole. */
  private readonly strip = document.createElement('div');
  /** The find bar, below the terminal. It takes its own room too. tmux holds the history, so tmux searches. */
  private readonly findBar = document.createElement('div');
  private readonly findInput = document.createElement('input');
  private readonly findNote = document.createElement('span');
  /** The text of the search tmux runs now; another text starts a new search. */
  private findText = '';
  private findBusy = false;
  private readonly term = new Terminal({
    fontFamily: '"JetBrains Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
    fontSize: store.getState().ui.terminal_font_size, scrollback: store.getState().ui.terminal_scrollback,
    theme: THEME, cursorBlink: true, allowProposedApi: true,
  });
  private readonly fit = new FitAddon();
  private ws: WebSocket | null = null;
  private link: Link = 'idle';
  private retry = 0;
  private retryTimer = 0;
  private fitTimer = 0;
  /** Where the mouse button last went down, to tell a click on a link from a drag over it. */
  private down: { x: number; y: number } | null = null;
  /** When the middle button was last pressed or released here; see `isAfterMiddleClick`. */
  private middleAt: number | null = null;
  private disposed = false;
  private readonly unsubscribe: () => void;
  private readonly observer: ResizeObserver;

  private readonly titleLabel = document.createElement('div');
  private styleKey = '';

  constructor(readonly id: string) {
    this.element.className = 'term-panel';
    this.element.dataset.testid = id; // the terminal id (`term:<workload>/<role>`), for the browser tests
    this.host.className = 'term-host';
    this.overlay.className = 'term-overlay';
    this.titleLabel.className = 'term-title';
    this.strip.className = 'term-strip';
    this.strip.dataset.testid = 'exited-strip';
    this.strip.hidden = true;
    this.buildFindBar();
    this.element.append(this.host, this.findBar, this.strip, this.overlay, this.titleLabel);
    this.term.loadAddon(this.fit);
    this.term.loadAddon(new WebLinksAddon((event, uri) => this.openLink(event, uri)));
    this.term.open(this.host);
    // The cockpit's shortcuts (Ctrl+Shift+F opens the find bar, and the others) are taken in
    // keys.ts before a key press gets here; what arrives is the terminal's.
    // In the capture phase: xterm stops a Shift press from going further up.
    this.host.addEventListener('mousedown', (e) => {
      this.down = { x: e.clientX, y: e.clientY };
      if (e.button === 1) this.middleAt = performance.now();
    }, true);
    this.host.addEventListener('mouseup', (e) => { if (e.button === 1) this.middleAt = performance.now(); }, true);
    // tmux has the mouse. A plain drag (or a double or triple click) selects in tmux, which
    // sends the text in a clipboard sequence (OSC 52) when the button is released. Only tmux
    // can send one (`set-clipboard external`), not the program in the pane.
    this.term.parser.registerOscHandler(52, (data) => {
      const text = osc52Text(data);
      if (text !== null) this.copy(text);
      return true; // handled, also when refused: nothing else may act on it
    });
    // With Shift held xterm selects by itself. The event comes when the button is released,
    // with the finished selection: put it on the clipboard right away.
    this.term.onSelectionChange(() => {
      const text = this.term.getSelection();
      if (text) this.copy(text); // empty: the selection was cleared
    });
    // A middle click pastes in tmux (its last selection). On Linux the browser may paste the X
    // selection at the same click: that second paste is dropped here, before xterm sees it.
    this.host.addEventListener('paste', (e) => {
      if (!isAfterMiddleClick(this.middleAt, performance.now())) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    this.term.onData((d) => this.send({ t: 'i', d }));
    this.term.onResize(({ cols, rows }) => this.send({ t: 'r', c: cols, r: rows }));
    this.observer = new ResizeObserver(() => {
      window.clearTimeout(this.fitTimer);
      this.fitTimer = window.setTimeout(() => this.refit(), 30); // debounce: tmux resizes for every client
    });
    this.observer.observe(this.host);
    this.unsubscribe = store.subscribe(() => this.sync());
    this.sync();
  }

  focus(): void {
    if (this.findBar.hidden) this.term.focus();
    else this.findInput.focus(); // while the bar is open tmux is in its copy mode: keys belong to the bar
  }

  /** Show the find bar and put the cursor in it. */
  openFind(): void {
    if (this.findBar.hidden) {
      this.findBar.hidden = false;
      this.refit(); // the bar took rows
    }
    this.findInput.focus();
    this.findInput.select();
  }

  private closeFind(): void {
    if (this.findBar.hidden) return;
    this.findBar.hidden = true;
    this.findText = '';
    this.note('');
    this.refit();
    this.term.focus();
    // Back to the live screen. If the session is gone there is nothing to leave.
    void api.post<FindResult>('/api/terminals/find', { terminalId: this.id, step: 'close' }).catch(() => undefined);
  }

  private note(text: string, bad = false): void {
    this.findNote.textContent = text;
    this.findNote.classList.toggle('bad', bad);
  }

  /** Search, or go on to the next match. `older` is up the history, `newer` is down. */
  private find(direction: 'older' | 'newer'): void {
    const query = findQuery(this.findInput.value);
    if (query === null || this.findBusy) return;
    const step: FindStep = query === this.findText ? direction : 'first';
    this.findBusy = true;
    api.post<FindResult>('/api/terminals/find', { terminalId: this.id, step, query }).then(
      (result) => {
        this.findText = query;
        // A step answers without a count: the one of the search stays.
        if (step === 'first' || result.count !== null || !result.found) this.note(findLabel(result.found, result.count), !result.found);
      },
      (err: Error) => this.note(err.message, true),
    ).finally(() => { this.findBusy = false; });
  }

  private buildFindBar(): void {
    this.findBar.className = 'term-find';
    this.findBar.hidden = true;
    this.findInput.type = 'text';
    this.findInput.maxLength = FIND_MAX;
    this.findInput.spellcheck = false;
    this.findInput.placeholder = 'Find in history';
    this.findInput.setAttribute('aria-label', 'Find in the history of this terminal');
    this.findInput.title = 'tmux searches the whole history of this terminal and scrolls to the match.\nCapital letters in the text make the search case-sensitive.';
    this.findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.find(e.shiftKey ? 'newer' : 'older');
      else if (e.key === 'Escape') this.closeFind();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.findNote.className = 'note';
    this.findNote.setAttribute('role', 'status');
    const button = (label: string, title: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.onclick = run;
      return b;
    };
    this.findBar.append(
      this.findInput,
      button('↑', 'Previous match, older (Enter)', () => this.find('older')),
      button('↓', 'Next match, newer (Shift+Enter)', () => this.find('newer')),
      this.findNote,
      button('×', 'Close and go back to the live screen (Esc)', () => this.closeFind()),
    );
  }

  /** What the terminal shows now, as text. */
  screen(): string {
    const buffer = this.term.buffer.active;
    return screenText(Array.from({ length: this.term.rows }, (_, i) => {
      const line = buffer.getLine(buffer.viewportY + i);
      // Not trimmed here: a wrapped row is full to its last column, and the blanks of a row that is not are dropped later.
      return { text: line?.translateToString(false) ?? '', wrapped: line?.isWrapped ?? false };
    }));
  }

  dispose(): void {
    this.closeFind(); // the pane must not stay in tmux's copy mode behind a closed panel
    this.disposed = true;
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.fitTimer);
    this.unsubscribe();
    this.observer.disconnect();
    this.ws?.close(); // a detach: the tmux session keeps running
    this.term.dispose();
    this.element.remove();
  }

  /**
   * A click on a link. xterm reports the release of any button over a link, also at the end of
   * a drag and also while tmux has the mouse; only a plain left click opens it, and only an
   * http(s) address: the text of a terminal is untrusted.
   */
  private openLink(event: MouseEvent, uri: string): void {
    if (event.button !== 0 || event.shiftKey || !isClick(this.down, { x: event.clientX, y: event.clientY })) return;
    const url = openableUrl(uri);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }

  private copy(text: string): void {
    void copyText(text).then((copied) => toast(copied
      ? `Copied ${text.length} character${text.length === 1 ? '' : 's'}`
      : 'The browser did not allow the copy. Select with Shift held, right-click the selection and choose Copy.', !copied));
  }

  private runtime(): Runtime {
    const role = roleByTerminal(this.id);
    if (role) return role.role.runtime;
    const other = store.getState().snapshot?.others.find((o) => o.terminalId === this.id);
    return other ? other.runtime : 'missing';
  }

  private refit(): void {
    if (this.disposed || this.host.clientWidth < 20 || this.host.clientHeight < 20) return;
    try {
      this.fit.fit();
    } catch {
      /* not laid out yet */
    }
  }

  private send(msg: object): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private applyRoleStyle(): void {
    const info = roleByTerminal(this.id);
    if (!info) return;
    const r = info.role;
    const key = `${r.titleSide}|${r.titleColor ?? ''}|${r.borderColor ?? ''}|${r.borderWidth ?? ''}|${r.bgcolor ?? ''}|${r.name}`;
    if (this.styleKey === key) return;
    this.styleKey = key;
    // title label with optional bgcolor dot
    this.titleLabel.replaceChildren();
    if (r.bgcolor) {
      const dot = document.createElement('span');
      dot.className = 'color-dot';
      dot.style.background = r.bgcolor;
      this.titleLabel.append(dot);
    }
    this.titleLabel.append(r.name);
    this.titleLabel.style.left = r.titleSide === 'left' ? '10px' : '';
    this.titleLabel.style.right = r.titleSide === 'left' ? 'auto' : '';
    if (r.titleColor) this.titleLabel.style.color = r.titleColor;
    else this.titleLabel.style.color = '';
    // border
    if (r.borderColor) this.element.style.borderColor = r.borderColor;
    else this.element.style.borderColor = '';
    if (r.borderWidth !== null) this.element.style.borderWidth = `${r.borderWidth}px`;
    else this.element.style.borderWidth = '';
    if (r.borderColor || r.borderWidth !== null) this.element.style.borderStyle = 'solid';
    else this.element.style.borderStyle = '';
    // background
    if (r.bgcolor) {
      this.element.style.background = r.bgcolor;
      this.term.options.theme = { ...THEME, background: r.bgcolor };
    } else {
      this.element.style.background = '';
      this.term.options.theme = THEME;
    }
  }

  /** Bring the connection and the overlay in line with what the registry reports. */
  private sync(): void {
    if (this.disposed) return;
    const runtime = this.runtime();
    if (runtime !== 'missing' && this.link === 'idle') this.connect();
    this.applyRoleStyle();
    this.paint(runtime);
  }

  private connect(): void {
    if (this.disposed) return;
    this.refit();
    this.link = 'connecting';
    const ws = openSocket(`/ws/term?id=${encodeURIComponent(this.id)}&cols=${this.term.cols}&rows=${this.term.rows}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    let ended = false;
    ws.onopen = () => {
      this.link = 'attached';
      this.retry = 0;
      this.term.reset(); // tmux redraws the live screen on attach, so nothing is replayed
      this.send({ t: 'r', c: this.term.cols, r: this.term.rows });
      this.paint(this.runtime());
    };
    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) this.term.write(new Uint8Array(event.data));
      else if ((JSON.parse(String(event.data)) as TermServerMsg).t !== undefined) ended = true;
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.disposed) return;
      if (ended) {
        this.link = 'idle'; // the session ended or is not running; wait for the registry
      } else {
        this.link = 'detached';
        const wait = [1000, 2000, 5000][Math.min(this.retry++, 2)];
        this.retryTimer = window.setTimeout(() => {
          this.link = 'idle';
          this.sync();
        }, wait);
      }
      this.paint(this.runtime());
    };
  }

  /** The way to what the role printed before: its output log, kept because the workload has `output_log` on. */
  private logButton(workload: string, role: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.textContent = 'Open output log';
    b.title = 'What this role printed, kept in the state folder (output_log in the workload file). Read-only.';
    b.onclick = () => logAsked(workload, role, this.id);
    return b;
  }

  private paint(runtime: Runtime): void {
    const info = roleByTerminal(this.id);
    const key = `${runtime}|${this.link}|${info?.role.exitStatus ?? ''}|${info?.role.hasLog ? 'log' : ''}`;
    if (this.overlay.dataset.key === key) return;
    this.overlay.dataset.key = key;
    this.overlay.replaceChildren();
    this.overlay.className = 'term-overlay';
    this.strip.replaceChildren();
    const button = (label: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = run;
      return b;
    };
    const text = (cls: string, value: string): HTMLDivElement => {
      const d = document.createElement('div');
      d.className = cls;
      d.textContent = value;
      return d;
    };
    if (runtime === 'missing') {
      this.overlay.classList.add('full');
      this.overlay.append(text('big', 'not running'));
      this.overlay.append(text('dim', info
        ? 'Opening this panel started nothing. The role runs only when you start it.'
        : 'This terminal is gone. Closing the panel is safe.'));
      if (info) {
        const buttons = document.createElement('div');
        buttons.className = 'buttons';
        const hide = button('Hide panel', () => hideAsked(this.id));
        hide.title = 'Take this panel out of the layout. The role stays marked as hidden in the tree; a click there puts the panel back here.';
        const start = button('Start role…', () => askLifecycle('up', info.workload.id, [info.role.id], info.role.id));
        start.className = 'primary';
        buttons.append(start, hide);
        if (info.role.hasLog) buttons.append(this.logButton(info.workload.id, info.role.id));
        this.overlay.append(buttons);
      }
    } else if (runtime === 'exited') {
      const note = exitedNote(info?.role.exitStatus);
      const head = document.createElement('b');
      head.textContent = note.head;
      const line = text('', note.rest);
      line.prepend(head);
      this.strip.append(line);
      if (info) this.strip.append(button('Restart role…', () => askLifecycle('restart', info.workload.id, [info.role.id], info.role.id)));
      if (info?.role.hasLog) this.strip.append(this.logButton(info.workload.id, info.role.id));
    } else if (this.link === 'detached' || this.link === 'connecting') {
      this.overlay.classList.add('bar');
      this.overlay.append(text('', this.link === 'connecting' ? 'attaching…' : 'connection lost — the terminal keeps running in tmux; reattaching…'));
    }
    if (this.strip.hidden !== (runtime !== 'exited')) {
      this.strip.hidden = runtime !== 'exited';
      this.refit(); // the strip took or gave back rows: tell tmux now, so that no row sits behind it
    }
  }
}

/** Set by the dock: the "Hide panel" button of a role that is not running. */
let hideAsked: (id: string) => void = () => undefined;
export const whenHideAsked = (fn: typeof hideAsked): void => { hideAsked = fn; };

/** Set by the dock: the "Open output log" button of a role that is not running or has exited. */
let logAsked: (workload: string, role: string, beside: string) => void = () => undefined;
export const whenLogAsked = (fn: typeof logAsked): void => { logAsked = fn; };

const sessions = new Map<string, TermSession>();
const pendingDispose = new Map<string, number>();

/** The session for a terminal id, created on first use. */
export function acquire(id: string): TermSession {
  window.clearTimeout(pendingDispose.get(id));
  pendingDispose.delete(id);
  let session = sessions.get(id);
  if (!session) {
    session = new TermSession(id);
    sessions.set(id, session);
  }
  return session;
}

/** The screen of an open terminal as text; null when the terminal has no panel. */
export function screenOf(id: string): string | null {
  return sessions.get(id)?.screen() ?? null;
}

/** Open the find bar of an open terminal. */
export function findIn(id: string): void {
  sessions.get(id)?.openFind();
}

/** Called when a panel goes away. Delayed, so a layout switch that re-adds it keeps the session. */
export function release(id: string): void {
  window.clearTimeout(pendingDispose.get(id));
  pendingDispose.set(id, window.setTimeout(() => {
    pendingDispose.delete(id);
    sessions.get(id)?.dispose();
    sessions.delete(id);
  }, 400));
}
