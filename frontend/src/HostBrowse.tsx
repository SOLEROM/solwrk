// A picker of files on the host (the machine solWrk runs on, not the browser's): it walks
// folders through GET /api/config/browse and returns the path of the YAML file chosen.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowseView } from '../../shared/src/protocol.js';
import { api } from './api.js';

/** Split a directory path into clickable breadcrumb segments. */
function crumbs(dir: string): { label: string; path: string }[] {
  const tilde = dir.startsWith('~/') || dir === '~';
  const raw = tilde ? dir.slice(1) : dir;
  const parts = raw.split('/').filter(Boolean);
  const out: { label: string; path: string }[] = [];
  if (tilde) out.push({ label: '~', path: '~' });
  else if (dir.startsWith('/')) out.push({ label: '/', path: '/' });
  parts.forEach((p, i) => {
    const prefix = tilde ? '~/' : '/';
    out.push({ label: p, path: prefix + parts.slice(0, i + 1).join('/') });
  });
  return out;
}

export function HostBrowse({ start, onPick, onClose }: { start: string; onPick: (path: string) => void; onClose: () => void }): React.ReactElement {
  const [view, setView] = useState<BrowseView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [scrollState, setScrollState] = useState<'none' | 'top' | 'bottom' | 'both'>('none');

  const updateScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setScrollState(top && bottom ? 'both' : top ? 'top' : bottom ? 'bottom' : 'none');
  }, []);

  const open = (dir: string): void => {
    setError(null);
    api.get<BrowseView>(`/api/config/browse?dir=${encodeURIComponent(dir)}`).then(
      (v) => { setView(v); setTimeout(updateScroll, 0); },
      (e: Error) => {
        // A starting folder that is gone falls back to solWrk's folder once; later failures are shown.
        if (view === null && dir !== '') open('');
        else setError(e.message);
      },
    );
  };
  useEffect(() => open(start), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(updateScroll, [view, updateScroll]);

  const segments = view ? crumbs(view.dir) : [];

  return (
    <div className="host-browse" role="dialog" aria-label="Choose a workload file on the host"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="hb-toolbar">
        <button type="button" className="hb-nav" disabled={!view?.parent} onClick={() => view?.parent && open(view.parent)} title="Parent directory">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3l-5 5h3v5h4V8h3z" fill="currentColor" /></svg>
        </button>
        <button type="button" className="hb-nav" onClick={() => open('')} title="The folder solWrk runs from">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2L1 7h2v6h4V9h2v4h4V7h2z" fill="currentColor" /></svg>
        </button>
        <button type="button" className="hb-nav" onClick={() => open('~')} title="Your home folder">~</button>
      </div>
      <div className="hb-pathbar">
        {segments.map((seg, i) => (
          <span key={seg.path}>
            {i > 0 && <span className="hb-sep" aria-hidden="true">/</span>}
            <button type="button" className={i === segments.length - 1 ? 'hb-crumb current' : 'hb-crumb'} onClick={() => open(seg.path)} title={seg.path}>{seg.label}</button>
          </span>
        ))}
        {!view && <span className="dim">…</span>}
      </div>
      <div className={`hb-list-wrap scroll-${scrollState}`}>
        <ul className="hb-list" ref={listRef} onScroll={updateScroll}>
          {view?.entries.map((e) => (
            <li key={e.path}>
              <button type="button" className={e.folder ? 'folder' : 'file'} onClick={() => (e.folder ? open(e.path) : onPick(e.path))}>
                <svg className="hb-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  {e.folder
                    ? <path d="M1 3h5l1.5 1.5H14a1 1 0 011 1V13a1 1 0 01-1 1H1V3z" fill="#e3b341" />
                    : <path d="M3 1h6l4 4v9a1 1 0 01-1 1H3a1 1 0 01-1-1V2a1 1 0 011-1zm5.5 1H3.5v12h9V5.5L8.5 2z" fill="currentColor" />}
                </svg>
                <span className="hb-name">{e.name}{e.folder ? '/' : ''}</span>
              </button>
            </li>
          ))}
          {view && view.entries.length === 0 && <li className="dim">No folders or .yaml files here.</li>}
          {view?.more && <li className="dim">More entries than shown; type the path instead.</li>}
        </ul>
      </div>
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="hb-status">
        <span className="dim">{view ? `${view.entries.length} item${view.entries.length === 1 ? '' : 's'}` : ''}</span>
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
