// The in-app manual: Markdown pages under <repo>/help, listed and served read-only.
// A path is checked by shape, then resolved through symlinks, and must stay inside help/.
import { promises as fs } from 'node:fs';
import { join, sep } from 'node:path';
import type { HelpDoc, HelpEntry } from '../../shared/src/protocol.js';
import { FileError } from './files.js';

const MAX_PAGES = 200;
const MAX_DEPTH = 3;
const MAX_BYTES = 256 * 1024;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const PAGE = /^[A-Za-z0-9][A-Za-z0-9_-]*\.md$/;

/** The first `# heading` of a page, or its file name without the extension. */
function titleOf(text: string, file: string): string {
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(text.slice(0, 4096));
  return heading ? heading[1].slice(0, 120) : file.replace(/\.md$/, '');
}

/** The first 4 kB of a page: enough for its title, whatever the page's size. */
async function head(file: string): Promise<string> {
  try {
    const handle = await fs.open(file, 'r');
    try {
      const buf = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      return buf.toString('utf8', 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return '';
  }
}

/** Order inside one folder: index first, then getting-started, then by name. */
const rank = (name: string): number => (name === 'index.md' ? 0 : name === 'getting-started.md' ? 1 : 2);

/** Every page, in reading order: a folder's own pages first, then its sub-folders. */
export async function helpPages(root: string): Promise<HelpEntry[]> {
  const out: HelpEntry[] = [];
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const pages = entries.filter((e) => e.isFile() && PAGE.test(e.name))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    for (const page of pages) {
      if (out.length >= MAX_PAGES) return;
      out.push({ path: prefix + page.name, title: titleOf(await head(join(dir, page.name)), page.name) });
    }
    if (depth >= MAX_DEPTH) return;
    // Symbolic links are neither followed nor listed: isDirectory() is false for a link.
    const folders = entries.filter((e) => e.isDirectory() && SEGMENT.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of folders) await walk(join(dir, folder.name), `${prefix}${folder.name}/`, depth + 1);
  };
  await walk(root, '', 0);
  return out;
}

export async function helpDoc(root: string, rel: unknown): Promise<HelpDoc> {
  if (typeof rel !== 'string' || rel.length > 200) throw new FileError('bad help path');
  const parts = rel.split('/');
  const file = parts.pop() ?? '';
  if (parts.length > MAX_DEPTH || !PAGE.test(file) || !parts.every((p) => SEGMENT.test(p))) throw new FileError('bad help path');
  let real: string;
  let base: string;
  try {
    base = await fs.realpath(root);
    real = await fs.realpath(join(base, ...parts, file));
  } catch {
    throw new FileError('no such help page', 404);
  }
  if (!real.startsWith(base + sep)) throw new FileError('outside the help folder', 403);
  // A link inside help/ must not reach a hidden or non-page file either.
  const inner = real.slice(base.length + 1).split(sep);
  if (!PAGE.test(inner.pop() ?? '') || !inner.every((p) => SEGMENT.test(p))) throw new FileError('outside the help folder', 403);
  const st = await fs.stat(real);
  if (!st.isFile()) throw new FileError('no such help page', 404);
  if (st.size > MAX_BYTES) throw new FileError('this help page is too large', 413);
  const text = await fs.readFile(real, 'utf8');
  return { path: rel, title: titleOf(text, file), text };
}
