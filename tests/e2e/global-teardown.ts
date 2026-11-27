// After the last spec: whatever a spec file left behind (a worker that was killed never ran
// its own teardown) is ended here, and the run's folder is removed. Only what this run
// started is touched: the processes and the tmux sockets it wrote down itself.
import { rmSync } from 'node:fs';
import { ROOT_ENV, sweep } from './support/cockpit.js';

export default function globalTeardown(): void {
  const root = process.env[ROOT_ENV];
  if (!root) return;
  sweep(root);
  rmSync(root, { recursive: true, force: true });
}
