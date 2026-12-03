// Read-only views of a workload's board and state folders. Every path is resolved through
// symlinks and must stay inside the declared root. There is no write route.
import { existsSync, promises as fs, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { sortForStatus, type Row } from '../../shared/src/board.js';
import { readBoard } from '../../shared/src/boardops.js';
import { readEvents, unread } from '../../shared/src/events.js';
import { annotateFindings, FINDINGS_KEY, SCRIBE_ROLE } from '../../shared/src/findings.js';
import { buildFlow, type FolderStat } from '../../shared/src/flow.js';
import type { BoardView, FileContent, FileEntry, FlowView } from '../../shared/src/protocol.js';
import type { Workload } from '../../shared/src/spec.js';

export const MAX_ENTRIES = 500; // files listed of one state folder
const MAX_DEPTH = 6;
const MAX_BYTES = 512 * 1024;
const MAX_SKIPPED = 50; // line numbers of malformed board rows sent to the browser; the count is always whole

export class FileError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function boardView(workload: Workload, siblings: Workload[] = []): BoardView {
  if (!workload.board) throw new FileError('this workload has no board', 404);
  let fold: Pick<ReturnType<typeof readBoard>, 'rows' | 'malformed' | 'lines' | 'skipped' | 'fenced' | 'ignored'> = { rows: [], malformed: 0, lines: 0, skipped: [], fenced: false, ignored: [] };
  let mtime: number | null = null;
  let unreadEvents = 0;
  if (existsSync(workload.board.file)) {
    const file = confined(workload, workload.board.file, 'no board file');
    mtime = statSync(file).mtimeMs; // before the read: a row appended meanwhile shows as a newer time on the next load
    fold = readBoard(file); // the same fold as `wrk status`: a fenced ledger reads the same here and there
    if (fold.fenced) unreadEvents = unread(readEvents(file)).length;
  }
  // Shared only with the siblings that really point at the same ledger file.
  const boardFile = workload.board.file;
  const group = [workload.name, ...siblings.filter((s) => s.board?.file === boardFile).map((s) => s.name)];
  return {
    rel: workload.board.rel, columns: workload.board.columns, fields: workload.board.fields,
    statusEnum: workload.board.statusEnum, frontField: workload.board.frontField,
    rows: sortForStatus(fold.rows), malformed: fold.malformed,
    lines: fold.lines, skipped: fold.skipped.slice(0, MAX_SKIPPED), mtime,
    group,
    fenced: fold.fenced, ignored: fold.ignored.slice(-MAX_SKIPPED), ignoredCount: fold.ignored.length, unreadEvents,
  };
}

/** Who talks to whom in a workload, with what the board and the state folders show now. */
export async function flowView(workload: Workload, siblings: Workload[] = []): Promise<FlowView> {
  let rows: Row[] = [];
  let boardChanged: number | null = null;
  if (workload.board && existsSync(workload.board.file)) {
    try { // a board that cannot be read is drawn empty; the board panel says why
      const file = confined(workload, workload.board.file, 'no board file');
      rows = readBoard(file).rows;
      boardChanged = (await fs.stat(file)).mtimeMs;
    } catch {
      rows = [];
    }
  }
  const folders: Record<string, FolderStat> = {};
  for (const key of Object.keys(workload.state)) {
    const list = await listFiles(workload, key).catch(() => []); // a folder that does not exist yet is empty
    folders[key] = { files: list.length, changed: list.length ? Math.max(...list.map((f) => f.mtime)) : null };
  }
  return buildFlow(workload, { rows, boardChanged, folders }, siblings);
}

/** The real path of something that must live inside the workload root, symlinks resolved. */
function confined(workload: Workload, abs: string, missing: string): string {
  let real: string;
  let base: string;
  try {
    real = realpathSync(abs);
    base = realpathSync(workload.root);
  } catch {
    throw new FileError(missing, 404);
  }
  if (real !== base && !real.startsWith(base + sep)) throw new FileError('outside the workload root', 403);
  return real;
}

function rootOf(workload: Workload, key: string): string {
  const entry = Object.prototype.hasOwnProperty.call(workload.state, key) ? workload.state[key] : undefined;
  if (!entry) throw new FileError('unknown state root', 404);
  return confined(workload, entry.abs, 'this folder does not exist yet');
}

export async function listFiles(workload: Workload, key: string): Promise<FileEntry[]> {
  const root = rootOf(workload, key);
  const out: FileEntry[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_ENTRIES || entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(full, depth + 1);
      } else if (entry.isFile()) {
        // Symbolic links are not followed or listed: isFile() is false for a link.
        const st = await fs.stat(full);
        out.push({ path: full.slice(root.length + 1), size: st.size, mtime: st.mtimeMs, author: null, filed: null });
      }
    }
  };
  await walk(root, 0);
  return out;
}

