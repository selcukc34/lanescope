// The command line: one report for two files, one per app and an index for
// two folders, exit codes as twx-diff (0 no differences, 1 differences,
// 2 error, with a one-line message without directories), the size limit's
// notes. Files go to the OS temp folder. The last test runs the built bin.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticPair } from 'twx-diff/testing';
import { loadReportAssets, runCli } from '../src/node';
import { DATA_ELEMENT_ID } from '../src/html';
import type { ReportData } from '../src/types';

let dir: string;
const file = (...names: string[]) => path.join(dir, ...names);

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) });
  return { code, out, err };
}

const dataOf = (html: string): ReportData => {
  const start = html.indexOf(`id="${DATA_ELEMENT_ID}">`) + `id="${DATA_ELEMENT_ID}">`.length;
  return JSON.parse(html.slice(start, html.indexOf('</script>', start))) as ReportData;
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'twx-diff-report-cli-'));
  const { base, head } = await syntheticPair();
  writeFileSync(file('App - 1.twx'), base);
  writeFileSync(file('App - 2.twx'), head);
  writeFileSync(file('not-a-zip.twx'), 'hello');
  mkdirSync(file('base'));
  mkdirSync(file('head'));
  writeFileSync(file('base', 'Synthetic App - 1.0.twx'), base);
  writeFileSync(file('head', 'Synthetic App - 1.1.twx'), head);
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('twx-diff-report command line', () => {
  it('writes one report for two files; exit code 1 when they differ', async () => {
    const r = await run(file('App - 1.twx'), file('App - 2.twx'), '-o', file('out', 'report.html'));
    expect(r.err).toBe('');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/report\.html: Synthetic App \(changed\), \d+\.\d\d MB\n/);
    const data = dataOf(readFileSync(file('out', 'report.html'), 'utf8'));
    expect(data.app.base?.fileName).toBe('App - 1.twx');
    expect(data.objects.length).toBeGreaterThan(5);
  }, 60_000);

  it('exit code 0 for the same export on both sides', async () => {
    const r = await run(file('App - 1.twx'), file('App - 1.twx'), `--out=${file('same.html')}`);
    expect(r.code).toBe(0);
    expect(dataOf(readFileSync(file('same.html'), 'utf8')).objects).toEqual([]);
  }, 60_000);

  it('writes one report per app and an index for two folders', async () => {
    const r = await run(file('base'), file('head'), '-o', file('folder-out'));
    expect(r.code).toBe(1);
    expect(existsSync(file('folder-out', 'SYN.html'))).toBe(true);
    const index = readFileSync(file('folder-out', 'index.html'), 'utf8');
    expect(index).toContain('<a href="SYN.html">Synthetic App</a>');
    expect(index).toContain("script-src 'none'");
    expect(r.out).toContain('index of 1 report(s)');
  }, 60_000);

  it('cuts a report to --max-size, with notes', async () => {
    const r = await run(file('App - 1.twx'), file('App - 2.twx'), '-o', file('small.html'), '--max-size', '1.55');
    expect(r.code).toBe(1);
    expect(r.out).toContain('note: Diagrams of 2 unchanged object(s)');
    expect(dataOf(readFileSync(file('small.html'), 'utf8')).notes.length).toBeGreaterThan(0);
  }, 60_000);

  it('exit code 2 with a one-line message, without directories', async () => {
    const bad = await run(file('App - 1.twx'), file('not-a-zip.twx'), '-o', file('x.html'));
    expect(bad.code).toBe(2);
    expect(bad.err).toMatch(/^twx-diff-report: not-a-zip\.twx: .+\n$/);
    expect(bad.err).not.toContain(dir);
    const missing = await run(file('App - 1.twx'), file('nope.twx'));
    expect(missing).toMatchObject({ code: 2, err: 'twx-diff-report: nope.twx: no such file or folder.\n' });
    expect((await run(file('App - 1.twx'))).code).toBe(2);
    expect((await run('--frobnicate', 'a', 'b')).code).toBe(2);
    expect((await run('--max-size', 'lots', 'a', 'b')).code).toBe(2);
    expect((await run('--help')).out).toMatch(/^Usage: twx-diff-report/);
  }, 60_000);

  it('runs as a built bin with the page inside it', async () => {
    const outfile = file('bin', 'twx-diff-report.cjs');
    await esbuild.build({
      entryPoints: [path.join(__dirname, '..', 'src', 'bin.ts')],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node18',
      define: { __TWX_DIFF_REPORT_UI__: JSON.stringify(await loadReportAssets()) },
      logLevel: 'silent',
    });
    const r = spawnSync(process.execPath, [outfile, file('App - 1.twx'), file('App - 2.twx'), '-o', file('bin.html')], { encoding: 'utf8', env: { ...process.env, TWX_DIFF_REPORT_UI_DIR: file('nowhere') } });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(1);
    expect(readFileSync(file('bin.html'), 'utf8')).toContain('<script>');
  }, 60_000);
});
