// Shape snapshots: what a case gave without its values, for chain cases
// (snapshot: shape). A value's shape is its type, and for an object the shape
// of each field, for a list the distinct shapes of its items (not how many):
//
//   text, number, boolean, date, null, undefined     a leaf
//   { name: text, total: number }                    an object (keys sorted)
//   [ number ]                                       a list of numbers ([]: empty, items unknown)
//   [ number, text ]                                 a list with items of both shapes
//
// Two shapes differ in a type, a field that is there or not, null or
// undefined where there was a value, or the shape of a list's items. A
// change of value alone (120 → 125) is no difference.

import { isEpvVariable } from './epv';
import { isTwList } from './list';
import { TwMap } from './objects';
import { isDate } from './values';

/** A leaf type, a list of the distinct item shapes, or an object's fields. */
export type Shape = string | Shape[] | { [key: string]: Shape };

/** The shape of a value; undefined for a function or symbol (left out of an object). */
export function shapeOf(value: unknown, seen = new Set<object>()): Shape | undefined {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return 'text';
  if (typeof value === 'number' || typeof value === 'bigint') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (isDate(value)) return 'date';
  if (isEpvVariable(value)) return 'text';
  if (typeof value !== 'object') return 'text';
  if (seen.has(value)) return 'circular';
  seen.add(value);
  try {
    if (isTwList(value) || Array.isArray(value)) {
      const items = isTwList(value) ? value.listToNativeArray() : (value as unknown[]);
      return distinct(items.map((item) => shapeOf(item, seen) ?? 'undefined'));
    }
    const entries: Array<[string, unknown]> =
      value instanceof TwMap ? value.keyArray().map((k, i) => [String(k), value.valueArray()[i]]) : Object.entries(value as Record<string, unknown>);
    const out: Record<string, Shape> = {};
    for (const [k, v] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const s = shapeOf(v, seen);
      if (s !== undefined) out[k] = s;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** The distinct shapes of a list, sorted (so the same items in another order give the same list). */
export function distinct(shapes: readonly Shape[]): Shape[] {
  const byText = new Map<string, Shape>();
  for (const s of shapes) byText.set(JSON.stringify(s), s);
  return [...byText.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, s]) => s);
}

const isObjectShape = (s: unknown): s is Record<string, Shape> => typeof s === 'object' && s !== null && !Array.isArray(s);

/** A shape in words: "text", "a number", "null", "a list", "an object". */
export function shapeWords(s: unknown): string {
  if (Array.isArray(s)) return 'a list';
  if (isObjectShape(s)) return 'an object';
  switch (s) {
    case 'text':
    case 'null':
    case 'undefined':
      return String(s);
    case 'number':
      return 'a number';
    case 'boolean':
      return 'a boolean';
    case 'date':
      return 'a date';
    default:
      return String(s);
  }
}

/** How the differences of one part are said: tw.local paths, or what a call received. */
export interface ShapePhrases {
  changed(path: string, before: unknown, after: unknown): string;
  missing(path: string, before: unknown): string;
  added(path: string, after: unknown): string;
  /** The path of a field under a path. */
  field(path: string, key: string): string;
}

const items = (list: readonly unknown[]) => list.map(shapeWords).join(' or ');

/** Every difference between two shapes, as sentences (with the path each is at). */
export function diffShape(before: unknown, after: unknown, path: string, ph: ShapePhrases, out: Array<{ text: string; at: string }>): void {
  if (isObjectShape(before) && isObjectShape(after)) {
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      const p = ph.field(path, key);
      if (!Object.hasOwn(after, key)) out.push({ text: ph.missing(p, before[key]), at: p });
      else if (!Object.hasOwn(before, key)) out.push({ text: ph.added(p, after[key]), at: p });
      else diffShape(before[key], after[key], p, ph, out);
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    // An empty list says nothing of its items: no difference.
    if (before.length === 0 || after.length === 0) return;
    const p = `${path}[…]`;
    if (before.length === 1 && after.length === 1) return diffShape(before[0], after[0], p, ph, out);
    if (JSON.stringify(before) !== JSON.stringify(after)) out.push({ text: ph.changed(p, items(before), items(after)), at: p });
    return;
  }
  if (JSON.stringify(before) !== JSON.stringify(after)) out.push({ text: ph.changed(path, before, after), at: path });
}

/** The phrases for tw.local: "tw.local.customer.name is now null (was text)." */
export const LOCAL_PHRASES: ShapePhrases = {
  changed: (p, b, a) => `${p} is now ${words(a)} (was ${words(b)}).`,
  missing: (p, b) => `${p} is missing (it was ${words(b)}).`,
  added: (p, a) => `${p} is new (${words(a)}).`,
  field: (p, k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? `${p}.${k}` : `${p}[${JSON.stringify(k)}]`),
};

/** The phrases for the inputs of a call: "Book Round received amount as text (was a number)." */
export function callPhrases(service: string): ShapePhrases {
  const what = (p: string) => (p === '' ? 'its inputs' : p);
  return {
    changed: (p, b, a) => `${service} received ${what(p)} as ${words(a)} (was ${words(b)}).`,
    missing: (p, b) => `${service} no longer receives ${what(p)} (it was ${words(b)}).`,
    added: (p, a) => `${service} now receives ${what(p)} (${words(a)}).`,
    field: (p, k) => (p === '' ? k : /^[A-Za-z_$][\w$]*$/.test(k) ? `${p}.${k}` : `${p}[${JSON.stringify(k)}]`),
  };
}

/** Words for a shape, or for text already in words (a list's items). */
function words(s: unknown): string {
  return typeof s === 'string' && / or |^a |^an /.test(s) ? s : shapeWords(s);
}
