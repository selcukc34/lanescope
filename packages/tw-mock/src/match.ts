// Expectations of a test: a value as written, compared with what a script
// left, with a few matchers.
//
//   100, "text", true, null    equal, and of the same type ("100" is not 100)
//   { a: 1 }                   an object with at least these keys (partial:
//                              keys not written are not looked at)
//   [1, 2]                     a list of exactly these items
//   { $any: true }             any value but undefined (null counts)
//   { $absent: true }          undefined or missing (null is a value)
//   { $gt: 0 }, $gte, $lt, $lte    a number in range
//   { $approx: { value: 1.2, tolerance: 0.01 } }    a number near value
//   { $contains: "x" }         text containing it, or a list with an item
//                              that matches it
//   { $length: 3 }             text or a list of that length ($length takes
//                              a matcher too: { $length: { $gt: 0 } })
//
// Several matchers in one object must all hold ({ $gt: 0, $lt: 10 }).
// A date compares equal to its ISO text (2026-01-15T09:00:00.000Z).
// Every mismatch is one sentence that names the path: "tw.local.total is
// 100, expected 120."

import { isEpvVariable } from './epv';
import { TwMockError } from './errors';
import { closestNames } from './identity';
import { isTwList } from './list';
import { TwMap } from './objects';
import { isDate, isPlainObject } from './values';

/** The matchers an expectation can use. */
export const MATCHERS = ['$any', '$absent', '$gt', '$gte', '$lt', '$lte', '$approx', '$contains', '$length'] as const;
export type MatcherName = (typeof MATCHERS)[number];

/** The tolerance of $approx when none is given. */
export const DEFAULT_TOLERANCE = 1e-6;

/** One difference between a value and its expectation. */
export interface Mismatch {
  /** Where: "tw.local.total", "tw.local.items[2].name". */
  path: string;
  /** The key path inside the expectation that did not match (["total"], ["items", 2, "name"]). */
  at?: Array<string | number>;
  /** One sentence. */
  message: string;
}

/** A problem with an expectation itself (an unknown matcher, a wrong operand), at a key path inside it. */
export interface ExpectationProblem {
  at: Array<string | number>;
  message: string;
}

/** True for an object whose keys start with "$": a matcher, not an object to compare with. */
export function isMatcher(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value) && Object.keys(value).some((k) => k.startsWith('$'));
}

/**
 * The problems of an expectation (an unknown "$" key, with the closest
 * name; a matcher mixed with plain keys; a wrong operand). Empty when it can
 * be used.
 */
export function checkExpectation(expected: unknown, at: Array<string | number> = []): ExpectationProblem[] {
  const out: ExpectationProblem[] = [];
  if (Array.isArray(expected)) {
    expected.forEach((item, i) => out.push(...checkExpectation(item, [...at, i])));
    return out;
  }
  if (!isPlainObject(expected)) return out;
  const keys = Object.keys(expected);
  if (!keys.some((k) => k.startsWith('$'))) {
    for (const key of keys) out.push(...checkExpectation(expected[key], [...at, key]));
    return out;
  }
  const plain = keys.filter((k) => !k.startsWith('$'));
  if (plain.length > 0) {
    out.push({ at: [...at, plain[0]], message: `a matcher cannot be mixed with plain keys (${plain.map((k) => JSON.stringify(k)).join(', ')}); put the matcher on the value it tests.` });
  }
  for (const key of keys.filter((k) => k.startsWith('$'))) {
    const operand = expected[key];
    const here = [...at, key];
    if (!(MATCHERS as readonly string[]).includes(key)) {
      const close = closestNames(key, MATCHERS.map((name) => ({ name })), 1);
      out.push({ at: here, message: `unknown matcher ${JSON.stringify(key)}${close.length > 0 ? ` — did you mean ${JSON.stringify(close[0].name)}?` : ''} (matchers: ${MATCHERS.join(', ')})` });
      continue;
    }
    const problem = operandProblem(key as MatcherName, operand);
    if (problem) out.push({ at: here, message: problem });
    else if (key === '$contains' || key === '$length') out.push(...checkExpectation(operand, here));
  }
  return out;
}

