// The runtime without an export: createTw, TWList, tw.object, tw.system,
// log, and the errors of runScript and evaluate.

import type { TwxBusinessObject } from 'twx-kit';
import { describe, expect, it } from 'vitest';
import type { TwxFile, TwxService } from 'twx-kit';
import { checkScripts } from '../src/check';
import { createList, createTw, evaluate, isGeneratedDefault, isTwList, runScript, TwMap, TwMockApp, TwMockBpmError, TwMockError, TwMockFatalError, TwMockNotMockedError, TwMockScriptError, TwMockService, twWarnings, typeOfObject } from '../src/index';
import { createRegistry } from '../src/objects';
import type { ScriptEntry } from '../src/scripts';

const STRING = { raw: '/12.db884a3c-c533-44b7-bb2d-47bec8ad4022', id: '12.db884a3c-c533-44b7-bb2d-47bec8ad4022' };
const INTEGER = { raw: '/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d', id: '12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d' };
const CRATE: TwxBusinessObject = {
  kind: 'businessObject',
  id: '12.crate',
  name: 'Crate',
  fields: [
    { name: 'label', type: STRING, isList: false, required: false, hidden: false },
    { name: 'slots', type: INTEGER, isList: false, required: false, hidden: false, defaultValue: '4' },
    { name: 'items', type: STRING, isList: true, required: false, hidden: false },
    { name: 'size', type: INTEGER, isList: false, required: false, hidden: false, defaultValue: 'large' },
  ],
};

/** The error a call throws. */
function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('nothing thrown');
}

describe('createTw without an export', () => {
  it('holds what the options give; arrays (nested too) become lists, the caller\'s objects are copied', () => {
    const order = { lines: [{ sku: 'a' }], note: 'x' };
    const tw = createTw({ local: { order, count: 1 }, epv: { Limits: { max: 3 } }, env: { URL: 'u' } });
    expect(isTwList(tw.local.order.lines)).toBe(true);
    expect(tw.local.order.lines[0]).toEqual({ sku: 'a' });
    tw.local.order.note = 'y';
    expect(order.note).toBe('x');
    // An EPV value is a TwEpvVariable, as on BAW: its text, + concatenates.
    expect(String(tw.epv.Limits.max)).toBe('3');
    expect(tw.epv.Limits.max.value).toBe(3);
    expect(tw.env.URL).toBe('u');
    expect(tw.system.process.instanceId).toBe('1');
  });

  it('runs a script against it and collects the log, writing nothing to the console', () => {
    const tw = createTw({ local: { a: 2 } });
    const result = runScript(tw, 'tw.local.b = tw.local.a * 3;\nlog.info("b", tw.local.b);\nlog.warn("w");\nlog.error("e");\nlog.debug("d");');
    expect(tw.local.b).toBe(6);
    expect(result.logs).toEqual([
      { level: 'info', message: 'b 6' },
      { level: 'warn', message: 'w' },
      { level: 'error', message: 'e' },
      { level: 'debug', message: 'd' },
    ]);
    expect(JSON.stringify(tw.local)).toBe('{"a":2,"b":6}');
  });

  it('evaluates one expression (trailing semicolons and comments allowed)', () => {
    const tw = createTw({ local: { total: 5 } });
    expect(evaluate(tw, 'tw.local.total\t>\t0;').value).toBe(true);
    expect(evaluate(tw, 'tw.local.total // a comment').value).toBe(5);
    expect(evaluate(tw, '{ a: 1 }.a').value).toBe(1);
  });

  it('gives each run a context of its own', () => {
    const tw = createTw();
    runScript(tw, 'var leftover = 1;');
    expect(() => runScript(tw, 'leftover;')).toThrow('leftover is not defined');
  });
});

