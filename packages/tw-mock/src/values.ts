// Values from the export and from the caller, made into what a script sees.

import { createList, isTwList, type ListHost } from './list';

/**
 * Literal text read by its System Data type: the default of an EPV
 * variable (verified: literal text, not JavaScript) and, by assumption, of a
 * business object field. String keeps the text as written; Integer,
 * Decimal and Boolean are converted (empty text is null); text that does not
 * fit its type, and any other type, stays text with a warning.
 */
export function literalByType(text: string | undefined, typeName: string | undefined, what: string, warn: (message: string) => void): unknown {
  if (text === undefined) return null;
  const trimmed = text.trim();
  if (typeName === 'String') return text;
  if ((typeName === 'Integer' || typeName === 'Decimal' || typeName === 'Boolean') && trimmed === '') return null;
  if (typeName === 'Integer' && /^[+-]?\d+$/.test(trimmed)) return Number(trimmed);
  if (typeName === 'Decimal' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) return Number(trimmed);
  if (typeName === 'Boolean' && /^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true';
  if (typeName === 'Integer' || typeName === 'Decimal' || typeName === 'Boolean') {
    warn(`${what}: ${JSON.stringify(text)} is not a ${typeName}; it is kept as text.`);
  } else {
    warn(`${what}: values of type ${typeName ?? 'unknown'} are not converted; the default is kept as text.`);
  }
  return text;
}

/** A Date, also one made in a script's context (another realm). */
export function isDate(value: unknown): value is Date {
  return Object.prototype.toString.call(value) === '[object Date]';
}

/** A plain object (an object literal or JSON), as opposed to a list, a date or a class instance. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || isTwList(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype || Object.getPrototypeOf(proto) === null;
}

/** `over` merged into a copy of `base`: plain objects key by key, anything else replaced. */
export function deepMerge(base: Record<string, unknown>, over: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over ?? {})) {
    const current = out[key];
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return out;
}

/** A deep copy of plain objects, the rest shared. */
export function clonePlain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clonePlain);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clonePlain(v)]));
  return value;
}

/**
 * A value the caller passes for tw.local: copied, with every JavaScript
 * array (nested ones too) made into a list, as BAW holds lists.
 */
export function fromCaller(value: unknown, host: ListHost): unknown {
  if (isTwList(value)) return value;
  if (Array.isArray(value)) return createList(value.map((v) => fromCaller(v, host)), host);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromCaller(v, host)]));
  return value;
}

/** A value a default or an assignment computed: a JavaScript array becomes a list; anything else is kept as it is. */
export function fromScript(value: unknown, host: ListHost): unknown {
  return Array.isArray(value) && !isTwList(value) ? createList(value, host) : value;
}
