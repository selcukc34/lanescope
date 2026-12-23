// The release checks of tw-mock, for .github/workflows/release-tw-mock.yml and
// docker-tw-mock.yml (see docs/RELEASING.md):
//
//   node scripts/release.mjs check <X.Y.Z> [--release]   the version is package.json's and
//                                                       CHANGELOG.md has its section
//                                                       (--release: not "unreleased")
//   node scripts/release.mjs notes <X.Y.Z> <file>        writes the release notes: the
//                                                       CHANGELOG section of the version
//
// A release is tagged tw-mock-vX.Y.Z (never vX.Y.Z: those are Lanescope's).

import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export class ReleaseError extends Error {}

/** The tag of a tw-mock release. */
export const tagOf = (version) => `tw-mock-v${version}`;

/** `## 0.1.0`, `## 0.1.0 - (unreleased)` or `## 0.1.0 - 2027-01-04`: the heading of a version. */
function headingOf(changelog, version) {
  return changelog.split('\n').find((line) => {
    const m = /^## (\S+)(\s.*)?$/.exec(line);
    return m !== null && m[1] === version;
  });
}

/** The body of the version's section: from its heading to the next `## ` heading, trimmed. */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.indexOf(headingOf(changelog, version));
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .trim();
}

/**
 * Checks that `version` is X.Y.Z, is the version of package.json, and has a non-empty CHANGELOG
 * section; `release`: its heading must not say "unreleased". Returns the version, its tag and section.
 * @param {{ version: string, release?: boolean, packageJson?: string, changelog?: string }} o
 */
export function checkVersion({ version, release = false, packageJson, changelog }) {
  if (!SEMVER.test(version ?? '')) throw new ReleaseError(`"${version}" is not a version (X.Y.Z, e.g. 0.1.0).`);
  const pkg = JSON.parse(packageJson ?? readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8'));
  if (pkg.version !== version) throw new ReleaseError(`packages/tw-mock/package.json has version ${pkg.version}, not ${version}.`);
  const text = changelog ?? readFileSync(path.join(PACKAGE_DIR, 'CHANGELOG.md'), 'utf8');
  const heading = headingOf(text, version);
  if (heading === undefined) throw new ReleaseError(`packages/tw-mock/CHANGELOG.md has no "## ${version}" section.`);
  const section = changelogSection(text, version);
  if (section === undefined || section === '') throw new ReleaseError(`The CHANGELOG section of ${version} is empty.`);
  const unreleased = /unreleased/i.test(heading);
  if (release && unreleased) {
    throw new ReleaseError(`The CHANGELOG heading "${heading}" says unreleased: give it the release date ("## ${version} - YYYY-MM-DD") before a release.`);
  }
  return { version, tag: tagOf(version), section, unreleased };
}

/** The release notes: the CHANGELOG section, then how to check and run the file. */
export function releaseNotes(section, version) {
  return [
    section,
    '',
    '---',
    '',
    `**Files:** \`tw-mock.cjs\` (one file, Node.js 22 or later, Node 20 still works but is end-of-life; twx-kit and every dependency inside), \`tw-mock.cjs.sha256\`, \`THIRD_PARTY_NOTICES.txt\`.`,
    '',
    '```sh',
    'sha256sum -c tw-mock.cjs.sha256',
    'node tw-mock.cjs --version',
    '```',
    '',
    `Docker: \`docker run --rm -v "$PWD:/work" ghcr.io/selcukc34/tw-mock:${version} test\` (once the image of this version is published).`,
    '',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, version, arg] = process.argv.slice(2);
  try {
    if (command === 'check') {
      const r = checkVersion({ version, release: process.argv.includes('--release') });
      console.log(`tw-mock ${r.version}: tag ${r.tag}${r.unreleased ? ' (CHANGELOG says unreleased)' : ''}`);
    } else if (command === 'notes' && arg) {
      const r = checkVersion({ version });
      writeFileSync(arg, releaseNotes(r.section, r.version));
    } else {
      console.error('Usage: node scripts/release.mjs check <X.Y.Z> [--release] | notes <X.Y.Z> <file>');
      process.exit(2);
    }
  } catch (e) {
    if (!(e instanceof ReleaseError)) throw e;
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
