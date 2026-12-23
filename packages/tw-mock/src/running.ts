// Whether a script is running, and the fatal error it raised.
//
// Some of BAW's objects answer a script differently from the code around
// it: on BAW a business object has no enumerable fields for a script, but a
// test compares its fields; for-in over tw.local stops a script, but a
// snapshot lists tw.local. The proxies of tw-mock ask inScript() and give
// the script BAW's answer and the host the data.
//
// A fatal error (TwMockFatalError) is one a script's try/catch does not
// catch on BAW. In V8 a catch block would catch it, so raiseFatal() keeps it
// as pending: every further use of a tw-mock object throws it again, and
// when the script ends (normally or not) runInScript throws it. Scripts are
// synchronous, so one module-wide state is enough.

import type { TwMockFatalError } from './errors';

let depth = 0;
let pending: TwMockFatalError | undefined;

/** True while a script, a default value or a condition runs (and no host code was called from it with outsideScript). */
export function inScript(): boolean {
  return depth > 0;
}

/**
 * Runs `fn` as a script; a fatal error raised in it is thrown when it ends,
 * even when the script caught it.
 */
export function runInScript<T>(fn: () => T): T {
  depth++;
  let value: T | undefined;
  let failed = false;
  let failure: unknown;
  try {
    value = fn();
  } catch (err) {
    failed = true;
    failure = err;
  } finally {
    depth--;
  }
  if (depth === 0 && pending !== undefined) {
    const fatal = pending;
    pending = undefined;
    throw fatal;
  }
  if (failed) throw failure;
  return value as T;
}

/** Runs host code called from a script (a service stub) as host code. */
export function outsideScript<T>(fn: () => T): T {
  const saved = depth;
  depth = 0;
  try {
    return fn();
  } finally {
    depth = saved;
  }
}

/** Throws a fatal error: inside a script, it is kept and thrown again on every use of a tw-mock object and when the script ends. */
export function raiseFatal(err: TwMockFatalError): never {
  if (depth > 0) {
    pending ??= err;
    throw pending;
  }
  throw err;
}

/** Inside a script after a fatal error: throws it again (a script that caught it cannot go on using tw). */
export function checkFatal(): void {
  if (depth > 0 && pending !== undefined) throw pending;
}
