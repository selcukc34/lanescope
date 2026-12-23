// What tw-mock does as BAW does it (measured on BAW 23.0.2 by the golden
// tests): fatal errors a script cannot catch, conversions on assignment,
// business objects, lists, maps, TWDate, EPV values, tw.system.process in a
// service flow, and how a test file expects a fatal error.

import { describe, expect, it } from 'vitest';
import { createTw, isEpvVariable, parseScenarioYaml, runScenario, runScript, TwMockApp, TwMockFatalError, TwMockScriptError, TwMockTypeMismatchError, twWarnings, type Scenario } from '../src/index';
import { ASSUMED_LENIENT } from './golden/knownDifferences';
import { hasSignature } from '../src/app';
import { javaHashMapOrder } from '../src/objects';
import { formatJava, parseJava } from '../src/twdate';
import { goldenService } from './golden/twMockRun';
import { FATAL_FLOW_VARIABLES } from './golden/variables';

/** A tw of the golden service: declared variables (pText String, pInt Integer, pList String list, pItem GoldenItem …) and the GoldenItem type. */
const golden = () => goldenService().createTw();

function failure(fn: () => unknown): TwMockScriptError {
  try {
    fn();
  } catch (e) {
    if (e instanceof TwMockScriptError) return e;
    throw e;
  }
  throw new Error('nothing thrown');
}

describe('fatal errors', () => {
  it('stop the script even inside try/catch, and name BAW\'s class and message', () => {
    const tw = golden();
    const err = failure(() => runScript(tw, 'try { tw.local.notDeclared = 1; } catch (e) { tw.local.pText = "caught"; }\ntw.local.pInt = 2;'));
    expect(err.fatal).toBeInstanceOf(TwMockFatalError);
    expect(err.fatal?.bawClass).toBe('com.lombardisoftware.server.core.UndeclaredVariableRuntimeException');
    expect(err.message).toContain('fatal on BAW: com.lombardisoftware.server.core.UndeclaredVariableRuntimeException: Undeclared local variable, input or output parameter notDeclared found in service "TW Mock Golden"');
    expect(err.line).toBe(1);
    // The catch block went on with tw: its first use threw the fatal error again, nothing after it ran.
    expect(tw.local.pText).toBeUndefined();
    expect(tw.local.pInt).toBeUndefined();
  });

  it('come from an undeclared name (read, write, in), for-in over tw.local, an undeclared field, a type mismatch in a field or a list, listLength =, an unknown type', () => {
    const cases: Array<[string, string]> = [
      ['tw.local.nope;', 'UndeclaredVariableRuntimeException'],
      ["'nope' in tw.local;", 'UndeclaredVariableRuntimeException'],
      ['for (var k in tw.local) {}', 'parameter __iterator__'],
      ['var b = new tw.object.GoldenItem(); b.nope;', 'Property nope in class GoldenItem is not declared'],
      ['var b = new tw.object.GoldenItem(); b.qty = 2.7;', 'Type mismatch. Expected "Integer" type, but found: "java.lang.Double". Value: "2.7"'],
      ['var l = new tw.object.listOf.String(); l[0] = 5;', 'Type mismatch. Expected "String" type'],
      ['var l = new tw.object.listOf.String(); l.listLength = 0;', 'The object is created as an array'],
      ['new tw.object.NotAType();', 'TeamWorksJavaScriptException: Unknown IBM Business Object type NotAType'],
    ];
    for (const [script, part] of cases) expect(failure(() => runScript(golden(), `try { ${script} } catch (e) {}`)).message, script).toContain(part);
  });

  it('leave tw-mock\'s own code alone: a test reads tw.local and a business object freely', () => {
    const tw = golden();
    expect(tw.local.notDeclared).toBeUndefined();
    runScript(tw, 'tw.local.pItem = new tw.object.GoldenItem(); tw.local.pItem.name = "n";');
    expect(tw.local.pItem).toEqual({ name: 'n', qty: null, tags: null });
    expect(Object.keys(tw.local)).toContain('pItem');
  });
});

