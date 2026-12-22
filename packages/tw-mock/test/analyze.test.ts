// analyzeScript: reads and writes, list methods, dynamic access, service
// calls and BPM error codes (literal or not), what is not mocked, and
// scripts that are not strict ES5 or do not parse. summarizeObject on the
// synthetic export.

import { syntheticTwxBytes } from 'twx-kit/testing';
import { describe, expect, it } from 'vitest';
import { analyzeScript, loadTwx, summarizeObject, type ScriptAnalysis } from '../src/index';

/** path -> access, written; in the order of first use. */
const uses = (a: ScriptAnalysis) => a.paths.map((p) => [p.path, p.access, p.written]);
const use = (a: ScriptAnalysis, path: string) => a.paths.find((p) => p.path === path);

describe('analyzeScript: reads and writes', () => {
  it('a path written before it is read is a write; read first, a read (also when written later)', () => {
    const a = analyzeScript('tw.local.total = tw.local.amount * 1.2;\ntw.local.count = tw.local.count + 1;\ntw.local.note = "x";\nlog.info(tw.local.note);');
    expect(a.analysed).toBe(true);
    expect(uses(a)).toEqual([
      ['tw.local.total', 'write', true],
      ['tw.local.amount', 'read', false],
      ['tw.local.count', 'read', true],
      ['tw.local.note', 'write', true],
    ]);
    expect(use(a, 'tw.local.total')).toMatchObject({ line: 1, column: 1 });
    expect(use(a, 'tw.local.amount')).toMatchObject({ line: 1, column: 18, hints: ['number'] });
  });

  it('the right side of = is read before the left side is written', () => {
    expect(uses(analyzeScript('tw.local.x = tw.local.x + 1;'))).toEqual([['tw.local.x', 'read', true]]);
  });

  it('setting a field reads the object; a field read after the object was written is not a read', () => {
    expect(uses(analyzeScript('tw.local.order.total = 1;'))).toEqual([
      ['tw.local.order', 'read', false],
      ['tw.local.order.total', 'write', true],
    ]);
    expect(uses(analyzeScript('tw.local.order = new tw.object.Order();\ntw.local.order.total = tw.local.order.price;'))).toEqual([
      ['tw.local.order', 'write', true],
      ['tw.local.order.total', 'write', true],
    ]);
  });

  it('++, -- and += read the path first and write it', () => {
    const a = analyzeScript('tw.local.n++; --tw.local.m; tw.local.s += "x";');
    expect(uses(a)).toEqual([
      ['tw.local.n', 'read', true],
      ['tw.local.m', 'read', true],
      ['tw.local.s', 'read', true],
    ]);
    expect(use(a, 'tw.local.n')?.hints).toEqual(['number']);
    expect(use(a, 'tw.local.s')?.hints).toEqual(['string']);
  });

  it('list methods write the list (it must exist first: a read as first use); listLength and index access name the list', () => {
    const a = analyzeScript('tw.local.tags.insertIntoList(0, tw.local.region);\ntw.local.old.removeIndex(0);\ntw.local.items.listLength = 0;\nvar n = tw.local.lines.listLength;\nvar first = tw.local.rows[0].name;');
    expect(uses(a)).toEqual([
      ['tw.local.tags', 'read', true],
      ['tw.local.region', 'read', false],
      ['tw.local.old', 'read', true],
      ['tw.local.items', 'write', true],
      ['tw.local.lines', 'read', false],
      ['tw.local.rows', 'read', false],
    ]);
    for (const p of ['tw.local.tags', 'tw.local.old', 'tw.local.items', 'tw.local.lines', 'tw.local.rows']) expect(use(a, p)?.hints).toContain('list');
    // A list the script made is not an input.
    expect(uses(analyzeScript('tw.local.tags = new tw.object.listOf.String();\ntw.local.tags.insertIntoList(0, "a");'))).toEqual([['tw.local.tags', 'write', true]]);
  });

  it('marks dynamic access: a computed name, tw.local used as a value', () => {
    const a = analyzeScript('tw.local[name] = 1;\nvar l = tw.local;\nvar v = tw.local.map[key];');
    expect(uses(a)).toEqual([
      ['tw.local', 'dynamic', false],
      ['tw.local.map', 'read', false],
    ]);
    expect(use(a, 'tw.local.map')?.hints).toContain('list');
    expect(uses(analyzeScript('tw.local["total"] = 1;'))).toEqual([['tw.local.total', 'write', true]]);
  });

  it('EPVs and environment variables, also of toolkits: the variable, not what is read of its value', () => {
    const a = analyzeScript('var r = tw.epv.ShippingRules.ratePerKg * 2;\nvar u = tw.env.SHIP_URL.length;\nvar k = tw.epv.toolkit.SYNKIT.KitSettings.limit;\nvar e = tw.env.toolkit.SYNKIT.KIT_URL;');
    expect(a.paths.map((p) => [p.namespace, p.path])).toEqual([
      ['epv', 'tw.epv.ShippingRules.ratePerKg'],
      ['env', 'tw.env.SHIP_URL'],
      ['epv', 'tw.epv.toolkit.SYNKIT.KitSettings.limit'],
      ['env', 'tw.env.toolkit.SYNKIT.KIT_URL'],
    ]);
  });

  it('records the types built, the literals compared with, and hints from the uses', () => {
    const a = analyzeScript('tw.local.p = new tw.object.Package();\ntw.local.l = new tw.object.listOf.String();\nif (tw.local.status == "OPEN" && tw.local.amount > 100) {}\nvar u = tw.local.name.toUpperCase();\nvar t = tw.local.due.getTime();\nif (!tw.local.flag) {}');
    expect(a.creates).toEqual(['Package', 'listOf.String']);
    expect(use(a, 'tw.local.status')).toMatchObject({ hints: ['string'], literals: ['OPEN'] });
    expect(use(a, 'tw.local.amount')).toMatchObject({ hints: ['number'], literals: [100] });
    expect(use(a, 'tw.local.name')?.hints).toEqual(['string']);
    expect(use(a, 'tw.local.due')?.hints).toEqual(['date']);
    expect(use(a, 'tw.local.flag')?.hints).toEqual(['boolean']);
  });

  it('a condition is one expression', () => {
    const a = analyzeScript('tw.local.total > -5 // a comment', 'flowCondition');
    expect(a.analysed).toBe(true);
    expect(a.paths).toMatchObject([{ path: 'tw.local.total', access: 'read', literals: [-5] }]);
    expect(analyzeScript('tw.local.a > 1; tw.local.b', 'flowCondition').analysed).toBe(false);
  });
});

