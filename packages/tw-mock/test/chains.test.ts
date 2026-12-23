// Chain cases, impact warnings, the call step and scaffold --add-missing end
// to end, on the synthetic export's "Data Flow Order" service (twx-kit's
// syntheticTwxBytes({ dataFlow })): init → scaffold → test, then the export
// with a changed writer → test. 'changed' (Compute Total multiplies by 1.25,
// not 1.2): the writer's case breaks, the chain cases (shape snapshots) and
// the readers' own cases stay green, and the impact warning names them.
// 'text' (the same value as text): the chains break too. All in a
// temporary folder.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import JSZip from 'jszip';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { kebabName, loadTwx, parseScenarioYaml, planScaffold, runCli, runScenario, type TwMockApp } from '../src/index';
import { appendCases, insertTwx } from '../src/scaffold';

let base: Uint8Array;
let changed: Uint8Array;
let app: TwMockApp;
let dir: string;

beforeAll(async () => {
  base = await syntheticTwxBytes({ scripting: true, dataFlow: true });
  changed = await syntheticTwxBytes({ scripting: true, dataFlow: 'changed' });
  app = await loadTwx(base);
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-chains-'));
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

async function project(bytes: Uint8Array): Promise<void> {
  expect((await run('init')).code).toBe(0);
  writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), bytes);
}

const testFile = () => path.join(dir, 'tests', 'data-flow-order.tw.yaml');
const read = (file: string) => readFileSync(file, 'utf8');

/** The export with every "from" in its XML replaced by "to" (a rename in Process Designer). */
async function renamed(bytes: Uint8Array, from: string, to: string): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || !name.endsWith('.xml')) continue;
    const text = await entry.async('string');
    if (text.includes(from)) zip.file(name, text.split(from).join(to));
  }
  return zip.generateAsync({ type: 'uint8array' });
}

/** The status mark and name of each case of one file in `tw-mock test` output. */
function marks(out: string, file: string): string[] {
  const block = out.split('\n\n').find((b) => b.startsWith(file)) ?? '';
  return block
    .split('\n')
    .filter((l) => /^ {2}[✓✗○!] /.test(l))
    .map((l) => l.trim().replace(/ \((snapshot[^)]*)\)$/, ''));
}

describe('scaffold writes chain cases', () => {
  it('one per reader, the steps on the shortest way through the writer, gateways solved; no expect', () => {
    const plan = planScaffold(app, { services: ['Data Flow Order'], date: false });
    const [file] = plan.files;
    expect([file.file, file.cases, file.chains, file.chainsCommented, file.chainsNotWritten]).toEqual(['data-flow-order.tw.yaml', 12, 3, 0, 0]);
    expect(file.content).toContain('  # chain cases: run several steps together so a change in one step shows up in the steps that read its output\n');
    expect(file.content).toContain(
      [
        '  - name: "chain: Apply Discount → Book Round (inputs)"',
        '    # "Apply Discount" writes tw.local.finalTotal; "Book Round" passes it on (input "amount")',
        '    # also written by "Full Price" on another way (not in this chain)',
        '    # steps: the shortest way from the start through the writer to the reader; no expect: the snapshot holds what the reader made of it',
        '    # compares the shape of the result (types, missing fields, nulls); write snapshot: values to compare exact values',
        '    # scaffold chose these values so that the chain takes this way (checked); replace them with values of your own',
        '    local:',
        '      customerType: member',
        '    steps:',
        '      - script: Compute Total',
        '      - gateway: Has Total?',
        '      - script: Log Order',
        '      - script: Check Customer',
        '      - gateway: Member?',
        '      - script: Apply Discount',
        '      - call: Book Round',
        '',
      ].join('\n'),
    );
    expect(file.content).toContain('  - name: "chain: Compute Total → Apply Discount"\n');
    expect(file.content).toContain('  - name: "chain: Compute Total → Full Price"\n');
    // Every file reads back; the header says what placeholder values do.
    expect(() => parseScenarioYaml(file.content, file.file)).not.toThrow();
    expect(file.content).toContain('# Replace placeholder values (0, "") with realistic ones: snapshots only catch changes on the paths these values take.\n');
  });

  it('--max-chains limits them per object (the most-read first) and says how many were left out', async () => {
    const plan = planScaffold(app, { services: ['Data Flow Order'], date: false, maxChains: 1 });
    expect([plan.files[0].chains, plan.files[0].chainsNotWritten]).toEqual([1, 2]);
    await project(base);
    const { code, out } = await run('scaffold', '--service', 'Data Flow Order', '--max-chains', '1', '--dry-run');
    expect(code).toBe(0);
    expect(out).toContain('2 chains not written; raise with --max-chains.');
    expect((await run('scaffold', '--max-chains', 'x')).code).toBe(2);
  });

  it('is deterministic: the same export gives the same file', () => {
    const a = planScaffold(app, { date: false }).files.map((f) => f.content);
    const b = planScaffold(app, { date: false }).files.map((f) => f.content);
    expect(a).toEqual(b);
  });
});