describe('assignments to typed variables', () => {
  it('convert what BAW converts and throw a catchable Type mismatch for the rest', () => {
    const tw = golden();
    runScript(tw, "tw.local.pWorkInt = '12'; tw.local.pWorkDec = '1.5'; tw.local.pWorkBool = 'false'; tw.local.pWorkList = ['x', 'y'];");
    expect(tw.local.pWorkInt).toBe(12);
    expect(tw.local.pWorkDec).toBe(1.5);
    expect(tw.local.pWorkBool).toBe(false);
    expect(tw.local.pWorkList.listLength).toBe(2);
    runScript(tw, "try { tw.local.pWorkInt = 7.9; } catch (e) { tw.local.pText = e.name + ': ' + e.message; }");
    expect(tw.local.pWorkInt).toBe(12);
    expect(tw.local.pText).toMatch(/^TwMockTypeMismatchError: .*Type mismatch\. Expected "Integer" type, but found: "java\.lang\.Double"\. Value: "7\.9" \(tw\.local\.pWorkInt; a catchable JavaException on BAW\)$/);
    expect(() => runScript(tw, 'tw.local.pWorkText = 12;')).toThrow(TwMockScriptError);
    expect(failure(() => runScript(tw, "tw.local.pWorkDate = '2026-01-15';")).cause).toBeInstanceOf(TwMockTypeMismatchError);
  });
});

describe('business objects, lists and maps in a script', () => {
  it('a business object has no enumerable fields; JSON leaves out nulls, in Java HashMap order', () => {
    const tw = golden();
    runScript(
      tw,
      [
        'var b = new tw.object.GoldenItem();',
        'var keys = []; for (var k in b) keys.push(k);',
        'tw.local.pText = keys.length + "|" + ("name" in b) + "|" + JSON.stringify(b);',
        'b.name = "x"; b.qty = "2"; b.tags = ["t"];',
        'tw.local.pWorkText = JSON.stringify(b);',
      ].join('\n'),
    );
    expect(tw.local.pText).toBe('0|false|{}');
    expect(tw.local.pWorkText).toBe('{"qty":2,"name":"x","tags":["t"]}');
    expect(javaHashMapOrder(['name', 'qty', 'tags'])).toEqual(['qty', 'name', 'tags']);
  });

  it('a list gives null past its end and fills a gap with null; for-in visits nothing', () => {
    const tw = golden();
    runScript(tw, 'var l = new tw.object.listOf.String(); l[0] = "a"; l[3] = "d"; var n = 0; for (var k in l) n++;\ntw.local.pText = [l.listLength, l[1], l[9], l[-1], n].join(",");');
    // join writes null as an empty text.
    expect(tw.local.pText).toBe('4,,,,0');
  });

  it('a Map has isEmpty and writes {} to JSON in a script', () => {
    const tw = golden();
    runScript(tw, 'var m = new tw.object.Map(); tw.local.pBool = m.isEmpty(); m.put("k", "v"); tw.local.pText = JSON.stringify(m);');
    expect(tw.local.pBool).toBe(true);
    expect(tw.local.pText).toBe('{}');
  });
});

describe('TWDate', () => {
  it('new tw.object.Date() has format, formatDate and parse', () => {
    const tw = createTw({ clock: '2026-01-15T09:30:05Z' });
    runScript(tw, "var d = new tw.object.Date(); tw.local.y = d.format('yyyy'); d.parse('2025-12-31 23:59', 'yyyy-MM-dd HH:mm'); tw.local.back = d.formatDate('dd.MM.yyyy HH:mm');");
    expect(tw.local.y).toBe('2026');
    expect(tw.local.back).toBe('31.12.2025 23:59');
  });

  it('formats and parses with Java SimpleDateFormat letters', () => {
    const d = new Date(2026, 0, 5, 14, 7, 9, 45);
    expect(formatJava(d, "yyyy-MM-dd'T'HH:mm:ss.SSS")).toBe('2026-01-05T14:07:09.045');
    expect(formatJava(d, 'EEE, d MMM yy h:mm a')).toBe('Mon, 5 Jan 26 2:07 PM');
    expect(parseJava('20260105', 'yyyyMMdd')).toBe(new Date(2026, 0, 5).getTime());
    expect(parseJava('2026-01-05T10:00:00Z', "yyyy-MM-dd'T'HH:mm:ssX")).toBe(Date.UTC(2026, 0, 5, 10));
    expect(parseJava('5 Jan', 'yyyy')).toBeNaN();
  });
});

