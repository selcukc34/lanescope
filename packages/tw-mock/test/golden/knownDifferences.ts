// What tw-mock does differently from BAW, as the golden tests measured it.
// golden.test.ts checks every entry: the paths named still differ (an entry
// that no longer differs fails, so the list stays true) and everything else
// of the probe's result is equal.
//
// category:
//   rhino  V8 and Rhino differ and tw-mock cannot (or should not) change it
//   mock   tw-mock's mock of a BAW object differs on purpose (the reason is in the note)
//   todo   measured on BAW, not mocked by tw-mock yet (none since the v0.1.0
//          release prep: what the fatal flow measured is mocked)
//
// Syntax probes (es-*, es5-*, rhino-*) are compared by rhinoSyntax.ts, not here.

export interface KnownDifference {
  probe: string;
  /** Dotted paths in the result ("ok.d.cls"); none: the whole result. */
  paths?: string[];
  category: 'rhino' | 'mock' | 'todo';
  topic: string;
  note: string;
  /** BAW versions it applies to; none: every version measured. */
  baw?: string[];
}

/** Applied to both sides before any comparison; each is a known difference of its own (README "Rhino vs V8"). */
export const CANONICAL_RULES = [
  'Object.prototype.toString of undefined and null: Rhino gives "[object Object]", V8 "[object Undefined]" and "[object Null]"; the class of an undefined or null value is not compared.',
  'Errors: only that a probe threw is compared, not the error class or message (Rhino: JavaException, java.lang.IndexOutOfBoundsException, Rhino messages; tw-mock: TwMockError and V8 messages).',
] as const;

const BO_CLASS = 'A business object is "[object TWObject]" on BAW; tw-mock keeps "[object Object]" so that a test can compare it with a plain object (toEqual).';
const TW_DATE = 'tw.object.Date and a Date variable hold a TWDate on BAW ("[object TWDate]", not instanceof Date); tw-mock holds a JavaScript Date.';

export const KNOWN_DIFFERENCES: KnownDifference[] = [
  { probe: 'default-bo', paths: ['ok.d.cls'], category: 'mock', topic: 'Business object class', note: BO_CLASS },
  { probe: 'q09-new-bo-fields', paths: ['ok.d.cls'], category: 'mock', topic: 'Business object class', note: BO_CLASS },
  { probe: 'bo-local-assign', paths: ['ok.ok.d.cls'], category: 'mock', topic: 'Business object class', note: BO_CLASS },
  {
    probe: 'bo-type-objects',
    paths: ['ok.GoldenItem', 'ok.Map', 'ok.Date'],
    category: 'rhino',
    topic: 'typeof tw.object.<Type>',
    note: 'typeof tw.object.GoldenItem (and Map, Date) is "object" on BAW (a Java host object that can be called with new); in tw-mock a constructor, so "function". A JavaScript object that new accepts is always a function.',
  },
  {
    probe: 'list-string',
    paths: ['ok.ok'],
    category: 'mock',
    topic: 'String(list)',
    note: 'String(list) gives BAW\'s XML (<variable type="String[]"><item …><![CDATA[a]]>…) on BAW; tw-mock gives "a,b". Not mocked: the XML of lists of business objects and other types is not measured. Do not rely on it in a script.',
  },
  { probe: 'q14-tw-object-date', paths: ['ok.d.cls'], category: 'mock', topic: 'TWDate', note: TW_DATE },
  { probe: 'date-local-assign', paths: ['ok.ok.d.cls', 'ok.ok.isDate'], category: 'mock', topic: 'TWDate', note: `${TW_DATE} A JavaScript Date assigned to a Date variable becomes a TWDate on BAW.` },
  {
    probe: 'string-local',
    paths: ['ok.equals'],
    category: 'rhino',
    topic: 'String.prototype.equals',
    note: 'Rhino strings have equals (and equalsIgnoreCase); V8 strings do not: s.equals(t) throws in tw-mock.',
  },
  { probe: 'string-literal', paths: ['ok.equals'], category: 'rhino', topic: 'String.prototype.equals', note: 'As string-local.' },
  { probe: 'string-assigned-back', paths: ['ok.equals'], category: 'rhino', topic: 'String.prototype.equals', note: 'As string-local.' },
  {
    probe: 'string-java',
    category: 'rhino',
    topic: 'Java classes',
    note: 'new java.lang.String(…) works on BAW (a Java object: === to a JavaScript string is false, == true); Java is out of scope in tw-mock (TwMockNotMockedError).',
  },
  { probe: 'num-parse', paths: ['ok.leadingZero'], category: 'rhino', topic: "parseInt('08')", note: "parseInt('08') is NaN in Rhino (a leading 0 reads octal), 8 in V8. Pass the radix: parseInt(text, 10)." },
  {
    probe: 'builtin-es2015',
    paths: ['ok.globals.Symbol', 'ok.globals.Promise', 'ok.globals.Map', 'ok.globals.Set', 'ok.globals.WeakMap', 'ok.globals.Proxy', 'ok.globals.Reflect', 'ok.arrayProto.flat', 'ok.object.entries', 'ok.object.values', 'ok.object.fromEntries'],
    category: 'rhino',
    topic: 'ES2015+ built-ins',
    note: 'BAW 23.0.2 has Array.from/of, find, findIndex, includes, fill, entries, Object.assign, Number.isInteger, String includes/startsWith/padStart/repeat/trimStart, Math.trunc and globalThis, but no Symbol, Promise, Map, Set, WeakMap, Proxy, Reflect, Array.prototype.flat, Object.entries/values/fromEntries; V8 has them all.',
  },
  { probe: 'builtin-rhino', paths: ['ok.java', 'ok.Packages', 'ok.JavaImporter', 'ok.uneval'], category: 'rhino', topic: 'Rhino globals', note: 'java and Packages are objects on BAW (tw-mock: functions that throw TwMockNotMockedError); JavaImporter and uneval exist only on BAW.' },
  { probe: 'builtin-strict-mode', paths: ['ok.value.value'], category: 'rhino', topic: '"use strict"', note: 'Rhino ignores "use strict": assigning an undeclared name works; V8 throws a ReferenceError.' },

  // --- Measured by the fatal flow (round 2) ---------------------------------------------------
  { probe: 'bo-local-assign-plain', paths: ['ok.ok.d.cls'], category: 'mock', topic: 'Business object class', note: `${BO_CLASS} A plain object assigned to a business object variable becomes one on BAW.` },
  {
    probe: 'q14-tw-date-methods',
    paths: ['ok.toISOString'],
    category: 'mock',
    topic: 'TWDate',
    note: `${TW_DATE} tw-mock adds format, parse and formatDate to it but keeps toISOString (undefined on a TWDate), which JSON.stringify and the snapshots of tw-mock need.`,
  },
  { probe: 'list-array-members', category: 'mock', topic: 'Array methods of a list', note: 'A list has no Array methods on BAW (push, map, join … are undefined); tw-mock throws TwMockNotMockedError on reading one, to say so in a test.' },
  {
    probe: 'system-members',
    category: 'mock',
    topic: 'tw.system members',
    note: 'On BAW tw.system has executeServiceByName, currentProcessInstanceID and user, but no throwError or step; tw-mock mocks only what a test passes (TwMockNotMockedError otherwise) and has throwError.',
  },
];

