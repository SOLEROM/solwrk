// The session tree: the workloads on the menu, the roles and read-only project files of the
// one that is shown, and other terminals. Choosing another workload loads its workspace.
import { useCallback, useEffect, useState } from 'react';
import type { FileEntry, OtherTerminal, RoleView, Snapshot, WorkloadView } from '../../shared/src/protocol.js';
import { baseOf, frontsOf } from '../../shared/src/fronts.js';
import { attachCommand } from '../../shared/src/ids.js';
import { SKILLS_MENU_LABEL, WORKLOAD_SKILLS, roleSkillEntries } from '../../shared/src/skillstart.js';
import { teamBadge, teamTargets, teamWord } from '../../shared/src/team.js';
import { uptimeNote, workloadRunState } from '../../shared/src/runstate.js';
import { api } from './api.js';
import { copyText } from './clipboard.js';
import { applyPreset, closePanel, focusPanel, hidePanel, openBoard, openFiles, openFlow, openLog, openRoles, openTerminal, openWorkloadConfig, switchWorkload, toggleMaximize } from './dock.js';
import { NewWorkload } from './NewWorkload.js';
import { useChanged } from './panels.js';
import { startWorkloadSkill } from './skillstart.js';
import { findIn, screenOf } from './terminals.js';
import { applySnapshot, askLifecycle, askRemoveFront, askRemoveLog, askRemoveOther, askRemoveWorkload, askTeam, spinShell, toast, useStore, type MenuItem } from './store.js';

const PRESET_NAMES = { 'mgr-wide': 'Manager focus', grid: 'Worker grid', all: 'All', knowledge: 'Knowledge' } as const;

function showMenu(event: React.MouseEvent, items: MenuItem[]): void {
  event.preventDefault();
  event.stopPropagation();
  useStore.getState().set({ menu: { x: event.clientX, y: event.clientY, items } });
}

/** Put `wrk attach <workload> <role>` on the clipboard, for a normal terminal. */
function copyAttach(workload: WorkloadView, role: RoleView): void {
  const command = attachCommand(workload.id, role.id);
  void copyText(command).then((copied) => {
    if (copied) toast(`Copied: ${command}${role.runtime === 'missing' ? `\n${role.id} is not running: start it before you attach.` : ''}`);
    // No clipboard here (a plain-HTTP address, or the browser refused): show it, selected, to copy by hand.
    else window.prompt('The browser did not allow the copy. Copy the command from here:', command);
  });
}

/** Put what an open terminal shows on the clipboard: the way to copy without holding Shift. */
export function copyScreen(terminalId: string, name: string): void {
  const text = screenOf(terminalId);
  if (!text) {
    toast(`The screen of ${name} is empty: nothing was copied.`, true);
    return;
  }
  void copyText(text).then((copied) => toast(copied
    ? `Copied the screen of ${name} (${text.split('\n').length} lines)`
    : 'The browser did not allow the copy. Hold Shift and drag in the terminal, then right-click the selection and choose Copy.', !copied));
}

