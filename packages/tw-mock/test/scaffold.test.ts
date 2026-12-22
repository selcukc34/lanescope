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
import { SHIP_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadTwx, parseScenarioYaml, planScaffold, runCli, safeSegment, type TwMockApp } from '../src/index';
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

describe('planScaffold on the synthetic export', () => {
  it('writes one file per object with something to run; the YAML as written', async () => {
    const plan = planScaffold(app, { source: 'OrderApp.twx', date: false });
    expect(plan.files.map((f) => [f.file, f.cases, f.commented, f.needsValue, f.skipped, f.unreachedPaths, f.gatewayAlone])).toEqual([
      ['Synthetic Order.tw.yaml', 2, 0, 1, 0, 0, 0],
      ['Price Order.tw.yaml', 3, 0, 1, 0, 0, 0],
      ['Ship Order.tw.yaml', 14, 3, 1, 1, 1, 0],
      ['Dispatch Order.tw.yaml', 6, 1, 1, 0, 1, 1],
      ['Quote Order.tw.yaml', 5, 1, 0, 0, 0, 0],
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
    expect(only.files.map((f) => f.file)).toEqual(['Dispatch Order.tw.yaml', 'Quote Order.tw.yaml']);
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
        '  wrote tests/Synthetic Order.tw.yaml (2 cases, 1 needs a value)',
        '  wrote tests/Price Order.tw.yaml (3 cases, 1 needs a value)',
        '  wrote tests/Ship Order.tw.yaml (14 cases, 1 skipped, 3 commented out, 1 needs a value)',
        '    ○ Fail — skip: fails with every value scaffold tried: missingHelper is not defined; fill in local',
        '  wrote tests/Dispatch Order.tw.yaml (6 cases, 1 commented out, 1 needs a value)',
        '  wrote tests/Quote Order.tw.yaml (5 cases, 1 commented out)',
        'Wrote 5 test files with 30 cases (and 5 commented out); 4 values marked "needs a value".',
        '1 case skipped (reasons above).',
        'Skipped 3 objects: 3 with no server script, assignment or condition.',
        'To look at: 2 gateway cases commented out (no inputs found that reach the flow); 1 gateway case decide the gateway alone (the scripts before it never reach the flow). The comments in the files say what to change.',
        '',
        'Next: tw-mock test --update-snapshots',
        '',
      ].join('\n'),
    );
    // The export is the one in exports/: the files do not name it.
    expect(readFileSync(path.join(dir, 'tests', 'Quote Order.tw.yaml'), 'utf8')).not.toContain('twx:');

    writeFileSync(path.join(dir, 'tests', 'Quote Order.tw.yaml'), '# mine\n');
    const again = await run('scaffold', 'exports/OrderApp.twx');
    expect(again.code).toBe(0);
    expect(again.out).toContain('  kept tests/Quote Order.tw.yaml (exists; --force overwrites it)\n');
    expect(again.out).toContain('Wrote 0 test files with 0 cases; 0 values marked "needs a value".\nKept 5 files that exist (--force overwrites them).\n');
    expect(again.out).not.toContain('Next:');
    expect(readFileSync(path.join(dir, 'tests', 'Quote Order.tw.yaml'), 'utf8')).toBe('# mine\n');

    const forced = await run('scaffold', 'exports/OrderApp.twx', '--force', '--service', 'Quote Order');
    expect(forced.code).toBe(0);
    expect(forced.out).toContain('  overwrote tests/Quote Order.tw.yaml (5 cases, 1 commented out)\n');
    expect(readFileSync(path.join(dir, 'tests', 'Quote Order.tw.yaml'), 'utf8')).toMatch(/^# tw-mock tests for service "Quote Order", scaffolded from OrderApp.twx on \d{4}-\d{2}-\d{2}\.\n/);
  });

  it('--dry-run writes nothing and lists what it would write', async () => {
    await project();
    const before = filesUnder(dir);
    const { code, out } = await run('scaffold', 'exports/OrderApp.twx', '--dry-run', '--process', 'Dispatch Order');
    expect(code).toBe(0);
    expect(out).toBe(
      [
        'Would scaffold tests from OrderApp.twx into tests/',
        '  would write tests/Dispatch Order.tw.yaml (6 cases, 1 commented out, 1 needs a value)',
        'Would write 1 test file with 6 cases (and 1 commented out); 1 value marked "needs a value".',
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
    expect(readFileSync(path.join(dir, 'suite', 'unit', 'Price Order.tw.yaml'), 'utf8')).toContain('\ntwx: ../../App.twx\nservice:\n');
    const test = await run('test', 'suite', '--no-results');
    expect(test.out).toContain('Cases: 3 passed, 3 total');
    expect(test.code).toBe(0);
  });

  it('usage errors: no export, an unknown option, --force with --dry-run, an unknown service', async () => {
    await project();
    expect((await run('scaffold')).err).toContain('tw-mock: scaffold: give one export (.twx).');
    expect((await run('scaffold', 'exports/OrderApp.twx', '--all')).err).toContain('tw-mock: unknown option --all.');
    expect((await run('scaffold', 'exports/OrderApp.twx', '--force', '--dry-run')).err).toContain('tw-mock: scaffold: give --force or --dry-run, not both.');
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
    expect(files).toContain(`${safeSegment('../../../escape')}.tw.yaml`);
    for (const f of files) expect(f.split('/')).not.toContain('..');
    expect(readdirSync(dir).sort()).toEqual(['evil.twx', 'out']);
    // The file still names the service as the export does.
    expect(readFileSync(path.join(dir, 'out', '______escape.tw.yaml'), 'utf8')).toContain('\n  name: ../../../escape\n');
  });

  it('never writes through a symbolic link, also with --force', async () => {
    await project(await syntheticTwxBytes({ scripting: true, scenarios: true, toolkits: true }));
    const outside = mkdtempSync(path.join(tmpdir(), 'tw-mock-outside-'));
    try {
      writeFileSync(path.join(outside, 'target.yaml'), 'outside\n');
      symlinkSync(path.join(outside, 'target.yaml'), path.join(dir, 'tests', 'Quote Order.tw.yaml'));
      const kept = await run('scaffold', 'exports/OrderApp.twx', '--service', 'Quote Order');
      expect(kept.out).toContain('kept tests/Quote Order.tw.yaml');
      const forced = await run('scaffold', 'exports/OrderApp.twx', '--service', 'Quote Order', '--force');
      expect(forced.code).toBe(2);
      expect(forced.err).toBe('tw-mock: Refusing to write through a symbolic link: Quote Order.tw.yaml\n');
      expect(readFileSync(path.join(outside, 'target.yaml'), 'utf8')).toBe('outside\n');

      mkdirSync(path.join(dir, 'out'));
      symlinkSync(outside, path.join(dir, 'out', 'toolkits'));
      const kit = await run('scaffold', 'exports/OrderApp.twx', '--out', 'out', '--include-toolkits');
      expect(kit.code).toBe(2);
      expect(kit.err).toBe('tw-mock: Refusing to write outside out (a symbolic link): toolkits/SYNKIT/Format Label.tw.yaml\n');
      expect(readdirSync(outside)).toEqual(['target.yaml']);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('export → init → scaffold → test --update-snapshots → test', () => {
  it('runs on the synthetic export without any edit: exit 0 each time', async () => {
    await project();
    const scaffold = await run('scaffold', 'exports/OrderApp.twx');
    expect(scaffold.code).toBe(0);
    expect(scaffold.out).toContain('Next: tw-mock test --update-snapshots');

    const update = await run('test', '--update-snapshots');
    expect(update.err).toBe('');
    expect(update.code).toBe(0);
    expect(update.out).toContain('Cases: 29 passed, 1 skipped, 30 total\nSnapshots: 13 written\n');
    expect(update.out).toContain('  ○ Fail — skipped: fails with every value scaffold tried: missingHelper is not defined; fill in local\n');
    expect(update.out).toContain('  ✓ Route? → Heavy\n');
    expect(filesUnder(path.join(dir, 'tests', '__snapshots__'))).toEqual(['Dispatch Order.snap.yaml', 'Price Order.snap.yaml', 'Quote Order.snap.yaml', 'Ship Order.snap.yaml']);

    const test = await run('test', '--ci');
    expect(test.code).toBe(0);
    expect(test.out).toContain('Cases: 29 passed, 1 skipped, 30 total\nSnapshots: 13 matched\n');
    const results = JSON.parse(readFileSync(path.join(dir, '.tw-mock', 'tw-mock-results.json'), 'utf8'));
    expect(results.summary).toMatchObject({ files: 5, fileErrors: 0, cases: 30, passed: 29, failed: 0, errors: 0, skipped: 1 });
  });

  it('then test --report writes the HTML report and the coverage line: exit 0 each time', async () => {
    await project();
    expect((await run('scaffold', 'exports/OrderApp.twx')).code).toBe(0);
    expect((await run('test', '--update-snapshots')).code).toBe(0);
    const report = await run('test', '--report', 'reports/out.html');
    expect(report.err).toBe('');
    expect(report.code).toBe(0);
    const line = /^Coverage: (\d+)\/(\d+) scripts, (\d+)\/(\d+) gateway flows \(details in reports\/out\.html\)$/m.exec(report.out);
    expect(line).not.toBeNull();
    const html = readFileSync(path.join(dir, 'reports', 'out.html'), 'utf8');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; `);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toMatch(/<div class="value">29<\/div><div class="label">passed<\/div>/);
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
    const file = path.join(dir, 'tests', 'Quote Order.tw.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('      amount: 1000\n', '      amount: 10\n'));
    const { code, out } = await run('test', '--update-snapshots');
    expect(code).toBe(1);
    expect(out).toContain(
      [
        '  ✗ Large? → Review',
        '    Large? went to "Auto Approve", expected "Review".',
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
    expect(scaffold.out).toContain('  wrote tests/toolkits/SYNKIT/Format Label.tw.yaml (');
    expect(readFileSync(path.join(dir, 'tests', 'toolkits', 'SYNKIT', 'Format Label.tw.yaml'), 'utf8')).toContain('# tw-mock tests for service "Format Label" of toolkit SYNKIT');
    const update = await run('test', '--update-snapshots');
    expect(update.err).toBe('');
    expect(update.out).toContain('tests/toolkits/SYNKIT/Format Label.tw.yaml (service "Format Label")\n  ✓ Format');
    expect(update.code).toBe(0);
    expect((await run('test')).code).toBe(0);
    expect(existsSync(path.join(dir, 'tests', 'toolkits', 'SYNKIT', '__snapshots__'))).toBe(true);
  });
});
