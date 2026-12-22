// tw.object: business objects of the export and its toolkits, lists of any
// known type, and the System Data types v1 stands in for.
//
//   new tw.object.<BO>()            the fields of TwxBusinessObject.fields:
//                                   a field with a default gets it (literal
//                                   text read by the field's type, assumed),
//                                   every other field is null, list fields
//                                   too (observed on BAW 23.0.2)
//   new tw.object.listOf.<Type>()   an empty list (the only list form seen in
//                                   sample exports)
//   new tw.object.Date()            a JavaScript Date
//   new tw.object.Map()             put, get, containsKey, remove, size,
//                                   keyArray, valueArray
//   new tw.object.NameValuePair()   { name, value } (the export's or a
//                                   toolkit's own definition wins)
//   other System Data types         TwMockNotMockedError (XML, String, ...)
//   any other name                  TwMockError with the closest names

import { SYSTEM_DATA_TYPES, type TwxBusinessObject, type TwxRef } from 'twx-kit';
import { TwMockError, TwMockNotMockedError } from './errors';
import { closestNames } from './identity';
import { createList, type ListHost } from './list';
import { literalByType } from './values';

/** The business objects a tw knows, by name and by id. */
export interface TypeRegistry {
  byName: ReadonlyMap<string, TwxBusinessObject>;
  byId: ReadonlyMap<string, TwxBusinessObject>;
}

/** A registry over business objects; the first of a name (or id) wins. */
export function createRegistry(businessObjects: Iterable<TwxBusinessObject>): TypeRegistry {
  const byName = new Map<string, TwxBusinessObject>();
  const byId = new Map<string, TwxBusinessObject>();
  for (const bo of businessObjects) {
    if (!byName.has(bo.name)) byName.set(bo.name, bo);
    if (!byId.has(bo.id)) byId.set(bo.id, bo);
  }
  return { byName, byId };
}

/** The name of a type reference: a System Data type, else a business object the registry knows. */
export function typeNameOf(registry: TypeRegistry, ref: TwxRef | undefined): string | undefined {
  if (!ref) return undefined;
  return SYSTEM_DATA_TYPES[ref.id] ?? registry.byId.get(ref.id)?.name;
}

/** System Data types by the name scripts use. Date, Map and NameValuePair are mocked; the rest throw. */
export const SYSTEM_TYPE_NAMES: readonly string[] = [
  'String',
  'Integer',
  'Decimal',
  'Boolean',
  'Date',
  'Time',
  'Map',
  'ANY',
  'XMLElement',
  'XMLDocument',
  'XMLNodeList',
  'NameValuePair',
  'Record',
];
const SYSTEM_TYPES = new Set(SYSTEM_TYPE_NAMES);

/** What tw.object needs from its tw. */
export interface ObjectHost extends ListHost {
  registry: TypeRegistry;
  /** A fixed time for new tw.object.Date() (milliseconds). */
  clock?: number;
  warn(message: string): void;
}

const TYPE = Symbol.for('tw-mock.type');
const PROBES = new Set(['toJSON', 'then', 'asymmetricMatch', '$$typeof', 'nodeType', 'tagName', 'constructor', 'toString', 'valueOf']);

/** The type name a business object made by tw.object carries (not enumerable). */
export function typeOfObject(value: unknown): string | undefined {
  return typeof value === 'object' && value !== null ? (value as { [TYPE]?: string })[TYPE] : undefined;
}

/** A new instance of a business object. */
export function newBusinessObject(bo: TwxBusinessObject, host: ObjectHost): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.defineProperty(out, TYPE, { value: bo.name });
  // BAW gives "[object TWObject]" for Object.prototype.toString; tw-mock keeps
  // "[object Object]" so that a test can compare a business object with a
  // plain object (golden tests: a known difference).
  for (const field of bo.fields) {
    // Without a default a field is null, a list field too (observed on BAW 23.0.2, golden tests).
    out[field.name] =
      field.defaultValue === undefined
        ? null
        : literalByType(field.defaultValue, typeNameOf(host.registry, field.type), `Default of ${bo.name}.${field.name}`, (m) => host.warn(m));
  }
  return out;
}

/** BAW's Map (tw.object.Map), as far as v1 mocks it. */
export class TwMap {
  private readonly entries = new Map<unknown, unknown>();
  /** Object.prototype.toString gives "[object tw_object_Map]", as on BAW. */
  get [Symbol.toStringTag](): string {
    return 'tw_object_Map';
  }
  put(key: unknown, value: unknown): void {
    this.entries.set(key, value);
  }
  /** null for a key the map does not hold. */
  get(key: unknown): unknown {
    return this.entries.has(key) ? this.entries.get(key) : null;
  }
  containsKey(key: unknown): boolean {
    return this.entries.has(key);
  }
  remove(key: unknown): void {
    this.entries.delete(key);
  }
  size(): number {
    return this.entries.size;
  }
  keyArray(): unknown[] {
    return [...this.entries.keys()];
  }
  valueArray(): unknown[] {
    return [...this.entries.values()];
  }
  toJSON(): Record<string, unknown> {
    return Object.fromEntries([...this.entries].map(([k, v]) => [String(k), v]));
  }
}

/** tw.object for one tw. */
export function objectNamespace(host: ObjectHost): Record<string, unknown> {
  const known = (name: string) => SYSTEM_TYPES.has(name) || host.registry.byName.has(name);
  const unknownType = (path: string, name: string) => {
    const names = [...SYSTEM_TYPE_NAMES, ...host.registry.byName.keys()].map((n) => ({ name: n }));
    const close = closestNames(name, names);
    const hint = close.length > 0 ? ` Closest names: ${close.map((c) => c.name).join(', ')}.` : '';
    return new TwMockError(`${path}.${name} is not defined in this export or its toolkits.${hint}`);
  };
  const constructorOf = (name: string): unknown => {
    const bo = host.registry.byName.get(name);
    if (name === 'Date') return function TwDate(...args: unknown[]) {
      return new (Date as unknown as new (...a: unknown[]) => Date)(...(args.length === 0 && host.clock !== undefined ? [host.clock] : args));
    };
    if (name === 'Map') return function TwMockMap() {
      return new TwMap();
    };
    if (bo && (!SYSTEM_TYPES.has(name) || name === 'NameValuePair')) return function TwBusinessObject() {
      return newBusinessObject(bo, host);
    };
    if (name === 'NameValuePair') return function TwNameValuePair() {
      return { name: undefined, value: undefined };
    };
    if (SYSTEM_TYPES.has(name)) return function TwNotMocked() {
      throw new TwMockNotMockedError(`tw.object.${name} is not mocked in tw-mock v1.`);
    };
    throw unknownType('tw.object', name);
  };
  const listOf = new Proxy(
    {},
    {
      get(_t, prop) {
        if (typeof prop === 'symbol' || PROBES.has(prop)) return undefined;
        if (!known(prop)) throw unknownType('tw.object.listOf', prop);
        return function TwListOf() {
          return createList([], host, prop);
        };
      },
    },
  );
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (typeof prop === 'symbol' || PROBES.has(prop)) return undefined;
        if (prop === 'listOf') return listOf;
        return constructorOf(prop);
      },
    },
  );
}
