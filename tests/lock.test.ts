import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO, sleep, until } from './helpers.js';

const dir = mkdtempSync(join(tmpdir(), 'solwrk-lock-'));
process.env.SOLWRK_STATE_DIR = join(dir, 'state');
const { acquireLock, boardKey, boardLock, canonicalPath, LockError, withLock } = await import('../shared/src/lock.js');

const LOCK = join(REPO, 'dist', 'shared', 'src', 'lock.js');
/** A process that takes the lock, adds one to the counter with a pause between read and write, and releases. */
const WORKER = `
import { readFileSync, writeFileSync } from 'node:fs';
const { withLock } = await import(process.argv[1]);
const [lock, counter, rounds] = process.argv.slice(2);
for (let i = 0; i < Number(rounds); i++) {
  await withLock(lock, async () => {
    const n = Number(readFileSync(counter, 'utf8'));
    await new Promise((r) => setTimeout(r, 5));
    writeFileSync(counter, String(n + 1));
  });
}
`;
/** A process that takes the lock and then sits until it is killed. */
const HOLDER = `
const { acquireLock } = await import(process.argv[1]);
await acquireLock(process.argv[2]);
console.log('held');
setInterval(() => undefined, 1000);
`;
const node = (script: string, args: string[]): ReturnType<typeof spawn> => spawn(process.execPath, ['--input-type=module', '-e', script, LOCK, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
const ended = (child: ReturnType<typeof spawn>): Promise<number | null> => new Promise((r) => child.once('close', r));

describe('the lock', () => {
  it('lets one holder in at a time: four processes, no lost update', async () => {
    const lock = join(dir, 'a.lock');
    const counter = join(dir, 'counter');
    writeFileSync(counter, '0');
    const codes = await Promise.all([1, 2, 3, 4].map(() => ended(node(WORKER, [lock, counter, '15']))));
    expect(codes).toEqual([0, 0, 0, 0]);
    expect(readFileSync(counter, 'utf8')).toBe('60');
  });

  it('is released by the kernel when the holder is killed, and three waiters then go in one by one', async () => {
    const lock = join(dir, 'b.lock');
    const holder = node(HOLDER, [lock]);
    let out = '';
    holder.stdout!.on('data', (d) => { out += String(d); });
    await until(() => out.includes('held'));
    const inode = statSync(lock).ino;
    const order: number[] = [];
    let inside = 0;
    let most = 0;
    const waiters = [1, 2, 3].map((n) => withLock(lock, async () => {
      most = Math.max(most, ++inside);
      order.push(n);
      await sleep(30);
      inside--;
    }));
    await sleep(300);
    expect(order).toEqual([]); // the holder lives: nobody is in, and nobody stole the lock
    holder.kill('SIGKILL');
    await Promise.all(waiters);
    expect(order.sort()).toEqual([1, 2, 3]);
    expect(most).toBe(1);
    expect(statSync(lock).ino).toBe(inode); // the lock file is never replaced
  });

  it('gives up after the wait, and says so', async () => {
    const lock = join(dir, 'c.lock');
    const release = await acquireLock(lock);
    await expect(acquireLock(lock, 1)).rejects.toThrow(LockError);
    await release();
    await (await acquireLock(lock, 1))();
    expect(existsSync(lock)).toBe(true);
  });

  it('releases when the work throws', async () => {
    const lock = join(dir, 'd.lock');
    await expect(withLock(lock, () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await withLock(lock, () => 7, 2)).toBe(7);
  });

  it('gives one key and one lock file to every spelling of a board path', () => {
    const real = join(dir, 'proj', 'board', 'q.jsonl');
    expect(canonicalPath(join(dir, 'proj', 'x', '..', 'board', 'q.jsonl'))).toBe(canonicalPath(real));
    expect(boardKey(join(dir, 'proj', '.', 'board', 'q.jsonl'))).toBe(boardKey(real));
    expect(boardLock(real)).toMatch(/state\/locks\/board-[0-9a-f]{16}\.lock$/);
    expect(boardKey(join(dir, 'other.jsonl'))).not.toBe(boardKey(real));
  });
});
