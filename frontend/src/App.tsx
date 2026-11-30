import { useEffect, useRef, useState } from 'react';
import { INPUT_HINT, layoutHint } from '../../shared/src/layouthint.js';
import { topBarCounts, workloadCrumb } from '../../shared/src/runstate.js';
import { adoptTokenFromUrl, api, getToken, setToken, whenSignedOut } from './api.js';
import { applyPreset, clearAll, mountDock, presetsOf, restoreInitial } from './dock.js';
import { LayoutActions, LayoutsDialogView, NamedLayoutButtons } from './Layouts.js';
import { NotifySwitch, startNotifications } from './notify.js';
import { AssistPanel } from './panels.js';
import { connectEvents, loadShortcuts, loadUi, useStore } from './store.js';
import { Rail } from './Rail.js';
import { AddFront } from './AddFront.js';
import { whenMenuToggle } from './commands.js';
import { installKeys } from './keys.js';
import { Keys } from './Keys.js';
import { Menu } from './Menu.js';
import { Palette } from './Palette.js';

function Overlays(): React.ReactElement {
  const confirm = useStore((s) => s.confirm);
  const toast = useStore((s) => s.toast);
  const report = useStore((s) => s.report);
  const set = useStore((s) => s.set);
  useEffect(() => {
    const close = (): void => { if (useStore.getState().menu) set({ menu: null }); };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') set({ menu: null, confirm: null, report: null }); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', key); };
  }, [set]);
  return (
    <>
      <Menu />
      {confirm && (
        <div className="scrim" onClick={() => set({ confirm: null })}>
          <div className="dialog" role="alertdialog" aria-label={confirm.title} onClick={(e) => e.stopPropagation()}>
            <h3>{confirm.title}</h3>
            <p>{confirm.text}</p>
            <div className="buttons">
              <button onClick={() => set({ confirm: null })}>Cancel</button>
              <button className={confirm.danger ? 'danger' : 'primary'} autoFocus onClick={() => { set({ confirm: null }); confirm.run(); }}>{confirm.action}</button>
            </div>
          </div>
        </div>
      )}
      {report && (
        <div className="scrim" onClick={() => set({ report: null })}>
          <div className="dialog report" role="alertdialog" aria-label={report.title} onClick={(e) => e.stopPropagation()}>
            <h3>{report.title}</h3>
            <ul>{report.lines.map((line, i) => <li key={i} className={line.bad ? 'bad' : ''}>{line.text}</li>)}</ul>
            <div className="buttons"><button className="primary" autoFocus onClick={() => set({ report: null })}>Close</button></div>
          </div>
        </div>
      )}
      {toast && <div className={`toast ${toast.bad ? 'bad' : ''}`} role="status" data-testid="toast" onClick={() => set({ toast: null })}>{toast.text}</div>}
    </>
  );
}

function SignIn(): React.ReactElement {
  const [value, setValue] = useState('');
  return (
    <div className="scrim">
      <form className="dialog" role="dialog" aria-label="Sign in" onSubmit={(e) => { e.preventDefault(); if (value.trim()) { setToken(value); window.location.reload(); } }}>
        <h3>solWrk cockpit — sign in</h3>
        <p>This cockpit gives access to live terminals, so it needs the access token. Open the link that <code>run.sh</code> printed, or paste the token from <code>~/.config/solwrk/token</code>.</p>
        <input type="password" autoFocus autoComplete="off" placeholder="access token" aria-label="Access token" value={value} onChange={(e) => setValue(e.target.value)} />
        <div className="buttons"><button className="primary" type="submit">Sign in</button></div>
      </form>
    </div>
  );
}

const SIDE_KEY = 'solwrk.sideWidth';
const SIDE_DEFAULT = 270;
const SIDE_COLLAPSED = 44;
const COLLAPSED_KEY = 'solwrk.sideCollapsed';
function savedCollapsed(): boolean {
  try { return window.localStorage.getItem(COLLAPSED_KEY) === '1'; } catch { return false; }
}
const clampSide = (px: number): number => Math.round(Math.min(Math.max(px, 180), Math.max(180, window.innerWidth * 0.6)));
function savedSide(): number {
  try {
    const n = Number(window.localStorage.getItem(SIDE_KEY));
    return Number.isFinite(n) && n > 0 ? clampSide(n) : SIDE_DEFAULT;
  } catch {
    return SIDE_DEFAULT; // storage can be blocked; the default width still works
  }
}

