import { useEffect, useRef, useState } from 'react';
import type { PresetLayout } from '../../shared/src/protocol.js';
import { adoptTokenFromUrl, api, getToken, setToken, whenSignedOut } from './api.js';
import { applyPreset, loadLayout, mountDock, restoreInitial, saveLayout } from './dock.js';
import { connectEvents, useStore } from './store.js';
import { Tree } from './Tree.js';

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

export function App(): React.ReactElement {
  const signedIn = useStore((s) => s.signedIn);
  const [checked, setChecked] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const ready = useStore((s) => s.snapshot !== null);
  const link = useStore((s) => s.link);
  const snapshot = useStore((s) => s.snapshot);
  const activeId = useStore((s) => s.activeWorkload);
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
      if (ok) connectEvents();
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
    <div className="app">
      <header>
        <span className="brand">solWrk</span>
        <span className="dim">cockpit</span>
        <span className="spacer" />
        <span className="dim">{roles.filter((r) => r.runtime === 'up').length} up · {roles.filter((r) => r.runtime === 'exited').length} exited · tmux socket {snapshot?.socket ?? '…'}</span>
        <span className={`link ${link}`}>{link === 'live' ? 'live' : link === 'lost' ? 'backend unreachable — terminals keep running' : 'connecting'}</span>
      </header>
      <aside><Tree /></aside>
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
      <Overlays />
      {checked && !signedIn && <SignIn />}
    </div>
  );
}
