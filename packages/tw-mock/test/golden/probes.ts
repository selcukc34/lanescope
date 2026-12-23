// Golden probes: small synthetic ES5 scripts whose results are compared
// between BAW (Rhino, on a server) and tw-mock (V8 with node:vm).
//
// Each probe's `code` is the body of a function (ES5, it ends with `return`)
// whose value must be plain data: numbers, text, booleans, null, arrays and
// plain objects. The harness (harness.ts) runs every probe in its own
// try/catch, so a probe may throw; the harness then records the error's name
// and message. Probes use the helpers of the harness:
//
//   G.d(v)          { type, cls, value? , java? }: typeof, Object.prototype.toString, the value when primitive
//   G.attempt(fn)   { ok: fn() } or { threw: { name, message, java? } }
//   G.keys(o)       the names for-in visits (at most 40)
//   G.own(o)        the names for-in visits that are own properties
//   G.types(o, ns)  { name: typeof o[name] } for each name
//   G.syntax(src)   compiles src as a function body with new Function: { compiles, value? , error?, runError? }
//   G.list(a)       a new tw.object.listOf.String() holding the texts of a (by index)
//
// Only plain JavaScript values are enumerated in the harness: on BAW, for-in
// over tw.local is fatal (FOR_IN_LOCAL_FATAL), and probes that enumerate or
// probe members of BAW objects are marked MAYBE_FATAL (see bawProbes).
//
// Probes never return a date value, a time zone, a user or an instance id:
// only types, formats and comparisons with fixed values.
//
// "question" names the open run-time question of docs/design.md ("Q6" …) or
// says what else is measured. Q1 to Q5 and Q20 (gateways), Q18 (toolkit
// paths) and the "declared twice" half of Q8 cannot be measured from one
// script task (see README.md in this folder).

export interface Probe {
  id: string;
  question: string;
  code: string;
  /**
   * Set when the probe cannot run on BAW: why. Such a probe is left out of the
   * harness (it would stop the whole script) and kept here with what was observed.
   */
  notOnBaw?: string;
}

/**
 * BAW 23.0.2 (observed with Debug): reading or writing a tw.local name the
 * service does not declare stops the script with
 * com.lombardisoftware.server.core.UndeclaredVariableRuntimeException
 * ("Undeclared local variable, input or output parameter … found in service …
 * You must declare it in order to use it."); try/catch in the script does not
 * catch it. Every variable of variables.ts must therefore exist on the server.
 */
export const UNDECLARED_LOCAL_FATAL =
  'Not measurable on BAW: touching an undeclared tw.local name is a fatal UndeclaredVariableRuntimeException that try/catch does not catch (observed on BAW 23.0.2).';

/**
 * A probe that may stop the script on BAW in the same way (an EPV or
 * environment variable the app does not define, an unknown tw.object type,
 * enumerating or probing a member of a BAW object): left out of the main
 * harness and run by the fatal flow, where an error boundary event catches
 * what try/catch cannot (round 2).
 */
export const MAYBE_FATAL =
  'May stop the script on BAW: left out of the main harness and measured one probe per pass in the fatal flow (fatalHarness.ts, ROUND2.md; BAW 23.0.2 in round 2).';
// MAYBE_FATAL also covers, on tw.local, tw.env, tw.epv, tw.system, tw.object
// and on business objects, lists and maps: for-in, Object.keys,
// Object.getOwnPropertyNames, hasOwnProperty, the in operator, JSON.stringify
// (it enumerates) and reading a member that may not exist (list.length, an
// index out of bounds, a method a type may lack). It also covers assigning a
// value of another type to a typed variable, business object field or list
// element: BAW 23.0.2 stops the script on b.qty = 2.7 with TeamWorksException
// 'Type mismatch. Expected "Integer" type, but found: "java.lang.Double"'
// (no rounding, no truncation; try/catch does not catch it).

/**
 * BAW 23.0.2 (observed with Debug): for-in over tw.local stops the script
 * with UndeclaredVariableRuntimeException for "__iterator__": Rhino asks the
 * object for __iterator__ and BAW counts that as an undeclared variable;
 * try/catch does not catch it.
 */
export const FOR_IN_LOCAL_FATAL =
  'Not measurable on BAW: for-in over tw.local is a fatal UndeclaredVariableRuntimeException ("__iterator__") that try/catch does not catch (observed on BAW 23.0.2).';

/** The probes the harness runs on BAW (without those marked notOnBaw). */
export function bawProbes(probes: readonly Probe[] = PROBES): Probe[] {
  return probes.filter((p) => p.notOnBaw === undefined);
}

/** An ES2015+ (or Rhino-only) syntax probe: compiled with new Function, then run. */
function syntax(id: string, question: string, src: string): Probe {
  return { id, question, code: `return G.syntax(${JSON.stringify(src)});` };
}

