// The value of an EPV variable as a script sees it: on BAW a TWEpvVariable
// object, not the typed value (measured on BAW 23.0.2, golden q16-epv,
// q16-epv-values):
//
//   String(e.eInt)         "7"       the text
//   e.eInt + 1             "71"      + concatenates
//   e.eDec * 2             2.5       other arithmetic converts
//   e.eText == 'padded'    true      == compares the text; === is false
//   e.eBool == true        false     ("true" == 1)
//   e.eBool ? … : …        truthy    an object, even for false
//   e.eNone == null        false     an object; String() gives ""
//
// tw-mock's TwEpvVariable gives exactly that: valueOf and toString return
// the text. Wrap with Number() or String() before computing with it (check's
// lint rule epv-value says where a script does not).

import { isDate, isPlainObject } from './values';

/** An EPV variable's value as a script sees it on BAW. */
export class TwEpvVariable {
  /** The value as typed in the export (or given by the test). */
  readonly value: unknown;
  /** What String() gives: the text ("" for none). */
  readonly text: string;

  constructor(value: unknown) {
    this.value = value;
    this.text = value === null || value === undefined ? '' : isDate(value) ? value.toISOString() : String(value);
    Object.freeze(this);
  }

  /** Object.prototype.toString gives "[object TWEpvVariable]", as on BAW. */
  get [Symbol.toStringTag](): string {
    return 'TWEpvVariable';
  }

  toString(): string {
    return this.text;
  }

  valueOf(): string {
    return this.text;
  }

  /** JSON.stringify writes the text (assumed). */
  toJSON(): string {
    return this.text;
  }
}

/** True for an EPV variable's value. */
export function isEpvVariable(value: unknown): value is TwEpvVariable {
  return value instanceof TwEpvVariable;
}

function wrapVariables(variables: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(variables)) {
    out[name] = isEpvVariable(value) || (typeof value === 'object' && value !== null && !isDate(value)) ? value : new TwEpvVariable(value);
  }
  return out;
}

/**
 * tw.epv with every variable's value as a TwEpvVariable: tw.epv.<epv>.<name>,
 * and tw.epv.toolkit.<acronym>.<epv>.<name>. An object given as a variable's
 * value (a test's own) is kept as it is.
 */
export function wrapEpvs(epv: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(epv)) {
    if (name === 'toolkit' && isPlainObject(value)) {
      out[name] = Object.fromEntries(Object.entries(value).map(([acronym, epvs]) => [acronym, isPlainObject(epvs) ? wrapEpvs(epvs) : epvs]));
    } else {
      out[name] = isPlainObject(value) ? wrapVariables(value) : value;
    }
  }
  return out;
}
