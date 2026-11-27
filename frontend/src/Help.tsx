// The Help view: the manual in help/ as a tree of pages on the left and the open page on
// the right. Links between pages open in place.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HelpDoc, HelpEntry } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { renderHelp } from './markdown.js';
import { isMac } from './keystate.js';
import { useStore } from './store.js';

interface Folder { name: string; path: string; pages: HelpEntry[]; folders: Folder[] }

/** The flat, ordered page list as nested folders. */
function toTree(pages: HelpEntry[]): Folder {
  const root: Folder = { name: '', path: '', pages: [], folders: [] };
  for (const page of pages) {
    let at = root;
    for (const seg of page.path.split('/').slice(0, -1)) {
      let next = at.folders.find((f) => f.name === seg);
      if (!next) {
        next = { name: seg, path: `${at.path}${seg}/`, pages: [], folders: [] };
        at.folders.push(next);
      }
      at = next;
    }
    at.pages.push(page);
  }
  return root;
}

const folderLabel = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replace(/[-_]/g, ' ');

// The page that was open last, kept while the cockpit page lives, so that going to the
// terminals and back returns to the same place.
let lastPath: string | null = null;
const SHOW = 'solwrk:help-page';
/** Make a page the one the Help view shows, now if it is open, else when it is opened next. */
export function showHelpPage(path: string): void {
  lastPath = path;
  window.dispatchEvent(new Event(SHOW));
}

function FolderNode({ folder, depth, current, onOpen }: { folder: Folder; depth: number; current: string | null; onOpen: (path: string) => void }): React.ReactElement {
  const [closed, setClosed] = useState(false);
  const pad = { paddingLeft: 12 + depth * 14 };
  return (
    <>
      {folder.name !== '' && (
        <button className="help-row folder" style={{ paddingLeft: pad.paddingLeft - 14 }} aria-expanded={!closed} onClick={() => setClosed(!closed)}>
          <span className="caret">{closed ? '▸' : '▾'}</span>{folderLabel(folder.name)}
        </button>
      )}
      {!closed && folder.pages.map((page) => (
        <button key={page.path} className={`help-row ${page.path === current ? 'sel' : ''}`} style={pad} aria-current={page.path === current ? 'page' : undefined} onClick={() => onOpen(page.path)} title={`help/${page.path}`}>
          {page.title}
        </button>
      ))}
      {!closed && folder.folders.map((f) => <FolderNode key={f.path} folder={f} depth={depth + 1} current={current} onOpen={onOpen} />)}
    </>
  );
}

export function HelpPanel(): React.ReactElement {
  const [pages, setPages] = useState<HelpEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(lastPath);
  const [doc, setDoc] = useState<HelpDoc | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const shortcuts = useStore((s) => s.shortcuts);

  useEffect(() => {
    const show = (): void => setPath(lastPath);
    window.addEventListener(SHOW, show);
    return () => window.removeEventListener(SHOW, show);
  }, []);

  useEffect(() => {
    api.get<HelpEntry[]>('/api/help/tree').then(
      (list) => {
        setPages(list);
        setPath((now) => (now && list.some((p) => p.path === now) ? now : list[0]?.path ?? null));
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  useEffect(() => {
    if (!path) {
      setDoc(null);
      setDocError(null);
      return;
    }
    lastPath = path;
    let stale = false;
    api.get<HelpDoc>(`/api/help/doc?path=${encodeURIComponent(path)}`).then(
      (d) => {
        if (stale) return;
        setDoc(d);
        setDocError(null);
        if (view.current) {
          view.current.scrollTop = 0;
          if (!document.activeElement || document.activeElement === document.body) view.current.focus();
        }
      },
      (e: Error) => { if (!stale) setDocError(e.message); },
    );
    return () => { stale = true; };
  }, [path]);

  const tree = useMemo(() => toTree(pages ?? []), [pages]);
  const known = useMemo(() => new Set((pages ?? []).map((p) => p.path)), [pages]);
  const html = useMemo(() => (doc ? renderHelp(doc.text, doc.path, known, { bindings: shortcuts, mac: isMac() }) : ''), [doc, known, shortcuts]);
  const index = pages?.findIndex((p) => p.path === path) ?? -1;
  const prev = pages && index > 0 ? pages[index - 1] : null;
  const next = pages && index >= 0 && index < pages.length - 1 ? pages[index + 1] : null;

  // A link to another page carries it in data-doc (see renderHelp); open it in place.
  const follow = useCallback((event: React.MouseEvent | React.KeyboardEvent) => {
    if ('key' in event && event.key !== 'Enter') return;
    const link = (event.target as HTMLElement).closest('a[data-doc]');
    const target = link?.getAttribute('data-doc');
    if (!target) return;
    event.preventDefault();
    setPath(target);
  }, []);

  return (
    <div className="help">
      <nav className="help-tree" aria-label="Manual pages">
        {error && <div className="note bad">The manual could not be loaded: {error}</div>}
        {pages?.length === 0 && <div className="note">No help pages found. They are Markdown files in the <code>help/</code> folder of solWrk.</div>}
        <FolderNode folder={tree} depth={0} current={path} onOpen={setPath} />
      </nav>
      <div className="help-view" ref={view} tabIndex={-1}>
        {docError && <div className="note bad">This page could not be loaded: {docError}</div>}
        {doc && !docError && (
          <>
            <div className="help-path"><span className="path">help/{doc.path}</span></div>
            <div className="markdown manual" onClick={follow} onKeyDown={follow} dangerouslySetInnerHTML={{ __html: html }} />
            <div className="help-nav">
              {prev ? <button onClick={() => setPath(prev.path)}>← {prev.title}</button> : <span />}
              {next && <button onClick={() => setPath(next.path)}>{next.title} →</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
