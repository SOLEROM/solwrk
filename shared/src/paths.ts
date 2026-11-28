// Locations solWrk uses. Nothing here is a host path: every location is derived from this
// module's own position, the environment, or the user's home directory.
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let cachedRoot: string | undefined;

/** The solwrk repository root, found by walking up from this module. */
export function repoRoot(): string {
  if (cachedRoot) return cachedRoot;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'runner', 'roles')) && existsSync(join(dir, 'package.json'))) {
      cachedRoot = dir;
      return dir;
    }
    dir = dirname(dir);
  }
  throw new Error('solwrk: cannot find the repository root from ' + fileURLToPath(import.meta.url));
}

export const roleLibraryDir = (): string => join(repoRoot(), 'runner', 'roles');
export const tmuxConfFile = (): string => join(repoRoot(), 'runner', 'tmux.conf');
export const binDir = (): string => join(repoRoot(), 'bin');
export const cliEntry = (): string => join(repoRoot(), 'dist', 'runner', 'src', 'cli.js');

export function configDir(): string {
  return resolve(
    process.env.SOLWRK_CONFIG_DIR ??
      join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'solwrk'),
  );
}

/** The general settings layer: config/solwrk.yaml in this repository. Tests point it elsewhere. */
export const generalConfigFile = (): string =>
  resolve(process.env.SOLWRK_GENERAL_CONFIG ?? join(repoRoot(), 'config', 'solwrk.yaml'));
export const generalColorsFile = (): string => join(repoRoot(), 'config', 'colors.yaml');
export const localConfigFile = (): string => join(configDir(), 'config.yaml');

export function stateDir(): string {
  return resolve(
    process.env.SOLWRK_STATE_DIR ??
      join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'solwrk'),
  );
}

export function ensureDir(dir: string, mode = 0o700): string {
  mkdirSync(dir, { recursive: true, mode });
  return dir;
}

/** The tmux socket name (`tmux -L <name>`). Tests point this at a throwaway socket. */
export const tmuxSocket = (): string => process.env.SOLWRK_TMUX_SOCKET || 'solwrk';
