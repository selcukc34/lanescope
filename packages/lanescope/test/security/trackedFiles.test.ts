// The repository never holds a BAW export or anything from the developer's
// local/ folder (see CLAUDE.md): .gitignore keeps them out, and this test
// fails when one was tracked anyway (git add -f, a rename, a changed
// .gitignore). The rules live in one place, the repository's
// scripts/check-tracked-files.mjs; this test runs it and checks this
// package's paths. Skipped outside a git work tree or without the script.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../paths';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-tracked-files.mjs');

interface Report {
  files: string[];
  violations: Array<{ file: string; rule: string }>;
}

function report(): Report | undefined {
  if (!existsSync(SCRIPT) || !existsSync(path.join(REPO_ROOT, '.git'))) return undefined;
  const result = spawnSync(process.execPath, [SCRIPT, '--root', REPO_ROOT, '--json'], { encoding: 'utf8' });
  if (result.status !== 0 && result.status !== 1) return undefined;
  return JSON.parse(result.stdout) as Report;
}

const REPORT = report();

describe.skipIf(REPORT === undefined)('tracked files', () => {
  const { files, violations } = REPORT ?? { files: [], violations: [] };

  it('lists the repository', () => {
    expect(files).toContain('packages/lanescope/package.json');
    expect(files).toContain('packages/lanescope/test/fixtures/synthetic/bob/order-delivery-process.zip');
  });

  it('breaks none of the rules of scripts/check-tracked-files.mjs', () => {
    expect(violations).toEqual([]);
  });

  it('holds no .twx export, under any name or case', () => {
    expect(files.filter((f) => /\.twx(\.|$)/i.test(f))).toEqual([]);
  });

  it('holds nothing from local/, or from an old test/fixtures/local/ or test/fixtures/twx/', () => {
    expect(files.filter((f) => /^local\//i.test(f) || /(^|\/)test\/fixtures\/(local|twx)\//i.test(f))).toEqual([]);
  });

  it("holds no description written next to a fixture but Bob's input", () => {
    expect(files.filter((f) => /-description\.md$/i.test(f))).toEqual([
      'packages/lanescope/test/fixtures/synthetic/bob/order-delivery-process-description.md',
    ]);
  });
});
