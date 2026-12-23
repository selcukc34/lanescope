// Running JavaScript from an export with node:vm. Each run gets a context
// of its own with `tw` and `log` (and Packages, java, XML, XMLList, which
// throw: Java and E4X are out of scope). The file name is
// "<object>/<node>/<kind>", so stack traces and errors name the script.
//
// node:vm is not a security boundary: a script can reach Node through the
// objects it is given. Run only exports you trust.

import * as vm from 'node:vm';
import { TwMockBpmError, TwMockFatalError, TwMockNotMockedError, TwMockScriptError, type TwMockScriptSource } from './errors';
import { runInScript } from './running';
import { fixedDate, stateOf, type Tw } from './tw';

/** One log call of a script. */
export interface LogEntry {
  level: 'info' | 'debug' | 'warn' | 'error';
  message: string;
}

/** What a run gives back; tw.local is changed in place. */
export interface RunResult {
  logs: LogEntry[];
  /** Warnings of the lookup (renamed, id changed) and of this run (e.g. a list's .length). */
  warnings: string[];
}

export interface RunOptions {
  /** Time limit in milliseconds; default: the tw's (5000). */
  timeout?: number;
}

/** The vm file name of a script. */
export function filenameOf(source: TwMockScriptSource): string {
  return `${source.object}/${source.node}/${source.kind}`;
}

/** Script text, or a single expression wrapped so that it is evaluated as one (trailing semicolons dropped; line numbers kept). */
function codeOf(text: string, mode: 'script' | 'expression'): string {
  return mode === 'script' ? text : `(${text.replace(/[\s;]+$/, '')}\n)`;
}

/**
 * How a text is compiled: a script, one expression, or a variable default:
 * one expression, else (as Process Designer writes the default of a business
 * object or a list: `var autoObject = new tw.object.X();\nautoObject.a = 1;\nautoObject`)
 * a script whose completion value is the default.
 */
export type CompileMode = 'script' | 'expression' | 'default';

/** Compiles without running; a syntax error is a TwMockScriptError. */
export function compile(text: string, source: TwMockScriptSource, mode: CompileMode = 'script'): vm.Script {
  const filename = filenameOf(source);
  if (mode === 'default') {
    try {
      return new vm.Script(codeOf(text, 'expression'), { filename });
    } catch {
      return compile(text, source, 'script');
    }
  }
  try {
    return new vm.Script(codeOf(text, mode), { filename });
  } catch (err) {
    throw scriptError(err, text, source, filename, undefined);
  }
}

/** Runs a script or evaluates an expression with `tw`; the value is the expression's (or the script's completion value). */
export function execute(
  tw: Tw,
  text: string,
  source: TwMockScriptSource,
  mode: CompileMode,
  options: RunOptions = {},
  globals: Record<string, unknown> = {},
): { value: unknown; logs: LogEntry[]; warnings: string[] } {
  const state = stateOf(tw);
  const timeout = options.timeout ?? state.timeout;
  const script = compile(text, source, mode);
  const logs: LogEntry[] = [];
  const logAt = (level: LogEntry['level']) => (...args: unknown[]) => {
    logs.push({ level, message: args.map((a) => String(a)).join(' ') });
  };
  const sandbox: Record<string, unknown> = { ...globals, tw, log: { info: logAt('info'), debug: logAt('debug'), warn: logAt('warn'), error: logAt('error') } };
  for (const name of Object.keys(OUT_OF_SCOPE)) sandbox[name] = outOfScope(name);
  if (state.clock !== undefined) sandbox.Date = fixedDate(state.clock);
  const before = state.warnings.length;
  try {
    const context = vm.createContext(sandbox);
    guardNativeListLength(context, state);
    // A fatal error the script raised is thrown when it ends, even when the script caught it (running.ts).
    const value = runInScript(() => script.runInContext(context, { timeout }));
    return { value, logs, warnings: state.warnings.slice(before) };
  } catch (err) {
    throw scriptError(err, text, source, filenameOf(source), timeout);
  }
}

