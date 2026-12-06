import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Builds the report UI once (into local/output/twx-diff-report/ui) for the tests that write reports.
    globalSetup: ['test/buildUi.ts'],
  },
});
