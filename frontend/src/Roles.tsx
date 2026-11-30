// The roles view: every role of a workload as the workload file defines it. A table to
// compare the roles, then one card per role with its parameters, its boot turn and its
// prompt, both with the variables filled in. Read-only: the Config view changes them.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoleDef, RolesView, RoleView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { openTerminal, openWorkloadConfig } from './dock.js';
import { useChanged } from './panels.js';
import { renderMarkdown } from './markdown.js';
import { useStore } from './store.js';

const SOURCE = { builtin: 'role library', file: 'file', inline: 'written in the workload file' } as const;
const RUNTIME = { up: 'running', exited: 'exited', missing: 'not running' } as const;

/** The first lines of a text, for the table. */
const brief = (text: string | null, max = 70): string => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
/** What the file names: a reference as it is, an inline text by its start. */
const refLabel = (ref: string | null, source: RoleDef['bootSource']): string =>
  ref === null ? 'none' : source === 'inline' ? `“${brief(ref, 40)}”` : ref;

function Facts({ role }: { role: RoleDef }): React.ReactElement {
  const rows: [string, React.ReactNode][] = role.kind === 'claude' ? [
    ['Runs as', <><code>claude --name {role.name}</code> <span className="dim">the name its peers message</span></>],
    ['Permission mode', <code>{role.permissionMode}</code>],
    ['Model', role.model
      ? <><code>{role.model}</code>{role.modelSource === 'local' && <span className="dim"> a local model, run through Claude Code</span>}</>
      : role.modelSource === 'local' ? <span className="dim">none: a local model must be named</span> : <span className="dim">Claude's default (no model in the file)</span>],
    ['Tools', role.tools.map((t) => <span key={t} className="skill-tool">{t}</span>)],
    ['Disallowed tools', role.disallowedTools.length > 0
      ? role.disallowedTools.map((t) => <span key={t} className="skill-tool">{t}</span>)
      : <span className="dim">none</span>],
  ] : [
    ['Runs', role.command ? <code>{role.command}</code> : <span className="dim">a login shell in the workload root; no Claude in it</span>],
  ];
  if (role.front !== null) rows.push(['Front', <><code>{role.front}</code> <span className="dim">one of the fronts of <code>{role.base}</code></span></>]);
  rows.push(['Starts with the team', role.defaultUp ? 'yes' : <>no <span className="dim">started only when asked for by name</span></>]);
  rows.push(['Pinned', role.pin ? <>yes <span className="dim">kept in every layout</span></> : 'no']);
  return (
    <dl className="role-facts">
      {rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function Card({ role, live, open, onToggle }: { role: RoleDef; live: RoleView | undefined; open: boolean; onToggle: () => void }): React.ReactElement {
  return (
    <section className="role-card" id={`role-def-${role.id}`} data-testid={`role-def-${role.id}`}>
      <div className="role-head">
        <span className={`dot ${live?.runtime ?? 'missing'}`} title={live ? RUNTIME[live.runtime] : undefined} />
        <h3>{role.id}</h3>
        <span className="tag">{role.kind === 'claude' ? 'Claude agent' : 'shell'}</span>
        {role.pin && <span className="tag">pin</span>}
        {!role.defaultUp && <span className="tag warn">not in the default start</span>}
        <span className="dim">{live ? RUNTIME[live.runtime] : ''}</span>
        {live && <button onClick={() => openTerminal(live.terminalId, live.id)}>Open panel</button>}
      </div>
      {role.error && <div className="note bad">{role.error}</div>}
      <Facts role={role} />
      {role.kind === 'claude' && (
        <>
          <h4>Boot turn <span className="dim">{role.bootRef === null ? '' : role.bootSource === 'inline' ? SOURCE.inline : `${role.bootRef} · ${SOURCE[role.bootSource ?? 'file']}`}</span></h4>
          {role.boot === null
            ? <div className="dim role-none">None: the role starts and waits for its first message.</div>
            : <pre className="plain role-text">{role.boot}</pre>}
          <h4>
            Prompt <span className="dim">{role.promptRef} · {SOURCE[role.promptSource ?? 'file']}</span>
            {role.prompt !== null && <button aria-expanded={open} onClick={onToggle}>{open ? 'Hide' : `Show (${role.prompt.split('\n').length} lines)`}</button>}
          </h4>
          {role.prompt !== null && (open
            ? <div className="markdown role-prompt" dangerouslySetInnerHTML={{ __html: renderMarkdown(role.prompt) }} />
            : <div className="dim role-none">{brief(role.prompt, 160)}</div>)}
        </>
      )}
      <h4>Started with</h4>
      <pre className="plain role-text">{role.launch}</pre>
    </section>
  );
}

export function RolesPanel({ workload }: { workload: string }): React.ReactElement {
  const [view, setView] = useState<RolesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const live = useStore((s) => s.snapshot?.workloads.find((w) => w.id === workload));
  // What the snapshot tells of the file: when it changes, the definitions may have changed.
  const shape = live ? `${live.file}|${live.roles.map((r) => `${r.id}:${r.name}:${r.pin}:${r.defaultUp}`).join(',')}` : '';

  const asked = useRef(0);
  const reload = useCallback(() => {
    const mine = ++asked.current; // an older answer must not replace a newer one
    api.get<RolesView>(`/api/workloads/${workload}/roles`).then(
      (v) => { if (mine === asked.current) { setView(v); setError(null); } },
      (e: Error) => { if (mine === asked.current) setError(e.message); },
    );
  }, [workload]);
  useEffect(reload, [reload, shape]);
  useChanged(workload, 'config', reload); // the workload's Refresh button

  if (error) return <div className="info-panel"><div className="note bad">{error}</div></div>;
  if (!view) return <div className="info-panel"><div className="note">loading…</div></div>;

  const roles = new Map<string, RoleView>((live?.roles ?? []).map((r) => [r.id, r]));
  const agents = view.roles.filter((r) => r.kind === 'claude').length;
  const shells = view.roles.length - agents;
  const toggle = (id: string): void => setOpen((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  const allOpen = view.roles.every((r) => r.prompt === null || open.has(r.id));
  const goTo = (id: string): void => document.getElementById(`role-def-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const edit = (): void => openWorkloadConfig(workload);

  return (
    <div className="info-panel roles">
      <div className="info-head">
        <span className="path">roles · {workload}</span>
        <span className="tag">read-only</span>
        <span className="dim">{agents} agent{agents === 1 ? '' : 's'}{shells > 0 ? `, ${shells} shell${shells === 1 ? '' : 's'}` : ''}</span>
        <span className="spacer" />
        {agents > 0 && <button onClick={() => setOpen(allOpen ? new Set() : new Set(view.roles.map((r) => r.id)))}>{allOpen ? 'Hide all prompts' : 'Show all prompts'}</button>}
        <button onClick={reload} title="Read the workload file and the prompt files again">Reload</button>
        <button onClick={edit} title={view.file}>Edit in Config</button>
      </div>
      <table className="board roles-table">
        <thead><tr><th>Role</th><th>Kind</th><th>Runs as</th><th>Mode</th><th>Model</th><th>Tools</th><th>Prompt</th><th>Boot turn</th></tr></thead>
        <tbody>
          {view.roles.map((r) => (
            <tr key={r.id} onClick={() => goTo(r.id)} title="Go to the definition below">
              <td><span className={`dot ${roles.get(r.id)?.runtime ?? 'missing'}`} /> {r.id}{r.pin ? ' · pin' : ''}</td>
              <td>{r.kind === 'claude' ? 'agent' : 'shell'}</td>
              <td>{r.kind === 'claude' ? r.name : r.command ?? 'login shell'}</td>
              <td>{r.permissionMode ?? '–'}</td>
              <td>{r.kind === 'claude' ? `${r.model ?? (r.modelSource === 'local' ? 'none' : 'default')}${r.modelSource === 'local' ? ' (local)' : ''}` : '–'}</td>
              <td>{r.kind === 'claude' ? r.tools.join(' ') : '–'}</td>
              <td>{r.kind === 'claude' ? refLabel(r.promptRef, r.promptSource) : '–'}</td>
              <td>{r.kind === 'claude' ? refLabel(r.bootRef, r.bootSource) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="role-cards">
        {view.roles.map((r) => <Card key={r.id} role={r} live={roles.get(r.id)} open={open.has(r.id)} onToggle={() => toggle(r.id)} />)}
      </div>
      <div className="flow-note">
        This is what the workload file says now, with the defaults applied and the variables of the prompts filled in
        {view.namePrefix ? <> (agent names carry the prefix <code>{view.namePrefix}</code>)</> : null}. A role that is running keeps
        what it was started with until it is restarted.{view.activityHooks ? ' The activity hooks are on: each agent reports working, idle and needs you.' : ''}
      </div>
    </div>
  );
}
