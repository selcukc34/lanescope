// Both halves of the action against small git repositories in temp folders
// and a fake GitHub API: pairing by app identity, the baseline (target
// branch, another branch, the newest tag), the one comment kept up to date,
// two apps, pull requests without TWX changes. Failures: failures.test.ts.

import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TwxDiffResult } from 'twx-diff';
import { COMMENT_MARKER } from '../src/core/types';
import { NO_TWX_ANYMORE } from '../src/core/comment';
import { artifactUrl, FakeGitHub, runAction, syntheticExports, TestRepo, TOKEN, type Exports, type RunInput } from './helpers';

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

describe('a pull request that replaces an export with its next snapshot', () => {
  it('pairs the two files by app identity and writes one comment with report links', async () => {
    const { baseSha, headSha } = renamedExport();
    const r = await run({ baseSha, headSha });
    expect(r.log.filter((l) => l.startsWith('error'))).toEqual([]);
    expect([r.prepare, r.finish]).toEqual([0, 0]);
    const body = comment();
    expect(body.startsWith(`${COMMENT_MARKER}\n**[Open the interactive report](${artifactUrl(1)})**`)).toBe(true);
    // One app, compared (not an added and a removed app).
    expect(body.match(/^### /gm)).toHaveLength(1);
    expect(body).toContain('### Synthetic App (SYN): ');
    expect(body).toContain('base App - 3.twx, head App - 4.twx');
    expect(body).not.toContain('New app.');
    // Objects and elements link into the report.
    expect(body).toContain(`<a href="${artifactUrl(1)}#object=`);
    expect(body).toMatch(new RegExp(`\\]\\(${artifactUrl(1).replace(/[.]/g, '\\.')}#object=[^)&]+&amp;node=[^)]+\\)`));
    expect(body).not.toContain('<a id="twx-diff-');
    // No code: scripts by their line counts only.
    expect(body).toContain('Script: changed (+2 −1 lines)');
    expect(body).not.toContain('```');
    expect(body).toContain(`<sub>Compared by twx-diff 0.0.0 · baseline: branch main (${baseSha.slice(0, 7)}) · head: ${headSha.slice(0, 7)}</sub>`);
    // The summary holds the same text; the outputs name the files.
    expect(r.summary).toContain(body);
    expect(r.outputs['has-changes']).toBe('true');
    expect(r.outputs['report-url']).toBe(artifactUrl(1));
    expect(r.outputs['comment-url']).toMatch(/^https:\/\/github\.com\/octo\/bpm-apps\/pull\/1#issuecomment-\d+$/);
    expect(path.basename(r.outputs['report-path'])).toBe(`twx-diff-SYN-${headSha.slice(0, 7)}.html`);
    expect(readFileSync(r.outputs['report-path'], 'utf8')).toContain('<!DOCTYPE html>');
    const result = JSON.parse(readFileSync(r.outputs['result-json'], 'utf8')) as TwxDiffResult;
    expect(result.apps.map((a) => [a.key, a.status, a.base?.fileName, a.head?.fileName])).toEqual([['2066.syn', 'changed', 'App - 3.twx', 'App - 4.twx']]);
    // The token goes to the API only as a header, and to no log line.
    expect(api.requests.every((q) => q.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(r.log.join('\n')).not.toContain(TOKEN);
    expect(readFileSync(path.join(r.workDir!, 'state.json'), 'utf8')).not.toContain(TOKEN);
  });

  it('updates its comment on the next push instead of writing a second one', async () => {
    const { baseSha, headSha } = renamedExport();
    await run({ baseSha, headSha });
    const first = comment();
    const id = api.comments[0].id;
    // Somebody else's comment, and a push that touches no export.
    api.comments.push({ id: 5, body: 'Looks good', user: { login: 'reviewer', type: 'User' } });
    const next = repo.commit('docs', { 'README.md': 'apps and docs\n' });
    api.files = repo.changedFiles(baseSha, next);
    const r = await run({ baseSha, headSha: next });
    expect(r.finish).toBe(0);
    expect(api.comments.filter((c) => c.body.startsWith(COMMENT_MARKER))).toHaveLength(1);
    expect(api.comments.find((c) => c.id === id)!.body).toBe(first.replace(`head: ${headSha.slice(0, 7)}`, `head: ${next.slice(0, 7)}`).replaceAll(headSha.slice(0, 7), next.slice(0, 7)));
    expect(api.requests.filter((q) => q.method === 'POST')).toHaveLength(1);
    expect(api.requests.filter((q) => q.method === 'PATCH')).toHaveLength(1);
  });
});

describe('the baseline', () => {
  it('baseline-branch: compares with the tip of another branch', async () => {
    const mainSha = repo.commit('base', { 'App - 3.twx': ex.base });
    repo.checkout('prod', true);
    repo.commit('prod has the head snapshot already', { 'App - 3.twx': ex.head });
    repo.checkout('main');
    repo.checkout('feature', true);
    const headSha = repo.commit('next', { 'App - 3.twx': null, 'App - 4.twx': ex.head });
    api.files = repo.changedFiles(mainSha, headSha);
    const r = await run({ baseSha: mainSha, headSha, inputs: { 'baseline-branch': 'prod' } });
    expect(r.finish).toBe(0);
    const prodSha = repo.git(repo.work, 'rev-parse', 'prod');
    expect(comment()).toContain(`baseline: branch prod (${prodSha.slice(0, 7)})`);
    // Prod already has the head snapshot: nothing differs.
    expect(r.outputs['has-changes']).toBe('false');
    expect(comment()).toContain('No changes.');
  });

  it('baseline-tag: the newest matching tag in version order (prod-10 after prod-9), annotated or not', async () => {
    const first = repo.commit('one', { 'App - 3.twx': ex.base });
    repo.tag('prod-9');
    repo.commit('two', { 'App - 3.twx': ex.head });
    repo.tag('prod-10', true);
    repo.tag('staging-11');
    const prod10 = repo.git(repo.work, 'rev-parse', 'HEAD');
    repo.checkout('feature', true);
    const headSha = repo.commit('next', { 'App - 3.twx': null, 'App - 4.twx': ex.head });
    api.files = repo.changedFiles(first, headSha);
    const r = await run({ baseSha: first, headSha, inputs: { 'baseline-tag': 'prod-*' } });
    expect(r.finish).toBe(0);
    expect(comment()).toContain(`baseline: tag prod-10 (${prod10.slice(0, 7)})`);
  });

  it('baseline-tag without a matching tag fails the job with a clear message', async () => {
    const { baseSha, headSha } = renamedExport();
    const r = await run({ baseSha, headSha, inputs: { 'baseline-tag': 'prod-*' } });
    expect(r.prepare).toBe(1);
    expect(r.log).toContain('error: No tag matches baseline-tag "prod-*".');
  });

  it('baseline-branch and baseline-tag together are an error', async () => {
    const { baseSha, headSha } = renamedExport();
    const r = await run({ baseSha, headSha, inputs: { 'baseline-branch': 'prod', 'baseline-tag': 'prod-*' } });
    expect(r.prepare).toBe(1);
    expect(r.log).toContain('error: Give either baseline-branch or baseline-tag, not both: the baseline is one branch or one tag.');
    expect(api.comments).toHaveLength(0);
  });
});

describe('apps', () => {
  it('two exports of one app in the head: an error naming both files, in the comment, and the job fails', async () => {
    const baseSha = repo.commit('base', { 'App - 3.twx': ex.base });
    repo.checkout('feature', true);
    const headSha = repo.commit('added a second export', { 'App - 4.twx': ex.head });
    api.files = repo.changedFiles(baseSha, headSha);
    const r = await run({ baseSha, headSha });
    expect(r.prepare).toBe(0);
    expect(r.finish).toBe(1);
    const message = 'The head holds two exports of Synthetic App (SYN): App - 3.twx and App - 4.twx. Keep one export per app.';
    expect(r.log).toContain(`error: The TWX comparison failed: ${message}`);
    expect(comment()).toContain(`**The TWX comparison failed:** ${message}`);
    expect(r.summary).toContain(message);
  });

  it('two apps in one comment, one section and one report each', async () => {
    const baseSha = repo.commit('base', { 'a/SYN - 1.twx': ex.base, 'b/OTH - 1.twx': ex.otherBase });
    repo.checkout('feature', true);
    const headSha = repo.commit('both', { 'a/SYN - 1.twx': null, 'a/SYN - 2.twx': ex.head, 'b/OTH - 1.twx': ex.otherHead });
    api.files = repo.changedFiles(baseSha, headSha);
    const r = await run({ baseSha, headSha });
    expect(r.finish).toBe(0);
    const body = comment();
    expect(body.match(/^### /gm)).toHaveLength(2);
    expect(body).toContain(`**Open the interactive report:** [Synthetic App (SYN)](${artifactUrl(1)}) · [Other App (OTH)](${artifactUrl(2)})`);
    expect(body).toContain(`<a href="${artifactUrl(1)}#object=`);
    expect(body).toContain(`<a href="${artifactUrl(2)}#object=`);
    expect(r.outputs['report-url']).toBe(`${artifactUrl(1)}\n${artifactUrl(2)}`);
    expect(existsSync(r.outputs['report-path'])).toBe(true);
  });

  it('reports only the apps whose exports the pull request changes', async () => {
    const baseSha = repo.commit('base', { 'SYN.twx': ex.base, 'OTH.twx': ex.otherBase });
    repo.checkout('feature', true);
    const headSha = repo.commit('one app', { 'SYN.twx': ex.head });
    api.files = repo.changedFiles(baseSha, headSha);
    const r = await run({ baseSha, headSha });
    expect(r.finish).toBe(0);
    expect(comment().match(/^### /gm)).toHaveLength(1);
    expect(comment()).toContain('### Synthetic App (SYN)');
  });
});

describe('a pull request without TWX changes', () => {
  it('writes no comment, and says so in the summary', async () => {
    const baseSha = repo.commit('base', { 'App.twx': ex.base });
    repo.checkout('feature', true);
    const headSha = repo.commit('docs', { 'README.md': 'docs\n' });
    api.files = repo.changedFiles(baseSha, headSha);
    const r = await run({ baseSha, headSha });
    expect([r.prepare, r.finish]).toEqual([0, 0]);
    expect(api.comments).toHaveLength(0);
    expect(r.summary).toContain('This pull request changes no TWX file.');
    expect(r.outputs['has-changes']).toBe('false');
    expect(r.outputs['report-1']).toBe('');
  });

  it('updates an earlier comment to say there are no TWX changes anymore', async () => {
    const { baseSha, headSha } = renamedExport();
    await run({ baseSha, headSha });
    // The export changes are reverted.
    const reverted = repo.commit('revert', { 'apps/App - 4.twx': null, 'apps/App - 3.twx': ex.base });
    api.files = repo.changedFiles(baseSha, reverted);
    const r = await run({ baseSha, headSha: reverted });
    expect(r.finish).toBe(0);
    expect(comment()).toContain(NO_TWX_ANYMORE);
    expect(comment().startsWith(COMMENT_MARKER)).toBe(true);
  });

  it('paths: exports outside the patterns are not compared', async () => {
    const { baseSha, headSha } = renamedExport();
    const r = await run({ baseSha, headSha, inputs: { paths: 'deploy/**/*.twx\nother/*.twx' } });
    expect(r.finish).toBe(0);
    expect(api.comments).toHaveLength(0);
  });
});
