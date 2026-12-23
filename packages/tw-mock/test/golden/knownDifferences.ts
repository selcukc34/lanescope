// What tw-mock does differently from BAW, as the golden tests measured it.
// golden.test.ts checks every entry: the paths named still differ (an entry
// that no longer differs fails, so the list stays true) and everything else
// of the probe's result is equal.
//
// category:
//   rhino  V8 and Rhino differ and tw-mock cannot (or should not) change it
//   mock   tw-mock's mock of a BAW object differs on purpose (the reason is in the note)
//   todo   measured on BAW, not mocked by tw-mock yet: to be done in release prep
//          (README "Rhino vs V8", docs/design.md); most were measured by the fatal flow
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

const FATAL_UNDECLARED =
  'BAW stops the script (UndeclaredVariableRuntimeException; try/catch does not catch it, an error boundary event does); tw-mock reads an undeclared tw.local name as undefined and lets a script write it.';
const FATAL_TYPE =
  'BAW stops the script on a value of another type assigned to a business object field or a list element (TeamWorksException: Type mismatch; try/catch does not catch it, an error boundary event does); tw-mock keeps the value as given.';
const LOCAL_TYPE =
  'Assigning to a typed tw.local variable, BAW converts what it can (text "12" to Integer 12, "1.5" to Decimal 1.5, "false" to Boolean false) and throws a catchable JavaException (TeamWorksException: Type mismatch) for the rest (7.9 to Integer, 0 to Boolean, 12 to String, text to Date); tw-mock keeps the value as given.';
const BO_ENUMERATION =
  'On BAW a business object has no enumerable fields (for-in and Object.keys visit nothing, the in operator and hasOwnProperty are false); tw-mock\'s business object is a plain object with its fields as own properties.';