function roleMenu(workload: WorkloadView, role: RoleView, isOpen: boolean, isHidden: boolean): MenuItem[] {
  const life = (verb: 'up' | 'down' | 'restart') => () => askLifecycle(verb, workload.id, [role.id], role.id);
  return [
    { label: isOpen ? 'Focus panel' : isHidden ? 'Show panel (where it was)' : 'Open panel', run: () => { openTerminal(role.terminalId, role.id); focusPanel(role.terminalId); } },
    { label: 'Hide panel (keeps its place)', run: () => hidePanel(role.terminalId), disabled: !isOpen },
    { label: 'Maximize / restore', run: () => toggleMaximize(role.terminalId), disabled: !isOpen },
    { label: 'Close panel (detach only)', run: () => closePanel(role.terminalId), disabled: !isOpen },
    { label: 'Copy attach command', run: () => copyAttach(workload, role) },
    { label: 'Copy screen', run: () => copyScreen(role.terminalId, role.id), disabled: !isOpen },
    { label: 'Find in history…', run: () => { openTerminal(role.terminalId, role.id); findIn(role.terminalId); }, disabled: !isOpen || role.runtime === 'missing' },
    { label: '', separator: true },
    { label: role.hasLog || role.logging ? 'Open output log' : 'Open output log (none)', run: () => void switchWorkload(workload.id).then(() => openLog(workload.id, role.id)), disabled: !role.hasLog && !role.logging },
    { label: 'Delete output log…', danger: true, run: () => askRemoveLog(workload.id, role.id, role.logging), disabled: !role.hasLog },
    { label: '', separator: true },
    { label: 'Start role…', run: life('up'), disabled: role.runtime === 'up' },
    { label: 'Restart role…', run: life('restart'), danger: true, disabled: role.runtime === 'missing' },
    { label: 'Stop role…', run: life('down'), danger: true, disabled: role.runtime === 'missing' },
    { label: '', separator: true },
    // Each spins a skill for this workload with this role handed over. Neither starts or stops the role.
    ...roleSkillEntries(role).map((one) => ({ label: one.label, run: () => startWorkloadSkill(one.entry, workload, one.extra) })),
    ...frontItems(workload, role),
  ];
}

/** For a role that is one front of a worker role: a front more, or this one less. Both change the workload file. */
function frontItems(workload: WorkloadView, role: RoleView): MenuItem[] {
  if (role.front === null) return [];
  const base = baseOf(role);
  const busy = workload.id in useStore.getState().team;
  const last = frontsOf(workload.roles, base).length === 1;
  return [
    { label: '', separator: true },
    { label: `Add a front to ${base}…`, disabled: busy, run: () => useStore.getState().set({ addingFront: { workload: workload.id, base } }) },
    { label: last ? `Remove front ${role.front}… (the last one)` : `Remove front ${role.front}…`, danger: true, disabled: busy || last, run: () => askRemoveFront(workload, role, () => closePanel(role.terminalId)) },
  ];
}

/** Read the workload's project again (file, sessions, board, state folders) and show what is there now. */
function refreshWorkload(workload: WorkloadView): Promise<void> {
  return api.post<Snapshot>(`/api/workloads/${workload.id}/refresh`, {}).then(
    (snapshot) => {
      applySnapshot(snapshot);
      const now = snapshot.workloads.find((w) => w.id === workload.id);
      if (now) toast(`Refreshed ${workload.id}: the workload file, the sessions and the project files were read again.`);
      else toast(`${workload.file} does not load as ${workload.id} any more. See the menu for the reason.`, true);
    },
    (e: Error) => toast(`Not refreshed: ${e.message}`, true),
  );
}

function workloadMenu(workload: WorkloadView): MenuItem[] {
  const up = workload.roles.filter((r) => r.runtime !== 'missing').length;
  const busy = workload.id in useStore.getState().team; // one team-wide action at a time
  return [
    ...(['mgr-wide', 'grid', 'all', 'knowledge'] as const).map((layout) => ({
      label: `Layout: ${PRESET_NAMES[layout]}`, run: () => void switchWorkload(workload.id).then(() => applyPreset(workload, layout)),
    })),
    { label: '', separator: true },
    // "Start default roles" says something else than "Start all" only when a role is outside the default set.
    ...(workload.roles.some((r) => !r.defaultUp)
      ? [{ label: 'Start default roles…', disabled: busy, run: () => askLifecycle('up', workload.id, [], `the default roles of ${workload.id}`) }] : []),
    ...(['up', 'restart', 'down'] as const).map((verb) => ({
      label: teamWord(verb).menu, danger: verb !== 'up', disabled: busy || teamTargets(verb, workload.roles).length === 0, run: () => askTeam(verb, workload),
    })),
    { label: '', separator: true },
    { label: 'Refresh', run: () => void refreshWorkload(workload) },
    // Not lifecycle actions: each entry of the submenu spins a skill for this workload. None starts or stops a role.
    { label: SKILLS_MENU_LABEL, items: WORKLOAD_SKILLS.map((entry) => ({ label: entry.label, run: () => startWorkloadSkill(entry, workload) })) },
    { label: '', separator: true },
    { label: up === 0 ? 'Remove from the menu…' : 'Remove from the menu… (stop it first)', danger: true, disabled: up > 0, run: () => askRemoveWorkload(workload) },
  ];
}

