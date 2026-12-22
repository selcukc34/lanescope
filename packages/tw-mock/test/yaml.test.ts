// Test files in YAML: what parseScenarioYaml takes and how it reports a
// problem (line, column, the closest key).

import { describe, expect, it } from 'vitest';
import { parseScenarioYaml, TwMockScenarioFileError, type ScenarioFileProblem } from '../src/index';

function problems(text: string): ScenarioFileProblem[] {
  try {
    parseScenarioYaml(text, 'x.tw.yaml');
  } catch (err) {
    if (err instanceof TwMockScenarioFileError) return [...err.problems];
    throw err;
  }
  return [];
}

const lines = (...l: string[]) => `${l.join('\n')}\n`;

describe('parseScenarioYaml', () => {
  it('reads the format of the README', () => {
    const file = parseScenarioYaml(
      lines(
        'twx: ../exports/OrderApp.twx',
        'service: Price Order',
        'defaults:',
        '  environment: test',
        '  epv: { ShippingRules: { ratePerKg: 2.5 } }',
        '  system: { process: { instanceId: "1001" } }',
        '  clock: 2026-01-15T09:00:00Z',
        '  services:',
        '    Get Customer: { returns: { customer: { name: Alice } } }',
        'cases:',
        '  - name: normal order gets surcharge',
        '    local: { amount: 100 }',
        '    script: Compute Total',
        '    expect:',
        '      local: { total: 120 }',
        '  - name: each amount',
        '    each: { amount: [1, 10, 1000] }',
        '    steps:',
        '      - script: { name: Compute Total, id: "svc:script" }',
        '      - gateway: Has Total?',
        '    expect: { local: { total: { $gt: 0 } }, path: Priced }',
      ),
      'x.tw.yaml',
    );
    expect(file.twx).toBe('../exports/OrderApp.twx');
    expect(file.scenario.service).toBe('Price Order');
    // The core schema: a date stays text, "1001" stays text.
    expect(file.scenario.defaults).toMatchObject({ clock: '2026-01-15T09:00:00Z', system: { process: { instanceId: '1001' } } });
    expect(file.scenario.cases[1].steps?.[0]).toEqual({ script: { name: 'Compute Total', id: 'svc:script' } });
    expect(file.positionOf(['cases', 1, 'steps', 1, 'gateway'])).toEqual({ line: 20, column: 9 });
  });

  it('names an unknown key with its line and column and the closest key', () => {
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    script: s', '    expct:', '      local: { total: 1 }'))).toEqual([
      { line: 5, column: 5, message: 'unknown key "expct" in a case — did you mean "expect"?' },
    ]);
    expect(problems(lines('servce: S', 'cases: [{ name: a, script: s }]'))[0]).toEqual({ line: 1, column: 1, message: 'unknown key "servce" in top level — did you mean "service"?' });
    expect(problems(lines('service: S', 'cases: [{ name: a, script: s, expect: { lcal: {} } }]'))[0].message).toBe('unknown key "lcal" in expect — did you mean "local"?');
    expect(problems(lines('service: S', 'cases: [{ name: a, script: s, zzzzzz: 1 }]'))[0].message).toMatch(/^unknown key "zzzzzz" in a case \(keys: name, skip, local,/);
  });

  it('reports wrong types and every problem of the file, in line order', () => {
    expect(
      problems(
        lines(
          'service: S',
          'defaults:',
          '  environment: 2093.0',
          '  timeout: fast',
          '  clock: soon',
          'cases:',
          '  - name: 5',
          '    script: s',
          '    each: { amount: 1 }',
          '    expect:',
          '      local: { total: { $gte: 1, $contain: 2 } }',
          '      path: 3',
          '      warnings: some',
          '      logs: [{ level: loud }]',
        ),
      ),
    ).toEqual([
      { line: 3, column: 16, message: 'environment 2093.0 is read as a number; write the envTypeId in quotes ("2093.0") or a name: development, test, staging, production.' },
      { line: 4, column: 12, message: 'timeout is a number of milliseconds (more than 0).' },
      { line: 5, column: 10, message: 'clock is a date and time such as 2026-01-15T09:00:00Z.' },
      { line: 7, column: 11, message: 'name is text (write "5" in quotes).' },
      { line: 9, column: 21, message: 'each: amount needs a list of values ([1, 10, 1000]).' },
      { line: 11, column: 34, message: 'unknown matcher "$contain" — did you mean "$contains"? (matchers: $any, $absent, $gt, $gte, $lt, $lte, $approx, $contains, $length)' },
      { line: 12, column: 13, message: 'path is text (write "3" in quotes).' },
      { line: 13, column: 17, message: 'warnings is none (no warning allowed) or a list of warnings expected ($contains: …).' },
      { line: 14, column: 23, message: 'level is one of info, debug, warn, error.' },
    ]);
  });

  it('checks the shape: service or process, a target per case, one key per step, stubs', () => {
    expect(problems(lines('cases: [{ name: a, script: s }]'))[0].message).toBe('name the service (service: <name>) or the BPD (process: <name>) the cases run.');
    expect(problems(lines('service: S', 'process: P', 'cases: [{ name: a, script: s }]'))[0]).toEqual({ line: 2, column: 1, message: 'give service or process, not both.' });
    expect(problems(lines('service: S', 'cases: []'))[0].message).toBe('cases is a list with at least one case (- name: …).');
    expect(problems(lines('service: S', 'cases:', '  - name: a'))[0]).toEqual({ line: 3, column: 5, message: 'case "a" runs nothing: give script, preAssignment, postAssignment, gateway, call or steps.' });
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    script: s', '    steps: [{ script: t }]'))[0].message).toBe('give either steps or script, not both.');
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    steps: [{ script: t, gatway: g }]'))[0].message).toBe('unknown key "gatway" in a step — did you mean "gateway"?');
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    steps: [{ script: t, gateway: g }]'))[0].message).toBe('a step names exactly one of script, preAssignment, postAssignment, gateway, call (it names script and gateway).');
    expect(problems(lines('service: S', 'defaults: { services: { A: { returns: 1, calls: [] } } }', 'cases: [{ name: a, script: s }]'))[0].message).toBe('give returns or calls, not both.');
    expect(problems(lines('service: S', 'defaults: { services: { A: {} } }', 'cases: [{ name: a, script: s }]'))[0].message).toBe('the stub of "A" needs returns or calls.');
    expect(problems(lines('service: S', 'cases: [{ name: a, script: s, expect: { throws: { code: X }, error: y } }]'))[0].message).toBe('give throws (a BPM error) or error (a script error), not both.');
  });

  it('refuses two cases with one name (also after each)', () => {
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    script: s', '  - name: a', '    script: s'))).toEqual([
      { line: 5, column: 5, message: 'two cases are named "a"; names must be unique (snapshots and reports use them).' },
    ]);
  });

  it('reads YAML 1.2 core only: no custom tags, unique keys, one document', () => {
    expect(problems(lines('service: !!binary aGVsbG8=', 'cases: [{ name: a, script: s }]'))[0].message).toMatch(/tag/i);
    expect(problems(lines('service: !custom S', 'cases: [{ name: a, script: s }]'))[0].message).toMatch(/tag/i);
    expect(problems(lines('service: S', 'service: T', 'cases: [{ name: a, script: s }]'))[0]).toMatchObject({ line: 2, message: expect.stringMatching(/unique/i) });
    expect(problems(lines('service: S', 'cases: [{ name: a, script: s }]', '---', 'service: T'))[0].message).toMatch(/document/i);
    expect(problems(lines('service: [S', 'cases: x'))[0].line).toBeDefined();
  });

  it('takes anchors and aliases, and checks what an alias stands for', () => {
    const file = parseScenarioYaml(
      lines('service: S', 'cases:', '  - name: a', '    steps: &walk', '      - script: s', '      - gateway: g', '  - name: b', '    steps: *walk', '    local: { x: 1 }'),
      'x.tw.yaml',
    );
    expect(file.scenario.cases[1].steps).toEqual([{ script: 's' }, { gateway: 'g' }]);
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    script: s', '    expect: &e { lcal: 1 }', '  - name: b', '    script: s', '    expect: *e'))).toEqual([
      { line: 5, column: 18, message: 'unknown key "lcal" in expect — did you mean "local"?' },
    ]);
    expect(problems(lines('service: S', 'cases:', '  - name: a', '    script: *nothing'))[0].message).toMatch(/alias|anchor/i);
  });

  it('formats the error as file:line:column: message', () => {
    expect(() => parseScenarioYaml(lines('service: S', 'cases: [{ name: a, script: s, expct: {} }]'), 'tests/x.tw.yaml')).toThrow(
      'tests/x.tw.yaml:2:31: unknown key "expct" in a case — did you mean "expect"?',
    );
  });
});

