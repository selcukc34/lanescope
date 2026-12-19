#!/usr/bin/env node
// Privacy check of a release tree (or any folder) before it is published:
// counts what must not be in it, per rule and file, and fails on any hit.
//
//   node scripts/audit-tree.mjs <folder> [--deny <file>] [--json]
//
// Rules: the name of a private product (kept as base64 below, so that this
// file does not spread it either), home folders (/Users/,
// /home/, C:\Users\), e-mail addresses (outside THIRD_PARTY_NOTICES.txt,
// whose licence texts carry their authors' addresses), token and key
// patterns, zip bytes or base64 (an export inside the bundle), and the names
// of the synthetic test exports. --deny adds terms, one per line, matched
// without case (# starts a comment): the names of real apps and other words
// that live only on the maintainer's machine (local/, never committed), so
// CI runs without them. publish-action.yml runs it with gitleaks on the tree.

import { Buffer } from 'node:buffer';
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The private product name that must not appear (base64, matched without case). */
export const PRIVATE_NAME = Buffer.from('aW5zaWdodA==', 'base64').toString('utf8');

export const RULES = [
  { rule: 'private product name', re: new RegExp(PRIVATE_NAME, 'gi') },
  { rule: 'home folder', re: /\/Users\/|\/home\/|[A-Za-z]:\\\\?Users\\/g },
  { rule: 'e-mail address', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, skip: (file) => file === 'THIRD_PARTY_NOTICES.txt' },
  {
    rule: 'token or key',
    re: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9]{32,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  },
  // A zip entry header with its version bytes (jszip's "PK\x03\x04" constant has none), or zip base64.
  // eslint-disable-next-line no-control-regex -- binary bytes on purpose
  { rule: 'zip bytes', re: /PK\x03\x04[\x0a\x14\x2d]\x00|UEsDB[A-Za-z0-9+/]/g },
  { rule: 'synthetic test export', re: /Synthetic (Order|Kit|App)|Score Order|2055\.score-amount|test-token-0123456789/g },
];

/** Every file under `dir`, relative with forward slashes. */
function listFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    return e.isDirectory() ? listFiles(dir, rel) : [rel];
  });
}

/** Terms of a deny file: one per line, without blank lines and # comments. */
export function readDenyTerms(file) {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

/**
 * Counts the hits of every rule in every file of `dir`. Deny terms are matched as whole words
 * without case. Returns the files checked and the hits; the terms themselves are not returned.
 */
export function auditTree(dir, denyTerms = []) {
  const rules = [...RULES];
  if (denyTerms.length > 0) rules.push({ rule: 'deny list', re: new RegExp(`(?<![A-Za-z0-9])(${denyTerms.map(escape).join('|')})(?![A-Za-z0-9])`, 'gi') });
  const files = listFiles(dir).sort();
  const hits = [];
  for (const file of files) {
    // latin1 keeps every byte as one character, so binary rules match too.
    const text = readFileSync(path.join(dir, file)).toString('latin1');
    for (const { rule, re, skip } of rules) {
      if (skip?.(file)) continue;
      const count = [...text.matchAll(re)].length;
      if (count > 0) hits.push({ file, rule, count });
    }
  }
  return { files, rules: rules.map((r) => r.rule), hits };
}

function main(argv) {
  const dir = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--deny');
  if (dir === undefined) {
    console.error('Usage: audit-tree.mjs <folder> [--deny <file>] [--json]');
    return 2;
  }
  const denyAt = argv.indexOf('--deny');
  const terms = denyAt < 0 ? [] : readDenyTerms(argv[denyAt + 1]);
  const result = auditTree(path.resolve(dir), terms);
  if (argv.includes('--json')) console.log(JSON.stringify({ ...result, denyTerms: terms.length }, null, 2));
  else {
    console.log(`audit-tree: ${result.files.length} files, ${result.rules.length} rules${terms.length > 0 ? ` (${terms.length} deny terms)` : ''}.`);
    for (const rule of result.rules) {
      const n = result.hits.filter((h) => h.rule === rule).reduce((a, h) => a + h.count, 0);
      console.log(`  ${String(n).padStart(4)}  ${rule}`);
    }
    for (const h of result.hits) console.error(`audit-tree: ${h.file}: ${h.count} × ${h.rule}`);
    console.log(result.hits.length === 0 ? 'audit-tree: OK' : 'audit-tree: FAILED');
  }
  return result.hits.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
