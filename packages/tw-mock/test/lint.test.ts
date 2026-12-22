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
