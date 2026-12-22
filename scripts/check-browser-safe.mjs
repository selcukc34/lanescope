#!/usr/bin/env node
// Browser-safe check: lanescope-core, lanescope-browser, twx-kit's Node-free
// entry (twx-kit/core), twx-diff's root entry, twx-diff-report's root
// entry and page and tw-mock's HTML report must run in a browser without
// Node. Bundles every source file of packages/lanescope-core/src and
// packages/lanescope-browser/src, packages/twx-kit/src/core.ts,
// packages/twx-diff/src/index.ts, packages/twx-diff-report/src/index.ts and
// its page (src/ui/standalone.ts), and packages/tw-mock/src/report.ts (with
// what they import; the Node parts, src/node.ts and the CLIs, are not
// reachable from them), with esbuild (platform
// "browser", no shims, nothing written) and fails when
//
//   - anything resolves to vscode, a node:* module or a Node builtin
//     (fs, path, os, crypto, buffer, ...), named with the file that imports it;
//   - a workspace source file in the bundle uses one of Node's globals
//     (Buffer, process, global, require, __dirname, __filename, setImmediate,
//     clearImmediate);
//   - a third-party file in the bundle uses one of them, unless its package
//     is listed in THIRD_PARTY_NODE_GLOBALS (browser builds that test for the
//     global or polyfill it), and only for the globals listed there.
//
// It also prints the size of lanescope-core's root entry bundled for the
// browser (minified ESM, and gzipped).
//
//   node scripts/check-browser-safe.mjs [--root <dir>]
//
// Exit code 0 when clean, 1 with the list of problems otherwise. --root checks
// another tree (used by the tests). Runs in `npm run lint` and in CI
// (`npm run check:browser-safe`).

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { builtinModules } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const NODE_GLOBALS = ['Buffer', 'process', 'global', 'require', '__dirname', '__filename', 'setImmediate', 'clearImmediate'];

/**
 * Third-party packages allowed to name Node's globals, and which. Both are
 * browser code that only tests for the global or brings its own polyfill:
 * jszip resolves to its browser build (dist/jszip.min.js: `typeof Buffer`
 * support checks, a setImmediate polyfill on the global object), and
 * fast-xml-parser tests `typeof Buffer !== "undefined"` before using it, and
 * elkjs's browserify build (elk.bundled.js, lanescope-core/diagram-elk)
 * names `global` only in `typeof global` tests and `require` only as
 * browserify's own module function. The smoke test
 * (packages/lanescope-core/test/browser) runs the bundle without these
 * globals.
 */
export const THIRD_PARTY_NODE_GLOBALS = {
  jszip: ['Buffer', 'process', 'global', 'require', 'setImmediate'],
  'fast-xml-parser': ['Buffer'],
  elkjs: ['global', 'require'],
};

const BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith('_')));

function isNodeOnly(specifier) {
  if (specifier === 'vscode' || specifier.startsWith('node:')) return true;
  return BUILTINS.has(specifier) || BUILTINS.has(specifier.split('/')[0]);
}

function tsFiles(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...tsFiles(full));
    else if (entry.isFile() && /\.ts$/.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(full);
  }
  return files.sort();
}

/** The package of a node_modules path ("node_modules/@a/b/x.js" -> "@a/b"). */
function packageOf(input) {
  const rest = input.slice(input.lastIndexOf('node_modules/') + 'node_modules/'.length).split('/');
  return rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
}

/** Node's globals a source file refers to (free references only, not properties or local names). */
function nodeGlobalsOf(file) {
  const define = Object.fromEntries(NODE_GLOBALS.map((g) => [g, `__NODE_GLOBAL_${g}__`]));
  const loader = /\.[cm]?tsx?$/.test(file) ? 'ts' : 'js';
  const code = esbuild.transformSync(readFileSync(file, 'utf8'), { loader, define, format: 'esm', logLevel: 'silent' }).code;
  return NODE_GLOBALS.filter((g) => code.includes(`__NODE_GLOBAL_${g}__`));
}

