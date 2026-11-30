// Read-only information panels: the folded board, and a workload's state folders.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { boardFooter } from '../../shared/src/boardfooter.js';
import {
  EMPTY_VIEW, NONE_LABEL, OWNER_FIELD, activeFilters, applyView, cellText, countText, facet, isDefault, isFiltered, nextSort, parseView,
  toggle, type BoardViewState, type FacetValue,
} from '../../shared/src/boardview.js';
import type { BoardView, FileContent, FileEntry } from '../../shared/src/protocol.js';
import { STATE_SEARCH, lineMatches, stateQuery } from '../../shared/src/statesearch.js';
import { api } from './api.js';
import { ConfigPanel } from './Config.js';
import { assistLabel, openFiles } from './dock.js';
import { HelpPanel } from './Help.js';
import { renderMarkdown } from './markdown.js';
import { SkillsPanel } from './Skills.js';
import { HitText, StateSearchBox, StateSearchResults, onJump, requestJump, searching, takeJump, useStateSearch, type FilePlace } from './StateSearch.js';
import { CHANGED, useStore } from './store.js';

/** Reload when the backend reports a change to this workload's `what`. */
export function useChanged(workload: string, what: string, reload: () => void): void {
  useEffect(() => {
    const on = (event: Event): void => {
      const detail = (event as CustomEvent<{ workload: string; what: string }>).detail;
      if (detail.workload === workload && detail.what === what) reload();
    };
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, [workload, what, reload]);
}

const VIEW_KEY = 'solwrk.board.'; // + the workload: the board view is remembered per workload and per browser
const loadView = (workload: string): BoardViewState => {
  try { return parseView(window.localStorage.getItem(VIEW_KEY + workload)); } catch { return EMPTY_VIEW; }
};
const saveView = (workload: string, view: BoardViewState): void => {
  try {
    if (isDefault(view)) window.localStorage.removeItem(VIEW_KEY + workload);
    else window.localStorage.setItem(VIEW_KEY + workload, JSON.stringify(view));
  } catch { /* not remembered, still applied */ }
};

/** A front field that is the owner or the status has its filter already. */
const frontOffered = (frontField: string): boolean => frontField !== OWNER_FIELD && frontField !== 'status';

/** One filter as a drop-down: every value, or the rows with one value. */
function FacetSelect({ name, values, chosen, onChange }: {
  name: string; values: FacetValue[]; chosen: string[]; onChange: (next: string[]) => void;
}): React.ReactElement {
  return (
    <select aria-label={`Filter by ${name}`} className={chosen.length > 0 ? 'on' : ''}
      value={chosen.length > 0 ? `=${chosen[0]}` : '*'} onChange={(e) => onChange(e.target.value === '*' ? [] : [e.target.value.slice(1)])}>
      <option value="*">{name}: all</option>
      {values.map((f) => <option key={f.value} value={`=${f.value}`}>{f.value || NONE_LABEL} ({f.count})</option>)}
    </select>
  );
}

export function BoardPanel({ workload }: { workload: string }): React.ReactElement {
  const [board, setBoard] = useState<BoardView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [stored, setStored] = useState<{ workload: string; view: BoardViewState }>(() => ({ workload, view: loadView(workload) }));
  const reload = useCallback(() => {
    api.get<BoardView>(`/api/workloads/${workload}/board`).then(
      (b) => { setBoard(b); setError(null); },
      (e: Error) => setError(e.message),
    );
  }, [workload]);
  useEffect(reload, [reload]);
  useChanged(workload, 'board', reload);
  useEffect(() => { setStored((s) => (s.workload === workload ? s : { workload, view: loadView(workload) })); }, [workload]);
  const setView = useCallback((part: Partial<BoardViewState>) => {
    setStored((s) => {
      const view = { ...s.view, ...part };
      saveView(workload, view);
      return { workload, view };
    });
  }, [workload]);

  // The view in force. A sort by a column the board no longer shows is dropped, and a
  // drop-down filter counts with the one value it can show, so nothing acts unseen.
  const view = useMemo<BoardViewState>(() => {
    const v = stored.view;
    return {
      ...v, front: board && frontOffered(board.frontField) ? v.front.slice(0, 1) : [], owner: v.owner.slice(0, 1),
      sort: v.sort && board && !board.columns.includes(v.sort.column) ? null : v.sort,
    };
  }, [stored, board]);
  const shown = useMemo(() => (board ? applyView(board.rows, view, board) : []), [board, view]);

  if (error) return <div className="info-panel"><div className="note bad">{error}</div></div>;
  if (!board) return <div className="info-panel"><div className="note">loading…</div></div>;
  const shared = board.group.length > 1;
  const total = board.rows.length;
  const statuses = facet(board.rows, 'status', view.status, board.statusEnum);
  const fronts = frontOffered(board.frontField) ? facet(board.rows, board.frontField, view.front) : [];
  const owners = facet(board.rows, OWNER_FIELD, view.owner);
  const worth = (values: FacetValue[]): boolean => values.some((f) => f.value !== ''); // a field no row has is not offered
  const clear = (): void => setView(EMPTY_VIEW);
  const sortTitle = (c: string): string => {
    const next = nextSort(view.sort, c);
    return next ? `Sort by ${c}, ${next.dir === 'asc' ? 'ascending' : 'descending'}` : `Back to the board's own order`;
  };
  return (
    <div className="info-panel">
      <div className="info-head board-head">
        <span className="tag">read-only</span>
        {shared && <span className="tag shared" title={`Shared board — workspace group: ${board.group.join(', ')}`}>shared · {board.group.length} workloads</span>}
        {statuses.map((f) => (
          <button key={f.value} type="button" aria-pressed={view.status.includes(f.value)}
            className={`status s-${f.value || '?'} ${view.status.includes(f.value) ? 'on' : view.status.length > 0 ? 'off' : ''}`}
            title={view.status.includes(f.value) ? 'Click to stop filtering by this status' : 'Click to show only tasks with this status (several can be on)'}
            onClick={() => setView({ status: toggle(view.status, f.value) })}>{f.count} {f.value || '?'}</button>
        ))}
        {total > 0 && (
          <div className="board-tools">
            <input type="search" aria-label="Search id, title and objective" placeholder="Search id, title, objective"
              value={view.search} onChange={(e) => setView({ search: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Escape' && view.search !== '') { e.preventDefault(); setView({ search: '' }); } }} />
            {worth(fronts) && <FacetSelect name={board.frontField} values={fronts} chosen={view.front} onChange={(front) => setView({ front })} />}
            {worth(owners) && <FacetSelect name={OWNER_FIELD} values={owners} chosen={view.owner} onChange={(owner) => setView({ owner })} />}
            {isFiltered(view) && <span className="board-count" role="status">{countText(shown.length, total)}</span>}
            {!isDefault(view) && <button type="button" className="board-clear" onClick={clear}
              title="Take away every filter, the search and the sort">Clear</button>}
          </div>
        )}
      </div>
      {total === 0 ? <div className="note">The ledger is empty.</div> : (
        <table className="board">
          <thead><tr>{board.columns.map((c) => {
            const dir = view.sort?.column === c ? view.sort.dir : null;
            return (
              <th key={c} aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}>
                <button type="button" className={dir ? 'on' : ''} title={sortTitle(c)} onClick={() => setView({ sort: nextSort(view.sort, c) })}>
                  {c}<span className="arrow" aria-hidden="true">{dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : ''}</span>
                </button>
              </th>
            );
          })}</tr></thead>
          <tbody>
            {shown.map((row) => {
              const id = cellText(row.id);
              return [
                <tr key={id} className={open === id ? 'sel' : ''} onClick={() => setOpen(open === id ? null : id)}>
                  {board.columns.map((c) => (
                    <td key={c}>{c === 'status' ? <span className={`status s-${cellText(row[c])}`}>{cellText(row[c])}</span> : cellText(row[c])}</td>
                  ))}
                </tr>,
                open === id && (
                  <tr key={`${id}-detail`} className="detail"><td colSpan={board.columns.length}>
                    <dl>{Object.entries(row).filter(([k]) => !board.columns.includes(k)).map(([k, v]) => (
                      <div key={k}><dt>{k}</dt><dd>{cellText(v)}</dd></div>
                    ))}</dl>
                  </td></tr>
                ),
              ];
            })}
          </tbody>
        </table>
      )}
      {total > 0 && shown.length === 0 && (
        <div className="note board-none">
          No task matches {activeFilters(view, board.frontField).join(', ')}.
          <button type="button" onClick={clear}>Clear filters</button>
        </div>
      )}
      <div className="board-foot">
        {boardFooter(board).map((part, i) => <span key={i} className={part.warn ? 'warn' : ''}>{i > 0 && ' · '}{part.text}</span>)}
      </div>
    </div>
  );
}

/** An assistant view (Skills, Config, Help) covering the workspace. */
export function AssistPanel({ view }: { view: string }): React.ReactElement {
  const title = assistLabel(view);
  return (
    <section className="assist-cover" aria-label={title}>
      <div className="assist-head">
        <b>{title}</b>
        {view === 'help' && <span className="dim">the solWrk manual</span>}
        {view === 'config' && <span className="dim">app settings, as forms or as YAML</span>}
        {view === 'skills' && <span className="dim">guided jobs: set the parameters, then spin one Claude session</span>}
      </div>
      {view === 'help' ? <HelpPanel /> : view === 'config' ? <ConfigPanel /> : <SkillsPanel />}
    </section>
  );
}

const size = (n: number): string => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`);

const WHOLE_LINE = { ...STATE_SEARCH, snippet: Number.MAX_SAFE_INTEGER };

/** A file as numbered lines of source, scrolled to one line, which is marked with the hits of the search in it. */
function SourceView({ text, place, query }: { text: string; place: FilePlace; query: string | null }): React.ReactElement {
  const marked = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.split('\n'), [text]);
  useEffect(() => {
    const row = marked.current;
    const box = row?.closest('.file-view');
    if (row && box) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
  }, [place]); // the file's own scroller only; a new click on the same result scrolls back to it
  return (
    <pre className="plain source">
      {lines.map((line, i) => {
        if (i + 1 !== place.line) return <div key={i} className="src-line"><span className="ln">{i + 1}</span><span className="tx">{line}</span></div>;
        const hit = query === null ? undefined : lineMatches(line, query, 1, WHOLE_LINE).matches[0];
        return (
          <div key={i} ref={marked} className="src-line at" aria-current="location">
            <span className="ln">{i + 1}</span><span className="tx">{hit ? <HitText hit={hit} /> : line}</span>
          </div>
        );
      })}
    </pre>
  );
}

export function FilesPanel({ workload, root }: { workload: string; root: string }): React.ReactElement {
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState<FileContent | null>(null);
  // The line a search result asked for: the file is then shown as source, at that line.
  const [place, setPlace] = useState<FilePlace | null>(null);
  const [fontSize, setFontSize] = useState(14);
  const [splitWidth, setSplitWidth] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const search = useStateSearch(workload);
  const show = useCallback((to: FilePlace) => { setPath(to.path); setPlace(to); }, []);
  const openResult = useCallback((to: FilePlace) => {
    if (to.root === root) return show(to);
    requestJump(workload, to);
    openFiles(workload, to.root); // the panel of that folder takes the request, now or when it is built
  }, [workload, root, show]);
  useEffect(() => {
    const take = (): void => { const to = takeJump(workload, root); if (to) show(to); };
    take();
    return onJump(take);
  }, [workload, root, show]);

  const reload = useCallback(() => {
    api.get<FileEntry[]>(`/api/workloads/${workload}/files/${root}`).then(
      (list) => {
        setFiles(list);
        setError(null);
        setPath((current) => (current && list.some((f) => f.path === current) ? current : list[0]?.path ?? null));
      },
      (e: Error) => { setFiles([]); setError(e.message); },
    );
  }, [workload, root]);
  useEffect(reload, [reload]);

  const loadFile = useCallback(() => {
    if (!path) return setContent(null);
    api.get<FileContent>(`/api/workloads/${workload}/file/${root}?path=${encodeURIComponent(path)}`).then(
      setContent,
      (e: Error) => setContent({ path, text: `Could not read this file: ${e.message}`, truncated: false }),
    );
  }, [workload, root, path]);
  useEffect(loadFile, [loadFile]);
  useChanged(workload, root, useCallback(() => { reload(); loadFile(); }, [reload, loadFile]));
  useChanged(workload, 'board', reload); // who wrote a finding is read from the board
  const scribe = useStore((s) => s.snapshot?.workloads.find((w) => w.id === workload)?.roles.find((r) => r.id === 'scribe')?.name ?? 'scribe');
  const unfiled = files?.filter((f) => f.filed === false).length ?? 0;
  const shown = files?.find((f) => f.path === content?.path);
  const facts = shown ? [
    shown.author && `written by ${shown.author}`,
    shown.filed === false && `not yet filed by ${scribe}`,
    shown.filed === true && `filed by ${scribe}`,
  ].filter(Boolean).join(' · ') : '';

  const isMarkdown = /\.(md|markdown)$/i.test(content?.path ?? '');
  const atLine = content && place && place.path === content.path ? place : null;
  const html = useMemo(() => (content && isMarkdown && !atLine ? renderMarkdown(content.text) : ''), [content, isMarkdown, atLine]);
  const found = searching(search);

  return (
    <div ref={containerRef} className={`info-panel files ${found ? 'searching' : ''}`}
      style={splitWidth !== null ? { gridTemplateColumns: `${splitWidth}px auto 1fr` } as React.CSSProperties : undefined}>
      <div className="file-list">
        <div className="info-head"><span className="path">{root}/</span><span className="tag">read-only</span>
          {unfiled > 0 && <span className="tag warn" title={`${unfiled} finding${unfiled > 1 ? 's' : ''} ${scribe} has not filed yet`}>{unfiled} unfiled</span>}
          <StateSearchBox workload={workload} /></div>
        {found && <StateSearchResults workload={workload} onOpen={openResult} />}
        {!found && error && <div className="note">{error}</div>}
        {!found && files?.length === 0 && !error && <div className="note">No files yet.</div>}
        {!found && files?.map((f) => (
          <div key={f.path} className={`file ${f.path === path ? 'sel' : ''} ${f.filed ? 'filed' : ''}`} onClick={() => { setPath(f.path); setPlace(null); }}
            title={[f.path, f.author && `written by ${f.author}`, f.filed === false && `not yet filed by ${scribe}`, f.filed && `filed by ${scribe}`].filter(Boolean).join('\n')}>
            <span>{f.path}</span>
            <span className="dim">{f.filed === false && <span className="unfiled" title={`not yet filed by ${scribe}`}>unfiled · </span>}{size(f.size)}</span>
          </div>
        ))}
      </div>
      <div className={`files-splitter ${dragging ? 'dragging' : ''}`} title="Drag to resize · double-click to reset"
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
        onPointerMove={(e) => {
          if (!dragging || !containerRef.current) return;
          const rect = containerRef.current.getBoundingClientRect();
          setSplitWidth(Math.min(Math.max(e.clientX - rect.left, 120), rect.width - 200));
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => setSplitWidth(null)}
      />
      <div className="file-view" style={{ fontSize: `${fontSize}px` }}>
        {content && <div className="info-head"><span className="path">{content.path}</span>
          {isMarkdown && !atLine && <span className="tag">Markdown, links inert</span>}
          {atLine && <span className="tag">source, line {atLine.line}</span>}
          {atLine && <button type="button" className="file-plain" onClick={() => setPlace(null)}
            title="Leave the line view of the search result">{isMarkdown ? 'Show rendered' : 'Hide line numbers'}</button>}
          {content.truncated && <span className="tag warn">truncated</span>}
          <span className="spacer" />
          <span className="file-zoom">
            <button type="button" title="Decrease font size" disabled={fontSize <= 10} onClick={() => setFontSize((s) => Math.max(10, s - 1))}>−</button>
            <span className="dim">{fontSize}px</span>
            <button type="button" title="Increase font size" disabled={fontSize >= 24} onClick={() => setFontSize((s) => Math.min(24, s + 1))}>+</button>
            <button type="button" title="Reset font size" className="dim" disabled={fontSize === 14} onClick={() => setFontSize(14)}>reset</button>
          </span>
          {facts && <span className="file-facts">{facts}</span>}</div>}
        {content && (atLine
          ? <SourceView text={content.text} place={atLine} query={stateQuery(search.text)} />
          : isMarkdown
            ? <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
            : <pre className="plain">{content.text}</pre>)}
      </div>
    </div>
  );
}
