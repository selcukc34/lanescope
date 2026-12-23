// tw-mock on twx-kit's synthetic export: the spike's "Price Order" run, and
// the `scripting` objects (pre/post, EPVs, environment variables, business
// objects, lists, BPD assignments, gateway rules).

import { BPD_ID, DISPATCH_BPD_ID, HELPER_A_ID, HELPER_B_ID, PRICE_SERVICE_ID, SHIP_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { epvValues } from './epvValues';
import { isTwList, loadTwx, runScript, TwMockBpmError, TwMockError, TwMockFatalError, TwMockLookupError, TwMockNotMockedError, TwMockScriptError, twWarnings, type TwMockApp } from '../src/index';

let app: TwMockApp;

function thrownBy(fn: () => unknown): Error {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('nothing thrown');
}

beforeAll(async () => {
  app = await loadTwx(await syntheticTwxBytes({ scripting: true, extended: true }));
});

describe('Price Order (the spike)', () => {
  it('runs Compute Total: amount 100 gives total 120', () => {
    const svc = app.service('Price Order');
    const tw = svc.createTw({ local: { amount: 100 } });
    const result = svc.script('Compute Total').run(tw);
    expect(tw.local.total).toBe(120);
    expect(result.logs).toEqual([]);
  });

  it('decides Has Total?: Priced when the total is positive, else the default flow Unpriced', () => {
    const svc = app.service('Price Order');
    const priced = svc.gateway('Has Total?').decide(svc.createTw({ local: { total: 120 } }));
    expect(priced).toMatchObject({ id: 'svc:flow:priced', targetId: 'svc:priced', targetName: 'Priced', isDefault: false });
    expect(priced.tested).toHaveLength(1);
    const unpriced = svc.gateway('Has Total?').decide(svc.createTw({ local: { total: 0 } }));
    expect(unpriced).toMatchObject({ id: 'svc:flow:unpriced', targetName: 'Unpriced', isDefault: true });
  });

  it('warns about a local the service does not declare (Price Order has no BPMN2 signature in the synthetic export)', () => {
    const tw = app.service('Price Order').createTw({ local: { amount: 100 } });
    expect(twWarnings(tw)).toEqual([
      'service "Price Order": signature not readable, undeclared-name check off (twx-kit reads no input and no output for it: a script may use any tw.local name here, though BAW stops one that is not declared).',
      'service "Price Order": tw.local.amount is given but not declared as an input, output or private variable.',
    ]);
    expect('discount' in tw.local && tw.local.discount).toBeUndefined();
  });
});

describe('Date variables given as text', () => {
  it('a declared Date input or output given as ISO text holds a Date (YAML has no dates); other text stays text', async () => {
    const quote = await loadTwx(await syntheticTwxBytes({ scripting: true, scenarios: true }));
    const svc = quote.service('Quote Order');
    const tw = svc.createTw({ local: { quotedAt: '2026-01-01T09:00:00.000Z', customerId: '2026-01-01' } });
    expect(tw.local.quotedAt).toBeInstanceOf(Date);
    expect((tw.local.quotedAt as Date).toISOString()).toBe('2026-01-01T09:00:00.000Z');
    expect(tw.local.customerId).toBe('2026-01-01');
    expect(svc.createTw({ local: { quotedAt: 'tomorrow' } }).local.quotedAt).toBe('tomorrow');
  });

  it('a Date field of a business object given as text holds a Date', () => {
    const tw = app.service('Ship Order').createTw({ local: { parcel: { weight: 1, shippedAt: '2026-01-02' } } });
    expect(tw.local.parcel.shippedAt).toBeInstanceOf(Date);
    expect(tw.local.parcel.weight).toBe(1);
  });
});

describe('tw.local from the declarations', () => {
  it('applies defaults in declaration order (they can use tw), keeps given values, undefined otherwise (a service, as on BAW)', () => {
    const svc = app.service('Ship Order');
    const tw = svc.createTw({ local: { weight: 10, rush: true } });
    expect(tw.local.weight).toBe(10);
    expect(tw.local.rush).toBe(true);
    // Input default "EU", then the private variable of the same name with default "US".
    expect(tw.local.region).toBe('US');
    expect(tw.local.count).toBe(2);
    for (const name of ['items', 'cost', 'tags', 'notes', 'label', 'parcel']) {
      expect(name in tw.local && tw.local[name], name).toBeUndefined();
    }
    expect(twWarnings(tw)).toEqual(['service "Ship Order": tw.local.region is declared more than once (input, private); defaults apply in that order, the last one wins.']);
  });

  it('evaluates an input default only when the caller gives no value', () => {
    const svc = app.service('Ship Order');
    expect(svc.createTw().local.count).toBe(1);
    expect(svc.createTw({ local: { region: 'APAC', count: 7 } }).local).toMatchObject({ region: 'APAC', count: 7 });
  });

  it('makes given arrays into lists', () => {
    const tw = app.service('Ship Order').createTw({ local: { items: ['a', 'b'] } });
    expect(isTwList(tw.local.items)).toBe(true);
    expect(tw.local.items.listLength).toBe(2);
    expect(JSON.stringify(tw.local.items)).toBe('["a","b"]');
  });
});

describe('Ship Order: scripts, EPVs, environment variables, objects and lists', () => {
  it('runs Prepare with its pre- and post-assignment scripts', () => {
    const svc = app.service('Ship Order');
    const tw = svc.createTw({ local: { weight: 4 }, environment: 'production', system: { process: { instanceId: '42' } } });
    svc.preAssignment('Prepare').run(tw);
    expect(tw.local.count).toBe(2);
    const result = svc.script('Prepare').run(tw);
    expect(tw.local.cost).toBe(20);
    expect(tw.local.parcel).toEqual({ weight: 4, contents: null, status: 'ready', pieces: 3, shippedAt: null });
    expect(tw.local.tags.listToNativeArray()).toEqual(['US']);
    expect(tw.local.label).toBe('https://example.test/42');
    expect(result.logs).toEqual([{ level: 'debug', message: 'cost 20' }]);
    expect(svc.postAssignment('Prepare').run(tw).logs).toEqual([{ level: 'info', message: 'prepared 2' }]);
  });

  it('reads EPV defaults by type, with every EPV of the export', () => {
    const tw = app.service('Ship Order').createTw();
    // Each value a TwEpvVariable, as on BAW: its typed value under it.
    expect(epvValues(tw.epv.ShippingRules)).toEqual({ ratePerKg: 2.5, maxItems: 3, express: true, carrier: ' Quick Parcel ', startDate: '2024-01-01' });
    // The extended objects' EPV, not linked to this service.
    expect(epvValues(tw.epv['Shipping Settings'])).toEqual({ carrier: ' Fast Freight ', maxParcels: 10 });
    expect(app.warnings).toContain('EPV ShippingRules.startDate: values of type Date are not converted; the default is kept as text.');
  });

  it('merges options.epv and options.env over the export values', () => {
    const tw = app.service('Ship Order').createTw({ epv: { ShippingRules: { ratePerKg: 1 } }, env: { MAX_TRIES: '9' } });
    expect(epvValues(tw.epv.ShippingRules)).toMatchObject({ ratePerKg: 1, maxItems: 3 });
    expect(tw.env).toMatchObject({ MAX_TRIES: '9', SHIP_URL: '' });
  });

  it('chooses environment variable values by environment type: a name, an id, or the default', () => {
    const svc = app.service('Ship Order');
    expect(svc.createTw().env.SHIP_URL).toBe('');
    expect(svc.createTw({ environment: 'development' }).env.SHIP_URL).toBe('https://dev.example.test');
    expect(svc.createTw({ environment: 'Test' }).env.SHIP_URL).toBe('https://test.example.test');
    expect(svc.createTw({ environment: '2093.3' }).env.SHIP_URL).toBe('https://example.test');
    // Staging has no value of its own: the default.
    expect(svc.createTw({ environment: 'staging' }).env).toMatchObject({ SHIP_URL: '', MAX_TRIES: '4' });
    expect(svc.createTw({ environment: '2093.9' }).env.CARRIER_URL).toBe('');
  });

  it('names the script, the node and the line of an error', () => {
    const svc = app.service('Ship Order');
    let err: TwMockScriptError | undefined;
    try {
      svc.script('Fail').run(svc.createTw({ local: { weight: 1 } }));
    } catch (e) {
      err = e as TwMockScriptError;
    }
    expect(err).toBeInstanceOf(TwMockScriptError);
    expect(err).toMatchObject({ object: 'Ship Order', node: 'Fail', kind: 'server', line: 2, filename: 'Ship Order/Fail/server' });
    expect(err?.message).toBe('Ship Order/Fail/server:2: missingHelper is not defined');
  });

  it('throws TwMockNotMockedError for a tw.system path the test did not pass', () => {
    const svc = app.service('Ship Order');
    // tw.system.process is undefined in a service flow run on its own (as on BAW); a test passes it to stand for a call from a process.
    const tw = svc.createTw({ system: { process: { name: 'Ship Order' } } });
    delete (tw.system.process as Record<string, unknown>).instanceId;
    try {
      svc.script('Prepare').run(tw);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TwMockScriptError);
      expect((e as TwMockScriptError).cause).toBeInstanceOf(TwMockNotMockedError);
      expect((e as Error).message).toBe(
        'Ship Order/Prepare/server:6: tw.system.process.instanceId is not mocked. Pass system: { process: { instanceId: … } } to createTw.',
      );
    }
  });
});

