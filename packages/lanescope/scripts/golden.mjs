#!/usr/bin/env node
// npm run golden -- <label>: a behaviour snapshot of the reading pipeline
// (see golden/snapshot.ts), written to
// <repo root>/local/output/lanescope/golden/<label>/<input>.json.
//
// Run it with one label (e.g. "before") before a refactoring and with another
// ("after") once it is done, then compare the two folders:
//   diff -r local/output/lanescope/golden/before local/output/lanescope/golden/after
//
// It bundles golden/snapshot.ts with esbuild into the output folder and runs
// the bundle, so nothing is built inside the repository. It reads the real
// exports in local/fixtures/ (when there are none, only the committed Bob
// fixtures are read) and writes only under local/output/lanescope/golden/.

import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const PACKAGE = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

function fail(message) {
  console.error(`golden: ${message}`);
  process.exit(1);
}

/** The first folder at or above the package that holds .git. */
function findRepoRoot(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) fail(`no .git folder above ${start}; run this inside the repository.`);
  }
}

const label = process.argv[2];
if (!label || !/^[A-Za-z0-9_-]+$/.test(label)) fail('give a label of letters, digits, "-" or "_", e.g. npm run golden -- before');

const root = findRepoRoot(PACKAGE);
const goldenDir = path.join(root, 'local', 'output', 'lanescope', 'golden');
const outDir = path.join(goldenDir, label);
const bundle = path.join(goldenDir, '.build', 'snapshot.cjs');

if (!existsSync(path.join(root, 'local', 'fixtures'))) {
  console.log('golden: no local/fixtures/ folder; only the committed Bob fixtures are read.');
}

await esbuild.build({
  entryPoints: [path.join(PACKAGE, 'scripts', 'golden', 'snapshot.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  // Resolved at run time from the repository's node_modules, as the extension does without a copied elk.bundled.js.
  external: ['vscode', 'elkjs/lib/elk.bundled.js'],
  logLevel: 'warning',
});

const { writeSnapshots } = createRequire(import.meta.url)(bundle);
const written = await writeSnapshots(root, PACKAGE, outDir);
console.log(`golden: ${written.length} file(s) in ${path.relative(root, outDir)}`);
