// Builds into dist/:
//   ui/report-ui.js, ui/report-ui.css   the report page (browser, IIFE, minified): what
//                                       renderReportHtml puts inline in every report
//   twx-diff-report.cjs                 the command line (Node, CommonJS, one file), the
//                                       "twx-diff-report" bin, with the page inside it
//
//   node esbuild.mjs

import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const PACKAGE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Builds the report page into `outdir` (report-ui.js, report-ui.css); returns their texts and
 * esbuild's metafile (its input paths relative to this package), which lists the bundled packages.
 */
export async function buildUi({ outdir = path.join(PACKAGE, 'dist', 'ui') } = {}) {
  mkdirSync(outdir, { recursive: true });
  const result = await esbuild.build({
    absWorkingDir: PACKAGE,
    entryPoints: { 'report-ui': 'src/ui/standalone.ts' },
    outdir,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    sourcemap: false,
    // Licence comments of bpmn-js and its libraries stay, at the end of the file.
    legalComments: 'eof',
    charset: 'utf8',
    metafile: true,
    logLevel: 'warning',
  });
  return {
    script: readFileSync(path.join(outdir, 'report-ui.js'), 'utf8'),
    style: readFileSync(path.join(outdir, 'report-ui.css'), 'utf8'),
    metafile: { workingDir: PACKAGE, inputs: Object.keys(result.metafile.inputs) },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ui = await buildUi();
  const outfile = path.join(PACKAGE, 'dist', 'twx-diff-report.cjs');
  await esbuild.build({
    absWorkingDir: PACKAGE,
    entryPoints: ['src/bin.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    banner: { js: '#!/usr/bin/env node' },
    define: { __TWX_DIFF_REPORT_UI__: JSON.stringify({ script: ui.script, style: ui.style }) },
    sourcesContent: false,
    logLevel: 'warning',
  });
  chmodSync(outfile, 0o755);
  const kb = (s) => `${(s.length / 1024).toFixed(1)} KB`;
  console.log(`twx-diff-report: built dist/ui (script ${kb(ui.script)}, styles ${kb(ui.style)}) and dist/twx-diff-report.cjs`);
}
