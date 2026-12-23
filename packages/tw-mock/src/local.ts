// tw.local of a service or a BPD: its declared variables, as BAW treats a
// script's use of them (measured on BAW 23.0.2, golden tests):
//
//   tw.local.<undeclared>          reading, writing and the in operator are fatal
//                                  (UndeclaredVariableRuntimeException)
//   for-in over tw.local           fatal too: Rhino asks for __iterator__ (Object.keys
//                                  and JSON.stringify of tw.local as well: assumed)
//   'x' in tw.local                false for a declared variable without a value
//   tw.local.<typed> = value       converted where BAW converts ("12" to Integer 12);
//                                  else a catchable Type mismatch (convert.ts)
//   tw.local.<list> = [ … ]        the array becomes a list
//
// A name the test passes in local counts as declared (it is warned about
// when the object does not declare it). An object without a signature as
// twx-kit reads it (no input and no output: an export without its BPMN2
// model) gets a plain tw.local, unchecked.
// tw-mock's own code (defaults, snapshots, expectations) reads and writes
// tw.local freely.

import { convertTo } from './convert';
import { BAW_ERRORS, TwMockFatalError, TwMockTypeMismatchError } from './errors';
import type { ListHost } from './list';
import { checkFatal, inScript, raiseFatal } from './running';

/** A variable of tw.local: its type name (a System Data type or a business object; undefined: unknown) and whether it is a list. */
export interface LocalVariable {
  type: string | undefined;
  isList: boolean;
}

/** Names tools read; never a variable. */
const PROBES = new Set(['toJSON', 'then', 'asymmetricMatch', '$$typeof', 'nodeType', 'tagName', '@@__IMMUTABLE_ITERABLE__@@', '@@__IMMUTABLE_RECORD__@@']);

/**
 * tw.local over `store` for the variables declared (and the names the test
 * gave, with type undefined). `where` names the object in errors: service "X".
 */
export function declaredLocal(store: Record<string, unknown>, declared: ReadonlyMap<string, LocalVariable>, host: ListHost, where: string): Record<string, unknown> {
  const undeclared = (name: string): never =>
    raiseFatal(
      new TwMockFatalError(
        BAW_ERRORS.undeclared,
        `Undeclared local variable, input or output parameter ${name} found in ${where}. You must declare it in order to use it.`,
        name === '__iterator__' ? 'for-in, Object.keys or JSON.stringify over tw.local' : undefined,
      ),
    );
  const isVariable = (prop: string | symbol): prop is string => typeof prop === 'string' && !PROBES.has(prop) && !(prop in Object.prototype);
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (inScript()) {
        checkFatal();
        if (isVariable(prop) && !declared.has(prop)) undeclared(prop);
      }
      return Reflect.get(target, prop, receiver);
    },
    set(target, prop, value) {
      if (!inScript() || typeof prop === 'symbol') {
        target[prop as string] = value;
        return true;
      }
      checkFatal();
      const variable = declared.get(prop);
      if (!variable) return undeclared(prop);
      const c = convertTo(value, variable.type, variable.isList, host);
      if (!c.ok) throw new TwMockTypeMismatchError(`${BAW_ERRORS.teamWorksRuntime}: ${BAW_ERRORS.teamWorks}: ${c.message} (tw.local.${prop}; a catchable JavaException on BAW)`);
      target[prop] = c.value;
      return true;
    },
    has(target, prop) {
      if (!inScript() || typeof prop === 'symbol') return Reflect.has(target, prop);
      checkFatal();
      if (!declared.has(prop)) return undeclared(prop);
      // A declared variable without a value is not "in" tw.local (golden local-in-operator).
      return target[prop] !== undefined;
    },
    ownKeys(target) {
      if (inScript()) {
        checkFatal();
        undeclared('__iterator__');
      }
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, prop) {
      if (inScript() && typeof prop === 'string') {
        checkFatal();
        if (!declared.has(prop)) undeclared(prop);
        if (target[prop] === undefined) return undefined;
      }
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
  });
}
