// runScenario on the synthetic export (scripting and scenarios): cases,
// steps, each, service stubs and calls, the clock, BPM and script errors,
// paths, logs, warnings and snapshots.

import { syntheticTwxBytes } from 'twx-kit/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { expandCases, loadTwx, runScenario, type CaseResult, type Scenario, type ScenarioCase, type TwMockApp } from '../src/index';

let app: TwMockApp;

beforeAll(async () => {
  app = await loadTwx(await syntheticTwxBytes({ scripting: true, scenarios: true }));
});

const quote = (cases: ScenarioCase[], defaults: Scenario['defaults'] = {}): CaseResult[] =>
  runScenario(app, { service: 'Quote Order', defaults: { clock: '2026-01-15T09:00:00Z', services: { 'Get Customer': { returns: { customer: { name: 'Alice' } } } }, ...defaults }, cases }).cases;

const one = (c: ScenarioCase, defaults?: Scenario['defaults']) => quote([c], defaults)[0];

const FULL = ['Validate', 'Look Up Customer', 'Compute Quote'].map((script) => ({ script })).concat([{ gateway: 'Large?' } as never]);

describe('runScenario', () => {
  it('runs the example of the README: a script, then a gateway', () => {
    const result = runScenario(app, {
      service: 'Price Order',
      cases: [
        { name: 'surcharge', local: { amount: 100 }, script: 'Compute Total', expect: { local: { total: 120 } } },
        { name: 'unpriced', local: { amount: 0 }, steps: [{ script: 'Compute Total' }, { gateway: 'Has Total?' }], expect: { path: 'Unpriced' } },
        { name: 'priced', local: { amount: 1 }, steps: [{ script: 'Compute Total' }, { gateway: 'Has Total?' }], expect: { path: 'Unpriced' } },
      ],
    });
    expect(result.object).toEqual({ kind: 'service', name: 'Price Order', id: '1.00000000-0000-4000-8000-000000000002' });
    expect(result.cases.map((c) => c.status)).toEqual(['passed', 'passed', 'failed']);
    expect([result.passed, result.failed, result.errors]).toEqual([2, 1, 0]);
    expect(result.cases[2].failures).toEqual(['Has Total? went to "Priced", expected "Unpriced".']);
    expect(result.cases[2].details).toEqual(['tested: tw.local.total > 0 → true', '"Unpriced" is the default flow: adjust local so that no condition holds']);
    expect(result.cases[2].plainDetails).toEqual(['"Unpriced" is the default flow: adjust local so that no condition holds']);
    expect(result.cases[2].ran.map((r) => [r.kind, r.node.name, r.flow?.targetName])).toEqual([
      ['script', 'Compute Total', undefined],
      ['gateway', 'Has Total?', 'Priced'],
    ]);
  });

  it('accepts a flow name as the path, and a list for every gateway', () => {
    const r = one({ name: 'p', local: { amount: 2000, customerId: 'c1' }, steps: FULL, expect: { path: 'large' } });
    expect(r.status).toBe('passed');
    expect(one({ name: 'p', local: { amount: 2, customerId: 'c1' }, steps: FULL, expect: { path: ['Auto Approve'] } }).status).toBe('passed');
    const wrong = one({ name: 'p', local: { amount: 2, customerId: 'c1' }, steps: FULL, expect: { path: 'Nowhere' } });
    expect(wrong.details).toEqual([
      'tested: tw.local.total > 1000 → false',
      'no condition held: the default flow "small" was taken',
      'Large? has no flow or target named "Nowhere"; its targets: "Review", "Auto Approve"',
    ]);
  });

  it('merges defaults deeply and lets the case win', () => {
    const [c] = expandCases({
      service: 'x',
      defaults: { environment: 'test', local: { a: 1, nested: { x: 1, y: 2 } }, system: { process: { instanceId: '9' } }, services: { A: { returns: 1 }, B: { returns: 2 } } },
      cases: [{ name: 'c', script: 's', local: { nested: { y: 3 } }, services: { B: { returns: 3 } }, environment: 'production' }],
    });
    expect(c).toMatchObject({ environment: 'production', local: { a: 1, nested: { x: 1, y: 3 } }, system: { process: { instanceId: '9' } }, services: { A: { returns: 1 }, B: { returns: 3 } } });
  });

  it('expands each into one case per value (every combination), with the value in the name', () => {
    const names = expandCases({ service: 'x', cases: [{ name: 'each', script: 's', each: { amount: [1, 10], rush: [true, false] }, local: { region: 'EU' } }] }).map((c) => [c.name, c.local]);
    expect(names).toEqual([
      ['each (amount: 1, rush: true)', { region: 'EU', amount: 1, rush: true }],
      ['each (amount: 1, rush: false)', { region: 'EU', amount: 1, rush: false }],
      ['each (amount: 10, rush: true)', { region: 'EU', amount: 10, rush: true }],
      ['each (amount: 10, rush: false)', { region: 'EU', amount: 10, rush: false }],
    ]);
    const run = runScenario(app, { service: 'Price Order', cases: [{ name: 'each', each: { amount: [1, 10, 1000] }, script: 'Compute Total', expect: { local: { total: { $gt: 0 } } } }] });
    expect(run.cases.map((c) => [c.name, c.status])).toEqual([
      ['each (amount: 1)', 'passed'],
      ['each (amount: 10)', 'passed'],
      ['each (amount: 1000)', 'passed'],
    ]);
  });

  it('runs each case on a tw of its own: one that fails does not stop the next', () => {
    const results = quote([
      { name: 'a', local: { amount: -1 }, script: 'Validate', expect: { local: { total: 1 } } },
      { name: 'b', local: { amount: 2, customerId: 'c1' }, steps: FULL, expect: { local: { total: 2.4 } } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['failed', 'passed']);
  });

  it('filters cases by name (any case)', () => {
    const result = runScenario(app, { service: 'Price Order', cases: [{ name: 'Alpha', script: 'Compute Total', local: { amount: 1 } }, { name: 'beta', script: 'Compute Total', local: { amount: 1 } }] }, { filter: 'ALP' });
    expect(result.cases.map((c) => c.name)).toEqual(['Alpha']);
    expect(result.filteredOut).toBe(1);
  });
});

describe('errors', () => {
  it('expects a BPM error by code and a part of its message', () => {
    expect(one({ name: 't', local: { amount: -1 }, script: 'Validate', expect: { throws: { code: 'INVALID_AMOUNT', message: 'negative' } } }).status).toBe('passed');
    const wrong = one({ name: 't', local: { amount: -1 }, script: 'Validate', expect: { throws: { code: 'OTHER' } } });
    expect(wrong.failures).toEqual(['The BPM error code is "INVALID_AMOUNT", expected "OTHER".']);
    expect(wrong.thrown).toMatchObject({ code: 'INVALID_AMOUNT', message: 'The amount must not be negative.', node: 'Validate' });
    const none = one({ name: 't', local: { amount: 1 }, script: 'Validate', expect: { throws: { code: 'INVALID_AMOUNT' } } });
    expect(none.failures).toEqual(['Expected the BPM error "INVALID_AMOUNT" (tw.system.throwError), but no error was thrown.']);
  });

  it('fails a case on a BPM error it does not expect, and says how to expect it', () => {
    const r = one({ name: 't', local: { amount: -1 }, script: 'Validate', expect: { local: {} } });
    expect(r.failures).toEqual(['BPM error "INVALID_AMOUNT" (The amount must not be negative.) was thrown by "Validate"; to expect it, write expect: { throws: { code: INVALID_AMOUNT } }.']);
  });

  it('names the script, the line and the message of a script error, and quotes the line for the terminal', () => {
    const run = runScenario(app, { service: 'Ship Order', cases: [{ name: 'f', script: 'Fail', expect: { local: {} } }, { name: 'g', script: 'Fail', expect: { error: 'missingHelper is not defined' } }] });
    const [f, g] = run.cases;
    expect(f.failures).toEqual(['Script "Fail" of service "Ship Order" failed at line 2: missingHelper is not defined']);
    expect(f.details).toEqual(['2 | missingHelper(weight);']);
    expect(f.plainDetails).toEqual([]); // the quoted line is code: not for a report
    expect(f.scriptError).toMatchObject({ object: 'Ship Order', node: 'Fail', kind: 'server', line: 2, message: 'missingHelper is not defined' });
    expect(f.ran[0].outcome).toBe('scriptError');
    expect(g.status).toBe('passed');
  });

  it('gives the status error to a case that names a node that does not exist, with the closest names', () => {
    const r = one({ name: 't', script: 'Validat', expect: { local: {} } });
    expect(r.status).toBe('error');
    expect(r.errorAt).toEqual(['cases', 0, 'script']);
    expect(r.failures[0]).toContain('Closest names: "Validate"');
    const missing = runScenario(app, { service: 'Quote Ordr', cases: [{ name: 'x', script: 'Validate' }] });
    expect(missing.cases[0]).toMatchObject({ status: 'error', errorAt: ['service'] });
    expect(missing.cases[0].failures[0]).toContain('Closest names: "Quote Order"');
  });

  it('applies the case timeout to all its steps', () => {
    const r = runScenario(app, { service: 'Price Order', cases: [{ name: 't', timeout: 50, local: { amount: 1 }, script: 'Compute Total', expect: { local: { total: 1.2 } } }] }).cases[0];
    expect(r.status).toBe('passed');
  });
});

describe('service stubs', () => {
  it('returns the stub, records each call and checks count and inputs', () => {
    const r = one({
      name: 's',
      local: { amount: 2000, customerId: 'c1' },
      steps: FULL,
      expect: {
        local: { customerName: 'Alice', total: 2400, quotedAt: '2026-01-15T09:00:00.000Z' },
        calls: { 'Get Customer': { count: 1, inputs: { id: 'c1' } } },
        logs: [{ level: 'info', $contains: 'Alice' }, { message: 'quoted 2400' }],
        warnings: 'none',
        path: 'Review',
      },
    });
    expect(r.failures).toEqual([]);
    expect(r.calls).toEqual([{ service: 'Get Customer', inputs: { id: 'c1' } }]);
  });

  it('answers with the first call stub whose when matches, and says when none does', () => {
    const services = { 'Get Customer': { calls: [{ when: { id: 'c1' }, returns: { customer: { name: 'Alice' } } }, { when: { id: { $contains: 'b' } }, returns: { customer: { name: 'Bob' } } }] } };
    expect(one({ name: 's', services, local: { customerId: 'bb' }, script: 'Look Up Customer', expect: { local: { customerName: 'Bob' } } }).status).toBe('passed');
    const r = one({ name: 's', services, local: { customerId: 'c9' }, script: 'Look Up Customer', expect: { local: { customerName: 'Alice' } } });
    expect(r.failures).toEqual(['Script "Look Up Customer" of service "Quote Order": "Get Customer" was called with {"id":"c9"}; no stub matched (its stubs expect {"id":"c1"}, {"id":{"$contains":"b"}}).']);
  });

  it('says how to add a stub for a service without one', () => {
    const r = one({ name: 's', local: { customerId: 'c1' }, script: 'Look Up Customer', expect: { local: {} } }, { services: {} });
    expect(r.failures[0]).toContain('the script called service "Get Customer", which has no stub: add services: { "Get Customer": { returns: … } }');
  });

  it('fails on the count, on inputs no call had, and on a log or warning that is not there', () => {
    const r = one({
      name: 's',
      local: { amount: 2, customerId: 'c1' },
      steps: FULL,
      expect: { calls: { 'Get Customer': { count: 2, inputs: { id: 'c2' } }, Other: { count: 0 } }, logs: [{ level: 'error' }], warnings: [{ $contains: 'renamed' }] },
    });
    expect(r.failures).toEqual([
      'No log matches level error; logs: info "customer Alice"; info "quoted 2.4".',
      'No warning matches { $contains: "renamed" }; there were none.',
      '"Get Customer" was called once, expected 2 times.',
      'No call of "Get Customer" had inputs matching {"id":"c2"}; calls: {"id":"c1"}.',
    ]);
  });

  it('fails warnings: none on a warning', () => {
    const r = runScenario(app, { service: 'Price Order', cases: [{ name: 'w', local: { amount: 1 }, script: 'Compute Total', expect: { warnings: 'none' } }] }).cases[0];
    expect(r.failures[0]).toMatch(/^Expected no warnings, got 2: service "Price Order": signature not readable, undeclared-name check off .* \| service "Price Order": tw.local.amount is given but not declared/);
  });
});

describe('snapshots in runScenario', () => {
  const cases: ScenarioCase[] = [{ name: 'snap', local: { amount: 2000, customerId: 'c1' }, steps: FULL }];

  it('records the last tw.local (sorted, dates as ISO text), the path, the calls; never the logs', () => {
    const r = quote(cases)[0];
    expect(r.snapshotStatus).toBe('missing');
    expect(r.notes).toEqual(['no expectation and no snapshot: tw-mock test records one (runScenario: pass writeNewSnapshots or updateSnapshots and store result.snapshot).']);
    const first = runScenario(app, { service: 'Quote Order', defaults: { clock: '2026-01-15T09:00:00Z', services: { 'Get Customer': { returns: { customer: { name: 'Alice' } } } } }, cases }, { writeNewSnapshots: true }).cases[0];
    expect(first).toMatchObject({ status: 'passed', snapshotStatus: 'written', notes: [] });
    expect(r.snapshot).toEqual({
      local: { amount: 2000, customerId: 'c1', customerName: 'Alice', quotedAt: '2026-01-15T09:00:00.000Z', total: 2400 },
      path: ['Review'],
      calls: { 'Get Customer': [{ id: 'c1' }] },
    });
    expect(Object.keys(r.snapshot.local)).toEqual(['amount', 'customerId', 'customerName', 'quotedAt', 'total']);
  });

  it('compares with a stored snapshot and names each change; --ci fails without one', () => {
    const stored = new Map([['snap', { local: { amount: 2000, customerId: 'c1', customerName: 'Alice', quotedAt: '2026-01-15T09:00:00.000Z', total: 2500 }, path: ['Auto Approve'] }]]);
    const r = runScenario(app, { service: 'Quote Order', defaults: { clock: '2026-01-15T09:00:00Z', services: { 'Get Customer': { returns: { customer: { name: 'Alice' } } } } }, cases }, { snapshots: stored }).cases[0];
    expect(r.status).toBe('failed');
    expect(r.snapshotChanges).toEqual(['tw.local.total changed: 2500 → 2400', 'path changed: ["Auto Approve"] → ["Review"]', 'Get Customer is now called once (it was not called).']);
    expect(r.failures[r.failures.length - 1]).toBe('If this change is intended, run: tw-mock test --update-snapshots --filter "snap" (or add an expect to the case).');
    // A stored snapshot is never replaced without updateSnapshots, also with writeNewSnapshots.
    const again = runScenario(app, { service: 'Quote Order', defaults: { clock: '2026-01-15T09:00:00Z', services: { 'Get Customer': { returns: { customer: { name: 'Alice' } } } } }, cases }, { snapshots: stored, writeNewSnapshots: true }).cases[0];
    expect(again).toMatchObject({ status: 'failed', snapshotStatus: 'changed' });
    const ci = runScenario(app, { service: 'Quote Order', defaults: { clock: '2026-01-15T09:00:00Z', services: { 'Get Customer': { returns: { customer: { name: 'Alice' } } } } }, cases }, { ci: true, writeNewSnapshots: true }).cases[0];
    expect(ci).toMatchObject({ status: 'failed', snapshotStatus: 'missing' });
    expect(ci.failures[0]).toBe('no expectation and no snapshot: with --ci no snapshot is written. Run tw-mock test to record it and commit the snapshot file (or add an expect to the case).');
  });

  it('records a BPM error, and fails (never records) a script error', () => {
    const thrown = one({ name: 'x', local: { amount: -1 }, script: 'Validate' });
    expect(thrown).toMatchObject({ status: 'passed', snapshot: { throws: { code: 'INVALID_AMOUNT', message: 'The amount must not be negative.' } } });
    const failed = runScenario(app, { service: 'Ship Order', cases: [{ name: 'f', script: 'Fail' }] }, { updateSnapshots: true }).cases[0];
    expect(failed.status).toBe('failed');
  });
});

describe('each in case names', () => {
  it('writes empty text, spaces, null and text that looks like another type in quotes; plain text as it is', () => {
    const names = expandCases({ service: 'x', cases: [{ name: 'e', script: 's', each: { v: ['', 'pending', 'two words', ' lead', null, '100', 'true', 'null', 5, true, ['a'], { k: 1 }] } }] }).map((c) => c.name);
    expect(names).toEqual([
      'e (v: "")',
      'e (v: pending)',
      'e (v: "two words")',
      'e (v: " lead")',
      'e (v: null)',
      'e (v: "100")',
      'e (v: "true")',
      'e (v: "null")',
      'e (v: 5)',
      'e (v: true)',
      'e (v: ["a"])',
      'e (v: {"k":1})',
    ]);
  });
});
