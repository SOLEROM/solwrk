// The keyboard shortcuts of the cockpit, as the browser asks for them: the defaults of
// shared/src/shortcuts.ts with what `shortcuts.yaml` in the local config folder changes.
// The file is written by the Config view (configdocs.ts) or by hand. Whatever is wrong
// with it, the cockpit keeps working: a wrong entry is left out and named, and a file that
// cannot be read at all gives the defaults.
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { configDir } from '../../shared/src/paths.js';
import type { ShortcutsView } from '../../shared/src/protocol.js';
import { checkShortcuts, defaultBindings, mergeShortcuts } from '../../shared/src/shortcuts.js';
import { LOCAL_SHORTCUTS } from './configdocs.js';

const MAX_BYTES = 256 * 1024;

export async function shortcutsInForce(): Promise<ShortcutsView> {
  const file = join(configDir(), LOCAL_SHORTCUTS);
  const broken = (why: string): ShortcutsView => ({ bindings: defaultBindings(), errors: [`${LOCAL_SHORTCUTS} is not used, the defaults apply: ${why}`] });
  let text: string;
  try {
    const st = await fs.lstat(file); // like the Config view: a link in the config folder is not followed
    if (!st.isFile()) return broken('it is not a regular file');
    if (st.size > MAX_BYTES) return broken('it is larger than 256 kB');
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { bindings: defaultBindings(), errors: [] };
    return broken('it cannot be read');
  }
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    return broken((err as Error).message.split('\n')[0]);
  }
  const { overrides, errors } = checkShortcuts(raw);
  return { bindings: mergeShortcuts(overrides), errors };
}
