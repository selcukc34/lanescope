// The release tree (scripts/assemble-publish.mjs): built twice from this
// commit it is the same bytes, it holds exactly the allowed files, and the
// checks before it (version, CHANGELOG, the README tables made from
// action.yml, Marketplace metadata, images) and the privacy check after it
// (scripts/audit-tree.mjs) catch what they are for. Builds into temp folders,
// never into dist/.

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: a JavaScript build script without type declarations.
import { actionTables, changelogSection, checkVersion, releaseNotes, TREE_FILES, withActionTables } from '../scripts/release-lib.mjs';
// @ts-expect-error: a JavaScript build script without type declarations.
import { auditTree } from '../scripts/audit-tree.mjs';
// @ts-expect-error: a JavaScript build script without type declarations.
import { checkActionMetadata } from '../scripts/assemble-publish.mjs';

const PACKAGE = path.join(__dirname, '..');
const ASSEMBLE = path.join(PACKAGE, 'scripts', 'assemble-publish.mjs');
const VERSION = JSON.parse(readFileSync(path.join(PACKAGE, 'package.json'), 'utf8')).version as string;

/** The files of the release tree: TREE_FILES and the screenshots in publish/docs/images/. */
const IMAGES = ['docs/images/pr-comment.png', 'docs/images/report.png'];
const EXPECTED_FILES = ['CHANGELOG.md', 'LICENSE', 'README.md', 'SECURITY.md', 'THIRD_PARTY_NOTICES.txt', 'action.yml', 'dist/lanescope-action.cjs', ...IMAGES];

interface TreeFile {
  path: string;
  size: number;
  sha256: string;
}

let tmp: string;

function run(script: string, args: string[], cwd = PACKAGE) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
}

function assembleInto(name: string, dist: string, extra: string[] = []): { status: number | null; stderr: string; files: TreeFile[] } {
  const manifest = path.join(tmp, `${name}.json`);
  const r = run(ASSEMBLE, ['--out', path.join(tmp, name), '--dist', dist, '--manifest', manifest, ...extra]);
  return { status: r.status, stderr: r.stderr, files: r.status === 0 ? (JSON.parse(readFileSync(manifest, 'utf8')).files as TreeFile[]) : [] };
}

