// A mock of BAW's list (TWList): what `new tw.object.listOf.<Type>()` and a
// list variable hold. Measured on BAW 23.0.2 (golden tests) unless said:
//
//   list[i], list[i] = v       index access; reading past the end or at a
//                              negative index gives null; writing past the
//                              end fills the gap with null; in a list of a
//                              System Data type a value of another type is a
//                              fatal Type mismatch ("12" into Integer converts)
//   list.listLength            read; writing it is fatal on BAW ("The object
//                              is created as an array")
//   list.length                read like listLength; writing it is not
//                              measured: it sets the length, with a warning
//   list.insertIntoList(i, v)  inserts before index i (0..listLength)
//   list.removeIndex(i)        removes index i (0..listLength-1)
//   list.listToNativeArray()   a JavaScript array copy
//
// `length` reads like listLength but warns once per tw (q11-length: it
// works on BAW too). for-in in a script visits nothing, as on BAW (tw-mock's
// own code still sees the indexes). Other list methods (BAW's selection
// methods, Array methods such as push: undefined on BAW) throw
// TwMockNotMockedError. JSON.stringify writes a plain array.

import { ASSUMED_LENIENT, convertValue, warnConversion } from './convert';
import { BAW_ERRORS, TwMockError, TwMockFatalError, TwMockNotMockedError } from './errors';
import { checkFatal, inScript, raiseFatal } from './running';

/** Where a list reports its warnings (the tw it belongs to). */
export interface ListHost {
  warnOnce(key: string, message: string): void;
}

/** A mock TWList. Index access and the methods below; anything else throws or is undefined. */
export interface TwList {
  [index: number]: unknown;
  listLength: number;
  insertIntoList(index: number, value: unknown): void;
  removeIndex(index: number): void;
  listToNativeArray(): unknown[];
  toJSON(): unknown[];
  /** For tests (spread, for-of); scripts use indexes and listLength. */
  [Symbol.iterator](): Iterator<unknown>;
}

const ITEMS = Symbol('tw-mock.list.items');
const INSPECT = Symbol.for('nodejs.util.inspect.custom');
const INDEX = /^(0|[1-9]\d*)$/;
const NEGATIVE = /^-(0|[1-9]\d*)$/;

/** BAW list methods tw-mock does not offer (yet). */
const BAW_LIST_METHODS = new Set([
  'listAddSelected',
  'listAllSelected',
  'listAllSelectedIndices',
  'listClearAllSelected',
  'listIsSelected',
  'listRemoveSelected',
  'listSelected',
  'listSelectedIndex',
  'listSelectedIndices',
  'appendElement',
]);
/** Array.prototype members that are not a list method a script would call by mistake. */
const PASS_THROUGH = new Set(['constructor', 'toString', 'toLocaleString', 'valueOf']);

/** True for a list made by createList (or tw.object.listOf). */
export function isTwList(value: unknown): value is TwList {
  return typeof value === 'object' && value !== null && (value as { [ITEMS]?: unknown })[ITEMS] !== undefined;
}

