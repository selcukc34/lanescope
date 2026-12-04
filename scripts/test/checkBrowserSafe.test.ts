// scripts/check-browser-safe.mjs on a made-up lanescope-core and twx-kit/core
// in a temporary folder: Node-only imports (node:*, builtins, vscode) and
// Node's globals fail, with the file; a clean tree and this repository pass.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = path.join(__dirname, '..', 'check-browser-safe.mjs');

let root: string;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function run(dir: string) {
  return spawnSync(process.execPath, [SCRIPT, '--root', dir], { encoding: 'utf8' });
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'browser-safe-'));
  write('packages/lanescope-core/src/index.ts', "export { decode } from './clean';\n");
  write(
    'packages/lanescope-core/src/clean.ts',
    // A local named like a Node global and a property of that name are not uses of the global.
    'export const decode = (b: Uint8Array) => { const process = new TextDecoder(); return { text: process.decode(b), Buffer: 1 }.text; };\n',
  );
  write('packages/lanescope-core/src/bad/fs.ts', "import { readFileSync } from 'fs';\nexport const r = readFileSync;\n");
  write('packages/lanescope-core/src/bad/nodePath.ts', "import * as p from 'node:path';\nexport const j = p.join;\n");
  write('packages/lanescope-core/src/bad/vscode.ts', "import * as vscode from 'vscode';\nexport const w = vscode.window;\n");
  write('packages/lanescope-core/src/bad/globals.ts', 'export const env = () => process.env.HOME ?? Buffer.from("x").length;\n');
  write('packages/twx-kit/src/core.ts', 'export const inNode = () => typeof require === "function";\n');
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('check-browser-safe', () => {
  it('fails on Node-only imports and Node globals, naming the file', () => {
    const result = run(root);
    expect(result.status).toBe(1);
    const lines = result.stderr.trim().split('\n').slice(1).map((l) => l.trim()).sort();
    expect(lines).toEqual([
      "packages/lanescope-core/src/bad/fs.ts: imports 'fs' (vscode or Node only; no shims in a browser)",
      'packages/lanescope-core/src/bad/globals.ts: uses Node\'s Buffer, process (use Uint8Array, TextDecoder and standard JavaScript)',
      "packages/lanescope-core/src/bad/nodePath.ts: imports 'node:path' (vscode or Node only; no shims in a browser)",
      "packages/lanescope-core/src/bad/vscode.ts: imports 'vscode' (vscode or Node only; no shims in a browser)",
      "packages/twx-kit/src/core.ts: uses Node's require (use Uint8Array, TextDecoder and standard JavaScript)",
    ]);
  });

  it('passes a tree without Node', () => {
    rmSync(path.join(root, 'packages', 'lanescope-core', 'src', 'bad'), { recursive: true });
    write('packages/twx-kit/src/core.ts', 'export const two = 2;\n');
    const result = run(root);
    expect(result.stderr).toBe('');
    expect(result.stdout).toMatch(/^check-browser-safe: OK \(3 entry file\(s\), 3 module\(s\) bundled; lanescope-core for the browser: [\d.]+ KB minified/);
    expect(result.status).toBe(0);
  });

  it('passes this repository', () => {
    const result = run(path.join(__dirname, '..', '..'));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
