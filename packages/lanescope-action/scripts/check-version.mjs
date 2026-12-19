#!/usr/bin/env node
// Checks a version before it is published (publish-action.yml's first job):
// X.Y.Z, the version of package.json, a non-empty CHANGELOG section, and with
// --release a dated CHANGELOG heading. See release-lib.mjs checkVersion.
//
//   node scripts/check-version.mjs <X.Y.Z> [--release]

import { checkVersion, ReleaseError } from './release-lib.mjs';

const [version] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
try {
  const v = checkVersion({ version, release: process.argv.includes('--release') });
  console.log(`lanescope-action ${v.version}: tag ${v.tag}, major ${v.major}, source tag ${v.sourceTag}${v.unreleased ? ' (CHANGELOG: unreleased)' : ''}`);
} catch (e) {
  if (!(e instanceof ReleaseError)) throw e;
  console.error(`check-version: ${e.message}`);
  process.exitCode = 1;
}
