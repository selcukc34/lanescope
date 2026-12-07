#!/usr/bin/env node
// Zips dist/ (built with `node esbuild.mjs --production`) into
// <repo root>/local/output/lanescope-browser/lanescope-browser-<version>.zip,
// a plain zip with manifest.json at its root, as Chrome Web Store and Edge
// Add-ons take it (nothing is published). Fails when dist/ holds anything
// that must not ship: a source map, a test, a .twx, a zip, or a file outside
// the expected set.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const PACKAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(PACKAGE, 'dist');

/** The files a release zip holds; anything else in dist/ fails the packaging. */
export const EXPECTED = /^(manifest\.json|panel\.html|panel\.css|panel\.js|report\.html|report\.css|report\.js|worker\.js|background\.js|icons\/icon(16|32|48|128)\.png)$/;

function findRepoRoot(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return start;
  }
}

function files(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

const { version } = JSON.parse(readFileSync(path.join(PACKAGE, 'package.json'), 'utf8'));
const list = files(DIST).sort();
const unexpected = list.filter((f) => !EXPECTED.test(f));
if (unexpected.length > 0) {
  console.error(`lanescope-browser package: dist/ holds files that must not ship (build with --production): ${unexpected.join(', ')}`);
  process.exit(1);
}
const zip = new JSZip();
// A fixed date keeps the zip the same for the same files.
const date = new Date('2026-01-01T00:00:00Z');
for (const f of list) zip.file(f, readFileSync(path.join(DIST, f)), { date, createFolders: false });
const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } });
const outDir = path.join(findRepoRoot(PACKAGE), 'local', 'output', 'lanescope-browser');
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `lanescope-browser-${version}.zip`);
writeFileSync(out, bytes);
console.log(`lanescope-browser: ${path.relative(process.cwd(), out)} (${list.length} files, ${(statSync(out).size / 1024).toFixed(1)} KB)`);
for (const f of list) console.log(`  ${f} (${(statSync(path.join(DIST, f)).size / 1024).toFixed(1)} KB)`);
