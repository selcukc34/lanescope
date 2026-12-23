// The lint check (lintScript): a TWList member used on a JavaScript array or
// object literal, found by a simple data flow inside one script; and the
// run-time warning when a script reads listLength of such a value.

import { describe, expect, it } from 'vitest';
import { createTw, lintScript, nativeListMessage, NATIVE_LIST_LENGTH_WARNING, runScript, twWarnings, type LintType, type LintTypes } from '../src/index';

const lint = (...lines: string[]) => lintScript(lines.join('\n')).map((f) => [f.line, f.column, f.message]);

describe('lintScript', () => {
  it('finds listLength on a variable given [] earlier in the script', () => {
    expect(lint('var a = [];', 'a[0] = 1;', 'for (var i = 0; i < a.listLength; i++) {}')).toEqual([[3, 23, nativeListMessage('listLength', 'array')]]);
    expect(nativeListMessage('listLength', 'array')).toBe('listLength is undefined on a JavaScript array (the loop never runs); use .length, or create the list with new tw.object.listOf.<Type>()');
  });

  it('follows property paths, tw.local too, and object literals', () => {
    // Without types, the target's type is not known: the finding says so.
    expect(lint('x.users = [];', 'log.info(x.users.listLength);')).toEqual([[2, 18, nativeListMessage('listLength', 'array', true)]]);
    expect(lint('tw.local.rows = [];', 'tw.local.rows.insertIntoList(0, "a");')).toEqual([[2, 15, nativeListMessage('insertIntoList', 'array', true)]]);
    expect(lint('var role = {};', 'role.users = [];', 'role.users.listLength;')).toEqual([[3, 12, nativeListMessage('listLength', 'array')]]);
    expect(lint('var role = {};', 'role.a.users = [];', 'role.a.users.listLength;')).toEqual([[3, 14, nativeListMessage('listLength', 'array')]]);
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

describe('lintScript with types: an array given to a typed list is a list on BAW', () => {
  // ids: List of String, name: String, order: Order; Order { tags: List of String, item: Item, note: String }; Item { codes: List of String }.
  const locals: Record<string, LintType> = { ids: { type: 'String', isList: true }, name: { type: 'String', isList: false }, order: { type: 'Order', isList: false } };
  const fields: Record<string, Record<string, LintType>> = {
    Order: { tags: { type: 'String', isList: true }, item: { type: 'Item', isList: false }, note: { type: 'String', isList: false } },
    Item: { codes: { type: 'String', isList: true } },
  };
  const types: LintTypes = { local: (n) => locals[n], field: (t, f) => fields[t]?.[f] };
  const typed = (...lines: string[]) => lintScript(lines.join('\n'), { types }).map((f) => [f.line, f.column, f.message]);

  it('a list variable of tw.local, a list field of tw.local, of new tw.object.<T>() and of an alias: no finding', () => {
    expect(typed('tw.local.ids = ["1", "2"];', 'for (var i = 0; i < tw.local.ids.listLength; i++) {}')).toEqual([]);
    expect(typed('tw.local.order.tags = [];', 'tw.local.order.tags.listLength;')).toEqual([]);
    expect(typed('tw.local.order.item.codes = [];', 'tw.local.order.item.codes.insertIntoList(0, "a");')).toEqual([]);
    expect(typed('var b = new tw.object.Order();', 'b.tags = ["a", "b"];', 'b.tags.listLength;')).toEqual([]);
    expect(typed('var b = new tw.object.toolkit.ACR.Order();', 'b.item.codes = [];', 'b.item.codes.listLength;')).toEqual([]);
    expect(typed('var b = tw.local.order;', 'b.tags = [];', 'b.tags.listLength;')).toEqual([]);
  });

  it('a target that is not a list, or a plain variable: the finding stays', () => {
    expect(typed('tw.local.name = [];', 'tw.local.name.listLength;')).toEqual([[2, 15, nativeListMessage('listLength', 'array')]]);
    expect(typed('tw.local.order.note = [];', 'tw.local.order.note.listLength;')).toEqual([[2, 21, nativeListMessage('listLength', 'array')]]);
    expect(typed('var a = tw.local.ids;', 'a = [];', 'a.listLength;')).toEqual([[3, 3, nativeListMessage('listLength', 'array')]]);
  });

  it('a type that is not known: the finding says so', () => {
    const unknown = nativeListMessage('listLength', 'array', true);
    expect(unknown).toBe('the value may be a JavaScript array here (type unknown); listLength is then undefined (the loop never runs); use .length, or create the list with new tw.object.listOf.<Type>()');
    expect(typed('tw.local.other = [];', 'tw.local.other.listLength;')).toEqual([[2, 16, unknown]]);
    expect(typed('tw.local.order.missing = [];', 'tw.local.order.missing.listLength;')).toEqual([[2, 24, unknown]]);
    expect(typed('var b = new tw.object.Unknown();', 'b.tags = [];', 'b.tags.listLength;')).toEqual([[3, 8, unknown]]);
    expect(typed('b.tags = [];', 'b.tags.listLength;')).toEqual([[2, 8, unknown]]);
    // An object given to a typed list: not measured.
    expect(typed('tw.local.ids = {};', 'tw.local.ids.listLength;')).toEqual([[2, 14, nativeListMessage('listLength', 'object', true)]]);
    // Another assignment ends what a variable's type was.
    expect(typed('var b = new tw.object.Order();', 'b = x;', 'b.tags = [];', 'b.tags.listLength;')).toEqual([[4, 8, unknown]]);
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
