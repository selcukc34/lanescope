// The lint check (lintScript): a TWList member used on a JavaScript array or
// object literal, found by a simple data flow inside one script; and the
// run-time warning when a script reads listLength of such a value.

import { describe, expect, it } from 'vitest';
import { createTw, lintScript, nativeListMessage, NATIVE_LIST_LENGTH_WARNING, runScript, twWarnings } from '../src/index';

const lint = (...lines: string[]) => lintScript(lines.join('\n')).map((f) => [f.line, f.column, f.message]);

describe('lintScript', () => {
  it('finds listLength on a variable given [] earlier in the script', () => {
    expect(lint('var a = [];', 'a[0] = 1;', 'for (var i = 0; i < a.listLength; i++) {}')).toEqual([[3, 23, nativeListMessage('listLength', 'array')]]);
    expect(nativeListMessage('listLength', 'array')).toBe('listLength is undefined on a JavaScript array (the loop never runs); use .length, or create the list with new tw.object.listOf.<Type>()');
  });

  it('follows property paths, tw.local too, and object literals', () => {
    expect(lint('x.users = [];', 'log.info(x.users.listLength);')).toEqual([[2, 18, nativeListMessage('listLength', 'array')]]);
    expect(lint('tw.local.rows = [];', 'tw.local.rows.insertIntoList(0, "a");')).toEqual([[2, 15, nativeListMessage('insertIntoList', 'array')]]);
    expect(lint('var o = {};', 'o.removeIndex(0);', 'var n = o.listToNativeArray();').map(([, , m]) => m)).toEqual([nativeListMessage('removeIndex', 'object'), nativeListMessage('listToNativeArray', 'object')]);
    expect(nativeListMessage('removeIndex', 'array')).toBe('removeIndex is not a function on a JavaScript array (the script fails); use .splice(index, 1), or create the list with new tw.object.listOf.<Type>()');
  });

  it('ends at another assignment to the path or a part of it, and leaves lists and unknown values alone', () => {
    expect(lint('var a = [];', 'a = tw.local.list;', 'a.listLength;')).toEqual([]);
    expect(lint('x.users = [];', 'x = tw.local.order;', 'x.users.listLength;')).toEqual([]);
    expect(lint('var a = new tw.object.listOf.String();', 'a.listLength;')).toEqual([]);
    expect(lint('tw.local.items.listLength;')).toEqual([]);
    // The use before the assignment, in the order of the text: not flagged.
    expect(lint('var n = a.listLength;', 'var a = [];')).toEqual([]);
    // The right side is read before the left side is set.
    expect(lint('var a = [];', 'a = a.listLength;')).toEqual([[2, 7, nativeListMessage('listLength', 'array')]]);
  });

  it('lints scripts that are not ES5 and gives nothing for one that does not parse', () => {
    expect(lint('const a = [];', 'a.listLength;')).toHaveLength(1);
    expect(lint('var a = [;')).toEqual([]);
    expect(lintScript('', {})).toEqual([]);
  });
});

describe('listLength on a value that is not a list, at run time', () => {
  it('is undefined (as on BAW) and warns once per tw', () => {
    const tw = createTw({ local: { items: ['a', 'b'] } });
    runScript(tw, 'var a = []; a[0] = 1; tw.local.n = a.listLength; tw.local.m = ({}).listLength; tw.local.k = tw.local.items.listLength;');
    expect(tw.local.n).toBeUndefined();
    expect(tw.local.m).toBeUndefined();
    expect(tw.local.k).toBe(2);
    expect(twWarnings(tw)).toEqual([NATIVE_LIST_LENGTH_WARNING]);
    runScript(tw, 'var b = []; b.listLength;');
    expect(twWarnings(tw)).toEqual([NATIVE_LIST_LENGTH_WARNING]);
  });

  it('a list or a business object does not warn; writing listLength on an object sets it', () => {
    const tw = createTw({ local: { items: [] } });
    runScript(tw, 'var l = new tw.object.listOf.String(); tw.local.a = l.listLength; var o = {}; o.listLength = 3; tw.local.b = o.listLength; tw.local.keys = JSON.stringify([]);');
    expect(tw.local.a).toBe(0);
    expect(tw.local.b).toBe(3);
    expect(tw.local.keys).toBe('[]');
    expect(twWarnings(tw)).toEqual([]);
  });
});

describe('lintScript: a default of statements', () => {
  it('is linted as a program', () => {
    expect(lintScript('var a = [];\nfor (var i = 0; i < a.listLength; i++) {}\na', { kind: 'default' }).map((f) => f.feature)).toEqual(['twlist-on-native']);
    expect(lintScript('two words', { kind: 'default' })).toEqual([]);
  });
});

describe('epv-value', () => {
  const findings = (text: string) => lintScript(text).map((f) => [f.line, f.column, f.message]);

  it('flags an EPV value in arithmetic, a comparison or a condition, and says what it does on BAW', () => {
    expect(
      findings(
        [
          'tw.local.n = tw.epv.Limits.max + 1;',
          'if (tw.epv.Limits.enabled) { tw.local.a = 1; }',
          "tw.local.b = tw.epv['Limits'].max === 7;",
          'tw.local.c = tw.epv.toolkit.KIT.Settings.retries * 2;',
          "tw.local.d = tw.epv.Limits.name || 'x';",
        ].join('\n'),
      ),
    ).toEqual([
      [1, 14, 'EPV values are objects on BAW; wrap with Number()/String(): tw.epv.Limits.max is text: + concatenates ("7" + 1 is "71")'],
      [2, 5, 'EPV values are objects on BAW; wrap with Number()/String(): tw.epv.Limits.enabled is an object: as a condition it is always true, even for false'],
      [3, 14, 'EPV values are objects on BAW; wrap with Number()/String(): tw.epv.Limits.max is never === a value (always false)'],
      [4, 14, 'EPV values are objects on BAW; wrap with Number()/String(): tw.epv.toolkit.KIT.Settings.retries is converted from its text here; wrap it to say so'],
      [5, 14, 'EPV values are objects on BAW; wrap with Number()/String(): tw.epv.Limits.name is an object: as a condition it is always true, even for false or no value'],
    ]);
    expect(lintScript('tw.local.n = tw.epv.Limits.max + 1;')[0]?.feature).toBe('epv-value');
  });

  it('leaves alone a value wrapped with Number() or String(), a plain read and a whole EPV', () => {
    expect(findings('tw.local.n = Number(tw.epv.Limits.max) + 1;\ntw.local.s = String(tw.epv.Limits.name) + "!";\ntw.local.v = tw.epv.Limits.max;\nvar e = tw.epv.Limits;\nif (tw.epv.Limits) {}')).toEqual([]);
  });
});
