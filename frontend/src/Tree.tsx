// The session tree: workloads, their roles, their read-only project files, other terminals.
import { useState } from 'react';
import type { OtherTerminal, RoleView, WorkloadView } from '../../shared/src/protocol.js';
import { applyPreset, closePanel, openBoard, openFiles, openTerminal, toggleMaximize } from './dock.js';
import { askLifecycle, useStore, type MenuItem } from './store.js';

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
      label: `Layout: ${PRESET_NAMES[layout]}`, run: () => applyPreset(workload, layout),
    })),
    { label: '', separator: true },
    { label: 'Start default roles…', run: () => askLifecycle('up', workload.id, [], `the default roles of ${workload.id}`) },
    { label: 'Stop the whole workload…', danger: true, disabled: up === 0, run: () => askLifecycle('down', workload.id, [], `all of ${workload.id}`) },
  ];
}

function RoleRow({ workload, role }: { workload: WorkloadView; role: RoleView }): React.ReactElement {
  const isOpen = useStore((s) => s.openPanels.includes(role.terminalId));
  const focused = useStore((s) => s.focusedPanel === role.terminalId);
  const activity = role.runtime === 'exited' ? `exited${role.exitStatus === null ? '' : ` ${role.exitStatus}`}`
    : role.runtime === 'missing' ? 'not running' : role.activity === 'unknown' ? '' : role.activity;
  return (
    <div
      className={`row role ${focused ? 'focused' : ''} ${role.runtime}`}
      onClick={() => { useStore.getState().set({ activeWorkload: workload.id }); openTerminal(role.terminalId, role.id); }}
      onContextMenu={(e) => showMenu(e, roleMenu(workload, role, isOpen))}
      title={role.kind === 'claude' ? `claude --name ${role.name}` : 'shell'}
    >
      <span className={`dot ${role.runtime}`} />
      <span className="name">{role.id}</span>
      {role.kind === 'shell' && <span className="kind">sh</span>}
      {role.pin && <span className="kind" title="pinned in presets">pin</span>}
      <span className={`act ${role.runtime === 'up' ? role.activity : role.runtime}`}>{activity}</span>
      <span className={`open-mark ${isOpen ? 'on' : ''}`} title={isOpen ? 'panel open' : 'no panel'} />
    </div>
  );
}

function WorkloadNode({ workload }: { workload: WorkloadView }): React.ReactElement {
  const active = useStore((s) => s.activeWorkload === workload.id);
  const [collapsed, setCollapsed] = useState<boolean | null>(null);
  const up = workload.roles.filter((r) => r.runtime === 'up').length;
  const closed = collapsed ?? (up === 0 && !active);
  if (workload.error) {
    return (
      <div className="workload">
        <div className="row head bad" title={workload.file}><span className="name">invalid workload file</span></div>
        <div className="error">{workload.error}</div>
      </div>
    );
  }
  return (
    <div className={`workload ${active ? 'active' : ''}`}>
      <div
        className="row head"
        title={workload.file}
        onClick={() => { useStore.getState().set({ activeWorkload: workload.id }); setCollapsed(!closed); }}
        onContextMenu={(e) => showMenu(e, workloadMenu(workload))}
      >
        <span className="caret">{closed ? '▸' : '▾'}</span>
        <span className="name">{workload.id}</span>
        <span className={`count ${up ? 'some' : ''}`}>{up}/{workload.roles.length} up</span>
        <button className="more" onClick={(e) => showMenu(e, workloadMenu(workload))} title="layouts and lifecycle">⋯</button>
      </div>
      {!closed && (
        <>
          {workload.roles.map((role) => <RoleRow key={role.id} workload={workload} role={role} />)}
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

function OtherRow({ other }: { other: OtherTerminal }): React.ReactElement {
  const isOpen = useStore((s) => s.openPanels.includes(other.terminalId));
  return (
    <div className="row role" onClick={() => openTerminal(other.terminalId, other.session)} title={`tmux socket ${other.socket}`}>
      <span className={`dot ${other.runtime}`} />
      <span className="name">{other.session}</span>
      <span className="act">{other.command}</span>
      <span className={`open-mark ${isOpen ? 'on' : ''}`} />
    </div>
  );
}

export function Tree(): React.ReactElement {
  const snapshot = useStore((s) => s.snapshot);
  if (!snapshot) return <div className="tree"><div className="note">connecting…</div></div>;
  return (
    <div className="tree">
      <div className="section">Workloads</div>
      {snapshot.workloads.length === 0 && (
        <div className="note">No workloads yet. Start one with <code>wrk up path/to/workload.yaml</code>; it appears here by itself.</div>
      )}
      {snapshot.workloads.map((w) => <WorkloadNode key={w.id} workload={w} />)}
      <div className="section">Other terminals</div>
      {snapshot.others.length === 0 && <div className="note">None on tmux socket “{snapshot.socket}”.</div>}
      {snapshot.others.map((o) => <OtherRow key={o.terminalId} other={o} />)}
    </div>
  );
}
