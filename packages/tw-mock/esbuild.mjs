// Builds the command line tool: dist/tw-mock.cjs (Node, CommonJS, one file
// with twx-kit, acorn and their dependencies bundled), the "tw-mock" bin.
import { chmodSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// Paths below are relative to this package, wherever the script is run from.
process.chdir(path.dirname(fileURLToPath(import.meta.url)));

await esbuild.build({
  entryPoints: ['src/bin.ts'],
  outfile: 'dist/tw-mock.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  banner: { js: '#!/usr/bin/env node' },
  sourcesContent: false,
  logLevel: 'info',
});
chmodSync('dist/tw-mock.cjs', 0o755);
console.log(`tw-mock: dist/tw-mock.cjs ${(statSync('dist/tw-mock.cjs').size / 1024).toFixed(1)} KB`);