describe('BPM errors and service stubs through an export', () => {
  it('throws the code of tw.system.throwError out of a script of the export', () => {
    const svc = app.service('Ship Order');
    const tw = svc.createTw({ local: { weight: 1 }, system: { process: { name: 'Ship Order' } } });
    expect(() => svc.script('Fail').run(tw)).toThrow(TwMockScriptError);
    const err = (() => {
      try {
        runScript(tw, 'tw.system.throwError("NO_CARRIER", "no carrier for " + tw.system.process.name);', { name: 'Ship Order' });
      } catch (e) {
        return e as TwMockBpmError;
      }
      return undefined;
    })();
    expect(err).toBeInstanceOf(TwMockBpmError);
    expect(err).toMatchObject({ code: 'NO_CARRIER', errorMessage: 'no carrier for Ship Order' });
  });

  it('calls an executeServiceByName stub the test passes to createTw', () => {
    const tw = app.service('Ship Order').createTw({ system: { executeServiceByName: (name: string) => ({ name }) } });
    runScript(tw, 'tw.local.label = tw.system.executeServiceByName("Helper", {}).name;');
    expect(tw.local.label).toBe('Helper');
  });
});

describe('service gateways', () => {
  it('tests conditions in conditionOrder, not document order: the first that holds wins', () => {
    const gw = app.service('Ship Order').gateway('Route?');
    const both = gw.decide(app.service('Ship Order').createTw({ local: { rush: true, cost: 500 } }));
    expect(both).toMatchObject({ targetName: 'Rush', isDefault: false });
    expect(both.tested.map((t) => t.flowId)).toEqual(['ship:flow:rush']);
    const heavy = gw.decide(app.service('Ship Order').createTw({ local: { rush: false, cost: 500 } }));
    expect(heavy.targetName).toBe('Heavy');
    expect(heavy.tested.map((t) => [t.flowId, t.result])).toEqual([
      ['ship:flow:rush', false],
      ['ship:flow:heavy', true],
    ]);
    expect(gw.decide(app.service('Ship Order').createTw({ local: { cost: 5 } })).targetName).toBe('Standard');
  });

  it('throws when it reaches a non-default flow without a condition', () => {
    const gw = app.service('Ship Order').gateway('Check Count?');
    expect(gw.decide(app.service('Ship Order').createTw({ local: { count: 9 } })).targetName).toBe('Many');
    // Fatal on BAW (NullJavaScriptException; golden gw-q04-empty).
    const fatal = thrownBy(() => gw.decide(app.service('Ship Order').createTw({ local: { count: 1 } })));
    expect(fatal).toBeInstanceOf(TwMockFatalError);
    expect(fatal.message).toBe(
      'fatal on BAW: com.lombardisoftware.server.core.NullJavaScriptException (Gateway "Check Count?" of service "Ship Order": the flow to "Few" has no condition and is not the default flow; BAW stops the gateway)',
    );
  });

  it('throws when nothing holds and there is no default flow', () => {
    const gw = app.service('Ship Order').gateway('Strict?');
    expect(() => gw.decide(app.service('Ship Order').createTw({ local: { cost: 1 } }))).toThrow('Gateway "Strict?" of service "Ship Order": no condition holds and the gateway has no default flow.');
  });

  it('names the flow of a condition that throws', () => {
    const svc = app.service('Ship Order');
    const tw = svc.createTw();
    Object.defineProperty(tw.local, 'rush', {
      get() {
        throw new Error('boom');
      },
    });
    expect(() => svc.gateway('Route?').decide(tw)).toThrow('Ship Order/Route?/flowCondition(Rush):1: boom');
  });

  it('compiles every condition without running it', () => {
    expect(() => app.service('Ship Order').gateway('Route?').compile()).not.toThrow();
  });
});

