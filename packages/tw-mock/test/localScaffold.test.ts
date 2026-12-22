// `tw-mock scaffold` on the maintainer's exports (local/fixtures, never
// committed; skipped when there are none, as in CI):
//
//   tw-mock-sample.twx and tw-mock-sample-2.twx: the launch flow end to end
//   (init → scaffold → test --update-snapshots → test), each command exiting
//   0, in local/output/tw-mock/scaffold/<sample>/
//
//   tw-mock-sample-2.twx: test --report --coverage-all writes the HTML report
//   to local/output/tw-mock/report.html
//
//   every other export: scaffold and test --update-snapshots only, in
//   local/output/tw-mock/scaffold/other-<n>/
//
// Writes counts only (files, cases, chain cases, errors, skipped cases, "needs a value"; no names, codes
// or values) to local/output/tw-mock/scaffold-totals.json. The exports are
// not copied: the files name them with twx: (relative, inside local/).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTwx, planScaffold, runCli } from '../src/index';
import { LOCAL_FIXTURE_DIR, LOCAL_OUTPUT_DIR, localTwxFiles } from './localFixtures';

const SAMPLES = ['tw-mock-sample.twx', 'tw-mock-sample-2.twx'];

interface Totals {
  files: number;
  cases: number;
  commented: number;
  needsValue: number;
  skipped: number;
  unreachedPaths: number;
  gatewayAlone: number;
  chains: number;
  chainsCommented: number;
  chainsNotWritten: number;
  skippedObjects: number;
  noCaseRuns: number;
  exit: { scaffold: number; update: number; test?: number };
  update: { cases: number; passed: number; failed: number; errors: number; skipped: number; fileErrors: number; snapshotsWritten: number };
  test?: { cases: number; passed: number; failed: number; errors: number; skipped: number };
  scaffoldMs: number;
}

async function cli(cwd: string, ...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) }, { cwd });
  return { code, out, err };
}

const results = (dir: string) => JSON.parse(readFileSync(path.join(dir, '.tw-mock', 'tw-mock-results.json'), 'utf8')).summary;

/** The flow in `dir` for one export; `full` also runs the last `tw-mock test`. */
async function flow(file: string, dir: string, full: boolean): Promise<Totals> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  expect((await cli(dir, 'init')).code).toBe(0);
  const twx = path.relative(dir, file);
  const started = Date.now();
  const scaffold = await cli(dir, 'scaffold', twx, '--no-header-date');
  const scaffoldMs = Date.now() - started;
  const plan = planScaffold(await loadTwx(file), { date: false });
  const sum = (k: 'cases' | 'commented' | 'needsValue' | 'skipped' | 'unreachedPaths' | 'gatewayAlone' | 'chains' | 'chainsCommented' | 'chainsNotWritten') => plan.files.reduce((t, f) => t + f[k], 0);
  const totals: Totals = {
    files: plan.files.length,
    cases: sum('cases'),
    commented: sum('commented'),
    needsValue: sum('needsValue'),
    skipped: sum('skipped'),
    unreachedPaths: sum('unreachedPaths'),
    gatewayAlone: sum('gatewayAlone'),
    chains: sum('chains'),
    chainsCommented: sum('chainsCommented'),
    chainsNotWritten: sum('chainsNotWritten'),
    skippedObjects: plan.skipped.length,
    noCaseRuns: plan.skipped.filter((s) => s.reason === 'no case runs').length,
    exit: { scaffold: scaffold.code, update: -1 },
    update: { cases: 0, passed: 0, failed: 0, errors: 0, skipped: 0, fileErrors: 0, snapshotsWritten: 0 },
    scaffoldMs,
  };
  if (plan.files.length === 0) return totals;
  const update = await cli(dir, 'test', '--update-snapshots');
  totals.exit.update = update.code;
  const u = results(dir);
  totals.update = { cases: u.cases, passed: u.passed, failed: u.failed, errors: u.errors, skipped: u.skipped, fileErrors: u.fileErrors, snapshotsWritten: u.snapshots.written };
  if (full) {
    const test = await cli(dir, 'test', '--ci');
    totals.exit.test = test.code;
    const t = results(dir);
    totals.test = { cases: t.cases, passed: t.passed, failed: t.failed, errors: t.errors, skipped: t.skipped };
  }
  return totals;
}

