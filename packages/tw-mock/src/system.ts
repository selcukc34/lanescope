// tw.system: only what the test passes. Reading a path that was not passed
// throws TwMockNotMockedError with the option to add; service calls
// (executeServiceByName, ...) are out of scope and say so.

import { TwMockBpmError, TwMockNotMockedError } from './errors';
import { isPlainObject } from './values';

/** tw.system.throwError(code, message?): throws the BPM error a test can expect (TwMockBpmError). */
function throwError(code: unknown, message?: unknown): never {
  throw new TwMockBpmError(String(code), message === undefined || message === null ? undefined : String(message));
}

/** What every tw.system has unless the test passes other values (paths seen in sample exports); runners add process.name. */
export const DEFAULT_SYSTEM: Readonly<Record<string, unknown>> = { process: { instanceId: '1' }, throwError };

/** tw.system members that call a service or a process on the server. */
const SERVICE_CALLS = new Set(['executeServiceByName', 'executeService', 'executeServiceByNameAsync', 'startProcessByName', 'startProcess', 'invokeUCA']);

/** Members test tools and JSON probe; reading them is not a script's use of tw.system. */
const PROBES = new Set(['toJSON', 'then', 'asymmetricMatch', '$$typeof', 'nodeType', 'tagName', '@@__IMMUTABLE_ITERABLE__@@', '@@__IMMUTABLE_RECORD__@@']);

/** tw.system over the values the test passed (a copy made by createTw: a script's writes stay in this tw). */
export function systemProxy(values: Record<string, unknown>, path = 'tw.system'): Record<string, unknown> {
  const children = new WeakMap<object, Record<string, unknown>>();
  return new Proxy(values, {
    get(target, prop) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop);
      if (Object.hasOwn(target, prop)) {
        const value = target[prop];
        if (!isPlainObject(value)) return value;
        let child = children.get(value);
        if (!child) {
          child = systemProxy(value, `${path}.${prop}`);
          children.set(value, child);
        }
        return child;
      }
      if (PROBES.has(prop) || prop in Object.prototype) return Reflect.get(target, prop);
      throw new TwMockNotMockedError(notMockedMessage(path, prop));
    },
  });
}

function notMockedMessage(path: string, prop: string): string {
  const full = `${path}.${prop}`;
  const example = full
    .split('.')
    .slice(2)
    .reduceRight((inner, key) => `{ ${key}: ${inner} }`, '…');
  if (SERVICE_CALLS.has(prop)) {
    const stub = full
      .split('.')
      .slice(2)
      .reduceRight((inner, key) => `{ ${key}: ${inner} }`, '(name, inputs) => ({ … })');
    return `${full} calls a service or a process on the server: service calls are out of scope in tw-mock v1. Pass a function to stub it: system: ${stub}.`;
  }
  return `${full} is not mocked. Pass system: ${example} to createTw.`;
}
