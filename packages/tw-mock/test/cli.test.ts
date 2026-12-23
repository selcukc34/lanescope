// app.check and the command line (check, extract, init) in temporary folders.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import JSZip from 'jszip';
import { DIGEST_SERVICE_ID, SHIP_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pkg from '../package.json';
import { EXPORTS_COMMENT, TRACK_EXPORTS_WARNING } from '../src/init';
import { extractScripts, initProject, loadTwx, runCli, safeSegment, sourceLineOf, TwMockError, VERSION } from '../src/index';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-cli-'));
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

async function writeExport(name: string, options: Parameters<typeof syntheticTwxBytes>[0] = { scripting: true, extended: true }): Promise<string> {
  writeFileSync(path.join(dir, name), await syntheticTwxBytes(options));
  return name;
}

/** Every file under a folder, relative, with "/" separators. */
function filesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

describe('app.check', () => {
  it('finds the ES2015 script and condition, and leaves client-side scripts and toolkits out by default', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true, extended: true, toolkits: true }));
    const result = await app.check({ es5: true });
    expect(result.problems.map((p) => [p.objectName, p.holder, p.kind, p.feature])).toEqual([
      ['Ship Order', 'Modern Step', 'server', 'let-const'],
      ['Ship Order', 'Modern Step', 'server', 'arrow-function'],
      ['Ship Order', 'Modern Step', 'server', 'template-literal'],
      ['Ship Order', 'Modern? -> Heavy', 'flowCondition', 'optional-chaining'],
    ]);
    expect(result.withProblems).toBe(2);
    expect(sourceLineOf(result.problems[1])).toBe('tw.local.cost = ((w) => w * rate)(tw.local.weight);');
    expect(JSON.stringify(result.problems[1])).not.toContain('rate');

    const withClient = await app.check({ es5: true, includeClientSide: true });
    expect(withClient.checked).toBe(result.checked + 1);
    const withKits = await app.check({ es5: true, includeToolkits: true });
    expect(withKits.problems.filter((p) => p.scope === 'SYNKIT').map((p) => [p.objectName, p.holder, p.feature])).toEqual([['Format Label', 'Format', 'let-const']]);
  });

  it('opens the toolkits when they were not loaded', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true, toolkits: true }), { toolkits: false });
    expect((await app.check({ es5: true, includeToolkits: true })).problems.some((p) => p.scope === 'SYNKIT')).toBe(true);
  });

  it('checks BPD assignments part by part, loop settings, message scripts and defaults', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true, extended: true }));
    const kinds = new Set((await app.scripts()).map((s) => s.kind));
    expect([...kinds].sort()).toEqual(
      ['activityCondition', 'clientSide', 'completionCondition', 'default', 'flowCondition', 'loopCondition', 'loopInstances', 'loopMaximum', 'messageEvent', 'postAssignment', 'postAssignments', 'preAssignment', 'preAssignments', 'server'].sort(),
    );
    const pack = (await app.scripts()).find((s) => s.holder === 'Pack' && s.kind === 'preAssignments')!;
    expect(pack.parts.map((p) => [p.label, p.checkKind])).toEqual([
      ['[1] target', 'assignmentTarget'],
      ['[1] value', 'assignmentValue'],
      ['[2] target', 'assignmentTarget'],
      ['[2] value', 'assignmentValue'],
    ]);
  });

  it('needs es5: true', async () => {
    const app = await loadTwx(await syntheticTwxBytes());
    await expect(app.check({ es5: false })).rejects.toThrow(TwMockError);
  });
});

// The synthetic export's process and the spike's service have no signature twx-kit reads: a note of check.
const UNSIGNED = '  note: signature not readable, undeclared-name check off (variables not readable) in 2 objects: process "Synthetic Order"; service "Price Order"\n';

