// What BAW does with a value assigned to something typed: a tw.local
// variable, a business object field, a list element.
//
// Rule: what was measured (BAW 23.0.2, golden tests) is done exactly; what
// was not is lenient (converted where the conversion is plain, else kept)
// with a warning, so that a test does not fail where BAW may not.
//
//   Measured                                            tw.local       field / list element
//   String   a number (12, 5)                           mismatch       mismatch (fatal)
//   Integer  text of digits ("12")                      12             12
//            a fraction (7.9, 2.7)                      mismatch       mismatch (fatal)
//   Decimal  text of a plain number ("1.5")             1.5            1.5 (assumed alike)
//   Boolean  "true" / "false"                           true / false   the same (assumed alike)
//            0                                          mismatch       lenient (not measured)
//   Date     a Date                                     kept (a TWDate on BAW: tw-mock adds its methods)
//            text ("2026-01-15")                        mismatch       lenient (not measured)
//   a list   a JavaScript array                         becomes a list
//   null, undefined: kept for every type.
//
//   Not measured (lenient, with a warning): a boolean or another
//   primitive to String (converted with String()); text with a sign, spaces
//   or an exponent to a number (converted); "TRUE" in another case to Boolean
//   (converted); anything else (kept as it is). Every other type (a business
//   object, Map, ANY, XML …) is not checked. An EPV value (TwEpvVariable)
//   counts as its text (assumed).
//
// A mismatch is catchable for a tw.local variable (a JavaException on BAW)
// and fatal for a business object field and a list element.

import { isEpvVariable } from './epv';
import { createList, isTwList, type ListHost } from './list';
import { asTwDate } from './twdate';
import { isDate } from './values';

/** The types whose values are checked. */
const CHECKED = new Set(['String', 'Integer', 'Decimal', 'Boolean', 'Date']);

/** Where the value goes: a tw.local variable, or a business object field or a list element. */
/** Marks a warning about behaviour BAW 23.0.2 was not measured doing (tw-mock test shows these without --verbose). */
export const ASSUMED_LENIENT = '(assumed, lenient)';

export type Target = 'local' | 'element';

/**
 * A value converted to a type (with a warning when what tw-mock did is not
 * measured on BAW), or BAW's "Type mismatch" text.
 */
export type Conversion = { ok: true; value: unknown; warning?: { key: string; message: string } } | { ok: false; message: string };

/** The Java class BAW names for a JavaScript value (Rhino passes a number as java.lang.Double). */
function javaClassOf(value: unknown): string {
  if (typeof value === 'string') return 'java.lang.String';
  if (typeof value === 'number') return 'java.lang.Double';
  if (typeof value === 'boolean') return 'java.lang.Boolean';
  if (isDate(value)) return 'java.util.Date';
  if (Array.isArray(value)) return 'org.mozilla.javascript.NativeArray';
  if (isTwList(value)) return 'com.lombardisoftware.core.TWObject';
  return 'org.mozilla.javascript.NativeObject';
}

function shown(value: unknown): string {
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

function mismatch(type: string, value: unknown): Conversion {
  return { ok: false, message: `Type mismatch. Expected "${type}" type, but found: "${javaClassOf(value)}". Value: "${shown(value)}"` };
}

/** A conversion BAW 23.0.2 was not measured doing: done leniently, with a warning. */
function lenient(type: string, original: unknown, value: unknown): Conversion {
  const found = javaClassOf(original);
  const converted = value !== original;
  return {
    ok: true,
    value,
    warning: {
      key: `convert:${type}:${found}:${converted ? 'converted' : 'kept'}`,
      message: `A script assigned ${found} ${JSON.stringify(shown(original))} to a value of type ${type}: what BAW does with it is not measured; tw-mock ${
        converted ? `converts it to ${JSON.stringify(value)}` : 'keeps it as it is'
      } ${ASSUMED_LENIENT}. BAW may throw "Type mismatch" here.`,
    },
  };
}

const ok = (value: unknown): Conversion => ({ ok: true, value });

/** A single value (not a list) converted to a System Data type; any other type is not checked. */
export function convertValue(value: unknown, type: string | undefined, target: Target = 'local'): Conversion {
  if (value === null || value === undefined || type === undefined || !CHECKED.has(type)) return ok(value);
  const v = isEpvVariable(value) ? value.text : value;
  switch (type) {
    case 'String':
      if (typeof v === 'string') return ok(v);
      if (typeof v === 'number') return mismatch(type, v);
      if (typeof v === 'boolean' || typeof v === 'bigint') return lenient(type, v, String(v));
      return lenient(type, v, v);
    case 'Integer':
      if (typeof v === 'number') return Number.isInteger(v) ? ok(v) : mismatch(type, v);
      if (typeof v === 'string' && /^\d+$/.test(v)) return ok(Number(v));
      if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return lenient(type, v, Number(v));
      return lenient(type, v, v);
    case 'Decimal':
      if (typeof v === 'number') return ok(v);
      if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) return ok(Number(v));
      if (typeof v === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v)) return lenient(type, v, Number(v));
      return lenient(type, v, v);
    case 'Boolean':
      if (typeof v === 'boolean') return ok(v);
      if (v === 'true' || v === 'false') return ok(v === 'true');
      if (typeof v === 'string' && /^\s*(true|false)\s*$/i.test(v)) return lenient(type, v, v.trim().toLowerCase() === 'true');
      if (v === 0 && target === 'local') return mismatch(type, v);
      return lenient(type, v, v);
    case 'Date':
      if (isDate(v)) return ok(asTwDate(v));
      if (typeof v === 'string' && target === 'local') return mismatch(type, v);
      return lenient(type, v, v);
    default:
      return ok(v);
  }
}

/**
 * A value converted to a declared type: for a list, a JavaScript array
 * becomes a list of that element type (its items converted where they can
 * be, unmeasured: an item that does not convert is kept); else convertValue.
 */
export function convertTo(value: unknown, type: string | undefined, isList: boolean, host: ListHost, target: Target = 'local'): Conversion {
  if (!isList) return convertValue(value, type, target);
  if (Array.isArray(value) && !isTwList(value)) {
    return ok(
      createList(
        value.map((item) => {
          const c = convertValue(item, type, 'element');
          return c.ok ? c.value : item;
        }),
        host,
        type,
      ),
    );
  }
  return ok(value);
}

/** Reports the warning of a conversion, once per kind and tw. */
export function warnConversion(c: Conversion, host: ListHost, where: string): void {
  if (c.ok && c.warning) host.warnOnce(c.warning.key, `${where}: ${c.warning.message}`);
}
