// Third-party notices of the action's bundle: every npm package that esbuild
// put into dist/lanescope-action.cjs (directly, or inside the report page it
// carries), with its version, licence and licence text. esbuild's
// legalComments keep only /*! comments, which these packages do not have, so
// the notices are made from the builds' metafiles instead. esbuild.mjs writes
// them to dist/THIRD_PARTY_NOTICES.txt; the release tree carries that file.
//
// The workspace packages (twx-kit, twx-diff, twx-diff-report, lanescope-core)
// are part of this project, under its Apache-2.0 licence.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt|markdown))?$/i;

/**
 * The npm packages among esbuild inputs, sorted by name and version.
 * @param {{ workingDir: string, inputs: string[] }[]} builds input paths relative to each build's working folder
 * @returns {{ name: string, version: string, license: string, author: string | undefined, licenseText: string | undefined }[]}
 */
export function bundledPackages(builds) {
  const dirs = new Set();
  for (const { workingDir, inputs } of builds) {
    for (const input of inputs) {
      // esbuild's namespaced inputs (e.g. "<define:...>") are not files.
      if (input.includes(':') && !path.isAbsolute(input)) continue;
      const segments = path.resolve(workingDir, input).split(path.sep);
      const at = segments.lastIndexOf('node_modules');
      if (at < 0) continue;
      const take = segments[at + 1]?.startsWith('@') ? 3 : 2;
      dirs.add(segments.slice(0, at + take).join(path.sep));
    }
  }
  const packages = [...dirs].map((dir) => {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const file = readdirSync(dir)
      .filter((f) => LICENSE_FILE.test(f))
      .sort()[0];
    return {
      name: pkg.name,
      version: pkg.version,
      license: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'UNKNOWN'),
      // The name only: an author string may carry an e-mail address and a URL.
      author: (typeof pkg.author === 'string' ? pkg.author : pkg.author?.name)?.replace(/\s*[<(][^>)]*[>)]/g, '').trim() || undefined,
      licenseText: file !== undefined && existsSync(path.join(dir, file)) ? readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n').trim() : undefined,
    };
  });
  const seen = new Map();
  for (const p of packages) seen.set(`${p.name}@${p.version}`, p);
  return [...seen.values()].sort((a, b) => (a.name === b.name ? a.version.localeCompare(b.version) : a.name < b.name ? -1 : 1));
}

/**
 * The text of THIRD_PARTY_NOTICES.txt. Deterministic: it depends on the packages only.
 * @param {ReturnType<typeof bundledPackages>} packages
 */
export function renderNotices(packages) {
  const rule = '-'.repeat(78);
  const lines = [
    'THIRD-PARTY NOTICES',
    '',
    'dist/lanescope-action.cjs bundles the npm packages below; some of them are',
    'inside the HTML report page that the action writes. Each is listed with its',
    'version, its licence and the licence text it ships. Where a package offers',
    'a choice of licences, it is used under the first one named.',
    '',
    'bpmn-js draws the diagrams of the report. Its licence requires that the',
    'bpmn.io watermark in rendered diagrams is kept fully visible and unchanged;',
    'the report keeps it.',
    '',
    'twx-kit, twx-diff, twx-diff-report and lanescope-core are part of this',
    'project (https://github.com/selcukc34/lanescope) under its Apache-2.0',
    'licence (LICENSE).',
    '',
    'Packages:',
    ...packages.map((p) => `  ${p.name} ${p.version} (${p.license})`),
  ];
  for (const p of packages) {
    lines.push('', rule, `${p.name} ${p.version}`, `License: ${p.license}`);
    if (p.author !== undefined) lines.push(`Author: ${p.author}`);
    lines.push(rule, '');
    lines.push(p.licenseText ?? `The package ships no licence file; its package.json names the licence ${p.license}.`);
  }
  return `${lines.join('\n')}\n`;
}
