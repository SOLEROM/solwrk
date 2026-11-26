import { useEffect, useRef, useState } from 'react';
import type { PresetLayout } from '../../shared/src/protocol.js';
import { adoptTokenFromUrl, api, getToken, setToken, whenSignedOut } from './api.js';
import { applyPreset, loadLayout, mountDock, restoreInitial, saveLayout } from './dock.js';
import { AssistPanel } from './panels.js';
import { connectEvents, loadUi, useStore } from './store.js';
import { Rail } from './Rail.js';

const DEFAULT_PRESETS: { name: string; layout: PresetLayout }[] = [
  { name: 'Manager focus', layout: 'mgr-wide' }, { name: 'Worker grid', layout: 'grid' },
  { name: 'All', layout: 'all' }, { name: 'Knowledge', layout: 'knowledge' },
];

function Overlays(): React.ReactElement {
  const menu = useStore((s) => s.menu);
  const confirm = useStore((s) => s.confirm);
  const toast = useStore((s) => s.toast);
  const set = useStore((s) => s.set);
  useEffect(() => {
    const close = (): void => { if (useStore.getState().menu) set({ menu: null }); };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') set({ menu: null, confirm: null }); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', key); };
  }, [set]);
  return (
    <>
      {menu && (
        <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 250), top: Math.min(menu.y, window.innerHeight - menu.items.length * 28 - 16) }}>
          {menu.items.map((item, i) => item.separator ? <div key={i} className="sep" /> : (
            <button key={i} disabled={item.disabled} className={item.danger ? 'danger' : ''} onClick={() => { set({ menu: null }); item.run?.(); }}>
              {item.label}
            </button>
          ))}
        </div>
      )}
      {confirm && (
        <div className="scrim" onClick={() => set({ confirm: null })}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <h3>{confirm.title}</h3>
            <p>{confirm.text}</p>
            <div className="buttons">
              <button onClick={() => set({ confirm: null })}>Cancel</button>
              <button className={confirm.danger ? 'danger' : 'primary'} autoFocus onClick={() => { set({ confirm: null }); confirm.run(); }}>{confirm.action}</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className={`toast ${toast.bad ? 'bad' : ''}`} onClick={() => set({ toast: null })}>{toast.text}</div>}
    </>
  );
}

function SignIn(): React.ReactElement {
  const [value, setValue] = useState('');
  return (
    <div className="scrim">
      <form className="dialog" onSubmit={(e) => { e.preventDefault(); if (value.trim()) { setToken(value); window.location.reload(); } }}>
        <h3>solWrk cockpit — sign in</h3>
        <p>This cockpit gives access to live terminals, so it needs the access token. Open the link that <code>run.sh</code> printed, or paste the token from <code>~/.config/solwrk/token</code>.</p>
        <input type="password" autoFocus autoComplete="off" placeholder="access token" value={value} onChange={(e) => setValue(e.target.value)} />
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
  const signedIn = useStore((s) => s.signedIn);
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
  const presets = active && active.presets.length > 0 ? active.presets : DEFAULT_PRESETS;
  return (
    <div className={`app ${collapsed ? 'collapsed' : ''}`} style={{ '--side': `${collapsed ? SIDE_COLLAPSED : side}px` } as React.CSSProperties}>
      <header>
        <span className="brand">solWrk</span>
        <span className="dim">cockpit</span>
        <span className="spacer" />
        {roles.some((r) => r.attention) && <span className="needs-badge" role="status" title={roles.filter((r) => r.attention).map((r) => `${r.name}: ${r.attention}`).join('\n')}>{roles.filter((r) => r.attention).length} waiting for you</span>}
        <span className="dim">{roles.filter((r) => r.runtime === 'up').length} up · {roles.filter((r) => r.runtime === 'exited').length} exited · tmux socket {snapshot?.socket ?? '…'}</span>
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
        <span className="spacer" />
        {active && <button onClick={() => loadLayout(active.id)}>Load saved</button>}
        {active && <button onClick={() => saveLayout(active.id)}>Save layout</button>}
      </footer>
      {assist && <AssistPanel view={assist} />}
      <Overlays />
      {checked && !signedIn && <SignIn />}
    </div>
  );
}
