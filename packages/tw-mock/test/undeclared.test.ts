// A tw.local name a script reads that its object does not declare: on BAW
// 23.0.2 it stops the script (UndeclaredVariableRuntimeException, measured).
// tw-mock check reports it (undeclared-local), scaffold never gives it as an
// input (a comment says so, and the case stops as on BAW), and a test that
// gives it on purpose runs with a warning shown without --verbose.
// The export: the synthetic one with the condition of "Any Lines?" in BPD
// "Dispatch Order" misspelt (tw.local.lnes for tw.local.lines).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import JSZip from 'jszip';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkScripts, undeclaredFindings, type MappingEntry } from '../src/check';
import { runCli } from '../src/index';

let bytes: Uint8Array;
let dir: string;

beforeAll(async () => {
  const zip = await JSZip.loadAsync(await syntheticTwxBytes({ scripting: true, scenarios: true }));
  let changed = 0;
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || !name.endsWith('.xml')) continue;
    const text = await entry.async('string');
    if (text.includes('tw.local.lines != null')) {
      zip.file(name, text.split('tw.local.lines != null').join('tw.local.lnes != null'));
      changed++;
    }
  }
  expect(changed).toBe(1);
  bytes = await zip.generateAsync({ type: 'uint8array' });
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-undeclared-'));
  mkdirSync(path.join(dir, 'exports'));
  writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), bytes);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCli(argv, { stdout: (t) => (out += t), stderr: (t) => (err += t) }, { cwd: dir });
  return { code, out, err };
}

const MESSAGE = 'tw.local.lnes is read but not declared in process "Dispatch Order": on BAW this stops the script (UndeclaredVariableRuntimeException) [undeclared-local]';

describe('undeclared-local', () => {
  it('tw-mock check reports it where it is read, in the one-line summary and the list (exit 1)', async () => {
    const r = await run('check', 'exports/OrderApp.twx');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`  process "Dispatch Order"\\n    flow "[^"]+" \\(flowCondition\\)\\n      1:1    ${MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`));
    // One more problem than the export without the misspelling has (5 in 3 scripts).
    expect(r.out).toMatch(/OrderApp\.twx: 6 problems in 4 of \d+ scripts\n/);
    // --lint only: the same; --es5 only: not this rule.
    expect((await run('check', 'exports/OrderApp.twx', '--lint')).out).toContain(MESSAGE);
    expect((await run('check', 'exports/OrderApp.twx', '--es5')).out).not.toContain('undeclared-local');
  });

  it('every name once per script, read or written; a declared name or a computed one is not a finding', () => {
    const declared = new Set(['a', 'order']);
    const found = undeclaredFindings('tw.local.a = tw.local.b + tw.local.b; tw.local.order.total = 1; tw.local.c = 2; tw.local[x] = 3;', 'server', declared, 'service "S"');
    expect(found.map((f) => [f.line, f.column, f.message])).toEqual([
      [1, 14, 'tw.local.b is read but not declared in service "S": on BAW this stops the script (UndeclaredVariableRuntimeException)'],
      [1, 65, 'tw.local.c is written but not declared in service "S": on BAW this stops the script (UndeclaredVariableRuntimeException)'],
    ]);
  });

  it("a call's input and output mappings are checked too, and not counted as scripts", () => {
    const entry: MappingEntry = {
      scope: 'app',
      objectKind: 'service',
      objectName: 'S',
      objectId: '1.s',
      holder: 'Call Rate',
      holderId: 'n1',
      holderKind: 'node',
      kind: 'mapping',
      clientSide: false,
      text: '',
      parts: [
        { text: 'tw.local.amont * 2', checkKind: 'flowCondition', label: '[1] input' },
        { text: 'tw.local.rate = null;', checkKind: 'server', label: '[1] output' },
      ],
      mappingOnly: true,
    };
    const r = checkScripts([entry], { es5: true, lint: true }, [], () => new Set(['amount']));
    expect(r.checked).toBe(0);
    expect(r.problems.map((p) => [p.part, p.feature, p.message.split(' ')[0]])).toEqual([
      ['[1] input', 'undeclared-local', 'tw.local.amont'],
      ['[1] output', 'undeclared-local', 'tw.local.rate'],
    ]);
    // Without the names (an object whose variables twx-kit does not read): not checked.
    expect(checkScripts([entry], { es5: true, lint: true }, [], () => undefined).problems).toEqual([]);
  });

  it('scaffold never gives the name: a comment says so, and the cases that read it run and stop as on BAW', async () => {
    expect((await run('init')).code).toBe(0);
    expect((await run('scaffold', '--process', 'Dispatch Order', '--no-header-date')).code).toBe(0);
    const file = readFileSync(path.join(dir, 'tests', 'dispatch-order.tw.yaml'), 'utf8');
    expect(file).toContain('    # tw.local.lnes is read here but not declared in process "Dispatch Order": on BAW this stops the script (UndeclaredVariableRuntimeException)\n');
    expect(file).not.toMatch(/^\s+lnes:/m);
    expect(file).toContain('  - name: Any Lines? → Small Van\n');
    expect(file).not.toContain('# - name: Any Lines? → Small Van');
    expect(file).not.toMatch(/Any Lines\? → Small Van\n(?: {4}#.*\n)* {4}skip:/);
    const r = await run('test');
    expect(r.code).toBe(1);
    expect(r.out).toContain('  ✗ Any Lines? → Small Van\n');
    expect(r.out).toContain('fatal on BAW: com.lombardisoftware.server.core.UndeclaredVariableRuntimeException: Undeclared local variable, input or output parameter lnes found in process "Dispatch Order".');
  });

  it('a test that gives the name on purpose runs, with a warning shown without --verbose', async () => {
    mkdirSync(path.join(dir, 'tests'));
    writeFileSync(
      path.join(dir, 'tests', 'lines.tw.yaml'),
      ['process: Dispatch Order', 'cases:', '  - name: lines given', '    local: { lnes: [1] }', '    gateway: Any Lines?', '    expect: { path: Small Van }', ''].join('\n'),
    );
    const r = await run('test');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      '  ✓ lines given\n    warning: process "Dispatch Order": tw.local.lnes is given but not declared in process "Dispatch Order"; on BAW this would stop the script (UndeclaredVariableRuntimeException): a script that reads it here runs only because the test gives it.\n',
    );
  });
});
