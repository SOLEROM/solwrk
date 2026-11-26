// Read-only information panels: the folded board, and a workload's state folders.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BoardView, FileContent, FileEntry } from '../../shared/src/protocol.js';
import { api } from './api.js';
import { ConfigPanel } from './Config.js';
import { assistLabel } from './dock.js';
import { HelpPanel } from './Help.js';
import { renderMarkdown } from './markdown.js';
import { SkillsPanel } from './Skills.js';
import { CHANGED } from './store.js';

/** Reload when the backend reports a change to this workload's `what`. */
function useChanged(workload: string, what: string, reload: () => void): void {
  useEffect(() => {
    const on = (event: Event): void => {
      const detail = (event as CustomEvent<{ workload: string; what: string }>).detail;
      if (detail.workload === workload && detail.what === what) reload();
    };
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, [workload, what, reload]);
}

const cell = (value: unknown): string =>
  value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value);

export function BoardPanel({ workload }: { workload: string }): React.ReactElement {
  const [board, setBoard] = useState<BoardView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const reload = useCallback(() => {
    api.get<BoardView>(`/api/workloads/${workload}/board`).then(
      (b) => { setBoard(b); setError(null); },
      (e: Error) => setError(e.message),
    );
  }, [workload]);
  useEffect(reload, [reload]);
  useChanged(workload, 'board', reload);

  if (error) return <div className="info-panel"><div className="note bad">{error}</div></div>;
  if (!board) return <div className="info-panel"><div className="note">loading…</div></div>;
  const counts = board.rows.reduce<Record<string, number>>((acc, r) => {
    const s = cell(r.status) || '?';
    acc[s] = (acc[s] ?? 0) + 1;
    return acc;
  }, {});
  return (
    <div className="info-panel">
      <div className="info-head">
        <span className="path">{board.rel}</span>
        <span className="tag">read-only</span>
        {Object.entries(counts).map(([s, n]) => <span key={s} className={`status s-${s}`}>{n} {s}</span>)}
        {board.malformed > 0 && <span className="tag warn">{board.malformed} malformed row{board.malformed > 1 ? 's' : ''} skipped</span>}
      </div>
      {board.rows.length === 0 ? <div className="note">The ledger is empty.</div> : (
        <table className="board">
          <thead><tr>{board.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {board.rows.map((row) => {
              const id = cell(row.id);
              return [
                <tr key={id} className={open === id ? 'sel' : ''} onClick={() => setOpen(open === id ? null : id)}>
                  {board.columns.map((c) => (
                    <td key={c}>{c === 'status' ? <span className={`status s-${cell(row[c])}`}>{cell(row[c])}</span> : cell(row[c])}</td>
                  ))}
                </tr>,
                open === id && (
                  <tr key={`${id}-detail`} className="detail"><td colSpan={board.columns.length}>
                    <dl>{Object.entries(row).filter(([k]) => !board.columns.includes(k)).map(([k, v]) => (
                      <div key={k}><dt>{k}</dt><dd>{cell(v)}</dd></div>
                    ))}</dl>
                  </td></tr>
                ),
              ];
            })}
          </tbody>
        </table>
      )}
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
        {view === 'config' && <span className="dim">app settings and workload files, as forms or as YAML</span>}
        {view === 'skills' && <span className="dim">guided jobs: set the parameters, then spin one Claude session</span>}
      </div>
      {view === 'help' ? <HelpPanel /> : view === 'config' ? <ConfigPanel /> : <SkillsPanel />}
    </section>
  );
}

const size = (n: number): string => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`);

export function FilesPanel({ workload, root }: { workload: string; root: string }): React.ReactElement {
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState<FileContent | null>(null);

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

  const isMarkdown = /\.(md|markdown)$/i.test(content?.path ?? '');
  const html = useMemo(() => (content && isMarkdown ? renderMarkdown(content.text) : ''), [content, isMarkdown]);

  return (
    <div className="info-panel files">
      <div className="file-list">
        <div className="info-head"><span className="path">{root}/</span><span className="tag">read-only</span></div>
        {error && <div className="note">{error}</div>}
        {files?.length === 0 && !error && <div className="note">No files yet.</div>}
        {files?.map((f) => (
          <div key={f.path} className={`file ${f.path === path ? 'sel' : ''}`} onClick={() => setPath(f.path)} title={f.path}>
            <span>{f.path}</span><span className="dim">{size(f.size)}</span>
          </div>
        ))}
      </div>
      <div className="file-view">
        {content && <div className="info-head"><span className="path">{content.path}</span>
          {isMarkdown && <span className="tag">Markdown, links inert</span>}
          {content.truncated && <span className="tag warn">truncated</span>}</div>}
        {content && (isMarkdown
          ? <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
          : <pre className="plain">{content.text}</pre>)}
      </div>
    </div>
  );
}
