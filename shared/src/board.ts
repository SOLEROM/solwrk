// The board ledger: append-only JSON Lines, folded by id (deep merge, later rows win).
// Same semantics as reference/demoRef1-ops/lib/board.sh, with one deliberate difference:
// a malformed line is skipped and counted here, where the reference's `jq -s` gives up.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';

export type Row = Record<string, unknown> & { id: string };
/**
 * `lines`: the rows read, good and malformed; a blank line is not a row. `skipped`: the line
 * of each malformed row in the file, counted from 1 as an editor does (blank lines included).
 */
export interface Fold { rows: Row[]; malformed: number; lines: number; skipped: number[] }
export interface BoardRules { fields: string[]; statusEnum: string[]; frontField: string; columns: string[] }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** jq's `*`: objects merge recursively, anything else is replaced by the right side. */
export function deepMerge(left: Record<string, unknown>, right: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...left };
  for (const [key, value] of Object.entries(right)) {
    const prev = out[key];
    out[key] = isObject(prev) && isObject(value) ? deepMerge(prev, value) : value;
  }
  return out;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function foldText(text: string): Fold {
  const byId = new Map<string, Record<string, unknown>>();
  const skipped: number[] = [];
  let lines = 0;
  for (const [index, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue;
    lines++;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      skipped.push(index + 1);
      continue;
    }
    if (!isObject(row) || typeof row.id !== 'string' || row.id === '') {
      skipped.push(index + 1);
      continue;
    }
    byId.set(row.id, deepMerge(byId.get(row.id) ?? {}, row));
  }
  const rows = [...byId.values()].sort((a, b) => cmp(a.id as string, b.id as string)) as Row[];
  return { rows, malformed: skipped.length, lines, skipped };
}

export function foldFile(file: string): Fold {
  if (!existsSync(file)) return { rows: [], malformed: 0, lines: 0, skipped: [] };
  return foldText(readFileSync(file, 'utf8'));
}

const priority = (row: Row): number => (typeof row.priority === 'number' ? row.priority : 99);

/** Rows for display: by priority, then status (the reference `status` order). */
export function sortForStatus(rows: Row[]): Row[] {
  return [...rows].sort(
    (a, b) => priority(a) - priority(b) || cmp(String(a.status ?? ''), String(b.status ?? '')),
  );
}

/** The top-priority open row whose dependencies are all done, optionally for one front. */
export function nextTask(rows: Row[], frontField = 'target', front = ''): Row | null {
  const done = new Set(rows.filter((r) => r.status === 'done').map((r) => r.id));
  const ready = rows.filter((r) => {
    const deps = Array.isArray(r.depends_on) ? r.depends_on : [];
    return r.status === 'open' && deps.every((d) => done.has(String(d))) && (front === '' || r[frontField] === front);
  });
  return ready.sort((a, b) => priority(a) - priority(b))[0] ?? null;
}

/** `k=v` pairs to a row. A value that is JSON (number, array, object, true) is kept as JSON. */
export function rowFromPairs(id: string, pairs: string[], now = new Date()): Row {
  const row: Row = { id, ts: now.toISOString() };
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq <= 0) throw new Error(`expected key=value, got "${pair}"`);
    const key = pair.slice(0, eq);
    const raw = pair.slice(eq + 1);
    let value: unknown = raw;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed !== null && parsed !== false) value = parsed; // as the reference: null and false stay text
    } catch {
      /* plain string */
    }
    row[key] = value;
  }
  return row;
}

/** Problems with a row against the workload's board rules. Errors block the append. */
export function checkRow(row: Row, rules: BoardRules): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (row.status !== undefined && !rules.statusEnum.includes(String(row.status))) {
    errors.push(`status "${String(row.status)}" is not one of: ${rules.statusEnum.join(', ')}`);
  }
  for (const key of Object.keys(row)) {
    if (!rules.fields.includes(key)) warnings.push(`field "${key}" is not in board.fields`);
  }
  return { errors, warnings };
}

function lock(file: string): () => void {
  const lockFile = `${file}.lock`;
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      closeSync(openSync(lockFile, 'wx'));
      return () => {
        try { unlinkSync(lockFile); } catch { /* already gone */ }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        if (Date.now() - statSync(lockFile).mtimeMs > 10_000) unlinkSync(lockFile); // stale: holder died
      } catch { /* raced with the holder's release */ }
      if (Date.now() > deadline) throw new Error(`board: could not lock ${file} (remove ${lockFile} if no writer is running)`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

/** Append one row as one full line, under a lock. */
export function appendRow(file: string, row: Row): void {
  mkdirSync(dirname(file), { recursive: true });
  const release = lock(file);
  try {
    appendFileSync(file, JSON.stringify(row) + '\n');
  } finally {
    release();
  }
}

const cell = (value: unknown): string =>
  value === undefined || value === null ? '-' : typeof value === 'string' ? value : JSON.stringify(value);

/** A plain aligned table for terminals. */
export function formatTable(rows: Row[], columns: string[]): string {
  const data = sortForStatus(rows).map((row) => columns.map((col) => cell(row[col])));
  const width = columns.map((col, i) => Math.max(col.length, ...data.map((r) => r[i].length)));
  const line = (cells: string[]): string => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(width[i]))).join('  ');
  return [line(columns.map((c) => c.toUpperCase())), ...data.map(line)].join('\n');
}
