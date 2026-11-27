// The Config view: every YAML file that configures solWrk, in three layers, as a tree on
// the left and an editor on the right. Each file can be edited as a form or as raw text;
// both edit the same text, and the backend checks it before it is saved.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConfigDoc, ConfigEntry, ConfigLayer } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { SettingsForm, WorkloadForm, type Apply } from './ConfigForms.js';
import { ShortcutsForm } from './ShortcutsForm.js';
import { NewWorkload } from './NewWorkload.js';
import { loadShortcuts, loadUi, toast } from './store.js';
import { parseYaml } from './yamledit.js';

const LAYERS: { id: ConfigLayer; title: string; hint: string }[] = [
  { id: 'general', title: 'General', hint: 'the solWrk folder, kept in git' },
  { id: 'local', title: 'Local', hint: 'this host only' },
  { id: 'workload', title: 'Workloads', hint: 'one file per team' },
];

const keyOf = (e: { layer: string; id: string }): string => `${e.layer}\n${e.id}`;
const docUrl = (e: { layer: string; id: string }): string => `/api/config/doc?layer=${e.layer}&id=${encodeURIComponent(e.id)}`;

// Kept while the cockpit page lives: the file that was open, the mode, and any text not
// saved yet (with the fingerprint of the file it was based on), so that a look at the
// terminals does not lose work.
let lastKey: string | null = null;
const SHOW = 'solwrk:config-file';
/** Make a file the one the Config view shows, now if it is open, else when it is opened next. */
export function showConfigFile(layer: ConfigLayer, id: string): void {
  lastKey = keyOf({ layer, id });
  window.dispatchEvent(new Event(SHOW));
}
let lastMode: 'form' | 'yaml' = 'form';
const drafts = new Map<string, { text: string; sha: string | null }>();

function about(doc: ConfigDoc): string {
  if (doc.layer === 'general') return 'The same on every host. A saved change applies at once, without a restart.';
  if (doc.layer === 'workload') return 'Read by `wrk` and the cockpit. Roles that are running keep their settings until they are restarted.';
  if (doc.form === 'shortcuts') return 'The keyboard shortcuts of the cockpit, on this host, the same in every browser. Only what differs from the defaults is written to the file. A saved change applies at once, without a reload.';
  if (doc.form === 'settings') return 'This host only. A number here replaces the general one; a list is added to the general one. A saved change applies at once.';
  return 'solWrk itself reads only config.yaml. This file is shown because it is a YAML file in the same folder.';
}

/** Raw text with line numbers. Tab indents by two spaces. */
function RawEditor({ text, onChange }: { text: string; onChange: (text: string) => void }): React.ReactElement {
  const gutter = useRef<HTMLPreElement>(null);
  const numbers = useMemo(() => Array.from({ length: text.split('\n').length }, (_, i) => i + 1).join('\n'), [text]);
  return (
    <div className="cfg-raw">
      <pre ref={gutter} aria-hidden="true">{numbers}</pre>
      <textarea aria-label="The file as YAML text" wrap="off" spellCheck={false} value={text}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        onKeyDown={(e) => {
          if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
          e.preventDefault();
          const area = e.currentTarget;
          area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end');
          onChange(area.value);
        }} />
    </div>
  );
}

