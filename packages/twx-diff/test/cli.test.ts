// The command line: exit codes (0 no differences, 1 differences, 2 error),
// formats, folders paired by app, and hostile input (a zip bomb, a DOCTYPE)
// failing with code 2 and a one-line message without directories. Files go
// to the OS temp folder. The last test runs the built bin as a process.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/node';
import type { TwxDiffResult } from '../src/index';
import { asOtherApp, withDoctype, withZipBomb } from './helpers';
import { syntheticPair } from './syntheticPair';

let dir: string;
const file = (name: string) => path.join(dir, name);

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) });
  return { code, out, err };
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'twx-diff-cli-'));
  const { base, head } = await syntheticPair();
  writeFileSync(file('App - 1.twx'), base);
  writeFileSync(file('App - 2.twx'), head);
  writeFileSync(file('Other.twx'), await asOtherApp(head));
  writeFileSync(file('doctype.twx'), await withDoctype(head));
  writeFileSync(file('bomb.twx'), await withZipBomb(head));
  writeFileSync(file('not-a-zip.twx'), 'hello');
  // Folders: the same app under other names, and another app only the head has.
  mkdirSync(file('base'));
  mkdirSync(file('head'));
  mkdirSync(file('twice'));
  writeFileSync(path.join(dir, 'base', 'Synthetic App - 1.0.twx'), base);
  writeFileSync(path.join(dir, 'head', 'renamed-by-ci.twx'), head);
  writeFileSync(path.join(dir, 'head', 'Other.twx'), await asOtherApp(head));
  writeFileSync(path.join(dir, 'twice', 'a.twx'), base);
  writeFileSync(path.join(dir, 'twice', 'b.twx'), head);
}, 60_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('exit codes and formats', () => {
  it('0 and "No changes." for an export against itself', async () => {
    const r = await run(file('App - 2.twx'), file('App - 2.twx'));
    expect(r.code).toBe(0);
    expect(r.out).toContain('No changes.');
    expect(r.err).toBe('');
  });

  it('1 with text by default', async () => {
    const r = await run(file('App - 1.twx'), file('App - 2.twx'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('+ Service flow "Score Order" (added)');
    expect(r.out).not.toContain(dir);
  });

  it('json: the full result, file names only', async () => {
    const r = await run('--format', 'json', file('App - 1.twx'), file('App - 2.twx'));
    expect(r.code).toBe(1);
    const result = JSON.parse(r.out) as TwxDiffResult;
    expect(result.apps[0].base?.fileName).toBe('App - 1.twx');
    expect(r.out).not.toContain(dir);
  });

  it('markdown, with code on request; toolkit contents on request', async () => {
    const plain = await run('--format=markdown', file('App - 1.twx'), file('App - 2.twx'));
    expect(plain.out).toMatch(/^## TWX changes/);
    expect(plain.out).not.toContain('```diff');
    const code = await run('--format', 'markdown', '--include-code', '--include-toolkits', file('App - 1.twx'), file('App - 2.twx'));
    expect(code.out).toContain('```diff');
    expect(code.out).toContain('Inside toolkit Synthetic Kit');
  });

  it('2 and the usage for bad arguments', async () => {
    expect((await run(file('App - 1.twx'))).code).toBe(2);
    expect((await run('--format', 'xml', file('App - 1.twx'), file('App - 2.twx'))).code).toBe(2);
    const unknown = await run('--nope', file('App - 1.twx'), file('App - 2.twx'));
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('twx-diff: unknown option --nope.');
    expect((await run('--help')).code).toBe(0);
  });
});

describe('folders', () => {
  it('pairs exports by app, not by file name; an app only the head has is added', async () => {
    const r = await run('--format', 'json', file('base'), file('head'));
    expect(r.code).toBe(1);
    const result = JSON.parse(r.out) as TwxDiffResult;
    expect(result.apps.map((a) => [a.name, a.status, a.base?.fileName, a.head?.fileName])).toEqual([
      ['Synthetic App', 'changed', 'Synthetic App - 1.0.twx', 'renamed-by-ci.twx'],
      ['Other App', 'added', undefined, 'Other.twx'],
    ]);
  });

  it('a file against a folder', async () => {
    const r = await run(file('App - 1.twx'), file('head'));
    expect(r.code).toBe(1);
  });

  it('two exports of one app in a folder: 2', async () => {
    const r = await run(file('base'), file('twice'));
    expect(r.code).toBe(2);
    expect(r.err).toBe('twx-diff: The head holds two exports of Synthetic App (SYN): a.twx and b.twx. Keep one export per app.\n');
  });
});

describe('errors: code 2, one line, no directories', () => {
  it.each([
    ['two different apps', 'Other.twx', /^twx-diff: The two exports hold different apps: Synthetic App \(SYN\) in App - 1\.twx and Other App \(OTH\) in Other\.twx\./],
    ['a DOCTYPE in package.xml', 'doctype.twx', /^twx-diff: doctype\.twx: META-INF\/package\.xml could not be parsed: .*DOCTYPE/],
    ['a zip bomb', 'bomb.twx', /^twx-diff: bomb\.twx: .*(limit|larger|exceeds|too)/i],
    ['not a zip', 'not-a-zip.twx', /^twx-diff: not-a-zip\.twx: The file is not a valid TWX\/zip archive/],
    ['a missing file', 'missing.twx', /^twx-diff: missing\.twx: no such file or folder\.$/],
  ])('%s', async (_name, head, message) => {
    const r = await run(file('App - 1.twx'), file(head));
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err.trimEnd()).toMatch(message);
    expect(r.err.trimEnd().split('\n')).toHaveLength(1);
    expect(r.err).not.toContain(dir);
  }, 60_000);
});

describe('the built bin', () => {
  it('runs as a process with the same exit codes', async () => {
    const out = path.join(dir, 'bin', 'twx-diff.cjs');
    await esbuild.build({
      entryPoints: [path.join(__dirname, '..', 'src', 'bin.ts')],
      outfile: out,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node18',
      logLevel: 'silent',
    });
    const same = spawnSync(process.execPath, [out, file('App - 2.twx'), file('App - 2.twx')], { encoding: 'utf8' });
    expect(same.status).toBe(0);
    const changed = spawnSync(process.execPath, [out, '--format', 'markdown', file('App - 1.twx'), file('App - 2.twx')], { encoding: 'utf8' });
    expect(changed.status).toBe(1);
    expect(changed.stdout).toMatch(/^## TWX changes/);
    const bomb = spawnSync(process.execPath, [out, file('App - 1.twx'), file('bomb.twx')], { encoding: 'utf8' });
    expect(bomb.status).toBe(2);
    expect(bomb.stderr).toMatch(/^twx-diff: bomb\.twx: /);
  }, 60_000);
});