beforeAll(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'lanescope-action-publish-'));
  // Two builds of this commit, each with its own report page.
  for (const n of ['1', '2']) {
    execFileSync(process.execPath, ['esbuild.mjs', '--dist', path.join(tmp, `dist${n}`), '--ui', path.join(tmp, `ui${n}`)], { cwd: PACKAGE, stdio: 'pipe' });
  }
}, 180_000);

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('the release tree', () => {
  it('is the same bytes from two builds of the same commit', () => {
    const a = assembleInto('tree1', path.join(tmp, 'dist1'));
    const b = assembleInto('tree2', path.join(tmp, 'dist2'));
    expect([a.status, b.status], a.stderr + b.stderr).toEqual([0, 0]);
    expect(a.files.map((f) => f.path)).toEqual(EXPECTED_FILES);
    expect(b.files).toEqual(a.files);
  });

  it('holds exactly the allowed files: one action.yml, no source map, workflow, source or test', () => {
    const { files } = assembleInto('tree-list', path.join(tmp, 'dist1'));
    expect(files.map((f) => f.path).sort()).toEqual([...EXPECTED_FILES].sort());
    expect([...TREE_FILES.map(([to]: [string, string]) => to), ...IMAGES].sort()).toEqual([...EXPECTED_FILES].sort());
    expect(files.some((f) => f.path.endsWith('.gitkeep'))).toBe(false);
    expect(files.filter((f) => /action\.ya?ml$/.test(f.path))).toHaveLength(1);
    expect(files.some((f) => /\.map$|^\.github\/|^src\/|^test\/|node_modules/.test(f.path))).toBe(false);
    const bundle = readFileSync(path.join(tmp, 'tree-list', 'dist', 'lanescope-action.cjs'), 'utf8');
    expect(bundle).not.toContain('sourceMappingURL');
  });

  it('copies LICENSE, CHANGELOG.md and action.yml unchanged', () => {
    assembleInto('tree-copy', path.join(tmp, 'dist1'));
    for (const f of ['LICENSE', 'CHANGELOG.md', 'action.yml']) {
      expect(readFileSync(path.join(tmp, 'tree-copy', f), 'utf8')).toBe(readFileSync(path.join(PACKAGE, f), 'utf8'));
    }
    expect(readFileSync(path.join(PACKAGE, 'LICENSE'), 'utf8')).toBe(readFileSync(path.join(PACKAGE, '..', '..', 'LICENSE'), 'utf8'));
  });

  it('lists the bundled packages with their licences, and keeps the bpmn.io watermark', () => {
    const notices = readFileSync(path.join(tmp, 'dist1', 'THIRD_PARTY_NOTICES.txt'), 'utf8');
    for (const name of ['bpmn-js', 'diagram-js', 'jszip', 'fast-xml-parser', 'elkjs']) expect(notices).toMatch(new RegExp(`^  ${name} \\S+ \\(`, 'm'));
    expect(notices).toContain('The source code responsible for displaying the bpmn.io project watermark');
    // The report page inside the bundle draws the watermark (bpmn-js' "Powered by bpmn.io" link).
    const bundle = readFileSync(path.join(tmp, 'dist1', 'lanescope-action.cjs'), 'utf8');
    expect(bundle).toContain('bjs-powered-by');
    expect(bundle).toContain('Powered by bpmn.io');
    // No absolute path of this machine.
    expect(bundle).not.toContain(PACKAGE);
    expect(notices).not.toContain(PACKAGE);
  });

  it('passes the privacy check', () => {
    assembleInto('tree-audit', path.join(tmp, 'dist1'));
    const r = auditTree(path.join(tmp, 'tree-audit'));
    expect(r.files).toEqual(EXPECTED_FILES);
    expect(r.hits).toEqual([]);
  });

  it('refuses a --release while the CHANGELOG heading says unreleased, and a version other than package.json', () => {
    const changelog = readFileSync(path.join(PACKAGE, 'CHANGELOG.md'), 'utf8');
    const unreleased = /^## \S+ \(unreleased\)/m.test(changelog);
    const release = assembleInto('tree-release', path.join(tmp, 'dist1'), ['--release']);
    expect(release.status).toBe(unreleased ? 1 : 0);
    if (unreleased) expect(release.stderr).toContain('says unreleased');
    const other = assembleInto('tree-other', path.join(tmp, 'dist1'), ['--version', '9.9.9']);
    expect(other.status).toBe(1);
    expect(other.stderr).toContain(`has version ${VERSION}, not 9.9.9`);
  });

  it('empties its folder first, and refuses a folder that holds other files', () => {
    const out = path.join(tmp, 'tree-reuse');
    mkdirSync(path.join(out, 'docs', 'images'), { recursive: true });
    writeFileSync(path.join(out, 'README.md'), 'old');
    writeFileSync(path.join(out, 'docs', 'images', 'old.png'), 'old');
    const r = run(ASSEMBLE, ['--out', out, '--dist', path.join(tmp, 'dist1')]);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(path.join(out, 'README.md'), 'utf8')).not.toBe('old');
    expect(() => readFileSync(path.join(out, 'docs', 'images', 'old.png'))).toThrow();

    const foreign = path.join(tmp, 'tree-foreign');
    mkdirSync(foreign);
    writeFileSync(path.join(foreign, 'notes.txt'), 'mine');
    const f = run(ASSEMBLE, ['--out', foreign, '--dist', path.join(tmp, 'dist1')]);
    expect(f.status).toBe(1);
    expect(f.stderr).toContain('not part of a release tree (notes.txt)');
    expect(readFileSync(path.join(foreign, 'notes.txt'), 'utf8')).toBe('mine');
  });

  it('refuses a README that shows a missing screenshot or one at another tag, and leaves .gitkeep out', () => {
    const pkg = path.join(tmp, 'pkg-images');
    for (const f of ['package.json', 'CHANGELOG.md', 'action.yml', 'LICENSE', 'publish']) cpSync(path.join(PACKAGE, f), path.join(pkg, f), { recursive: true });
    writeFileSync(path.join(pkg, 'publish', 'docs', 'images', '.gitkeep'), '');
    const readme = path.join(pkg, 'publish', 'README.md');
    const original = readFileSync(readme, 'utf8');
    const script = `import { assemble } from ${JSON.stringify(ASSEMBLE)};
      try { const r = assemble({ version: ${JSON.stringify(VERSION)}, packageDir: ${JSON.stringify(pkg)}, dist: ${JSON.stringify(path.join(tmp, 'dist1'))}, out: ${JSON.stringify(path.join(tmp, 'tree-images'))} });
        console.log(JSON.stringify(r.files.map((f) => f.path))); } catch (e) { console.error(e.message); process.exitCode = 1; }`;
    const assembleCopy = () => spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });

    writeFileSync(readme, `${original}\n![A missing one](docs/images/missing.png)\n`);
    const missing = assembleCopy();
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('shows docs/images/missing.png, which is not in publish/docs/images/');

    writeFileSync(readme, `${original}\n![Old](https://raw.githubusercontent.com/selcukc34/lanescope-action/v0.9.0/docs/images/report.png)\n`);
    const otherTag = assembleCopy();
    expect(otherTag.status).toBe(1);
    expect(otherTag.stderr).toContain(`at v0.9.0; this release is v${VERSION}`);

    writeFileSync(readme, `${original}\n![New](docs/images/new-one.png)\n`);
    writeFileSync(path.join(pkg, 'publish', 'docs', 'images', 'new-one.png'), 'png');
    const ok = assembleCopy();
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout)).toEqual(expect.arrayContaining([...IMAGES, 'docs/images/new-one.png']));
    expect(JSON.parse(ok.stdout)).not.toContain('docs/images/.gitkeep');
  });

  it('shows the screenshots at this version, from the release repository', () => {
    const readme = readFileSync(path.join(PACKAGE, 'publish', 'README.md'), 'utf8');
    for (const image of IMAGES) expect(readme).toContain(`](https://raw.githubusercontent.com/selcukc34/lanescope-action/v${VERSION}/${image})`);
  });

  it('keeps the screenshots small and without metadata (only image chunks)', () => {
    for (const image of IMAGES) {
      const bytes = readFileSync(path.join(PACKAGE, 'publish', image));
      expect(bytes.length).toBeLessThan(400 * 1024);
      const chunks: string[] = [];
      for (let i = 8; i < bytes.length; ) {
        const n = bytes.readUInt32BE(i);
        chunks.push(bytes.toString('latin1', i + 4, i + 8));
        i += 12 + n;
      }
      expect([...new Set(chunks)].sort(), image).toEqual(['IDAT', 'IEND', 'IHDR', 'sRGB']);
    }
  });

  it('writes the release note: the CHANGELOG section, the source commit and the bundle sha256', () => {
    const notes = path.join(tmp, 'notes.md');
    const sha = 'a'.repeat(40);
    const r = run(ASSEMBLE, ['--out', path.join(tmp, 'tree-notes'), '--dist', path.join(tmp, 'dist1'), '--notes', notes, '--source-sha', sha, '--manifest', path.join(tmp, 'notes.json')]);
    expect(r.status, r.stderr).toBe(0);
    const text = readFileSync(notes, 'utf8');
    const files = JSON.parse(readFileSync(path.join(tmp, 'notes.json'), 'utf8')).files as TreeFile[];
    expect(text.startsWith(changelogSection(readFileSync(path.join(PACKAGE, 'CHANGELOG.md'), 'utf8'), VERSION))).toBe(true);
    expect(text).toContain(`https://github.com/selcukc34/lanescope/tree/${sha}/packages/lanescope-action`);
    expect(text).toContain(`\`dist/lanescope-action.cjs\` sha256: \`${files.find((f) => f.path === 'dist/lanescope-action.cjs')!.sha256}\``);
    expect(text).toContain(`lanescope-action-v${VERSION}`);
  });
});