/** Where the activity word comes from, for the tooltip. */
const ACTIVITY_HINT: Record<RoleView['activity'], string> = {
  working: '\nworking: in a turn (from Claude hooks)',
  idle: '\nidle: waiting for a prompt or a message (from Claude hooks)',
  active: '\nactive: the terminal printed something just now (not from Claude itself)',
  quiet: '\nquiet: the terminal printed nothing lately (not from Claude itself)',
  unknown: '',
};

/** Under the error of a role that an API error stopped, when the manager has it in hand. */
const FAILED_HINT = 'Nothing waits for your answer: the manager was told and decides. The mark goes when the role starts its next turn (a new prompt or message) or is restarted.';

const LOGGED_HINT = 'Logged: everything this role prints is also written to its output log in the state folder (output_log in the workload file). Open or delete the log from the role\'s menu.';

function RoleRow({ workload, role }: { workload: WorkloadView; role: RoleView }): React.ReactElement {
  const isOpen = useStore((s) => s.openPanels.includes(role.terminalId));
  const focused = useStore((s) => s.focusedPanel === role.terminalId);
  const isHidden = useStore((s) => !isOpen && s.hiddenPanels.includes(role.terminalId));
  // The tooltip tells how long the role has been up. Entering the row draws it again, so the time is the one of now.
  const [, redraw] = useState(0);
  const since = uptimeNote(role, Date.now());
  const failed = role.attention ? null : role.failure;
  const what = role.attention ? `Waiting for you: ${role.attention}` : failed ? `API error: ${failed}\n${FAILED_HINT}` : role.kind === 'claude' ? `claude --name ${role.name}${ACTIVITY_HINT[role.runtime === 'up' ? role.activity : 'unknown']}` : 'shell';
  const activity = role.runtime === 'exited' ? `exited${role.exitStatus === null ? '' : ` ${role.exitStatus}`}`
    : role.runtime === 'missing' ? 'not running' : role.activity === 'unknown' ? '' : role.activity;
  return (
    <div
      className={`row role ${focused ? 'focused' : ''} ${isHidden ? 'hidden-panel' : ''} ${role.runtime} ${role.attention ? 'attention' : failed ? 'failed' : ''}`}
      data-testid={`role-${role.id}`} data-runtime={role.runtime}
      onClick={() => void switchWorkload(workload.id).then(() => { openTerminal(role.terminalId, role.id); focusPanel(role.terminalId); })}
      onContextMenu={(e) => showMenu(e, roleMenu(workload, role, isOpen, isHidden))}
      onMouseEnter={() => redraw((n) => n + 1)}
      title={[what, since, role.logging && LOGGED_HINT, isHidden && 'Panel hidden: click to show it where it was.'].filter(Boolean).join('\n')}
    >
      <span className={`dot ${role.runtime}`} />
      <span className="name">{role.id}</span>
      {role.kind === 'shell' && <span className="kind">sh</span>}
      {role.pin && <span className="kind" title="pinned in presets">pin</span>}
      {role.logging && <span className="kind rec" title={LOGGED_HINT}>log</span>}
      {isHidden && <span className="kind hid" title="The panel is hidden. Click the role to show it where it was.">hidden</span>}
      {role.attention
        ? <span className="act needs" role="status">needs you</span>
        : failed ? <span className="act failed" role="status">API error</span>
        : <span className={`act ${role.runtime === 'up' ? role.activity : role.runtime}`}>{activity}</span>}
      <span className={`open-mark ${isOpen ? 'on' : isHidden ? 'hid' : ''}`} title={isOpen ? 'panel open' : isHidden ? 'panel hidden' : 'no panel'} />
    </div>
  );
}

