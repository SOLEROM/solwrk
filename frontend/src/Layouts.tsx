// The layouts a user saves under names of their own: their buttons on the bottom bar, beside
// the built-in ones, and the dialog that saves, applies, replaces, renames and deletes them.
// They are stored by the backend, per workload; a layout holds the hidden panels too.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LAYOUTS_MAX, barSplit, cleanName, nameProblem, sameName, type NamedLayoutInfo } from '../../shared/src/namedlayouts.js';
import { api } from './api.js';
import { applyNamed, saveNamed } from './dock.js';
import { store, toast, useStore, type LayoutsDialog } from './store.js';

/** How many named layouts get a button on the bar at most; the others are in the dialog. */
const BAR_ROOM = 4;
/** The bar holds more than it has room for: something is cut off at its end, or a hint is cut short. */
const crowded = (bar: HTMLElement): boolean =>
  bar.scrollWidth > bar.clientWidth || [...bar.querySelectorAll<HTMLElement>('.hint')].some((hint) => hint.scrollWidth > hint.clientWidth);
const url = (workload: string): string => `/api/named-layouts/${encodeURIComponent(workload)}`;
const setList = (workload: string, items: NamedLayoutInfo[]): void => store.setState({ namedLayouts: { workload, items, error: null } });
const openDialog = (dialog: LayoutsDialog = {}): void => store.setState({ menu: null, layoutsDialog: dialog });
const savedAt = (at: number): string => (at > 0 ? new Date(at).toLocaleString() : 'time not known');

/** Fetch the names for the bar. A failure is kept and shown there, with a way to try again. */
export function loadNamedLayouts(workload: string): void {
  api.get<NamedLayoutInfo[]>(url(workload)).then(
    (items) => { if (store.getState().activeWorkload === workload) setList(workload, items); },
    (err: Error) => { if (store.getState().activeWorkload === workload) store.setState({ namedLayouts: { workload, items: [], error: err.message } }); },
  );
}

export function applyLayout(workload: string, name: string): void {
  applyNamed(workload, name).catch((err: Error) => {
    toast(`Layout "${name}" not applied: ${err.message}`, true);
    loadNamedLayouts(workload); // it may have been renamed or deleted in another window
  });
}