describe('version checks', () => {
  const pkg = (version: string) => JSON.stringify({ version });
  const changelog = (heading: string, body = '- A change.') => `# Changelog\n\n${heading}\n\n${body}\n\n## 0.9.0\n\n- Older.\n`;

  it('accepts a version with a CHANGELOG section, unreleased or dated', () => {
    const ok = checkVersion({ version: '1.0.0', packageJson: pkg('1.0.0'), changelog: changelog('## 1.0.0 (unreleased)') });
    expect(ok).toMatchObject({ tag: 'v1.0.0', major: 'v1', sourceTag: 'lanescope-action-v1.0.0', section: '- A change.', unreleased: true });
    expect(checkVersion({ version: '1.0.0', release: true, packageJson: pkg('1.0.0'), changelog: changelog('## 1.0.0 - 2027-01-04') }).unreleased).toBe(false);
    expect(checkVersion({ version: '1.2.3', packageJson: pkg('1.2.3'), changelog: changelog('## 1.2.3') }).major).toBe('v1');
  });

  it.each([
    ['1.0', pkg('1.0'), changelog('## 1.0'), false, 'is not a version'],
    ['1.0.0', pkg('1.0.1'), changelog('## 1.0.0'), false, 'has version 1.0.1, not 1.0.0'],
    ['1.0.0', pkg('1.0.0'), changelog('## 1.0.1'), false, 'has no "## 1.0.0" section'],
    ['1.0.0', pkg('1.0.0'), changelog('## 1.0.0', ''), false, 'section of 1.0.0 is empty'],
    ['1.0.0', pkg('1.0.0'), changelog('## 1.0.0 (unreleased)'), true, 'says unreleased'],
    // "## 1.0.0" does not match a "## 1.0.0-rc.1" heading.
    ['1.0.0', pkg('1.0.0'), changelog('## 1.0.0-rc.1'), false, 'has no "## 1.0.0" section'],
  ])('refuses %s (package %s)', (version, packageJson, text, release, message) => {
    expect(() => checkVersion({ version, release, packageJson, changelog: text })).toThrow(message);
  });

  it('checks the tag of the source repository against release.yml, which runs on v* tags only', () => {
    const v = checkVersion({ version: '1.0.0', packageJson: pkg('1.0.0'), changelog: changelog('## 1.0.0') });
    expect(v.sourceTag.startsWith('v')).toBe(false);
    const releaseYml = readFileSync(path.join(PACKAGE, '..', '..', '.github', 'workflows', 'release.yml'), 'utf8');
    expect(releaseYml).toContain("tags: ['v*']");
  });
});