function operandProblem(name: MatcherName, operand: unknown): string | undefined {
  switch (name) {
    case '$any':
    case '$absent':
      return operand === true ? undefined : `${name} takes true (${name}: true).`;
    case '$gt':
    case '$gte':
    case '$lt':
    case '$lte':
      return typeof operand === 'number' && !Number.isNaN(operand) ? undefined : `${name} takes a number.`;
    case '$approx': {
      if (!isPlainObject(operand) || typeof operand.value !== 'number') return '$approx takes { value: <number>, tolerance: <number> }.';
      const extra = Object.keys(operand).filter((k) => k !== 'value' && k !== 'tolerance');
      if (extra.length > 0) return `$approx takes value and tolerance only, not ${JSON.stringify(extra[0])}.`;
      if (operand.tolerance !== undefined && (typeof operand.tolerance !== 'number' || operand.tolerance < 0)) return '$approx: tolerance is a number of 0 or more.';
      return undefined;
    }
    case '$contains':
      return operand === undefined ? '$contains takes a value.' : undefined;
    case '$length':
      return typeof operand === 'number' || isMatcher(operand) ? undefined : '$length takes a number or a matcher ({ $gt: 0 }).';
  }
}

/** True when `actual` meets `expected`. */
export function matches(actual: unknown, expected: unknown): boolean {
  return match(actual, expected).length === 0;
}

/**
 * Compares a value with its expectation; every difference as a sentence.
 * An expectation that cannot be used (see checkExpectation) throws a
 * TwMockError.
 */
export function match(actual: unknown, expected: unknown, path = 'value'): Mismatch[] {
  const problems = checkExpectation(expected);
  if (problems.length > 0) throw new TwMockError(`Expectation of ${path}${problems[0].at.length > 0 ? `${keyPath(problems[0].at)}` : ''}: ${problems[0].message}`);
  const out: Mismatch[] = [];
  compare(plainValue(actual), expected, path, out, []);
  return out;
}

/** A list as an array and a map as an object (what a test writes for them); anything else as it is. */
export function plainValue(value: unknown): unknown {
  if (isTwList(value)) return value.listToNativeArray();
  if (isEpvVariable(value)) return value.text;
  if (value instanceof TwMap) return Object.fromEntries(value.keyArray().map((k, i) => [String(k), value.valueArray()[i]]));
  return value;
}

function compare(actual: unknown, expected: unknown, path: string, out: Mismatch[], at: Array<string | number> = []): void {
  const fail = (message: string) => out.push({ path, message, at });
  if (isMatcher(expected)) {
    for (const [name, operand] of Object.entries(expected)) matcher(name as MatcherName, operand, actual, path, out, at);
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return void fail(`${path} is ${describe(actual)}, expected a list of ${expected.length}.`);
    if (actual.length !== expected.length) return void fail(`${path} has ${count(actual.length, 'item')}, expected ${expected.length}: ${describe(actual)}.`);
    expected.forEach((item, i) => compare(plainValue(actual[i]), item, `${path}[${i}]`, out, [...at, i]));
    return;
  }
  if (isPlainObject(expected)) {
    if (!isObjectLike(actual)) return void fail(`${path} is ${describe(actual)}, expected an object.`);
    for (const [key, value] of Object.entries(expected)) compare(plainValue((actual as Record<string, unknown>)[key]), value, `${path}${keyPath([key])}`, out, [...at, key]);
    return;
  }
  if (!equalScalar(actual, expected)) {
    const sameType = typeName(actual) === typeName(expected) || (isDate(actual) && typeof expected === 'string');
    fail(
      sameType || actual === undefined || actual === null || expected === null
        ? `${path} is ${describe(actual)}, expected ${describe(expected)}.`
        : `${path} is ${describe(actual)} (${typeName(actual)}), expected ${describe(expected)} (${typeName(expected)}); values of different types are not equal.`,
    );
  }
}

