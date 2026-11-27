import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO } from './helpers.js';

// plan0.md D6 and the bench rules: no file of the repository may carry a host path as a
// literal. A port of the sibling repos' tests/test_no_host_paths.py. The roots are put
// together at run time, so this file passes its own check.
const SUFFIXES = new Set([
  '', '.py', '.sh', '.js', '.mjs', '.ts', '.tsx', '.rs', '.toml', '.yaml', '.yml', '.json', '.jsonl',
  '.html', '.css', '.md', '.txt', '.template', '.example', '.service', '.conf',
]);
const HOME = '/' + 'home';
const alt = (...names: string[]) => `(?:${names.join('|')})`;
// The family's host roots, old and new: a literal of the destination is as wrong as one
// of the origin. The lookbehind lets `~/proj` and `:/proj` (container mounts) through;
// the plain `user` home is a container user, so only its `proj` folder counts.
const HOST_PATH = new RegExp(
  '(?<![\\w.~-])(?:' +
    [
      `/data/${alt('proj', 'agents', 'aproj')}`,
      `/proj/${alt('agents', 'aproj', 'wikval', 'my' + 'Gits', 'academic')}`,
      `${HOME}/${'vl' + 'ad'}`,
      `${HOME}/user/proj`,
    ].join('|') +
    ')(?![\\w-])',
);

/** Tracked files plus new ones not yet added (ignored files stay out). */
function repoFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' });
  return out.split('\0').filter(Boolean);
}

describe('host paths', () => {
  it('no file of the repository carries a host path as a literal', () => {
    const hits: string[] = [];
    for (const rel of repoFiles()) {
      const path = join(REPO, rel);
      if (!SUFFIXES.has(extname(rel)) || !statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
        if (HOST_PATH.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(hits, `host paths in repository files:\n${hits.join('\n')}`).toEqual([]);
  });

  it('the pattern catches the roots and lets the allowed forms through', () => {
    const root = '/proj/' + 'my' + 'Gits';
    expect(HOST_PATH.test(`cd ${root}/bench/solwrk`)).toBe(true);
    expect(HOST_PATH.test(`"/data${root}"`)).toBe(true);
    expect(HOST_PATH.test(`${HOME}/${'vl' + 'ad'}/.config`)).toBe(true);
    expect(HOST_PATH.test(`-v ~${root}:/work`)).toBe(false);
    expect(HOST_PATH.test(`${HOME}/user/.config/solwrk/config.yaml`)).toBe(false);
    expect(HOST_PATH.test('/proj/' + 'my' + 'GitsOther')).toBe(false);
  });
});