/** The part of the bottom bar left of the spacer: one button per named layout, as many as there is room for. */
export function NamedLayoutButtons({ workload }: { workload: string }): React.ReactElement | null {
  const named = useStore((s) => s.namedLayouts);
  const mark = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(BAR_ROOM);
  useEffect(() => {
    store.setState({ namedLayouts: null, layoutsDialog: null }); // the other workload's
    loadNamedLayouts(workload);
  }, [workload]);
  // The bar must keep its buttons at the right and its hints: in a narrow window, or with long
  // names, fewer layouts get a button. Measured before the browser paints, one less at a time.
  useEffect(() => {
    const again = (): void => setRoom(BAR_ROOM);
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, []);
  useEffect(() => setRoom(BAR_ROOM), [named]);
  useLayoutEffect(() => {
    const bar = mark.current?.parentElement;
    if (bar && room > 0 && crowded(bar)) setRoom(room - 1);
  });
  if (!named || named.workload !== workload) return null;
  if (named.error !== null) {
    return <button className="danger" title={`The named layouts of ${workload} could not be loaded: ${named.error}`} onClick={() => loadNamedLayouts(workload)}>Layouts not loaded · retry</button>;
  }
  const { shown, more } = barSplit(named.items, room);
  if (named.items.length === 0) return null;
  // No room for any: only the mark this component measures by stays; "Manage (n)…" at the right leads to them.
  if (shown.length === 0) return <span className="bar-sep" aria-hidden="true" ref={mark} />;
  const menu = (e: React.MouseEvent, name: string): void => {
    e.preventDefault();
    store.setState({
      menu: {
        x: e.clientX, y: e.clientY,
        items: [
          { label: `Apply "${name}"`, run: () => applyLayout(workload, name) },
          { label: 'Replace with the current arrangement…', run: () => openDialog({ name, mode: 'update' }) },
          { label: 'Rename…', run: () => openDialog({ name, mode: 'rename' }) },
          { label: '', separator: true },
          { label: 'Delete…', danger: true, run: () => openDialog({ name, mode: 'delete' }) },
        ],
      },
    });
  };
  return (
    <>
      <span className="bar-sep" aria-hidden="true" ref={mark} />
      {shown.map((l) => (
        <button key={l.name} className="named-layout" title={`Your layout "${l.name}", saved ${savedAt(l.at)}.\nClick to apply · right-click to replace, rename or delete`}
          onClick={() => applyLayout(workload, l.name)} onContextMenu={(e) => menu(e, l.name)}>{l.name}</button>
      ))}
      {more > 0 && <button className="more-layouts" title={`${more} more of your layouts: open the list`} onClick={() => openDialog()}>+{more} more…</button>}
    </>
  );
}

/** The right part of the bar: the way into the dialog. */
export function LayoutActions({ workload }: { workload: string }): React.ReactElement {
  const count = useStore((s) => (s.namedLayouts?.workload === workload ? s.namedLayouts.items.length : 0));
  return (
    <>
      {count > 0 && <button title={`Your ${count} named layout${count === 1 ? '' : 's'} of ${workload}: apply, replace, rename, delete`} onClick={() => openDialog()}>Manage ({count})…</button>}
      <button title="Store the current arrangement under a name" onClick={() => openDialog()}>Save layout…</button>
    </>
  );
}

type RowMode = NonNullable<LayoutsDialog['mode']>;

function Row({ workload, layout, others, reserved, mode, busy, onMode, run, onApply, index, count }: {
  workload: string; layout: NamedLayoutInfo; others: string[]; reserved: string[]; mode: RowMode | null; busy: boolean;
  onMode: (mode: RowMode | null) => void; run: (work: Promise<unknown>, done?: string) => void; onApply: () => void;
  index: number; count: number;
}): React.ReactElement {
  const [to, setTo] = useState(layout.name);
  useEffect(() => { if (mode === 'rename') setTo(layout.name); }, [mode, layout.name]);
  const problem = mode === 'rename' ? nameProblem(to, others, reserved) : null;
  const same = cleanName(to) === layout.name;
  if (mode === 'rename') {
    const submit = (): void => {
      if (problem || busy) return;
      if (same) onMode(null);
      else run(api.post<NamedLayoutInfo[]>(`${url(workload)}/rename`, { from: layout.name, to }).then((items) => setList(workload, items)));
    };
    return (
      <li className="editing">
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input autoFocus spellCheck={false} aria-label={`New name for ${layout.name}`} aria-invalid={problem !== null} value={to}
            onChange={(e) => setTo(e.target.value)} onFocus={(e) => e.target.select()} />
          <button type="submit" className="primary" disabled={busy || problem !== null}>Rename</button>
          <button type="button" onClick={() => onMode(null)}>Cancel</button>
        </form>
        {problem && <p className="bad" role="alert">{problem}</p>}
      </li>
    );
  }
  if (mode === 'update' || mode === 'delete') {
    const update = mode === 'update';
    const act = (): void => (update
      ? run(saveNamed(workload, layout.name, true), `Layout "${layout.name}" replaced with the current arrangement`)
      : run(api.post<NamedLayoutInfo[]>(`${url(workload)}/remove`, { name: layout.name }).then((items) => setList(workload, items)), `Layout "${layout.name}" deleted`));
    return (
      <li className="asking">
        <span className="ask">{update
          ? <>Replace <b>{layout.name}</b> with the arrangement as it is now? What it holds is lost.</>
          : <>Delete <b>{layout.name}</b>? It cannot be brought back.</>}</span>
        <button className="danger" autoFocus disabled={busy} onClick={act}>{update ? 'Replace' : 'Delete'}</button>
        <button onClick={() => onMode(null)}>Cancel</button>
      </li>
    );
  }
  const reorder = (direction: -1 | 1): void => {
    run(api.post<NamedLayoutInfo[]>(`${url(workload)}/reorder`, { name: layout.name, direction }).then((items) => setList(workload, items)));
  };
  return (
    <li>
      <span className="reorder-buttons">
        <button disabled={busy || index === 0} title="Move up" onClick={() => reorder(-1)}>&#x25B2;</button>
        <button disabled={busy || index === count - 1} title="Move down" onClick={() => reorder(1)}>&#x25BC;</button>
      </span>
      <span className="name" title={layout.name}>{layout.name}</span>
      <span className="at">{savedAt(layout.at)}</span>
      <button disabled={busy} title="Show this arrangement" onClick={onApply}>Apply</button>
      <button disabled={busy} title="Store the current arrangement under this name" onClick={() => onMode('update')}>Replace</button>
      <button disabled={busy} onClick={() => onMode('rename')}>Rename</button>
      <button disabled={busy} className="danger" onClick={() => onMode('delete')}>Delete</button>
    </li>
  );
}

/** The dialog with every named layout of the workload. `reserved`: the names of the built-in layouts on the bar. */
export function LayoutsDialogView({ workload, reserved }: { workload: string; reserved: string[] }): React.ReactElement | null {
  const dialog = useStore((s) => s.layoutsDialog);
  const named = useStore((s) => s.namedLayouts);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = dialog !== null;
  useEffect(() => {
    if (!open) return undefined;
    setName('');
    setError(null);
    setBusy(false);
    loadNamedLayouts(workload); // another window may have changed them
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') store.setState({ layoutsDialog: null }); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, workload]);
  if (!dialog) return null;

  const items = named?.workload === workload ? named.items : [];
  const listError = named?.workload === workload ? named.error : null;
  const close = (): void => store.setState({ layoutsDialog: null });
  const setMode = (of: string, mode: RowMode | null): void => { setError(null); store.setState({ layoutsDialog: mode ? { name: of, mode } : {} }); };
  /** Run one change: errors are shown in the dialog, and the list is fetched again, since it may be stale. */
  const run = (work: Promise<unknown>, done?: string, then: () => void = () => store.setState({ layoutsDialog: {} })): void => {
    setBusy(true);
    setError(null);
    work.then(
      () => { setBusy(false); if (done) toast(done); then(); },
      (err: Error) => { setBusy(false); setError(err.message); loadNamedLayouts(workload); },
    );
  };

  const clean = cleanName(name);
  const existing = items.find((l) => sameName(l.name, clean));
  const problem = name === '' ? null : nameProblem(name, [], reserved);
  const full = !existing && items.length >= LAYOUTS_MAX;
  const save = (): void => {
    if (busy || clean === '' || problem || full || listError !== null) return;
    if (existing) setMode(existing.name, 'update'); // replacing is asked for on the layout's own row
    else run(saveNamed(workload, clean, false), `Layout "${clean}" saved for ${workload}`, close);
  };

  return (
    <div className="scrim" onClick={close}>
      <div className="dialog layouts-dialog" role="dialog" aria-label={`Layouts of ${workload}`} onClick={(e) => e.stopPropagation()}>
        <h3>Layouts of {workload}</h3>
        <p>A layout is the arrangement of the panels as it is now, the hidden panels with their places. Saving one starts or stops nothing.</p>
        <form className="save" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input autoFocus={dialog.mode === undefined} spellCheck={false} placeholder="Name for the current arrangement" aria-label="Name for the current arrangement"
            aria-invalid={problem !== null} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} />
          <button type="submit" className={existing ? '' : 'primary'} disabled={busy || clean === '' || problem !== null || full || listError !== null}>
            {existing ? `Replace "${existing.name}"…` : 'Save as new'}
          </button>
        </form>
        {problem && <p className="bad" role="alert">{problem}</p>}
        {!problem && existing && <p>A layout named "{existing.name}" exists. Replacing it is asked once more below.</p>}
        {!problem && full && <p className="bad" role="alert">A workload can have at most {LAYOUTS_MAX} named layouts. Delete one first.</p>}
        {error && <p className="bad" role="alert">{error}</p>}
        {listError !== null && <p className="bad" role="alert">The layouts could not be loaded: {listError} <button onClick={() => loadNamedLayouts(workload)}>Retry</button></p>}
        {listError === null && (items.length === 0
          ? <p className="none">{named?.workload === workload ? 'No named layouts yet.' : 'Loading…'}</p>
          : (
            <ul className="layout-list">
              {items.map((l, i) => (
                <Row key={l.name} workload={workload} layout={l} reserved={reserved} busy={busy}
                  others={items.filter((o) => o !== l).map((o) => o.name)}
                  mode={dialog.name !== undefined && dialog.mode !== undefined && sameName(dialog.name, l.name) ? dialog.mode : null}
                  onMode={(mode) => setMode(l.name, mode)} run={run}
                  onApply={() => run(applyNamed(workload, l.name), undefined, close)}
                  index={i} count={items.length} />
              ))}
            </ul>
          ))}
        <div className="buttons">
          <span className="count">{items.length} of {LAYOUTS_MAX}</span>
          <button onClick={close}>Close</button>
        </div>
      </div>
    </div>
  );
}
