// Both halves of the action against small git repositories in temp folders
// and a fake GitHub API, when things go wrong: read-only tokens, events it
// does not run on, Git LFS pointers and exports that cannot be read.

import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeGitLfs, FakeGitHub, lfsPointer, runAction, syntheticExports, TestRepo, zipBomb, type Exports, type RunInput } from './helpers';

let ex: Exports;
let repo: TestRepo;
let api: FakeGitHub;

beforeAll(async () => {
  ex = await syntheticExports();
});

beforeEach(async () => {
  repo = new TestRepo();
  api = await new FakeGitHub().start();
});

afterEach(async () => {
  await api.stop();
  repo.dispose();
});

/** main with the base snapshot as "App - 3.twx"; a branch that replaces it with the head snapshot as "App - 4.twx". */
function renamedExport(): { baseSha: string; headSha: string } {
  const baseSha = repo.commit('base', { 'apps/App - 3.twx': ex.base, 'README.md': 'apps\n' });
  repo.checkout('feature', true);
  const headSha = repo.commit('next snapshot', { 'apps/App - 3.twx': null, 'apps/App - 4.twx': ex.head });
  api.files = repo.changedFiles(baseSha, headSha);
  return { baseSha, headSha };
}

const run = (input: Omit<RunInput, 'repo' | 'api'>) => runAction({ repo, api, ...input });
const comment = () => {
  expect(api.comments).toHaveLength(1);
  return api.comments[0].body;
};

describe('permissions', () => {
  it('a read-only token (a fork): a warning and the job summary, the job does not fail', async () => {
    const { baseSha, headSha } = renamedExport();
    api.readOnly = true;
    const r = await run({ baseSha, headSha });
    expect([r.prepare, r.finish]).toEqual([0, 0]);
    expect(api.comments).toHaveLength(0);
    expect(r.log.some((l) => l.startsWith('warning: The pull request comment was not written') && l.includes('403 Resource not accessible by integration'))).toBe(true);
    expect(r.summary).toContain('### Synthetic App (SYN)');
    expect(r.outputs['comment-url']).toBe('');
  });

  it('comment: false writes only the summary', async () => {
    const { baseSha, headSha } = renamedExport();
    const r = await run({ baseSha, headSha, inputs: { comment: 'false', report: 'false' } });
    expect(r.finish).toBe(0);
    expect(api.comments).toHaveLength(0);
    expect(r.summary).toContain('### Synthetic App (SYN)');
    // Without reports the links stay inside the markdown.
    expect(r.summary).toContain('<a id="twx-diff-');
    expect(r.outputs['report-path']).toBe('');
  });

  it('refuses pull_request_target', async () => {
    const { baseSha, headSha } = renamedExport();
    const r = await run({ baseSha, headSha, event: 'pull_request_target' });
    expect(r.prepare).toBe(1);
    expect(r.log.join('\n')).toContain('does not run on pull_request_target');
  });
});

describe('exports that cannot be read', () => {
  it('a Git LFS pointer without git-lfs: a clear error', async () => {
    const baseSha = repo.commit('base', { 'App - 3.twx': ex.base });
    repo.checkout('feature', true);
    const headSha = repo.commit('lfs', { 'App - 4.twx': lfsPointer(ex.head).pointer, 'App - 3.twx': null });
    api.files = repo.changedFiles(baseSha, headSha);
    const bin = fakeGitLfs(repo.runDir());
    const r = await run({ baseSha, headSha, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
    expect(r.finish).toBe(1);
    expect(comment()).toContain('App - 4.twx is a Git LFS pointer and git-lfs is not installed on the runner.');
  });

  it('a Git LFS pointer with git-lfs: the object is compared', async () => {
    const baseSha = repo.commit('base', { 'App - 3.twx': ex.base });
    repo.checkout('feature', true);
    const { pointer, oid } = lfsPointer(ex.head);
    const headSha = repo.commit('lfs', { 'App - 4.twx': pointer, 'App - 3.twx': null });
    api.files = repo.changedFiles(baseSha, headSha);
    const store = repo.runDir();
    writeFileSync(path.join(store, oid), ex.head);
    const bin = fakeGitLfs(repo.runDir(), store);
    const r = await run({ baseSha, headSha, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
    expect(r.finish).toBe(0);
    expect(comment()).toContain('base App - 3.twx, head App - 4.twx');
    expect(r.outputs['has-changes']).toBe('true');
  });

  it('an unreadable export fails the job; with fail-on-error false it is a warning', async () => {
    const baseSha = repo.commit('base', { 'App.twx': ex.base });
    repo.checkout('feature', true);
    const headSha = repo.commit('broken', { 'App.twx': 'not a zip' });
    api.files = repo.changedFiles(baseSha, headSha);
    const failing = await run({ baseSha, headSha });
    expect(failing.finish).toBe(1);
    expect(comment()).toMatch(/\*\*The TWX comparison failed:\*\* App\.twx: /);
    const lenient = await run({ baseSha, headSha, inputs: { 'fail-on-error': 'false' } });
    expect(lenient.finish).toBe(0);
    expect(lenient.log.some((l) => l.startsWith('warning: The TWX comparison failed: App.twx: '))).toBe(true);
  });

  it("a zip bomb stops at twx-kit's limits", async () => {
    const baseSha = repo.commit('base', { 'App.twx': ex.base });
    repo.checkout('feature', true);
    const headSha = repo.commit('bomb', { 'App.twx': await zipBomb() });
    api.files = repo.changedFiles(baseSha, headSha);
    const r = await run({ baseSha, headSha, deps: { limits: { maxEntryBytes: 100_000 } } });
    expect(r.finish).toBe(1);
    expect(comment()).toMatch(/The TWX comparison failed:\*\* App\.twx: .*larger than 100000 bytes/);
  });
});
