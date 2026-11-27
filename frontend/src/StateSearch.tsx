// Search across the state folders of a workload: the box and the result list of the files
// panel. The backend searches (GET /api/workloads/:id/search); what matches and the limits
// are in shared/src/statesearch.ts. One search per workload, shared by its files panels, so
// the results stay when a click on one opens the panel of another folder.
//
// Not the find bar of a terminal: that is terminals.ts and shared/src/find.ts.
import { create } from 'zustand';
import type { StateSearchHit, StateSearchResult } from '../../shared/src/protocol.js';
import { STATE_SEARCH, groupByRoot, hitParts, stateQuery, summaryText, truncationText } from '../../shared/src/statesearch.js';
import { api } from './api.js';
import { CHANGED } from './store.js';

/** Typing searches after this pause; Enter searches at once. */
const DEBOUNCE_MS = 300;
/** A change in a state folder runs the search in force again, after the writes have settled. */
const REFRESH_MS = 600;

export interface FilePlace { root: string; path: string; line: number }
interface Search {
  text: string;
  /** `short`: text that is too short to search for. `loading` keeps the last result on screen. */
  state: 'idle' | 'short' | 'loading' | 'done' | 'error';
  result: StateSearchResult | null;
  error: string | null;
  /** The result that was opened last. */
  at: FilePlace | null;
}
const NONE: Search = { text: '', state: 'idle', result: null, error: null, at: null };

const useSearch = create<{ by: Record<string, Search> }>(() => ({ by: {} }));
const timers = new Map<string, number>();
const calls = new Map<string, number>(); // the newest request per workload; an older answer is dropped
const patch = (workload: string, part: Partial<Search>): void =>
  useSearch.setState((s) => ({ by: { ...s.by, [workload]: { ...(s.by[workload] ?? NONE), ...part } } }));
const newCall = (workload: string): number => {
  const n = (calls.get(workload) ?? 0) + 1;
  calls.set(workload, n);
  return n;
};

function run(workload: string, query: string): void {
  const call = newCall(workload);
  api.get<StateSearchResult>(`/api/workloads/${workload}/search?q=${encodeURIComponent(query)}`).then(
    (result) => { if (calls.get(workload) === call) patch(workload, { state: 'done', result, error: null }); },
    (e: Error) => { if (calls.get(workload) === call) patch(workload, { state: 'error', result: null, error: e.message }); },
  );
}

/** Set the text of a workload's search and search for it: after a pause, or `now`. */
export function setSearchText(workload: string, text: string, now = false): void {
  window.clearTimeout(timers.get(workload));
  const query = stateQuery(text);
  if (query === null) {
    newCall(workload); // an answer still on its way is for a text that is gone
    patch(workload, { text, state: text.trim() === '' ? 'idle' : 'short', result: null, error: null, at: null });
    return;
  }
  patch(workload, { text, state: 'loading', error: null });
  timers.set(workload, window.setTimeout(() => run(workload, query), now ? 0 : DEBOUNCE_MS));
}

if (typeof window !== 'undefined') {
  window.addEventListener(CHANGED, (event) => {
    const { workload, what } = (event as CustomEvent<{ workload: string; what: string }>).detail;
    const search = useSearch.getState().by[workload];
    const query = search ? stateQuery(search.text) : null;
    if (what === 'board' || query === null) return;
    window.clearTimeout(timers.get(workload));
    timers.set(workload, window.setTimeout(() => run(workload, query), REFRESH_MS));
  });
}

/** The search of a workload as its files panels show it. */
export const useStateSearch = (workload: string): Search => useSearch((s) => s.by[workload] ?? NONE);
/** Is the result list shown in place of the file list? */
export const searching = (search: Search): boolean => search.text.trim() !== '';

// A click on a result of another folder opens that folder's panel, which then asks what to show.
const JUMP = 'solwrk:file-jump';
const jumps = new Map<string, FilePlace>();
export function requestJump(workload: string, place: FilePlace): void {
  jumps.set(`${workload}/${place.root}`, place);
  window.dispatchEvent(new CustomEvent(JUMP));
}
export function takeJump(workload: string, root: string): FilePlace | null {
  const place = jumps.get(`${workload}/${root}`) ?? null;
  jumps.delete(`${workload}/${root}`);
  return place;
}
export function onJump(listener: () => void): () => void {
  window.addEventListener(JUMP, listener);
  return () => window.removeEventListener(JUMP, listener);
}