describe('export → scaffold → test → changed writer → test', () => {
  it('a new value: the writer breaks, the chains (shape) stay green, the impact warning names each reader on a line of its own', async () => {
    await project(base);
    expect((await run('scaffold')).code).toBe(0);
    const first = await run('test');
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    expect(first.out).toContain('Placeholders: ');
    // Chains keep the shape: types, nulls, the call's inputs; single steps the values.
    const snap = read(path.join(dir, 'tests', '__snapshots__', 'data-flow-order.snap.yaml'));
    expect(snap).toContain(['  "chain: Apply Discount → Book Round (inputs)":', '    kind: shape', '    local:', '      amount: number', '      bookingId: undefined'].join('\n'));
    // The way through the gateways is kept as it is: another way would be a change of structure.
    expect(snap).toMatch(/ {2}"chain: Apply Discount → Book Round \(inputs\)":\n(?: {4}.*\n)* {4}path:\n {6}- Log Order\n {6}- Apply Discount\n/);
    expect(snap).toMatch(/calls:\n\s+Book Round:\n\s+- amount: number\n\s+mode: text\n\s+note: "null"\n/);
    expect(snap).toMatch(/ {2}Compute Total:\n {4}local:\n(?: {6}.*\n)* {6}total: 120\n/);

    writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), changed);
    const second = await run('test', '--report', 'reports/r.html');
    expect(second.err).toBe('');
    expect(second.code).toBe(1);
    expect(marks(second.out, 'tests/data-flow-order.tw.yaml')).toEqual([
      '✗ Compute Total',
      '✓ Has Total? → Log Order',
      '✓ Has Total? → Unpriced',
      '✓ Log Order',
      '✓ Check Customer',
      '✓ Member? → Apply Discount',
      '✓ Member? → Full Price',
      '✓ Apply Discount',
      '✓ Full Price',
      '✓ chain: Compute Total → Apply Discount',
      '✓ chain: Compute Total → Full Price',
      '✓ chain: Apply Discount → Book Round (inputs)',
    ]);
    expect(second.out).toMatch(
      new RegExp(
        [
          '    impact: tw\\.local\\.total \\(written by Compute Total\\) is also read by:',
          '      - Has Total\\? \\(gateway, no case\\), runs with it in "Has Total\\? → Log Order"',
          '      - Apply Discount \\(tests/data-flow-order\\.tw\\.yaml:\\d+\\), runs with it in "chain: Compute Total → Apply Discount"',
          '      - Full Price \\(tests/data-flow-order\\.tw\\.yaml:\\d+\\), runs with it in "chain: Compute Total → Full Price"',
          '      Their cases run with their own fixed input; check them, or add a chain case\\.',
        ].join('\n'),
      ),
    );
    expect(second.out).toContain('Impact: 1 changed result is read by 3 other steps (see above).');

    // The results file and the report carry the impact, the report in the same words.
    const results = JSON.parse(read(path.join(dir, '.tw-mock', 'tw-mock-results.json')));
    expect(results.summary.impact).toEqual({ cases: 1, steps: 3 });
    const computeTotal = results.files.find((f: { file: string }) => f.file === 'tests/data-flow-order.tw.yaml').cases.find((c: { name: string }) => c.name === 'Compute Total');
    expect(computeTotal.impact[0]).toMatchObject({ path: 'tw.local.total', writer: { kind: 'script', node: { name: 'Compute Total' } } });
    expect(computeTotal.impact[0].readers.map((r: { node: { name: string } }) => r.node.name)).toEqual(['Has Total?', 'Apply Discount', 'Full Price']);
    const html = read(path.join(dir, 'reports', 'r.html'));
    const section = /<section id="impact">[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(section).toContain('<h2>Impact</h2>');
    expect(section).toContain('<li>tw.local.total (written by Compute Total) is also read by:<ul><li>Has Total? (gateway, no case), runs with it in "Has Total? → Log Order"</li>');
    expect(section).toContain('Their cases run with their own fixed input; check them, or add a chain case.');

    // Accepting the change keeps the warning, then the next run is green and quiet.
    const update = await run('test', '--update-snapshots');
    expect(update.code).toBe(0);
    expect(update.out).toContain('Impact: 1 changed result is read by 3 other steps (see above).');
    const third = await run('test');
    expect(third.code).toBe(0);
    expect(third.out).not.toContain('impact:');
  });

  it('text written into a Decimal variable: converted as on BAW ("120" becomes 120), so no chain breaks', async () => {
    await project(base);
    await run('scaffold', '--service', 'Data Flow Order');
    expect((await run('test')).code).toBe(0);
    // Compute Total now writes String(amount * 1.2) into tw.local.total, a Decimal: BAW converts the text (golden num-decimal-assign-text).
    writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), await syntheticTwxBytes({ scripting: true, dataFlow: 'text' }));
    const { code, out } = await run('test');
    expect(code).toBe(0);
    expect(marks(out, 'tests/data-flow-order.tw.yaml').filter((m) => m.startsWith('✗'))).toEqual([]);
    expect(out).not.toContain('is now text');
  });

  it('a chain with snapshot: values compares the values, the call in words; a snapshot of the other kind asks for an update', async () => {
    await project(base);
    await run('scaffold', '--service', 'Data Flow Order');
    writeFileSync(testFile(), read(testFile()).replace('      - call: Book Round\n', '      - call: Book Round\n    snapshot: values\n'));
    expect((await run('test')).code).toBe(0);
    writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), changed);
    const values = await run('test', '--filter', 'Book Round');
    expect(values.code).toBe(1);
    expect(values.out).toContain('    Book Round received amount 112.5 (was 108).\n');
    expect(values.out).not.toContain('[0]');
    const verbose = await run('test', '--filter', 'Book Round', '--verbose');
    expect(verbose.out).toContain('    Book Round received amount 112.5 (was 108).\n      at calls of "Book Round"[0].amount\n');
    // Back to shape: the stored values snapshot is of the other kind.
    writeFileSync(testFile(), read(testFile()).replace('    snapshot: values\n', ''));
    const other = await run('test', '--filter', 'Book Round');
    expect(other.code).toBe(1);
    expect(other.out).toContain('    snapshot kind changed (the stored one compares values, the case shape); run tw-mock test --update-snapshots --filter "chain: Apply Discount → Book Round (inputs)"\n');
    expect((await run('test', '--update-snapshots', '--filter', 'Book Round')).code).toBe(0);
    expect((await run('test')).code).toBe(1); // Compute Total still has the old value
    expect((await run('test', '--filter', 'Book Round')).code).toBe(0);
    // A wrong kind is a mistake in the file.
    writeFileSync(testFile(), read(testFile()).replace('      - call: Book Round\n', '      - call: Book Round\n    snapshot: exact\n'));
    const bad = await run('test');
    expect(bad.code).toBe(2);
    expect(bad.out).toContain('snapshot is shape (types, missing fields, nulls) or values (exact values).');
  });

  it('a case that ran with values of its own is no placeholder case', async () => {
    await project(base);
    await run('scaffold', '--service', 'Data Flow Order');
    const before = await run('test');
    const count = (out: string) => Number(/^Placeholders: (\d+) cases/m.exec(out)?.[1] ?? 0);
    expect(count(before.out)).toBe(12);
    writeFileSync(testFile(), read(testFile()).replace('    script: Compute Total\n', '    script: Compute Total\n    local:\n      amount: 250\n'));
    const after = await run('test', '--update-snapshots');
    expect(count(after.out)).toBe(11);
    // Without the scaffold file next to the snapshots, nothing counts as placeholder.
    rmSync(path.join(dir, 'tests', '__snapshots__', 'data-flow-order.scaffold.yaml'));
    expect((await run('test')).out).not.toContain('Placeholders:');
  });
});