describe('TWList', () => {
  it('offers index access, listLength (read), insertIntoList, removeIndex and listToNativeArray', () => {
    const tw = createTw({ local: { list: ['a', 'c'] } });
    runScript(
      tw,
      [
        'var l = tw.local.list;',
        'l.insertIntoList(1, "b");',
        'l[3] = "d";',
        'l.removeIndex(0);',
        'tw.local.n = l.listLength;',
        'tw.local.first = l[0];',
        'tw.local.native = l.listToNativeArray();',
        'l.removeIndex(2);',
      ].join('\n'),
    );
    expect(tw.local.n).toBe(3);
    expect(tw.local.first).toBe('b');
    expect(tw.local.native).toEqual(['b', 'c', 'd']);
    expect(tw.local.list.listToNativeArray()).toEqual(['b', 'c']);
    expect(twWarnings(tw)).toEqual([]);
  });

  it('answers .length like listLength with one warning per tw', () => {
    const tw = createTw({ local: { list: [1, 2, 3] } });
    const first = runScript(tw, 'tw.local.n = tw.local.list.length; tw.local.m = tw.local.list.length;');
    expect(tw.local.n).toBe(3);
    expect(first.warnings).toEqual(['A script used .length on a list: tw-mock answers like listLength, but whether a BAW list has .length is unverified on BAW. Use listLength.']);
    expect(runScript(tw, 'tw.local.list.length;').warnings).toEqual([]);
  });

  it('visits nothing with for-in in a script, as on BAW (golden q12-for-in)', () => {
    const tw = createTw({ local: { list: ['x', 'y'] } });
    runScript(tw, 'var keys = []; for (var k in tw.local.list) keys.push(k); tw.local.keys = keys.join(",");');
    expect(tw.local.keys).toBe('');
  });

  it('throws TwMockNotMockedError for other list methods, and range errors for bad indexes', () => {
    const list = createList([1]);
    expect(thrown(() => (list as unknown as { push(v: number): void }).push(2))).toBeInstanceOf(TwMockNotMockedError);
    expect(() => (list as unknown as { listAddSelected(): void }).listAddSelected()).toThrow('TWList.listAddSelected is not mocked.');
    expect(() => list.removeIndex(3)).toThrow('TWList.removeIndex(3): the index must be a whole number from 0 to 0.');
    expect(() => list.insertIntoList(-1, 0)).toThrow(TwMockError);
    // Writing listLength is fatal on BAW (golden list-length-write).
    expect(thrown(() => {
      list.listLength = -1;
    })).toBeInstanceOf(TwMockFatalError);
    expect(() => createList([]).removeIndex(0)).toThrow('the list is empty');
    expect((list as unknown as { foo?: unknown }).foo).toBeUndefined();
  });

  it('writes a plain array to JSON and spreads in tests', () => {
    const list = createList([{ a: 1 }, 'b']);
    expect(JSON.stringify({ list })).toBe('{"list":[{"a":1},"b"]}');
    expect([...list]).toEqual([{ a: 1 }, 'b']);
    expect(Object.keys(list)).toEqual(['0', '1']);
  });
});

