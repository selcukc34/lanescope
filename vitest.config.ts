import { defineConfig } from 'vitest/config';

// `npm test` at the root runs every package's tests (each with its own
// vitest.config.ts) and the tests of the repository scripts, in one run.
export default defineConfig({
  test: {
    projects: [
      'packages/*',
      {
        test: {
          name: 'repo-scripts',
          include: ['scripts/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});
