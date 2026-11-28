// The Skills view: every skill in the skills/ folder as a card, and the open skill below
// with its parameters, its session and what it tells the agent. Spinning a skill starts
// one Claude session in tmux and opens it as a terminal panel.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Runtime, SkillDoc, SkillParam, SkillRun, SkillValue, SkillValues, SkillView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { openSkillTerminal } from './skillstart.js';
import { renderMarkdown } from './markdown.js';
import { toast, useStore } from './store.js';

let lastId: string | null = null; // the skill that was open, while the cockpit page lives
/** Values typed but neither saved nor spun yet, per skill, so a look at the terminals does not lose them. */
const drafts = new Map<string, SkillValues>();

const RUN_TEXT: Record<Runtime, string> = { up: 'running', exited: 'ended', missing: 'not running' };
const firstSentence = (text: string): string => {
  const cut = /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text;
  return cut.length > 170 ? `${cut.slice(0, 167)}…` : cut;
};
const same = (a: SkillValues, b: SkillValues): boolean => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k]);

function Field({ param, value, onChange }: { param: SkillParam; value: SkillValue; onChange: (v: SkillValue) => void }): React.ReactElement {
  const changed = value !== param.default;
  let control: React.ReactElement;
  if (param.type === 'bool') {
    control = <label className="cfg-check"><input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /> {value === true ? 'on' : 'off'}</label>;
  } else if (param.type === 'choice') {
    control = (
      <select aria-label={param.label} value={String(value)} onChange={(e) => onChange(e.target.value)}>
        {(param.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (param.type === 'number') {
    control = <input type="number" aria-label={param.label} min={param.min} max={param.max} step="any" value={String(value)}
      onChange={(e) => onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? e.target.value : e.target.valueAsNumber)} />;
  } else {
    control = <input type="text" className="wide" aria-label={param.label} spellCheck={false} value={String(value)}
      placeholder={param.type === 'path' ? '~/some/folder' : param.default === '' ? 'not set' : String(param.default)}
      onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div className={`cfg-row ${changed ? 'set' : ''}`}>
      <div className="cfg-label">
        <b>{param.label}</b>
        <code>{param.key}</code>
        {changed && <button className="cfg-reset" onClick={() => onChange(param.default)} title="Put the default back">default</button>}
      </div>
      {param.desc && <div className="cfg-desc">{param.desc}</div>}
      <div className="cfg-control">{control}</div>
    </div>
  );
}

function SkillRow({ skill, runtime, selected, onOpen }: { skill: SkillView; runtime: Runtime; selected: boolean; onOpen: () => void }): React.ReactElement {
  return (
    <tr role="tab" aria-selected={selected} className={`skill-row ${selected ? 'sel' : ''} ${skill.error ? 'bad' : ''}`} onClick={onOpen} title={skill.path}>
      <td className="skill-cell-name">
        <span className={`dot ${runtime}`} />
        <b>{skill.name}</b>
        {drafts.has(skill.id) && <span className="cfg-dot" title="Values not saved"> ●</span>}
      </td>
      <td className="skill-cell-desc">{skill.error ? 'This skill does not load.' : firstSentence(skill.description)}</td>
      <td className="skill-cell-status">
        {skill.error ? <span className="tag warn">invalid</span> : <span className={`tag ${runtime === 'up' ? 'run' : ''}`}>{RUN_TEXT[runtime]}</span>}
      </td>
      <td className="skill-cell-params">
        {!skill.error && <span className="tag">{skill.params.length} param{skill.params.length === 1 ? '' : 's'}</span>}
      </td>
    </tr>
  );
}

export function SkillsPanel(): React.ReactElement {
  const [skills, setSkills] = useState<SkillView[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(lastId);
  const [doc, setDoc] = useState<SkillDoc | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [values, setValues] = useState<SkillValues>({});
  const [busy, setBusy] = useState(false);
  const others = useStore((s) => s.snapshot?.others);

  const loadList = useCallback(() => {
    api.get<SkillView[]>('/api/skills').then(
      (list) => {
        setSkills(list);
        setListError(null);
        setId((now) => (now && list.some((s) => s.id === now) ? now : list[0]?.id ?? null));
      },
      (e: Error) => setListError(e.message),
    );
  }, []);
  useEffect(loadList, [loadList]);

  const idRef = useRef(id);
  idRef.current = id;
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const show = useCallback((d: SkillDoc) => {
    if (idRef.current !== d.id) return; // an answer for a skill that is no longer the open one
    // A draft only counts for parameters the skill still declares.
    const draft: SkillValues = {};
    for (const [k, v] of Object.entries(drafts.get(d.id) ?? {})) if (d.params.some((p) => p.key === k)) draft[k] = v;
    const next = { ...d.values, ...draft };
    if (same(next, d.values)) drafts.delete(d.id);
    else drafts.set(d.id, next);
    setDoc(d);
    setDocError(null);
    setValues(next);
  }, []);
  useEffect(() => {
    if (!id) return setDoc(null);
    lastId = id;
    let stale = false;
    api.get<SkillDoc>(`/api/skills/${id}`).then(
      (d) => { if (!stale) show(d); },
      (e: Error) => { if (!stale) { setDoc(null); setDocError(e.message); } },
    );
    return () => { stale = true; };
  }, [id, show]);

  /** The session's state comes with the live snapshot, so it follows tmux without a reload. */
  const runtimeOf = useCallback((skill: SkillView): Runtime =>
    (others ? others.find((o) => o.terminalId === skill.terminalId)?.runtime ?? 'missing' : skill.runtime), [others]);

  const change = (key: string, value: SkillValue): void => {
    if (!doc) return;
    const next = { ...values, [key]: value };
    if (same(next, doc.values)) drafts.delete(doc.id);
    else drafts.set(doc.id, next);
    setValues(next);
  };
  const html = useMemo(() => (doc ? renderMarkdown(doc.text) : ''), [doc]);
  const dirty = doc !== null && !same(values, doc.values);
  const runtime = doc ? runtimeOf(doc) : 'missing';
  const open = (): void => { if (doc) openSkillTerminal(doc.id, doc.terminalId); };

  const save = (): void => {
    if (!doc || busy) return;
    setBusy(true);
    const sent = values;
    api.put<SkillDoc>(`/api/skills/${doc.id}/values`, { values }).then(
      (saved) => {
        // what was typed while the save was under way stays as a draft
        if (idRef.current === saved.id && !same(valuesRef.current, sent)) drafts.set(saved.id, valuesRef.current);
        else drafts.delete(saved.id);
        show(saved); toast(`Saved the values of ${saved.id} for this host.`); loadList();
      },
      (e: Error) => toast(`Not saved: ${e.message}`, true),
    ).finally(() => setBusy(false));
  };
  const spin = (): void => {
    if (!doc || busy) return;
    setBusy(true);
    api.post<SkillRun>(`/api/skills/${doc.id}/spin`, { values }).then(
      (run) => {
        if (run.code !== 0) return toast(`The skill did not start:\n${run.output}`, true);
        if (run.output.includes('already running')) toast(`${doc.id} was running already. It keeps the values it was started with.`);
        openSkillTerminal(doc.id, run.terminalId);
      },
      (e: Error) => toast(`The skill did not start: ${e.message}`, true),
    ).finally(() => setBusy(false));
  };
  const stop = (): void => {
    if (!doc) return;
    const one = doc;
    useStore.getState().set({
      confirm: {
        title: `Stop the session of ${one.id}?`,
        text: 'This ends its tmux session. The conversation is lost; the files it wrote stay.',
        action: 'Stop', danger: true,
        run: () => {
          api.post<SkillRun>(`/api/skills/${one.id}/stop`, {}).then(
            (run) => toast(run.code === 0 ? `Stopped ${one.id}.` : `Could not stop it:\n${run.output}`, run.code !== 0),
            (e: Error) => toast(`Could not stop it: ${e.message}`, true),
          );
        },
      },
    });
  };

  return (
    <div className="skills cfg">
      {listError && <div className="note bad">The skills could not be listed: {listError}</div>}
      {skills?.length === 0 && <div className="note">No skill yet. A skill is a folder in <code>skills/</code> of the solWrk folder with a <code>SKILL.md</code> in it; see Help &gt; Skills.</div>}
      {skills && skills.length > 0 && (
        <div className="skill-strip" role="tablist" aria-label="Skills">
          <table className="board skill-table">
            <thead><tr><th>Skill</th><th>Description</th><th>Status</th><th>Params</th></tr></thead>
            <tbody>
              {skills.map((s) => <SkillRow key={s.id} skill={s} runtime={runtimeOf(s)} selected={s.id === id} onOpen={() => setId(s.id)} />)}
            </tbody>
          </table>
        </div>
      )}
      {docError && <div className="note bad">This skill could not be loaded: {docError}</div>}
      {doc && (
        <div className="skill-page" role="tabpanel">
          <div className="cfg-head">
            <b className="skill-title">{doc.name}</b>
            <span className={`tag ${runtime === 'up' ? 'run' : ''}`}>{RUN_TEXT[runtime]}</span>
            {dirty && <span className="tag warn">values not saved</span>}
            <span className="spacer" />
            {runtime === 'up' ? (
              <>
                <button className="primary" onClick={open} title="Show the running session as a terminal panel">Open terminal</button>
                <button className="danger" onClick={stop}>Stop…</button>
              </>
            ) : (
              <>
                {runtime === 'exited' && <button onClick={open} title="Show what the ended session printed">Open terminal</button>}
                {runtime === 'exited' && <button className="danger" onClick={stop} title="Remove the ended session">Remove…</button>}
                <button className="primary" onClick={spin} disabled={busy || doc.error !== null} title="Start one Claude session with the values below and open its terminal">
                  {runtime === 'exited' ? 'Spin again' : 'Spin'}
                </button>
              </>
            )}
          </div>
          {doc.error ? <pre className="cfg-problem" role="alert">{doc.error}</pre> : (
            <div className="skill-body">
              <div className="skill-side">
                <p className="skill-desc">{doc.description}</p>
                <section className="cfg-section">
                  <h3>Parameters</h3>
                  <p className="cfg-desc">
                    {runtime === 'up' ? 'The session is running with the values it was started with. Stop it to spin with other values.'
                      : 'Spin uses the values as shown here. Save keeps them on this host as the starting values of the next spin.'}
                  </p>
                  {doc.params.length === 0 && <div className="note">This skill has no parameters.</div>}
                  {doc.params.map((p) => <Field key={p.key} param={p} value={values[p.key] ?? p.default} onChange={(v) => change(p.key, v)} />)}
                  {doc.params.length > 0 && (
                    <div className="cfg-actions">
                      <button onClick={save} disabled={busy || !dirty}>Save values</button>
                      <button disabled={doc.params.every((p) => (values[p.key] ?? p.default) === p.default)}
                        onClick={() => { const next: SkillValues = {}; doc.params.forEach((p) => { next[p.key] = p.default; }); if (same(next, doc.values)) drafts.delete(doc.id); else drafts.set(doc.id, next); setValues(next); }}>
                        Defaults
                      </button>
                    </div>
                  )}
                </section>
                <section className="cfg-section">
                  <h3>How it runs</h3>
                  <dl className="skill-facts">
                    <div><dt>File</dt><dd><code>{doc.path}</code></dd></div>
                    <div><dt>Starts in</dt><dd>{doc.dir}</dd></div>
                    <div><dt>Session</dt><dd><code>{doc.session}</code> (tmux), listed under Other terminals</dd></div>
                    <div><dt>Permission mode</dt><dd><code>{doc.permissionMode}</code></dd></div>
                    <div><dt>Model</dt><dd>{doc.model ? <code>{doc.model}</code> : 'the default of Claude'}</dd></div>
                    <div><dt>Allowed tools</dt><dd>{doc.tools.map((t) => <code key={t} className="skill-tool">{t}</code>)}</dd></div>
                  </dl>
                </section>
              </div>
              <div className="skill-doc">
                <div className="skill-doc-head">What the agent is told <span className="dim">(SKILL.md)</span></div>
                <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
