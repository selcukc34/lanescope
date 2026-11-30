// scripts/check-package-boundaries.mjs on two made-up packages in a temporary
// folder: one imports the other through a relative path (a violation), the
// other imports it by name and stays inside its own folder (clean).

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = path.join(__dirname, '..', 'check-package-boundaries.mjs');

let root: string;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function run(dir: string) {
  return spawnSync(process.execPath, [SCRIPT, '--root', dir], { encoding: 'utf8' });
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'boundaries-'));
  // Clean: imports by package name and within its own folder.
  write('packages/good/src/index.ts', "import { helper } from './util/helper';\nimport { a } from 'bad';\nexport const x = helper(a);\n");
  write('packages/good/src/util/helper.ts', "import * as path from 'node:path';\nexport const helper = (v: unknown) => path.join(String(v));\n");
  write('packages/good/test/index.test.ts', "import { x } from '../src/index';\nexport { x };\n");
  // Skipped folders may hold anything.
  write('packages/good/node_modules/dep/index.js', "require('../../../bad/src/a');\n");
  write('packages/good/dist/index.js', "require('../../bad/src/a');\n");
  // Violations: a relative path into another package, a packages/ path, a dynamic import and a require.
  write(
    'packages/bad/src/a.ts',
    [
      "import { x } from '../../good/src/index';",
      "export {\n  helper,\n} from 'packages/good/src/util/helper';",
      "export const later = () => import('../../good/src/index');",
      "export const y = require('../../../outside.js');",
      "export const a = x;",
      '',
    ].join('\n'),
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('check-package-boundaries', () => {
  it('fails on every import that leaves its package, with file and line', () => {
    const result = run(root);
    expect(result.status).toBe(1);
    const lines = result.stderr.trim().split('\n').slice(1).map((l) => l.trim());
    expect(lines).toEqual([
      "packages/bad/src/a.ts:1: '../../good/src/index' leaves packages/bad/; import other packages by name, e.g. 'twx-kit'",
      "packages/bad/src/a.ts:4: 'packages/good/src/util/helper' starts with packages/; import other packages by name, e.g. 'twx-kit'",
      "packages/bad/src/a.ts:5: '../../good/src/index' leaves packages/bad/; import other packages by name, e.g. 'twx-kit'",
      "packages/bad/src/a.ts:6: '../../../outside.js' leaves packages/bad/; import other packages by name, e.g. 'twx-kit'",
    ]);
  });

  it('passes a package that imports others by name only', () => {
    rmSync(path.join(root, 'packages', 'bad'), { recursive: true });
    const result = run(root);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('check-package-boundaries: OK (1 package(s), 3 files)');
    expect(result.status).toBe(0);
  });

  it('passes this repository', () => {
    const result = run(path.join(__dirname, '..', '..'));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
