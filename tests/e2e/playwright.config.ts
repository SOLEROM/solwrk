// The end-to-end suite: headless Chromium against a cockpit of its own. Run it with
// `npm run test:e2e` (it builds first); `npm test` does not come here and needs no browser.
//
// Nothing of the host is touched: global-setup.ts makes one throwaway folder, and every spec
// file starts its own cockpit in it (support/cockpit.ts) with its own port, state and config
// folders, tmux socket, workload copy and the fake `claude` of the integration tests.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './specs',
  outputDir: './test-results', // traces and screenshots of failed tests; in .gitignore
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  // One spec file at a time: each starts panes in tmux, and where the repository is on NFS a
  // dozen files at once make single steps take many seconds (see tests/helpers.ts `until`).
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0, // a test that needs a second try is a flaky test: it must fail
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1500, height: 900 },
    headless: true,
    // The full Chromium in its new headless mode, not the headless shell: only it has the
    // browser's notification permission, which specs/08 needs.
    channel: 'chromium',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
});