describe('analyzeScript: tw.system', () => {
  it('executeServiceByName with a literal name: the service, and what the script reads of its result', () => {
    const a = analyzeScript(
      'var result = tw.system.executeServiceByName("Get Customer", { id: tw.local.customerId });\ntw.local.customerName = result.customer.name;\nvar n = result.orders.listLength;\nvar r = tw.system.executeServiceByName("Get Rate", {}).rate;',
    );
    expect(a.services).toEqual(['Get Customer', 'Get Rate']);
    expect(a.dynamicServices).toBe(false);
    expect(a.serviceResults).toEqual({ 'Get Customer': [['customer', 'name'], ['orders', 'listLength']], 'Get Rate': [['rate']] });
    expect(uses(a)).toEqual([
      ['tw.local.customerId', 'read', false],
      ['tw.local.customerName', 'write', true],
    ]);
  });

  it('executeServiceByName with a computed name: dynamic', () => {
    const a = analyzeScript('var s = tw.system.executeServiceByName(tw.local.service, {});');
    expect(a.services).toEqual([]);
    expect(a.dynamicServices).toBe(true);
    expect(use(a, 'tw.local.service')?.access).toBe('read');
  });

  it('throwError with a literal code, and with a computed one', () => {
    expect(analyzeScript('if (tw.local.amount < 0) { tw.system.throwError("INVALID_AMOUNT", "negative"); }\ntw.system.throwError(42);')).toMatchObject({ errorCodes: ['INVALID_AMOUNT', '42'], dynamicErrorCodes: false });
    expect(analyzeScript('tw.system.throwError(tw.local.code, "x");')).toMatchObject({ errorCodes: [], dynamicErrorCodes: true });
  });

  it('tw.system paths read (not called)', () => {
    expect(analyzeScript('tw.local.who = tw.system.user.fullName + tw.system.process.instanceId;').system).toEqual(['tw.system.user.fullName', 'tw.system.process.instanceId']);
  });

  it('what tw-mock does not mock: Java, E4X, coach selection, tw.system functions and other service calls', () => {
    const a = analyzeScript(
      'var f = new Packages.java.io.File("x");\nvar d = java.util.UUID.randomUUID();\nvar x = new XML("<a/>");\ntw.local.items.listAddSelected(0);\ntw.system.addCoachValidationError(tw.local.v, "a", "b");\ntw.system.startProcessByName("P", {});\ntw.system.coachValidation.addValidationError("a", "b");',
    );
    expect(a.unmocked.map((u) => [u.api, u.line])).toEqual([
      ['Packages.*', 1],
      ['java.*', 2],
      ['E4X', 3],
      ['coach selection (listAddSelected)', 4],
      ['tw.system.addCoachValidationError()', 5],
      ['tw.system.startProcessByName() (a test file stubs executeServiceByName only)', 6],
      ['tw.system.coachValidation.addValidationError()', 7],
    ]);
  });
});