describe('the call step', () => {
  it('evaluates the input mappings in the caller context; does not run the callee; returns sets the outputs', async () => {
    const result = await runScenario(app, {
      service: 'Data Flow Order',
      cases: [
        { name: 'inputs', local: { finalTotal: 42 }, call: 'Book Round', returns: { roundId: 'R-1' }, expect: { calls: { 'Book Round': { count: 1, inputs: { amount: 42, mode: 'express', note: null } } }, local: { bookingId: 'R-1' } } },
        { name: 'wrong', local: { finalTotal: 42 }, call: 'Book Round', expect: { calls: { 'Book Round': { inputs: { amount: 43 } } } } },
        { name: 'unknown output', call: 'Book Round', returns: { nope: 1 } },
      ],
    });
    expect(result.cases.map((c) => [c.name, c.status])).toEqual([
      ['inputs', 'passed'],
      ['wrong', 'failed'],
      ['unknown output', 'passed'],
    ]);
    expect(result.cases[1].failures[0]).toContain('No call of "Book Round" had inputs matching {"amount":43}');
    expect(result.cases[2].warnings.join('\n')).toContain('nope');
    expect(result.cases[0].calls).toEqual([{ service: 'Book Round', inputs: { amount: 42, mode: 'express', note: null } }]);
  });

  it('reads call: and returns: from YAML', async () => {
    await project(base);
    writeFileSync(
      testFile(),
      [
        'service: Data Flow Order',
        'cases:',
        '  - name: book',
        '    local: { finalTotal: 7 }',
        '    call: Book Round',
        '    returns: { roundId: R-7 }',
        '    expect:',
        '      local: { bookingId: R-7 }',
        '      calls: { Book Round: { inputs: { amount: 7 } } }',
        '',
      ].join('\n'),
    );
    const { code, out } = await run('test');
    expect(out).toContain('  ✓ book\n');
    expect(code).toBe(0);
    writeFileSync(testFile(), read(testFile()).replace('    returns: { roundId: R-7 }', '    returns: R-7'));
    const bad = await run('test');
    expect(bad.code).toBe(2);
    expect(bad.out + bad.err).toContain('returns');
  });
});

