// npm run f5:prepare: fresh copies of the test inputs for manual (F5)
// testing, so the committed fixture folders are never touched.
//
// Deletes local/f5/ at the repository root and creates it again, then writes
// into it and lists every file:
// - the .zip, .bpmn and .md files of this package's test/fixtures/synthetic/bob/;
// - synthetic.twx, the synthetic export of twx-kit/testing, and
//   synthetic-toolkits.twx, the same with two packed toolkits (its
//   `toolkits` option);
// - the .twx files under local/fixtures/ (sub-folders too, at the same
//   relative path), when there are any.
// It writes nowhere else: the target must resolve to exactly that folder
// inside the repository, and nothing is followed through a symbolic link.
// local/ is ignored by git, so nothing copied can be committed.
//
// twx-kit/testing is TypeScript with extensionless imports, which Node cannot
// load as it is: esbuild (a dev dependency already) bundles it in memory to
// CommonJS, which runs here. No build step and no file outside local/f5.

import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const PACKAGE = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const SOURCE = path.join(PACKAGE, 'test', 'fixtures', 'synthetic', 'bob');
const EXTENSIONS = new Set(['.zip', '.bpmn', '.md']);
const SYNTHETIC_TWX = 'synthetic.twx';
const SYNTHETIC_TOOLKITS_TWX = 'synthetic-toolkits.twx';

function fail(message) {
  console.error(`f5:prepare: ${message}`);
  process.exit(1);
}

/** The first folder at or above the package that holds .git. */
function findRepoRoot(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) fail(`no .git folder above ${start}; run this inside the repository.`);
  }
}

const ROOT = findRepoRoot(PACKAGE);
const LOCAL = path.join(ROOT, 'local');
const TARGET = path.join(LOCAL, 'f5');
const FIXTURES = path.join(LOCAL, 'fixtures');

/** A path is a real folder (not a link) when it exists. */
function checkNotLink(p) {
  try {
    if (lstatSync(p).isSymbolicLink()) fail(`${path.relative(ROOT, p)} is a symbolic link; refusing to write through it.`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// The one folder this script may delete and write: local/f5 inside the repository.
const relative = path.relative(ROOT, TARGET);
if (relative !== path.join('local', 'f5') || relative.startsWith('..') || path.isAbsolute(relative)) {
  fail(`unexpected target ${TARGET}`);
}
for (const p of [LOCAL, TARGET]) checkNotLink(p);

rmSync(TARGET, { recursive: true, force: true });
mkdirSync(TARGET, { recursive: true });
if (realpathSync(TARGET) !== TARGET) fail(`${relative} does not resolve to itself; refusing to write.`);

const copied = [];
for (const entry of readdirSync(SOURCE, { withFileTypes: true })) {
  if (!entry.isFile() || !EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
  copyFileSync(path.join(SOURCE, entry.name), path.join(TARGET, entry.name));
  copied.push(entry.name);
}

/** The synthetic export of twx-kit/testing, built in memory (with `options`). */
async function syntheticTwxBytes(options = {}) {
  const { outputFiles } = await esbuild.build({
    stdin: { contents: "export { syntheticTwxBytes } from 'twx-kit/testing';", resolveDir: PACKAGE, loader: 'js' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports.syntheticTwxBytes(options);
}
writeFileSync(path.join(TARGET, SYNTHETIC_TWX), await syntheticTwxBytes());
copied.push(SYNTHETIC_TWX);
writeFileSync(path.join(TARGET, SYNTHETIC_TOOLKITS_TWX), await syntheticTwxBytes({ toolkits: true }));
copied.push(SYNTHETIC_TOOLKITS_TWX);

/** The .twx files under `dir` (relative to local/fixtures/), without following a symbolic link. */
function localTwx(dir) {
  const found = [];
  for (const entry of readdirSync(path.join(FIXTURES, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    // A link is neither a file nor a directory here, so it is never followed.
    if (entry.isDirectory()) found.push(...localTwx(relative));
    else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.twx') found.push(relative);
  }
  return found;
}
let fixtures = [];
try {
  if (!lstatSync(FIXTURES).isSymbolicLink() && lstatSync(FIXTURES).isDirectory()) fixtures = localTwx('');
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}
for (const name of fixtures) {
  if (copied.includes(name)) {
    console.warn(`f5:prepare: local/fixtures/${name} not copied: ${path.join(relative, name)} is the synthetic export.`);
    continue;
  }
  mkdirSync(path.dirname(path.join(TARGET, name)), { recursive: true });
  copyFileSync(path.join(FIXTURES, name), path.join(TARGET, name));
  copied.push(name);
}
copied.sort();

console.log(`f5:prepare: ${copied.length} files written to ${relative}${path.sep}`);
for (const name of copied) console.log(`  ${path.join(relative, name)}`);
console.log('Open these copies in the Extension Development Host; edit or write next to them freely.');