/** A new list holding `items` (the array is copied). */
export function createList(items: readonly unknown[] = [], host?: ListHost, elementType?: string): TwList {
  const store: unknown[] = [...items];
  const toIndex = (value: unknown, max: number, method: string): number => {
    const index = Number(value);
    if (!Number.isInteger(index) || index < 0 || index > max) {
      throw new TwMockError(`TWList.${method}(${String(value)}): the index must be a whole number from 0 to ${max}.`);
    }
    return index;
  };
  // Writing listLength stops the script on BAW 23.0.2 (golden list-length-write).
  const setListLength = () =>
    raiseFatal(
      new TwMockFatalError(
        BAW_ERRORS.teamWorksRuntime,
        'The object is created as an array. Only array functions are available.',
        'writing listLength of a list; to empty a list assign new tw.object.listOf.<Type>(), to shorten it use removeIndex',
      ),
    );
  // Writing .length is not measured: lenient, with a warning.
  const setLength = (value: unknown) => {
    host?.warnOnce(
      'list.length.write',
      `A script wrote .length of a list: not measured on BAW (writing listLength stops the script there); tw-mock sets the length ${ASSUMED_LENIENT}. Use removeIndex, or assign a new list.`,
    );
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) throw new TwMockError(`TWList.length = ${String(value)}: the length must be a whole number of 0 or more.`);
    if (n < store.length) store.length = n;
    for (let k = store.length; k < n; k++) store[k] = null;
  };
  const setIndex = (index: number, value: unknown) => {
    let item = value;
    if (elementType !== undefined) {
      const c = convertValue(value, elementType, 'element');
      if (host) warnConversion(c, host, `a list of ${elementType}`);
      if (!c.ok) raiseFatal(new TwMockFatalError(BAW_ERRORS.teamWorks, c.message, `writing index ${index} of a list of ${elementType}`));
      item = c.value;
    }
    for (let k = store.length; k < index; k++) store[k] = null;
    store[index] = item;
  };
  const warnLength = () =>
    host?.warnOnce(
      'list.length',
      'A script used .length on a list: tw-mock answers like listLength, but whether a BAW list has .length is unverified on BAW. Use listLength.',
    );
  const methods: Record<string, unknown> = {
    insertIntoList(index: unknown, value: unknown) {
      store.splice(toIndex(index, store.length, 'insertIntoList'), 0, value);
    },
    removeIndex(index: unknown) {
      if (store.length === 0) throw new TwMockError(`TWList.removeIndex(${String(index)}): the list is empty.`);
      store.splice(toIndex(index, store.length - 1, 'removeIndex'), 1);
    },
    listToNativeArray: () => [...store],
    toJSON: () => [...store],
    toString: () => store.map((v) => String(v)).join(','),
  };
  const target = {};
  const proxy: TwList = new Proxy(target, {
    get(_t, prop) {
      checkFatal();
      if (typeof prop === 'symbol') {
        if (prop === ITEMS) return store;
        if (prop === Symbol.iterator) return () => store[Symbol.iterator]();
        // Object.prototype.toString gives "[object TWObject]", as on BAW (golden tests).
        if (prop === Symbol.toStringTag) return 'TWObject';
        if (prop === INSPECT) return () => [...store];
        return undefined;
      }
      if (INDEX.test(prop)) return Number(prop) < store.length ? store[Number(prop)] : null;
      if (NEGATIVE.test(prop)) return null;
      if (prop === 'listLength') return store.length;
      if (prop === 'length') {
        warnLength();
        return store.length;
      }
      if (Object.hasOwn(methods, prop)) return methods[prop];
      if (prop === 'elementType') return elementType;
      if (PASS_THROUGH.has(prop)) return Reflect.get(Object.prototype, prop);
      if (BAW_LIST_METHODS.has(prop) || prop.startsWith('list') || prop in Array.prototype) {
        throw new TwMockNotMockedError(
          `TWList.${prop} is not mocked. tw-mock lists offer index access, listLength, insertIntoList, removeIndex and listToNativeArray.`,
        );
      }
      return undefined;
    },
    set(_t, prop, value) {
      checkFatal();
      if (typeof prop === 'string' && INDEX.test(prop)) {
        setIndex(Number(prop), value);
        return true;
      }
      if (prop === 'listLength') setListLength();
      if (prop === 'length') {
        setLength(value);
        return true;
      }
      throw new TwMockNotMockedError(`TWList: setting ${String(prop)} on a list is not mocked; only indexes and listLength can be set.`);
    },
    has(_t, prop) {
      if (typeof prop === 'string' && INDEX.test(prop)) return Number(prop) < store.length;
      return prop === 'listLength' || (typeof prop === 'string' && Object.hasOwn(methods, prop));
    },
    ownKeys() {
      // for-in over a list visits nothing on BAW (golden q12-for-in); tw-mock's own code sees the indexes.
      return inScript() ? [] : store.map((_, i) => String(i));
    },
    getOwnPropertyDescriptor(_t, prop) {
      if (inScript()) return undefined;
      if (typeof prop === 'string' && INDEX.test(prop) && Number(prop) < store.length) {
        return { value: store[Number(prop)], writable: true, enumerable: true, configurable: true };
      }
      return undefined;
    },
    defineProperty(_t, prop, descriptor) {
      if (typeof prop === 'string' && INDEX.test(prop) && 'value' in descriptor) {
        setIndex(Number(prop), descriptor.value);
        return true;
      }
      return false;
    },
    deleteProperty(_t, prop) {
      if (typeof prop === 'string' && INDEX.test(prop)) {
        store[Number(prop)] = undefined;
        return true;
      }
      return false;
    },
  }) as TwList;
  return proxy;
}
