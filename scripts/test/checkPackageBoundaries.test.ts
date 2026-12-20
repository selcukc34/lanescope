// scripts/check-package-boundaries.mjs on two made-up packages in a temporary
// folder: one imports the other through a relative path (a violation), the
// other imports it by name and stays inside its own folder (clean). Then the
// allowed dependencies between lanescope, lanescope-core and twx-kit, and
// tw-mock's, on made-up packages of those names.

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

  it('checks which workspace packages a package may import, and lanescope-core and twx-diff through twx-kit/core only', () => {
    const deps = mkdtempSync(path.join(tmpdir(), 'boundaries-deps-'));
    const put = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(deps, file)), { recursive: true });
      writeFileSync(path.join(deps, file), text);
    };
    try {
      for (const name of ['lanescope', 'lanescope-browser', 'lanescope-core', 'twx-diff', 'twx-kit']) put(`packages/${name}/package.json`, JSON.stringify({ name }));
      put('packages/lanescope/src/a.ts', "import { x } from 'lanescope-core/model';\nimport { y } from 'twx-kit';\nimport { z } from 'twx-kit/archive';\nimport { w } from 'lanescope-browser';\nexport { x, y, z, w };\n");
      put('packages/lanescope-browser/src/p.ts', "import { a } from 'lanescope-core/raw-search';\nimport { b } from 'twx-kit/core';\nimport { c } from 'twx-kit/zip';\nimport { d } from 'lanescope';\nexport { a, b, c, d };\n");
      put('packages/lanescope-browser/test/p.test.ts', "import { syntheticTwx } from 'twx-kit/testing';\nexport { syntheticTwx };\n");
      put('packages/lanescope-core/src/b.ts', "import { a } from 'twx-kit/core';\nimport { b } from 'twx-kit';\nimport { c } from 'twx-kit/text';\nimport { d } from 'lanescope';\nexport { a, b, c, d };\n");
      put('packages/lanescope-core/test/b.test.ts', "import { openTwx } from 'twx-kit';\nimport { syntheticTwx } from 'twx-kit/testing';\nexport { openTwx, syntheticTwx };\n");
      put('packages/twx-diff/src/d.ts', "import { a } from 'twx-kit/core';\nimport { b } from 'twx-kit';\nimport { c } from 'lanescope-core';\nexport { a, b, c };\n");
      put('packages/twx-diff/test/d.test.ts', "import { syntheticTwx } from 'twx-kit/testing';\nexport { syntheticTwx };\n");
      put('packages/twx-kit/src/c.ts', "import { e } from 'lanescope-core';\nimport JSZip from 'jszip';\nexport { e, JSZip };\n");
      const result = spawnSync(process.execPath, [SCRIPT, '--root', deps], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr.trim().split('\n').slice(1).map((l) => l.trim())).toEqual([
        "packages/lanescope/src/a.ts:4: 'lanescope-browser' lanescope may not import lanescope-browser (allowed: lanescope-core, twx-diff, twx-diff-report, twx-kit)",
        "packages/lanescope-browser/src/p.ts:3: 'twx-kit/zip' lanescope-browser/src/ imports twx-kit only through twx-kit/core (twx-kit's Node-free entry)",
        "packages/lanescope-browser/src/p.ts:4: 'lanescope' lanescope-browser may not import lanescope (allowed: lanescope-core, twx-diff, twx-diff-report, twx-kit)",
        "packages/lanescope-core/src/b.ts:2: 'twx-kit' lanescope-core/src/ imports twx-kit only through twx-kit/core (twx-kit's Node-free entry)",
        "packages/lanescope-core/src/b.ts:3: 'twx-kit/text' lanescope-core/src/ imports twx-kit only through twx-kit/core (twx-kit's Node-free entry)",
        "packages/lanescope-core/src/b.ts:4: 'lanescope' lanescope-core may not import lanescope (allowed: twx-kit)",
        "packages/twx-diff/src/d.ts:2: 'twx-kit' twx-diff/src/ imports twx-kit only through twx-kit/core (twx-kit's Node-free entry)",
        "packages/twx-diff/src/d.ts:3: 'lanescope-core' twx-diff may not import lanescope-core (allowed: twx-kit)",
        "packages/twx-kit/src/c.ts:1: 'lanescope-core' twx-kit may not import lanescope-core (allowed: no workspace package)",
      ]);
    } finally {
      rmSync(deps, { recursive: true, force: true });
    }
  });

  it('lets tw-mock import twx-kit through any entry and nothing else, and no package import tw-mock', () => {
    const deps = mkdtempSync(path.join(tmpdir(), 'boundaries-tw-mock-'));
    const put = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(deps, file)), { recursive: true });
      writeFileSync(path.join(deps, file), text);
    };
    try {
      for (const name of ['tw-mock', 'twx-kit', 'twx-diff', 'lanescope-core', 'lanescope']) put(`packages/${name}/package.json`, JSON.stringify({ name }));
      put('packages/tw-mock/src/a.ts', "import { openTwx } from 'twx-kit';\nimport { readBpd } from 'twx-kit/readers';\nimport { diffApps } from 'twx-diff';\nimport { x } from 'lanescope-core';\nexport { openTwx, readBpd, diffApps, x };\n");
      put('packages/tw-mock/test/a.test.ts', "import { syntheticTwx } from 'twx-kit/testing';\nexport { syntheticTwx };\n");
      put('packages/twx-diff/src/b.ts', "import { loadTwx } from 'tw-mock';\nexport { loadTwx };\n");
      put('packages/lanescope/src/c.ts', "import { createTw } from 'tw-mock';\nexport { createTw };\n");
      const result = spawnSync(process.execPath, [SCRIPT, '--root', deps], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr.trim().split('\n').slice(1).map((l) => l.trim())).toEqual([
        "packages/lanescope/src/c.ts:1: 'tw-mock' lanescope may not import tw-mock (allowed: lanescope-core, twx-diff, twx-diff-report, twx-kit)",
        "packages/tw-mock/src/a.ts:3: 'twx-diff' tw-mock may not import twx-diff (allowed: twx-kit)",
        "packages/tw-mock/src/a.ts:4: 'lanescope-core' tw-mock may not import lanescope-core (allowed: twx-kit)",
        "packages/twx-diff/src/b.ts:1: 'tw-mock' twx-diff may not import tw-mock (allowed: twx-kit)",
      ]);
    } finally {
      rmSync(deps, { recursive: true, force: true });
    }
  });
});
