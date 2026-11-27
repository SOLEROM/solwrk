// Before the first spec: check that there is something to test, and make the one folder
// everything of this run lives in. The cockpits themselves are started per spec file.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../helpers.js';
import { ROOT_ENV } from './support/cockpit.js';

export default function globalSetup(): void {
  for (const built of [join('dist', 'backend', 'src', 'server.js'), join('dist', 'runner', 'src', 'cli.js'), join('frontend', 'dist', 'index.html')]) {
    if (!existsSync(join(REPO, built))) throw new Error(`${built} is missing: run \`npm run build\` first (\`npm run test:e2e\` does).`);
  }
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore' });
  } catch {
    throw new Error('tmux is not installed: the end-to-end suite runs real roles in tmux.');
  }
  process.env[ROOT_ENV] = mkdtempSync(join(tmpdir(), 'solwrk-e2e-'));
}
