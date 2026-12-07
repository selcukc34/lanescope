// Builds the extension into dist/ (or another folder):
//   panel.js       the side panel page (ESM), loaded by panel.html
//   worker.js      the Web Worker that reads the .twx and runs the searches (ESM)
//   background.js  the service worker: opens the side panel on the toolbar button
//   report.js, report.css   the full report of Changes (twx-diff-report's page, bpmn-js)
//   manifest.json  static/manifest.json with the version of package.json
//   panel.html, panel.css, report.html, icons/   copied from static/
// Platform "browser", no shims, nothing from Node. --production minifies and
// writes no source maps (the zip of scripts/package.mjs holds none).
//
//   node esbuild.mjs [--production] [--watch]

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const PACKAGE = path.dirname(fileURLToPath(import.meta.url));

/** Builds the extension into `outdir` (absolute, or relative to this package). */
export async function buildExtension({ outdir = 'dist', production = false, watch = false } = {}) {
  const out = path.resolve(PACKAGE, outdir);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const { version } = JSON.parse(readFileSync(path.join(PACKAGE, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(path.join(PACKAGE, 'static', 'manifest.json'), 'utf8'));
  manifest.version = version;
  writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const name of ['panel.html', 'panel.css', 'report.html', 'icons']) {
    cpSync(path.join(PACKAGE, 'static', name), path.join(out, name), { recursive: true });
  }

  /** @type {import('esbuild').BuildOptions} */
  const options = {
    absWorkingDir: PACKAGE,
    entryPoints: { panel: 'src/panel/main.ts', worker: 'src/worker/worker.ts', background: 'src/background.ts', report: 'src/report/main.ts' },
    outdir: out,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: production,
    sourcemap: production ? false : 'linked',
    sourcesContent: false,
    legalComments: 'none',
    logLevel: 'warning',
  };
  if (watch) {
    const ctx = await esbuild.context(options);
    await ctx.watch();
    return out;
  }
  await esbuild.build(options);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await buildExtension({ production: process.argv.includes('--production'), watch: process.argv.includes('--watch') });
  console.log(`lanescope-browser: built ${path.relative(process.cwd(), out) || '.'}`);
}
