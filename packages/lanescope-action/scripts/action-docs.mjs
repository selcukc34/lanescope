#!/usr/bin/env node
// Writes the inputs and outputs tables of action.yml into the READMEs of
// lanescope-action (README.md and publish/README.md), between
// <!-- action-docs:inputs --> / <!-- action-docs:outputs --> and
// <!-- /action-docs -->. action.yml is the one source: edit a description
// there and run this.
//
//   node scripts/action-docs.mjs [--check]
//
// --check changes nothing and fails when a table is out of date
// (test/publish.test.ts and assemble-publish.mjs check it too).

import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { PACKAGE_DIR, withActionTables } from './release-lib.mjs';

export const READMES = ['README.md', path.join('publish', 'README.md')];

const check = process.argv.includes('--check');
const actionYml = readFileSync(path.join(PACKAGE_DIR, 'action.yml'), 'utf8');
let stale = 0;
for (const file of READMES) {
  const full = path.join(PACKAGE_DIR, file);
  const text = readFileSync(full, 'utf8');
  const next = withActionTables(text, actionYml);
  if (next === text) continue;
  stale += 1;
  if (check) console.error(`action-docs: ${file} is out of date with action.yml (npm run docs -w lanescope-action).`);
  else {
    writeFileSync(full, next);
    console.log(`action-docs: updated ${file}`);
  }
}
if (stale === 0) console.log('action-docs: the READMEs match action.yml.');
process.exitCode = check && stale > 0 ? 1 : 0;
