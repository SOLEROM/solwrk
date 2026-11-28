// The workload config panel: a dock panel for editing one workload's YAML file, with a
// form view and a raw YAML view. Separated from the Config overlay so that the workload
// file gets its own full-width panel in the workspace.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConfigDoc } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { WorkloadForm, type Apply } from './ConfigForms.js';
import { RawEditor } from './Config.js';
import { useChanged } from './panels.js';
import { loadUi, toast, useStore } from './store.js';
import { parseYaml } from './yamledit.js';

const drafts = new Map<string, { text: string; sha: string | null }>();

export function WorkloadConfigPanel({ workload }: { workload: string }): React.ReactElement {
  const file = useStore((s) => s.snapshot?.workloads.find((w) => w.id === workload)?.file ?? null);
  const [doc, setDoc] = useState<ConfigDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'form' | 'yaml'>('form');
  const [problem, setProblem] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);

  const show = useCallback((d: ConfigDoc) => {
    const key = d.id;
    const draft = drafts.get(key);
    if (draft && draft.sha !== d.sha) {
      drafts.delete(key);
      toast(`${d.path} was changed on disk. Your unsaved changes were based on the older version and have been dropped.`, true);
    }
    setDoc(d);
    setError(null);
    setText(draft && draft.sha === d.sha ? draft.text : d.text);
  }, []);

  const load = useCallback(() => {
    if (!file) return;
    api.get<ConfigDoc>(`/api/config/doc?layer=workload&id=${encodeURIComponent(file)}`).then(
      show,
      (e: Error) => setError(e.message),
    );
  }, [file, show]);

  useEffect(load, [load]);
  useChanged(workload, 'config', load);

  const dirty = doc !== null && text !== doc.text;
  const textRef = useRef(text);
  textRef.current = text;
  const docRef = useRef(doc);
  docRef.current = doc;

  const change = useCallback((next: string) => {
    const d = docRef.current;
    if (!d) return;
    if (next === d.text) drafts.delete(d.id);
    else drafts.set(d.id, { text: next, sha: d.sha });
    textRef.current = next;
    setText(next);
    setChecked(false);
  }, []);

  const apply: Apply = useCallback((edit) => change(edit(textRef.current)), [change]);

  useEffect(() => {
    if (!doc) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      api.post<{ problem: string | null }>('/api/config/check', { layer: doc.layer, id: doc.id, text }).then(
        (res) => { if (!stale) { setProblem(res.problem); setChecked(true); } },
        () => undefined,
      );
    }, 350);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [doc, text]);

  const save = useCallback(() => {
    if (!doc || saving || (!dirty && doc.exists)) return;
    setSaving(true);
    api.put<ConfigDoc>('/api/config/doc', { layer: doc.layer, id: doc.id, text, sha: doc.sha }).then(
      (saved) => {
        const typed = textRef.current;
        drafts.delete(saved.id);
        show(saved);
        docRef.current = saved;
        if (typed !== text) change(typed);
        toast(`Saved ${saved.path}. Running roles keep their settings until they are restarted.`);
        loadUi();
      },
      (e: Error) => toast(`Not saved: ${e.message}`, true),
    ).finally(() => setSaving(false));
  }, [doc, saving, dirty, text, show, change]);

  const discard = (): void => {
    if (!doc) return;
    drafts.delete(doc.id);
    load();
  };

  const parsed = useMemo(() => (mode === 'form' ? parseYaml(text) : null), [mode, text]);

  if (error) return <div className="info-panel wl-cfg"><div className="note bad">{error}</div></div>;
  if (!doc) return <div className="info-panel wl-cfg"><div className="note">loading…</div></div>;

  return (
    <div className="info-panel wl-cfg" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } }}>
      <div className="info-head">
        <span className="path" title={doc.path}>{doc.path}</span>
        {!doc.exists && <span className="tag">not created yet</span>}
        {dirty && <span className="tag warn">not saved</span>}
        <span className="spacer" />
        <span className="cfg-modes" role="group" aria-label="Edit as">
          <button className={mode === 'form' ? 'on' : ''} aria-pressed={mode === 'form'} onClick={() => setMode('form')} title="Edit with fields">Form</button>
          <button className={mode === 'yaml' ? 'on' : ''} aria-pressed={mode === 'yaml'} onClick={() => setMode('yaml')} title="Edit the file as text">YAML</button>
        </span>
        <button onClick={discard} disabled={!dirty || saving}>Discard changes</button>
        <button className="primary" onClick={save} disabled={saving || (!dirty && doc.exists) || (checked && problem !== null)} title="Save (Ctrl+S)">{doc.exists ? 'Save' : 'Create'}</button>
      </div>
      <div className="wl-cfg-about">Read by <code>wrk</code> and the cockpit. Roles that are running keep their settings until they are restarted.</div>
      {checked && problem !== null && <pre className="wl-cfg-status bad" role="alert">{problem}</pre>}
      {checked && problem === null && dirty && <div className="wl-cfg-status ok">The file is valid.</div>}
      {mode === 'yaml' ? <RawEditor text={text} onChange={change} /> : (
        <div className="cfg-scroll">
          {parsed?.error ? <div className="note bad">The text is not valid YAML ({parsed.error}). Correct it in the YAML view.</div>
            : <WorkloadForm data={parsed?.data} apply={apply} />}
        </div>
      )}
    </div>
  );
}