/** The findings folder of a workload with a scribe: says how many findings wait to be filed. */
function FindingsRow({ workload, rel }: { workload: string; rel: string }): React.ReactElement {
  const [unfiled, setUnfiled] = useState(0);
  const reload = useCallback(() => {
    api.get<FileEntry[]>(`/api/workloads/${workload}/files/findings`).then(
      (list) => setUnfiled(list.filter((f) => f.filed === false).length),
      () => setUnfiled(0), // the folder does not exist yet
    );
  }, [workload]);
  useEffect(reload, [reload]);
  useChanged(workload, 'findings', reload);
  return (
    <div className="row leaf" onClick={() => openFiles(workload, 'findings')} title={unfiled > 0 ? `${rel}\n${unfiled} finding${unfiled > 1 ? 's' : ''} not yet filed by the scribe` : rel}>
      <span className="icon" /><span className="name">findings{unfiled > 0 ? ` (${unfiled} unfiled)` : ''}</span>
      <span className={`act ${unfiled > 0 ? 'unfiled' : ''}`}>{rel}</span>
    </div>
  );
}

function WorkloadNode({ workload }: { workload: WorkloadView }): React.ReactElement {
  const active = useStore((s) => s.activeWorkload === workload.id);
  const folded = useStore((s) => s.tree.folded.includes(workload.id));
  const expandAll = useStore((s) => s.tree.expandAll);
  const run = workloadRunState(workload.roles);
  const team = useStore((s) => s.team[workload.id]);
  // Only the workload that is shown lists its roles, unless "expand all" opened every one.
  const closed = folded || (!active && !expandAll);
  const setFolded = (fold: boolean): void => {
    const { tree, set } = useStore.getState();
    const rest = tree.folded.filter((id) => id !== workload.id);
    set({ tree: { ...tree, folded: fold ? [...rest, workload.id] : rest } });
  };
  const waiting = workload.roles.filter((r) => r.attention).length;
  const logged = workload.roles.filter((r) => r.logging).length;
  const logNote = [
    logged > 0 && `${logged} role${logged > 1 ? 's are' : ' is'} being logged now: everything ${logged > 1 ? 'they print' : 'it prints'} is written to the state folder.`,
    workload.outputLog ? `output_log is on in the workload file (at most ${workload.outputLog.maxKb} kB per role): a role is logged from its next start.`
      : 'output_log is off in the workload file now: a logged role stays logged until it is restarted or stopped.',
  ].filter(Boolean).join('\n');
  const [refreshing, setRefreshing] = useState(false);
  const hasScribe = workload.roles.some((r) => r.id === 'scribe' && r.kind === 'claude');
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
        data-testid={`workload-${workload.id}`}
        title={active ? workload.file : `${workload.file}\nClick to show this workload and its panels`}
        aria-current={active ? 'true' : undefined}
        onClick={() => { if (active) setFolded(!folded); else { setFolded(false); void switchWorkload(workload.id); } }}
        onContextMenu={(e) => showMenu(e, workloadMenu(workload))}
      >
        <span className="caret">{closed ? '▸' : '▾'}</span>
        <span className="name">{workload.id}</span>
        {workload.siblings.length > 0 && <span className="group-badge" title={`Workspace group "${workload.base}" — shared with: ${workload.siblings.join(', ')}`}>group</span>}
        {waiting > 0 && <span className="needs-badge" role="status" title={`${waiting} role${waiting > 1 ? 's' : ''} waiting for you`}>{waiting} need{waiting > 1 ? '' : 's'} you</span>}
        {(workload.outputLog || logged > 0) && <span className={`log-badge ${logged > 0 ? 'on' : ''}`} title={logNote}>log</span>}
        {team && <span className="team-badge" role="status" title="A team-wide action is under way. The lifecycle entries of this workload wait until it has ended.">{teamBadge(team.verb, team.done, team.total)}</span>}
        <span className={`count ${run.stopped ? 'stopped' : run.up ? 'some' : ''}`} title={run.stopped ? 'No role is running. Start roles from the ⋯ menu.' : undefined}>{run.label}</span>
        <button className={`more refresh ${refreshing ? 'busy' : ''}`} data-testid={`workload-refresh-${workload.id}`} aria-label={`Refresh ${workload.id}`} disabled={refreshing}
          title="Refresh: read the workload file, the sessions, the board and the state folders again. Nothing is started or stopped."
          onClick={(e) => { e.stopPropagation(); setRefreshing(true); void refreshWorkload(workload).finally(() => setRefreshing(false)); }}>⟳</button>
        <button className="more" aria-label={`Layouts and lifecycle of ${workload.id}`} onClick={(e) => showMenu(e, workloadMenu(workload))} title="layouts and lifecycle">⋯</button>
      </div>
      {!closed && (
        <>
          {workload.roles.map((role) => <RoleRow key={role.id} workload={workload} role={role} />)}
          <div className="sub">views · read-only</div>
          <div className="row leaf" onClick={() => openFlow(workload.id)} title="Who messages whom, who keeps the board, who uses which folder">
            <span className="icon flow" /><span className="name">flow</span><span className="act">messages and data</span>
          </div>
          <div className="row leaf" data-testid={`roles-view-${workload.id}`} onClick={() => openRoles(workload.id)} title="How each role is defined: its parameters, its boot turn and its prompt">
            <span className="icon roles" /><span className="name">roles</span><span className="act">definitions</span>
          </div>
          <div className="row leaf" data-testid={`workload-config-${workload.id}`} onClick={() => openWorkloadConfig(workload.id)} title={`Edit ${workload.file}`}>
            <span className="icon cfg" /><span className="name">config</span><span className="act">workload file</span>
          </div>
          {(workload.board || workload.state.length > 0) && <div className="sub">project files · read-only</div>}
          {workload.board && (
            <div className="row leaf" onClick={() => openBoard(workload.id)} title={workload.siblings.length > 0 ? `${workload.board.rel}\nShared with: ${workload.siblings.join(', ')}` : workload.board.rel}>
              <span className="icon board" /><span className="name">board</span>
              {workload.siblings.length > 0 && <span className="kind shared">shared</span>}
            </div>
          )}
          {workload.state.map((s) => (s.key === 'findings' && hasScribe
            ? <FindingsRow key={s.key} workload={workload.id} rel={s.rel} />
            : (
              <div key={s.key} className="row leaf" onClick={() => openFiles(workload.id, s.key)} title={s.rel}>
                <span className="icon" /><span className="name">{s.key}</span><span className="act">{s.rel}</span>
              </div>
            )))}
        </>
      )}
    </div>
  );
}

