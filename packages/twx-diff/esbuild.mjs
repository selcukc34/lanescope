// Builds the command line tool: dist/twx-diff.cjs (Node, CommonJS, one file
// with twx-kit and its dependencies bundled), the "twx-diff" bin.
import { chmodSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// Paths below are relative to this package, wherever the script is run from.
process.chdir(path.dirname(fileURLToPath(import.meta.url)));

await esbuild.build({
  entryPoints: ['src/bin.ts'],
  outfile: 'dist/twx-diff.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  banner: { js: '#!/usr/bin/env node' },
  sourcesContent: false,
  logLevel: 'info',
});
chmodSync('dist/twx-diff.cjs', 0o755);
