// The release checks (scripts/release.mjs), the notices of the bundle
// (scripts/notices.mjs) and the workflows that use them: a tw-mock tag never
// starts Lanescope's release, the notes come from the CHANGELOG.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript (scripts/*.mjs), no types.
import { changelogSection, checkVersion, releaseNotes, ReleaseError, tagOf } from '../scripts/release.mjs';
// @ts-expect-error: plain JavaScript (scripts/*.mjs), no types.
import { bundledPackages, renderNotices } from '../scripts/notices.mjs';
// @ts-expect-error: plain JavaScript (scripts/*.mjs), no types.
import { writeSmokeProject } from '../scripts/smoke-project.mjs';
import { runCli } from '../src/index';
import { VERSION } from '../src/version';

const PACKAGE = path.join(__dirname, '..');
const ROOT = path.join(PACKAGE, '..', '..');
const workflow = (name: string) => parse(readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8'));
// GitHub's tag filters match from the start of the name ("v*": v1.2.3, not tw-mock-v1.2.3).
const globMatches = (glob: string, name: string) => new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(name);

const CHANGELOG = ['# Changelog', '', '## 0.2.0 - (unreleased)', '', '- Two.', '', '## 0.1.0 - 2027-01-04', '', '- One.', ''].join('\n');

describe('scripts/release.mjs', () => {
  it('checks the version against package.json and the CHANGELOG, and refuses "unreleased" for a release', () => {
    const pkg = (v: string) => JSON.stringify({ version: v });
    expect(checkVersion({ version: '0.1.0', packageJson: pkg('0.1.0'), changelog: CHANGELOG, release: true })).toEqual({ version: '0.1.0', tag: 'tw-mock-v0.1.0', section: '- One.', unreleased: false });
    expect(checkVersion({ version: '0.2.0', packageJson: pkg('0.2.0'), changelog: CHANGELOG }).unreleased).toBe(true);
    expect(() => checkVersion({ version: '0.2.0', packageJson: pkg('0.2.0'), changelog: CHANGELOG, release: true })).toThrow(/says unreleased/);
    expect(() => checkVersion({ version: '0.3.0', packageJson: pkg('0.3.0'), changelog: CHANGELOG })).toThrow(/no "## 0.3.0" section/);
    expect(() => checkVersion({ version: '0.1.0', packageJson: pkg('0.2.0'), changelog: CHANGELOG })).toThrow(ReleaseError);
    expect(() => checkVersion({ version: 'v0.1.0', packageJson: pkg('0.1.0'), changelog: CHANGELOG })).toThrow(/not a version/);
    expect(changelogSection(CHANGELOG, '0.2.0')).toBe('- Two.');
    expect(tagOf('0.1.0')).toBe('tw-mock-v0.1.0');
  });

  it('this version: package.json, VERSION and a CHANGELOG section agree', () => {
    const r = checkVersion({ version: VERSION });
    expect(r.section).toContain('Chain cases\' shape snapshots record the gateway path');
    expect(r.section).toContain('--update-snapshots');
    const notes = releaseNotes(r.section, VERSION);
    expect(notes.startsWith(r.section)).toBe(true);
    expect(notes).toContain('sha256sum -c tw-mock.cjs.sha256');
    expect(notes).toContain(`ghcr.io/selcukc34/tw-mock:${VERSION}`);
  });
});

describe('the release workflows', () => {
  it('a tw-mock tag starts release-tw-mock.yml and not Lanescope\'s release.yml', () => {
    const lanescope: string[] = workflow('release.yml').on.push.tags;
    const twMock: string[] = workflow('release-tw-mock.yml').on.push.tags;
    expect(twMock).toEqual(['tw-mock-v*']);
    expect(lanescope.some((g) => globMatches(g, 'tw-mock-v0.1.0'))).toBe(false);
    expect(twMock.some((g) => globMatches(g, 'tw-mock-v0.1.0'))).toBe(true);
    expect(twMock.some((g) => globMatches(g, 'v1.2.3'))).toBe(false);
  });

  it('releases on a tag or by hand (dry-run by default), not as the latest release; the image only by hand, after a dry run, with an approval', () => {
    const release = workflow('release-tw-mock.yml');
    expect(release.on.workflow_dispatch.inputs.mode.default).toBe('dry-run');
    expect(release.jobs.release.if).toBe("needs.check-version.outputs.release == 'true'");
    const create = release.jobs.release.steps.find((s: { name: string }) => s.name === 'Create release').run as string;
    expect(create).toContain('--latest=false');
    expect(create).toContain('release-files/tw-mock.cjs release-files/tw-mock.cjs.sha256 release-files/THIRD_PARTY_NOTICES.txt');
    const docker = workflow('docker-tw-mock.yml');
    expect(Object.keys(docker.on)).toEqual(['workflow_dispatch']);
    expect(docker.on.workflow_dispatch.inputs.mode.default).toBe('dry-run');
    expect(docker.jobs.publish.needs).toBe('dry-run');
    expect(docker.jobs.publish.environment).toBe('tw-mock-docker');
    expect(docker.jobs.publish.if).toBe("inputs.mode == 'publish'");
    expect(docker.jobs['dry-run'].permissions).toBeUndefined();
    expect(JSON.stringify(docker.jobs['dry-run'])).not.toContain('docker push');
  });

  it('the image: node:24-alpine pinned by digest, not root, its digest kept up to date by Dependabot', () => {
    const dockerfile = readFileSync(path.join(PACKAGE, 'docker', 'Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(/^FROM node:24-alpine@sha256:[0-9a-f]{64}$/m);
    expect(dockerfile.match(/^FROM /gm)).toHaveLength(1);
    expect(dockerfile).toMatch(/^USER node$/m);
    // The folder exists before the 0444 files are copied in, so it stays enterable.
    expect(dockerfile.indexOf('RUN mkdir -p /opt/tw-mock\n')).toBeGreaterThan(0);
    expect(dockerfile.indexOf('RUN mkdir -p /opt/tw-mock\n')).toBeLessThan(dockerfile.indexOf('COPY --chmod=0444'));
    const dependabot = parse(readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8'));
    expect(dependabot.updates).toContainEqual(expect.objectContaining({ 'package-ecosystem': 'docker', directory: '/packages/tw-mock/docker' }));
  });

  it('the dry run tries the image on Node.js 24: --version, init, check and test on the smoke project', () => {
    const steps = workflow('docker-tw-mock.yml').jobs['dry-run'].steps as { name: string; run?: string }[];
    const names = steps.map((s) => s.name);
    expect(names.indexOf('Write the smoke project')).toBeGreaterThan(names.indexOf('Install'));
    expect(names.indexOf('Try the image')).toBeGreaterThan(names.indexOf('Write the smoke project'));
    expect(steps.find((s) => s.name === 'Write the smoke project')!.run).toBe('node packages/tw-mock/scripts/smoke-project.mjs smoke');
    const tryIt = steps.find((s) => s.name === 'Try the image')!.run!;
    for (const command of ['--version', 'init', 'check', 'test']) expect(tryIt).toContain(`"$IMAGE:$VERSION" ${command}`);
    expect(tryIt).toContain('v24.*');
  });

  it('CI runs the tw-mock tests on Node.js 20, 22 and 24', () => {
    const job = workflow('ci.yml').jobs['tw-mock-node'];
    expect(job.strategy.matrix.node).toEqual([20, 22, 24]);
    expect(job.strategy['fail-fast']).toBe(false);
    expect(JSON.stringify(job.steps)).toContain('npm test -w tw-mock');
  });
});

describe('scripts/smoke-project.mjs', () => {
  it('writes a project: after init, check finds the synthetic problems and whose test passes', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-smoke-test-'));
    try {
      await writeSmokeProject(dir);
      expect(existsSync(path.join(dir, 'exports', 'synthetic.twx'))).toBe(true);
      const run = async (...argv: string[]) => {
        let out = '';
        const code = await runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (out += t) }, { cwd: dir });
        return { code, out };
      };
      expect((await run('init')).code).toBe(0);
      const check = await run('check');
      expect(check.code).toBe(1);
      expect(check.out).toContain('problems in');
      const test = await run('test');
      expect(test.out).toContain('Cases: 3 passed, 3 total');
      expect(test.code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('scripts/notices.mjs', () => {
  it('lists the npm packages of the bundle with their licence texts, and no path of this machine', () => {
    const inputs = ['../../node_modules/acorn/dist/acorn.js', '../../node_modules/yaml/dist/index.js', 'src/bin.ts', '../twx-kit/src/index.ts', '<define:x>'];
    const packages = bundledPackages([{ workingDir: PACKAGE, inputs }]);
    expect(packages.map((p: { name: string }) => p.name)).toEqual(['acorn', 'yaml']);
    const text = renderNotices(packages);
    expect(text).toMatch(/^ {2}acorn \S+ \(MIT\)$/m);
    expect(text).toContain('twx-kit is part of this project');
    expect(text).toContain('Permission is hereby granted');
    expect(text).not.toContain(ROOT);
  });
});