describe('tw-mock check', () => {
  it('exits 1 with the problems by object, script and line, and a summary', async () => {
    const file = await writeExport('app.twx');
    const { code, out, err } = await run('check', file, '--es5');
    expect(err).toBe('');
    expect(code).toBe(1);
    expect(out).toContain('app.twx\n  service "Ship Order"\n    "Modern Step" (server)\n      1:1    const declarations are not ES5: accepted by the Rhino of BAW 23.0.2');
    expect(out).toContain('             | tw.local.cost = ((w) => w * rate)(tw.local.weight);');
    expect(out).toContain('    flow "Modern? -> Heavy" (flowCondition)');
    expect(out).toMatch(/app\.twx: 4 problems in 2 of \d+ scripts\n {2}note: signature not readable, undeclared-name check off .*\n$/);
  });

  it('exits 0 for a clean export, and totals several exports', async () => {
    const clean = await writeExport('clean.twx', {});
    expect(await run('check', clean, '--es5')).toMatchObject({ code: 0, out: `✓ clean.twx: 3 scripts checked, no problems.\n${UNSIGNED}` });
    expect(await run('check', clean, clean)).toMatchObject({ code: 0, out: `✓ clean.twx: 3 scripts checked, no problems.\n${UNSIGNED}✓ clean.twx: 3 scripts checked, no problems.\n${UNSIGNED}✓ Total: 6 scripts checked, no problems.\n` });
    const dirty = await writeExport('dirty.twx');
    const both = await run('check', clean, dirty, '--es5');
    expect(both.code).toBe(1);
    expect(both.out).toMatch(/Total: 4 problems in 2 of \d+ scripts\n$/);
  });

  it('checks ES5 and lint by default; --es5 or --lint picks one; empty scripts are a note that changes no exit code', async () => {
    const file = await writeExport('digest.twx', { usability: true });
    const both = await run('check', file);
    expect(both.code).toBe(1);
    expect(both.out).toBe(
      [
        'digest.twx',
        '  service "Send Digest"',
        '    "Collect Users" (server)',
        '      4:27   listLength is undefined on a JavaScript array (the loop never runs); use .length, or create the list with new tw.object.listOf.<Type>() [twlist-on-native]',
        '             | for (var i = 0; i < users.listLength; i++) {',
        'digest.twx: 1 problem in 1 of 4 scripts',
        '  note: 1 empty script, nothing to check: service "Send Digest" > "Timer fired"',
        UNSIGNED,
      ].join('\n'),
    );
    expect(await run('check', file, '--lint')).toMatchObject({ code: 1 });
    expect(await run('check', file, '--es5')).toMatchObject({
      code: 0,
      out: `✓ digest.twx: 4 scripts checked, no problems.\n  note: 1 empty script, nothing to check: service "Send Digest" > "Timer fired"\n${UNSIGNED}`,
    });
    const json = JSON.parse((await run('check', file, '--json')).out);
    expect(json).toMatchObject({ checks: ['es5', 'lint'], problems: 1, empty: 1 });
    expect(json.files[0].problems[0]).toMatchObject({ check: 'lint', feature: 'twlist-on-native', line: 4, column: 27 });
    expect(json.files[0].empty).toEqual([{ scope: 'app', objectKind: 'service', objectName: 'Send Digest', objectId: DIGEST_SERVICE_ID, holder: 'Timer fired', holderId: 'digest:timer' }]);
  });

  it('uses the exports folder of tw-mock.config.json when no export is given (check: all of them)', async () => {
    expect(await run('check')).toMatchObject({ code: 2, err: 'tw-mock: No export given and no tw-mock.config.json found. Run tw-mock init or pass a .twx file.\n' });
    expect((await run('scaffold')).err).toBe('tw-mock: No export given and no tw-mock.config.json found. Run tw-mock init or pass a .twx file.\n');
    expect((await run('extract')).err).toBe('tw-mock: No export given and no tw-mock.config.json found. Run tw-mock init or pass a .twx file.\n');
    await run('init');
    expect(await run('check')).toMatchObject({ code: 2, err: 'tw-mock: No export given and none in exports/: put the .twx file there or pass one (tw-mock check <file.twx>).\n' });
    writeFileSync(path.join(dir, 'exports', 'b.twx'), await syntheticTwxBytes({}));
    expect(await run('check')).toMatchObject({ code: 0, out: `✓ b.twx: 3 scripts checked, no problems.\n${UNSIGNED}` });
    const extracted = await run('extract');
    expect(extracted.code).toBe(0);
    writeFileSync(path.join(dir, 'exports', 'a.twx'), await syntheticTwxBytes({}));
    expect((await run('check')).out).toBe(`✓ a.twx: 3 scripts checked, no problems.\n${UNSIGNED}✓ b.twx: 3 scripts checked, no problems.\n${UNSIGNED}✓ Total: 6 scripts checked, no problems.\n`);
    expect(await run('extract')).toMatchObject({
      code: 2,
      err: "tw-mock: 2 exports in exports/ (a.twx, b.twx): give one (tw-mock extract exports/a.twx).\nRun 'tw-mock extract --help' for the options.\n",
    });
    // scaffold takes every export in the folder.
    expect((await run('scaffold', '--dry-run')).code).toBe(0);
  });

  it('writes JSON without script text with --json', async () => {
    const file = await writeExport('app.twx');
    const { code, out } = await run('check', file, '--es5', '--json', '--include-client-side');
    expect(code).toBe(1);
    const json = JSON.parse(out);
    expect(json).toMatchObject({ version: VERSION, problems: 4, withProblems: 2, files: [{ file: 'app.twx' }] });
    expect(json.files[0].problems[0]).toEqual({
      check: 'es5',
      scope: 'app',
      objectKind: 'service',
      objectName: 'Ship Order',
      objectId: SHIP_SERVICE_ID,
      holder: 'Modern Step',
      holderId: 'ship:modern',
      holderKind: 'node',
      kind: 'server',
      clientSide: false,
      line: 1,
      column: 1,
      feature: 'let-const',
      message: 'const declarations are not ES5: accepted by the Rhino of BAW 23.0.2 (measured; assigning to a const is silently ignored there), but not portable to other BAW versions (strict ES5).',
    });
    expect(out).not.toContain('ratePerKg');
  });

  it('exits 2 on usage and read errors', async () => {
    expect((await run('check', 'app.twx')).code).toBe(2);
    expect(await run('check', 'missing.twx', '--es5')).toMatchObject({ code: 2, err: 'tw-mock: missing.twx: no such file or folder.\n' });
    writeFileSync(path.join(dir, 'broken.twx'), 'not a zip');
    expect((await run('check', 'broken.twx', '--es5')).code).toBe(2);
    expect(await run('check', 'a.twx', '--es5', '--bogus')).toMatchObject({ code: 2, out: '', err: "tw-mock: unknown option --bogus.\nRun 'tw-mock check --help' for the options.\n" });
    expect(await run('nope')).toMatchObject({ code: 2, out: '', err: "tw-mock: unknown command nope.\nRun 'tw-mock --help' for the commands.\n" });
    expect((await run()).code).toBe(2);
  });

  it('prints the help of one command with <command> --help, and a usage error in one line', async () => {
    const help = await run('scaffold', '--help');
    expect(help.code).toBe(0);
    expect(help.out.startsWith('Usage: tw-mock scaffold [options]\n\n  scaffold [twx...]')).toBe(true);
    expect(help.out).toContain('--no-header-date');
    expect(help.out).not.toContain('--update-snapshots');
    expect((await run('help', 'test')).out).toContain('--update-snapshots');
    expect((await run('check', '-h')).out).toContain('--lint');
    const usage = await run('test', '--filter');
    expect(usage).toMatchObject({ code: 2, out: '', err: "tw-mock: --filter needs a value.\nRun 'tw-mock test --help' for the options.\n" });
  });

  it('prints help and the version', async () => {
    expect(await run('--help')).toMatchObject({ code: 0, out: expect.stringContaining('Usage: tw-mock <command>') });
    expect(await run('--version')).toMatchObject({ code: 0, out: `${VERSION}\n` });
    expect(VERSION).toBe(pkg.version);
  });
});

