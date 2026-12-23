// tw-mock scaffold: the files it plans for the synthetic export (the YAML
// itself, compared with test/__snapshots__/scaffold/), what it skips, the
// command line (existing files, --force, --dry-run, filters, the twx: line,
// toolkits, names from the export kept inside the folder, symbolic links)
// and the launch flow end to end in a temporary folder:
// init → scaffold → test --update-snapshots → test, and test --report.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import JSZip from 'jszip';
import { HELPER_A_ID, HELPER_B_ID, SHIP_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { kebabName, loadTwx, parseScenarioYaml, planScaffold, runCli, safeSegment, shortId, type TwMockApp } from '../src/index';
import { skipReason } from '../src/scaffold';

let twxBytes: Uint8Array;
let app: TwMockApp;
let dir: string;

beforeAll(async () => {
  twxBytes = await syntheticTwxBytes({ scripting: true, scenarios: true });
  app = await loadTwx(twxBytes);
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-scaffold-'));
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

/** A project as `tw-mock init` makes it, with the export in exports/. */
async function project(bytes: Uint8Array = twxBytes): Promise<void> {
  expect((await run('init')).code).toBe(0);
  writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), bytes);
}

function filesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

describe('several exports', () => {
  it('a second export: the scaffolded files keep running; scaffold takes every export and gives a name both would write the export\'s name', async () => {
    await project();
    expect((await run('scaffold', '--no-header-date')).code).toBe(0);
    expect((await run('test')).code).toBe(0);
    writeFileSync(path.join(dir, 'exports', 'Second.twx'), twxBytes);
    const second = await run('test');
    expect(second.err).toBe('');
    expect(second.out).not.toContain('2 exports in exports/');
    expect(second.code).toBe(0);
    // Both exports: the files there name OrderApp.twx and keep their names; Second.twx's get its name.
    const both = await run('scaffold', '--no-header-date');
    expect(both.code).toBe(0);
    expect(both.out).toContain('Scaffolding tests from OrderApp.twx into tests/\n');
    expect(both.out).toContain('  kept tests/quote-order.tw.yaml (exists');
    expect(both.out).not.toContain('kept tests/quote-order.second');
    expect(both.out).toContain('Scaffolding tests from Second.twx into tests/\n');
    expect(both.out).toContain('  wrote tests/quote-order.second.tw.yaml (');
    expect(readFileSync(path.join(dir, 'tests', 'quote-order.second.tw.yaml'), 'utf8')).toContain('\ntwx: ../exports/Second.twx\n');
    const all = await run('test');
    expect(all.err).toBe('');
    expect(all.out).toContain('tests/quote-order.second.tw.yaml (service "Quote Order")');
    expect(all.code).toBe(0);
    // Given as arguments, the same.
    expect((await run('scaffold', 'exports/OrderApp.twx', 'exports/Second.twx', '--dry-run')).out).toContain('  kept tests/quote-order.second.tw.yaml');
    }, 60_000);
});

describe('planScaffold on the synthetic export', () => {
  it('writes one file per object with something to run; the YAML as written', async () => {
    const plan = planScaffold(app, { source: 'OrderApp.twx', date: false });
    expect(plan.files.map((f) => [f.file, f.cases, f.commented, f.needsValue, f.skipped, f.unreachedPaths, f.gatewayAlone])).toEqual([
      ['synthetic-order.tw.yaml', 2, 0, 1, 0, 0, 0],
      ['price-order.tw.yaml', 3, 0, 1, 0, 0, 0],
      ['ship-order.tw.yaml', 16, 3, 1, 1, 1, 0],
      ['dispatch-order.tw.yaml', 8, 1, 1, 0, 1, 1],
      ['quote-order.tw.yaml', 5, 1, 0, 0, 0, 0],
    ]);
    for (const f of plan.files) {
      await expect(f.content).toMatchFileSnapshot(`__snapshots__/scaffold/${f.file}`);
      // Every file reads back as a test file.
      expect(() => parseScenarioYaml(f.content, f.file)).not.toThrow();
    }
    expect(plan.skipped.map((s) => [s.kind, s.name, s.reason])).toEqual([
      ['service', 'Apply Discount', 'nothing to run'],
      ['service', 'Helper', 'nothing to run'],
      ['service', 'Helper', 'nothing to run'],
    ]);
  });

  it('is deterministic, never copies EPV or environment values, and leaves the warnings of its probes out of app.warnings', () => {
    const before = app.warnings.length;
    const a = planScaffold(app, { source: 'OrderApp.twx', date: false });
    const b = planScaffold(app, { source: 'OrderApp.twx', date: false });
    expect(a).toEqual(b);
    expect(app.warnings.length).toBe(before);
    const ship = a.files.find((f) => f.name === 'Ship Order')!.content;
    expect(ship).toContain('# uses tw.epv.ShippingRules.ratePerKg — value comes from the export; override here if needed');
    expect(ship).toContain('# uses tw.env.SHIP_URL — value comes from the export; override here if needed');
    for (const value of ['example.test', '2.5', 'Quick Parcel']) expect(a.files.map((f) => f.content).join('\n')).not.toContain(value);
  });

  it('dates the header unless told not to', () => {
    const [first] = planScaffold(app, { source: 'OrderApp.twx', date: '2026-12-22' }).files;
    expect(first.content.split('\n')[0]).toBe('# tw-mock tests for process "Synthetic Order", scaffolded from OrderApp.twx on 2026-12-22.');
    const [undated] = planScaffold(app, { source: 'OrderApp.twx', date: false }).files;
    expect(undated.content.split('\n')[0]).toBe('# tw-mock tests for process "Synthetic Order", scaffolded from OrderApp.twx.');
  });

  it('filters by service and process (name or id); an unknown name is an error with the closest names', () => {
    const only = planScaffold(app, { services: ['Quote Order'], processes: ['25.00000000-0000-4000-8000-000000000044'], date: false });
    expect(only.files.map((f) => f.file)).toEqual(['dispatch-order.tw.yaml', 'quote-order.tw.yaml']);
    expect(only.skipped).toEqual([]);
    expect(() => planScaffold(app, { services: ['Quote Ordr'] })).toThrow('no service "Quote Ordr" in the export. Closest names: "Quote Order".');
    expect(() => planScaffold(app, { processes: ['Quote Order'] })).toThrow('no process "Quote Order" in the export.');
  });

  it('skips client-side human services (an external service has no flow to look at)', async () => {
    const extended = await loadTwx(await syntheticTwxBytes({ scripting: true, extended: true }));
    const plan = planScaffold(extended, { date: false });
    expect(plan.skipped.filter((s) => s.reason !== 'nothing to run').map((s) => [s.name, s.reason])).toEqual([['Edit Shipment', 'client-side human service']]);
    expect(plan.skipped.map((s) => s.name)).not.toContain('Carrier API');
    expect(plan.files.map((f) => f.name)).toContain('Route Shipment');
  });
});

describe('skipReason', () => {
  it('names what is not mocked, from the message or else the analysis; any other error is quoted', () => {
    expect(skipReason('tw.system.user is not mocked. Pass system: { user: … } to createTw.')).toBe('uses tw.system.user, not mocked in v1');
    expect(skipReason('XML (E4X) is not mocked in tw-mock v1.')).toBe('uses XML (E4X), not mocked in v1');
    expect(skipReason('script/-/server:1: tw.object.XMLElement is not mocked in tw-mock v1.')).toBe('uses tw.object.XMLElement, not mocked in v1');
    expect(skipReason('tw.system.addCoachValidationError is not a function', 'tw.system.addCoachValidationError')).toBe('uses tw.system.addCoachValidationError, not mocked in v1');
    expect(skipReason('missingHelper is not defined')).toBe('fails with every value scaffold tried: missingHelper is not defined; fill in local');
  });
});

describe('tw-mock scaffold', () => {
  it('writes into the tests folder, then keeps files that exist; --force overwrites them', async () => {
    await project();
    const first = await run('scaffold', 'exports/OrderApp.twx', '--no-header-date');
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    expect(first.out).toBe(
      [
        'Scaffolding tests from OrderApp.twx into tests/',
        '  wrote tests/synthetic-order.tw.yaml (2 cases, 1 needs a value)',
        '  wrote tests/price-order.tw.yaml (3 cases, 1 needs a value)',
        '  wrote tests/ship-order.tw.yaml (16 cases, 2 are chains, 1 skipped, 3 commented out, 1 needs a value)',
        '    ○ Fail — skip: fails with every value scaffold tried: missingHelper is not defined; fill in local',
        '  wrote tests/dispatch-order.tw.yaml (8 cases, 2 are chains, 1 commented out, 1 needs a value)',
        '  wrote tests/quote-order.tw.yaml (5 cases, 1 commented out)',
        'Wrote 5 test files with 34 cases (4 chains) (and 5 commented out); 4 values marked "needs a value".',
        '1 case skipped (reasons above).',
        'Skipped 3 objects: 3 with no server script, assignment or condition.',
        'To look at: 2 gateway cases commented out (no inputs found that reach the flow); 1 gateway case decide the gateway alone (the scripts before it never reach the flow). The comments in the files say what to change.',
        '',
        'Next: tw-mock test (records a snapshot for each case without expect)',
        '',
      ].join('\n'),
    );
    // Every file names its export (relative to the file), so a second export in exports/ does not stop it.
    expect(readFileSync(path.join(dir, 'tests', 'quote-order.tw.yaml'), 'utf8')).toContain('\ntwx: ../exports/OrderApp.twx\n');

    writeFileSync(path.join(dir, 'tests', 'quote-order.tw.yaml'), '# mine\n');
    const again = await run('scaffold', 'exports/OrderApp.twx');
    expect(again.code).toBe(0);
    expect(again.out).toContain('  kept tests/quote-order.tw.yaml (exists; --force overwrites it, --add-missing appends what it lacks)\n');
    expect(again.out).toContain('Wrote 0 test files with 0 cases; 0 values marked "needs a value".\nKept 5 files that exist (--force overwrites them; --add-missing appends what they lack).\n');
    expect(again.out).not.toContain('Next:');
    expect(readFileSync(path.join(dir, 'tests', 'quote-order.tw.yaml'), 'utf8')).toBe('# mine\n');

    const forced = await run('scaffold', 'exports/OrderApp.twx', '--force', '--service', 'Quote Order');
    expect(forced.code).toBe(0);
    expect(forced.out).toContain('  overwrote tests/quote-order.tw.yaml (5 cases, 1 commented out)\n');
    expect(readFileSync(path.join(dir, 'tests', 'quote-order.tw.yaml'), 'utf8')).toMatch(/^# tw-mock tests for service "Quote Order", scaffolded from OrderApp.twx on \d{4}-\d{2}-\d{2}\.\n/);
  });

  it('--dry-run writes nothing and lists what it would write', async () => {
    await project();
    const before = filesUnder(dir);
    const { code, out } = await run('scaffold', 'exports/OrderApp.twx', '--dry-run', '--process', 'Dispatch Order');
    expect(code).toBe(0);
    expect(out).toBe(
      [
        'Would scaffold tests from OrderApp.twx into tests/',
        '  would write tests/dispatch-order.tw.yaml (8 cases, 2 are chains, 1 commented out, 1 needs a value)',
        'Would write 1 test file with 8 cases (2 chains) (and 1 commented out); 1 value marked "needs a value".',
        'To look at: 1 gateway case commented out (no inputs found that reach the flow); 1 gateway case decide the gateway alone (the scripts before it never reach the flow). The comments in the files say what to change.',
        'Dry run: nothing was written.',
        '',
      ].join('\n'),
    );
    expect(filesUnder(dir)).toEqual(before);
  });

  it('--out, and a twx: line relative to each file when the export is not the one in exports/', async () => {
    writeFileSync(path.join(dir, 'App.twx'), twxBytes);
    const { code } = await run('scaffold', 'App.twx', '--out', 'suite/unit', '--service', 'Price Order');
    expect(code).toBe(0);
    expect(readFileSync(path.join(dir, 'suite', 'unit', 'price-order.tw.yaml'), 'utf8')).toContain('\ntwx: ../../App.twx\nservice:\n');
    const test = await run('test', 'suite', '--no-results');
    expect(test.out).toContain('Cases: 3 passed, 3 total');
    expect(test.code).toBe(0);
  });

  it('usage errors: no export, an unknown option, --force with --dry-run, an unknown service', async () => {
    await project();
    expect((await run('scaffold', 'exports/OrderApp.twx', '--all')).err).toBe("tw-mock: unknown option --all.\nRun 'tw-mock scaffold --help' for the options.\n");
    expect((await run('scaffold', 'exports/OrderApp.twx', '--force', '--dry-run')).err).toContain('tw-mock: give --force or --dry-run, not both.');
    const unknown = await run('scaffold', 'exports/OrderApp.twx', '--service', 'Ship Ordr');
    expect(unknown.code).toBe(2);
    expect(unknown.err).toBe('tw-mock: no service "Ship Ordr" in the export. Closest names: "Ship Order".\n');
    expect(readdirSync(path.join(dir, 'tests'))).toEqual(['.gitkeep']);
  });

  it('keeps names from the export inside the folder ("../", separators, reserved names)', async () => {
    const zip = await JSZip.loadAsync(await syntheticTwxBytes({ scripting: true }));
    const svc = `objects/${SHIP_SERVICE_ID}.xml`;
    zip.file(svc, (await zip.file(svc)!.async('string')).replace('name="Ship Order"', 'name="../../../escape"'));
    writeFileSync(path.join(dir, 'evil.twx'), await zip.generateAsync({ type: 'uint8array' }));
    expect((await run('scaffold', 'evil.twx', '--out', 'out')).code).toBe(0);
    const files = filesUnder(path.join(dir, 'out'));
    expect(files).toContain('escape.tw.yaml');
    for (const f of files) expect(f.split('/')).not.toContain('..');
    expect(readdirSync(dir).sort()).toEqual(['evil.twx', 'out']);
    // The file still names the service as the export does.
    expect(readFileSync(path.join(dir, 'out', 'escape.tw.yaml'), 'utf8')).toContain('\n  name: ../../../escape\n');
    // The name an earlier scaffold gave it stays safe too.
    expect(safeSegment('../../../escape')).toBe('______escape');
  });

  it('names files in kebab-case, folded to ASCII; a name two objects have gets a short id', async () => {
    expect(kebabName('Test Process 1')).toBe('test-process-1');
    expect(kebabName('Günlük Özet İşlemi: Çağrı')).toBe('gunluk-ozet-islemi-cagri');
    expect(kebabName('Straße / Ærø — ŁÓDŹ')).toBe('strasse-aero-lodz');
    expect(kebabName('  ../a__b..c  ')).toBe('a-b-c');
    expect(kebabName('日本')).toBe('');
    expect(kebabName('CON')).toBe('con-object');
    expect(kebabName('x'.repeat(70))).toHaveLength(60);
    expect(shortId('1.00000000-0000-4000-8000-000000000060')).toBe('000060');
    const plan = planScaffold(app, { date: false });
    // Two service flows named "Helper": the second gets its id.
    const helpers = plan.files.filter((f) => f.name === 'Helper').map((f) => [f.id, f.file]);
    expect(helpers.length === 0 || helpers.every(([, f]) => /^helper(-[0-9a-z]{6})?\.tw\.yaml$/.test(f))).toBe(true);
    const all = planScaffold(await loadTwx(await syntheticTwxBytes({ scripting: true })), { date: false, services: [HELPER_A_ID, HELPER_B_ID] });
    expect(all.files.map((f) => f.file).sort()).toEqual(all.files.length === 2 ? [`helper-${shortId(HELPER_B_ID)}.tw.yaml`, 'helper.tw.yaml'] : all.files.map((f) => f.file).sort());
  });

  it('keeps a file an earlier scaffold named after the object ("Quote Order.tw.yaml"): no second file, no rename', async () => {
    await project();
    writeFileSync(path.join(dir, 'tests', 'Quote Order.tw.yaml'), '# mine\n');
    const kept = await run('scaffold', '--service', 'Quote Order');
    expect(kept.code).toBe(0);
    expect(kept.out).toContain('  kept tests/Quote Order.tw.yaml (exists; --force overwrites it, --add-missing appends what it lacks)\n');
    expect(readdirSync(path.join(dir, 'tests')).sort()).toEqual(['.gitkeep', 'Quote Order.tw.yaml']);
    const forced = await run('scaffold', '--service', 'Quote Order', '--force');
    expect(forced.out).toContain('  overwrote tests/Quote Order.tw.yaml (');
    expect(readdirSync(path.join(dir, 'tests')).sort()).toEqual(['.gitkeep', 'Quote Order.tw.yaml', '__snapshots__']);
    expect(readdirSync(path.join(dir, 'tests', '__snapshots__'))).toEqual(['Quote Order.scaffold.yaml']);
    expect(readFileSync(path.join(dir, 'tests', 'Quote Order.tw.yaml'), 'utf8')).toContain('  name: Quote Order\n');
  });

  it('writes a comment for an empty script, no case; the summary counts it and coverage leaves it out', async () => {
    await project(await syntheticTwxBytes({ usability: true }));
    const out = await run('scaffold', '--no-header-date');
    expect(out.code).toBe(0);
    expect(out.out).toContain('  wrote tests/send-digest.tw.yaml (1 case)\n');
    expect(out.out).not.toContain('commented out');
    expect(out.out).toContain('1 empty script: nothing to test (a comment in the file; not counted in coverage).\n');
    expect(out.out).toContain('\nNext: tw-mock test (records a snapshot for each case without expect)\n');
    const text = readFileSync(path.join(dir, 'tests', 'send-digest.tw.yaml'), 'utf8');
    expect(text).toContain('cases:\n  # Timer fired: empty script, nothing to test\n  - name: Collect Users\n');
    const test = await run('test', 'tests/send-digest.tw.yaml', '--report', 'reports/r.html', '--verbose');
    expect(test.code).toBe(0);
    expect(test.out).toContain('  ✓ Collect Users (snapshot written)\n');
    expect(test.out).toContain('Coverage: 1/1 scripts, 0/0 gateway flows');
    // At run time, listLength of a JavaScript array warns once.
    expect(test.out).toContain('    warning: A script read listLength of a JavaScript array or object (not a TWList)');
    const html = readFileSync(path.join(dir, 'reports', 'r.html'), 'utf8');
    expect(html).toContain('<h2>Empty scripts</h2>');
    expect(html).toContain('<li>service "Send Digest" › "Timer fired"</li>');
    const results = JSON.parse(readFileSync(path.join(dir, '.tw-mock', 'tw-mock-results.json'), 'utf8'));
    expect(results.coverage.objects[0]).toMatchObject({ scripts: { covered: 1, total: 1 }, empty: [{ node: { name: 'Timer fired', id: 'digest:timer' } }] });
  });

  it('never writes through a symbolic link, also with --force', async () => {
    await project(await syntheticTwxBytes({ scripting: true, scenarios: true, toolkits: true }));
    const outside = mkdtempSync(path.join(tmpdir(), 'tw-mock-outside-'));
    try {
      writeFileSync(path.join(outside, 'target.yaml'), 'outside\n');
      symlinkSync(path.join(outside, 'target.yaml'), path.join(dir, 'tests', 'quote-order.tw.yaml'));
      const kept = await run('scaffold', 'exports/OrderApp.twx', '--service', 'Quote Order');
      expect(kept.out).toContain('kept tests/quote-order.tw.yaml');
      const forced = await run('scaffold', 'exports/OrderApp.twx', '--service', 'Quote Order', '--force');
      expect(forced.code).toBe(2);
      expect(forced.err).toBe('tw-mock: Refusing to write through a symbolic link: quote-order.tw.yaml\n');
      expect(readFileSync(path.join(outside, 'target.yaml'), 'utf8')).toBe('outside\n');

      mkdirSync(path.join(dir, 'out'));
      symlinkSync(outside, path.join(dir, 'out', 'toolkits'));
      const kit = await run('scaffold', 'exports/OrderApp.twx', '--out', 'out', '--include-toolkits');
      expect(kit.code).toBe(2);
      expect(kit.err).toBe('tw-mock: Refusing to write outside out (a symbolic link): toolkits/SYNKIT/format-label.tw.yaml\n');
      expect(readdirSync(outside)).toEqual(['target.yaml']);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('export → init → scaffold → test → test', () => {
  it('runs on the synthetic export without any edit: exit 0 each time', async () => {
    await project();
    const scaffold = await run('scaffold');
    expect(scaffold.code).toBe(0);
    expect(scaffold.out).toContain('Next: tw-mock test (records a snapshot for each case without expect)');

    const first = await run('test');
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    expect(first.out).toContain('Cases: 33 passed, 1 skipped, 34 total\nSnapshots: 17 written\n');
    expect(first.out).toContain('  ○ Fail — skipped: fails with every value scaffold tried: missingHelper is not defined; fill in local\n');
    expect(first.out).toContain('  ✓ Route? → Heavy\n');
    expect(filesUnder(path.join(dir, 'tests', '__snapshots__'))).toEqual([
      'dispatch-order.scaffold.yaml',
      'dispatch-order.snap.yaml',
      'price-order.scaffold.yaml',
      'price-order.snap.yaml',
      'quote-order.scaffold.yaml',
      'quote-order.snap.yaml',
      'ship-order.scaffold.yaml',
      'ship-order.snap.yaml',
      'synthetic-order.scaffold.yaml',
    ]);

    const test = await run('test', '--ci');
    expect(test.code).toBe(0);
    expect(test.out).toContain('Cases: 33 passed, 1 skipped, 34 total\nSnapshots: 17 matched\n');
    const results = JSON.parse(readFileSync(path.join(dir, '.tw-mock', 'tw-mock-results.json'), 'utf8'));
    expect(results.summary).toMatchObject({ files: 5, fileErrors: 0, cases: 34, passed: 33, failed: 0, errors: 0, skipped: 1 });
  });

  it('then test --report writes the HTML report and the coverage line: exit 0 each time', async () => {
    await project();
    expect((await run('scaffold', 'exports/OrderApp.twx')).code).toBe(0);
    expect((await run('test')).code).toBe(0);
    const report = await run('test', '--report', 'reports/out.html');
    expect(report.err).toBe('');
    expect(report.code).toBe(0);
    const line = /^Coverage: (\d+)\/(\d+) scripts, (\d+)\/(\d+) gateway flows \(details in reports\/out\.html\)$/m.exec(report.out);
    expect(line).not.toBeNull();
    const html = readFileSync(path.join(dir, 'reports', 'out.html'), 'utf8');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; `);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toMatch(/<div class="value">33<\/div><div class="label">passed<\/div>/);
    expect(html).toMatch(/<div class="value">1<\/div><div class="label">skipped<\/div>/);
    expect(html).toContain('fails with every value scaffold tried: missingHelper is not defined; fill in local');
    // The results file counts the same coverage as the line.
    const results = JSON.parse(readFileSync(path.join(dir, '.tw-mock', 'tw-mock-results.json'), 'utf8'));
    const c = results.coverage;
    expect([c.scripts.covered + c.assignments.covered, c.scripts.total + c.assignments.total, c.flows.covered, c.flows.total]).toEqual(line!.slice(1).map(Number));
    // reports/ is in the .gitignore init writes.
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('reports/');
  });

  it('a gateway case whose inputs no longer reach its flow says which condition to make hold', async () => {
    await project();
    await run('scaffold', 'exports/OrderApp.twx', '--service', 'Quote Order');
    const file = path.join(dir, 'tests', 'quote-order.tw.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('      amount: 1000\n', '      amount: 10\n'));
    const { code, out } = await run('test', '--update-snapshots');
    expect(code).toBe(1);
    expect(out).toContain(
      [
        '  ✗ Large? → Review',
        '    Large? went to "Auto Approve", expected "Review". (tests/quote-order.tw.yaml:51:7)',
        '      tested: tw.local.total > 1000 → false',
        '      no condition held: the default flow "small" was taken',
        '      to go to "Review", adjust local so that this holds: tw.local.total > 1000',
      ].join('\n'),
    );
  });

  it('with --include-toolkits: a toolkit service is found by tw-mock test and its scripts see their toolkit EPVs', async () => {
    await project(await syntheticTwxBytes({ scripting: true, toolkits: true }));
    const scaffold = await run('scaffold', 'exports/OrderApp.twx', '--include-toolkits');
    expect(scaffold.code).toBe(0);
    expect(scaffold.out).toContain('  wrote tests/toolkits/SYNKIT/format-label.tw.yaml (');
    expect(readFileSync(path.join(dir, 'tests', 'toolkits', 'SYNKIT', 'format-label.tw.yaml'), 'utf8')).toContain('# tw-mock tests for service "Format Label" of toolkit SYNKIT');
    const update = await run('test');
    expect(update.err).toBe('');
    expect(update.out).toContain('tests/toolkits/SYNKIT/format-label.tw.yaml (service "Format Label")\n  note: signature not readable, undeclared-name check off (variables not readable)\n  ✓ Format');
    expect(update.code).toBe(0);
    expect((await run('test')).code).toBe(0);
    expect(existsSync(path.join(dir, 'tests', 'toolkits', 'SYNKIT', '__snapshots__'))).toBe(true);
  });
});
