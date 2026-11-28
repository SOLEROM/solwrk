// A picker of files on the host (the machine solWrk runs on, not the browser's): it walks
// folders through GET /api/config/browse and returns the path of the YAML file chosen.
import { useEffect, useState } from 'react';
import type { BrowseView } from '../../shared/src/protocol.js';
import { api } from './api.js';

export function HostBrowse({ start, onPick, onClose }: { start: string; onPick: (path: string) => void; onClose: () => void }): React.ReactElement {
  const [view, setView] = useState<BrowseView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = (dir: string): void => {
    setError(null);
    api.get<BrowseView>(`/api/config/browse?dir=${encodeURIComponent(dir)}`).then(setView, (e: Error) => {
      // A starting folder that is gone falls back to solWrk's folder once; later failures are shown.
      if (view === null && dir !== '') open('');
      else setError(e.message);
    });
  };
  useEffect(() => open(start), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="host-browse" role="dialog" aria-label="Choose a workload file on the host"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="hb-head">
        <button type="button" disabled={!view?.parent} onClick={() => view?.parent && open(view.parent)} title="The folder above">↑</button>
        <button type="button" onClick={() => open('')} title="The folder solWrk runs from">solWrk</button>
        <button type="button" onClick={() => open('~')} title="Your home folder">~</button>
        <code title={view?.dir}>{view?.dir ?? '…'}</code>
      </div>
      <ul className="hb-list">
        {view?.entries.map((e) => (
          <li key={e.path}>
            <button type="button" className={e.folder ? 'folder' : 'file'} onClick={() => (e.folder ? open(e.path) : onPick(e.path))}>
              {e.folder ? '📁' : '📄'} {e.name}{e.folder ? '/' : ''}
            </button>
          </li>
        ))}
        {view && view.entries.length === 0 && <li className="dim">No folders or .yaml files here.</li>}
        {view?.more && <li className="dim">More entries than shown; type the path instead.</li>}
      </ul>
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="buttons"><button type="button" onClick={onClose}>Close</button></div>
    </div>
  );
}