/**
 * What the golden tests did not measure and tw-mock does leniently, with a
 * warning (rule: measured behaviour exactly; the rest lenient, so that a
 * test does not fail where BAW may not). Each entry names the warning's
 * text; test/baw.test.ts checks that tw-mock gives it. A golden round that
 * measures one turns it into exact behaviour and removes it here.
 */
export interface AssumedBehaviour {
  topic: string;
  category: 'assumed, lenient';
  /** What tw-mock does. */
  does: string;
  /** A part of the warning tw-mock gives. */
  warning: string;
}

export const ASSUMED_LENIENT: AssumedBehaviour[] = [
  { topic: 'Object.keys and JSON.stringify of tw.local', category: 'assumed, lenient', does: 'Lists the variables (for-in over tw.local is fatal: measured).', warning: 'A script listed the variables of tw.local' },
  { topic: 'Writing list.length', category: 'assumed, lenient', does: 'Sets the length, filling with null (writing listLength is fatal: measured).', warning: 'A script wrote .length of a list' },
  { topic: 'A boolean (or another primitive) to a String variable, field or list element', category: 'assumed, lenient', does: 'Converted with String() (a number to String is a mismatch: measured).', warning: 'to a value of type String: what BAW does with it is not measured' },
  { topic: 'Text with a sign, spaces or an exponent to Integer or Decimal', category: 'assumed, lenient', does: 'Converted to the number ("12" and "1.5" convert: measured).', warning: 'to a value of type Integer: what BAW does with it is not measured' },
  { topic: 'Text that is not a number to Integer or Decimal; a boolean to a number', category: 'assumed, lenient', does: 'Kept as it is.', warning: 'keeps it as it is (assumed, lenient)' },
  { topic: '"TRUE" in another case to Boolean; a number other than 0 to Boolean', category: 'assumed, lenient', does: 'Converted ("TRUE") or kept (a number); 0 to a Boolean variable is a mismatch, "false" converts (measured).', warning: 'to a value of type Boolean: what BAW does with it is not measured' },
  { topic: '0 to a Boolean field, text to a Date field or list element', category: 'assumed, lenient', does: 'Kept as it is (the same to a tw.local variable is a mismatch: measured).', warning: 'keeps it as it is (assumed, lenient)' },
  { topic: 'An unknown type after tw.object.listOf, or in a toolkit namespace (tw.object.toolkit.<ACR>.<Type>)', category: 'assumed, lenient', does: 'A list without an element type, or a plain object (typeof tw.object.<unknown type> is fatal: measured; listOf.toolkit.TWSYS.String ran on BAW: measured).', warning: 'a type this export and its toolkits do not define: not measured on BAW' },
  { topic: "'X' in tw.object", category: 'assumed, lenient', does: 'True for a type tw-mock knows, false (with a warning) for another.', warning: "in tw.object, a type this export and its toolkits do not define" },
  { topic: 'An object whose variables twx-kit does not read (no input, output or private variable; or a classic declaration its BPMN2 model lacks)', category: 'assumed, lenient', does: 'tw.local is not checked for undeclared names.', warning: 'signature not readable, undeclared-name check off' },
];