describe('tw.object', () => {
  it('builds business objects: defaults by the field type, null otherwise (list fields too, as on BAW)', () => {
    const tw = createTw({ businessObjects: [CRATE] });
    runScript(tw, 'tw.local.crate = new tw.object.Crate();');
    expect(tw.local.crate).toEqual({ label: null, slots: 4, items: null, size: 'large' });
    expect(Object.keys(tw.local.crate)).toEqual(['label', 'slots', 'items', 'size']);
    expect(typeOfObject(tw.local.crate)).toBe('Crate');
    expect(twWarnings(tw)).toEqual(['Default of Crate.size: "large" is not a Integer; it is kept as text.']);
  });

  it('builds lists of any known type', () => {
    const tw = createTw({ businessObjects: [CRATE] });
    runScript(tw, 'tw.local.a = new tw.object.listOf.Crate(); tw.local.b = new tw.object.listOf.String(); tw.local.a.insertIntoList(0, new tw.object.Crate());');
    expect(tw.local.a.listLength).toBe(1);
    expect(tw.local.b.elementType).toBe('String');
  });

  it('names a type it does not know, with the closest names', () => {
    const tw = createTw({ businessObjects: [CRATE] });
    expect(() => runScript(tw, 'new tw.object.Crat();')).toThrow('tw.object.Crat is not defined in this export or its toolkits. Closest names: Crate.');
    // Not measured after listOf: lenient, with a warning.
    runScript(tw, 'var l = new tw.object.listOf.Box(); l.insertIntoList(0, 5); tw.local.n = l.listLength; tw.local.has = "Box" in tw.object;');
    expect(tw.local).toMatchObject({ n: 1, has: false });
    expect(twWarnings(tw).join('\n')).toContain('A script used tw.object.listOf.Box, a type this export and its toolkits do not define: not measured on BAW (typeof tw.object.<unknown type> stops the script there); tw-mock makes a list without an element type (assumed, lenient).');
    expect(twWarnings(tw).join('\n')).toContain("'Box' in tw.object");
  });

  it('a toolkit type by its acronym, as Process Designer writes defaults: tw.object.listOf.toolkit.TWSYS.String, tw.object.toolkit.<ACR>.<Type>', () => {
    const tw = createTw({ businessObjects: [CRATE] });
    runScript(
      tw,
      [
        'var tags = new tw.object.listOf.toolkit.TWSYS.String();',
        'tags[0] = "a";',
        'var c = new tw.object.toolkit.KIT.Crate();',
        'var cs = new tw.object.listOf.toolkit.KIT.Crate();',
        'cs[0] = c;',
        'tw.local.r = [tags.listLength, tags[0], cs.listLength, typeof tw.object.toolkit.KIT];',
      ].join('\n'),
    );
    expect(tw.local.r).toEqual([1, 'a', 1, 'object']);
    expect(twWarnings(tw).join('\n')).not.toContain('assumed, lenient');
    // The element type is checked as for listOf.String (measured: a number in a String list is fatal).
    expect(() => runScript(tw, 'var t = new tw.object.listOf.toolkit.TWSYS.String(); t[0] = 5;')).toThrow(/Type mismatch/);
    // An unknown type there: not measured, a plain object with a warning.
    const u = createTw();
    runScript(u, 'tw.local.o = new tw.object.toolkit.KIT.Nope();');
    expect(u.local.o).toEqual({});
    expect(twWarnings(u).join('\n')).toContain('tw.object.toolkit.KIT.Nope');
  });

  it('mocks Date, Map and NameValuePair; other System Data types throw', () => {
    const tw = createTw();
    runScript(
      tw,
      [
        'tw.local.when = new tw.object.Date();',
        'var m = new tw.object.Map();',
        'm.put("a", 1);',
        'tw.local.got = m.get("a");',
        'tw.local.missing = m.get("b");',
        'tw.local.has = m.containsKey("a");',
        'tw.local.size = m.size();',
        'tw.local.map = m;',
        'tw.local.pair = new tw.object.NameValuePair();',
      ].join('\n'),
    );
    expect(tw.local.when).toBeInstanceOf(Date);
    expect(tw.local).toMatchObject({ got: 1, missing: null, has: true, size: 1, pair: { name: undefined, value: undefined } });
    expect(tw.local.map).toBeInstanceOf(TwMap);
    expect(JSON.stringify(tw.local.map)).toBe('{"a":1}');
    const err = thrown(() => runScript(tw, 'new tw.object.XMLElement();'));
    expect(err.cause).toBeInstanceOf(TwMockNotMockedError);
    expect(err.message).toBe('script/-/server:1: tw.object.XMLElement is not mocked in tw-mock v1.');
  });
});

describe('tw.system', () => {
  it('returns what the test passed, deep-merged over the defaults', () => {
    const tw = createTw({ system: { user: { fullName: 'Test User' }, process: { name: 'P' } } });
    expect(tw.system.user.fullName).toBe('Test User');
    expect(tw.system.process).toMatchObject({ instanceId: '1', name: 'P' });
  });

  it('names the option for a path that was not passed', () => {
    const err = thrown(() => runScript(createTw(), 'log.info(tw.system.user.fullName);'));
    expect(err).toBeInstanceOf(TwMockScriptError);
    expect(err.cause).toBeInstanceOf(TwMockNotMockedError);
    expect((err as TwMockScriptError).originalMessage).toBe('tw.system.user is not mocked. Pass system: { user: … } to createTw.');
    expect(() => createTw({ system: { user: {} } }).system.user.fullName).toThrow('tw.system.user.fullName is not mocked. Pass system: { user: { fullName: … } } to createTw.');
  });

  it('says that service calls are out of scope, and runs a stub the test passes', () => {
    expect(() => runScript(createTw(), 'tw.system.executeServiceByName("X", {});')).toThrow(
      'tw.system.executeServiceByName calls a service or a process on the server: service calls are out of scope in tw-mock v1. Pass a function to stub it: system: { executeServiceByName: (name, inputs) => ({ … }) }.',
    );
    const tw = createTw({ system: { executeServiceByName: (name: string) => ({ ran: name }) } });
    runScript(tw, 'tw.local.r = tw.system.executeServiceByName("X", {});');
    expect(tw.local.r).toEqual({ ran: 'X' });
  });

  it('passes the service name and inputs to the stub, and returns its outputs to the script', () => {
    const calls: Array<[string, unknown]> = [];
    const tw = createTw({
      local: { amount: 10 },
      system: {
        executeServiceByName: (name: string, inputs: { amount: number }) => {
          calls.push([name, inputs]);
          return { total: inputs.amount * 2 };
        },
      },
    });
    runScript(tw, 'var out = tw.system.executeServiceByName("Price Order", { amount: tw.local.amount });\ntw.local.total = out.total;');
    expect(calls).toEqual([['Price Order', { amount: 10 }]]);
    expect(tw.local.total).toBe(20);
  });
});

