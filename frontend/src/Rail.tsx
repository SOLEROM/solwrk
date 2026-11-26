// The left menu: one list of views, with the workload tree nested under Workloads.
// Workloads is the terminal workspace; Skills, Config and Help each fill the workspace instead.
import { ASSIST_VIEWS, selectView, type AssistView } from './dock.js';
import { useStore } from './store.js';
import { Tree } from './Tree.js';

type View = AssistView | 'workloads';

const ICONS: Record<View, React.ReactElement> = {
  workloads: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
      <path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5" />
    </>
  ),
  skills: (
    <>
      <rect x="3.5" y="11.5" width="7" height="7" />
      <rect x="10.5" y="11.5" width="7" height="7" />
      <rect x="3.5" y="4.5" width="7" height="7" />
      <rect x="13.5" y="2.5" width="7" height="7" transform="rotate(8 17 6)" />
    </>
  ),
  config: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8" />
      <circle cx="12" cy="12" r="6.6" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.4 9.4a2.7 2.7 0 1 1 3.9 2.4c-.8.5-1.3 1-1.3 2.1" />
      <path d="M12 17.1v.2" />
    </>
  ),
};

function RailButton({ view, label }: { view: View; label: string }): React.ReactElement {
  const selected = useStore((s) => (s.assist ?? 'workloads') === view);
  return (
    <button className={selected ? 'selected' : ''} aria-pressed={selected} onClick={() => selectView(view === 'workloads' ? null : view)} title={label}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {ICONS[view]}
      </svg>
      <span>{label}</span>
    </button>
  );
}

const TOOL_ICONS = {
  add: 'M12 5.5v13M5.5 12h13',
  expand: 'M7 5.5l5 5 5-5M7 13.5l5 5 5-5',
  fold: 'M7 10.5l5-5 5 5M7 18.5l5-5 5 5',
} as const;

function ToolButton({ icon, label, onClick }: { icon: keyof typeof TOOL_ICONS; label: string; onClick: () => void }): React.ReactElement {
  return (
    <button className="tool" aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={TOOL_ICONS[icon]} />
      </svg>
    </button>
  );
}

/** The buttons in the Workloads heading: add a workload, expand every workload, fold every workload. */
function TreeTools(): React.ReactElement {
  const show = (patch: Parameters<ReturnType<typeof useStore.getState>['set']>[0]): void => {
    selectView(null); // the tree belongs to the Workloads view
    useStore.getState().set(patch);
  };
  const ids = (): string[] => (useStore.getState().snapshot?.workloads ?? []).map((w) => w.id);
  return (
    <div className="tools">
      <ToolButton icon="add" label="Add workload: create one, or add a workload file that exists" onClick={() => show({ addingWorkload: true })} />
      <ToolButton icon="expand" label="Expand all workloads" onClick={() => show({ tree: { expandAll: true, folded: [] } })} />
      <ToolButton icon="fold" label="Fold all workloads" onClick={() => show({ tree: { expandAll: false, folded: ids() } })} />
    </div>
  );
}

/**
 * The whole left menu, one list: Workloads with its tree nested under it, then Skills,
 * Config and Help. `collapsed` turns it into an icon strip; the last row folds and unfolds it.
 */
export function Rail({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }): React.ReactElement {
  const label = collapsed ? 'Expand the menu' : 'Collapse the menu';
  return (
    <nav className="rail" aria-label="Views">
      <div className="items">
        <div className="rail-head">
          <RailButton view="workloads" label="Workloads" />
          <TreeTools />
        </div>
        <div className="tree-nest"><Tree /></div>
        {ASSIST_VIEWS.map((v) => <RailButton key={v.id} view={v.id} label={v.label} />)}
      </div>
      <button className="fold" aria-expanded={!collapsed} aria-label={label} onClick={onToggle} title={label}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={collapsed ? 'M7 6l6 6-6 6M13 6l6 6-6 6' : 'M11 6l-6 6 6 6M17 6l-6 6 6 6'} />
        </svg>
        <span>Collapse</span>
      </button>
    </nav>
  );
}
