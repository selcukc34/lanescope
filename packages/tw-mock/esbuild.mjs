// Builds the command line tool: dist/tw-mock.cjs (Node 20 or later,
// CommonJS, one file with twx-kit, acorn, yaml and their dependencies
// bundled), the "tw-mock" bin, and dist/THIRD_PARTY_NOTICES.txt (the
// licences of the bundled npm packages, from the build's metafile; see
// scripts/notices.mjs). The release ships both files.
import { chmodSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { bundledPackages, renderNotices } from './scripts/notices.mjs';

// Paths below are relative to this package, wherever the script is run from.
const PACKAGE = path.dirname(fileURLToPath(import.meta.url));
process.chdir(PACKAGE);

const result = await esbuild.build({
  entryPoints: ['src/bin.ts'],
  outfile: 'dist/tw-mock.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  banner: { js: '#!/usr/bin/env node' },
  legalComments: 'eof',
  sourcesContent: false,
  metafile: true,
  logLevel: 'info',
});
chmodSync('dist/tw-mock.cjs', 0o755);
const packages = bundledPackages([{ workingDir: PACKAGE, inputs: Object.keys(result.metafile.inputs) }]);
writeFileSync('dist/THIRD_PARTY_NOTICES.txt', renderNotices(packages));
console.log(`tw-mock: dist/tw-mock.cjs ${(statSync('dist/tw-mock.cjs').size / 1024).toFixed(1)} KB, dist/THIRD_PARTY_NOTICES.txt (${packages.length} packages)`);
