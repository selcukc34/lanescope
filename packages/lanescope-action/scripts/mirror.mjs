#!/usr/bin/env node
// Pushes a release tree to the release repository (selcukc34/lanescope-action)
// and moves its major tag. publish-action.yml runs it; the tests run it
// against bare repositories in temp folders. See docs/RELEASING.md.
//
//   node scripts/mirror.mjs release --remote <git url> --tree <folder> --version X.Y.Z --source-sha <sha>
//   node scripts/mirror.mjs promote --remote <git url> --version X.Y.Z
//
// release: clones the remote (an empty one too), makes its main branch hold
// exactly the tree (files not in the tree are deleted), commits
// "lanescope-action X.Y.Z from selcukc34/lanescope@<sha>", tags vX.Y.Z
// (annotated) and pushes both at once (--atomic). It never forces: an existing
// vX.Y.Z is an error, and a main branch changed by hand since the clone fails
// the push.
//
// promote: moves the major tag (v1 for 1.x.y) to the commit of vX.Y.Z, which
// must exist. This is the one forced push: a moving major tag is how users get
// fixes with `@v1` (GitHub's guidance for actions). It is limited to that one
// tag, with --force-with-lease on the commit read just before, and the tag has
// no release (a release would make it immutable).
//
// Git authenticates through the environment (publish-action.yml sets
// GIT_SSH_COMMAND with the deploy key); nothing secret is passed here.

import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

// No import from release-lib.mjs or any package: the publish jobs run this
// from a sparse checkout without node_modules.
const SOURCE_REPOSITORY = 'selcukc34/lanescope';

class ReleaseError extends Error {}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const BRANCH = 'main';
const IDENTITY = {
  GIT_AUTHOR_NAME: 'github-actions[bot]',
  GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
  GIT_COMMITTER_NAME: 'github-actions[bot]',
  GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
};

function git(args, { cwd, env } = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...IDENTITY, ...env },
  }).trim();
}

/** The commit a remote ref points to (a tag peeled), or undefined. */
function remoteRef(remote, ref) {
  const out = git(['ls-remote', remote, ref, `${ref}^{}`]);
  const lines = out.split('\n').filter((l) => l !== '');
  const peeled = lines.find((l) => l.endsWith(`${ref}^{}`)) ?? lines.find((l) => l.endsWith(ref));
  return peeled?.split('\t')[0];
}

function checkVersionArg(version) {
  if (!SEMVER.test(version ?? '')) throw new ReleaseError(`"${version}" is not a version (X.Y.Z).`);
  return { tag: `v${version}`, major: `v${version.split('.')[0]}` };
}

/** Files under `dir`, relative, without .git. */
function listFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    if (prefix === '' && e.name === '.git') return [];
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    return e.isDirectory() ? listFiles(dir, rel) : [rel];
  });
}

/** Pushes the tree as a new commit on main with the tag vX.Y.Z. Returns the commit and what changed. */
export function release({ remote, tree, version, sourceSha, log = console.log }) {
  const { tag } = checkVersionArg(version);
  if (!/^[0-9a-f]{40}$/.test(sourceSha ?? '')) throw new ReleaseError(`--source-sha "${sourceSha}" is not a full commit sha.`);
  if (remoteRef(remote, `refs/tags/${tag}`) !== undefined) {
    throw new ReleaseError(`The release repository already has the tag ${tag}. A version is released once; raise the version.`);
  }
  const work = mkdtempSync(path.join(os.tmpdir(), 'lanescope-action-mirror-'));
  try {
    const head = remoteRef(remote, `refs/heads/${BRANCH}`);
    git(['init', '--quiet', `--initial-branch=${BRANCH}`, work]);
    git(['remote', 'add', 'origin', remote], { cwd: work });
    if (head === undefined) log(`mirror: the release repository has no ${BRANCH} branch yet; this is its first commit.`);
    else {
      git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `refs/heads/${BRANCH}`], { cwd: work });
      git(['checkout', '--quiet', '-B', BRANCH, 'FETCH_HEAD'], { cwd: work });
    }
    const before = new Set(head === undefined ? [] : listFiles(work));
    // Replace the work tree with the release tree.
    if (head !== undefined) git(['rm', '-r', '--quiet', '--cached', '.'], { cwd: work });
    for (const f of before) rmSync(path.join(work, f));
    cpSync(tree, work, { recursive: true });
    const files = listFiles(work).sort();
    git(['add', '--', ...files], { cwd: work });
    const removed = [...before].filter((f) => !files.includes(f)).sort();
    const message = `lanescope-action ${version} from ${SOURCE_REPOSITORY}@${sourceSha}`;
    git(['commit', '--quiet', '--allow-empty', '-m', message], { cwd: work });
    git(['tag', '-a', tag, '-m', `lanescope-action ${version}`], { cwd: work });
    const commit = git(['rev-parse', 'HEAD'], { cwd: work });
    // Both or neither; never forced: a main changed since the fetch is rejected.
    git(['push', '--quiet', '--atomic', 'origin', `refs/heads/${BRANCH}:refs/heads/${BRANCH}`, `refs/tags/${tag}:refs/tags/${tag}`], { cwd: work });
    log(`mirror: pushed ${BRANCH} ${commit} and ${tag} (${files.length} files${removed.length > 0 ? `, removed ${removed.join(', ')}` : ''}).`);
    return { commit, tag, files, removed };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Moves the major tag to the commit of vX.Y.Z. Returns the commit and the previous one. */
export function promote({ remote, version, log = console.log }) {
  const { tag, major } = checkVersionArg(version);
  const commit = remoteRef(remote, `refs/tags/${tag}`);
  if (commit === undefined) throw new ReleaseError(`The release repository has no tag ${tag}: release it first (mode: release).`);
  const previous = remoteRef(remote, `refs/tags/${major}`);
  if (previous === commit) {
    log(`mirror: ${major} already points to ${tag} (${commit}).`);
    return { commit, previous, moved: false };
  }
  const work = mkdtempSync(path.join(os.tmpdir(), 'lanescope-action-mirror-'));
  try {
    git(['init', '--quiet', work]);
    git(['remote', 'add', 'origin', remote], { cwd: work });
    git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `refs/tags/${tag}:refs/tags/${tag}`], { cwd: work });
    // The one forced push: this tag only, and only if it still points where it did a moment ago.
    git(['push', '--quiet', `--force-with-lease=refs/tags/${major}:${previous ?? ''}`, 'origin', `${commit}:refs/tags/${major}`], { cwd: work });
    log(`mirror: moved ${major} from ${previous ?? '(none)'} to ${tag} (${commit}).`);
    return { commit, previous, moved: true };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main(argv) {
  const [command] = argv;
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv[i + 1];
  };
  const remote = arg('--remote');
  if (remote === undefined) throw new ReleaseError('--remote is required.');
  if (command === 'release') {
    const tree = arg('--tree');
    if (tree === undefined) throw new ReleaseError('--tree is required.');
    release({ remote, tree: path.resolve(tree), version: arg('--version'), sourceSha: arg('--source-sha') });
  } else if (command === 'promote') {
    promote({ remote, version: arg('--version') });
  } else throw new ReleaseError(`Unknown command "${command}" (release or promote).`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    if (e instanceof ReleaseError) console.error(`mirror: ${e.message}`);
    else if (e?.stderr !== undefined) console.error(`mirror: git failed: ${String(e.stderr).trim()}`);
    else throw e;
    process.exitCode = 1;
  }
}
