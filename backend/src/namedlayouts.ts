// The named layouts of each workload, in the cockpit's state folder: one file per workload,
// `named.<workload>.json`. Every change reads the file, applies the pure logic of
// shared/src/namedlayouts.ts and replaces the file in one step, one change at a time.
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import {
  findLayout, infos, migrateLegacy, putLayout, readStore, removeLayout, renameLayout, reorderLayout,
  type LayoutErrorCode, type NamedLayoutInfo, type NamedStore, type StoreResult,
} from '../../shared/src/namedlayouts.js';
import { ensureDir } from '../../shared/src/paths.js';

export class NamedLayoutError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const STATUS: Record<LayoutErrorCode, number> = { invalid: 400, duplicate: 409, missing: 404, full: 409 };
const missing = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT';

export class NamedLayouts {
  /** The last change of each workload: the next one waits for it. */
  private readonly queue = new Map<string, Promise<unknown>>();

  constructor(private readonly dir: string) {}

  private file(workload: string): string {
    return join(this.dir, `named.${workload}.json`);
  }

  /** One at a time per workload, so that two changes cannot both start from the same file. */
  private inTurn<T>(workload: string, work: () => Promise<T>): Promise<T> {
    const next = (this.queue.get(workload) ?? Promise.resolve()).then(work, work);
    const settled = next.catch(() => undefined);
    this.queue.set(workload, settled);
    void settled.then(() => { if (this.queue.get(workload) === settled) this.queue.delete(workload); });
    return next;
  }

  private async write(workload: string, store: NamedStore): Promise<void> {
    ensureDir(this.dir);
    const target = this.file(workload);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`; // replaced in one step: a reader never sees half a file
    await fs.writeFile(tmp, JSON.stringify(store), { mode: 0o600 });
    await fs.rename(tmp, target);
  }

  /**
   * Before layouts had names, a workload had one, in `user.<workload>.json`. It is taken over
   * once, as the first named layout; the old file stays where it is.
   */
  private async takeOver(workload: string): Promise<NamedStore> {
    const old = join(this.dir, `user.${workload}.json`);
    let store: NamedStore = { layouts: [] };
    try {
      const [text, stat] = await Promise.all([fs.readFile(old, 'utf8'), fs.stat(old)]);
      store = migrateLegacy(JSON.parse(text) as unknown, Math.round(stat.mtimeMs));
    } catch {
      return store; // no old layout, or one that cannot be read: nothing to take over
    }
    if (store.layouts.length > 0) await this.write(workload, store);
    return store;
  }

  private async read(workload: string): Promise<NamedStore> {
    let text: string;
    try {
      text = await fs.readFile(this.file(workload), 'utf8');
    } catch (err) {
      if (missing(err)) return this.takeOver(workload);
      throw new NamedLayoutError(`The named layouts of ${workload} cannot be read: ${(err as Error).message}`, 500);
    }
    try {
      return readStore(JSON.parse(text) as unknown);
    } catch {
      // Not overwritten by the next save: the file may still be worth repairing by hand.
      throw new NamedLayoutError(`The named layouts of ${workload} cannot be read: named.${workload}.json is not valid JSON.`, 500);
    }
  }

  private change(workload: string, apply: (store: NamedStore) => StoreResult): Promise<NamedLayoutInfo[]> {
    return this.inTurn(workload, async () => {
      const result = apply(await this.read(workload));
      if (!result.ok) throw new NamedLayoutError(result.error, STATUS[result.code]);
      await this.write(workload, result.store);
      return infos(result.store);
    });
  }

  /** The names and save times, in the order the layouts were made. */
  list(workload: string): Promise<NamedLayoutInfo[]> {
    return this.inTurn(workload, async () => infos(await this.read(workload)));
  }

  /** One layout as it was stored, hidden panels and all. */
  get(workload: string, name: unknown): Promise<object> {
    return this.inTurn(workload, async () => {
      const found = findLayout(await this.read(workload), name);
      if (!found) throw new NamedLayoutError(`There is no layout named "${String(name ?? '')}".`, 404);
      return found.layout;
    });
  }

  save(workload: string, name: unknown, layout: unknown, overwrite: boolean): Promise<NamedLayoutInfo[]> {
    return this.change(workload, (store) => putLayout(store, name, layout, Date.now(), overwrite));
  }

  rename(workload: string, from: unknown, to: unknown): Promise<NamedLayoutInfo[]> {
    return this.change(workload, (store) => renameLayout(store, from, to));
  }

  remove(workload: string, name: unknown): Promise<NamedLayoutInfo[]> {
    return this.change(workload, (store) => removeLayout(store, name));
  }

  reorder(workload: string, name: unknown, direction: -1 | 1): Promise<NamedLayoutInfo[]> {
    return this.change(workload, (store) => reorderLayout(store, name, direction));
  }
}
