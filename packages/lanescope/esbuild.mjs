// Builds three bundles:
//   dist/extension.js       - extension host code (Node, CommonJS)
//   dist/webview/main.js    - webview UI (browser, IIFE)
//   dist/webview/report.js  - the diff report panel (browser, IIFE)
// and copies dist/elk.bundled.js, which the layout worker loads
// (src/bpmn/elkRunner.ts runs ELK in a worker thread, with a time limit).
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// Paths below are relative to this package, wherever the script is run from.
process.chdir(path.dirname(fileURLToPath(import.meta.url)));

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  minify: production,
  sourcemap: !production,
  sourcesContent: false,
  logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions[]} */
const configs = [
  {
    ...common,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    // elk.bundled.js is copied next to the bundle and loaded by the layout worker.
    external: ['vscode', 'elkjs/lib/elk.bundled.js'],
    // ELK runs in the layout worker only: the in-thread runner the diff report
    // would fall back to (it is always given the worker's) is a stub here.
    alias: { 'lanescope-core/diagram-elk': './src/bpmn/noElkInThread.ts' },
  },
  {
    ...common,
    entryPoints: ['webview/main.ts'],
    outfile: 'dist/webview/main.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
  {
    // The diff report panel: twx-diff-report's page (Open report).
    ...common,
    entryPoints: ['webview/report.ts'],
    outfile: 'dist/webview/report.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
];

// A production build starts from an empty dist/ so no stale files (such as
// source maps from a dev build) end up in the .vsix.
if (production) {
  rmSync('dist', { recursive: true, force: true });
}

mkdirSync('dist', { recursive: true });
// Resolved like a require, so it is found where npm installed it (hoisted to
// the repository root in the npm workspace).
copyFileSync(createRequire(import.meta.url).resolve('elkjs/lib/elk.bundled.js'), 'dist/elk.bundled.js');

if (watch) {
  const contexts = await Promise.all(configs.map((c) => esbuild.context(c)));
  await Promise.all(contexts.map((ctx) => ctx.watch()));
} else {
  await Promise.all(configs.map((c) => esbuild.build(c)));
}
