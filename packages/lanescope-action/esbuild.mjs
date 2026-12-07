// Builds the action's bundle: dist/lanescope-action.cjs (Node, CommonJS, one
// file with twx-diff, twx-diff-report, twx-kit and their dependencies, and
// the report page's script and styles inside it). action.yml runs it.
// dist/ is not committed to this repository.
//
//   node esbuild.mjs

import { statSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { buildUi } from 'twx-diff-report/esbuild';

const PACKAGE = path.dirname(fileURLToPath(import.meta.url));

// The report page (bpmn-js and the report UI), built by twx-diff-report into its dist/ui.
const ui = await buildUi();
const outfile = path.join(PACKAGE, 'dist', 'lanescope-action.cjs');
await esbuild.build({
  absWorkingDir: PACKAGE,
  entryPoints: ['src/bin.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  define: { __TWX_DIFF_REPORT_UI__: JSON.stringify(ui) },
  // Licence comments of the bundled packages stay, at the end of the file.
  legalComments: 'eof',
  sourcesContent: false,
  logLevel: 'warning',
});
console.log(`lanescope-action: built dist/lanescope-action.cjs (${(statSync(outfile).size / 1024 / 1024).toFixed(2)} MB)`);
