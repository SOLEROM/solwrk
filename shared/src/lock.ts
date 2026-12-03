// The one lock of solWrk: a kernel advisory lock (flock) on a permanent file.
//
//   holder ── spawn ──> flock -x <file> sh -c 'echo ok; exec cat'
//                          │ takes the lock, then says "ok" and waits on its stdin
//   holder ── end stdin ─> cat ends, flock ends, the kernel releases the lock
//   holder dies ─────────> its end of the pipe closes: the same
//
// So a lock is never left behind by a dead holder, and nobody ever steals one: there is no
// stale-lock rule. The lock file is never unlinked or replaced, which would let two waiters
// lock two different files under one name. Node has no flock of its own; `flock` is part of
// util-linux. Where it is missing, taking a lock fails: writing unlocked is not an option.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ensureDir, stateDir } from './paths.js';

export class LockError extends Error {}

/** A file's path with every existing part resolved through symlinks, so that each alias of one file gives one string. */
export function canonicalPath(file: string): string {
  let dir = resolve(file);
  const rest: string[] = [];
  while (!existsSync(dir) && dir !== dirname(dir)) {
    rest.unshift(basename(dir));
    dir = dirname(dir);
  }
  return join(realpathSync(dir), ...rest);
}

/** The key of a board: a short hash of its canonical path. It names the board's lock file and its event file. */
export const boardKey = (boardFile: string): string => createHash('sha256').update(canonicalPath(boardFile)).digest('hex').slice(0, 16);

const safe = (name: string): string => name.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80);
export const lockFile = (name: string): string => join(ensureDir(join(stateDir(), 'locks')), `${safe(name)}.lock`);
export const boardLock = (boardFile: string): string => lockFile(`board-${boardKey(boardFile)}`);
export const socketLock = (socket: string): string => lockFile(`tmux-${socket}`);

const WAIT_S = 30;

/** Take the lock on `file`, waiting at most `waitS` seconds. The promise gives the function that releases it. */
export function acquireLock(file: string, waitS = WAIT_S): Promise<() => Promise<void>> {
  if (!existsSync(file)) closeSync(openSync(file, 'a', 0o600)); // made once, never removed
  return new Promise((resolvePromise, reject) => {
    const child = spawn('flock', ['-x', '-w', String(waitS), file, 'sh', '-c', 'echo ok; exec cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let held = false;
    let done = false;
    const ended = new Promise<void>((r) => child.once('close', () => r()));
    child.stdin.on('error', () => undefined); // the helper is gone already: nothing to release
    child.once('error', (err) => {
      if (done) return;
      done = true;
      reject(new LockError((err as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'cannot lock: the `flock` command (util-linux) is not on PATH'
        : `cannot lock ${file}: ${err.message}`));
    });
    child.stdout.on('data', (chunk: Buffer) => {
      if (held || !String(chunk).includes('ok')) return;
      held = true;
      done = true;
      resolvePromise(async () => {
        child.stdin.end();
        await ended;
      });
    });
    child.once('close', () => {
      if (done) return;
      done = true;
      reject(new LockError(`cannot lock ${file}: another writer held it for ${waitS} s`));
    });
  });
}

/** Run `fn` while holding the lock on `file`. The lock is released when `fn` ends, however it ends. */
export async function withLock<T>(file: string, fn: () => T | Promise<T>, waitS = WAIT_S): Promise<T> {
  const release = await acquireLock(file, waitS);
  try {
    return await fn();
  } finally {
    await release();
  }
}