describe('analyzeScript: scripts it cannot read', () => {
  it('a script that is not strict ES5 gives no findings and a note', () => {
    const a = analyzeScript('const rate = tw.epv.ShippingRules.ratePerKg;\ntw.local.cost = rate;');
    expect(a).toMatchObject({ analysed: false, paths: [], services: [], errorCodes: [] });
    expect(a.notes).toEqual(["not analysed: the text is not strict ES5 or does not parse (The keyword 'const' is reserved); run tw-mock check --es5."]);
  });

  it('a script that does not parse (an operator without its right side) gives no findings and a note', () => {
    const a = analyzeScript('tw.local.total >', 'flowCondition');
    expect(a.analysed).toBe(false);
    expect(a.notes[0]).toMatch(/^not analysed: the text is not strict ES5 or does not parse \(Unexpected token\)/);
  });

  it('an empty script is analysed and empty', () => {
    expect(analyzeScript('  ')).toMatchObject({ analysed: true, paths: [], notes: [] });
  });
});

describe('summarizeObject', () => {
  it('Quote Order: inputs, outputs written, the service called and what is read of it, the error code, the gateway', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true, scenarios: true }));
    const s = summarizeObject(app.service('Quote Order').model, app.registry);
    expect(s.inputs.map((v) => [v.name, v.type])).toEqual([
      ['amount', 'Decimal'],
      ['customerId', 'String'],
    ]);
    expect(s.outputsWritten).toEqual(['total', 'customerName', 'quotedAt']);
    // total is read by Large?'s condition, but Compute Quote writes it on the way there.
    expect(s.needsValue).toEqual([]);
    expect(s.services).toEqual([{ name: 'Get Customer', reads: [['customer', 'name']], by: ['Look Up Customer'] }]);
    expect(s.errorCodes).toEqual([{ code: 'INVALID_AMOUNT', by: ['Validate'] }]);
    expect(s.gateways).toEqual([
      {
        id: 'quote:large',
        name: 'Large?',
        flows: [
          { id: 'quote:flow:large', name: 'large', targetId: 'quote:review', targetName: 'Review', condition: 'tw.local.total > 1000', isDefault: false },
          { id: 'quote:flow:small', name: 'small', targetId: 'quote:auto', targetName: 'Auto Approve', isDefault: true },
        ],
      },
    ]);
  });

  it('Ship Order: needs a value (an output read by a gateway no script leads to), EPVs and environment variables used', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true }));
    const s = summarizeObject(app.service('Ship Order').model, app.registry);
    expect(s.needsValue.map((n) => [n.path, n.declared?.role, n.readBy])).toEqual([['tw.local.cost', 'output', ['Strict? condition']]]);
    expect(s.epvs).toEqual(['tw.epv.ShippingRules.ratePerKg']);
    expect(s.envs).toEqual(['tw.env.SHIP_URL']);
    expect(s.scripts.filter((x) => !x.analysis.analysed).map((x) => [x.kind, x.node.name])).toEqual([
      ['script', 'Modern Step'],
      ['condition', 'Modern?'],
    ]);
  });
});

describe('analyzeScript: a default of statements', () => {
  it('is analysed as a program (as Process Designer writes a business object default)', () => {
    const a = analyzeScript('var autoObject = new tw.object.Order();\nautoObject.name = tw.local.customer;\nautoObject', 'default');
    expect(a.analysed).toBe(true);
    expect(a.creates).toEqual(['Order']);
    expect(a.paths.map((p) => p.path)).toContain('tw.local.customer');
  });
});