const all = localTwxFiles();

describe.skipIf(all.length === 0 || !LOCAL_OUTPUT_DIR)('scaffold on local exports', () => {
  const report: Record<string, Totals> = {};
  const out = path.join(LOCAL_OUTPUT_DIR ?? '', 'scaffold');

  for (const sample of SAMPLES) {
    const file = LOCAL_FIXTURE_DIR ? path.join(LOCAL_FIXTURE_DIR, sample) : '';
    it.skipIf(!existsSync(file))(`${sample}: init → scaffold → test --update-snapshots → test, exit 0 each`, async () => {
      const totals = await flow(file, path.join(out, sample.replace(/\.twx$/, '')), true);
      report[sample.replace(/\.twx$/, '')] = totals;
      expect(totals.files).toBeGreaterThan(0);
      expect(totals.exit).toEqual({ scaffold: 0, update: 0, test: 0 });
      expect(totals.update.errors).toBe(0);
      expect(totals.test).toMatchObject({ failed: 0, errors: 0 });
    }, 120_000);
  }

  const sample2 = LOCAL_FIXTURE_DIR ? path.join(LOCAL_FIXTURE_DIR, 'tw-mock-sample-2.twx') : '';
  it.skipIf(!existsSync(sample2))('tw-mock-sample-2.twx: test --report writes local/output/tw-mock/report.html', async () => {
    const dir = path.join(out, 'report-sample-2');
    await flow(sample2, dir, false);
    const file = path.join(LOCAL_OUTPUT_DIR!, 'report.html');
    rmSync(file, { force: true });
    const started = Date.now();
    const run = await cli(dir, 'test', '--report', file, '--coverage-all');
    const ms = Date.now() - started;
    expect(run.code).toBe(0);
    const html = readFileSync(file, 'utf8');
    expect(html).toContain("script-src 'none'");
    expect(html).not.toMatch(/https?:\/\//);
    const line = /^Coverage: .*$/m.exec(run.out)?.[0] ?? '';
    expect(line).not.toBe('');
    // Counts only: the line, the page's size, the time.
    writeFileSync(path.join(LOCAL_OUTPUT_DIR!, 'report-totals.json'), `${JSON.stringify({ coverageLine: line.replace(/ \(details in .*\)$/, ''), bytes: Buffer.byteLength(html), ms }, null, 2)}\n`);
  }, 120_000);

  it('other exports: scaffold and test --update-snapshots (counts only)', async () => {
    const others = all.filter((f) => !SAMPLES.includes(path.basename(f)));
    for (const [i, file] of others.entries()) {
      const totals = await flow(file, path.join(out, `other-${i + 1}`), false);
      report[`other-${i + 1}`] = totals;
      expect(totals.exit.scaffold).toBe(0);
      // A file scaffold writes runs: no case that cannot run as written, no file that cannot be used.
      if (totals.files > 0) expect(totals.update).toMatchObject({ errors: 0, fileErrors: 0 });
    }
    const sum = Object.values(report).reduce(
      (t, r) => ({ files: t.files + r.files, cases: t.cases + r.cases, chains: t.chains + r.chains, errors: t.errors + r.update.errors, skipped: t.skipped + r.update.skipped, failed: t.failed + r.update.failed, needsValue: t.needsValue + r.needsValue }),
      { files: 0, cases: 0, chains: 0, errors: 0, skipped: 0, failed: 0, needsValue: 0 },
    );
    mkdirSync(LOCAL_OUTPUT_DIR!, { recursive: true });
    writeFileSync(path.join(LOCAL_OUTPUT_DIR!, 'scaffold-totals.json'), `${JSON.stringify({ exports: Object.keys(report).length, total: sum, byExport: report }, null, 2)}\n`);
  }, 600_000);
});
