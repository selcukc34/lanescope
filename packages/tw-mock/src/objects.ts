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
//   new tw.object.Date()            a JavaScript Date with TWDate's format,
//                                   formatDate and parse (twdate.ts)
//   new tw.object.Map()             put, get, containsKey, remove, size,
//                                   keyArray, valueArray, isEmpty
//   new tw.object.NameValuePair()   { name, value } (the export's or a
//                                   toolkit's own definition wins)
//   other System Data types         TwMockNotMockedError (XML, String, ...)
//   any other name                  fatal on BAW (TeamWorksJavaScriptException:
//                                   Unknown IBM Business …), with the closest names
//                                   (measured: typeof tw.object.NotAType)
//   tw.object.toolkit.<ACR>.<Type>, tw.object.listOf.toolkit.<ACR>.<Type>
//                                   the type of a toolkit by its acronym, as
//                                   Process Designer writes variable defaults
//                                   (listOf.toolkit.TWSYS.String; ran on BAW
//                                   23.0.2); resolved by the type's name
//
// Not measured, so lenient with a warning (assumed, lenient): an unknown
// type after listOf or in a toolkit's namespace (an untyped list, a plain
// object), and 'X' in tw.object (true for a type tw-mock knows).
//
// A business object as a script sees it (measured on BAW 23.0.2, golden
// tests): no enumerable fields (for-in and Object.keys visit nothing, the in
// operator and hasOwnProperty are false); reading or writing a field it does
// not declare is fatal; a value of another type in a field is fatal ("12"
// into Integer converts, 2.7 does not: convert.ts); a JavaScript array in a
// list field becomes a list; JSON.stringify leaves out the fields that are
// null and writes the others in the order of a Java HashMap of the field
// names (qty, name, tags for GoldenItem: measured; the capacity, by the
// number of declared fields, is assumed). tw-mock's own code (snapshots,
// expectations) sees every field, in declaration order.

import { SYSTEM_DATA_TYPES, type TwxBusinessObject, type TwxRef } from 'twx-kit';
import { ASSUMED_LENIENT, convertTo, warnConversion } from './convert';
import { BAW_ERRORS, TwMockError, TwMockFatalError, TwMockNotMockedError } from './errors';
import { closestNames } from './identity';
import { createList, type ListHost } from './list';
import { checkFatal, inScript, raiseFatal } from './running';
import { asTwDate } from './twdate';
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

/** Java's String.hashCode. */
function javaHashCode(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return h;
}

/**
 * Names in the order a java.util.HashMap holding them (in this order)
 * iterates: by bucket (hash ^ hash >>> 16, masked by the capacity), then in
 * the order they were put. The capacity is the smallest power of two from
 * 16 that keeps the load at 0.75 or less.
 */
export function javaHashMapOrder(names: readonly string[]): string[] {
  let capacity = 16;
  while (names.length > capacity * 0.75) capacity *= 2;
  const bucket = (name: string) => {
    const h = javaHashCode(name);
    return (h ^ (h >>> 16)) & (capacity - 1);
  };
  return names.map((name, i) => ({ name, i, b: bucket(name) })).sort((a, b) => a.b - b.b || a.i - b.i).map((x) => x.name);
}

const BO_FIELDS = Symbol('tw-mock.bo.fields');
const INSPECT = Symbol.for('nodejs.util.inspect.custom');
/** Members of a business object read by tools and JSON, never a field. */
const BO_PROBES = new Set(['then', 'asymmetricMatch', '$$typeof', 'nodeType', 'tagName', '@@__IMMUTABLE_ITERABLE__@@', '@@__IMMUTABLE_RECORD__@@']);

/** The fields of a business object made by tw.object (declaration order), or undefined. */
export function fieldsOf(value: unknown): Map<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as { [BO_FIELDS]?: Map<string, unknown> })[BO_FIELDS] : undefined;
}