/** The files of a state folder as the files panel shows them: findings say who wrote them and whether they are filed. */
export async function filesView(workload: Workload, key: string): Promise<FileEntry[]> {
  const files = await listFiles(workload, key);
  if (key !== FINDINGS_KEY) return files;
  let rows: Row[] = [];
  if (workload.board && existsSync(workload.board.file)) {
    try { // without a readable board the writers are unknown; the files are still listed
      rows = readBoard(confined(workload, workload.board.file, 'no board file')).rows;
    } catch {
      rows = [];
    }
  }
  return annotateFindings(files, rows, workload.roles.some((r) => r.id === SCRIBE_ROLE && r.kind === 'claude'));
}

export async function readFile(workload: Workload, key: string, rel: unknown): Promise<FileContent> {
  const root = rootOf(workload, key);
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) throw new FileError('bad path');
  if (rel.split('/').some((part) => part.startsWith('.'))) throw new FileError('hidden files are not served', 403);
  let real: string;
  try {
    real = await fs.realpath(join(root, rel));
  } catch {
    throw new FileError('no such file', 404);
  }
  if (!real.startsWith(root + sep)) throw new FileError('outside the configured root', 403);
  const st = await fs.stat(real);
  if (!st.isFile()) throw new FileError('not a file');
  const handle = await fs.open(real, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, MAX_BYTES));
    await handle.read(buf, 0, buf.length, 0);
    if (buf.includes(0)) throw new FileError('not a text file', 415);
    return { path: real.slice(root.length + 1), text: buf.toString('utf8'), truncated: st.size > MAX_BYTES };
  } finally {
    await handle.close();
  }
}

/** Watches the board file and state roots of the loaded workloads; reports what changed. */
export class FileObserver {
  private watcher: FSWatcher | null = null;
  private watchedKey = '';
  private map: { prefix: string; workload: string; what: string }[] = [];
  private pending = new Map<string, NodeJS.Timeout>();

  constructor(private readonly onChange: (workload: string, what: string) => void) {}

  /** Watch what these workloads name. `again` sets the watches anew also when the list of paths is the same. */
  sync(workloads: Workload[], again = false): void {
    const map: FileObserver['map'] = [];
    for (const w of workloads) {
      if (w.board) map.push({ prefix: w.board.file, workload: w.name, what: 'board' });
      for (const [key, v] of Object.entries(w.state)) map.push({ prefix: v.abs, workload: w.name, what: key });
    }
    const key = map.map((m) => m.prefix).sort().join('\n');
    if (key === this.watchedKey && !again) return;
    this.watchedKey = key;
    this.map = map;
    void this.watcher?.close();
    this.watcher = map.length === 0 ? null : watch(map.map((m) => m.prefix), { ignoreInitial: true, depth: MAX_DEPTH, followSymlinks: false });
    this.watcher?.on('all', (_event, path) => {
      for (const m of this.map) {
        if (path !== m.prefix && !path.startsWith(m.prefix + sep)) continue;
        const id = `${m.workload}\n${m.what}`;
        clearTimeout(this.pending.get(id));
        this.pending.set(id, setTimeout(() => this.onChange(m.workload, m.what), 150));
      }
    });
    this.watcher?.on('error', () => undefined);
  }

  async close(): Promise<void> {
    for (const t of this.pending.values()) clearTimeout(t);
    await this.watcher?.close();
  }
}
