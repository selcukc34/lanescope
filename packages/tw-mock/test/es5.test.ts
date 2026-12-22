// checkEs5: one test per feature, expression and program modes, syntax errors.

import { describe, expect, it } from 'vitest';
import { checkScripts } from '../src/check';
import { checkEs5, ES5_FEATURES, sourceLineOf } from '../src/index';

const features = (text: string, kind?: string) => checkEs5(text, kind !== undefined ? { kind } : {}).map((f) => f.feature);

describe('checkEs5: plain ES5', () => {
  it('reports nothing for ES5 programs and expressions', () => {
    expect(checkEs5('var a = [1, 2];\nfor (var i in a) { tw.local.x = a[i] ? "y" : null; }\nfunction f(b) { return { get v() { return b; } }; }')).toEqual([]);
    expect(checkEs5('tw.local.total\t>\t0', { kind: 'flowCondition' })).toEqual([]);
    expect(checkEs5('new tw.object.listOf.String()', { kind: 'default' })).toEqual([]);
    expect(checkEs5('var r = /a+/gim;')).toEqual([]);
  });
});

describe('checkEs5: ES2015+ features', () => {
  const cases: Array<[string, string]> = [
    ['let-const', 'let a = 1;'],
    ['let-const', 'const a = 1;'],
    ['arrow-function', 'var f = (a) => a;'],
    ['template-literal', 'var s = `a${1}`;'],
    ['tagged-template', 'var s = tag`a`;'],
    ['class', 'class A {}'],
    ['destructuring', 'var { a } = tw.local;'],
    ['default-value', 'function f(a = 1) {}'],
    ['rest', 'function f(...a) {}'],
    ['spread', 'f(...a);'],
    ['for-of', 'for (var x of a) {}'],
    ['shorthand-property', 'var o = { a };'],
    ['shorthand-method', 'var o = { m() {} };'],
    ['computed-property', 'var o = { [k]: 1 };'],
    ['optional-chaining', 'var v = a?.b;'],
    ['nullish-coalescing', 'var v = a ?? b;'],
    ['logical-assignment', 'a ||= 1;'],
    ['exponent', 'var v = 2 ** 3;'],
    ['exponent', 'v **= 2;'],
    ['async-function', 'async function f() {}'],
    ['await', 'async function f() { await g(); }'],
    ['generator', 'function* g() { yield 1; }'],
    ['regexp-flags', 'var r = /a/u;'],
    ['bigint', 'var n = 10n;'],
    ['numeric-literal', 'var n = 0b101;'],
    ['numeric-literal', 'var n = 1_000;'],
    ['new-target', 'function F() { return new.target; }'],
    ['dynamic-import', 'import("x");'],
    ['optional-catch-binding', 'try { f(); } catch { }'],
  ];
  for (const [feature, text] of cases) {
    it(`reports ${feature}: ${text}`, () => {
      expect(features(text)).toContain(feature);
    });
  }

  it('names every feature it reports, and says why', () => {
    const [finding] = checkEs5('var f = () => 1;');
    expect(finding).toEqual({ line: 1, column: 9, feature: 'arrow-function', message: 'arrow functions are not ES5: accepted by the Rhino of BAW 23.0.2 (measured), but not portable to other BAW versions (strict ES5).' });
    expect(checkEs5('var a = b?.c;')[0]!.message).toBe("optional chaining (?.) is not supported by BAW's Rhino engine (strict ES5).");
    for (const [, text] of cases) for (const f of checkEs5(text)) expect(ES5_FEATURES[f.feature]).toBeDefined();
  });

  it('reports every use, in source order, with line and column from 1', () => {
    expect(checkEs5('var a = 1;\nlet b = () => `x`;').map(({ line, column, feature }) => [line, column, feature])).toEqual([
      [2, 1, 'let-const'],
      [2, 9, 'arrow-function'],
      [2, 15, 'template-literal'],
    ]);
  });

  it('reports a construct ES5 rejects that the tree does not show as es5-syntax (a trailing comma in a call)', () => {
    expect(checkEs5('f(a, b,);')).toEqual([expect.objectContaining({ feature: 'es5-syntax', line: 1 })]);
  });
});