describe('tw.system.throwError', () => {
  it('throws a TwMockBpmError with the code and the message, not a TwMockScriptError', () => {
    const err = thrown(() => runScript(createTw({ local: { amount: -1 } }), 'if (tw.local.amount < 0) {\n  tw.system.throwError("NEGATIVE_AMOUNT", "amount < 0");\n}\ntw.local.after = true;', { name: 'Check' }));
    expect(err).toBeInstanceOf(TwMockBpmError);
    expect(err).not.toBeInstanceOf(TwMockScriptError);
    expect(err).not.toBeInstanceOf(TwMockError);
    expect(err).toMatchObject({ code: 'NEGATIVE_AMOUNT', errorMessage: 'amount < 0', object: 'Check', node: '-', kind: 'server' });
    expect(err.message).toBe('BPM error NEGATIVE_AMOUNT: amount < 0');
  });

  it('takes a code alone, stops the script there, and leaves the error to the test', () => {
    const tw = createTw();
    const err = thrown(() => runScript(tw, 'tw.local.before = 1;\ntw.system.throwError("STOP");\ntw.local.after = 1;')) as TwMockBpmError;
    expect(err).toMatchObject({ code: 'STOP', errorMessage: undefined, message: 'BPM error STOP' });
    expect(tw.local).toEqual({ before: 1 });
  });

  it('is a BPM error from a condition too, and a test can stub throwError', () => {
    expect(thrown(() => evaluate(createTw(), 'tw.system.throwError("IN_CONDITION") || true'))).toBeInstanceOf(TwMockBpmError);
    const thrownCodes: string[] = [];
    const tw = createTw({ system: { throwError: (code: string) => thrownCodes.push(code) } });
    runScript(tw, 'tw.system.throwError("LOGGED");');
    expect(thrownCodes).toEqual(['LOGGED']);
  });
});

describe('script errors', () => {
  it('reports a syntax error with its line', () => {
    const err = thrown(() => runScript(createTw(), 'var a = 1;\nvar = ;', { name: 'Obj' })) as TwMockScriptError;
    expect(err).toMatchObject({ object: 'Obj', line: 2, filename: 'Obj/-/server' });
  });

  it('hints at E4X for an XML literal, and throws for Packages, java and XML', () => {
    expect(() => runScript(createTw(), 'var x = <order id="1"/>;')).toThrow('(E4X XML literals are not supported)');
    expect(() => runScript(createTw(), 'Packages.java.lang.System.exit(0);')).toThrow('Packages.* (Java classes) is out of scope in tw-mock');
    expect(() => runScript(createTw(), 'java.lang.Thread.sleep(1);')).toThrow('java.* (Java classes) is out of scope');
    expect(() => runScript(createTw(), 'new XML("<a/>");')).toThrow('XML (E4X) is not mocked in tw-mock v1.');
  });

  it('stops a script at the time limit', () => {
    const err = thrown(() => runScript(createTw({ timeout: 50 }), 'while (true) {}')) as TwMockScriptError;
    expect(err.originalMessage).toBe('timed out after 50 ms');
    expect(() => runScript(createTw(), 'for (;;) {}', { timeout: 20 })).toThrow('timed out after 20 ms');
  });

  it('keeps the error the script threw as the cause', () => {
    const err = thrown(() => runScript(createTw(), 'throw new Error("custom");'));
    expect(err.message).toBe('script/-/server:1: custom');
    expect((err.cause as Error).message).toBe('custom');
  });
});

