// The "New workload" dialog of the Config view: create a workload from a starting point in
// a folder you choose, or put an existing workload file on the cockpit's list.
import { useEffect, useState } from 'react';
import type { ConfigDoc, NewWorkloadInfo } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { HostBrowse } from './HostBrowse.js';

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export function NewWorkload({ onDone, onClose }: { onDone: (doc: ConfigDoc, created: boolean) => void; onClose: () => void }): React.ReactElement {
  const [info, setInfo] = useState<NewWorkloadInfo | null>(null);
  const [mode, setMode] = useState<'create' | 'add'>('create');
  const [name, setName] = useState('');
  const [dir, setDir] = useState('');
  const [template, setTemplate] = useState('team');
  const [file, setFile] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  useEffect(() => {
    api.get<NewWorkloadInfo>('/api/config/new').then(
      (i) => { setInfo(i); setDir(i.dir); },
      (e: Error) => setError(e.message),
    );
  }, []);

  const nameOk = NAME.test(name);
  const ready = mode === 'create' ? nameOk && dir.trim() !== '' && info !== null : file.trim() !== '';
  const submit = (): void => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const body = mode === 'create' ? { mode, name, dir: dir.trim(), template } : { mode, file: file.trim() };
    api.post<ConfigDoc>('/api/config/workload', body).then(
      (doc) => onDone(doc, mode === 'create'),
      (e: Error) => { setError(e.message); setBusy(false); },
    );
  };

  return (
    <div className="scrim" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <form className="dialog new-workload" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h3>New workload</h3>
        <span className="cfg-modes" role="group" aria-label="What to do">
          <button type="button" className={mode === 'create' ? 'on' : ''} aria-pressed={mode === 'create'} onClick={() => { setMode('create'); setError(null); }}>Create a new one</button>
          <button type="button" className={mode === 'add' ? 'on' : ''} aria-pressed={mode === 'add'} onClick={() => { setMode('add'); setError(null); }}>Add an existing file</button>
        </span>
        {mode === 'create' ? (
          <>
            <label>Name
              <input autoFocus spellCheck={false} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="my-team" />
            </label>
            {name !== '' && !nameOk && <p className="bad">Letters, digits, "-" and "_"; at most 40 characters.</p>}
            <label>Folder to create it in
              <input spellCheck={false} value={dir} onChange={(e) => { setDir(e.target.value); setError(null); }} placeholder="a full path, or ~/…" />
            </label>
            <p>
              Creates <code>{dir.trim().replace(/\/+$/, '') || '…'}/{nameOk ? name : '<name>'}/workload.yaml</code>. The folder above must
              exist. It starts as the "Folder for new workloads" setting.
            </p>
            <fieldset>
              <legend>Start from</legend>
              {info?.templates.map((t) => (
                <label key={t.id} className="choice">
                  <input type="radio" name="template" checked={template === t.id} onChange={() => setTemplate(t.id)} />
                  <span><b>{t.label}</b><br /><span className="dim">{t.desc}</span></span>
                </label>
              ))}
            </fieldset>
          </>
        ) : (
          <>
            <label>Workload file
              <span className="file-row">
                <input autoFocus spellCheck={false} value={file} onChange={(e) => { setFile(e.target.value); setError(null); }} placeholder="~/project/workload.yaml" />
                <button type="button" onClick={() => setBrowsing((b) => !b)} aria-expanded={browsing}>Browse…</button>
              </span>
            </label>
            {browsing && (
              <HostBrowse
                start={file.trim() ? file.trim().replace(/\/[^/]*$/, '') || '/' : ''}
                onPick={(path) => { setFile(path); setError(null); setBrowsing(false); }}
                onClose={() => setBrowsing(false)}
              />
            )}
            <p>A full path, or one that starts with <code>~/</code>, or <b>Browse…</b> the files of this host. The file must load as a workload. It is listed, not copied or changed.</p>
          </>
        )}
        {error && <p className="bad" role="alert">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!ready || busy}>{mode === 'create' ? 'Create' : 'Add'}</button>
        </div>
      </form>
    </div>
  );
}