const ARRAY_TO_LIST = 'On BAW a JavaScript array assigned to a list variable or a list field becomes a list (TWObject, listLength); tw-mock keeps the Array.';
const EPV_OBJECT =
  'On BAW tw.epv.<epv>.<name> is a TWEpvVariable object: String() gives the text, arithmetic other than + converts (eDec * 2 is 2.5), + concatenates (eInt + 1 is "71"), == compares the text (eText == "padded") but === is false, eBool == true is false and eNone == null is false; tw-mock gives the typed value (7, true, null).';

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

  // --- Measured by the fatal flow (round 2), not mocked yet: release prep -------------------
  { probe: 'local-undeclared', category: 'todo', topic: 'Undeclared tw.local name', note: FATAL_UNDECLARED },
  { probe: 'local-in-undeclared', category: 'todo', topic: 'Undeclared tw.local name', note: `${FATAL_UNDECLARED} Even the in operator stops the script.` },
  { probe: 'local-names', category: 'todo', topic: 'for-in over tw.local', note: 'BAW stops the script: Rhino asks tw.local for __iterator__, which BAW counts as an undeclared variable; tw-mock lists the variables.' },
  { probe: 'local-in-operator', category: 'todo', topic: 'The in operator on tw.local', note: 'On BAW the in operator is false for a declared variable without a value; tw-mock gives true.' },
  { probe: 'q10-undeclared-field', category: 'todo', topic: 'Undeclared business object field', note: 'BAW stops the script when a field the business object does not declare is read or written (TeamWorksException: Property … is not declared); tw-mock reads undefined and keeps the write.' },
  { probe: 'bo-field-coercion', category: 'todo', topic: 'Type of a business object field', note: FATAL_TYPE },
  { probe: 'list-element-number', category: 'todo', topic: 'Type of a list element', note: FATAL_TYPE },
  { probe: 'string-number-assign', category: 'todo', topic: 'Type of a tw.local variable', note: LOCAL_TYPE },
  { probe: 'num-integer-assign-mismatch', category: 'todo', topic: 'Type of a tw.local variable', note: LOCAL_TYPE },
  { probe: 'num-decimal-assign-text', category: 'todo', topic: 'Type of a tw.local variable', note: LOCAL_TYPE },
  { probe: 'bool-assign', category: 'todo', topic: 'Type of a tw.local variable', note: LOCAL_TYPE },
  { probe: 'date-local-assign-text', category: 'todo', topic: 'Type of a tw.local variable', note: LOCAL_TYPE },
  { probe: 'list-length-write', category: 'todo', topic: 'list.length', note: 'Writing list.length stops the script on BAW (TeamWorksRuntimeException: the object is created as an array); tw-mock changes the length. Reading it works on both (q11-length).' },
  { probe: 'bo-type-unknown', category: 'todo', topic: 'Unknown tw.object type', note: 'Reading tw.object.<a type the app does not define> stops the script on BAW (TeamWorksJavaScriptException: Unknown IBM Business …); tw-mock throws a catchable TwMockError.' },
  { probe: 'default-bo-keys', category: 'todo', topic: 'Enumerating a business object', note: BO_ENUMERATION },
  { probe: 'q09-new-bo-keys', category: 'todo', topic: 'Enumerating a business object', note: BO_ENUMERATION },
  { probe: 'q09-new-bo-in-operator', category: 'todo', topic: 'Enumerating a business object', note: BO_ENUMERATION },
  { probe: 'q09-bo-json-empty', category: 'todo', topic: 'JSON.stringify of a business object', note: 'JSON.stringify(new tw.object.GoldenItem()) is "{}" on BAW (fields that are null are left out); tw-mock writes every field as null.' },
  { probe: 'q09-bo-json-filled', category: 'todo', topic: 'JSON.stringify of a business object', note: 'BAW writes the fields in an order of its own (qty, name, tags; neither declaration nor assignment order); tw-mock in declaration order.' },
  { probe: 'bo-array-to-list-field', category: 'todo', topic: 'An array assigned to a list', note: ARRAY_TO_LIST },
  { probe: 'list-local-array-assign', category: 'todo', topic: 'An array assigned to a list', note: ARRAY_TO_LIST },
  { probe: 'bo-local-assign-plain', paths: ['ok.ok.d.cls'], category: 'mock', topic: 'Business object class', note: `${BO_CLASS} A plain object assigned to a business object variable becomes one on BAW.` },
  { probe: 'q12-for-in', category: 'todo', topic: 'for-in over a list', note: 'for-in over a list visits nothing on BAW; tw-mock visits the indexes.' },
  { probe: 'q13-read-out-of-bounds', category: 'todo', topic: 'Reading past the end of a list', note: 'Reading past the end of a list, or at -1, gives null on BAW; tw-mock gives undefined.' },
  { probe: 'q13-write-past-end', category: 'todo', topic: 'Writing past the end of a list', note: 'Writing past the end fills the gap with null on BAW; tw-mock leaves undefined.' },
  { probe: 'list-array-members', category: 'mock', topic: 'Array methods of a list', note: 'A list has no Array methods on BAW (push, map, join … are undefined); tw-mock throws TwMockNotMockedError on reading one, to say so in a test.' },
  { probe: 'map-json', category: 'todo', topic: 'JSON.stringify of a Map', note: 'JSON.stringify of a tw.object.Map is "{}" on BAW; tw-mock writes its entries.' },
  { probe: 'q14-tw-date-methods', category: 'todo', topic: 'TWDate methods', note: `${TW_DATE} TWDate has format, parse and formatDate and no toISOString; a JavaScript Date has toISOString and none of the others.` },
  { probe: 'q14-tw-date-format', category: 'todo', topic: 'TWDate methods', note: 'TWDate.format(pattern) works on BAW; tw-mock\'s Date has no format.' },
  { probe: 'q15-map-members', category: 'todo', topic: 'tw.object.Map members', note: 'tw.object.Map has isEmpty on BAW; tw-mock\'s Map does not.' },
  { probe: 'q16-epv', category: 'todo', topic: 'EPV values', note: EPV_OBJECT },
  { probe: 'q16-epv-values', category: 'todo', topic: 'EPV values', note: EPV_OBJECT },
  { probe: 'q19-system-process', category: 'todo', topic: 'tw.system.process in a service flow', note: 'tw.system.process is undefined in a service flow run with Debug on BAW; tw-mock gives an object with instanceId "1".' },
  {
    probe: 'system-members',
    category: 'mock',
    topic: 'tw.system members',
    note: 'On BAW tw.system has executeServiceByName, currentProcessInstanceID and user, but no throwError or step; tw-mock mocks only what a test passes (TwMockNotMockedError otherwise) and has throwError.',
  },
];
