#!/usr/bin/env node
// Tracked-file guard: fails when git tracks a file that must never be in this
// public repository (see CLAUDE.md). .gitignore keeps these files out; this
// check catches what slips past it (git add -f, a rename, a changed
// .gitignore). It reads the index, so staged files count too.
//
//   node scripts/check-tracked-files.mjs [--root <dir>] [--json]
//
// Exit code 0 when clean, 1 with the list of offending files otherwise.
// --root checks another work tree (used by the tests); --json prints
// { files, violations, allowedLarge } instead of text.
//
// Runs in `npm run lint`, in CI as its own step and from
// packages/lanescope/test/security/trackedFiles.test.ts. To run it before every
// commit, see CONTRIBUTING.md (optional pre-commit hook).

import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_BYTES = 1024 * 1024;

/** Committed screenshots, linked from the published README; large on purpose. */
const LARGE_ALLOWED = /^media\/screenshots\//;

/** The one committed description: Bob's input for the Order Delivery Process. */
const BOB_DESCRIPTION = 'packages/lanescope/test/fixtures/synthetic/bob/order-delivery-process-description.md';

/** Each rule: a name and a test on the repository-relative path (forward slashes). */
export const RULES = [
  { rule: 'BAW export (.twx)', test: (f) => /\.twx(\.|$)/i.test(path.posix.basename(f)) },
  { rule: 'private folder local/', test: (f) => /^local\//i.test(f) },
  { rule: 'old local fixture folder', test: (f) => /(^|\/)test\/fixtures\/(local|twx)\//i.test(f) },
  { rule: 'key or certificate', test: (f) => /\.(pem|key|p12|pfx|jks|keystore|crt)$/i.test(f) },
  {
    rule: 'environment file',
    test: (f) => {
      const base = path.posix.basename(f).toLowerCase();
      return (base === '.env' || base.startsWith('.env.')) && base !== '.env.example';
    },
  },
  { rule: '.npmrc', test: (f) => path.posix.basename(f).toLowerCase() === '.npmrc' },
  {
    rule: '.zip outside packages/*/test/fixtures/synthetic/',
    test: (f) => /\.zip$/i.test(f) && !/^packages\/[^/]+\/test\/fixtures\/synthetic\//.test(f),
  },
  { rule: 'description other than Bob input', test: (f) => /-description\.md$/i.test(f) && f !== BOB_DESCRIPTION },
];

/**
 * Checks a list of tracked files.
 * @param {{ path: string, size: number }[]} files
 */
export function checkFiles(files) {
  const violations = [];
  const allowedLarge = [];
  for (const { path: f, size } of files) {
    for (const { rule, test } of RULES) if (test(f)) violations.push({ file: f, rule });
    if (size > MAX_BYTES) {
      if (LARGE_ALLOWED.test(f)) allowedLarge.push({ file: f, size });
      else violations.push({ file: f, rule: `larger than 1 MB (${size} bytes)` });
    }
  }
  return { violations, allowedLarge };
}

/** Tracked files of a work tree, with their size in the index. */
export function trackedFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--format=%(objectsize) %(path)'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split('\0')
    .filter((e) => e !== '')
    .map((e) => {
      const space = e.indexOf(' ');
      return { path: e.slice(space + 1), size: Number(e.slice(0, space)) };
    });
}

function main(argv) {
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = trackedFiles(root);
  const { violations, allowedLarge } = checkFiles(files);

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ files: files.map((f) => f.path), violations, allowedLarge }, null, 2));
  } else {
    console.log(`check-tracked-files: ${files.length} tracked files checked.`);
    for (const { file, size } of allowedLarge) console.log(`  allowed large file: ${file} (${size} bytes)`);
    if (violations.length > 0) {
      console.error(`check-tracked-files: ${violations.length} file(s) must not be tracked:`);
      for (const { file, rule } of violations) console.error(`  ${file}  [${rule}]`);
      console.error('Remove them from the index (git rm --cached <file>) and keep them under local/.');
    } else {
      console.log('check-tracked-files: OK');
    }
  }
  return violations.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
