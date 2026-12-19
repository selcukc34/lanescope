#!/usr/bin/env node
// Assembles the release tree of lanescope-action: the files that the release
// repository (selcukc34/lanescope-action) holds, and nothing else. See
// docs/RELEASING.md.
//
//   node scripts/assemble-publish.mjs [--version X.Y.Z] [--release] [--out <folder>]
//       [--dist <folder>] [--notes <file>] [--manifest <file>] [--source-sha <sha>]
//
// `npm run assemble -w lanescope-action` builds first (npm run build), then runs this.
//
// Only the files of TREE_FILES (release-lib.mjs) are copied, and the PNG
// screenshots in publish/docs/images/: one action.yml at the root, the bundle
// without a source map, its third-party notices, the release README, SECURITY.md,
// CHANGELOG.md and LICENSE. No workflow, test, source or node_modules file.
// The tree is the same bytes for the same commit (nothing in it names the date,
// the commit or the machine); the source commit and the bundle's sha256 go to
// the release note (--notes), not into the tree.
//
// Checks, each an error: the version (X.Y.Z, package.json, a non-empty
// CHANGELOG section; --release: a dated heading), the README's inputs and
// outputs tables against action.yml (npm run docs -w lanescope-action updates
// them), the README's images (in the tree; an absolute raw.githubusercontent.com
// URL at this version's tag), action.yml's Marketplace metadata (name,
// description length, branding), no source map in the bundle.
//
// --out (default <repo>/local/output/lanescope-action/publish) is emptied
// first; a folder that holds a file outside the tree is refused.

import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import {
  checkVersion,
  IMAGE_DIR,
  IMAGE_FILE,
  PACKAGE_DIR,
  PUBLISH_REPOSITORY,
  releaseNotes,
  ReleaseError,
  REPO_ROOT,
  sha256,
  TREE_FILES,
  withActionTables,
} from './release-lib.mjs';

export const DEFAULT_OUT = path.join(REPO_ROOT, 'local', 'output', 'lanescope-action', 'publish');

/** Branding colours GitHub accepts, and the Feather icons it leaves out (metadata syntax for actions). */
const COLORS = new Set(['white', 'black', 'yellow', 'blue', 'green', 'orange', 'red', 'purple', 'gray-dark']);
const OMITTED_ICONS = new Set(['coffee', 'columns', 'divide-circle', 'divide-square', 'divide', 'frown', 'hexagon', 'key', 'meh', 'mouse-pointer', 'smile', 'tool', 'x-octagon']);
export const MAX_DESCRIPTION = 125;

/** Marketplace metadata of action.yml. */
export function checkActionMetadata(actionYml) {
  const action = parse(actionYml);
  const errors = [];
  if (typeof action.name !== 'string' || action.name.trim() === '') errors.push('action.yml has no name.');
  if (typeof action.description !== 'string' || action.description.trim() === '') errors.push('action.yml has no description.');
  else if (action.description.length > MAX_DESCRIPTION) errors.push(`action.yml's description has ${action.description.length} characters; the Marketplace shows ${MAX_DESCRIPTION}.`);
  if (!COLORS.has(action.branding?.color)) errors.push(`action.yml's branding.color "${action.branding?.color}" is not one of ${[...COLORS].join(', ')}.`);
  if (typeof action.branding?.icon !== 'string' || OMITTED_ICONS.has(action.branding.icon)) errors.push(`action.yml's branding.icon "${action.branding?.icon}" is missing or not available.`);
  if (action.runs?.using !== 'composite') errors.push('action.yml is expected to be a composite action.');
  if (errors.length > 0) throw new ReleaseError(errors.join('\n'));
  return action;
}

/** Paths (relative, forward slashes) of every file under `dir`. */
function listFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    return e.isDirectory() ? listFiles(dir, rel) : [rel];
  });
}

/**
 * Builds the tree in `out` from the package folder (`dist` for the bundle). Returns the files
 * with their size and sha256, sorted by path.
 */
