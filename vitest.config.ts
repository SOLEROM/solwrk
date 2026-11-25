import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    pool: 'forks', // node-pty is a native module; keep each test file in its own process
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