describe('Dispatch Order (BPD)', () => {
  it('runs pre-assignments, the script and post-assignments in order, and returns what was assigned', () => {
    const bpd = app.process('Dispatch Order');
    const tw = bpd.createTw();
    expect(tw.local).toMatchObject({ orderId: null, status: 'new', count: 0, lines: undefined });
    const pre = bpd.preAssignment('Pack').run(tw);
    expect(pre.assignments).toEqual([
      { target: 'tw.local.status', value: '"packing"', result: 'packing' },
      { target: 'tw.local.count', value: '2', result: 2 },
    ]);
    bpd.script('Pack').run(tw);
    const post = bpd.postAssignment('Pack').run(tw);
    expect(post.assignments.map((a) => a.result)).toEqual(['packed', 21]);
    expect(tw.local).toMatchObject({ status: 'packed', count: 21 });
    expect(tw.system.process.name).toBe('Dispatch Order');
  });

  it('takes the first condition in document order when several hold, with an ambiguous warning', () => {
    const gw = app.process('Dispatch Order').gateway('Which Carrier?');
    const tw = app.process('Dispatch Order').createTw({ local: { count: 21 } });
    const decision = gw.decide(tw);
    expect(decision).toMatchObject({ targetName: 'Big Truck', isDefault: false });
    expect(decision.tested.map((t) => t.result)).toEqual([true, true]);
    expect(decision.warnings).toEqual([
      'Gateway "Which Carrier?" of process "Dispatch Order": 2 conditions hold; tw-mock takes the first in document order, "big" (ambiguous: also true: "small"). What BAW does is unverified.',
    ]);
    expect(gw.decide(app.process('Dispatch Order').createTw({ local: { count: 5 } }))).toMatchObject({ targetName: 'Small Van', warnings: [] });
    expect(gw.decide(app.process('Dispatch Order').createTw({ local: { count: 200 } }))).toMatchObject({ targetName: 'Big Truck', warnings: [] });
  });

  it('throws when no condition holds and there is no default flow', () => {
    expect(() => app.process('Dispatch Order').gateway('Any Lines?').decide(app.process('Dispatch Order').createTw())).toThrow('no condition holds and the gateway has no default flow');
  });

  it('runs the extended BPD\'s assignments on a call activity', () => {
    const bpd = app.process('Track Shipment');
    // The synthetic BPD does not declare count: on BAW assigning it is fatal.
    const fatal = thrownBy(() => bpd.preAssignment('Approve Shipment').run(bpd.createTw()));
    expect((fatal as TwMockScriptError).fatal?.bawClass).toBe('com.lombardisoftware.server.core.UndeclaredVariableRuntimeException');
    const tw = bpd.createTw({ local: { count: null } });
    expect(bpd.preAssignment('Approve Shipment').run(tw).assignments.map((a) => a.result)).toEqual(['open', 0]);
    expect(() => bpd.postAssignment('Count Parcels')).toThrow('"Count Parcels" of process "Track Shipment" has no post-assignments.');
  });
});