describe('check-version.mjs (the first job of publish-action.yml)', () => {
  const CHECK = path.join(PACKAGE, 'scripts', 'check-version.mjs');

  it('accepts the version of package.json and refuses another one', () => {
    const ok = run(CHECK, [VERSION]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain(`lanescope-action ${VERSION}: tag v${VERSION}, major v${VERSION.split('.')[0]}, source tag lanescope-action-v${VERSION}`);
    const other = run(CHECK, ['9.9.9']);
    expect(other.status).toBe(1);
    expect(other.stderr).toContain('not 9.9.9');
    expect(run(CHECK, []).stderr).toContain('is not a version');
  });
});

describe('the README tables', () => {
  it('match action.yml in both READMEs', () => {
    const actionYml = readFileSync(path.join(PACKAGE, 'action.yml'), 'utf8');
    for (const f of ['README.md', path.join('publish', 'README.md')]) {
      const text = readFileSync(path.join(PACKAGE, f), 'utf8');
      expect(withActionTables(text, actionYml), `${f}: run npm run docs -w lanescope-action`).toBe(text);
    }
  });

  it('list every input and output of action.yml with its default', () => {
    const { inputs, outputs } = actionTables(readFileSync(path.join(PACKAGE, 'action.yml'), 'utf8'));
    expect(inputs).toContain('| `github-token` | `${{ github.token }}` | no |');
    expect(inputs).toContain('| `paths` | `**/*.twx` | no |');
    expect(inputs).toContain('| `baseline-branch` |  | no |');
    expect(inputs.split('\n')).toHaveLength(2 + 8);
    expect(outputs.split('\n')).toHaveLength(2 + 5);
    expect(outputs).toContain('| `comment-url` |');
  });

  it('escape a pipe and fold lines in a description', () => {
    const { inputs } = actionTables('inputs:\n  a:\n    description: "one | two\\nthree"\n    required: true\n');
    expect(inputs.split('\n')[2]).toBe('| `a` |  | yes | one \\| two three |');
  });
});

describe('Marketplace metadata of action.yml', () => {
  const yml = (branding: string, description = 'Short.') => `name: X\ndescription: ${description}\nbranding:\n${branding}\nruns:\n  using: composite\n  steps: []\n`;

  it('accepts the real action.yml', () => {
    expect(checkActionMetadata(readFileSync(path.join(PACKAGE, 'action.yml'), 'utf8')).name).toBe('Lanescope TWX diff');
  });

  it('refuses a long description, a colour or icon GitHub does not offer', () => {
    expect(() => checkActionMetadata(yml('  icon: git-pull-request\n  color: blue', 'x'.repeat(126)))).toThrow('126 characters');
    expect(() => checkActionMetadata(yml('  icon: git-pull-request\n  color: pink'))).toThrow('branding.color "pink"');
    expect(() => checkActionMetadata(yml('  icon: key\n  color: blue'))).toThrow('branding.icon "key"');
  });
});

describe('the privacy check', () => {
  it('counts every rule and the deny list, and allows the licence authors in THIRD_PARTY_NOTICES.txt', () => {
    const dir = path.join(tmp, 'audit-bad');
    mkdirSync(path.join(dir, 'dist'), { recursive: true });
    writeFileSync(path.join(dir, 'README.md'), `INSIGHT here. /Users/someone/x and /home/someone. mail a.b@example.com. Loans App.`);
    writeFileSync(path.join(dir, 'THIRD_PARTY_NOTICES.txt'), 'Copyright (c) Someone <someone@example.org>');
    writeFileSync(path.join(dir, 'dist', 'x.cjs'), `token ghp_${'a'.repeat(36)}; "PK\\x03\\x04" ok; zip PK\u0003\u0004\u0014\u0000; b64 UEsDBBQ; Synthetic Order`);
    const r = auditTree(dir, ['Loans App', 'LNS']);
    const count = (rule: string) => r.hits.filter((h: { rule: string }) => h.rule === rule).reduce((a: number, h: { count: number }) => a + h.count, 0);
    expect(count('private product word')).toBe(1);
    expect(count('home folder')).toBe(2);
    expect(count('e-mail address')).toBe(1);
    expect(count('token or key')).toBe(1);
    expect(count('zip bytes')).toBe(2);
    expect(count('synthetic test export')).toBe(1);
    expect(count('deny list')).toBe(1);
    expect(r.hits.some((h: { file: string; rule: string }) => h.file === 'THIRD_PARTY_NOTICES.txt' && h.rule === 'e-mail address')).toBe(false);
  });
});

describe('the release note', () => {
  it('names the source commit and lists the files', () => {
    const text = releaseNotes({ version: '1.0.0', section: '- A.', sourceSha: 'b'.repeat(40), bundleSha256: 'c'.repeat(64), treeFiles: [{ path: 'action.yml', size: 3, sha256: 'd'.repeat(64) }] });
    expect(text).toContain('[selcukc34/lanescope@bbbbbbbbbbbb]');
    expect(text).toContain(`| \`action.yml\` | 3 | \`${'d'.repeat(64)}\` |`);
  });
});