/** A new instance of a business object. */
export function newBusinessObject(bo: TwxBusinessObject, host: ObjectHost): Record<string, unknown> {
  const fields = new Map<string, unknown>();
  const declared = new Map(bo.fields.map((f) => [f.name, f]));
  // BAW gives "[object TWObject]" for Object.prototype.toString; tw-mock keeps
  // "[object Object]" so that a test can compare a business object with a
  // plain object (golden tests: a known difference).
  for (const field of bo.fields) {
    // Without a default a field is null, a list field too (observed on BAW 23.0.2, golden tests).
    fields.set(
      field.name,
      field.defaultValue === undefined
        ? null
        : literalByType(field.defaultValue, typeNameOf(host.registry, field.type), `Default of ${bo.name}.${field.name}`, (m) => host.warn(m)),
    );
  }
  const jsonOrder = javaHashMapOrder(bo.fields.map((f) => f.name));
  const undeclared = (name: string): never =>
    raiseFatal(new TwMockFatalError(BAW_ERRORS.teamWorks, `Property ${name} in class ${bo.name} is not declared. It must be declared to be used.`));
  const toJSON = () => {
    const out: Record<string, unknown> = {};
    if (inScript()) {
      for (const name of jsonOrder) if (fields.get(name) !== null && fields.get(name) !== undefined) out[name] = fields.get(name);
    } else {
      for (const [name, value] of fields) out[name] = value;
    }
    return out;
  };
  const write = (name: string, value: unknown) => {
    const field = declared.get(name);
    if (field) {
      const c = convertTo(value, typeNameOf(host.registry, field.type), field.isList, host, 'element');
      warnConversion(c, host, `${bo.name}.${name}`);
      if (!c.ok) raiseFatal(new TwMockFatalError(BAW_ERRORS.teamWorks, c.message, `${bo.name}.${name}`));
      fields.set(name, c.value);
    } else if (inScript()) {
      undeclared(name);
    } else {
      fields.set(name, value);
    }
  };
  return new Proxy({} as Record<string, unknown>, {
    get(target, prop) {
      checkFatal();
      if (typeof prop === 'symbol') {
        if (prop === TYPE) return bo.name;
        if (prop === BO_FIELDS) return fields;
        if (prop === INSPECT) return () => Object.fromEntries(fields);
        return Reflect.get(target, prop);
      }
      if (fields.has(prop)) return fields.get(prop);
      if (prop === 'toJSON') return toJSON;
      if (BO_PROBES.has(prop)) return undefined;
      if (prop in Object.prototype) return Reflect.get(Object.prototype, prop);
      return inScript() ? undeclared(prop) : undefined;
    },
    set(_t, prop, value) {
      checkFatal();
      if (typeof prop === 'symbol') return false;
      write(prop, value);
      return true;
    },
    has(_t, prop) {
      checkFatal();
      if (inScript()) return false;
      return typeof prop === 'string' && fields.has(prop);
    },
    ownKeys() {
      checkFatal();
      return inScript() ? [] : [...fields.keys()];
    },
    getOwnPropertyDescriptor(_t, prop) {
      checkFatal();
      if (inScript() || typeof prop !== 'string' || !fields.has(prop)) return undefined;
      return { value: fields.get(prop), writable: true, enumerable: true, configurable: true };
    },
    defineProperty(_t, prop, descriptor) {
      if (typeof prop !== 'string' || !('value' in descriptor)) return false;
      write(prop, descriptor.value);
      return true;
    },
    deleteProperty(_t, prop) {
      if (typeof prop === 'string' && fields.has(prop)) fields.set(prop, null);
      return true;
    },
  });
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
  isEmpty(): boolean {
    return this.entries.size === 0;
  }
  /** In a script "{}", as on BAW (golden map-json); tw-mock's own code gets the entries. */
  toJSON(): Record<string, unknown> {
    return inScript() ? {} : Object.fromEntries([...this.entries].map(([k, v]) => [String(k), v]));
  }
}

