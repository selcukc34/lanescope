// A dry run of the built action (dist/lanescope-action.cjs, built here) on
// the real pair under <repo root>/local/fixtures/pairs (diff-base.twx,
// diff-head.twx; never committed, so this is skipped without them): a git
// repository with the base export as "TW Mock - 3.twx" on main and a pull
// request that replaces it with the head as "TW Mock - 4.twx", a fake
// pull_request event, and --dry-run, which writes the comment, the summary
// and the outputs to local/output/lanescope-action/dry-run/ (with a copy of
// the report) instead of calling the API.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMENT_MARKER, MAX_COMMENT_LENGTH } from '../src/core/types';
import { OWNER, REPO, TestRepo } from './helpers';

function findRepoRoot(start: string): string {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return path.join(start, '..', '..');
  }
}

const PACKAGE = path.join(__dirname, '..');
const ROOT = findRepoRoot(PACKAGE);
const PAIR = path.join(ROOT, 'local', 'fixtures', 'pairs');
const OUT = path.join(ROOT, 'local', 'output', 'lanescope-action', 'dry-run');
const BUNDLE = path.join(PACKAGE, 'dist', 'lanescope-action.cjs');
const hasPair = existsSync(path.join(PAIR, 'diff-base.twx')) && existsSync(path.join(PAIR, 'diff-head.twx'));
/** What the upload step would give (a placeholder: nothing is uploaded). */
const REPORT_URL = `https://github.com/${OWNER}/${REPO}/actions/runs/1/artifacts/1`;

describe.skipIf(!hasPair)('dry run of the bundle on local/fixtures/pairs', () => {
  let repo: TestRepo;

  beforeAll(() => {
    execFileSync(process.execPath, ['esbuild.mjs'], { cwd: PACKAGE, stdio: 'pipe' });
    repo = new TestRepo();
  }, 120_000);

  afterAll(() => repo?.dispose());

  it('writes the comment, the summary, the outputs and the report', () => {
    const baseSha = repo.commit('TW Mock 3', { 'TW Mock - 3.twx': readFileSync(path.join(PAIR, 'diff-base.twx')) });
    repo.checkout('feature/tw-mock-4', true);
    const headSha = repo.commit('TW Mock 4', { 'TW Mock - 3.twx': null, 'TW Mock - 4.twx': readFileSync(path.join(PAIR, 'diff-head.twx')) });
    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    const dir = repo.runDir();
    const event = path.join(dir, 'event.json');
    writeFileSync(event, JSON.stringify({ pull_request: { number: 1, head: { sha: headSha }, base: { ref: 'main', sha: baseSha } } }, null, 2));
    const env = {
      ...repo.env,
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: event,
      GITHUB_REPOSITORY: `${OWNER}/${REPO}`,
      GITHUB_SERVER_URL: repo.serverUrl,
      RUNNER_TEMP: dir,
    };
    const node = (args: string[], extra: NodeJS.ProcessEnv = {}) =>
      execFileSync(process.execPath, [BUNDLE, ...args, '--dry-run', OUT], { env: { ...env, ...extra }, encoding: 'utf8' });
    const prepareLog = node(['prepare']);
    const outputs = Object.fromEntries(
      readFileSync(path.join(OUT, 'outputs.txt'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    expect(outputs['report-1']).toMatch(/twx-diff-.+\.html$/);
    const finishLog = node(['finish'], { LANESCOPE_WORK_DIR: outputs['work-dir'], LANESCOPE_REPORT_URL_1: REPORT_URL });
    writeFileSync(path.join(OUT, 'log.txt'), `${prepareLog}${finishLog}`.split(dir).join('<RUNNER_TEMP>'));
    copyFileSync(outputs['report-1'], path.join(OUT, path.basename(outputs['report-1'])));

    const comment = readFileSync(path.join(OUT, 'comment.md'), 'utf8');
    expect(comment.startsWith(`${COMMENT_MARKER}\n**[Open the interactive report](${REPORT_URL})**`)).toBe(true);
    expect(comment).toContain('base TW Mock - 3.twx, head TW Mock - 4.twx');
    expect(comment).toContain(`${REPORT_URL}#object=`);
    expect(comment.length).toBeLessThanOrEqual(MAX_COMMENT_LENGTH);
    expect(readFileSync(path.join(OUT, 'summary.md'), 'utf8')).toContain(comment);
  }, 120_000);
});