describe('checkEs5: modes and syntax errors', () => {
  it('parses conditions, defaults, loop settings and assignment parts as one expression', () => {
    for (const kind of ['flowCondition', 'activityCondition', 'loopCondition', 'completionCondition', 'loopMaximum', 'loopInstances', 'default', 'assignmentTarget', 'assignmentValue']) {
      expect(checkEs5('{ a: 1 }', { kind })).toEqual([]);
      expect(features('a => a', kind)).toEqual(['arrow-function']);
    }
    // As a program, "{ a: 1 }" is a block with a label: also ES5.
    expect(checkEs5('{ a: 1 }', { kind: 'server' })).toEqual([]);
    expect(checkEs5('{ a: 1, b: 2 }', { kind: 'server' })[0].feature).toBe('syntax-error');
  });

  it('allows trailing semicolons and comments after an expression, nothing else', () => {
    expect(checkEs5('tw.local.a == 1; // ok', { kind: 'flowCondition' })).toEqual([]);
    expect(checkEs5('tw.local.a == 1; tw.local.b', { kind: 'flowCondition' })).toEqual([
      { line: 1, column: 18, feature: 'syntax-error', message: 'Unexpected text after the expression.' },
    ]);
    expect(checkEs5('a', { mode: 'program' })).toEqual([]);
  });

  it('names Rhino extensions and undecoded XML character references', () => {
    expect(features('var x = <order id="1"/>;')).toEqual(['e4x']);
    expect(features('for each (var a in list) { f(a); }')).toEqual(['for-each']);
    expect(checkEs5('var a = 1;&#13;\nvar b = 2;')[0]).toMatchObject({ feature: 'xml-character-reference', line: 1 });
  });

  it('counts lines as acorn does: CR LF, a lone CR, LF', () => {
    expect(checkEs5('var a = 1;\r\nvar b = 2;\r\nlet c = 3;')).toEqual([expect.objectContaining({ feature: 'let-const', line: 3, column: 1 })]);
    expect(checkEs5('var a = 1;\rlet c = 3;')).toEqual([expect.objectContaining({ feature: 'let-const', line: 2, column: 1 })]);
    expect(checkEs5('var a = 1;\r\nvar x = <order/>;')[0]).toMatchObject({ feature: 'e4x', line: 2 });
    expect(checkEs5('tw.local.a == 1; // ok\rtw.local.b', { kind: 'flowCondition' })).toEqual([expect.objectContaining({ feature: 'syntax-error', line: 2, column: 1 })]);
    const text = 'var a = 1;\rvar b = 2;\r\nlet c = 3;';
    const entry = { scope: 'app', objectKind: 'service' as const, objectName: 'S', objectId: '1.s', holder: 'N', holderId: 'n', holderKind: 'node' as const, kind: 'server', clientSide: false, text, parts: [{ text, checkKind: 'server' }] };
    expect(sourceLineOf(checkScripts([entry], { es5: true }).problems[0])).toBe('let c = 3;');
  });

  it('reports one syntax error when neither parser takes the text', () => {
    const found = checkEs5('tw.local.x\t==\t', { kind: 'flowCondition' });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ feature: 'syntax-error', line: 1 });
    expect(checkEs5('var = ;\nlet a = 1;')).toEqual([expect.objectContaining({ feature: 'syntax-error', line: 1, column: 5 })]);
  });
});

describe('checkEs5: variable defaults', () => {
  // As Process Designer writes the default of a business object or a list (seen in sample exports).
  const statements = 'var autoObject = new tw.object.Order();\nautoObject.name = "a";\nautoObject.lines = new tw.object.listOf.Line();\nautoObject';

  it('accepts one expression or statements whose last value is the default', () => {
    expect(checkEs5('"golden"', { kind: 'default' })).toEqual([]);
    expect(checkEs5(statements, { kind: 'default' })).toEqual([]);
  });

  it('still reports ES2015+ features and syntax errors in either form', () => {
    expect(checkEs5('let a = 1;\na', { kind: 'default' }).map((f) => f.feature)).toEqual(['let-const']);
    expect(checkEs5('() => 1', { kind: 'default' }).map((f) => f.feature)).toEqual(['arrow-function']);
    expect(checkEs5('two words', { kind: 'default' }).map((f) => f.feature)).toEqual(['syntax-error']);
  });
});

describe('checkEs5: what the Rhino of a measured BAW version accepts (a hint, still a finding)', () => {
  it('says so for const, array destructuring, arrow functions, template literals and shorthand methods, not for let or object destructuring', () => {
    const msg = (text: string) => checkEs5(text).map((f) => f.message);
    expect(msg('const a = 1;')[0]).toMatch(/^const declarations are not ES5: accepted by the Rhino of BAW 23\.0\.2 \(measured; assigning to a const is silently ignored there\), but not portable/);
    expect(msg('let a = 1;')[0]).toBe("let and const declarations are not supported by BAW's Rhino engine (strict ES5).");
    expect(msg('var [a, b] = c;')[0]).toMatch(/^array destructuring is not ES5: accepted by the Rhino of BAW 23\.0\.2/);
    expect(msg('var { a } = c;')[0]).toBe("destructuring is not supported by BAW's Rhino engine (strict ES5).");
    expect(msg('var o = { f() {} };')[0]).toMatch(/^shorthand methods are not ES5: accepted/);
    expect(msg('var t = `x`;')[0]).toMatch(/^template literals are not ES5: accepted/);
  });

  it('adds the hint to the Rhino extensions for each and E4X', () => {
    expect(checkEs5('for each (var x in y) {}')[0]!.message).toBe("for each (...) is a Rhino extension, not ES5; tw-mock cannot run it (accepted by the Rhino of BAW 23.0.2, but not portable).");
    expect(checkEs5('var x = <a/>;')[0]!.message).toMatch(/E4X .* \(accepted by the Rhino of BAW 23\.0\.2, but not portable\)\.$/);
  });
});

