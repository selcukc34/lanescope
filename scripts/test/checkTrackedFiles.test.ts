// scripts/check-tracked-files.mjs on a temporary git repository that tracks
// one file of each forbidden kind next to files that are allowed.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = path.join(__dirname, '..', 'check-tracked-files.mjs');
const MB = 1024 * 1024;

interface Report {
  files: string[];
  violations: Array<{ file: string; rule: string }>;
  allowedLarge: Array<{ file: string; size: number }>;
}

let root: string;

function git(...args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: 'ignore' });
}

function track(file: string, content: string | Buffer = 'x'): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
  // -f: the temporary repository has no .gitignore, but be explicit anyway.
  git('add', '-f', '--', file);
}

function run(...extra: string[]) {
  return spawnSync(process.execPath, [SCRIPT, '--root', root, ...extra], { encoding: 'utf8' });
}

const ALLOWED = [
  'package.json',
  'packages/lanescope/src/index.ts',
  'packages/lanescope/test/fixtures/synthetic/bob/order-delivery-process.zip',
  'packages/lanescope/test/fixtures/synthetic/bob/order-delivery-process-description.md',
  'packages/lanescope/src/twx/twxReader.ts',
  '.env.example',
  'docs/keyboard.md',
];

const FORBIDDEN: Array<[string, string]> = [
  ['exports/App.TWX', 'BAW export (.twx)'],
  ['exports/app.twx.bak', 'BAW export (.twx)'],
  ['local/notes/todo.md', 'private folder local/'],
  ['test/fixtures/local/a.bpmn', 'old local fixture folder'],
  ['packages/lanescope/test/fixtures/twx/b.xml', 'old local fixture folder'],
  ['certs/server.pem', 'key or certificate'],
  ['certs/id.key', 'key or certificate'],
  ['certs/store.p12', 'key or certificate'],
  ['certs/store.pfx', 'key or certificate'],
  ['certs/store.jks', 'key or certificate'],
  ['certs/my.keystore', 'key or certificate'],
  ['certs/ca.crt', 'key or certificate'],
  ['.env', 'environment file'],
  ['packages/lanescope/.env.local', 'environment file'],
  ['.npmrc', '.npmrc'],
  ['packages/lanescope/test/fixtures/bob/x.zip', '.zip outside packages/*/test/fixtures/synthetic/'],
  ['out.zip', '.zip outside packages/*/test/fixtures/synthetic/'],
  ['packages/lanescope/test/fixtures/synthetic/bob/other-description.md', 'description other than Bob input'],
];

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'tracked-files-'));
  git('init', '-q');
  for (const file of ALLOWED) track(file);
  track('media/screenshots/big.png', Buffer.alloc(MB + 1));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('check-tracked-files', () => {
  it('passes allowed files and lists large screenshots', () => {
    const result = run('--json');
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout) as Report;
    expect(report.violations).toEqual([]);
    expect(report.allowedLarge).toEqual([{ file: 'media/screenshots/big.png', size: MB + 1 }]);
    expect(run().stdout).toContain('check-tracked-files: OK');
  });

  it('fails on each forbidden kind of file, with its rule', () => {
    for (const [file] of FORBIDDEN) track(file);
    track('packages/lanescope/media/big.png', Buffer.alloc(MB + 1));
    const result = run('--json');
    expect(result.status).toBe(1);
    const report = JSON.parse(result.stdout) as Report;
    expect(report.violations).toEqual(
      expect.arrayContaining([
        ...FORBIDDEN.map(([file, rule]) => ({ file, rule })),
        { file: 'packages/lanescope/media/big.png', rule: `larger than 1 MB (${MB + 1} bytes)` },
      ]),
    );
    expect(report.violations).toHaveLength(FORBIDDEN.length + 1);
    const text = run();
    expect(text.status).toBe(1);
    expect(text.stderr).toContain('  exports/App.TWX  [BAW export (.twx)]');
  });
});