/** The bar between the left menu and the workspace: drag to resize, double-click to reset. */
function Splitter({ width, onChange }: { width: number; onChange: (px: number) => void }): React.ReactElement {
  const [dragging, setDragging] = useState(false);
  const commit = (px: number): void => {
    const next = clampSide(px);
    onChange(next);
    try { window.localStorage.setItem(SIDE_KEY, String(next)); } catch { /* not remembered, still resized */ }
  };
  return (
    <div
      className={`splitter ${dragging ? 'dragging' : ''}`}
      role="separator" aria-orientation="vertical" aria-label="Resize the left menu" aria-valuenow={width} tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
      onPointerMove={(e) => { if (dragging) commit(e.clientX); }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onDoubleClick={() => commit(SIDE_DEFAULT)}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') commit(width - 16); else if (e.key === 'ArrowRight') commit(width + 16); }}
    />
  );
}

export function App(): React.ReactElement {
  const [side, setSide] = useState(savedSide);
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const toggleCollapsed = (): void => {
    const next = !collapsed;
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0'); } catch { /* not remembered, still toggled */ }
  };
  const toggleRef = useRef(toggleCollapsed);
  toggleRef.current = toggleCollapsed;
  useEffect(() => whenMenuToggle(() => toggleRef.current()), []);
  const signedIn = useStore((s) => s.signedIn);
  const paletteKey = useStore((s) => s.shortcuts['palette.open']?.[0]);
  const [checked, setChecked] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const ready = useStore((s) => s.snapshot !== null);
  const link = useStore((s) => s.link);
  const snapshot = useStore((s) => s.snapshot);
  const activeId = useStore((s) => s.activeWorkload);
  const assist = useStore((s) => s.assist);
  const empty = useStore((s) => s.openPanels.length === 0);
  const active = snapshot?.workloads.find((w) => w.id === activeId);
  const saveHint = layoutHint(useStore((s) => s.layoutSave));

  useEffect(() => {
    if (mounted.current || !dockRef.current) return;
    mounted.current = true;
    mountDock(dockRef.current);
    adoptTokenFromUrl();
    whenSignedOut(() => useStore.getState().set({ signedIn: false }));
    const done = (ok: boolean): void => {
      useStore.getState().set({ signedIn: ok });
      setChecked(true);
      if (ok) {
        loadUi();
        void loadShortcuts();
        installKeys();
        startNotifications();
        connectEvents();
      }
    };
    if (!getToken()) done(false);
    else api.get('/api/session').then(() => done(true), () => done(getToken() !== null)); // a 401 clears the token; a network error does not
  }, []);
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    void restoreInitial();
  }, [ready]);

  const roles = snapshot?.workloads.flatMap((w) => w.roles) ?? [];
  const crumb = active ? workloadCrumb(active) : null;
  const counted = active && !active.error ? active : undefined; // a file that does not load has no roles to count
  const presets = presetsOf(active);
  return (
    <div className={`app ${collapsed ? 'collapsed' : ''}`} style={{ '--side': `${collapsed ? SIDE_COLLAPSED : side}px` } as React.CSSProperties}>
      <header>
        <span className="brand">solWrk</span>
        {crumb
          ? <span className="crumb" title={`${active?.file ?? ''}\nroot: ${active?.root || 'not known'}`}>{crumb.project !== null && `${crumb.project} / `}<b>{crumb.workload}</b></span>
          : <span className="dim">cockpit</span>}
        <span className="spacer" />
        {roles.some((r) => r.attention) && <span className="needs-badge" role="status" title={roles.filter((r) => r.attention).map((r) => `${r.name}: ${r.attention}`).join('\n')}>{roles.filter((r) => r.attention).length} waiting for you</span>}
        {signedIn && <NotifySwitch />}
        <span className="dim counts" title={counted ? `Roles of ${counted.id}` : 'Roles of all workloads'}>{topBarCounts(counted?.roles ?? roles, counted !== undefined)}</span>
        <span className="dim socket">tmux socket {snapshot?.socket ?? '…'}</span>
        {checked && <span className={`chip ${signedIn ? '' : 'out'}`} title={signedIn ? 'This browser holds the access token for this address.' : 'This browser holds no valid access token.'}>{window.location.host} · {signedIn ? 'signed in' : 'signed out'}</span>}
        <span className={`link ${link}`}>{link === 'live' ? 'live' : link === 'lost' ? 'backend unreachable — terminals keep running' : 'connecting'}</span>
      </header>
      <aside><Rail collapsed={collapsed} onToggle={toggleCollapsed} /></aside>
      {!collapsed && <Splitter width={side} onChange={setSide} />}
      <main>
        <div ref={dockRef} className="dock" />
        {empty && ready && (
          <div className="empty">
            <b>No panels open.</b>
            <span>Click a role in the tree to attach to its terminal, or pick a layout below.</span>
            <span className="dim">Panels are views: closing one only detaches. Agents keep running in tmux.</span>
          </div>
        )}
      </main>
      <footer>
        <span className="dim">Layout for</span>
        <b>{active?.id ?? '—'}</b>
        {active && presets.map((p) => <button key={p.name} onClick={() => applyPreset(active, p.layout)}>{p.name}</button>)}
        {active && !active.error && <NamedLayoutButtons workload={active.id} />}
        <span className="spacer" />
        {active && !active.error && <LayoutActions workload={active.id} />}
        {active && !empty && <button title="Close all panels for a clean workspace" onClick={clearAll}>Clear all</button>}
        {saveHint && <span className={`hint ${saveHint.bad ? 'bad' : ''}`} role="status" title={saveHint.title}>{saveHint.text}</span>}
        {paletteKey && <span className="hint keys-hint" title="The command palette: every command, role and layout by typing. Help › Keyboard shortcuts shows the rest; Config › Keyboard shortcuts changes them."><Keys combo={paletteKey} /> commands</span>}
        <span className="hint" title="What you type goes to the terminal of the panel that has the focus, never to several at once.">{INPUT_HINT}</span>
      </footer>
      {assist && <AssistPanel view={assist} />}
      {active && !active.error && <LayoutsDialogView workload={active.id} reserved={presets.map((p) => p.name)} />}
      <AddFront />
      <Palette />
      <Overlays />
      {checked && !signedIn && <SignIn />}
    </div>
  );
}