export function ConfigPanel(): React.ReactElement {
  const [entries, setEntries] = useState<ConfigEntry[] | null>(null);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(lastKey);
  const [doc, setDoc] = useState<ConfigDoc | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'form' | 'yaml'>(lastMode);
  const [problem, setProblem] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);

  const loadTree = useCallback(() => {
    api.get<ConfigEntry[]>('/api/config/tree').then(
      (list) => {
        setEntries(list);
        setTreeError(null);
        setKey((now) => (now && list.some((e) => keyOf(e) === now) ? now : list[0] ? keyOf(list[0]) : null));
      },
      (e: Error) => setTreeError(e.message),
    );
  }, []);
  useEffect(loadTree, [loadTree]);
  useEffect(() => {
    const show = (): void => { setKey(lastKey); lastMode = 'form'; setMode('form'); };
    window.addEventListener(SHOW, show);
    return () => window.removeEventListener(SHOW, show);
  }, []);

  const selected = useMemo(() => entries?.find((e) => keyOf(e) === key) ?? null, [entries, key]);
  const selectedKey = selected ? keyOf(selected) : null;

  /** Show a file as read from disk, or the unsaved text for it if that is still based on this version. */
  const show = useCallback((d: ConfigDoc) => {
    const draft = drafts.get(keyOf(d));
    if (draft && draft.sha !== d.sha) {
      drafts.delete(keyOf(d));
      toast(`${d.path} was changed on disk. Your unsaved changes to it were based on the older version and have been dropped.`, true);
    }
    setDoc(d);
    setDocError(null);
    setText(draft && draft.sha === d.sha ? draft.text : d.text);
  }, []);

  useEffect(() => {
    if (!selected) {
      setDoc(null);
      return;
    }
    lastKey = keyOf(selected);
    let stale = false;
    setChecked(false);
    api.get<ConfigDoc>(docUrl(selected)).then(
      (d) => { if (!stale) show(d); },
      (e: Error) => { if (!stale) { setDoc(null); setDocError(e.message); } },
    );
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when another file is chosen, not when the tree refreshes
  }, [selectedKey, show]);

  const dirty = doc !== null && text !== doc.text;
  const textRef = useRef(text);
  textRef.current = text;
  const docRef = useRef(doc);
  docRef.current = doc;
  const change = useCallback((next: string) => {
    const d = docRef.current;
    if (!d) return;
    if (next === d.text) drafts.delete(keyOf(d));
    else drafts.set(keyOf(d), { text: next, sha: d.sha });
    textRef.current = next;
    setText(next);
    setChecked(false);
  }, []);
  const apply: Apply = useCallback((edit) => change(edit(textRef.current)), [change]);

  // Ask the backend whether this text would be accepted, a moment after the last change.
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
        const typed = textRef.current; // what was typed while the save was under way stays
        drafts.delete(keyOf(saved));
        show(saved);
        docRef.current = saved;
        if (typed !== text) change(typed);
        toast(saved.layer === 'workload' ? `Saved ${saved.path}. Running roles keep their settings until they are restarted.` : `Saved ${saved.path}. The change is in force.`);
        loadTree();
        loadUi();
        if (saved.form === 'shortcuts') void loadShortcuts();
      },
      (e: Error) => toast(`Not saved: ${e.message}`, true),
    ).finally(() => setSaving(false));
  }, [doc, saving, dirty, text, show, loadTree, change]);

  const discard = (): void => {
    if (!doc) return;
    drafts.delete(keyOf(doc));
    api.get<ConfigDoc>(docUrl(doc)).then(show, (e: Error) => toast(`Could not reload: ${e.message}`, true));
  };

  const parsed = useMemo(() => (doc?.form && mode === 'form' ? parseYaml(text) : null), [doc?.form, mode, text]);
  const pick = (m: 'form' | 'yaml'): void => { lastMode = m; setMode(m); };
  const shownMode = doc?.form ? mode : 'yaml';

  return (
    <div className="help cfg" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } }}>
      <nav className="help-tree" aria-label="Configuration files">
        {treeError && <div className="note bad">The configuration could not be listed: {treeError}</div>}
        {entries && LAYERS.map((layer) => {
          const list = entries.filter((e) => e.layer === layer.id);
          return (
            <div key={layer.id} className={`cfg-group cfg-${layer.id}`}>
              <div className="cfg-layer"><b>{layer.title}</b><span className="count">{list.length}</span><span className="hint">{layer.hint}</span></div>
              {list.length === 0 && <div className="note">No workload is listed yet.</div>}
              {list.map((e) => (
                <button key={keyOf(e)} className={`help-row ${keyOf(e) === key ? 'sel' : ''}`} aria-current={keyOf(e) === key ? 'page' : undefined} onClick={() => setKey(keyOf(e))} title={e.error ?? e.path}>
                  {e.label}
                  {drafts.has(keyOf(e)) && <span className="cfg-dot" title="Not saved yet"> ●</span>}
                  {e.error && <span className="cfg-bad" title={e.error}> !</span>}
                  {!e.exists && <span className="dim"> (not created)</span>}
                  <span className="cfg-file">{e.path}</span>
                </button>
              ))}
              {layer.id === 'workload' && <button className="help-row cfg-new" onClick={() => setAdding(true)}>+ New workload…</button>}
            </div>
          );
        })}
      </nav>
      {adding && (
        <NewWorkload onClose={() => setAdding(false)} onDone={(made, created) => {
          setAdding(false);
          lastKey = keyOf(made);
          setKey(lastKey);
          loadTree();
          toast(created ? `Created ${made.path}. Nothing is started: define its roles here, then start them from the Workloads menu.` : `Added ${made.path} to the list.`);
        }} />
      )}
      <div className="cfg-main">
        {docError && <div className="note bad">This file could not be loaded: {docError}</div>}
        {doc && (
          <>
            <div className="cfg-head">
              <span className="path" title={doc.path}>{doc.path}</span>
              {!doc.exists && <span className="tag">not created yet</span>}
              {dirty && <span className="tag warn">not saved</span>}
              <span className="spacer" />
              <span className="cfg-modes" role="group" aria-label="Edit as">
                <button className={shownMode === 'form' ? 'on' : ''} aria-pressed={shownMode === 'form'} disabled={!doc.form} onClick={() => pick('form')} title={doc.form ? 'Edit with fields' : 'There is no form for this file'}>Form</button>
                <button className={shownMode === 'yaml' ? 'on' : ''} aria-pressed={shownMode === 'yaml'} onClick={() => pick('yaml')} title="Edit the file as text">YAML</button>
              </span>
              <button onClick={discard} disabled={!dirty || saving}>Discard changes</button>
              <button className="primary" onClick={save} disabled={saving || (!dirty && doc.exists) || (checked && problem !== null)} title="Save (Ctrl+S)">{doc.exists ? 'Save' : 'Create'}</button>
            </div>
            <div className="cfg-about">{about(doc)}</div>
            {checked && problem !== null && <pre className="cfg-problem" role="alert">{problem}</pre>}
            {checked && problem === null && dirty && <div className="cfg-fine">The file is valid.</div>}
            {shownMode === 'yaml' ? <RawEditor text={text} onChange={change} /> : (
              <div className="cfg-scroll">
                {parsed?.error ? <div className="note bad">The text is not valid YAML ({parsed.error}). Correct it in the YAML view.</div>
                  : doc.form === 'shortcuts' ? <ShortcutsForm data={parsed?.data} apply={apply} />
                  : doc.form === 'settings' ? <SettingsForm data={parsed?.data} inherited={doc.inherited} local={doc.layer === 'local'} apply={apply} stamp={`${doc.layer} ${doc.sha}`} />
                    : <WorkloadForm data={parsed?.data} apply={apply} />}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