describe('every problem of a file at once', () => {
  it('reports key, type and cross-case problems together, in line order, and the file is not used', () => {
    const text = lines(
      'service: S',
      'cases:',
      '  - name: a',
      '    scrpt: s',
      '    expect: { local: { total: { $contain: 1 } } }',
      '  - name: b',
      '    script: s',
      '    timeout: soon',
      '  - name: b',
      '    script: s',
    );
    expect(problems(text)).toEqual([
      { line: 3, column: 5, message: 'case "a" runs nothing: give script, preAssignment, postAssignment, gateway, call or steps.' },
      { line: 4, column: 5, message: 'unknown key "scrpt" in a case — did you mean "script"?' },
      { line: 5, column: 33, message: 'unknown matcher "$contain" — did you mean "$contains"? (matchers: $any, $absent, $gt, $gte, $lt, $lte, $approx, $contains, $length)' },
      { line: 8, column: 14, message: 'timeout is a number of milliseconds (more than 0).' },
      { line: 9, column: 5, message: 'two cases are named "b"; names must be unique (snapshots and reports use them).' },
    ]);
    expect(() => parseScenarioYaml(text, 'x.tw.yaml')).toThrow(TwMockScenarioFileError);
  });
});

describe('YAML syntax errors in plain words', () => {
  const one = (...l: string[]) => {
    const p = problems(lines(...l));
    expect(p).toHaveLength(1);
    return p[0];
  };

  it('a key indented more than the one above: the line itself, the line before, a ^ under the column', () => {
    const p = one('service: A', 'cases:', '  - name: a', '     script: B');
    expect(p).toMatchObject({ line: 4, column: 6, message: 'this line is indented more than the key above it: the keys of one map (and of one case) start at the same column.' });
    expect(p.excerpt).toEqual(['3 |   - name: a', '4 |      script: B', '  |      ^']);
    // Two parser errors at one place: one problem; the parser's own words kept for --verbose.
    expect(p.parser).toEqual(['Nested mappings are not allowed in compact mappings (BLOCK_AS_IMPLICIT_KEY)', 'Implicit keys need to be on a single line (MULTILINE_IMPLICIT_KEY)']);
  });

  it('no space after ":"', () => {
    expect(one('service: A', 'cases:', '  - name:a', '    script: B')).toMatchObject({ line: 3, column: 10, message: '\':\' needs a space after it: write "name: …", not "name:…".' });
    expect(one('service: A', 'cases:', '  - name: a', '    script:B', '    expect: { path: x }')).toMatchObject({ line: 4, column: 12 });
  });

  it('a map inside { } without braces of its own, and unquoted text holding ": "', () => {
    expect(one('service: A', 'cases:', '  - name: a', '    script: B', '    expect: { local: total: 1 }').message).toBe(
      'inside { }, a value that is itself a map needs braces of its own ({ local: { total: 1 } }), or write the map as indented lines.',
    );
    expect(one('service: A', 'cases:', '  - name: a', '    skip: needs: a value', '    script: B')).toMatchObject({
      line: 4,
      column: 11,
      message: 'the value holds \':\' followed by a space, so YAML reads another key: put the text in quotes ("needs: a value").',
    });
  });

  it('a tab, a quote or a { not closed, a case not under the one before', () => {
    expect(one('service: A', 'cases:', '\t- name: a').message).toBe('a tab is used for indentation: YAML takes spaces only.');
    expect(one('service: A', 'cases:', '  - name: "a', '    script: B').message).toMatch(/^a quote is not closed/);
    expect(one('service: A', 'cases:', '  - name: a', '    local: { a: 1', '    script: B').message).toMatch(/^a \{ is not closed/);
    expect(one('service: A', 'cases:', '  - name: a', '    script: B', '   expect: {}').message).toMatch(/^the indentation does not match the lines above/);
    expect(one('service: A', 'cases:', '  - name: "a: b" renamed', '    script: B')).toMatchObject({ line: 3, column: 18, message: 'text after a closing quote: put all of the text inside the quotes (name: "a: b more").' });
  });

  it('shows the excerpt on the terminal, the parser message with --verbose, and counts the file in the coverage line', async () => {
    const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const { syntheticTwxBytes } = await import('twx-kit/testing');
    const { runCli } = await import('../src/index');
    const dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-yaml-'));
    try {
      mkdirSync(path.join(dir, 'exports'));
      mkdirSync(path.join(dir, 'tests'));
      writeFileSync(path.join(dir, 'exports', 'a.twx'), await syntheticTwxBytes({ scripting: true, scenarios: true }));
      writeFileSync(path.join(dir, 'tests', 'bad.tw.yaml'), lines('service: Quote Order', 'cases:', '  - name:a', '    script: Validate'));
      writeFileSync(path.join(dir, 'tests', 'good.tw.yaml'), lines('service: Quote Order', 'cases:', '  - name: a', '    local: { amount: 1 }', '    script: Validate', '    expect: { local: { amount: 1 } }'));
      const run = async (...argv: string[]) => {
        let out = '';
        const code = await runCli(['test', '--no-results', ...argv], { stdout: (t) => (out += t), stderr: (t) => (out += t) }, { cwd: dir });
        return { code, out };
      };
      const plain = await run();
      expect(plain.code).toBe(2);
      expect(plain.out).toContain(['tests/bad.tw.yaml', '  ✗ line 3:10: \':\' needs a space after it: write "name: …", not "name:…".', '      2 | cases:', '      3 |   - name:a', '        |          ^', ''].join('\n'));
      expect(plain.out).not.toContain('parser:');
      expect(plain.out).toContain('Coverage: 1/3 scripts, 0/2 gateway flows (run with --report for details; 1 file could not be read; its objects are not counted)');
      expect((await run('--verbose')).out).toContain('    parser: Implicit keys need to be on a single line (MULTILINE_IMPLICIT_KEY)\n');
      const json = await run('--json');
      expect(JSON.parse(json.out).files[0].problems).toEqual([{ line: 3, column: 10, message: '\':\' needs a space after it: write "name: …", not "name:…".' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
