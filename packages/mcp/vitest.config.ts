import { defineConfig } from 'vitest/config';
import { ciOptions } from '../core/vitest.ci';

// Two projects. Unit tests are pure and fast. The browser tests start the built server
// (dist/cli.js) as a child process over stdio, with headless Chromium and the stand-in
// extension in test/standin, so the test script builds first. They run one file at a time,
// since each starts its own browser.
export default defineConfig({
  test: {
    ...ciOptions('mcp'),
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['test/**/*.test.ts'],
          exclude: ['test/**/*.browser.test.ts'],
        },
      },
      {
        test: {
          name: 'browser',
          environment: 'node',
          include: ['test/**/*.browser.test.ts'],
          fileParallelism: false,
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