export const PROBES: Probe[] = [
  // --- The harness itself ---------------------------------------------------
  {
    id: 'harness-baseline',
    question: 'The harness runs: a plain ES5 value and the syntax helper.',
    code: String.raw`return { sum: 1 + 1, syntax: G.syntax('var a = 1; return a + 1;') };`,
  },

  // --- Q6, Q7: variables without a default ----------------------------------
  { id: 'q06-string-no-default', question: 'Q6: a String private variable without a default.', code: 'return G.d(tw.local.pText);' },
  { id: 'q06-integer-no-default', question: 'Q6: an Integer private variable without a default.', code: 'return G.d(tw.local.pInt);' },
  { id: 'q06-decimal-no-default', question: 'Q6: a Decimal private variable without a default.', code: 'return G.d(tw.local.pDec);' },
  { id: 'q06-boolean-no-default', question: 'Q6: a Boolean private variable without a default.', code: 'return G.d(tw.local.pBool);' },
  { id: 'q06-date-no-default', question: 'Q6: a Date private variable without a default.', code: 'return G.d(tw.local.pDate);' },
  { id: 'q06-map-no-default', question: 'Q6: a Map private variable without a default.', code: 'return G.d(tw.local.pMap);' },
  {
    id: 'q06-bo-no-default',
    question: 'Q6: a business object private variable without a default (null, undefined or an empty object?).',
    code: 'return G.d(tw.local.pItem);',
  },
  {
    id: 'q06-bo-no-default-keys',
    question: 'Q6: the own properties of a business object variable without a default.',
    code: String.raw`var v = tw.local.pItem; return v === null || v === undefined ? null : G.own(v);`,
    notOnBaw: MAYBE_FATAL,
  },
  { id: 'q06-output-no-default', question: 'Q6: the String output before the script sets it.', code: 'return G.d(tw.local.resultJson);' },
  { id: 'q07-list-private-no-default', question: 'Q7: a list private variable without a default (undefined: observed).', code: 'return G.d(tw.local.pList);' },
  { id: 'q07-input-string', question: 'Q6/Q7: a String input that is not passed.', code: 'return G.d(tw.local.inText);' },
  { id: 'q07-input-list', question: 'Q7: a list input that is not passed (null, as unmapped?).', code: 'return G.d(tw.local.inList);' },
  { id: 'q07-input-bo', question: 'Q6/Q7: a business object input that is not passed.', code: 'return G.d(tw.local.inItem);' },
  {
    id: 'local-undeclared',
    question: 'Extra: reading and writing a tw.local name that is not declared.',
    code: String.raw`var read = G.d(tw.local.notDeclaredAnywhere);
var write = G.attempt(function () { tw.local.notDeclaredWritten = 'x'; return G.d(tw.local.notDeclaredWritten); });
return { read: read, write: write };`,
    notOnBaw: UNDECLARED_LOCAL_FATAL,
  },
  {
    id: 'local-names',
    question: 'Extra: what for-in over tw.local visits (sorted).',
    code: String.raw`var k = G.keys(tw.local); k.sort(); return { count: k.length, names: k };`,
    notOnBaw: FOR_IN_LOCAL_FATAL,
  },
  {
    id: 'local-in-operator',
    question: 'Extra: the in operator on tw.local for declared variables without a value.',
    code: String.raw`return { declaredList: 'pList' in tw.local, declaredText: 'pText' in tw.local };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'local-in-undeclared',
    question: 'Extra: the in operator on tw.local for an undeclared name.',
    code: String.raw`return { undeclared: 'notDeclaredAnywhere' in tw.local };`,
    notOnBaw: UNDECLARED_LOCAL_FATAL,
  },

  // --- Defaults, Q8 ----------------------------------------------------------
  { id: 'default-string', question: 'Defaults: a String default.', code: 'return { d: G.d(tw.local.pTextDef), length: tw.local.pTextDef.length };' },
  {
    id: 'default-string-spaces',
    question: 'Defaults: a String default with leading and trailing spaces (kept?).',
    code: 'var s = tw.local.pTextSpaced; return { d: G.d(s), length: s === null || s === undefined ? null : s.length };',
  },
  { id: 'default-integer', question: 'Defaults: an Integer default.', code: 'return G.d(tw.local.pIntDef);' },
  { id: 'default-decimal', question: 'Defaults: a Decimal default.', code: 'return G.d(tw.local.pDecDef);' },
  { id: 'default-boolean', question: 'Defaults: a Boolean default.', code: 'return G.d(tw.local.pBoolDef);' },
  {
    id: 'default-list',
    question: 'Defaults: a List of String default with two items.',
    code: String.raw`var l = tw.local.pListDef;
return { d: G.d(l), listLength: l.listLength, first: G.d(l[0]), second: G.d(l[1]) };`,
  },
  {
    id: 'default-bo',
    question: 'Q9: a business object default with name and qty set, tags not set.',
    code: String.raw`var b = tw.local.pItemDef;
return { d: G.d(b), name: G.d(b.name), qty: G.d(b.qty), tags: G.d(b.tags) };`,
  },
  {
    id: 'default-bo-keys',
    question: 'Q9: the own properties of a business object default.',
    code: 'return G.own(tw.local.pItemDef);',
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q08-default-order',
    question: 'Q8: a default that reads an earlier variable (pOrderSecond = pOrderFirst + "-second").',
    code: 'return { first: G.d(tw.local.pOrderFirst), second: G.d(tw.local.pOrderSecond) };',
  },

  // --- Q9, Q10: business objects -------------------------------------------
  {
    id: 'q09-new-bo-fields',
    question: 'Q9: the fields of new tw.object.GoldenItem() (undefined, null, an empty list?).',
    code: String.raw`var b = new tw.object.GoldenItem();
return { d: G.d(b), name: G.d(b.name), qty: G.d(b.qty), tags: G.d(b.tags) };`,
  },
  {
    id: 'q09-new-bo-keys',
    question: 'Q9: what for-in visits on a new business object (all and own).',
    code: String.raw`var b = new tw.object.GoldenItem(); return { own: G.own(b), keys: G.keys(b) };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q09-new-bo-in-operator',
    question: 'Q9: the in operator and hasOwnProperty for the fields of a new business object.',
    code: String.raw`var b = new tw.object.GoldenItem();
return { nameIn: 'name' in b, tagsIn: 'tags' in b, nameOwn: Object.prototype.hasOwnProperty.call(b, 'name') };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q09-new-bo-list-field',
    question: 'Q9: using the list field of a new business object without creating it.',
    code: String.raw`var b = new tw.object.GoldenItem();
return G.attempt(function () { return b.tags.listLength; });`,
  },
  {
    id: 'q09-bo-json-empty',
    question: 'Q9: JSON.stringify of a new business object.',
    code: 'return G.attempt(function () { return JSON.stringify(new tw.object.GoldenItem()); });',
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q09-bo-json-filled',
    question: 'Extra: JSON.stringify of a business object with every field set.',
    code: String.raw`return G.attempt(function () {
  var b = new tw.object.GoldenItem();
  b.name = 'x';
  b.qty = 2;
  b.tags = new tw.object.listOf.String();
  b.tags[0] = 't';
  return JSON.stringify(b);
});`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q10-undeclared-field',
    question: 'Q10: setting and reading a property GoldenItem does not declare.',
    code: String.raw`var b = new tw.object.GoldenItem();
var read = G.attempt(function () { return G.d(b.notAField); });
var write = G.attempt(function () { b.notAField = 1; return G.d(b.notAField); });
return { read: read, write: write };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'bo-field-coercion',
    question: 'Extra: assigning a text and a fraction to the Integer field and a number to the String field.',
    code: String.raw`var b = new tw.object.GoldenItem();
var text = G.attempt(function () { b.qty = '12'; return G.d(b.qty); });
var fraction = G.attempt(function () { b.qty = 2.7; return G.d(b.qty); });
var number = G.attempt(function () { b.name = 5; return G.d(b.name); });
return { textToInteger: text, fractionToInteger: fraction, numberToString: number };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'bo-array-to-list-field',
    question: 'Extra: assigning a JavaScript array to the list field of a business object.',
    code: String.raw`var b = new tw.object.GoldenItem();
return G.attempt(function () { b.tags = ['a', 'b']; return { d: G.d(b.tags), listLength: b.tags.listLength }; });`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'bo-local-assign',
    question: 'Extra: assigning a new business object to a business object variable.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkItem = new tw.object.GoldenItem(); tw.local.pWorkItem.name = 'w'; return { d: G.d(tw.local.pWorkItem), name: G.d(tw.local.pWorkItem.name) }; });`,
  },
  {
    id: 'bo-local-assign-plain',
    question: 'Extra: assigning a plain object to a business object variable.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkItem = { name: 'p', qty: 1 }; return { d: G.d(tw.local.pWorkItem), name: G.d(tw.local.pWorkItem.name) }; });`,
    notOnBaw: MAYBE_FATAL,
  },
  { id: 'bo-type-objects', question: 'Extra: typeof tw.object, tw.object.GoldenItem and tw.object.listOf.', code: 'return G.types(tw.object, ["GoldenItem", "listOf", "Map", "Date"]);' },
  { id: 'bo-type-unknown', question: 'Extra: typeof tw.object.NotAType (a type the app does not define).', code: 'return G.types(tw.object, ["NotAType"]);', notOnBaw: MAYBE_FATAL },

  // --- Q11 to Q13: lists ----------------------------------------------------
  {
    id: 'list-type',
    question: 'Extra: what a new list is.',
    code: String.raw`return { strings: G.d(new tw.object.listOf.String()), items: G.d(new tw.object.listOf.GoldenItem()), isArray: Array.isArray(new tw.object.listOf.String()) };`,
  },
  {
    id: 'list-index-write',
    question: 'Q13: writing list[0] and list[1] on a new list.',
    code: String.raw`var l = new tw.object.listOf.String(); l[0] = 'a'; l[1] = 'b';
return { listLength: l.listLength, first: G.d(l[0]), second: G.d(l[1]) };`,
  },
  {
    id: 'q11-length',
    question: 'Q11: list.length next to listLength.',
    code: String.raw`var l = G.list(['a', 'b']); return { length: G.d(l.length), listLength: G.d(l.listLength) };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q12-for-in',
    question: 'Q12: what for-in over a list visits.',
    code: String.raw`return G.keys(G.list(['a', 'b']));`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q13-read-out-of-bounds',
    question: 'Q13: reading past the end and at -1.',
    code: String.raw`var l = G.list(['a', 'b']);
return { pastEnd: G.attempt(function () { return G.d(l[5]); }), minusOne: G.attempt(function () { return G.d(l[-1]); }) };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q13-write-past-end',
    question: 'Q13: writing list[4] on a list of two (lengthens the list?).',
    code: String.raw`var l = G.list(['a', 'b']);
return G.attempt(function () { l[4] = 'e'; return { listLength: l.listLength, gap: G.d(l[2]), last: G.d(l[4]) }; });`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q13-insert-bounds',
    question: 'Q13: insertIntoList at the end, past the end and at -1.',
    code: String.raw`var l = G.list(['a', 'b']);
var atEnd = G.attempt(function () { l.insertIntoList(2, 'c'); return { listLength: l.listLength, last: G.d(l[2]) }; });
var past = G.attempt(function () { l.insertIntoList(99, 'x'); return l.listLength; });
var minus = G.attempt(function () { l.insertIntoList(-1, 'x'); return l.listLength; });
var front = G.attempt(function () { l.insertIntoList(0, 'z'); return { listLength: l.listLength, first: G.d(l[0]) }; });
return { atEnd: atEnd, pastEnd: past, minusOne: minus, front: front };`,
  },
  {
    id: 'q13-remove-bounds',
    question: 'Q13: removeIndex inside, at listLength, past the end and at -1.',
    code: String.raw`var l = G.list(['a', 'b', 'c']);
var inside = G.attempt(function () { l.removeIndex(1); return { listLength: l.listLength, second: G.d(l[1]) }; });
var atLength = G.attempt(function () { l.removeIndex(l.listLength); return l.listLength; });
var past = G.attempt(function () { l.removeIndex(99); return l.listLength; });
var minus = G.attempt(function () { l.removeIndex(-1); return l.listLength; });
return { inside: inside, atLength: atLength, pastEnd: past, minusOne: minus };`,
  },
  {
    id: 'list-length-write',
    question: 'Extra: setting listLength shorter and longer.',
    code: String.raw`var l = G.list(['a', 'b', 'c']);
var shorter = G.attempt(function () { l.listLength = 1; return { listLength: l.listLength, second: G.d(l[1]) }; });
var longer = G.attempt(function () { l.listLength = 3; return { listLength: l.listLength, third: G.d(l[2]) }; });
return { shorter: shorter, longer: longer };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'list-native-array',
    question: 'Extra: listToNativeArray: its type and whether it is a copy.',
    code: String.raw`var l = G.list(['a', 'b']);
return G.attempt(function () {
  var a = l.listToNativeArray();
  var d = G.d(a);
  var length = a.length;
  var isArray = Array.isArray(a);
  a[0] = 'z';
  return { d: d, isArray: isArray, length: length, listAfterChange: G.d(l[0]) };
});`,
  },
  { id: 'list-json', question: 'Extra: JSON.stringify of a list.', code: String.raw`return G.attempt(function () { return JSON.stringify(G.list(['a', 'b'])); });`, notOnBaw: MAYBE_FATAL },
  { id: 'list-string', question: 'Extra: String(list).', code: String.raw`return G.attempt(function () { return String(G.list(['a', 'b'])); });` },
  {
    id: 'list-array-members',
    question: 'Extra: which Array members a list has.',
    code: String.raw`return G.types(G.list(['a']), ['push', 'pop', 'forEach', 'map', 'filter', 'indexOf', 'join', 'slice', 'concat', 'sort', 'splice', 'length', 'listLength', 'insertIntoList', 'removeIndex', 'listToNativeArray', 'listAddSelected']);`,
    notOnBaw: MAYBE_FATAL,
  },
  { id: 'list-push', question: 'Extra: calling push on a list.', code: String.raw`var l = G.list(['a']); return G.attempt(function () { l.push('b'); return l.listLength; });`, notOnBaw: MAYBE_FATAL },
  {
    id: 'list-local-array-assign',
    question: 'Extra: assigning a JavaScript array to a List of String variable.',
    code: String.raw`return G.attempt(function () {
  tw.local.pWorkList = ['x', 'y'];
  var l = tw.local.pWorkList;
  return { d: G.d(l), isArray: Array.isArray(l), listLength: G.d(l.listLength) };
});`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'list-element-type',
    question: 'Extra: what an element of a List of String is.',
    code: String.raw`return G.d(G.list(['a'])[0]);`,
  },
  {
    id: 'list-element-number',
    question: 'Extra: writing a number into a List of String.',
    code: String.raw`var l = G.list(['a']); return G.attempt(function () { l[1] = 5; return G.d(l[1]); });`,
    notOnBaw: MAYBE_FATAL,
  },

  // --- Q14: dates -----------------------------------------------------------
  {
    id: 'date-native',
    question: 'Extra: new Date(): its type, toISOString and getTimezoneOffset (types and formats only).',
    code: String.raw`var d = new Date();
var iso = G.attempt(function () { return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(d.toISOString()); });
return { d: G.d(d), isoFormat: iso, offsetType: typeof d.getTimezoneOffset(), epochJson: JSON.stringify(new Date(0)), nowType: typeof Date.now };`,
  },
  {
    id: 'q14-tw-object-date',
    question: 'Q14: new tw.object.Date(): its type and which TWDate methods exist.',
    code: String.raw`var t = new tw.object.Date();
return {
  d: G.d(t),
  isDate: t instanceof Date,
  getTimeType: typeof t.getTime()
};`,
  },
  {
    id: 'q14-tw-date-methods',
    question: 'Q14: which TWDate methods new tw.object.Date() has.',
    code: String.raw`return G.types(new tw.object.Date(), ['format', 'parse', 'formatDate', 'toXMLString', 'getAge', 'addDays', 'setUTCDate', 'toISOString', 'getTime', 'clone']);`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q14-tw-date-format',
    question: 'Q14: calling format on new tw.object.Date(0) with a fixed pattern (UTC parts may differ by time zone: only the shape).',
    code: String.raw`return G.attempt(function () { var s = new tw.object.Date(0).format('yyyy'); return { type: typeof s, fourDigits: /^\d{4}$/.test(String(s)) }; });`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'date-parse',
    question: 'Extra: Date.parse of a date-only and a UTC text, compared with fixed values.',
    code: String.raw`return {
  dateOnlyIsUtc: Date.parse('2026-01-15') === 1768435200000,
  utc: Date.parse('2026-01-15T00:00:00Z') === 1768435200000,
  utcMillis: Date.parse('2026-01-15T00:00:00.000Z') === 1768435200000,
  localParts: new Date(2026, 0, 15).getDate(),
  invalid: isNaN(Date.parse('not a date'))
};`,
  },
  {
    id: 'date-local-assign',
    question: 'Extra: assigning a JavaScript Date to a Date variable.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkDate = new Date(0); return { d: G.d(tw.local.pWorkDate), epoch: tw.local.pWorkDate.getTime() === 0, isDate: tw.local.pWorkDate instanceof Date }; });`,
  },
  {
    id: 'date-local-assign-text',
    question: 'Extra: assigning an ISO text to a Date variable.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkDate = '2026-01-15'; var v = tw.local.pWorkDate; return { type: typeof v, cls: Object.prototype.toString.call(v) }; });`,
    notOnBaw: MAYBE_FATAL,
  },

  // --- Q15: Map -------------------------------------------------------------
  {
    id: 'q15-map-members',
    question: 'Q15: the members of new tw.object.Map().',
    code: String.raw`return G.types(new tw.object.Map(), ['put', 'get', 'containsKey', 'remove', 'size', 'keyArray', 'valueArray', 'keySet', 'values', 'clear', 'isEmpty']);`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q15-map-get',
    question: 'Q15: get of a missing key, put and get, containsKey, size.',
    code: String.raw`var m = new tw.object.Map();
var missing = G.d(m.get('nope'));
m.put('k', 'v');
return { missing: missing, got: G.d(m.get('k')), contains: m.containsKey('k'), containsMissing: m.containsKey('nope'), size: G.d(m.size()) };`,
  },
  {
    id: 'q15-map-key-types',
    question: 'Q15: a number key read as number and as text.',
    code: String.raw`var m = new tw.object.Map();
m.put(1, 'one');
return { byNumber: G.d(m.get(1)), byText: G.d(m.get('1')) };`,
  },
  {
    id: 'q15-map-key-array',
    question: 'Q15: keyArray of a Map and its first key.',
    code: String.raw`var m = new tw.object.Map(); m.put(1, 'one'); return G.attempt(function () { var k = m.keyArray(); return { d: G.d(k), first: G.d(k[0]) }; });`,
    notOnBaw: MAYBE_FATAL,
  },
  { id: 'map-json', question: 'Extra: JSON.stringify of a Map.', code: String.raw`return G.attempt(function () { var m = new tw.object.Map(); m.put('k', 'v'); return JSON.stringify(m); });`, notOnBaw: MAYBE_FATAL },
  { id: 'map-type', question: 'Extra: what a Map is.', code: 'return G.d(new tw.object.Map());' },

  // --- Strings --------------------------------------------------------------
  {
    id: 'string-local',
    question: 'Extra: is a String variable a JavaScript or a Java string?',
    code: String.raw`var s = tw.local.pTextDef;
return {
  d: G.d(s),
  strictEqual: s === 'golden',
  looseEqual: s == 'golden',
  concat: G.d(s + '!'),
  lengthType: typeof s.length,
  equals: typeof s.equals,
  getClass: typeof s.getClass,
  upper: G.d(s.toUpperCase())
};`,
  },
  {
    id: 'string-literal',
    question: 'Extra: a string literal for comparison.',
    code: String.raw`var s = 'golden'; return { d: G.d(s), lengthType: typeof s.length, equals: typeof s.equals, getClass: typeof s.getClass };`,
  },
  {
    id: 'string-assigned-back',
    question: 'Extra: a text written into a String variable and read back.',
    code: String.raw`tw.local.pWorkText = 'abc'; var s = tw.local.pWorkText; return { d: G.d(s), strictEqual: s === 'abc', equals: typeof s.equals };`,
  },
  {
    id: 'string-number-assign',
    question: 'Extra: a number written into a String variable.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkText = 12; return G.d(tw.local.pWorkText); });`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'string-java',
    question: 'Extra: a java.lang.String next to a JavaScript string.',
    code: String.raw`return G.attempt(function () {
  var j = new java.lang.String('golden');
  return { d: G.d(j), strictEqual: j === 'golden', looseEqual: j == 'golden', lengthType: typeof j.length, viaString: String(j) === 'golden' };
});`,
  },
  { id: 'string-concat-null', question: 'Extra: text + a String variable that is null.', code: "return G.d('a' + tw.local.pText);" },

  // --- Equality and numbers -------------------------------------------------
  {
    id: 'eq-integer',
    question: 'Extra: == and === on an Integer variable.',
    code: String.raw`var i = tw.local.pIntDef; return { d: G.d(i), strict: i === 42, looseText: i == '42', plusOne: G.d(i + 1), plusText: G.d(i + '1') };`,
  },
  {
    id: 'eq-decimal',
    question: 'Extra: == and === on a Decimal variable.',
    code: String.raw`var x = tw.local.pDecDef; return { d: G.d(x), strict: x === 2.5, times: G.d(x * 2), plusText: G.d(x + '') };`,
  },
  {
    id: 'eq-boolean',
    question: 'Extra: == and === on a Boolean variable.',
    code: String.raw`var b = tw.local.pBoolDef; return { d: G.d(b), strict: b === true, looseText: b == 'true', looseOne: b == 1, not: !b };`,
  },
  {
    id: 'eq-null-undefined',
    question: 'Extra: === null, === undefined and == null on variables without a value.',
    code: String.raw`return {
  textNull: tw.local.pText === null, textUndefined: tw.local.pText === undefined, textLooseNull: tw.local.pText == null,
  listNull: tw.local.pList === null, listUndefined: tw.local.pList === undefined, listLooseNull: tw.local.pList == null,
  itemNull: tw.local.pItem === null, itemUndefined: tw.local.pItem === undefined
};`,
  },
  {
    id: 'num-float',
    question: 'Extra: floating point.',
    code: String.raw`return { sum: 0.1 + 0.2, exact: 0.1 + 0.2 === 0.3, toFixed: (1.005).toFixed(2), third: String(1 / 3), round: [Math.round(-0.5), Math.round(2.5), Math.round(-2.5)] };`,
  },
  {
    id: 'num-big',
    question: 'Extra: big numbers and their text.',
    code: String.raw`return { past53: String(9007199254740993), plusOne: String(9007199254740992 + 1), e21: String(1e21), e20: String(123456789012345680000), small: String(0.000001), smaller: String(0.0000001) };`,
  },
  {
    id: 'num-division',
    question: 'Extra: division and remainder.',
    code: String.raw`return { half: 7 / 2, byZero: String(1 / 0), remainder: -7 % 3, intDiv: Math.floor(7 / 2) };`,
  },
  {
    id: 'num-integer-assign',
    question: 'Extra: writing a whole number into an Integer variable, then dividing.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkInt = 7; return { d: G.d(tw.local.pWorkInt), divided: G.d(tw.local.pWorkInt / 2) }; });`,
  },
  {
    id: 'num-integer-assign-mismatch',
    question: 'Extra: writing a fraction and a text into an Integer variable.',
    code: String.raw`var fraction = G.attempt(function () { tw.local.pWorkInt = 7.9; return G.d(tw.local.pWorkInt); });
var text = G.attempt(function () { tw.local.pWorkInt = '12'; return G.d(tw.local.pWorkInt); });
return { fraction: fraction, text: text };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'num-decimal-assign',
    question: 'Extra: writing 1/3 and 0.1 + 0.2 into a Decimal variable.',
    code: String.raw`var third = G.attempt(function () { tw.local.pWorkDec = 1 / 3; return G.d(tw.local.pWorkDec); });
var sum = G.attempt(function () { tw.local.pWorkDec = 0.1 + 0.2; return G.d(tw.local.pWorkDec); });
return { third: third, sum: sum };`,
  },
  {
    id: 'num-decimal-assign-text',
    question: 'Extra: writing a text into a Decimal variable.',
    code: String.raw`return G.attempt(function () { tw.local.pWorkDec = '1.5'; return G.d(tw.local.pWorkDec); });`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'bool-assign',
    question: 'Extra: writing a text and a number into a Boolean variable.',
    code: String.raw`var text = G.attempt(function () { tw.local.pWorkBool = 'false'; return G.d(tw.local.pWorkBool); });
var zero = G.attempt(function () { tw.local.pWorkBool = 0; return G.d(tw.local.pWorkBool); });
return { text: text, zero: zero };`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'num-parse',
    question: 'Extra: parseInt, parseFloat and Number.',
    code: String.raw`return {
  leadingZero: parseInt('08'), hex: parseInt('0x1A'), unit: parseInt('12px'), exp: parseFloat('1.5e3abc'),
  emptyIsNaN: isNaN(parseInt('')), numberEmpty: Number(''), numberSpaced: Number(' 12 '), numberText: String(Number('x'))
};`,
  },

  // --- Built-ins -------------------------------------------------------------
  {
    id: 'builtin-es5',
    question: 'Extra: ES5 built-ins (JSON, Array.prototype.forEach/map/filter/indexOf, String.prototype.trim, Object.keys, …).',
    code: String.raw`return {
  json: typeof JSON, stringify: typeof JSON.stringify, parse: typeof JSON.parse,
  array: G.types(Array.prototype, ['forEach', 'map', 'filter', 'indexOf', 'lastIndexOf', 'reduce', 'some', 'every']),
  isArray: typeof Array.isArray,
  trim: typeof String.prototype.trim,
  object: G.types(Object, ['keys', 'create', 'defineProperty', 'freeze', 'getPrototypeOf', 'getOwnPropertyNames']),
  bind: typeof Function.prototype.bind,
  dateNow: typeof Date.now,
  toISOString: typeof Date.prototype.toISOString
};`,
  },
  {
    id: 'builtin-es5-behaviour',
    question: 'Extra: ES5 built-ins give the ES5 results.',
    code: String.raw`return {
  map: [1, 2, 3].map(function (x) { return x * 2; }).join(','),
  filter: [1, 2, 3].filter(function (x) { return x > 1; }).length,
  indexOf: [3, 1, 2].indexOf(2),
  trim: ' x '.trim(),
  keys: Object.keys({ a: 1, b: 2 }).join(','),
  json: JSON.stringify({ a: [1, 'x', null, true], b: { c: 1.5 } }),
  parse: JSON.parse('{"a":[1,2]}').a.length,
  split: 'a,b,'.split(',').length
};`,
  },
  {
    id: 'builtin-json-edges',
    question: 'Extra: JSON.stringify of undefined, NaN, a nested undefined, and with an indent.',
    code: String.raw`return {
  undefinedType: typeof JSON.stringify(undefined),
  nested: JSON.stringify({ a: undefined, b: 1 }),
  nan: JSON.stringify(NaN),
  arrayHole: JSON.stringify([undefined, function () {}]),
  indent: JSON.stringify({ a: 1 }, null, 2)
};`,
  },
  {
    id: 'builtin-es2015',
    question: 'Extra: ES2015+ built-ins.',
    code: String.raw`return {
  globals: G.types(G.global, ['Symbol', 'Promise', 'Map', 'Set', 'WeakMap', 'Proxy', 'Reflect', 'globalThis']),
  array: G.types(Array, ['from', 'of']),
  arrayProto: G.types(Array.prototype, ['find', 'findIndex', 'includes', 'fill', 'flat', 'entries']),
  object: G.types(Object, ['assign', 'entries', 'values', 'fromEntries']),
  number: G.types(Number, ['isInteger', 'isNaN', 'parseFloat', 'EPSILON', 'MAX_SAFE_INTEGER']),
  string: G.types(String.prototype, ['includes', 'startsWith', 'endsWith', 'padStart', 'repeat', 'trimStart']),
  math: G.types(Math, ['trunc', 'sign', 'log10'])
};`,
  },
  {
    id: 'builtin-rhino',
    question: 'Extra: Rhino and Java globals.',
    code: String.raw`return G.types(G.global, ['java', 'Packages', 'XML', 'XMLList', 'importPackage', 'importClass', 'JavaImporter', 'uneval', 'print', 'sync']);`,
  },
  {
    id: 'builtin-function-in-block',
    question: 'Extra: a function declaration inside a block (sloppy mode).',
    code: String.raw`return G.syntax('if (true) { function f() { return 1; } } return f();');`,
  },
  {
    id: 'builtin-strict-mode',
    question: 'Extra: "use strict" in a function body (assigning an undeclared name).',
    code: String.raw`return G.syntax("'use strict'; try { undeclaredStrictName = 1; } catch (e) { return e.name; } return 'no error';");`,
  },

  // --- Q19, tw.system, log -------------------------------------------------
  {
    id: 'q19-system-process',
    question: 'Q19: tw.system.process and the type of tw.system.process.instanceId in a service flow (types only).',
    code: String.raw`return G.attempt(function () {
  var p = tw.system.process;
  var r = { type: typeof p };
  if (p !== null && p !== undefined) { r.instanceIdType = typeof p.instanceId; }
  return r;
});`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'system-members',
    question: 'Extra: the types of some tw.system members (types only).',
    code: String.raw`return G.attempt(function () { return G.types(tw.system, ['throwError', 'executeServiceByName', 'currentProcessInstanceID', 'user', 'step']); });`,
    notOnBaw: MAYBE_FATAL,
  },
  { id: 'log-members', question: 'Extra: the log object and log.info (the harness uses it).', code: String.raw`return { log: typeof log, info: typeof log.info };` },
  { id: 'log-members-other', question: 'Extra: log.debug, log.warn and log.error.', code: String.raw`return G.types(log, ['debug', 'warn', 'error']);`, notOnBaw: MAYBE_FATAL },

  // --- Q16, Q17: EPV and environment variables (optional set-up) --------------
  {
    id: 'q16-epv',
    question: 'Q16: EPV default values by type (optional: needs GoldenEPV).',
    code: String.raw`return G.attempt(function () {
  var e = tw.epv.GoldenEPV;
  var r = {};
  var names = ['eText', 'eInt', 'eDec', 'eBool', 'eNone'];
  for (var i = 0; i < names.length; i++) { r[names[i]] = G.d(e[names[i]]); }
  var date = e.eDate;
  r.eDate = { type: typeof date, cls: Object.prototype.toString.call(date) };
  return r;
});`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    // tw.epv.GoldenEPV.<name> is a TWEpvVariable (q16-epv, BAW 23.0.2): what it gives as a value.
    // eDate is left out of String(): the probes return no date value.
    id: 'q16-epv-values',
    question: 'Q16: the value of an EPV variable: String(), arithmetic, comparison, truthiness.',
    code: String.raw`var e = tw.epv.GoldenEPV;
var text = function (name) { return G.attempt(function () { return String(e[name]); }); };
return {
  eText: text('eText'),
  eInt: text('eInt'),
  eDec: text('eDec'),
  eBool: text('eBool'),
  eNone: text('eNone'),
  intPlusOne: G.attempt(function () { return G.d(e.eInt + 1); }),
  decTimesTwo: G.attempt(function () { return G.d(e.eDec * 2); }),
  textEquals: G.attempt(function () { return { loose: e.eText == 'padded', strict: e.eText === 'padded' }; }),
  boolTruthy: G.attempt(function () { return { truthy: e.eBool ? true : false, loose: e.eBool == true }; }),
  noneIsNull: G.attempt(function () { return { loose: e.eNone == null, strict: e.eNone === null }; })
};`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    id: 'q17-env',
    question: 'Q17: environment variable values (optional: needs GOLDEN_ENV, GOLDEN_ENV_DEFAULT_ONLY, GOLDEN_ENV_EMPTY).',
    code: String.raw`return G.attempt(function () {
  return { env: G.d(tw.env.GOLDEN_ENV), defaultOnly: G.d(tw.env.GOLDEN_ENV_DEFAULT_ONLY), empty: G.d(tw.env.GOLDEN_ENV_EMPTY) };
});`,
    notOnBaw: MAYBE_FATAL,
  },
  {
    // Apart from q17-env, so that a fatal error here does not hide the values of the variables the app defines.
    id: 'q17-env-missing',
    question: 'Q17: an environment variable the app does not define.',
    code: String.raw`return G.attempt(function () { return G.d(tw.env.NOT_AN_ENV_VARIABLE); });`,
    notOnBaw: MAYBE_FATAL,
  },

  // --- Q21: ES2015+ syntax --------------------------------------------------
  syntax('es-let-const', 'Q21: let and const (block scope).', 'let a = 1; { let a = 2; } const b = 3; return a + b;'),
  syntax('es-const-assign', 'Q21: assigning to a const.', "const c = 1; try { c = 2; } catch (e) { return 'threw ' + e.name; } return c;"),
  syntax('es-let-loop-closure', 'Q21: let in a for loop (one binding per iteration).', 'var fs = []; for (let i = 0; i < 2; i++) { fs.push(function () { return i; }); } return fs[0]() + fs[1]();'),
  syntax('es-arrow-function', 'Q21: arrow functions.', 'var f = (x) => x * 2; return f(3);'),
  syntax('es-template-literal', 'Q21: template literals.', 'var n = 2; return `n=${n}`;'),
  syntax('es-tagged-template', 'Q21: tagged templates.', 'function t(s) { return s[0]; } return t`x`;'),
  syntax('es-class', 'Q21: classes with a getter.', 'class A { constructor(x) { this.x = x; } get y() { return this.x + 1; } } return new A(1).y;'),
  syntax('es-destructuring-object', 'Q21: object destructuring.', 'var { a, b } = { a: 1, b: 2 }; return a + b;'),
  syntax('es-destructuring-array', 'Q21: array destructuring.', 'var [a, b] = [1, 2]; return a + b;'),
  syntax('es-default-value', 'Q21: default parameter values.', 'function f(a, b = 2) { return a + b; } return f(1);'),
  syntax('es-rest', 'Q21: rest parameters.', 'function f(...r) { return r.length; } return f(1, 2, 3);'),
  syntax('es-spread-call', 'Q21: spread in a call.', 'function f(a, b) { return a + b; } return f(...[1, 2]);'),
  syntax('es-spread-array', 'Q21: spread in an array literal.', 'return [...[1, 2], 3].length;'),
  syntax('es-for-of', 'Q21: for-of.', 'var s = 0; for (var x of [1, 2, 3]) { s += x; } return s;'),
  syntax('es-shorthand-property', 'Q21: shorthand properties.', 'var a = 1; var o = { a }; return o.a;'),
  syntax('es-shorthand-method', 'Q21: shorthand methods.', 'var o = { f() { return 1; } }; return o.f();'),
  syntax('es-computed-property', 'Q21: computed property names.', "var k = 'a'; var o = { [k]: 1 }; return o.a;"),
  syntax('es-optional-chaining', 'Q21: optional chaining.', 'var o = null; return String(o?.x);'),
  syntax('es-nullish-coalescing', 'Q21: nullish coalescing.', "var o = null; return o ?? 'd';"),
  syntax('es-logical-assignment', 'Q21: logical assignment.', 'var a = null; a ??= 1; return a;'),
  syntax('es-exponent', 'Q21: the exponent operator.', 'return 2 ** 10;'),
  syntax('es-generator', 'Q21: generators.', 'function* g() { yield 1; } return g().next().value;'),
  syntax('es-async-function', 'Q21: async functions.', 'async function f() { return 1; } return typeof f;'),
  syntax('es-regexp-sticky', 'Q21: the y flag of a regular expression.', 'return /a/y.sticky;'),
  syntax('es-regexp-unicode', 'Q21: the u flag of a regular expression.', "return /\\u{61}/u.test('a');"),
  syntax('es-numeric-literal', 'Q21: binary and octal literals.', 'return 0b101 + 0o7;'),
  syntax('es-bigint', 'Q21: BigInt literals.', 'return typeof 1n;'),
  syntax('es-optional-catch-binding', 'Q21: catch without a binding.', "try { throw 1; } catch { return 'caught'; }"),
  syntax('es-trailing-comma-call', 'Q21: a trailing comma in a call.', 'function f(a) { return a; } return f(1,);'),
  syntax('es-new-target', 'Q21: new.target.', 'function F() { this.t = typeof new.target; } return new F().t;'),
  syntax('es5-trailing-comma-literal', 'Q21 (ES5): trailing commas in object and array literals (array length).', 'var o = { a: 1, }; var a = [1, 2,]; return a.length;'),
  syntax('es5-getter', 'Q21 (ES5): a getter in an object literal.', 'var o = { get x() { return 1; } }; return o.x;'),
  syntax('es5-reserved-property', 'Q21 (ES5): reserved words as property names.', 'var o = {}; o.class = 1; o["default"] = 2; return o.class + o["default"];'),
  syntax('rhino-for-each', "Q21 (Rhino): Rhino's for each.", 'var s = 0; for each (var x in [1, 2]) { s += x; } return s;'),
  syntax('rhino-e4x', 'Q21 (Rhino): an E4X XML literal.', 'var x = <a><b>1</b></a>; return String(x.b);'),
  syntax('rhino-expression-closure', "Q21 (Rhino): Rhino's expression closures.", 'var f = function (x) x * 2; return f(2);'),
];