/** tw.object for one tw. */
export function objectNamespace(host: ObjectHost): Record<string, unknown> {
  const known = (name: string) => SYSTEM_TYPES.has(name) || host.registry.byName.has(name);
  // An unknown type stops the script on BAW 23.0.2 (golden bo-type-unknown); outside a script a TwMockError.
  const unknownType = (path: string, name: string): never => {
    const names = [...SYSTEM_TYPE_NAMES, ...host.registry.byName.keys()].map((n) => ({ name: n }));
    const close = closestNames(name, names);
    const hint = close.length > 0 ? ` Closest names: ${close.map((c) => c.name).join(', ')}.` : '';
    const text = `${path}.${name} is not defined in this export or its toolkits.${hint}`;
    if (inScript()) raiseFatal(new TwMockFatalError(BAW_ERRORS.javaScript, `Unknown IBM Business Object type ${name}`, text));
    throw new TwMockError(text);
  };
  const constructorOf = (name: string): unknown => {
    const bo = host.registry.byName.get(name);
    if (name === 'Date') return function TwDate(...args: unknown[]) {
      return asTwDate(new (Date as unknown as new (...a: unknown[]) => Date)(...(args.length === 0 && host.clock !== undefined ? [host.clock] : args)));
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
    return unknownType('tw.object', name);
  };
  // Not measured on BAW: lenient, with a warning (once per path).
  const assumed = (path: string, does: string) =>
    host.warnOnce(`tw.object:${path}`, `A script used ${path}, a type this export and its toolkits do not define: not measured on BAW (typeof tw.object.<unknown type> stops the script there); tw-mock ${does} ${ASSUMED_LENIENT}.`);
  const listConstructor = (path: string, name: string) => {
    if (known(name)) return function TwListOf() {
      return createList([], host, name);
    };
    return function TwListOf() {
      assumed(path, 'makes a list without an element type');
      return createList([], host);
    };
  };
  // tw.object.toolkit.<ACR> and tw.object.listOf.toolkit.<ACR>: the acronym is not checked; the type is found by its name.
  const toolkitNamespace = (path: string, typeAt: (path: string, name: string) => unknown) =>
    new Proxy(
      {},
      {
        get(_t, acronym) {
          checkFatal();
          if (typeof acronym === 'symbol' || PROBES.has(acronym)) return undefined;
          return new Proxy(
            {},
            {
              get(_u, name) {
                checkFatal();
                if (typeof name === 'symbol' || PROBES.has(name)) return undefined;
                return typeAt(`${path}.${acronym}.${name}`, name);
              },
              has: (_u, name) => typeof name === 'string' && known(name),
            },
          );
        },
      },
    );
  const toolkitType = (path: string, name: string): unknown => {
    if (known(name)) return constructorOf(name);
    return function TwUnknownType() {
      assumed(path, 'makes a plain object');
      return {};
    };
  };
  const listOf = new Proxy(
    {},
    {
      get(_t, prop) {
        checkFatal();
        if (typeof prop === 'symbol' || PROBES.has(prop)) return undefined;
        if (prop === 'toolkit') return listToolkits;
        if (!known(prop)) {
          if (!inScript()) unknownType('tw.object.listOf', prop);
          assumed(`tw.object.listOf.${prop}`, 'makes a list without an element type');
        }
        return listConstructor(`tw.object.listOf.${prop}`, prop);
      },
      has: (_t, prop) => typeof prop === 'string' && (known(prop) || prop === 'toolkit'),
    },
  );
  const listToolkits = toolkitNamespace('tw.object.listOf.toolkit', listConstructor);
  const toolkits = toolkitNamespace('tw.object.toolkit', toolkitType);
  return new Proxy(
    {},
    {
      get(_t, prop) {
        checkFatal();
        if (typeof prop === 'symbol' || PROBES.has(prop)) return undefined;
        if (prop === 'listOf') return listOf;
        if (prop === 'toolkit') return toolkits;
        return constructorOf(prop);
      },
      // 'X' in tw.object: not measured; true for a type tw-mock knows.
      has(_t, prop) {
        if (typeof prop !== 'string') return false;
        const yes = known(prop) || prop === 'listOf' || prop === 'toolkit';
        if (!yes && inScript()) assumed(`'${prop}' in tw.object`, 'answers false');
        return yes;
      },
    },
  );
}
