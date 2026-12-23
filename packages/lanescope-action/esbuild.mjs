// Builds the action's bundle: dist/lanescope-action.cjs (Node, CommonJS, one
// file with twx-diff, twx-diff-report, twx-kit and their dependencies, and
// the report page's script and styles inside it), and
// dist/THIRD_PARTY_NOTICES.txt (the bundled npm packages and their licences,
// see scripts/notices.mjs). action.yml runs the bundle. dist/ is not committed
// to this repository; scripts/assemble-publish.mjs puts both files into the
// release tree.
//
//   node esbuild.mjs [--dist <folder>] [--ui <folder>]
//
// --dist builds into another folder than dist/, --ui the report page into
// another folder than twx-diff-report's dist/ui (the tests build twice into
// temp folders to check that the output is the same).

import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { buildUi } from 'twx-diff-report/esbuild';
import { bundledPackages, renderNotices } from './scripts/notices.mjs';

const PACKAGE = path.dirname(fileURLToPath(import.meta.url));

/** Builds the bundle and the notices into `distDir`; returns the number of bundled npm packages. */
export async function buildAction({ distDir = path.join(PACKAGE, 'dist'), uiDir } = {}) {
  // The report page (bpmn-js and the report UI), built by twx-diff-report (into its dist/ui by default).
  const ui = await buildUi(uiDir === undefined ? {} : { outdir: uiDir });
  mkdirSync(distDir, { recursive: true });
  const outfile = path.join(distDir, 'lanescope-action.cjs');
  const result = await esbuild.build({
    absWorkingDir: PACKAGE,
    entryPoints: ['src/bin.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    define: { __TWX_DIFF_REPORT_UI__: JSON.stringify({ script: ui.script, style: ui.style }) },
    // Licence comments of the bundled packages stay, at the end of the file
    // (they have none today; THIRD_PARTY_NOTICES.txt holds their licences).
    legalComments: 'eof',
    sourcesContent: false,
    metafile: true,
    logLevel: 'warning',
  });
  const packages = bundledPackages([ui.metafile, { workingDir: PACKAGE, inputs: Object.keys(result.metafile.inputs) }]);
  writeFileSync(path.join(distDir, 'THIRD_PARTY_NOTICES.txt'), renderNotices(packages));
  return { outfile, packages: packages.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i < 0 ? undefined : path.resolve(process.argv[i + 1]);
  };
  const { outfile, packages } = await buildAction({ distDir: arg('--dist'), uiDir: arg('--ui') });
  const rel = path.relative(PACKAGE, path.dirname(outfile)) || '.';
  console.log(`lanescope-action: built ${rel}/lanescope-action.cjs (${(statSync(outfile).size / 1024 / 1024).toFixed(2)} MB) and ${rel}/THIRD_PARTY_NOTICES.txt (${packages} packages)`);
}
