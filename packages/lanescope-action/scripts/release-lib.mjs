// Shared by the release scripts of lanescope-action (assemble-publish.mjs,
// action-docs.mjs, publish-action.yml; mirror.mjs and audit-tree.mjs stand
// alone): the version checks, the
// CHANGELOG section of a version, the inputs and outputs tables made from
// action.yml, and the file list of the release tree. See docs/RELEASING.md.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const PACKAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.join(PACKAGE_DIR, '..', '..');

/** The repository the release tree is pushed to, and the repository it is built from. */
export const PUBLISH_REPOSITORY = 'selcukc34/lanescope-action';
export const SOURCE_REPOSITORY = 'selcukc34/lanescope';

/**
 * The release tree: each published path and the file it is copied from (relative to the
 * package folder). Nothing else goes into the tree. docs/images/ adds the README's
 * screenshots (PNG) that exist in publish/docs/images/.
 */
export const TREE_FILES = [
  ['action.yml', 'action.yml'],
  ['dist/lanescope-action.cjs', 'dist/lanescope-action.cjs'],
  ['THIRD_PARTY_NOTICES.txt', 'dist/THIRD_PARTY_NOTICES.txt'],
  ['README.md', 'publish/README.md'],
  ['SECURITY.md', 'publish/SECURITY.md'],
  ['CHANGELOG.md', 'CHANGELOG.md'],
  ['LICENSE', 'LICENSE'],
];
export const IMAGE_DIR = 'docs/images';
export const IMAGE_FILE = /^[a-z0-9][a-z0-9-]*\.png$/;

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export class ReleaseError extends Error {}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** `## 1.0.0`, `## 1.0.0 (unreleased)` or `## 1.0.0 - 2027-01-04`: the heading of a version. */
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
 * Checks that `version` is X.Y.Z and is the version of package.json, and that CHANGELOG.md has a
 * non-empty `## X.Y.Z` section. `release`: the heading must not say "unreleased" (the tree of a
 * release carries its CHANGELOG for good). Returns the version and its section.
 * @param {{ version: string, release?: boolean, packageJson?: string, changelog?: string }} o
 */
export function checkVersion({ version, release = false, packageJson, changelog }) {
  if (!SEMVER.test(version ?? '')) throw new ReleaseError(`"${version}" is not a version (X.Y.Z, e.g. 1.0.0).`);
  const pkg = JSON.parse(packageJson ?? readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8'));
  if (pkg.version !== version) throw new ReleaseError(`packages/lanescope-action/package.json has version ${pkg.version}, not ${version}.`);
  const text = changelog ?? readFileSync(path.join(PACKAGE_DIR, 'CHANGELOG.md'), 'utf8');
  const heading = headingOf(text, version);
  if (heading === undefined) throw new ReleaseError(`packages/lanescope-action/CHANGELOG.md has no "## ${version}" section.`);
  const section = changelogSection(text, version);
  if (section === undefined || section === '') throw new ReleaseError(`The CHANGELOG section of ${version} is empty.`);
  const unreleased = /unreleased/i.test(heading);
  if (release && unreleased) {
    throw new ReleaseError(`The CHANGELOG heading "${heading}" says unreleased: give it the release date ("## ${version} - YYYY-MM-DD") before a release.`);
  }
  return { version, major: `v${version.split('.')[0]}`, tag: `v${version}`, sourceTag: `lanescope-action-v${version}`, section, unreleased };
}

// --- action.yml → the inputs and outputs tables of the README ---

const cell = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
const code = (text) => (text === '' ? '' : `\`${text}\``);

/** The markdown tables of action.yml's inputs and outputs. */
export function actionTables(actionYml) {
  const action = parse(actionYml);
  const inputs = Object.entries(action.inputs ?? {}).map(
    ([name, i]) => `| \`${name}\` | ${code(cell(i.default ?? ''))} | ${i.required === true ? 'yes' : 'no'} | ${cell(i.description)} |`,
  );
  const outputs = Object.entries(action.outputs ?? {}).map(([name, o]) => `| \`${name}\` | ${cell(o.description)} |`);
  return {
    inputs: ['| Input | Default | Required | Description |', '| --- | --- | --- | --- |', ...inputs].join('\n'),
    outputs: ['| Output | Description |', '| --- | --- |', ...outputs].join('\n'),
  };
}

/** README text with the blocks between `<!-- action-docs:inputs -->` / `outputs` and `<!-- /action-docs -->` replaced. */
export function withActionTables(readme, actionYml) {
  const tables = actionTables(actionYml);
  let out = readme;
  for (const kind of ['inputs', 'outputs']) {
    const re = new RegExp(`(<!-- action-docs:${kind} -->\\n)[\\s\\S]*?(<!-- /action-docs -->)`);
    if (!re.test(out)) throw new ReleaseError(`The README has no <!-- action-docs:${kind} --> ... <!-- /action-docs --> block.`);
    out = out.replace(re, (_, open, close) => `${open}${tables[kind]}\n${close}`);
  }
  return out;
}

/**
 * The release note that the owner pastes into the release page: the CHANGELOG section, the
 * source commit and the bundle's sha256.
 */
export function releaseNotes({ version, section, sourceSha, bundleSha256, treeFiles }) {
  return [
    section,
    '',
    '---',
    '',
    `Built from [${SOURCE_REPOSITORY}@${sourceSha.slice(0, 12)}](https://github.com/${SOURCE_REPOSITORY}/tree/${sourceSha}/packages/lanescope-action) (tag \`lanescope-action-v${version}\`).`,
    '',
    `\`dist/lanescope-action.cjs\` sha256: \`${bundleSha256}\``,
    '',
    '<details><summary>Files of this release</summary>',
    '',
    '| File | Bytes | sha256 |',
    '| --- | ---: | --- |',
    ...treeFiles.map((f) => `| \`${f.path}\` | ${f.size} | \`${f.sha256}\` |`),
    '',
    '</details>',
    '',
  ].join('\n');
}
