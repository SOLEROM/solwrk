// The session tree: the workloads on the menu, the roles and read-only project files of the
// one that is shown, and other terminals. Choosing another workload loads its workspace.
import type { OtherTerminal, RoleView, Snapshot, WorkloadView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { applyPreset, closePanel, openBoard, openFiles, openFlow, openTerminal, switchWorkload, toggleMaximize } from './dock.js';
import { NewWorkload } from './NewWorkload.js';
import { applySnapshot, askLifecycle, askRemoveOther, askRemoveWorkload, spinShell, toast, useStore, type MenuItem } from './store.js';

const PRESET_NAMES = { 'mgr-wide': 'Manager focus', grid: 'Worker grid', all: 'All', knowledge: 'Knowledge' } as const;

function showMenu(event: React.MouseEvent, items: MenuItem[]): void {
  event.preventDefault();
  event.stopPropagation();
  useStore.getState().set({ menu: { x: event.clientX, y: event.clientY, items } });
}

function roleMenu(workload: WorkloadView, role: RoleView, isOpen: boolean): MenuItem[] {
  const life = (verb: 'up' | 'down' | 'restart') => () => askLifecycle(verb, workload.id, [role.id], role.id);
  return [
    { label: isOpen ? 'Focus panel' : 'Open panel', run: () => openTerminal(role.terminalId, role.id) },
    { label: 'Maximize / restore', run: () => toggleMaximize(role.terminalId), disabled: !isOpen },
    { label: 'Close panel (detach only)', run: () => closePanel(role.terminalId), disabled: !isOpen },
    { label: '', separator: true },
    { label: 'Start role…', run: life('up'), disabled: role.runtime === 'up' },
    { label: 'Restart role…', run: life('restart'), danger: true, disabled: role.runtime === 'missing' },
    { label: 'Stop role…', run: life('down'), danger: true, disabled: role.runtime === 'missing' },
  ];
}

function workloadMenu(workload: WorkloadView): MenuItem[] {
  const up = workload.roles.filter((r) => r.runtime !== 'missing').length;
  return [
    ...(['mgr-wide', 'grid', 'all', 'knowledge'] as const).map((layout) => ({
      label: `Layout: ${PRESET_NAMES[layout]}`, run: () => void switchWorkload(workload.id).then(() => applyPreset(workload, layout)),
    })),
    { label: '', separator: true },
    { label: 'Start default roles…', run: () => askLifecycle('up', workload.id, [], `the default roles of ${workload.id}`) },
    { label: 'Stop the whole workload…', danger: true, disabled: up === 0, run: () => askLifecycle('down', workload.id, [], `all of ${workload.id}`) },
    { label: '', separator: true },
    { label: up === 0 ? 'Remove from the menu…' : 'Remove from the menu… (stop it first)', danger: true, disabled: up > 0, run: () => askRemoveWorkload(workload) },
  ];
}

function RoleRow({ workload, role }: { workload: WorkloadView; role: RoleView }): React.ReactElement {
  const isOpen = useStore((s) => s.openPanels.includes(role.terminalId));
  const focused = useStore((s) => s.focusedPanel === role.terminalId);
  const activity = role.runtime === 'exited' ? `exited${role.exitStatus === null ? '' : ` ${role.exitStatus}`}`
    : role.runtime === 'missing' ? 'not running' : role.activity === 'unknown' ? '' : role.activity;
  return (
    <div
      className={`row role ${focused ? 'focused' : ''} ${role.runtime} ${role.attention ? 'attention' : ''}`}
      onClick={() => void switchWorkload(workload.id).then(() => openTerminal(role.terminalId, role.id))}
      onContextMenu={(e) => showMenu(e, roleMenu(workload, role, isOpen))}
      title={role.attention ? `Waiting for you: ${role.attention}` : role.kind === 'claude' ? `claude --name ${role.name}` : 'shell'}
    >
      <span className={`dot ${role.runtime}`} />
      <span className="name">{role.id}</span>
      {role.kind === 'shell' && <span className="kind">sh</span>}
      {role.pin && <span className="kind" title="pinned in presets">pin</span>}
      {role.attention
        ? <span className="act needs" role="status">needs you</span>
        : <span className={`act ${role.runtime === 'up' ? role.activity : role.runtime}`}>{activity}</span>}
      <span className={`open-mark ${isOpen ? 'on' : ''}`} title={isOpen ? 'panel open' : 'no panel'} />
    </div>
  );
}

function WorkloadNode({ workload }: { workload: WorkloadView }): React.ReactElement {
  const active = useStore((s) => s.activeWorkload === workload.id);
  const folded = useStore((s) => s.tree.folded.includes(workload.id));
  const expandAll = useStore((s) => s.tree.expandAll);
  const up = workload.roles.filter((r) => r.runtime === 'up').length;
  // Only the workload that is shown lists its roles, unless "expand all" opened every one.
  const closed = folded || (!active && !expandAll);
  const setFolded = (fold: boolean): void => {
    const { tree, set } = useStore.getState();
    const rest = tree.folded.filter((id) => id !== workload.id);
    set({ tree: { ...tree, folded: fold ? [...rest, workload.id] : rest } });
  };
  const waiting = workload.roles.filter((r) => r.attention).length;
  if (workload.error) {
    return (
      <div className="workload">
        <div className="row head bad" title={workload.file}>
          <span className="name">invalid workload file</span>
          <button className="more" onClick={() => askRemoveWorkload(workload)} title="Remove this file from the menu">×</button>
        </div>
        <div className="error">{workload.error}</div>
      </div>
    );
  }
  return (
    <div className={`workload ${active ? 'active' : ''}`}>
      <div
        className="row head"
        title={active ? workload.file : `${workload.file}\nClick to show this workload and its panels`}
        aria-current={active ? 'true' : undefined}
        onClick={() => { if (active) setFolded(!folded); else { setFolded(false); void switchWorkload(workload.id); } }}
        onContextMenu={(e) => showMenu(e, workloadMenu(workload))}
      >
        <span className="caret">{closed ? '▸' : '▾'}</span>
        <span className="name">{workload.id}</span>
        {waiting > 0 && <span className="needs-badge" role="status" title={`${waiting} role${waiting > 1 ? 's' : ''} waiting for you`}>{waiting} need{waiting > 1 ? '' : 's'} you</span>}
        <span className={`count ${up ? 'some' : ''}`}>{up}/{workload.roles.length} up</span>
        <button className="more" onClick={(e) => showMenu(e, workloadMenu(workload))} title="layouts and lifecycle">⋯</button>
      </div>
      {!closed && (
        <>
          {workload.roles.map((role) => <RoleRow key={role.id} workload={workload} role={role} />)}
          <div className="sub">views · read-only</div>
          <div className="row leaf" onClick={() => openFlow(workload.id)} title="Who messages whom, who keeps the board, who uses which folder">
            <span className="icon flow" /><span className="name">flow</span><span className="act">messages and data</span>
          </div>
          {(workload.board || workload.state.length > 0) && <div className="sub">project files · read-only</div>}
          {workload.board && (
            <div className="row leaf" onClick={() => openBoard(workload.id)} title={workload.board.rel}>
              <span className="icon board" /><span className="name">board</span>
            </div>
          )}
          {workload.state.map((s) => (
            <div key={s.key} className="row leaf" onClick={() => openFiles(workload.id, s.key)} title={s.rel}>
              <span className="icon" /><span className="name">{s.key}</span><span className="act">{s.rel}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function otherMenu(other: OtherTerminal, isOpen: boolean): MenuItem[] {
  return [
    { label: isOpen ? 'Focus panel' : 'Open panel', run: () => openTerminal(other.terminalId, other.session) },
    { label: 'Maximize / restore', run: () => toggleMaximize(other.terminalId), disabled: !isOpen },
    { label: 'Close panel (detach only)', run: () => closePanel(other.terminalId), disabled: !isOpen },
    { label: '', separator: true },
    { label: 'Remove terminal… (ends the session)', danger: true, run: () => askRemoveOther(other, () => closePanel(other.terminalId)) },
  ];
}

function OtherRow({ other }: { other: OtherTerminal }): React.ReactElement {
  const isOpen = useStore((s) => s.openPanels.includes(other.terminalId));
  const menu = (e: React.MouseEvent): void => showMenu(e, otherMenu(other, isOpen));
  return (
    <div className="row role other" onClick={() => openTerminal(other.terminalId, other.session)} onContextMenu={menu} title={`tmux socket ${other.socket}`}>
      <span className={`dot ${other.runtime}`} />
      <span className="name">{other.session}</span>
      <span className="act">{other.command}</span>
      <button className="more" onClick={menu} title="close the panel, or remove the terminal">⋯</button>
      <span className={`open-mark ${isOpen ? 'on' : ''}`} />
    </div>
  );
}

export function Tree(): React.ReactElement {
  const snapshot = useStore((s) => s.snapshot);
  const adding = useStore((s) => s.addingWorkload);
  const setAdding = (addingWorkload: boolean): void => useStore.getState().set({ addingWorkload });
  if (!snapshot) return <div className="tree"><div className="note">connecting…</div></div>;
  return (
    <div className="tree">
      {snapshot.workloads.length === 0 && (
        <div className="note">No workloads yet. Add one with the + beside Workloads, or start one with <code>wrk up path/to/workload.yaml</code>; it appears here by itself.</div>
      )}
      {snapshot.workloads.map((w) => <WorkloadNode key={w.id} workload={w} />)}
      {adding && (
        <NewWorkload onClose={() => setAdding(false)} onDone={(made, created) => {
          setAdding(false);
          // The answer may arrive before the menu has heard of the new file: fetch the list, then move to it.
          api.get<Snapshot>('/api/workloads').then((list) => {
            applySnapshot(list);
            const added = list.workloads.find((w) => w.file === made.id && !w.error);
            if (added) void switchWorkload(added.id);
          }, () => undefined);
          toast(created ? `Created ${made.path}. Nothing is started: edit it under Config, then start its roles from its ⋯ menu.` : `Added ${made.path} to the menu.`);
        }} />
      )}
      <div className="section">
        <span>Other terminals</span>
        <button className="more" aria-label="New shell" title="New shell: start a shell in a new tmux session and open it" onClick={() => spinShell((made) => openTerminal(made.terminalId, made.session))}>+</button>
      </div>
      {snapshot.others.length === 0 && <div className="note">None on tmux socket “{snapshot.socket}”. The + starts a shell.</div>}
      {snapshot.others.map((o) => <OtherRow key={o.terminalId} other={o} />)}
    </div>
  );
}
