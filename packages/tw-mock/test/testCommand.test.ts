// `tw-mock test` end to end in a temporary project: the synthetic export
// (scripting and scenarios) written as a .twx, YAML test files next to it,
// the command line run as a user runs it.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESULTS_SCHEMA, runCli } from '../src/index';
import { VERSION } from '../src/version';

let twxBytes: Uint8Array;
let dir: string;

beforeAll(async () => {
  twxBytes = await syntheticTwxBytes({ scripting: true, scenarios: true });
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-test-'));
  mkdirSync(path.join(dir, 'exports'));
  mkdirSync(path.join(dir, 'tests'));
  writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), twxBytes);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCli(['test', ...argv], { stdout: (t) => (out += t), stderr: (t) => (err += t) }, { cwd: dir });
  return { code, out, err };
}

const write = (file: string, ...lines: string[]) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`);
};
const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');

const PRICE = [
  'service: Price Order',
  'defaults:',
  '  environment: test',
  'cases:',
  '  - name: normal order gets surcharge',
  '    local: { amount: 100 }',
  '    script: Compute Total',
  '    expect:',
  '      local: { total: 120 }',
  '  - name: each amount',
  '    each: { amount: [1, 10] }',
  '    script: Compute Total',
  '    expect: { local: { total: { $gt: 0 } } }',
];

const QUOTE = [
  'twx: ../exports/OrderApp.twx',
  'service: Quote Order',
  'defaults:',
  '  clock: 2026-01-15T09:00:00Z',
  '  services:',
  '    Get Customer: { returns: { customer: { name: Alice } } }',
  'cases:',
  '  - name: negative amount throws',
  '    local: { amount: -1 }',
  '    script: Validate',
  '    expect:',
  '      throws: { code: INVALID_AMOUNT }',
  '  - name: full quote',
  '    local: { amount: 2000, customerId: c1 }',
  '    steps:',
  '      - script: Validate',
  '      - script: Look Up Customer',
  '      - script: Compute Quote',
  '      - gateway: Large?',
  '    expect:',
  '      local: { customerName: Alice, total: 2400, quotedAt: "2026-01-15T09:00:00.000Z" }',
  '      path: Review',
  '      calls: { Get Customer: { count: 1 } }',
];

const FAILING = [
  'service: Price Order',
  'cases:',
  '  - name: zero amount is unpriced',
  '    local: { amount: 1 }',
  '    steps:',
  '      - script: Compute Total',
  '      - gateway: Has Total?',
  '    expect:',
  '      path: Unpriced',
  '  - name: normal order gets surcharge',
  '    local: { amount: 100 }',
  '    script: Compute Total',
  '    expect:',
  '      local: { total: 125 }',
];

describe('tw-mock test', () => {
  it('finds tests/**/*.tw.yaml, opens the one export in exports/ and passes: exit 0', async () => {
    write('tests/price-order.tw.yaml', ...PRICE);
    write('tests/sub/quote.tw.yaml', ...QUOTE.map((l) => l.replace('../exports', '../../exports')));
    const { code, out, err } = await run();
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('tests/price-order.tw.yaml (service "Price Order")\n  note: signature not readable, undeclared-name check off (variables not readable)\n  ✓ normal order gets surcharge\n  ✓ each amount (amount: 1)\n  ✓ each amount (amount: 10)\n');
    expect(out).toContain('tests/sub/quote.tw.yaml (service "Quote Order")\n  ✓ negative amount throws\n  ✓ full quote\n');
    expect(out).toContain('Cases: 5 passed, 5 total');
    // The results file, by default.
    const results = JSON.parse(read('.tw-mock/tw-mock-results.json'));
    expect(results.schema).toBe(RESULTS_SCHEMA);
  });

  it('shows a warning about behaviour not measured on BAW without --verbose, and passes', async () => {
    write(
      'tests/lookup.tw.yaml',
      'service: Quote Order',
      'defaults:',
      '  services:',
      '    Get Customer: { returns: { customer: { name: true } } }',
      'cases:',
      '  - name: lookup',
      '    local: { amount: 5, customerId: c1 }',
      '    script: Look Up Customer',
    );
    const { code, out } = await run();
    expect(code).toBe(0);
    expect(out).toContain(
      '  ✓ lookup (snapshot written)\n    warning: tw.local.customerName: A script assigned java.lang.Boolean "true" to a value of type String: what BAW does with it is not measured; tw-mock converts it to "true" (assumed, lenient).',
    );
    expect(out).not.toContain('signature not readable');
  });

  it('explains each failure in sentences, without a stack trace: exit 1', async () => {
    write('tests/failing.tw.yaml', ...FAILING);
    const { code, out } = await run();
    expect(code).toBe(1);
    expect(out).toContain(
      [
        '  ✗ zero amount is unpriced',
        '    Has Total? went to "Priced", expected "Unpriced". (tests/failing.tw.yaml:9:7)',
        '      tested: tw.local.total > 0 → true',
        '      "Unpriced" is the default flow: adjust local so that no condition holds',
        '  ✗ normal order gets surcharge',
        '    tw.local.total is 120, expected 125. (tests/failing.tw.yaml:14:16)',
      ].join('\n'),
    );
    expect(out).toContain('Cases: 2 failed, 0 passed, 2 total');
    expect(out).not.toMatch(/\bat .*\.(ts|js|cjs):\d+/);
  });

  it('quotes the line of a script that failed on the terminal, never in --json or the results file', async () => {
    write('tests/fail.tw.yaml', 'service: Ship Order', 'cases:', '  - name: fails', '    script: Fail', '    expect: { local: {} }');
    const text = await run();
    expect(text.out).toContain('  ✗ fails\n    Script "Fail" of service "Ship Order" failed at line 2: missingHelper is not defined\n      2 | missingHelper(weight);\n');
    const json = await run('--json');
    expect(json.code).toBe(1);
    expect(json.out).not.toContain('missingHelper(weight)');
    expect(read('.tw-mock/tw-mock-results.json')).not.toContain('missingHelper(weight)');
    expect(JSON.parse(json.out).files[0].cases[0].scriptError).toEqual({ object: 'Ship Order', node: 'Fail', kind: 'server', line: 2, message: 'missingHelper is not defined' });
  });

  it('runs the files and folders given, and --filter by case name', async () => {
    write('tests/price-order.tw.yaml', ...PRICE);
    write('other/failing.tw.yaml', ...FAILING);
    expect((await run('tests/price-order.tw.yaml')).code).toBe(0);
    expect((await run('other')).code).toBe(1);
    const filtered = await run('other', '--filter', 'SURCHARGE');
    expect(filtered.out).toContain('Cases: 1 failed, 0 passed, 1 total (1 filtered out)');
  });

  it('--json writes the results document on stdout and nothing else', async () => {
    write('tests/price-order.tw.yaml', ...PRICE);
    write('tests/quote.tw.yaml', ...QUOTE);
    const { code, out } = await run('--json');
    expect(code).toBe(0);
    const doc = JSON.parse(out);
    expect(doc).toMatchObject({ schema: RESULTS_SCHEMA, version: VERSION, summary: { files: 2, fileErrors: 0, cases: 5, passed: 5, failed: 0, errors: 0 } });
    expect(doc.files.map((f: { file: string; twx: string }) => [f.file, f.twx])).toEqual([
      ['tests/price-order.tw.yaml', 'exports/OrderApp.twx'],
      ['tests/quote.tw.yaml', 'exports/OrderApp.twx'],
    ]);
    const full = doc.files[1].cases[1];
    expect(full).toMatchObject({ name: 'full quote', status: 'passed', failures: [], calls: { 'Get Customer': 1 }, thrown: null, scriptError: null });
    expect(full.ran.map((r: { kind: string; node: { id: string }; flow?: { id: string } }) => [r.kind, r.node.id, r.flow?.id ?? null])).toEqual([
      ['script', 'quote:validate', null],
      ['script', 'quote:customer', null],
      ['script', 'quote:compute', null],
      ['gateway', 'quote:large', 'quote:flow:large'],
    ]);
    expect(doc.files[1].cases[0].thrown).toEqual({ code: 'INVALID_AMOUNT', message: 'The amount must not be negative.', node: 'Validate' });
    expect(doc.files[1].object).toEqual({ kind: 'service', name: 'Quote Order', id: '1.00000000-0000-4000-8000-000000000060' });
  });

  it('--junit writes valid JUnit XML; --results another file; --no-results none', async () => {
    write('tests/failing.tw.yaml', ...FAILING);
    write('tests/price-order.tw.yaml', ...PRICE);
    const { code } = await run('--junit', 'reports/junit.xml', '--results', 'reports/results.json');
    expect(code).toBe(1);
    const text = read('reports/junit.xml');
    expect(XMLValidator.validate(text)).toBe(true);
    const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(text);
    expect(xml.testsuites).toMatchObject({ name: 'tw-mock', tests: '5', failures: '2', errors: '0' });
    const failing = xml.testsuites.testsuite[0];
    expect(failing).toMatchObject({ name: 'tests/failing.tw.yaml', tests: '2', failures: '2' });
    expect(failing.testcase[0]).toMatchObject({ name: 'zero amount is unpriced', classname: 'tests.failing', failure: { message: 'Has Total? went to "Priced", expected "Unpriced". (tests/failing.tw.yaml:9:7)', type: 'AssertionError' } });
    expect(JSON.parse(read('reports/results.json')).summary.failed).toBe(2);
    expect(existsSync(path.join(dir, '.tw-mock'))).toBe(false);
    rmSync(path.join(dir, 'reports'), { recursive: true });
    await run('--no-results');
    expect(existsSync(path.join(dir, '.tw-mock'))).toBe(false);
  });

  it('skip: the case does not run, is shown and counted apart, and changes no exit code (also with --ci); JUnit <skipped>, results "skipped"', async () => {
    write(
      'tests/skip.tw.yaml',
      'service: Price Order',
      'cases:',
      '  - name: normal order gets surcharge',
      '    local: { amount: 100 }',
      '    script: Compute Total',
      '    expect: { local: { total: 120 } }',
      '  - name: wrong on purpose',
      '    skip: "uses tw.system.user, not mocked in v1"',
      '    local: { amount: 100 }',
      '    script: Compute Total',
      '    expect: { local: { total: 1 } }',
      '  - name: no snapshot',
      '    skip: fill in local',
      '    script: No Such Script',
    );
    for (const args of [[], ['--ci'], ['--update-snapshots']]) {
      const { code, out } = await run(...args, '--junit', 'reports/junit.xml');
      expect(code).toBe(0);
      expect(out).toContain('  ✓ normal order gets surcharge\n  ○ wrong on purpose — skipped: uses tw.system.user, not mocked in v1\n  ○ no snapshot — skipped: fill in local\n');
      expect(out).toContain('Cases: 1 passed, 2 skipped, 3 total\n');
    }
    expect(existsSync(path.join(dir, 'tests', '__snapshots__'))).toBe(false);
    const text = read('reports/junit.xml');
    expect(XMLValidator.validate(text)).toBe(true);
    const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(text);
    expect(xml.testsuites).toMatchObject({ tests: '3', failures: '0', errors: '0', skipped: '2' });
    expect(xml.testsuites.testsuite).toMatchObject({ skipped: '2' });
    expect(xml.testsuites.testsuite.testcase[1]).toMatchObject({ name: 'wrong on purpose', skipped: { message: 'uses tw.system.user, not mocked in v1' } });
    const results = JSON.parse(read('.tw-mock/tw-mock-results.json'));
    expect(results.summary).toMatchObject({ cases: 3, passed: 1, failed: 0, errors: 0, skipped: 2 });
    expect(results.files[0].cases[1]).toMatchObject({ name: 'wrong on purpose', status: 'skipped', skipReason: 'uses tw.system.user, not mocked in v1' });
    expect(results.files[0].cases[0]).toMatchObject({ status: 'passed', skipReason: null });

    write('tests/skip.tw.yaml', 'service: Price Order', 'cases:', '  - name: a', '    skip: true', '    script: Compute Total');
    const bad = await run();
    expect(bad.code).toBe(2);
    expect(bad.out).toContain('line 4:11: skip (the reason the case does not run) is text (write "true" in quotes).');
  });

  it('exit 2 for a test file that cannot be used, with line, column and the closest key; the other files still run', async () => {
    write('tests/a.tw.yaml', ...PRICE);
    write('tests/b.tw.yaml', 'service: Price Order', 'cases:', '  - name: x', '    script: Compute Total', '    expct: { local: { total: 1 } }');
    const { code, out } = await run();
    expect(code).toBe(2);
    expect(out).toContain('tests/b.tw.yaml\n  ✗ line 5:5: unknown key "expct" in a case — did you mean "expect"?\n');
    expect(out).toContain('  ✓ normal order gets surcharge');
    expect(out).toContain('Files: 1 of 2 could not be used');
  });

  it('exit 2 for a node that does not exist, with its line and the closest names', async () => {
    write('tests/a.tw.yaml', 'service: Price Order', 'cases:', '  - name: x', '    script: Compute Totl', '    expect: { local: { total: 1 } }');
    const { code, out } = await run();
    expect(code).toBe(2);
    expect(out).toContain('  ✗ x (cannot run)\n    line 4:5: Node of service "Price Order" "Compute Totl" not found. Closest names: "Compute Total".');
  });

  it('names an export that is not there, relative to the test file', async () => {
    write('tests/a.tw.yaml', 'twx: ../exports/Missing.twx', ...PRICE);
    const { code, out } = await run();
    expect(code).toBe(2);
    expect(out).toContain('tests/a.tw.yaml\n  ✗ line 1:1: exports/Missing.twx: no such file (twx: is relative to the test file).\n');
  });

  it('a file without twx: and several exports runs on the one export that has its object', async () => {
    writeFileSync(path.join(dir, 'exports', 'Other.twx'), await syntheticTwxBytes({}));
    // Quote Order is only in OrderApp.twx; Price Order is in both.
    write('tests/quote.tw.yaml', 'service: Quote Order', 'cases:', '  - name: negative amount throws', '    local: { amount: -1 }', '    script: Validate', '    expect:', '      throws: { code: INVALID_AMOUNT }');
    write('tests/missing.tw.yaml', 'service: Not There', 'cases:', '  - name: x', '    script: x');
    const { code, out } = await run();
    expect(out).toContain('tests/quote.tw.yaml (service "Quote Order")\n  ✓ negative amount throws\n');
    expect(out).toContain('tests/missing.tw.yaml\n  ✗ 2 exports in exports/ (OrderApp.twx, Other.twx) and none has service "Not There": give twx: <file> in the test file.\n');
    expect(code).toBe(2);
  });

  it('exit 2 without an export, with two exports, without tests; tw-mock.config.json names the folders', async () => {
    write('tests/a.tw.yaml', ...PRICE);
    writeFileSync(path.join(dir, 'exports', 'Second.twx'), twxBytes);
    let r = await run();
    expect(r.code).toBe(2);
    expect(r.out).toContain('2 exports in exports/ have service "Price Order" (OrderApp.twx, Second.twx): give twx: <file> in the test file.');
    rmSync(path.join(dir, 'exports'), { recursive: true });
    r = await run();
    expect(r.out).toContain('no export: give twx: <file> in the test file, or put the .twx in exports/.');

    mkdirSync(path.join(dir, 'twx'));
    writeFileSync(path.join(dir, 'twx', 'App.twx'), twxBytes);
    write('specs/a.tw.yaml', ...PRICE);
    write('tw-mock.config.json', JSON.stringify({ exports: 'twx', tests: 'specs' }));
    r = await run();
    expect(r.code).toBe(0);
    expect(r.out).toContain('specs/a.tw.yaml');

    write('tw-mock.config.json', JSON.stringify({ tests: 'none' }));
    r = await run();
    expect(r).toMatchObject({ code: 2, err: 'tw-mock: no test folder: none/ does not exist (tw-mock init makes it; or give test files).\n' });
  });

  it('refuses --update-snapshots with --ci, and an unknown option', async () => {
    expect((await run('--update-snapshots', '--ci')).code).toBe(2);
    const r = await run('--fast');
    expect(r).toMatchObject({ code: 2 });
    expect(r.err).toContain('tw-mock: unknown option --fast.');
  });
});

describe('snapshots', () => {
  const SNAP = [
    'service: Quote Order',
    'defaults:',
    '  clock: 2026-01-15T09:00:00Z',
    '  services:',
    '    Get Customer: { returns: { customer: { name: Alice } } }',
    'cases:',
    '  - name: big quote',
    '    local: { amount: 2000, customerId: c1 }',
    '    steps: [{ script: Validate }, { script: Look Up Customer }, { script: Compute Quote }, { gateway: Large? }]',
    '  - name: negative',
    '    local: { amount: -1 }',
    '    script: Validate',
    '  - name: with expect',
    '    local: { amount: 1, customerId: c1 }',
    '    script: Compute Quote',
    '    expect: { local: { total: 1.2 } }',
  ];

  it('writes the first snapshot of a case without expect on its own; with --ci writes none and fails', async () => {
    write('tests/quote.tw.yaml', ...SNAP);
    const ci = await run('--ci');
    expect(ci.code).toBe(1);
    expect(ci.out).toContain('  ✗ big quote\n    no expectation and no snapshot: with --ci no snapshot is written. Run tw-mock test to record it and commit the snapshot file (or add an expect to the case).\n');
    expect(existsSync(path.join(dir, 'tests/__snapshots__/quote.snap.yaml'))).toBe(false);
    const first = await run();
    expect(first.code).toBe(0);
    expect(first.out).toContain('  ✓ big quote (snapshot written)\n');
    expect(first.out).toContain('  snapshots: 2 cases written to tests/__snapshots__/quote.snap.yaml');
    expect(first.out).toContain('Snapshots: 2 written\n');
    const second = await run();
    expect(second.out).toContain('  ✓ big quote (snapshot)\n');
    expect(second.out).toContain('Snapshots: 2 matched\n');
    expect((await run('--ci')).code).toBe(0);
  });

  it('reports obsolete snapshots (a case renamed or now with expect); --update-snapshots removes them, --ci warns', async () => {
    write('tests/quote.tw.yaml', ...SNAP);
    await run();
    // "negative" renamed, "big quote" now has expect.
    write('tests/quote.tw.yaml', ...SNAP.map((l) => l.replace('name: negative', 'name: negative amount')).flatMap((l) => (l.includes('steps: [{ script: Validate }') ? [l, '    expect: { path: Review }'] : [l])));
    const renamed = await run();
    expect(renamed.code).toBe(0);
    expect(renamed.out).toContain('  ✓ negative amount (snapshot written)\n');
    expect(renamed.out).toContain('Snapshots: 1 written, 2 obsolete\n  2 obsolete snapshots (a case removed or renamed, or one that now has expect): tw-mock test --update-snapshots removes them; --verbose names them.\n');
    expect(read('tests/__snapshots__/quote.snap.yaml')).toContain('  negative:');
    expect((await run('--verbose')).out).toContain('  obsolete snapshots (no case without expect has these names): "big quote", "negative"\n');
    const json = JSON.parse((await run('--json')).out);
    expect(json.summary.snapshots).toMatchObject({ matched: 1, obsolete: 2, removed: 0 });
    expect(json.files[0].obsoleteSnapshots).toEqual(['big quote', 'negative']);
    const ci = await run('--ci');
    expect(ci.code).toBe(0);
    expect(ci.out).toContain('Warning: 2 obsolete snapshots');
    // --filter accepts one case and removes nothing else.
    await run('--update-snapshots', '--filter', 'negative amount');
    expect(read('tests/__snapshots__/quote.snap.yaml')).toContain('  negative:');
    const cleaned = await run('--update-snapshots');
    expect(cleaned.out).toContain('  snapshots: 2 obsolete removed from tests/__snapshots__/quote.snap.yaml\n');
    expect(cleaned.out).toContain('Snapshots: 2 obsolete removed\n');
    expect(read('tests/__snapshots__/quote.snap.yaml')).not.toMatch(/^ {2}(negative|big quote):$/m);
    expect((await run()).out).not.toContain('obsolete');
  });

  it('--update-snapshots writes sorted, deterministic YAML next to the test; the next run compares; a change is named', async () => {
    write('tests/quote.tw.yaml', ...SNAP);
    const first = await run('--update-snapshots');
    expect(first.code).toBe(0);
    expect(first.out).toContain('  ✓ big quote (snapshot written)');
    expect(first.out).toContain('  snapshots: 2 cases written to tests/__snapshots__/quote.snap.yaml');
    const snap = read('tests/__snapshots__/quote.snap.yaml');
    expect(snap).toBe(
      [
        '# tw-mock snapshots of quote.tw.yaml: what each case without "expect" gave.',
        '# Written by `tw-mock test` (new cases) and `tw-mock test --update-snapshots` (changes) from the inputs of the test file.',
        '# Review changes like code. Never make snapshots from real customer data.',
        'version: 1',
        'cases:',
        '  big quote:',
        '    local:',
        '      amount: 2000',
        '      customerId: c1',
        '      customerName: Alice',
        '      quotedAt: 2026-01-15T09:00:00.000Z',
        '      total: 2400',
        '    path:',
        '      - Review',
        '    calls:',
        '      Get Customer:',
        '        - id: c1',
        '  negative:',
        '    local:',
        '      amount: -1',
        '    throws:',
        '      code: INVALID_AMOUNT',
        '      message: The amount must not be negative.',
        '',
      ].join('\n'),
    );
    // Deterministic: writing again changes nothing.
    await run('--update-snapshots');
    expect(read('tests/__snapshots__/quote.snap.yaml')).toBe(snap);

    const same = await run('--ci');
    expect(same.code).toBe(0);
    expect(same.out).toContain('  ✓ big quote (snapshot)');

    write('tests/quote.tw.yaml', ...SNAP.map((l) => l.replace('amount: 2000', 'amount: 500')));
    const changed = await run();
    expect(changed.code).toBe(1);
    expect(changed.out).toContain(
      [
        '  ✗ big quote',
        '    tw.local.amount changed: 2000 → 500',
        '    tw.local.total changed: 2400 → 600',
        '    path changed: ["Review"] → ["Auto Approve"]',
        '    If this change is intended, run: tw-mock test --update-snapshots --filter "big quote" (or add an expect to the case).',
      ].join('\n'),
    );
    const updated = await run('--update-snapshots');
    expect(updated.code).toBe(0);
    expect(updated.out).toContain('  ✓ big quote (snapshot updated)\n    tw.local.amount changed: 2000 → 500\n');
    expect(read('tests/__snapshots__/quote.snap.yaml')).toContain('      total: 600\n');
  });

  it('drops the snapshot of a case that is gone on a full update, keeps it with --filter', async () => {
    write('tests/quote.tw.yaml', ...SNAP);
    await run('--update-snapshots');
    write('tests/quote.tw.yaml', ...SNAP.slice(0, 9));
    await run('--update-snapshots', '--filter', 'big');
    expect(read('tests/__snapshots__/quote.snap.yaml')).toContain('  negative:');
    const full = await run('--update-snapshots');
    expect(full.out).toContain('1 obsolete removed');
    expect(read('tests/__snapshots__/quote.snap.yaml')).not.toContain('  negative:');
  });
});
