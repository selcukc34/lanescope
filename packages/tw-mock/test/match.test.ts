// The matchers of an expectation, and their messages.

import { describe, expect, it } from 'vitest';
import { checkExpectation, createList, createTw, match, matches, runScript, TwMockError, twWarnings } from '../src/index';

const messages = (actual: unknown, expected: unknown, path = 'tw.local') => match(actual, expected, path).map((m) => m.message);

describe('plain values', () => {
  it('compares by value and type, and says when the types differ', () => {
    expect(messages(120, 120)).toEqual([]);
    expect(messages(100, 120, 'tw.local.total')).toEqual(['tw.local.total is 100, expected 120.']);
    expect(messages('100', 100, 'tw.local.total')).toEqual(['tw.local.total is "100" (text), expected 100 (a number); values of different types are not equal.']);
    expect(messages(undefined, 1, 'tw.local.x')).toEqual(['tw.local.x is not set (undefined), expected 1.']);
    expect(messages(null, null)).toEqual([]);
    expect(messages(undefined, null, 'tw.local.x')).toEqual(['tw.local.x is not set (undefined), expected null.']);
    expect(messages(Number.NaN, Number.NaN)).toEqual([]);
  });

  it('matches objects partly and lists exactly, naming the path', () => {
    const actual = { total: 120, parcel: { weight: 4, status: 'ready' }, tags: ['a', 'b'] };
    expect(messages(actual, { total: 120, parcel: { status: 'ready' } })).toEqual([]);
    expect(messages(actual, { parcel: { status: 'sent' }, tags: ['a', 'c'], 'odd key': 1 })).toEqual([
      'tw.local.parcel.status is "ready", expected "sent".',
      'tw.local.tags[1] is "b", expected "c".',
      'tw.local["odd key"] is not set (undefined), expected 1.',
    ]);
    expect(messages(actual, { tags: ['a'] })).toEqual(['tw.local.tags has 2 items, expected 1: ["a","b"].']);
    expect(messages({ parcel: null }, { parcel: { weight: 1 } })).toEqual(['tw.local.parcel is null, expected an object.']);
  });

  it('reads a tw list as a list and a date as its ISO text', () => {
    const tw = createTw({ local: { items: ['x', 'y'] } });
    expect(messages(tw.local, { items: ['x', 'y'] })).toEqual([]);
    expect(messages(new Date('2026-01-15T09:00:00Z'), '2026-01-15T09:00:00.000Z')).toEqual([]);
    expect(messages(new Date('2026-01-15T09:00:00Z'), '2026-01-16', 'tw.local.at')).toEqual(['tw.local.at is 2026-01-15T09:00:00.000Z, expected "2026-01-16".']);
    expect(messages(createList([1, 2]), { $length: 2 })).toEqual([]);
  });
});

describe('matchers', () => {
  it('$any and $absent', () => {
    expect(messages(null, { $any: true })).toEqual([]);
    expect(messages(undefined, { $any: true }, 'tw.local.x')).toEqual(['tw.local.x is not set, expected any value.']);
    expect(messages({}, { x: { $absent: true } })).toEqual([]);
    expect(messages({ x: null }, { x: { $absent: true } })).toEqual(['tw.local.x is null, expected it to be absent (not set); null is a value: write null to expect it.']);
  });

  it('$gt, $gte, $lt, $lte (numbers only) and several at once', () => {
    expect(messages(5, { $gt: 0, $lt: 10 })).toEqual([]);
    expect(messages(0, { $gt: 0 }, 'v')).toEqual(['v is 0, expected more than 0.']);
    expect(messages(10, { $gte: 10, $lte: 9 }, 'v')).toEqual(['v is 10, expected at most 9.']);
    expect(messages('5', { $gt: 1 }, 'v')).toEqual(['v is "5" (text), expected a number more than 1.']);
  });

  it('$approx with a tolerance', () => {
    expect(messages(0.1 + 0.2, { $approx: { value: 0.3 } })).toEqual([]);
    expect(messages(120.5, { $approx: { value: 120, tolerance: 0.1 } }, 'v')).toEqual(['v is 120.5, expected 120 ± 0.1.']);
  });

  it('$contains on text and on lists (items matched as expectations)', () => {
    expect(messages('customer Alice', { $contains: 'Alice' })).toEqual([]);
    expect(messages('customer Bob', { $contains: 'Alice' }, 'v')).toEqual(['v is "customer Bob", expected it to contain "Alice".']);
    expect(messages([{ id: 1, name: 'a' }, { id: 2 }], { $contains: { id: 2 } })).toEqual([]);
    expect(messages(['US'], { $contains: 'EU' }, 'v')).toEqual(['v has no item matching "EU": ["US"].']);
    expect(messages(5, { $contains: 'x' }, 'v')).toEqual(['v is 5, expected text or a list containing "x".']);
  });

  it('$length with a number or a matcher', () => {
    expect(messages('abc', { $length: 3 })).toEqual([]);
    expect(messages(['a', 'b'], { $length: 3 }, 'v')).toEqual(['v has length 2, expected 3.']);
    expect(messages([], { $length: { $gt: 0 } }, 'v')).toEqual(['the length of v is 0, expected more than 0.']);
  });
});

describe('expectations that cannot be used', () => {
  it('names an unknown matcher with the closest one, a mixed object and a wrong operand', () => {
    expect(checkExpectation({ total: { $gte: 1, $contain: 'x' } })).toEqual([
      { at: ['total', '$contain'], message: 'unknown matcher "$contain" — did you mean "$contains"? (matchers: $any, $absent, $gt, $gte, $lt, $lte, $approx, $contains, $length)' },
    ]);
    expect(checkExpectation({ a: { $gt: 1, b: 2 } })[0].message).toContain('cannot be mixed with plain keys ("b")');
    expect(checkExpectation({ $gt: 'one' })[0].message).toBe('$gt takes a number.');
    expect(checkExpectation({ $approx: { value: 1, tolerance: -1 } })[0].message).toBe('$approx: tolerance is a number of 0 or more.');
    expect(checkExpectation({ $absent: false })[0].message).toBe('$absent takes true ($absent: true).');
  });

  it('throws from match, so that a library test sees the mistake', () => {
    expect(() => match(1, { $between: [0, 2] })).toThrow(TwMockError);
    expect(matches(1, { $gt: 0 })).toBe(true);
  });
});

describe('the clock', () => {
  it('fixes new Date(), Date.now() and new tw.object.Date() in scripts; arguments still work', () => {
    const tw = createTw({ clock: '2026-01-15T09:00:00Z' });
    runScript(tw, 'tw.local.a = new Date(); tw.local.b = Date.now(); tw.local.c = new tw.object.Date(); tw.local.d = new Date(0); tw.local.e = typeof Date();');
    expect(tw.local.a.toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(tw.local.b).toBe(Date.parse('2026-01-15T09:00:00Z'));
    expect(tw.local.c.toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(tw.local.d.toISOString()).toBe('1970-01-01T00:00:00.000Z');
    expect(tw.local.e).toBe('string');
    expect(twWarnings(tw)).toEqual([]);
  });

  it('uses the real time without a clock, and refuses a text that is not a date', () => {
    const tw = createTw();
    runScript(tw, 'tw.local.at = Date.now();');
    expect(Math.abs(tw.local.at - Date.now())).toBeLessThan(5000);
    expect(() => createTw({ clock: 'tomorrow' })).toThrow('clock: "tomorrow" is not a date and time');
  });
});
