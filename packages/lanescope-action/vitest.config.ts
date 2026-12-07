import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // The tests build small git repositories and run git.
    testTimeout: 30000,
  },
});
