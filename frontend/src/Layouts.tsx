// The layouts a user saves under names of their own: their buttons on the bottom bar, beside
// the built-in ones, and the dialog that saves, applies, replaces, renames and deletes them.
// They are stored by the backend, per workload; a layout holds the hidden panels too.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LAYOUTS_MAX, barSplit, cleanName, nameProblem, overrideOf, ownLayouts, sameName, type NamedLayoutInfo } from '../../shared/src/namedlayouts.js';
import type { PresetLayout, WorkloadView } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { applyNamed, applyPreset, saveNamed } from './dock.js';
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

interface Preset { name: string; layout: PresetLayout }

/** The layout of the user's that stands in for this built-in one, if the names are loaded and there is one. */
function standIn(workload: WorkloadView, preset: Preset): NamedLayoutInfo | null {
  const named = store.getState().namedLayouts;
  return named?.workload === workload.id && named.error === null ? overrideOf(preset.name, named.items) : null;
}

/** What a built-in layout's button does: the user's layout saved under its name, else the built-in arrangement. */
export function applyBarLayout(workload: WorkloadView, preset: Preset): void {
  const mine = standIn(workload, preset);
  if (mine) applyLayout(workload.id, mine.name);
  else applyPreset(workload, preset.layout);
}

/** The built-in layouts of the bar. One that the user saved an arrangement over is marked, and applies that. */
export function PresetButtons({ workload, presets }: { workload: WorkloadView; presets: Preset[] }): React.ReactElement {
  useStore((s) => s.namedLayouts); // drawn again when a layout is saved over a built-in one, or deleted
  const menu = (e: React.MouseEvent, preset: Preset, mine: NamedLayoutInfo | null): void => {
    if (workload.error) return; // no layouts dialog for a file that does not load
    e.preventDefault();
    store.setState({
      menu: {
        x: e.clientX, y: e.clientY,
        items: mine ? [
          { label: `Apply "${preset.name}" (yours)`, run: () => applyLayout(workload.id, mine.name) },
          { label: 'Apply the built-in layout', run: () => applyPreset(workload, preset.layout) },
          { label: 'Replace with the current arrangement…', run: () => openDialog({ name: mine.name, mode: 'update' }) },
          { label: '', separator: true },
          { label: 'Bring the built-in back…', danger: true, run: () => openDialog({ name: mine.name, mode: 'delete' }) },
        ] : [
          { label: `Apply "${preset.name}"`, run: () => applyPreset(workload, preset.layout) },
          { label: 'Replace with the current arrangement…', run: () => openDialog({ name: preset.name, mode: 'builtin' }) },
        ],
      },
    });
  };
  return (
    <>
      {presets.map((p) => {
        const mine = standIn(workload, p);
        return (
          <button key={p.name} className={mine ? 'preset replaced' : 'preset'}
            title={mine
              ? `Your arrangement, saved ${savedAt(mine.at)} in place of the built-in "${p.name}".\nClick to apply · right-click for the built-in one, to replace it or to bring the built-in back`
              : workload.error ? undefined : `Built-in layout "${p.name}".\nClick to apply · right-click to put your own arrangement in its place`}
            onClick={() => applyBarLayout(workload, p)} onContextMenu={(e) => menu(e, p, mine)}>{p.name}</button>
        );
      })}
    </>
  );
}

/**
 * The part of the bottom bar left of the spacer: one button per named layout, as many as there is
 * room for. `reserved`: the names of the built-in layouts; a layout saved under one has that button.
 */