describe('tw-mock extract', () => {
  it('writes each script to <kind>/<object>/<holder>.<script kind>.js and index.json, under .tw-mock/extract/<app>/', async () => {
    const file = await writeExport('app.twx');
    const { code, out } = await run('extract', file);
    expect(code).toBe(0);
    const root = path.join(dir, '.tw-mock', 'extract', 'Synthetic App');
    expect(out).toMatch(/^Wrote \d+ scripts and index\.json to \.tw-mock[\\/]extract[\\/]Synthetic App\n$/);
    const files = filesUnder(root);
    expect(files).toContain('service/Ship Order/Modern Step.server.js');
    expect(files).toContain('service/Edit Shipment/Prepare.clientSide.js');
    expect(files).toContain('bpd/Dispatch Order/Pack.preAssignments.js');
    expect(files).toContain('service/Ship Order/Modern_ -_ Heavy.flowCondition.js');
    // Two steps named "Log Step": the second gets its id.
    expect(files).toContain('service/Ship Order/Log Step.server.js');
    expect(files).toContain('service/Ship Order/Log Step~ship_log-2.server.js');
    expect(readFileSync(path.join(root, 'bpd/Dispatch Order/Pack.preAssignments.js'), 'utf8')).toBe('tw.local.status = "packing";\ntw.local.count = 2;\n');
    const index = JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'));
    expect(index).toMatchObject({ app: 'Synthetic App', source: 'app.twx' });
    expect(index.files.find((f: { file: string }) => f.file === 'service/Edit Shipment/Prepare.clientSide.js')).toMatchObject({
      objectName: 'Edit Shipment',
      holder: 'Prepare',
      kind: 'clientSide',
      clientSide: true,
      language: 'text/x-javascript',
    });
    expect(index.files).toHaveLength(files.length - 1);
  });

  it('refuses a folder that is not empty without --force', async () => {
    const file = await writeExport('app.twx');
    mkdirSync(path.join(dir, 'out'));
    writeFileSync(path.join(dir, 'out', 'keep.txt'), 'mine');
    expect(await run('extract', file, '--out', 'out')).toMatchObject({ code: 2, err: 'tw-mock: out is not empty; pass --force to write into it anyway.\n' });
    expect(readdirSync(path.join(dir, 'out'))).toEqual(['keep.txt']);
    expect((await run('extract', file, '--out', 'out', '--force')).code).toBe(0);
    expect(readFileSync(path.join(dir, 'out', 'keep.txt'), 'utf8')).toBe('mine');
  });

  it('keeps names from the export inside the folder ("../", separators, reserved names)', async () => {
    const zip = await JSZip.loadAsync(await syntheticTwxBytes({ scripting: true }));
    const svc = `objects/${SHIP_SERVICE_ID}.xml`;
    const xml = (await zip.file(svc)!.async('string'))
      .replace('name="Ship Order"', 'name="../../../escape"')
      .replace('name="Prepare"', 'name="..\\..\\evil/../x"')
      .replace('name="Fail"', 'name="CON"');
    zip.file(svc, xml);
    writeFileSync(path.join(dir, 'evil.twx'), await zip.generateAsync({ type: 'uint8array' }));
    expect((await run('extract', 'evil.twx', '--out', 'out')).code).toBe(0);
    const files = filesUnder(path.join(dir, 'out'));
    const folder = `service/${safeSegment('../../../escape')}`;
    expect(folder).toBe('service/______escape');
    expect(files).toContain(`${folder}/${safeSegment('..\\..\\evil/../x')}.server.js`);
    expect(files).toContain(`${folder}/_CON.server.js`);
    for (const f of files) expect(f.split('/')).not.toContain('..');
    expect(existsSync(path.join(dir, 'escape'))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(['evil.twx', 'out']);
  });

  it('never writes through a symbolic link', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true }));
    const outside = mkdtempSync(path.join(tmpdir(), 'tw-mock-outside-'));
    try {
      mkdirSync(path.join(dir, 'out'));
      symlinkSync(outside, path.join(dir, 'out', 'service'));
      await expect(extractScripts(app, path.join(dir, 'out'), { force: true })).rejects.toThrow('Refusing to write outside out (a symbolic link)');
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('makes names safe path segments', () => {
    expect(safeSegment('../a/b')).toBe('__a_b');
    expect(safeSegment('a:b*c?')).toBe('a_b_c_');
    expect(safeSegment('  .hidden.  ')).toBe('_hidden');
    expect(safeSegment('')).toBe('_');
    expect(safeSegment('nul.txt')).toBe('_nul.txt');
    expect(safeSegment('x'.repeat(100))).toHaveLength(80);
  });
});

