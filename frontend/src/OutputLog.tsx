// The output log of a role, read back: what the role printed while its workload had
// `output_log: true`, also after `wrk down`. The log is raw terminal output, so it is
// replayed into an xterm.js terminal that takes no input; nothing here reaches tmux.
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useCallback, useEffect, useRef, useState } from 'react';
import { OUTPUT_LOG, sizeText } from '../../shared/src/loglimits.js';
import type { OutputLogView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { askRemoveLog, store, useStore } from './store.js';

const THEME = { background: '#0b0e13', foreground: '#c9d1d9', cursor: '#0b0e13', selectionBackground: '#264f78' };
/**
 * After the log: leave a full-screen program's screen, so that the history can be scrolled, and
 * hide the cursor. `?1047l`, not `?1049l`: that one also puts the cursor back where it was
 * saved, which is the top of the view when nothing saved it, and xterm.js drops the rows
 * below the cursor when the panel gets lower. The newest lines of the log were lost that way.
 */
const AFTER = '\x1b[?1047l\x1b[0m\x1b[?25l';

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const logUrl = (workload: string, role: string): string => `/api/workloads/${encodeURIComponent(workload)}/log/${encodeURIComponent(role)}`;

export function LogPanel({ workload, role }: { workload: string; role: string }): React.ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const [log, setLog] = useState<OutputLogView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const view = useStore((s) => s.snapshot?.workloads.find((w) => w.id === workload)?.roles.find((r) => r.id === role));
  const wanted = useStore((s) => s.snapshot?.workloads.find((w) => w.id === workload)?.outputLog ?? null);
  const logging = view?.logging ?? false;
  const hasLog = view?.hasLog ?? false;
  const runtime = view?.runtime ?? 'missing';

  useEffect(() => {
    if (!host.current) return undefined;
    const t = new Terminal({
      fontFamily: '"JetBrains Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
      fontSize: store.getState().ui.terminal_font_size, scrollback: 100_000, theme: THEME,
      disableStdin: true, cursorBlink: false, cursorInactiveStyle: 'none',
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(host.current);
    const refit = (): void => {
      if (!host.current || host.current.clientWidth < 20 || host.current.clientHeight < 20) return;
      try { fit.fit(); } catch { /* not laid out yet */ }
    };
    refit();
    let timer = 0;
    const observer = new ResizeObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(refit, 80); });
    observer.observe(host.current);
    term.current = t;
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      term.current = null;
      t.dispose();
    };
  }, []);

  const load = useCallback(() => {
    api.get<OutputLogView>(`${logUrl(workload, role)}${more ? `?bytes=${OUTPUT_LOG.readMax}` : ''}`).then(
      (next) => { setLog(next); setError(null); },
      (e: Error) => setError(e.message),
    );
  }, [workload, role, more]);
  // Read again when the role starts, stops or is restarted, and when its log appears or goes.
  useEffect(load, [load, runtime, hasLog, logging, view?.startedAt]);

  useEffect(() => {
    const t = term.current;
    if (!t || !log) return;
    t.reset();
    if (log.exists) t.write(bytesOf(log.data), () => t.write(AFTER, () => t.scrollToBottom()));
  }, [log]);

  const empty = log !== null && !log.exists;
  const amount = !log?.exists ? '' : log.truncated ? `newest ${sizeText(log.shown)} of ${sizeText(log.size)}` : sizeText(log.size);
  return (
    <div className="info-panel log-panel">
      <div className="info-head">
        <span className="path">output log · {role}</span>
        <span className="tag">read-only</span>
        {logging
          ? <span className="tag rec" title="Everything this role prints is being written to this log. Reload to see what came since.">being written</span>
          : log?.exists && <span className="tag" title="Nothing is being written to this log now.">not being written</span>}
        {amount && <span className="dim">{amount}{log?.mtime ? ` · last written ${new Date(log.mtime).toLocaleString()}` : ''}</span>}
        <span className="spacer" />
        {log?.truncated && !more && log.size > log.shown && (
          <button type="button" onClick={() => setMore(true)} title={`Read up to ${sizeText(OUTPUT_LOG.readMax)} of the log, the newest part`}>Show more</button>
        )}
        <button type="button" onClick={load} title="Read the log again">Reload</button>
        <button type="button" className="danger" disabled={!log?.exists} onClick={() => askRemoveLog(workload, role, logging, load)}
          title="Delete this role's log from the state folder">Delete log…</button>
      </div>
      {error && <div className="note bad">The log could not be read: {error}</div>}
      {empty && (
        <div className="note">
          {role} has no output log.{' '}
          {logging ? 'It is being logged: reload in a moment.'
            : wanted ? 'This workload has output_log on: the log starts when the role is next started or restarted.'
              : 'Output logs are off for this workload. To keep what its roles print, set output_log: true in the workload file (Config), then start or restart the role.'}
        </div>
      )}
      <div className="log-host" ref={host} hidden={empty} />
    </div>
  );
}