describe('scaffold --add-missing', () => {
  it('appends what a file lacks, keeps every line of it, reports cases whose step is gone; --dry-run writes nothing', async () => {
    await project(base);
    expect((await run('scaffold', '--service', 'Data Flow Order', '--no-header-date')).code).toBe(0);
    // A hand edit: a comment, an expect, and one case less (as if its script were new).
    const original = read(testFile());
    const logCase = / {2}- name: Log Order\n(?: {4}.*\n)+/.exec(original)?.[0] as string;
    expect(logCase).toBeDefined();
    const edited = original
      .replace(logCase, '')
      .replace('  - name: Compute Total\n', '  # my own note: keep this\n  - name: Compute Total\n')
      .replace('    script: Compute Total\n', '    script: Compute Total\n    expect:\n      local: { total: 120 }\n');
    writeFileSync(testFile(), edited);

    const up = await run('scaffold', '--service', 'Data Flow Order', '--add-missing');
    expect(up.code).toBe(0);
    expect(up.out).toContain('  added to tests/data-flow-order.tw.yaml: 1 case\n');
    expect(up.out).toContain('    + "Log Order" (script)\n');
    const after = read(testFile());
    expect(after.startsWith(edited)).toBe(true);
    expect(after.slice(edited.length)).toMatch(/^ {2}# added by scaffold on \d{4}-\d{2}-\d{2}\n {2}- name: Log Order\n/);
    expect(() => parseScenarioYaml(after, 'x.tw.yaml')).not.toThrow();

    // Again: up to date, the file not touched.
    const again = await run('scaffold', '--service', 'Data Flow Order', '--add-missing');
    expect(again.out).toContain('  up to date tests/data-flow-order.tw.yaml\n');
    expect(read(testFile())).toBe(after);

    // Log Order renamed in the export: its case is reported (with the rename), and the renamed step gets a case.
    writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), await renamed(base, 'Log Order', 'Write Log'));
    const dry = await run('scaffold', '--service', 'Data Flow Order', '--add-missing', '--dry-run');
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('"Write Log" (script)');
    expect(dry.out).toMatch(/case "Log Order" refers to a step that no longer exists \("Log Order"\); its id [^ ]+ is now "Write Log": renamed\? write script: Write Log/);
    expect(read(testFile())).toBe(after);
    const dryAgain = await run('scaffold', '--service', 'Data Flow Order', '--add-missing', '--dry-run');
    expect(dryAgain.out).toBe(dry.out);
    // The stale case stays.
    const wet = await run('scaffold', '--service', 'Data Flow Order', '--add-missing');
    expect(wet.code).toBe(0);
    expect(read(testFile())).toContain('  - name: Log Order\n');
    expect(read(testFile())).toContain('  - name: Write Log\n');
    expect(read(testFile()).startsWith(after)).toBe(true);
  });

  it('writes a new file for an object no file names; --force with --add-missing is a usage error', async () => {
    await project(await syntheticTwxBytes({ scripting: true }));
    expect((await run('scaffold')).code).toBe(0);
    const before = readdirSync(path.join(dir, 'tests')).sort();
    expect(before).not.toContain('data-flow-order.tw.yaml');
    const price = read(path.join(dir, 'tests', 'price-order.tw.yaml'));
    writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), base);
    const { code, out } = await run('scaffold', '--add-missing');
    expect(code).toBe(0);
    expect(out).toContain('  wrote tests/data-flow-order.tw.yaml (');
    expect(read(path.join(dir, 'tests', 'price-order.tw.yaml'))).toBe(price);
    expect((await run('scaffold', '--add-missing', '--force')).code).toBe(2);
  });

  it('adds twx: to a file without it (the one export that holds its object), keeping the rest; then up to date', async () => {
    await project(base);
    expect((await run('scaffold', '--service', 'Data Flow Order', '--no-header-date')).code).toBe(0);
    const written = read(testFile());
    expect(written).toContain('twx: ../exports/OrderApp.twx\n');
    // As an earlier scaffold wrote it: no twx: line.
    const old = written.replace('twx: ../exports/OrderApp.twx\n', '');
    writeFileSync(testFile(), old);
    const up = await run('scaffold', '--service', 'Data Flow Order', '--add-missing');
    expect(up.code).toBe(0);
    expect(up.out).toContain('  added twx: ../exports/OrderApp.twx to tests/data-flow-order.tw.yaml (the one export that holds its service)\n');
    expect(up.out).not.toContain('up to date tests/data-flow-order.tw.yaml');
    const after = read(testFile());
    expect(after).toMatch(/\n# twx: added by scaffold --add-missing on \d{4}-\d{2}-\d{2}: [^\n]+\ntwx: \.\.\/exports\/OrderApp\.twx\nservice:\n/);
    expect(after.replace(/# twx: added[^\n]*\ntwx: [^\n]*\n/, '')).toBe(old);
    expect(parseScenarioYaml(after, 'x.tw.yaml').twx).toBe('../exports/OrderApp.twx');
    expect((await run('test')).code).toBe(0);
    const again = await run('scaffold', '--service', 'Data Flow Order', '--add-missing');
    expect(again.out).toContain('  up to date tests/data-flow-order.tw.yaml\n');
    expect(read(testFile())).toBe(after);
  });

  it('insertTwx puts the line before service: or process:, never twice', () => {
    expect(insertTwx('# head\nservice:\n  name: X\ncases: []\n', 'a.twx')).toBe('# head\n# twx: added by scaffold --add-missing: the export this file runs on, so a second export in the folder does not leave it without one.\ntwx: a.twx\nservice:\n  name: X\ncases: []\n');
    expect(insertTwx('twx: b.twx\nprocess: X\n', 'a.twx')).toBe('twx: b.twx\nprocess: X\n');
    expect(insertTwx('cases: []\n', 'a.twx')).toBe('cases: []\n');
    expect(insertTwx('process: X\r\ncases: []\r\n', 'a.twx').split('\r\n').slice(1)).toEqual(['twx: a.twx', 'process: X', 'cases: []', '']);
  });

  it('appendCases keeps the text and puts the cases at the end of the list', () => {
    const text = 'service: X\ncases:\n  - name: a\n    script: A\n# trailing comment\n';
    expect(appendCases(text, ['  - name: b', '    script: B']).text).toBe('service: X\ncases:\n  - name: a\n    script: A\n# trailing comment\n  - name: b\n    script: B\n');
    expect(appendCases('service: X\ncases: []\n', ['  - name: b', '    script: B']).text).toBe('service: X\ncases:\n  - name: b\n    script: B\n');
  });
});

describe('file names', () => {
  it('kebab-case splits camelCase and acronyms; a file an earlier scaffold named keeps its name', async () => {
    expect(kebabName('TestServiceFlow')).toBe('test-service-flow');
    expect(kebabName('HTTPClient')).toBe('http-client');
    expect(kebabName('getHTTPResponse2Fast')).toBe('get-http-response2-fast');
    expect(kebabName('Data Flow Order')).toBe('data-flow-order');
    expect(kebabName('TestServiceFlow', { camelCase: false })).toBe('testserviceflow');
    await project(await renamed(base, 'Data Flow Order', 'DataFlowOrder'));
    // A file named as scaffold named it before camelCase was split.
    writeFileSync(path.join(dir, 'tests', 'datafloworder.tw.yaml'), '# mine\n');
    const { out } = await run('scaffold', '--service', 'DataFlowOrder');
    expect(out).toContain('  kept tests/datafloworder.tw.yaml (exists;');
    expect(readdirSync(path.join(dir, 'tests')).filter((f) => f.endsWith('.tw.yaml'))).toEqual(['datafloworder.tw.yaml']);
    rmSync(path.join(dir, 'tests', 'datafloworder.tw.yaml'));
    expect((await run('scaffold', '--service', 'DataFlowOrder')).out).toContain('  wrote tests/data-flow-order.tw.yaml (');
  });
});