/** The warning when a script reads listLength of a value that is not a list. */
export const NATIVE_LIST_LENGTH_WARNING =
  'A script read listLength of a JavaScript array or object (not a TWList): it is undefined there, so a loop over it never runs. Use .length, or create the list with new tw.object.listOf.<Type>().';

/**
 * listLength on the context's Object.prototype: reading it on a value the
 * script made ([] or {}) warns once per tw and gives undefined, as on BAW;
 * writing it sets an own property, as without the guard. Lists (TWList),
 * business objects and tw.local live in the host's realm and do not see it.
 */
function guardNativeListLength(context: vm.Context, state: { warnOnce(key: string, message: string): void }): void {
  const contextObject = vm.runInContext('Object', context) as ObjectConstructor;
  Object.defineProperty(contextObject.prototype, 'listLength', {
    configurable: true,
    enumerable: false,
    get() {
      state.warnOnce('listLength.native', NATIVE_LIST_LENGTH_WARNING);
      return undefined;
    },
    set(this: unknown, value: unknown) {
      if (typeof this === 'object' && this !== null) Object.defineProperty(this, 'listLength', { value, writable: true, enumerable: true, configurable: true });
    },
  });
}

/** Globals of Rhino and BAW that are out of scope: reading them throws. */
const OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  Packages: 'Packages.* (Java classes) is out of scope in tw-mock: a script that calls Java cannot run in Node.',
  java: 'java.* (Java classes) is out of scope in tw-mock: a script that calls Java cannot run in Node.',
  XML: 'XML (E4X) is not mocked in tw-mock v1.',
  XMLList: 'XMLList (E4X) is not mocked in tw-mock v1.',
};

/**
 * A global that throws when a script uses it: reads a member, calls it or
 * constructs it (node:vm does not run getters of the sandbox object, so the
 * global is a Proxy).
 */
function outOfScope(name: string): unknown {
  const fail = () => {
    throw new TwMockNotMockedError(OUT_OF_SCOPE[name]);
  };
  return new Proxy(function outOfScopeGlobal() {}, {
    get: (_t, prop) => (typeof prop === 'symbol' ? undefined : fail()),
    apply: fail,
    construct: fail,
  });
}

/** The error a run throws: a BPM error as it is (with where it was thrown), anything else as a TwMockScriptError. */
function scriptError(err: unknown, text: string, source: TwMockScriptSource, filename: string, timeout: number | undefined): Error {
  if (err instanceof TwMockBpmError) {
    err.object ??= source.object;
    err.node ??= source.node;
    err.kind ??= source.kind;
    return err;
  }
  const e = (typeof err === 'object' && err !== null ? err : {}) as { message?: unknown; stack?: unknown; name?: unknown; code?: unknown };
  let message = typeof e.message === 'string' ? e.message : String(err);
  if (e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') message = `timed out after ${timeout} ms`;
  if (e.name === 'SyntaxError' && /(^|[=(,:]|return)\s*<[A-Za-z]/m.test(text)) message += ' (E4X XML literals are not supported)';
  if (err instanceof TwMockFatalError) message = err.message;
  const stack = typeof e.stack === 'string' ? e.stack : '';
  const at = new RegExp(`${filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`).exec(stack);
  return new TwMockScriptError(source, filename, at ? Number(at[1]) : undefined, message, err, source.condition);
}

/** Runs a script with `tw`, outside an export (name: what errors call the script). */
export function runScript(tw: Tw, text: string, options: RunOptions & { name?: string } = {}): RunResult {
  const { logs, warnings } = execute(tw, text, { object: options.name ?? 'script', node: '-', kind: 'server' }, 'script', options);
  return { logs, warnings };
}

/** Evaluates one expression with `tw` (a condition, a default value), outside an export. */
export function evaluate(tw: Tw, expression: string, options: RunOptions & { name?: string } = {}): { value: unknown } & RunResult {
  return execute(tw, expression, { object: options.name ?? 'expression', node: '-', kind: 'expression' }, 'expression', options);
}
