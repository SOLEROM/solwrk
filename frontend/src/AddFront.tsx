// The "Add a front" dialog: a worker role (`fronts:` in the workload file) gets one front
// more. The backend writes the workload file and starts the new role; the panel is opened here.
import { useEffect, useState } from 'react';
import { frontProblem, frontsOf } from '../../shared/src/fronts.js';
import type { FrontAdded } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { openTerminal, switchWorkload } from './dock.js';
import { applySnapshot, toast, useStore } from './store.js';

export function AddFront(): React.ReactElement | null {
  const target = useStore((s) => s.addingFront);
  const workload = useStore((s) => s.snapshot?.workloads.find((w) => w.id === target?.workload));
  const [name, setName] = useState('');
  const [defaultUp, setDefaultUp] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(''); setDefaultUp(true); setError(null); setBusy(false); }, [target]);
  if (!target || !workload) return null;

  const { base } = target;
  const close = (): void => useStore.getState().set({ addingFront: null });
  const fronts = frontsOf(workload.roles, base);
  const sibling = workload.roles.find((r) => r.front !== null && r.id === `${base}-${fronts[0]}`);
  const problem = name === '' ? null : frontProblem(workload.roles, base, name);
  const ready = name !== '' && problem === null && !busy;
  const role = `${base}-${name || '<name>'}`;
  const submit = (): void => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    api.post<FrontAdded>(`/api/workloads/${encodeURIComponent(workload.id)}/fronts`, { role: base, front: name, defaultUp }).then(
      (added) => {
        close();
        applySnapshot(added.snapshot);
        // The new role gets a panel at once, so it is seen: started, or "not running" with its Start button.
        void switchWorkload(workload.id).then(() => openTerminal(added.terminalId, added.role));
        if (added.started) toast(`Added front ${name}: ${added.role} is in the workload file and was started.`);
        else toast(`Front ${name} was added to the workload file, but ${added.role} did not start:\n${added.output}\nThe file is valid. Start the role from its menu once the cause is gone, or remove the front again.`, true);
      },
      (e: Error) => { setError(e.message); setBusy(false); }, // nothing was written
    );
  };

  return (
    <div className="scrim" onClick={close} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <form className="dialog new-workload" role="dialog" aria-label={`Add a front to ${base}`} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h3>Add a front to {base} · {workload.id}</h3>
        <label>Name of the front
          <input autoFocus spellCheck={false} autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="for example: docs" />
        </label>
        {problem && <p className="bad">Not a usable name: {problem}.</p>}
        <p>
          {base} has the front{fronts.length > 1 ? 's' : ''} <code>{fronts.join(', ')}</code>. The new one becomes the role <code>{role}</code>
          {sibling?.kind === 'claude' && <> (agent <code>{sibling.name.slice(0, sibling.name.length - sibling.id.length)}{role}</code>)</>}, with the
          prompt, the tools and the other settings of {base}. It is written to <code>fronts</code> in the workload file, then the role is started.
        </p>
        <label className="choice" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={defaultUp} onChange={(e) => setDefaultUp(e.target.checked)} />
          <span>In the default set<br /><span className="dim">Started by <code>wrk up</code> and "Start default roles". Without it the role starts now, and later only by name or with "Start all".</span></span>
        </label>
        <p>Agents that are running keep the list of fronts and workers they were started with. Restart the manager if it must know the new worker.</p>
        {error && <p className="bad" role="alert">Nothing was changed: {error}</p>}
        <div className="buttons">
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit" className="primary" disabled={!ready}>{busy ? 'Adding…' : 'Add and start'}</button>
        </div>
      </form>
    </div>
  );
}
