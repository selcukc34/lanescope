// scripts/mirror.mjs against bare repositories in temp folders, as
// publish-action.yml runs it against the release repository: the first
// release into an empty repository, a second version (a file it no longer has
// is deleted), the same version again (refused, nothing changed), a main
// branch changed by hand (refused, never forced), and the major tag moved by
// promote (only to a released version).

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitEnv } from './helpers';

const MIRROR = path.join(__dirname, '..', 'scripts', 'mirror.mjs');
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

let tmp: string;
let remote: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'lanescope-action-mirror-test-'));
  env = gitEnv(tmp);
  remote = path.join(tmp, 'release.git');
  git(['init', '--quiet', '--bare', '--initial-branch=main', remote]);
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function git(args: string[], cwd = tmp): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
}

function mirror(...args: string[]) {
  return spawnSync(process.execPath, [MIRROR, ...args], { cwd: tmp, env, encoding: 'utf8' });
}

/** A release tree with the given files. */
function tree(name: string, files: Record<string, string>): string {
  const dir = path.join(tmp, name);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

const release = (dir: string, version: string, sha = SHA_A) => mirror('release', '--remote', remote, '--tree', dir, '--version', version, '--source-sha', sha);
const promote = (version: string) => mirror('promote', '--remote', remote, '--version', version);
/** The commit a ref of the remote points to (a tag peeled), or ''. */
const at = (ref: string) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: remote, env, encoding: 'utf8' }).stdout.trim();
const filesAt = (ref: string) => git(['ls-tree', '-r', '--name-only', ref], remote).split('\n').sort();

const V1 = { 'action.yml': 'name: X\n', 'dist/lanescope-action.cjs': 'one', 'README.md': '# X\n', 'docs/images/old.png': 'png' };
const V2 = { 'action.yml': 'name: X\n', 'dist/lanescope-action.cjs': 'two', 'README.md': '# X 2\n' };

describe('release', () => {
  it('makes the first commit of an empty repository, with an annotated version tag', () => {
    const r = release(tree('t1', V1), '1.0.0');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('has no main branch yet');
    expect(filesAt('main')).toEqual(Object.keys(V1).sort());
    expect(at('refs/tags/v1.0.0')).toBe(at('main'));
    expect(git(['cat-file', '-t', 'refs/tags/v1.0.0'], remote)).toBe('tag');
    expect(git(['log', '-1', '--format=%s', 'main'], remote)).toBe(`lanescope-action 1.0.0 from selcukc34/lanescope@${SHA_A}`);
    expect(git(['log', '-1', '--format=%an <%ae>', 'main'], remote)).toBe('github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>');
    expect(at('refs/tags/v1')).toBe('');
  });

  it('replaces the tree with the next version: a file it no longer has is deleted', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    const first = at('main');
    const r = release(tree('t2', V2), '1.1.0', SHA_B);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('removed docs/images/old.png');
    expect(filesAt('main')).toEqual(Object.keys(V2).sort());
    expect(git(['show', 'main:dist/lanescope-action.cjs'], remote)).toBe('two');
    expect(git(['rev-parse', 'main^'], remote)).toBe(first);
    expect(at('refs/tags/v1.0.0')).toBe(first);
    expect(at('refs/tags/v1.1.0')).toBe(at('main'));
  });

  it('refuses a version that is already tagged, and changes nothing', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    const before = at('main');
    const r = release(tree('t2', V2), '1.0.0', SHA_B);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('already has the tag v1.0.0');
    expect(at('main')).toBe(before);
  });

  it('pushes main and the tag atomically: when main is refused, the tag is not pushed either', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    // The remote refuses the update of main (as it would a push that is not a fast-forward
    // after someone committed by hand while the release ran): a pre-receive hook.
    const hook = path.join(remote, 'hooks', 'pre-receive');
    writeFileSync(hook, '#!/bin/sh\nwhile read -r _old _new ref; do [ "$ref" = refs/heads/main ] && echo "main moved" >&2 && exit 1; done\nexit 0\n', { mode: 0o755 });
    const r = release(tree('t2', V2), '1.1.0', SHA_B);
    expect(r.status).toBe(1);
    // --atomic: neither main nor the tag.
    expect(at('refs/tags/v1.1.0')).toBe('');
    expect(filesAt('main')).toEqual(Object.keys(V1).sort());
  });

  it('builds on the main branch it finds, even one rewritten by hand', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    // main rewritten by hand before the next release: the release builds on what it fetches,
    // so its push is a fast-forward of the remote's main.
    const work = path.join(tmp, 'work');
    git(['clone', '--quiet', remote, work]);
    git(['commit', '--quiet', '--amend', '-m', 'rewritten'], work);
    git(['push', '--quiet', '--force', 'origin', 'main'], work);
    const r = release(tree('t2', V2), '1.1.0', SHA_B);
    expect(r.status, r.stderr).toBe(0);
    expect(git(['log', '-1', '--format=%s', 'main^'], remote)).toBe('rewritten');
  });

  it('checks its arguments', () => {
    expect(release(tree('t1', V1), '1.0').stderr).toContain('"1.0" is not a version');
    expect(release(tree('t1', V1), '1.0.0', 'abc').stderr).toContain('is not a full commit sha');
    expect(mirror('publish', '--remote', remote).stderr).toContain('Unknown command "publish"');
  });
});

describe('promote', () => {
  it('moves the major tag to a released version, and again to the next one', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    const r1 = promote('1.0.0');
    expect(r1.status, r1.stderr).toBe(0);
    expect(r1.stdout).toContain('moved v1 from (none) to v1.0.0');
    expect(at('refs/tags/v1')).toBe(at('refs/tags/v1.0.0'));

    expect(release(tree('t2', V2), '1.1.0', SHA_B).status).toBe(0);
    const r2 = promote('1.1.0');
    expect(r2.status, r2.stderr).toBe(0);
    expect(at('refs/tags/v1')).toBe(at('refs/tags/v1.1.0'));
    // The version tags stay where they were.
    expect(at('refs/tags/v1.0.0')).toBe(git(['rev-parse', 'main^'], remote));

    const again = promote('1.1.0');
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('v1 already points to v1.1.0');
  });

  it('moves a major tag back to an earlier version (a rollback) only through the same command', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    expect(release(tree('t2', V2), '1.1.0', SHA_B).status).toBe(0);
    expect(promote('1.1.0').status).toBe(0);
    expect(promote('1.0.0').status).toBe(0);
    expect(at('refs/tags/v1')).toBe(at('refs/tags/v1.0.0'));
  });

  it('refuses a version the release repository does not have', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    const r = promote('1.2.0');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('has no tag v1.2.0');
    expect(at('refs/tags/v1')).toBe('');
  });

  it('starts v2 for a 2.x version and leaves v1 alone', () => {
    expect(release(tree('t1', V1), '1.0.0').status).toBe(0);
    expect(promote('1.0.0').status).toBe(0);
    expect(release(tree('t2', V2), '2.0.0', SHA_B).status).toBe(0);
    expect(promote('2.0.0').status).toBe(0);
    expect(at('refs/tags/v2')).toBe(at('refs/tags/v2.0.0'));
    expect(at('refs/tags/v1')).toBe(at('refs/tags/v1.0.0'));
  });
});

describe('the script itself', () => {
  it('imports Node.js built-ins only: the publish jobs run it without npm install', () => {
    const text = readFileSync(MIRROR, 'utf8');
    const specifiers = [...text.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((s) => !s.startsWith('node:'))).toEqual([]);
  });
});