export function NamedLayoutButtons({ workload, reserved }: { workload: string; reserved: string[] }): React.ReactElement | null {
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
  const own = ownLayouts(named.items, reserved);
  const { shown, more } = barSplit(own, room);
  if (own.length === 0) return null;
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
  workload: string; layout: NamedLayoutInfo; others: string[]; /** The built-in layouts' names. */ reserved: string[]; mode: RowMode | null; busy: boolean;
  onMode: (mode: RowMode | null) => void; run: (work: Promise<unknown>, done?: string) => void; onApply: () => void;
  index: number; count: number;
}): React.ReactElement {
  const [to, setTo] = useState(layout.name);
  useEffect(() => { if (mode === 'rename') setTo(layout.name); }, [mode, layout.name]);
  const builtIn = reserved.some((r) => sameName(r, layout.name)); // this one stands in for a built-in layout
  // Its own name is free to it, in other capitals too; another built-in's name is not taken by a rename.
  const problem = mode === 'rename' ? nameProblem(to, others, reserved.filter((r) => !sameName(r, layout.name))) : null;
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
      : run(api.post<NamedLayoutInfo[]>(`${url(workload)}/remove`, { name: layout.name }).then((items) => setList(workload, items)), builtIn ? `Layout "${layout.name}" deleted: the built-in one is back` : `Layout "${layout.name}" deleted`));
    return (
      <li className="asking">
        <span className="ask">{update
          ? <>Replace <b>{layout.name}</b> with the arrangement as it is now? What it holds is lost.</>
          : builtIn ? <>Delete <b>{layout.name}</b>? Your arrangement cannot be brought back; the built-in layout takes its button again.</>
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
      {builtIn && <span className="tag" title="It has the button of the built-in layout of this name. Delete or rename it and the built-in one is back.">replaces built-in</span>}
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
  const [asking, setAsking] = useState(false); // whether to take the place of a built-in layout
  const open = dialog !== null;
  const askFor = dialog?.mode === 'builtin' ? dialog.name ?? null : null; // opened from a built-in layout's button
  useEffect(() => {
    if (!open) return undefined;
    setName(askFor ?? '');
    setAsking(askFor !== null);
    setError(null);
    setBusy(false);
    loadNamedLayouts(workload); // another window may have changed them
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') store.setState({ layoutsDialog: null }); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, workload, askFor]);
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
  const own = ownLayouts(items, reserved);
  const existing = items.find((l) => sameName(l.name, clean));
  const problem = name === '' ? null : nameProblem(name, []);
  const builtIn = existing ? undefined : reserved.find((r) => sameName(r, clean)); // a built-in layout nothing was saved over yet
  const full = !existing && items.length >= LAYOUTS_MAX;
  const save = (): void => {
    if (busy || clean === '' || problem || full || listError !== null) return;
    if (existing) setMode(existing.name, 'update'); // replacing is asked for on the layout's own row
    else if (builtIn !== undefined) setAsking(true); // taking a built-in layout's button is asked for first
    else run(saveNamed(workload, clean, false), `Layout "${clean}" saved for ${workload}`, close);
  };
  const saveOver = (): void => {
    if (busy || builtIn === undefined || full || listError !== null) return;
    setAsking(false);
    run(saveNamed(workload, builtIn, false), `Layout "${builtIn}" saved for ${workload}: it replaces the built-in one`, close);
  };
  /** A layout picked below the name: its name goes to the field, and the question whether to replace it is asked. */
  const saveOverOne = (of: string): void => {
    setName(of);
    setError(null);
    const mine = items.find((l) => sameName(l.name, of));
    setAsking(!mine);
    if (mine) setMode(mine.name, 'update');
  };
  const ask = asking && builtIn !== undefined && !full && listError === null;

  return (
    <div className="scrim" onClick={close}>
      <div className="dialog layouts-dialog" role="dialog" aria-label={`Layouts of ${workload}`} onClick={(e) => e.stopPropagation()}>
        <h3>Layouts of {workload}</h3>
        <p>A layout is the arrangement of the panels as it is now, the hidden panels with their places. Saving one starts or stops nothing. Type a name for a new layout, or pick one below to save over it.</p>
        <form className="save" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input autoFocus={dialog.mode === undefined} spellCheck={false} placeholder="Name for a new layout" aria-label="Name for the current arrangement"
            aria-invalid={problem !== null} value={name} onChange={(e) => { setName(e.target.value); setError(null); setAsking(false); }} />
          <button type="submit" className={existing || builtIn !== undefined ? '' : 'primary'} disabled={busy || clean === '' || problem !== null || full || listError !== null || ask}>
            {existing ? `Replace "${existing.name}"…` : builtIn !== undefined ? `Replace built-in "${builtIn}"…` : 'Save as new'}
          </button>
        </form>
        <div className="save-over" role="group" aria-label="Save over a layout">
          <span className="label">Save over</span>
          {reserved.map((r) => {
            const mine = overrideOf(r, items);
            return (
              <button key={r} type="button" className={`chip built-in${mine ? ' replaced' : ''}${sameName(r, clean) ? ' on' : ''}`} disabled={busy || listError !== null}
                aria-label={`Save over ${r}`} aria-pressed={sameName(r, clean)}
                title={mine ? `Built-in layout "${r}", now your arrangement: save the current one over it` : `Built-in layout "${r}": put the current arrangement in its place`}
                onClick={() => saveOverOne(mine?.name ?? r)}>{r}</button>
            );
          })}
          {own.length > 0 && <span className="sep" aria-hidden="true" />}
          {own.map((l) => (
            <button key={l.name} type="button" className={`chip${sameName(l.name, clean) ? ' on' : ''}`} disabled={busy}
              aria-label={`Save over ${l.name}`} aria-pressed={sameName(l.name, clean)}
              title={`Your layout "${l.name}", saved ${savedAt(l.at)}: save the current arrangement over it`}
              onClick={() => saveOverOne(l.name)}>{l.name}</button>
          ))}
        </div>
        {problem && <p className="bad" role="alert">{problem}</p>}
        {!problem && builtIn !== undefined && !ask && <p>"{builtIn}" is a built-in layout. Saved under its name, your arrangement takes its button for {workload}; that is asked once more.</p>}
        {!problem && ask && (
          <p className="ask-builtin">
            <span>Put the arrangement as it is now in place of the built-in <b>{builtIn}</b> for {workload}? Its button then shows yours, as you saved it; delete your layout and the built-in one is back.</span>
            <button className="primary" autoFocus disabled={busy} onClick={saveOver}>Replace</button>
            <button onClick={() => setAsking(false)}>Cancel</button>
          </p>
        )}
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
