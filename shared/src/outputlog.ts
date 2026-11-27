// The per-role output log: everything a role's pane printed, kept in a file so that it can
// be read after `wrk down`. Off unless the workload file says `output_log: true`.
//
// tmux copies the pane's output to runner/output-log.sh (`pipe-pane`), which writes
// <state dir>/logs/<workload>/<role>.log and keeps it inside the size limit: when the file
// reaches half the limit it becomes <role>.log.1, in place of the one before, and a new
// file starts. So the newest output is always kept, at least half the limit of it, and the
// two files together stay under the limit.
//
// The files hold whatever the role printed, secrets included. They are owner-only (folder
// 0700, files 0600) and live in the state folder, never in the workload's own folder.
import { appendFileSync, chmodSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, rmSync, truncateSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isId } from './ids.js';
import { OUTPUT_LOG, sizeText } from './loglimits.js';
import { ensureDir, repoRoot, stateDir } from './paths.js';

export { OUTPUT_LOG, sizeText };

export const outputLogRoot = (): string => join(stateDir(), 'logs');
export const outputLogScript = (): string => join(repoRoot(), 'runner', 'output-log.sh');

/** The log file of a role. Both names become part of the path, so both must be ids. */
export function outputLogFile(workload: string, role: string): string {
  if (!isId(workload) || !isId(role)) throw new Error('an output log is named by a workload id and a role id');
  return join(outputLogRoot(), workload, `${role}.log`);
}
/** The file from before the last rotation. */
export const rotatedFile = (file: string): string => `${file}.1`;

/** The bytes one file may reach before it is rotated, for a limit in kB. */
export const fileCap = (maxKb: number): number => Math.max(1024, Math.floor((maxKb * 1024) / 2) - OUTPUT_LOG.slack);

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * The command tmux runs for `pipe-pane`. tmux hands it to /bin/sh and expands `#{…}` and
 * `#(…)` in it first, so every word is quoted for the shell and every `#` is doubled.
 */
export function pipeCommand(file: string, maxKb: number, script = outputLogScript()): string {
  if (!Number.isInteger(maxKb) || maxKb < 1) throw new Error('the size limit of an output log must be a whole number of kB');
  return `exec /bin/sh ${shellQuote(script)} ${shellQuote(file)} ${maxKb * 1024}`.replace(/#/g, '##');
}

/**
 * The line that marks a start of the role in its log. It first leaves the alternate screen
 * and resets colours and margins, so that what a full-screen program left behind does not
 * swallow the line when the log is replayed.
 *
 * `?1047l` leaves the alternate screen and nothing else. `?1049l` would also put the cursor
 * back where it was saved, and with nothing saved that is the top of the screen: the line,
 * and all the new run prints, were then drawn over the last screen of the run before.
 */
export const startMarker = (role: string, now = new Date()): string =>
  `\x1b[?1047l\x1b[!p\x1b[0m\r\n--- solWrk: ${role} started ${now.toISOString()} ---\r\n`;

/**
 * Make the role's log ready for a start: the folder and the file exist, owner-only, and the
 * file ends in a start line. Returns the file. Throws if it cannot be written.
 */
export function prepareOutputLog(workload: string, role: string, now = new Date()): string {
  const file = outputLogFile(workload, role);
  for (const dir of [outputLogRoot(), dirname(file)]) {
    ensureDir(dir);
    chmodSync(dir, 0o700); // also a folder that was there already
  }
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(file); // never write through a link
  appendFileSync(file, startMarker(role, now), { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

/** The end of a file, at most `want` bytes of it, with the file's size and time. Null: no such regular file. */
function tailOf(file: string, want: number): { bytes: Buffer; size: number; mtime: number } | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    const length = Math.max(0, Math.min(stat.size, want));
    const bytes = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = readSync(fd, bytes, got, length - got, stat.size - length + got);
      if (n <= 0) break; // the file was cut meanwhile
      got += n;
    }
    return { bytes: bytes.subarray(0, got), size: stat.size, mtime: stat.mtimeMs };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** How many bytes a read asks for: the `bytes` of the query inside the limits, the default without it. */
export function readWant(value: unknown): number {
  if (value === undefined || value === null || value === '') return OUTPUT_LOG.readDef;
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1) throw new Error('bytes must be a whole number above zero');
  return Math.min(n, OUTPUT_LOG.readMax);
}

/**
 * Where to start showing bytes that were cut out of the middle of a log: after the first
 * line break, if one is near, so that the view does not begin inside a line or an escape
 * sequence. 0 when there is none, or when nothing would be left.
 */
export function lineStart(bytes: Uint8Array, seek: number = OUTPUT_LOG.lineSeek): number {
  const end = Math.min(bytes.length, seek);
  for (let i = 0; i < end; i++) if (bytes[i] === 0x0a) return i + 1 < bytes.length ? i + 1 : 0; // never drop everything
  return 0;
}

export interface OutputLogRead {
  /** The newest bytes of the log, oldest first. */
  bytes: Buffer;
  /** Bytes on disk, both files. */
  size: number;
  /** True when `bytes` is not the whole of what is on disk. */
  truncated: boolean;
  /** When the log was last written, in ms since 1970. */
  mtime: number;
}

/** The newest `want` bytes of a role's log, over both files. Null when the role has no log. */
export function readOutputLog(workload: string, role: string, want: number = OUTPUT_LOG.readDef): OutputLogRead | null {
  const file = outputLogFile(workload, role);
  const now = tailOf(file, want);
  const old = tailOf(rotatedFile(file), Math.max(0, want - (now?.bytes.length ?? 0)));
  if (!now && !old) return null;
  let bytes = Buffer.concat([old?.bytes ?? Buffer.alloc(0), now?.bytes ?? Buffer.alloc(0)]);
  const size = (old?.size ?? 0) + (now?.size ?? 0);
  const truncated = bytes.length < size;
  if (truncated) bytes = bytes.subarray(lineStart(bytes));
  return { bytes, size, truncated, mtime: Math.max(old?.mtime ?? 0, now?.mtime ?? 0) };
}

/** Bytes a role's log takes on disk, both files; null when it has none. Follows no link. */
export function outputLogSize(workload: string, role: string): number | null {
  const file = outputLogFile(workload, role);
  let size: number | null = null;
  for (const one of [file, rotatedFile(file)]) {
    const stat = lstatSync(one, { throwIfNoEntry: false });
    if (stat?.isFile()) size = (size ?? 0) + stat.size;
  }
  return size;
}

/**
 * Delete a role's log. While the pane is still piped to the writer (`piped`), the current
 * file is emptied and kept: the writer holds it open, and what it wrote to a removed file
 * would be lost. Returns the bytes that were freed; null when there was no log.
 */
export function removeOutputLog(workload: string, role: string, piped: boolean): number | null {
  const size = outputLogSize(workload, role);
  const file = outputLogFile(workload, role);
  rmSync(rotatedFile(file), { force: true });
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (piped && stat?.isFile()) truncateSync(file, 0);
  else rmSync(file, { force: true });
  return size;
}
