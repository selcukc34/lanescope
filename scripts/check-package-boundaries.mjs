#!/usr/bin/env node
// Package boundary check: code in packages/<name>/ may import another package
// only by its package name (resolved through the npm workspace), never by a
// relative path out of its own folder or by a path that starts with
// packages/. Keeps each package movable to a repository of its own.
//
// It also checks which workspace packages a package may import at all
// (ALLOWED_DEPENDENCIES, by package name; a package not listed there is not
// checked; no package lists lanescope-browser, so nothing imports it), and
// that the src/ of lanescope-core, lanescope-browser, twx-diff and
// twx-diff-report reaches twx-kit only through its Node-free entry
// twx-kit/core (ENTRY_RULES; their tests may use any entry). twx-diff depends
// on twx-kit only: it is to be published, and a published package cannot
// depend on a private one; nothing in twx-diff imports twx-diff-report or
// lanescope-core (the report builds on twx-diff, not the other way round).
// lanescope-action builds on twx-diff and twx-diff-report; nothing imports it.
// tw-mock (a Node package: it runs scripts with node:vm) depends on twx-kit
// only, through any of its entries; nothing imports it.
// Lanescope compares two TWX exports with twx-diff (its root entry) and
// shows twx-diff-report's page in a panel (its Node-free entries); so does
// lanescope-browser (its Changes tab and its report page).
//
//   node scripts/check-package-boundaries.mjs [--root <dir>]
//
// Reads every .ts/.tsx/.mts/.cts/.js/.mjs/.cjs file under packages/*/
// (node_modules, dist and out skipped) and checks the specifiers of
// import ... from, export ... from, import '...', import('...'), require('...')
// and require.resolve('...'). Exit code 0 when clean, 1 with the list of
// offending imports otherwise. --root checks another tree (used by the tests).
// Runs in `npm run lint`.

import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Workspace packages each package may import (by package name). */
export const ALLOWED_DEPENDENCIES = {
  'twx-kit': [],
  'lanescope-core': ['twx-kit'],
  lanescope: ['lanescope-core', 'twx-diff', 'twx-diff-report', 'twx-kit'],
  'lanescope-browser': ['lanescope-core', 'twx-diff', 'twx-diff-report', 'twx-kit'],
  'twx-diff': ['twx-kit'],
  'twx-diff-report': ['twx-diff', 'lanescope-core', 'twx-kit'],
  'lanescope-action': ['twx-diff', 'twx-diff-report', 'twx-kit'],
  'tw-mock': ['twx-kit'],
};

/** Entries of a workspace package that the files under `dirs` of a package may import. */
export const ENTRY_RULES = {
  lanescope: [
    { dirs: ['src', 'webview'], dependency: 'twx-diff', entries: ['twx-diff'], why: "twx-diff's Node-free root entry" },
    { dirs: ['src', 'webview'], dependency: 'twx-diff-report', entries: ['twx-diff-report', 'twx-diff-report/ui', 'twx-diff-report/ui.css'], why: "twx-diff-report's Node-free entries" },
  ],
  'lanescope-core': [{ dirs: ['src'], dependency: 'twx-kit', entries: ['twx-kit/core'], why: "twx-kit's Node-free entry" }],
  'lanescope-browser': [
    { dirs: ['src'], dependency: 'twx-kit', entries: ['twx-kit/core'], why: "twx-kit's Node-free entry" },
    { dirs: ['src'], dependency: 'twx-diff', entries: ['twx-diff'], why: "twx-diff's Node-free root entry" },
    { dirs: ['src'], dependency: 'twx-diff-report', entries: ['twx-diff-report', 'twx-diff-report/ui', 'twx-diff-report/ui.css'], why: "twx-diff-report's Node-free entries" },
  ],
  'twx-diff': [{ dirs: ['src'], dependency: 'twx-kit', entries: ['twx-kit/core'], why: "twx-kit's Node-free entry" }],
  'twx-diff-report': [
    { dirs: ['src'], dependency: 'twx-kit', entries: ['twx-kit/core'], why: "twx-kit's Node-free entry" },
    { dirs: ['src'], dependency: 'twx-diff', entries: ['twx-diff', 'twx-diff/node'], why: "twx-diff's public entries" },
  ],
  'lanescope-action': [
    { dirs: ['src'], dependency: 'twx-kit', entries: ['twx-kit/core'], why: "twx-kit's Node-free entry" },
    { dirs: ['src'], dependency: 'twx-diff', entries: ['twx-diff'], why: "twx-diff's root entry" },
    { dirs: ['src'], dependency: 'twx-diff-report', entries: ['twx-diff-report', 'twx-diff-report/node'], why: "twx-diff-report's public entries" },
  ],
};

const EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', '.git']);

const SPECIFIER_PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g,
  /\bimport\s*(['"])([^'"]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
  /\brequire(?:\.resolve)?\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
];

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...sourceFiles(path.join(dir, entry.name)));
    } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
      files.push(path.join(dir, entry.name));
    }
  }
  return files;
}

/** Specifiers of a source text, with their line numbers. */
export function specifiers(text) {
  const found = [];
  for (const pattern of SPECIFIER_PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      const at = m.index + m[0].lastIndexOf(m[2]);
      found.push({ specifier: m[2], line: text.slice(0, at).split('\n').length });
    }
  }
  return found;
}

/** The package name in <dir>/package.json, else the folder name. */
function packageName(dir) {
  try {
    const name = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).name;
    if (typeof name === 'string' && name) return name;
  } catch {
    // No or unreadable package.json: the folder name.
  }
  return path.basename(dir);
}

/** The package a bare specifier names ("twx-kit/core" -> "twx-kit", "@a/b/c" -> "@a/b"). */
function specifierPackage(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** Imports that cross a package boundary, for every package under root/packages. */
export function checkBoundaries(root) {
  const packagesDir = path.join(root, 'packages');
  let packages;
  try {
    packages = readdirSync(packagesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (err) {
    if (err.code === 'ENOENT') return { packages: [], files: 0, violations: [] };
    throw err;
  }
  const violations = [];
  let files = 0;
  const names = new Map(packages.map((dir) => [dir, packageName(path.join(packagesDir, dir))]));
  const workspace = new Set(names.values());
  for (const name of packages.sort()) {
    const packageDir = path.join(packagesDir, name);
    const own = names.get(name);
    const allowed = Object.hasOwn(ALLOWED_DEPENDENCIES, own) ? ALLOWED_DEPENDENCIES[own] : undefined;
    const entryRules = Object.hasOwn(ENTRY_RULES, own) ? ENTRY_RULES[own] : [];
    for (const file of sourceFiles(packageDir)) {
      files++;
      const rel = path.relative(root, file).split(path.sep).join('/');
      for (const { specifier, line } of specifiers(readFileSync(file, 'utf8'))) {
        let reason;
        if (/^\/?packages\//.test(specifier)) {
          reason = 'starts with packages/';
        } else if (specifier.startsWith('.') || path.isAbsolute(specifier)) {
          const target = path.resolve(path.dirname(file), specifier);
          const inside = path.relative(packageDir, target);
          if (inside.startsWith('..') || path.isAbsolute(inside)) reason = `leaves packages/${name}/`;
        } else {
          const target = specifierPackage(specifier);
          if (workspace.has(target) && target !== own) {
            const inDir = path.relative(packageDir, file).split(path.sep)[0];
            const rule = entryRules.find((r) => r.dependency === target && r.dirs.includes(inDir));
            if (allowed && !allowed.includes(target)) {
              reason = `${own} may not import ${target} (allowed: ${allowed.length > 0 ? allowed.join(', ') : 'no workspace package'})`;
            } else if (rule && !rule.entries.includes(specifier)) {
              reason = `${own}/${inDir}/ imports ${target} only through ${rule.entries.join(', ')} (${rule.why})`;
            }
          }
        }
        if (reason) violations.push({ file: rel, line, specifier, reason });
      }
    }
  }
  return { packages, files, violations };
}

function main(argv) {
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { packages, files, violations } = checkBoundaries(root);
  if (violations.length > 0) {
    console.error(`check-package-boundaries: ${violations.length} import(s) cross a package boundary:`);
    for (const v of violations) {
      const hint = v.reason.startsWith('leaves') || v.reason.startsWith('starts') ? "; import other packages by name, e.g. 'twx-kit'" : '';
      console.error(`  ${v.file}:${v.line}: '${v.specifier}' ${v.reason}${hint}`);
    }
    return 1;
  }
  console.log(`check-package-boundaries: OK (${packages.length} package(s), ${files} files)`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
