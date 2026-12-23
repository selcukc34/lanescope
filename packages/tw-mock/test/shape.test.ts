// Shape snapshots (shape.ts) and the words of snapshot changes: shapeOf for
// each kind of value; differences of type, fields, nulls and list items
// (not values, not list lengths); the service calls of values snapshots in
// words ("Book Round received amount 112.5 (was 108).", "(call 2 of 3)") with
// the place of each change for --verbose.

import { describe, expect, it } from 'vitest';
import { createList } from '../src/index';
import { distinct, shapeOf, type Shape } from '../src/shape';
import { snapshotChanges, snapshotKind, type CaseSnapshot } from '../src/snapshot';

const shape = (local: Record<string, unknown>, calls?: Record<string, unknown[]>): CaseSnapshot => ({
  kind: 'shape',
  local: shapeOf(local) as Record<string, unknown>,
  ...(calls ? { calls: Object.fromEntries(Object.entries(calls).map(([k, v]) => [k, distinct(v.map((x) => shapeOf(x) as Shape))])) } : {}),
});
const texts = (before: CaseSnapshot, after: CaseSnapshot) => snapshotChanges(before, after).map((c) => c.text);

describe('shapeOf', () => {
  it('types, objects by field, lists by the distinct shapes of their items', () => {
    expect(
      shapeOf({
        name: 'Alice',
        total: 12.5,
        member: true,
        at: new Date('2026-01-01T00:00:00Z'),
        note: null,
        later: undefined,
        lines: [{ qty: 1 }, { qty: 2 }],
        mixed: [1, 'a', 2],
        empty: [],
        list: createList([1, 2, 3]),
        run: () => 1,
      }),
    ).toEqual({
      at: 'date',
      empty: [],
      later: 'undefined',
      lines: [{ qty: 'number' }],
      list: ['number'],
      member: 'boolean',
      mixed: ['number', 'text'],
      name: 'text',
      note: 'null',
      total: 'number',
    });
  });
});

describe('shape snapshot changes', () => {
  it('a new value is no change; a new type, a field gone or new, a null is, in words', () => {
    const before = shape({ total: 120, customer: { name: 'Alice', phone: '1' }, lines: [{ qty: 1 }] });
    expect(texts(before, shape({ total: 125, customer: { name: 'Bob', phone: '2' }, lines: [{ qty: 2 }, { qty: 3 }] }))).toEqual([]);
    expect(texts(before, shape({ total: '125', customer: { name: null, mail: 'x' }, lines: [{ qty: '2' }] }))).toEqual([
      'tw.local.customer.mail is new (text).',
      'tw.local.customer.name is now null (was text).',
      'tw.local.customer.phone is missing (it was text).',
      'tw.local.lines[…].qty is now text (was a number).',
      'tw.local.total is now text (was a number).',
    ]);
    // An empty list says nothing of its items; items of two shapes are named.
    expect(texts(before, shape({ total: 1, customer: { name: 'a', phone: 'b' }, lines: [] }))).toEqual([]);
    expect(texts(shape({ ids: [1] }), shape({ ids: [1, 'x'] }))).toEqual(['tw.local.ids[…] is now a number or text (was a number).']);
    expect(texts(shape({ customer: { name: 'a' } }), shape({ customer: null }))).toEqual(['tw.local.customer is now null (was an object).']);
  });

  it('the inputs of a call: received as another type, no longer received, newly received, no longer called', () => {
    const before = shape({}, { 'Book Round': [{ amount: 108, mode: 'express' }], 'New Round Amount': [{ input1: 10, input2: 20 }] });
    expect(texts(before, shape({}, { 'Book Round': [{ amount: '108', mode: 'express' }], 'New Round Amount': [{ input1: 11 }] }))).toEqual([
      'Book Round received amount as text (was a number).',
      'New Round Amount no longer receives input2 (it was a number).',
    ]);
    expect(texts(before, shape({}, { 'Book Round': [{ amount: 1, mode: 'x', note: null }] }))).toEqual(['Book Round now receives note (null).', 'New Round Amount is no longer called (it was).']);
    // Two calls with inputs of the same shape are one shape (as the runner stores them); inputs of two shapes are named.
    expect(texts(before, shape({}, { 'Book Round': [{ amount: 1, mode: 'a' }, { amount: 2, mode: 'b' }], 'New Round Amount': [{ input1: 1, input2: 2 }] }))).toEqual([]);
    expect(texts(before, shape({}, { 'Book Round': [{ amount: 1, mode: 'a' }, { amount: '2', mode: 'b' }], 'New Round Amount': [{ input1: 1, input2: 2 }] }))).toEqual([
      'Book Round received amount as text (was a number).',
    ]);
  });

  it('a BPM error by its code only', () => {
    const a: CaseSnapshot = { kind: 'shape', local: {}, throws: { code: 'E1' } };
    expect(texts(a, { ...a, throws: { code: 'E1' } })).toEqual([]);
    expect(texts(a, { ...a, throws: { code: 'E2' } })).toEqual(['BPM error changed: {"code":"E1"} → {"code":"E2"}']);
    expect(snapshotKind(a)).toBe('shape');
    expect(snapshotKind({ local: {} })).toBe('values');
  });

  it('the gateway path as it is: another way is a change of structure', () => {
    const a: CaseSnapshot = { kind: 'shape', local: { total: 'number' }, path: ['Priced', 'Log Order'] };
    expect(texts(a, { ...a, path: ['Priced', 'Log Order'] })).toEqual([]);
    expect(texts(a, { ...a, path: ['Unpriced'] })).toEqual(['path changed: ["Priced","Log Order"] → ["Unpriced"]']);
    // A shape snapshot written before paths were recorded: --update-snapshots adds the path.
    expect(texts({ kind: 'shape', local: { total: 'number' } }, a)).toEqual(['path added: ["Priced","Log Order"]']);
  });
});

describe('values snapshot changes of service calls', () => {
  it('in words, "(call n of m)" when there are several; the index only in the place of the change', () => {
    const one = (amount: unknown) => ({ local: {}, calls: { 'Book Round': [{ amount, mode: 'express' }] } });
    expect(snapshotChanges(one(108), one(112.5))).toEqual([{ text: 'Book Round received amount 112.5 (was 108).', at: 'calls of "Book Round"[0].amount' }]);
    const three = (x: number) => ({ local: {}, calls: { Rate: [{ v: 1 }, { v: x }, { v: 3 }] } });
    expect(snapshotChanges(three(2), three(5)).map((c) => c.text)).toEqual(['Rate (call 2 of 3) received v 5 (was 2).']);
    expect(snapshotChanges({ local: {}, calls: { Rate: [{ v: 1 }] } }, { local: {}, calls: { Rate: [{ v: 1 }, { v: 2 }] } }).map((c) => c.text)).toEqual(['Rate is called twice (was once).']);
    expect(snapshotChanges({ local: {}, calls: { Rate: [{ v: 1, w: 2 }] } }, { local: {}, calls: { Rate: [{ v: 1, x: 'a' }] } }).map((c) => c.text)).toEqual([
      'Rate no longer receives w (it was 2).',
      'Rate now receives x "a".',
    ]);
    expect(snapshotChanges({ local: {} }, { local: {}, calls: { Rate: [{ v: 1 }] } }).map((c) => c.text)).toEqual(['Rate is now called once (it was not called).']);
    expect(snapshotChanges({ local: {}, calls: { Rate: [{ v: 1 }, { v: 1 }, { v: 1 }] } }, { local: {} }).map((c) => c.text)).toEqual(['Rate is no longer called (it was called 3 times).']);
  });
});