describe("BAW's generated autoObject defaults", () => {
  const S = STRING;
  const I = INTEGER;
  const bo = (id: string, name: string, fields: Array<[string, { raw: string; id: string }, boolean]>): TwxBusinessObject => ({
    kind: 'businessObject',
    id,
    name,
    fields: fields.map(([n, type, isList]) => ({ name: n, type, isList, required: false, hidden: false })),
  });
  const ref = (id: string) => ({ raw: `/${id}`, id });
  const CUSTOMER = bo('12.customer', 'Customer', [['name', S, false]]);
  const LINE = bo('12.line', 'Line', [['sku', S, false], ['qty', I, false]]);
  const ORDER = bo('12.order', 'Order', [['id', S, false], ['customer', ref('12.customer'), false], ['lines', ref('12.line'), true], ['tags', S, true]]);
  // As Process Designer writes them (the form): a business object in a business object, a list field, a list of business objects.
  const DEFAULTS = {
    order: [
      'var autoObject = new tw.object.Order();',
      'autoObject.id = "o-1";',
      'autoObject.customer = new tw.object.Customer();',
      'autoObject.customer.name = "Ada";',
      'autoObject.lines = new tw.object.listOf.Line();',
      'autoObject.lines[0] = new tw.object.Line();',
      'autoObject.lines[0].sku = "a";',
      'autoObject.lines[0].qty = 2;',
      'autoObject.tags = new tw.object.listOf.String();',
      'autoObject',
    ].join('\n'),
    lines: ['var autoObject = new tw.object.listOf.Line();', 'autoObject[0] = new tw.object.Line();', 'autoObject[0].sku = "b";', 'autoObject[1] = new tw.object.Line();', 'autoObject[1].qty = 5;', 'autoObject'].join('\n'),
    names: ['var autoObject = new tw.object.listOf.String();', 'autoObject[0] = "x";', "autoObject[1] = 'y';", 'autoObject'].join('\n'),
  };

  function service(): TwMockService {
    const variable = (name: string, type: string, isList: boolean, defaultValue: string) => ({ id: `v.${name}`, name, type: ref(type), isList, hasDefault: true, defaultValue });
    const model = {
      kind: 'service',
      serviceType: 'serviceFlow',
      id: '1.s',
      name: 'S',
      inputs: [],
      outputs: [],
      variables: [variable('order', '12.order', false, DEFAULTS.order), variable('lines', '12.line', true, DEFAULTS.lines), variable('names', STRING.id, true, DEFAULTS.names)],
      epvs: [],
      nodes: [],
      flows: [],
      hasModel: true,
    } as unknown as TwxService;
    return new TwMockService(new TwMockApp({} as TwxFile, createRegistry([CUSTOMER, LINE, ORDER]), {}, [], [], [], 5000), model, []);
  }

  it('runs them as the default: nested objects, list fields and lists of objects', () => {
    const tw = service().createTw();
    expect(tw.local.order).toEqual({ id: 'o-1', customer: { name: 'Ada' }, lines: expect.anything(), tags: expect.anything() });
    expect(isTwList(tw.local.order.lines) && isTwList(tw.local.order.tags)).toBe(true);
    expect(tw.local.order.lines.listToNativeArray()).toEqual([{ sku: 'a', qty: 2 }]);
    expect(tw.local.order.tags.listLength).toBe(0);
    expect(tw.local.lines.listToNativeArray()).toEqual([{ sku: 'b', qty: null }, { sku: null, qty: 5 }]);
    expect(tw.local.names.listToNativeArray()).toEqual(['x', 'y']);
    expect(typeOfObject(tw.local.order.customer)).toBe('Customer');
  });

  it('are recognised as generated, and a default a person wrote is not', () => {
    for (const text of Object.values(DEFAULTS)) expect(isGeneratedDefault(text), text).toBe(true);
    expect(isGeneratedDefault('new tw.object.Order()')).toBe(false);
    expect(isGeneratedDefault('var autoObject = new tw.object.Order();\nautoObject.id = tw.local.next();\nautoObject')).toBe(false);
    expect(isGeneratedDefault('var autoObject = new tw.object.Order();\nlet x = 1;\nautoObject')).toBe(false);
    expect(isGeneratedDefault('var autoObject = new tw.object.Order();\nautoObject.id = "a";')).toBe(false);
  });

  it('are left out of the ES5 check and lint (not counted), a default a person wrote is checked', () => {
    const entry = (holder: string, text: string): ScriptEntry => ({
      scope: 'app',
      objectKind: 'service',
      objectName: 'S',
      objectId: '1.s',
      holder,
      holderId: holder,
      holderKind: 'variable',
      kind: 'default',
      clientSide: false,
      parts: [{ text, checkKind: 'default' }],
    } as unknown as ScriptEntry);
    const result = checkScripts([...Object.entries(DEFAULTS).map(([n, t]) => entry(n, t)), entry('mine', 'var a = [];\nlet b = a.listLength;\nb')], { es5: true, lint: true });
    expect(result.checked).toBe(1);
    expect(result.problems.map((p) => [p.holder, p.feature])).toEqual([
      ['mine', 'let-const'],
      ['mine', 'twlist-on-native'],
    ]);
  });
});