function matcher(name: MatcherName, operand: unknown, actual: unknown, path: string, out: Mismatch[], at: Array<string | number>): void {
  const fail = (message: string) => out.push({ path, message, at });
  switch (name) {
    case '$any':
      if (actual === undefined) fail(`${path} is not set, expected any value.`);
      return;
    case '$absent':
      if (actual !== undefined) fail(`${path} is ${describe(actual)}, expected it to be absent (not set)${actual === null ? '; null is a value: write null to expect it' : ''}.`);
      return;
    case '$gt':
    case '$gte':
    case '$lt':
    case '$lte': {
      const bound = operand as number;
      const words = { $gt: 'more than', $gte: 'at least', $lt: 'less than', $lte: 'at most' }[name];
      if (typeof actual !== 'number') return void fail(`${path} is ${describe(actual)}${typeof actual === 'string' ? ' (text)' : ''}, expected a number ${words} ${bound}.`);
      const ok = name === '$gt' ? actual > bound : name === '$gte' ? actual >= bound : name === '$lt' ? actual < bound : actual <= bound;
      if (!ok) fail(`${path} is ${describe(actual)}, expected ${words} ${bound}.`);
      return;
    }
    case '$approx': {
      const { value, tolerance = DEFAULT_TOLERANCE } = operand as { value: number; tolerance?: number };
      if (typeof actual !== 'number') return void fail(`${path} is ${describe(actual)}${typeof actual === 'string' ? ' (text)' : ''}, expected a number near ${value}.`);
      if (!(Math.abs(actual - value) <= tolerance)) fail(`${path} is ${describe(actual)}, expected ${value} ± ${tolerance}.`);
      return;
    }
    case '$contains': {
      if (typeof actual === 'string') {
        if (typeof operand !== 'string') return void fail(`${path} is text (${describe(actual)}); $contains on text takes text, not ${describe(operand)}.`);
        if (!actual.includes(operand)) fail(`${path} is ${describe(actual)}, expected it to contain ${describe(operand)}.`);
        return;
      }
      if (Array.isArray(actual)) {
        if (!actual.some((item) => noMismatch(plainValue(item), operand))) fail(`${path} has no item matching ${describe(operand)}: ${describe(actual)}.`);
        return;
      }
      fail(`${path} is ${describe(actual)}, expected text or a list containing ${describe(operand)}.`);
      return;
    }
    case '$length': {
      if (typeof actual !== 'string' && !Array.isArray(actual)) return void fail(`${path} is ${describe(actual)}, expected text or a list (to test its length).`);
      if (typeof operand === 'number') {
        if (actual.length !== operand) fail(`${path} has length ${actual.length}, expected ${operand}.`);
        return;
      }
      compare(actual.length, operand, `the length of ${path}`, out, at);
      return;
    }
  }
}

function noMismatch(actual: unknown, expected: unknown): boolean {
  const out: Mismatch[] = [];
  compare(actual, expected, '', out);
  return out.length === 0;
}

/** An object a partial expectation can look into: a plain object, a business object, a map. */
function isObjectLike(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !isDate(value);
}

function equalScalar(actual: unknown, expected: unknown): boolean {
  if (isDate(actual) && typeof expected === 'string') return !Number.isNaN(actual.getTime()) && actual.toISOString() === expected;
  if (typeof actual === 'number' && typeof expected === 'number') return actual === expected || (Number.isNaN(actual) && Number.isNaN(expected));
  return actual === expected;
}

/** The kind of a value, for messages. */
export function typeName(value: unknown): string {
  if (value === undefined) return 'not set';
  if (value === null) return 'null';
  if (typeof value === 'string') return 'text';
  if (typeof value === 'number') return 'a number';
  if (typeof value === 'boolean') return 'a boolean';
  if (isDate(value)) return 'a date';
  if (Array.isArray(value) || isTwList(value)) return 'a list';
  if (typeof value === 'function') return 'a function';
  return 'an object';
}

const MAX_TEXT = 80;

/** A value as a test writer reads it: "text" in quotes, numbers and booleans as they are, short JSON for objects and lists. */
export function describe(value: unknown): string {
  const v = plainValue(value);
  if (v === undefined) return 'not set (undefined)';
  if (v === null) return 'null';
  if (typeof v === 'string') return shorten(JSON.stringify(v));
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (isDate(v)) return Number.isNaN(v.getTime()) ? 'an invalid date' : v.toISOString();
  if (typeof v === 'function') return 'a function';
  if (isPlainObject(v) && isMatcher(v)) return describeMatcher(v);
  try {
    return shorten(JSON.stringify(v, (_k, x: unknown) => (x === undefined ? null : plainValue(x))) ?? String(v));
  } catch {
    return String(v);
  }
}

function describeMatcher(m: Record<string, unknown>): string {
  return Object.entries(m)
    .map(([k, v]) => `${k}: ${describe(v)}`)
    .join(', ')
    .replace(/^/, '{ ')
    .concat(' }');
}

function shorten(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Keys as a path suffix: .name, [2], ["a b"]. */
export function keyPath(keys: ReadonlyArray<string | number>): string {
  return keys.map((k) => (typeof k === 'number' ? `[${k}]` : IDENTIFIER.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`)).join('');
}