describe('tw-mock init', () => {
  it('creates .gitignore, exports/, tests/ and tw-mock.config.json, and changes nothing the second time', async () => {
    const first = await run('init', 'project');
    expect(first).toMatchObject({ code: 0, err: '' });
    expect(first.out.split('\n')).toEqual([
      'created project/',
      'created .gitignore (local/, .tw-mock/, reports/, tw-mock-results*.json, *.twx)',
      'created exports/.gitkeep',
      'created tests/.gitkeep',
      'created tw-mock.config.json',
      '',
    ]);
    const root = path.join(dir, 'project');
    expect(readFileSync(path.join(root, '.gitignore'), 'utf8')).toBe(`# tw-mock\nlocal/\n.tw-mock/\nreports/\ntw-mock-results*.json\n${EXPORTS_COMMENT}\n*.twx\n`);
    expect(JSON.parse(readFileSync(path.join(root, 'tw-mock.config.json'), 'utf8'))).toEqual({ exports: 'exports', tests: 'tests' });
    const before = filesUnder(root).map((f) => [f, readFileSync(path.join(root, f), 'utf8')]);
    const second = await run('init', 'project');
    expect(second.out.split('\n')).toEqual(['.gitignore already has every tw-mock line', 'kept exports/ (not empty)', 'kept tests/ (not empty)', 'kept tw-mock.config.json (exists)', '']);
    expect(filesUnder(root).map((f) => [f, readFileSync(path.join(root, f), 'utf8')])).toEqual(before);
  });

  it('appends only the missing lines to an existing .gitignore and keeps existing files', () => {
    writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\nreports/');
    writeFileSync(path.join(dir, 'tw-mock.config.json'), '{"mine":true}');
    mkdirSync(path.join(dir, 'tests'));
    writeFileSync(path.join(dir, 'tests', 'a.yaml'), 'x');
    expect(initProject(dir)).toEqual([
      'added to .gitignore: local/, .tw-mock/, tw-mock-results*.json, *.twx',
      'created exports/.gitkeep',
      'kept tests/ (not empty)',
      'kept tw-mock.config.json (exists)',
    ]);
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe(`node_modules/\nreports/\n\n# tw-mock\nlocal/\n.tw-mock/\ntw-mock-results*.json\n${EXPORTS_COMMENT}\n*.twx\n`);
    expect(readFileSync(path.join(dir, 'tw-mock.config.json'), 'utf8')).toBe('{"mine":true}');
    expect(readdirSync(path.join(dir, 'tests'))).toEqual(['a.yaml']);
  });

  it('does not ignore *.twx with --track-exports, and warns', async () => {
    const { code, out } = await run('init', '--track-exports');
    expect(code).toBe(0);
    expect(out).toContain(`${TRACK_EXPORTS_WARNING}\n`);
    const text = readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(text).not.toContain('*.twx');
    expect(text).not.toContain(EXPORTS_COMMENT);
  });

  it('refuses to write .gitignore through a symbolic link', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'tw-mock-outside-'));
    try {
      symlinkSync(path.join(outside, 'target'), path.join(dir, '.gitignore'));
      expect(() => initProject(dir)).toThrow();
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