describe('EPV values', () => {
  it('are TWEpvVariable objects: the text, + concatenates, === is false', () => {
    const tw = createTw({ epv: { Limits: { max: 7, on: false, none: null } } });
    expect(isEpvVariable(tw.epv.Limits.max)).toBe(true);
    runScript(tw, 'var e = tw.epv.Limits; tw.local.r = [e.max + 1, e.max * 2, e.max === 7, e.max == 7, e.on ? "truthy" : "falsy", String(e.none), e.none == null, Object.prototype.toString.call(e.max)].join("|");');
    expect(tw.local.r).toBe('71|14|false|true|truthy||false|[object TWEpvVariable]');
  });

  it('become their text, converted by type, when assigned to a typed variable (assumed)', () => {
    const tw = goldenService(FATAL_FLOW_VARIABLES, 'TW Mock Golden Fatal', true).createTw();
    runScript(tw, 'tw.local.pWorkInt = tw.epv.GoldenEPV.eInt; tw.local.pWorkText = tw.epv.GoldenEPV.eText;');
    expect(tw.local.pWorkInt).toBe(7);
    expect(tw.local.pWorkText).toBe('padded');
  });
});

describe('tw.system.process', () => {
  it('is undefined in a service flow, unless the test passes it', () => {
    expect(goldenService().createTw().system.process).toBeUndefined();
    expect(goldenService().createTw({ system: { process: { instanceId: '9' } } }).system.process.instanceId).toBe('9');
    expect(createTw().system.process.instanceId).toBe('1');
  });
});

describe('a test file expects a fatal error', () => {
  const scenario = (expect: string): Scenario =>
    parseScenarioYaml(`service: TW Mock Golden\ncases:\n  - name: undeclared\n    script: Run\n    expect: ${expect}\n`, 'golden.tw.yaml').scenario;

  it('with fatal: true or a part of the message, and error matches it too', () => {
    const svc = goldenService();
    const script = { kind: 'script', id: 'run', name: 'Run', script: { kind: 'server', text: 'try { tw.local.nope = 1; } catch (e) {}' } };
    (svc.model as { nodes: unknown[] }).nodes.push(script);
    // An app that holds only this service.
    const app = Object.assign(Object.create(TwMockApp.prototype) as TwMockApp, { service: () => svc });
    const run = (e: string) => runScenario(app, scenario(e)).cases[0]!;
    expect(run('{ fatal: true }')).toMatchObject({ status: 'passed', fatal: { bawClass: 'com.lombardisoftware.server.core.UndeclaredVariableRuntimeException' } });
    expect(run('{ fatal: "parameter nope" }').status).toBe('passed');
    expect(run('{ error: "fatal on BAW" }').status).toBe('passed');
    const other = run('{ fatal: "Type mismatch" }');
    expect(other.status).toBe('failed');
    expect(other.failures[0]).toContain('fatal on BAW: com.lombardisoftware.server.core.UndeclaredVariableRuntimeException');
    const none = run('{ local: { pText: x } }');
    expect(none.failures[0]).toBe(
      'Script "Run" of service "TW Mock Golden" failed at line 1: fatal on BAW: com.lombardisoftware.server.core.UndeclaredVariableRuntimeException: Undeclared local variable, input or output parameter nope found in service "TW Mock Golden". You must declare it in order to use it.',
    );
  });

  it('refuses fatal with throws, and a fatal that is neither true nor text', () => {
    expect(() => parseScenarioYaml('service: S\ncases:\n  - name: a\n    script: x\n    expect: { fatal: 1 }\n', 'a.tw.yaml')).toThrow(/fatal is true or a part of the message/);
    expect(() => parseScenarioYaml('service: S\ncases:\n  - name: a\n    script: x\n    expect: { fatal: true, throws: { code: X } }\n', 'a.tw.yaml')).toThrow(/give throws \(a BPM error\) or fatal/);
  });
});

