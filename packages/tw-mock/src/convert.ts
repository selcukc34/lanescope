// What BAW does with a value assigned to something typed: a tw.local
// variable, a business object field, a list element (measured on BAW 23.0.2,
// golden tests):
//
//   String     text kept; 12 is a mismatch
//   Integer    a whole number kept; text "12" becomes 12; 7.9 is a mismatch (no rounding)
//   Decimal    a number kept; text "1.5" becomes 1.5
//   Boolean    true/false kept; text "false" becomes false; 0 is a mismatch
//   Date       a Date kept (a TWDate on BAW: tw-mock adds its methods); text is a mismatch
//   a list     a JavaScript array becomes a list (TWList)
//   null, undefined: kept for every type
//
// A mismatch is catchable for a tw.local variable (a JavaException) and
// fatal for a business object field and a list element. Assumed beyond
// what was measured: text "true"/"false" in any case, numbers in text with
// a sign or an exponent (Decimal), a number or a boolean to Date is a
// mismatch, every other type (a business object, Map, ANY, XML …) is not
// checked. An EPV value (TwEpvVariable) counts as its text.

import { isEpvVariable } from './epv';
import { createList, isTwList, type ListHost } from './list';
import { asTwDate } from './twdate';
import { isDate } from './values';

/** The types whose values are checked. */
const CHECKED = new Set(['String', 'Integer', 'Decimal', 'Boolean', 'Date']);

/** A value converted to a type, or BAW's "Type mismatch" text. */
export type Conversion = { ok: true; value: unknown } | { ok: false; message: string };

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

function mismatch(type: string, value: unknown): Conversion {
  let shown: string;
  try {
    shown = String(value);
  } catch {
    shown = Object.prototype.toString.call(value);
  }
  return { ok: false, message: `Type mismatch. Expected "${type}" type, but found: "${javaClassOf(value)}". Value: "${shown}"` };
}

/** A single value (not a list) converted to a System Data type; any other type is not checked. */
export function convertValue(value: unknown, type: string | undefined): Conversion {
  if (value === null || value === undefined || type === undefined || !CHECKED.has(type)) return { ok: true, value: isEpvVariable(value) && type !== undefined && CHECKED.has(type) ? value.text : value };
  const v = isEpvVariable(value) ? value.text : value;
  switch (type) {
    case 'String':
      return typeof v === 'string' ? { ok: true, value: v } : mismatch(type, v);
    case 'Integer':
      if (typeof v === 'number' && Number.isInteger(v)) return { ok: true, value: v };
      if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return { ok: true, value: Number(v) };
      return mismatch(type, v);
    case 'Decimal':
      if (typeof v === 'number') return { ok: true, value: v };
      if (typeof v === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v)) return { ok: true, value: Number(v) };
      return mismatch(type, v);
    case 'Boolean':
      if (typeof v === 'boolean') return { ok: true, value: v };
      if (typeof v === 'string' && /^\s*(true|false)\s*$/i.test(v)) return { ok: true, value: v.trim().toLowerCase() === 'true' };
      return mismatch(type, v);
    case 'Date':
      return isDate(v) ? { ok: true, value: asTwDate(v) } : mismatch(type, v);
    default:
      return { ok: true, value: v };
  }
}

/**
 * A value converted to a declared type: for a list, a JavaScript array
 * becomes a list of that element type (its items converted; an item that
 * does not convert is kept as it is, unmeasured); else convertValue.
 */
export function convertTo(value: unknown, type: string | undefined, isList: boolean, host: ListHost): Conversion {
  if (!isList) return convertValue(value, type);
  if (Array.isArray(value) && !isTwList(value)) {
    return {
      ok: true,
      value: createList(
        value.map((item) => {
          const c = convertValue(item, type);
          return c.ok ? c.value : item;
        }),
        host,
        type,
      ),
    };
  }
  return { ok: true, value };
}
