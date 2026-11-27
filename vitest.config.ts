import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**'], // the browser suite is Playwright's: `npm run test:e2e`
    pool: 'forks', // node-pty is a native module; keep each test file in its own process
    testTimeout: 60_000, // above the longest wait in tests/helpers.ts `until`
    hookTimeout: 60_000,
  },
});