describe('what was not measured: lenient, with a warning (knownDifferences ASSUMED_LENIENT)', () => {
  const warningsOf = (script: string) => {
    const tw = golden();
    runScript(tw, script);
    return twWarnings(tw);
  };

  it('lists tw.local for Object.keys and JSON.stringify, sets list.length, converts a boolean to String, and warns', () => {
    const tw = golden();
    runScript(tw, "tw.local.pText = 'x'; tw.local.pWorkText = Object.keys(tw.local).length + '|' + JSON.stringify(tw.local).length;");
    expect(tw.local.pWorkText).toMatch(/^\d+\|\d+$/);
    runScript(tw, 'var l = new tw.object.listOf.String(); l[0] = "a"; l.length = 3; tw.local.pInt = l.listLength; tw.local.pWorkText = true; tw.local.pWorkInt = " 12 "; tw.local.pWorkBool = "TRUE";');
    expect(tw.local.pInt).toBe(3);
    expect(tw.local.pWorkText).toBe('true');
    expect(tw.local.pWorkInt).toBe(12);
    expect(tw.local.pWorkBool).toBe(true);
    const all = twWarnings(tw).join('\n');
    for (const a of ASSUMED_LENIENT.slice(0, 4)) expect(all, a.topic).toContain(a.warning);
    expect(all).toContain('to a value of type Boolean: what BAW does with it is not measured');
  });

  it('keeps what it cannot convert, and a mismatch measured only for tw.local is lenient in a field or a list', () => {
    expect(warningsOf("tw.local.pWorkInt = 'abc'; var b = new tw.object.GoldenItem(); var d = new tw.object.listOf.Date(); d[0] = '2026-01-15';").join('\n')).toContain('keeps it as it is (assumed, lenient)');
  });

  it('says so for an object whose signature twx-kit does not read: no variable of any kind', () => {
    const tw = goldenService([], 'No Signature').createTw();
    runScript(tw, 'tw.local.notDeclared = 1;');
    expect(twWarnings(tw).join('\n')).toContain(ASSUMED_LENIENT.at(-1)!.warning);
  });

  it('checks an object with private variables only (a BPD without inputs or outputs): an undeclared name is fatal', () => {
    const tw = goldenService([{ name: 'pText', type: 'String', kind: 'private' }], 'Private Only').createTw();
    runScript(tw, 'tw.local.pText = "a";');
    expect(() => runScript(tw, 'tw.local.notDeclared = 1;')).toThrow(/UndeclaredVariableRuntimeException/);
    expect(twWarnings(tw).join('\n')).not.toContain('signature not readable');
  });

  it('a classic declaration its BPMN2 model lacks (twx-kit: model-mismatch) makes the signature not readable', () => {
    const model = goldenService([{ name: 'pText', type: 'String', kind: 'private' }], 'Mismatch').model;
    expect(hasSignature(model)).toBe(true);
    expect(hasSignature(model, [{ code: 'model-mismatch', message: 'The classic parameter 2055.x has no BPMN2 counterpart.', objectId: model.id }])).toBe(false);
    expect(hasSignature(model, [{ code: 'model-mismatch', message: 'The classic parameter 2055.x has no BPMN2 counterpart.', objectId: 'other' }])).toBe(true);
    expect(hasSignature({ ...model, hasModel: false })).toBe(false);
    expect(hasSignature({ ...model, hasModel: false, inputs: [{ ...model.variables[0], direction: 'input' }] })).toBe(true);
  });

  it('every entry is marked "assumed, lenient"', () => {
    for (const a of ASSUMED_LENIENT) expect(a.category).toBe('assumed, lenient');
  });
});
