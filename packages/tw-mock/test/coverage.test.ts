// Coverage on the synthetic export: what a scenario's cases ran of service
// "Quote Order" (three server scripts; gateway Large? with the flow "large"
// and the default flow "small"), with one script that never runs and one
// flow that is never taken; which flows count; the totals and the line of
// the terminal summary.

import type { TwxService } from 'twx-kit';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { coverableFlowsOf, coverageLine, coverageOf, coveragePercent, loadTwx, runScenario, totalCoverage, type ObjectCoverage, type TwMockApp } from '../src/index';

let app: TwMockApp;

beforeAll(async () => {
  app = await loadTwx(await syntheticTwxBytes({ scripting: true, scenarios: true }));
});

const STUB = { 'Get Customer': { returns: { customer: { name: 'Alice' } } } };

describe('coverageOf', () => {
  it('counts the scripts a case ran and the flows a decision took; lists the rest', () => {
    const quote = app.service('Quote Order');
    const run = runScenario(app, {
      service: 'Quote Order',
      defaults: { services: STUB },
      cases: [
        // Validate and Compute Quote run; Look Up Customer never does.
        { name: 'small', local: { amount: 10 }, steps: [{ script: 'Validate' }, { script: 'Compute Quote' }, { gateway: 'Large?' }], expect: { path: 'Auto Approve' } },
        { name: 'negative', local: { amount: -1 }, script: 'Validate', expect: { throws: { code: 'INVALID_AMOUNT' } } },
      ],
    });
    expect(run.passed).toBe(2);
    const c = coverageOf(quote.model, run.cases.flatMap((x) => x.ran));
    expect(c.scripts).toEqual({ covered: 2, total: 3 });
    expect(c.assignments).toEqual({ covered: 0, total: 0 });
    expect(c.flows).toEqual({ covered: 1, total: 2 });
    expect(c.notRun).toEqual([{ kind: 'script', node: { name: 'Look Up Customer', id: expect.any(String) } }]);
    expect(c.notTaken).toHaveLength(1);
    expect(c.notTaken[0]).toMatchObject({ gateway: { name: 'Large?' }, flow: { name: 'large', targetName: 'Review', isDefault: false } });
  });

  it('counts a script that failed as run, and nothing of a skipped case or a gateway that threw', () => {
    const ship = app.service('Ship Order');
    const run = runScenario(app, {
      service: 'Ship Order',
      cases: [
        { name: 'fails', script: 'Fail', expect: { error: 'missingHelper' } },
        { name: 'later', skip: 'not yet', script: 'Log Step' },
      ],
    });
    const c = coverageOf(ship.model, run.cases.flatMap((x) => x.ran));
    expect(c.scripts.covered).toBe(1);
    expect(c.notRun.map((s) => s.node.name)).not.toContain('Fail');
    expect(c.flows.covered).toBe(0);
  });

  it('nothing ran: everything is listed', () => {
    const quote = app.service('Quote Order');
    const c = coverageOf(quote.model, []);
    expect(c.scripts).toEqual({ covered: 0, total: 3 });
    expect(c.notRun.map((s) => s.node.name)).toEqual(['Validate', 'Look Up Customer', 'Compute Quote']);
    expect(c.notTaken.map((f) => f.flow.targetName)).toEqual(['Review', 'Auto Approve']);
  });
});

describe('coverableFlowsOf', () => {
  const model = (flows: Array<{ id: string; condition?: string; isDefault?: boolean }>) =>
    ({
      kind: 'service',
      serviceType: 'serviceFlow',
      name: 'S',
      id: 's',
      nodes: [
        { kind: 'gateway', gatewayType: 'exclusive', id: 'g', name: 'G?' },
        ...flows.map((f) => ({ kind: 'script', id: `t-${f.id}`, name: `T ${f.id}` })),
      ],
      flows: flows.map((f) => ({ id: f.id, name: f.id, sourceId: 'g', targetId: `t-${f.id}`, isDefault: f.isDefault ?? false, ...(f.condition !== undefined ? { condition: { text: f.condition } } : {}) })),
    }) as unknown as TwxService;

  it('counts the flows with a condition and the default flow', () => {
    expect(coverableFlowsOf(model([{ id: 'a', condition: 'tw.local.x > 1' }, { id: 'c', condition: 'tw.local.x < 0' }, { id: 'd', isDefault: true }])).map((f) => f.flow.id)).toEqual(['a', 'c', 'd']);
  });

  it('leaves out a non-default flow without a condition (an empty one counts as none), and the default flow it keeps a decision from', () => {
    expect(coverableFlowsOf(model([{ id: 'a', condition: 'tw.local.x > 1' }, { id: 'b' }, { id: 'd', isDefault: true }])).map((f) => f.flow.id)).toEqual(['a']);
    expect(coverableFlowsOf(model([{ id: 'a', condition: 'tw.local.x > 1' }, { id: 'b', condition: '  ' }, { id: 'd', isDefault: true }])).map((f) => f.flow.id)).toEqual(['a']);
  });

  it('counts nothing of a gateway without a condition (a merge)', () => {
    expect(coverableFlowsOf(model([{ id: 'a' }]))).toEqual([]);
  });
});

describe('totals', () => {
  const object = (scripts: [number, number], assignments: [number, number], flows: [number, number]): ObjectCoverage => ({
    twx: 'exports/A.twx',
    kind: 'service',
    name: 'S',
    id: 's',
    tested: true,
    scripts: { covered: scripts[0], total: scripts[1] },
    assignments: { covered: assignments[0], total: assignments[1] },
    flows: { covered: flows[0], total: flows[1] },
    notRun: [],
    notTaken: [],
  });

  it('adds up the objects; the line counts scripts and pre/post assignments together', () => {
    const total = totalCoverage([object([3, 5], [1, 2], [4, 6]), object([10, 13], [0, 0], [5, 9])]);
    expect(total.scripts).toEqual({ covered: 13, total: 18 });
    expect(total.assignments).toEqual({ covered: 1, total: 2 });
    expect(total.flows).toEqual({ covered: 9, total: 15 });
    expect(coverageLine(total)).toBe('Coverage: 14/20 scripts, 9/15 gateway flows');
  });

  it('percentages round down and are null when there is nothing to count', () => {
    expect(coveragePercent({ covered: 199, total: 200 })).toBe(99);
    expect(coveragePercent({ covered: 1, total: 3 })).toBe(33);
    expect(coveragePercent({ covered: 0, total: 0 })).toBeNull();
  });
});