function otherMenu(other: OtherTerminal, isOpen: boolean): MenuItem[] {
  return [
    { label: isOpen ? 'Focus panel' : 'Open panel', run: () => { openTerminal(other.terminalId, other.session); focusPanel(other.terminalId); } },
    { label: 'Maximize / restore', run: () => toggleMaximize(other.terminalId), disabled: !isOpen },
    { label: 'Close panel (detach only)', run: () => closePanel(other.terminalId), disabled: !isOpen },
    { label: 'Copy screen', run: () => copyScreen(other.terminalId, other.session), disabled: !isOpen },
    { label: 'Find in history…', run: () => { openTerminal(other.terminalId, other.session); findIn(other.terminalId); }, disabled: !isOpen },
    { label: '', separator: true },
    { label: 'Remove terminal… (ends the session)', danger: true, run: () => askRemoveOther(other, () => closePanel(other.terminalId)) },
  ];
}

function OtherRow({ other }: { other: OtherTerminal }): React.ReactElement {
  const isOpen = useStore((s) => s.openPanels.includes(other.terminalId));
  const menu = (e: React.MouseEvent): void => showMenu(e, otherMenu(other, isOpen));
  return (
    <div className="row role other" onClick={() => { openTerminal(other.terminalId, other.session); focusPanel(other.terminalId); }} onContextMenu={menu} title={`tmux socket ${other.socket}`}>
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
