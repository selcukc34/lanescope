#!/usr/bin/env node
// Package boundary check: code in packages/<name>/ may import another package
// only by its package name (resolved through the npm workspace), never by a
// relative path out of its own folder or by a path that starts with
// packages/. Keeps each package movable to a repository of its own.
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
  for (const name of packages.sort()) {
    const packageDir = path.join(packagesDir, name);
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
      console.error(`  ${v.file}:${v.line}: '${v.specifier}' ${v.reason}; import other packages by name, e.g. 'twx-kit'`);
    }
    return 1;
  }
  console.log(`check-package-boundaries: OK (${packages.length} package(s), ${files} files)`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