describe('what is out of scope', () => {
  it('refuses client-side scripts, calls, coaches and gateways other than exclusive', () => {
    expect(() => app.service('Edit Shipment').script('Prepare')).toThrow('"Prepare" of service "Edit Shipment": client-side scripts run in the browser; out of scope.');
    expect(() => app.service('Price Order').script('Call Discount')).toThrow('is a call (nested calls are not run in this version), not a script task.');
    expect(() => app.service('Edit Shipment').script('Shipment Form')).toThrow('is a coach (coaches are out of scope), not a script task.');
    expect(() => app.service('Route Shipment').script('Book Carrier')).toThrow('integrations are out of scope');
    expect(() => app.service('Price Order').gateway('Compute Total')).toThrow('is a script, not a gateway.');
  });

  it('says when a step has no pre- or post-assignment script', () => {
    expect(() => app.service('Price Order').preAssignment('Compute Total')).toThrow('"Compute Total" of service "Price Order" has no pre-assignment script.');
    expect(app.service('Route Shipment').preAssignment('Pick Zone').text).toBe('tw.local.zone = null;');
  });
});

describe('identity: by name, id as fallback', () => {
  it('finds by name or id, and by { name, id }', () => {
    expect(app.service(PRICE_SERVICE_ID).name).toBe('Price Order');
    expect(app.service({ name: 'Price Order', id: PRICE_SERVICE_ID }).warnings).toEqual([]);
    expect(app.service({ id: SHIP_SERVICE_ID }).name).toBe('Ship Order');
  });

  it('warns "renamed" when only the id matches, and "new id" when only the name matches', () => {
    const renamed = app.service({ name: 'Price Quote', id: PRICE_SERVICE_ID });
    expect(renamed.warnings).toEqual([`Service "Price Order" was renamed from "Price Quote" to "Price Order" (found by its id ${PRICE_SERVICE_ID}).`]);
    const tw = renamed.createTw({ local: { amount: 1 } });
    expect(renamed.script('Compute Total').run(tw).warnings).toEqual(renamed.warnings);
    const moved = app.service({ name: 'Price Order', id: '1.gone' });
    expect(moved.warnings).toEqual([`Service "Price Order" has a new id: ${PRICE_SERVICE_ID} (the test names 1.gone; found by its name).`]);
    expect(app.warnings).toEqual(expect.arrayContaining([...renamed.warnings, ...moved.warnings]));
  });

  it('fails when neither matches, with the closest names', () => {
    try {
      app.service({ name: 'Price Ordr', id: '1.gone' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TwMockLookupError);
      expect((e as Error).message).toBe('Service "Price Ordr" / id 1.gone not found. Closest names: "Price Order".');
    }
    expect(() => app.service('price order ')).toThrow('Service "price order " not found. Closest names: "Price Order", ');
  });

  it('fails on a name more than one object has, and lists their ids; the id chooses', () => {
    expect(() => app.service('Helper')).toThrow(`Service: the name "Helper" is used by 2 items (ids ${HELPER_A_ID}, ${HELPER_B_ID}). Give { name, id } to choose one.`);
    expect(app.service({ name: 'Helper', id: HELPER_B_ID }).id).toBe(HELPER_B_ID);
  });

  it('applies the same rules to nodes', () => {
    const svc = app.service('Ship Order');
    expect(() => svc.script('Log Step')).toThrow('the name "Log Step" is used by 2 items (ids ship:log-1, ship:log-2)');
    expect(svc.script({ name: 'Log Step', id: 'ship:log-2' }).run(svc.createTw()).logs).toEqual([{ level: 'info', message: 'two' }]);
    expect(svc.script({ name: 'Old Prepare', id: 'ship:prepare' }).warnings).toEqual([
      'Node of service "Ship Order" "Prepare" was renamed from "Old Prepare" to "Prepare" (found by its id ship:prepare).',
    ]);
    expect(app.process(DISPATCH_BPD_ID).gateway('disp:carrier').node.name).toBe('Which Carrier?');
  });

  it('finds a BPD whose ids changed by name, with a warning (the otherIds variant)', async () => {
    const other = await loadTwx(await syntheticTwxBytes({ otherIds: true }));
    const bpd = other.process({ name: 'Synthetic Order', id: BPD_ID });
    expect(bpd.warnings[0]).toMatch(/^Process "Synthetic Order" has a new id: 25\.00000000-0000-4000-8000-0000000000b2/);
    const node = bpd.gateway({ name: 'Approved?', id: 'node:gateway' });
    expect(node.warnings[1]).toBe('Node of process "Synthetic Order" "Approved?" has a new id: node-b2:gateway (the test names node:gateway; found by its name).');
    expect(node.decide(bpd.createTw({ local: { approved: true } })).targetName).toBe('Done');
  });

  it('is a TwMockError for every refusal', () => {
    expect(() => app.process('Ship Order')).toThrow(TwMockError);
  });
});

describe('Format Address (characterReferences: CRs written as &#xD;)', () => {
  it('checks clean, runs, and keeps escaped text as text', async () => {
    const crApp = await loadTwx(await syntheticTwxBytes({ characterReferences: true }));
    expect(await crApp.check({ es5: true })).toMatchObject({ problems: [], withProblems: 0 });
    const svc = crApp.service('Format Address');
    // The synthetic service does not declare address and note (on BAW writing them is fatal): given here.
    const tw = svc.createTw({ local: { street: 'Main St 1', city: 'Springfield', address: null, note: null } });
    svc.script('Join Lines').run(tw);
    expect(tw.local.address).toBe('Main St 1, Springfield');
    expect(tw.local.note).toBe('&#13; and &amp; stay as text');
    expect(svc.gateway('Has City?').decide(svc.createTw({ local: { city: 'Springfield' } }))).toMatchObject({ isDefault: false });
    expect(svc.gateway('Has City?').decide(svc.createTw({ local: { city: '' } }))).toMatchObject({ isDefault: true });
  });
});