/** A matching line with its hits marked. */
export function HitText({ hit }: { hit: StateSearchHit }): React.ReactElement {
  return (
    <>
      {hit.cutStart && <span className="dim">…</span>}
      {hitParts(hit).map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>))}
      {hit.cutEnd && <span className="dim">…</span>}
    </>
  );
}

export function StateSearchBox({ workload }: { workload: string }): React.ReactElement {
  const search = useStateSearch(workload);
  return (
    <div className="state-search" role="search">
      <input type="search" aria-label="Search all state folders of this workload" placeholder="Search all state folders"
        maxLength={STATE_SEARCH.queryMax} value={search.text}
        title={`Finds a word or a phrase in every state folder of ${workload}. Case is ignored; the text is taken as it is, not as a pattern. Enter searches at once, Esc clears.`}
        onChange={(e) => setSearchText(workload, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); setSearchText(workload, search.text, true); }
          if (e.key === 'Escape' && search.text !== '') { e.preventDefault(); setSearchText(workload, ''); }
        }} />
      {searching(search) && <button type="button" title="Clear the search and show the file list" onClick={() => setSearchText(workload, '')}>Files</button>}
    </div>
  );
}

export function StateSearchResults({ workload, onOpen }: { workload: string; onOpen: (place: FilePlace) => void }): React.ReactElement {
  const search = useStateSearch(workload);
  const { result } = search;
  const open = (place: FilePlace): void => {
    patch(workload, { at: place });
    onOpen(place);
  };
  const cut = result ? truncationText(result) : null;
  return (
    <div className="search-results">
      <div className="search-sum" role="status" aria-live="polite">
        {search.state === 'short' && `Type at least ${STATE_SEARCH.queryMin} characters.`}
        {search.state === 'loading' && !result && 'searching…'}
        {result && <><b>{summaryText(result)}</b>{search.state === 'loading' && <span className="dim"> · searching…</span>}</>}
      </div>
      {search.state === 'error' && (
        <div className="note bad search-error" role="alert">
          The search failed: {search.error}
          <button type="button" onClick={() => setSearchText(workload, search.text, true)}>Try again</button>
        </div>
      )}
      {result && cut && <div className="search-cut" role="note">{cut}</div>}
      {result && result.total === 0 && (
        <div className="note">
          {result.roots.length === 0 ? 'None of the state folders of this workload exists yet.'
            : <>No line holds <q>{result.query}</q> in {result.roots.map((r) => `${r}/`).join(', ')}.</>}
        </div>
      )}
      {result && groupByRoot(result).map((group) => (
        <section key={group.root} aria-label={`Matches in ${group.root}`}>
          <div className="search-root"><span>{group.root}/</span><span className="dim">{group.total}</span></div>
          {group.files.map((file) => (
            <div key={file.path} className="search-file">
              <button type="button" className="search-path" title={`Open ${group.root}/${file.path} at its first matching line`}
                onClick={() => open({ root: file.root, path: file.path, line: file.matches[0].line })}>
                <span>{file.path}</span><span className="dim">{file.matches.length}{file.more && '+'}</span>
              </button>
              {file.matches.map((hit) => {
                const sel = search.at?.root === file.root && search.at.path === file.path && search.at.line === hit.line;
                return (
                  <button key={hit.line} type="button" className={`search-hit ${sel ? 'sel' : ''}`} aria-current={sel || undefined}
                    title={`Open ${group.root}/${file.path} at line ${hit.line}`} onClick={() => open({ root: file.root, path: file.path, line: hit.line })}>
                    <span className="ln">{hit.line}</span><span className="tx"><HitText hit={hit} /></span>
                  </button>
                );
              })}
              {file.more && <div className="search-more">more matching lines in this file are not shown</div>}
            </div>
          ))}
        </section>
      ))}
      {result && result.total > 0 && <div className="search-foot dim">A click opens the file at the line, as source.</div>}
    </div>
  );
}