export function assemble({ version, release = false, out = DEFAULT_OUT, dist = path.join(PACKAGE_DIR, 'dist'), packageDir = PACKAGE_DIR } = {}) {
  const v = checkVersion({
    version,
    release,
    packageJson: readFileSync(path.join(packageDir, 'package.json'), 'utf8'),
    changelog: readFileSync(path.join(packageDir, 'CHANGELOG.md'), 'utf8'),
  });
  const actionYml = readFileSync(path.join(packageDir, 'action.yml'), 'utf8');
  checkActionMetadata(actionYml);

  const sources = TREE_FILES.map(([to, from]) => [to, from.startsWith('dist/') ? path.join(dist, from.slice('dist/'.length)) : path.join(packageDir, from)]);
  const imageSource = path.join(packageDir, 'publish', IMAGE_DIR);
  if (existsSync(imageSource)) {
    for (const name of readdirSync(imageSource).sort()) {
      if (name === '.gitkeep') continue;
      if (!IMAGE_FILE.test(name)) throw new ReleaseError(`publish/${IMAGE_DIR}/${name}: only lower-case .png screenshots go into the release tree.`);
      sources.push([`${IMAGE_DIR}/${name}`, path.join(imageSource, name)]);
    }
  }
  for (const [, from] of sources) if (!existsSync(from)) throw new ReleaseError(`${path.relative(REPO_ROOT, from)} is missing (run npm run build -w lanescope-action).`);

  const readme = readFileSync(path.join(packageDir, 'publish', 'README.md'), 'utf8');
  if (withActionTables(readme, actionYml) !== readme) {
    throw new ReleaseError("publish/README.md's inputs or outputs table differs from action.yml: run npm run docs -w lanescope-action.");
  }
  const tree = new Set(sources.map(([to]) => to));
  // Screenshots: relative (docs/images/...) or, as the Marketplace page needs (it is not
  // documented to resolve relative images), absolute at this version's tag of the release
  // repository. Either way the file must be in the tree, and the tag must be this version's.
  const rawPrefix = `https://raw.githubusercontent.com/${PUBLISH_REPOSITORY}/`;
  for (const m of readme.matchAll(/\]\(([^)\s]+)\)|src="([^"]+)"/g)) {
    const url = m[1] ?? m[2];
    let ref;
    if (url.startsWith(`${IMAGE_DIR}/`)) ref = url;
    else if (url.startsWith(rawPrefix)) {
      const [tag, ...rest] = url.slice(rawPrefix.length).split('/');
      if (tag !== v.tag) throw new ReleaseError(`publish/README.md shows ${url} at ${tag}; this release is ${v.tag}.`);
      ref = rest.join('/');
    } else continue;
    if (!tree.has(ref)) throw new ReleaseError(`publish/README.md shows ${ref}, which is not in publish/${IMAGE_DIR}/.`);
  }
  if (/sourceMappingURL/.test(readFileSync(sources.find(([to]) => to === 'dist/lanescope-action.cjs')[1], 'utf8'))) {
    throw new ReleaseError('dist/lanescope-action.cjs refers to a source map; the release carries none.');
  }

  if (existsSync(out)) {
    const stray = listFiles(out).filter((f) => !tree.has(f) && !f.startsWith(`${IMAGE_DIR}/`));
    if (stray.length > 0) throw new ReleaseError(`${out} holds files that are not part of a release tree (${stray.slice(0, 3).join(', ')}); choose an empty folder.`);
    rmSync(out, { recursive: true, force: true });
  }
  const files = [];
  for (const [to, from] of [...sources].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const target = path.join(out, to);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(from, target);
    chmodSync(target, 0o644);
    const bytes = readFileSync(target);
    files.push({ path: to, size: bytes.length, sha256: sha256(bytes) });
  }
  return { ...v, out, files };
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv[i + 1];
  };
  const pkg = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8'));
  const result = assemble({
    version: arg('--version') ?? pkg.version,
    release: argv.includes('--release'),
    out: path.resolve(arg('--out') ?? DEFAULT_OUT),
    dist: arg('--dist') === undefined ? undefined : path.resolve(arg('--dist')),
  });
  const bundle = result.files.find((f) => f.path === 'dist/lanescope-action.cjs');
  console.log(`assemble-publish: lanescope-action ${result.version}${result.unreleased ? ' (unreleased)' : ''} into ${path.relative(process.cwd(), result.out) || '.'}`);
  for (const f of result.files) console.log(`  ${f.sha256}  ${String(f.size).padStart(8)}  ${f.path}`);
  if (arg('--manifest') !== undefined) writeFileSync(path.resolve(arg('--manifest')), `${JSON.stringify({ version: result.version, files: result.files }, null, 2)}\n`);
  if (arg('--notes') !== undefined) {
    const sourceSha = arg('--source-sha') ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: PACKAGE_DIR, encoding: 'utf8' }).trim();
    writeFileSync(path.resolve(arg('--notes')), releaseNotes({ version: result.version, section: result.section, sourceSha, bundleSha256: bundle.sha256, treeFiles: result.files }));
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof ReleaseError)) throw e;
    console.error(`assemble-publish: ${e.message}`);
    process.exitCode = 1;
  }
}