/** Problems of the bundle of root's lanescope-core, lanescope-browser, twx-kit/core, twx-diff, twx-diff-report and tw-mock's report, and the size of lanescope-core's root entry. */
export async function checkBrowserSafe(rootDir) {
  // esbuild reports real paths (on macOS the temp folder is under a symlink).
  const root = existsSync(rootDir) ? realpathSync(rootDir) : rootDir;
  const entryPoints = [
    ...tsFiles(path.join(root, 'packages', 'lanescope-core', 'src')),
    ...tsFiles(path.join(root, 'packages', 'lanescope-browser', 'src')),
    path.join(root, 'packages', 'twx-kit', 'src', 'core.ts'),
    path.join(root, 'packages', 'twx-diff', 'src', 'index.ts'),
    path.join(root, 'packages', 'twx-diff-report', 'src', 'index.ts'),
    path.join(root, 'packages', 'twx-diff-report', 'src', 'ui', 'standalone.ts'),
    path.join(root, 'packages', 'tw-mock', 'src', 'report.ts'),
  ].filter((f) => existsSync(f));
  const problems = [];
  if (entryPoints.length === 0) return { entryPoints, inputs: 0, problems, size: undefined };

  const rel = (p) => path.relative(root, path.resolve(root, p)).split(path.sep).join('/');
  const nodeOnly = {
    name: 'node-only',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point' || !isNodeOnly(args.path)) return undefined;
        problems.push(`${rel(args.importer)}: imports '${args.path}' (vscode or Node only; no shims in a browser)`);
        return { path: args.path, external: true };
      });
    },
  };
  let result;
  try {
    result = await esbuild.build({
      absWorkingDir: root,
      entryPoints,
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      outdir: 'out',
      write: false,
      metafile: true,
      logLevel: 'silent',
      plugins: [nodeOnly],
    });
  } catch (err) {
    for (const e of err.errors ?? [{ text: String(err) }]) {
      problems.push(`${e.location ? `${e.location.file}:${e.location.line}: ` : ''}${e.text}`);
    }
    return { entryPoints, inputs: 0, problems, size: undefined };
  }

  const inputs = Object.keys(result.metafile.inputs).filter((i) => !i.startsWith('(disabled)'));
  for (const input of inputs) {
    // Stylesheets the report page imports are bundled too; only scripts can name Node's globals.
    if (!/\.[cm]?[jt]sx?$/.test(input)) continue;
    const found = nodeGlobalsOf(path.resolve(root, input));
    if (found.length === 0) continue;
    if (input.includes('node_modules/')) {
      const pkg = packageOf(input);
      const allowed = Object.hasOwn(THIRD_PARTY_NODE_GLOBALS, pkg) ? THIRD_PARTY_NODE_GLOBALS[pkg] : [];
      const extra = found.filter((g) => !allowed.includes(g));
      if (extra.length > 0) problems.push(`${rel(input)}: uses Node's ${extra.join(', ')} (package ${pkg} is not known to be browser-safe)`);
    } else {
      problems.push(`${rel(input)}: uses Node's ${found.join(', ')} (use Uint8Array, TextDecoder and standard JavaScript)`);
    }
  }

  let size;
  const index = path.join(root, 'packages', 'lanescope-core', 'src', 'index.ts');
  if (problems.length === 0 && existsSync(index)) {
    const min = await esbuild.build({
      absWorkingDir: root,
      entryPoints: [index],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      minify: true,
      write: false,
      logLevel: 'silent',
    });
    const bytes = min.outputFiles[0].contents;
    size = { minified: bytes.length, gzipped: gzipSync(bytes).length };
  }
  return { entryPoints, inputs: inputs.length, problems, size };
}

async function main(argv) {
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { entryPoints, inputs, problems, size } = await checkBrowserSafe(root);
  if (problems.length > 0) {
    console.error(`check-browser-safe: ${problems.length} problem(s); this code must run in a browser without Node:`);
    for (const p of problems) console.error(`  ${p}`);
    return 1;
  }
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  const sizeText = size ? `; lanescope-core for the browser: ${kb(size.minified)} minified, ${kb(size.gzipped)} gzipped` : '';
  console.log(`check-browser-safe: OK (${entryPoints.length} entry file(s), ${inputs} module(s) bundled${sizeText})`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
