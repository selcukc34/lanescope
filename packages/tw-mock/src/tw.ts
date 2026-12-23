// createTw: the `tw` a script sees, with or without an export.
//
//   tw.local    the caller's values (arrays become lists); a runner adds the
//               declared variables and their defaults and checks a script's
//               use of them (app.ts, local.ts)
//   tw.epv      options.epv (a runner: every EPV of the export, merged); each
//               value a TwEpvVariable, as on BAW (epv.ts)
//   tw.env      options.env (a runner: every environment variable, merged)
//   tw.system   options.system over DEFAULT_SYSTEM; any other path throws
//   tw.object   business objects (options.businessObjects, or the export's),
//               lists, Date, Map
//
// The tw keeps its warnings and settings in a WeakMap, so the object a
// script sees holds only what BAW's tw holds.

import type { TwxBusinessObject } from 'twx-kit';
import { TwMockError } from './errors';
import type { ListHost } from './list';
import { createRegistry, objectNamespace, type TypeRegistry } from './objects';
import { DEFAULT_SYSTEM, systemProxy } from './system';
import { wrapEpvs } from './epv';
import { deepMerge, fromCaller } from './values';

/** The default time limit of one script, default value or condition, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 5000;

/** Options of createTw (without an export). */
export interface TwOptions {
  /** tw.local values. JavaScript arrays (nested ones too) become lists. */
  local?: Record<string, unknown>;
  /** tw.epv values: tw.epv.<epv>.<variable>. */
  epv?: Record<string, unknown>;
  /** tw.env values: tw.env.<name>. */
  env?: Record<string, unknown>;
  /** tw.system values, deep-merged over DEFAULT_SYSTEM. Any path not given throws when read. */
  system?: Record<string, unknown>;
  /** Time limit of each script run with this tw, in milliseconds (default 5000). */
  timeout?: number;
  /** Business objects new tw.object.<Name>() can build (twx-kit raw model). */
  businessObjects?: readonly TwxBusinessObject[];
  /**
   * A fixed time for the scripts: `new Date()`, `Date.now()` and
   * `new tw.object.Date()` give it (an ISO text, a Date or milliseconds).
   * Without it, the real time.
   */
  clock?: Date | string | number;
}

/** The mock `tw`. */
export interface Tw {
  local: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- scripts set anything
  epv: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  env: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  system: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  object: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** What tw-mock keeps about a tw. */
export interface TwState extends ListHost {
  registry: TypeRegistry;
  timeout: number;
  /** The fixed time scripts see (milliseconds), or undefined for the real time. */
  clock: number | undefined;
  /** Every warning so far: creating the tw and each run. */
  warnings: string[];
  warn(message: string): void;
}

const STATES = new WeakMap<object, TwState>();

/** The state of a tw made by createTw; a fresh one for a tw made some other way. */
export function stateOf(tw: Tw): TwState {
  let state = STATES.get(tw);
  if (!state) {
    state = newState(createRegistry([]), DEFAULT_TIMEOUT_MS);
    STATES.set(tw, state);
  }
  return state;
}

/** Every warning a tw collected: while it was made and in each run. */
export function twWarnings(tw: Tw): readonly string[] {
  return stateOf(tw).warnings;
}

export function newState(registry: TypeRegistry, timeout: number, clock?: Date | string | number): TwState {
  const warned = new Set<string>();
  const state: TwState = {
    registry,
    timeout,
    clock: clockOf(clock),
    warnings: [],
    warn: (message) => state.warnings.push(message),
    warnOnce: (key, message) => {
      if (warned.has(key)) return;
      warned.add(key);
      state.warnings.push(message);
    },
  };
  return state;
}

/** A clock option as milliseconds; an error for a text that is not a date. */
export function clockOf(clock: Date | string | number | undefined): number | undefined {
  if (clock === undefined) return undefined;
  const ms = clock instanceof Date ? clock.getTime() : typeof clock === 'number' ? clock : Date.parse(clock);
  if (!Number.isFinite(ms)) throw new TwMockError(`clock: ${JSON.stringify(String(clock))} is not a date and time (write it as 2026-01-15T09:00:00Z).`);
  return ms;
}

/**
 * Date as scripts see it with a fixed clock: `new Date()` and `Date.now()`
 * give the clock's time, `Date()` its text; with arguments it is Date.
 */
export function fixedDate(now: number): DateConstructor {
  return new Proxy(Date, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [now] : args, newTarget),
    apply: () => new Date(now).toString(),
    get: (target, prop, receiver) => (prop === 'now' ? () => now : Reflect.get(target, prop, receiver)),
  });
}

/** The parts of a tw a runner fills in. */
export interface TwParts {
  state: TwState;
  local: Record<string, unknown>;
  epv: Record<string, unknown>;
  env: Record<string, unknown>;
  system: Record<string, unknown>;
}

/** Builds a tw from its parts (tw.system over DEFAULT_SYSTEM). */
export function assembleTw(parts: TwParts): Tw {
  const tw: Tw = {
    local: parts.local,
    epv: parts.epv,
    env: parts.env,
    system: systemProxy(deepMerge(DEFAULT_SYSTEM as Record<string, unknown>, parts.system)),
    object: objectNamespace(parts.state),
  };
  STATES.set(tw, parts.state);
  return tw;
}

/** A tw without an export: what the options give, nothing more. */
export function createTw(options: TwOptions = {}): Tw {
  const state = newState(createRegistry(options.businessObjects ?? []), options.timeout ?? DEFAULT_TIMEOUT_MS, options.clock);
  const local: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options.local ?? {})) local[key] = fromCaller(value, state);
  return assembleTw({
    state,
    local,
    epv: wrapEpvs(deepMerge({}, options.epv)),
    env: deepMerge({}, options.env),
    system: options.system ?? {},
  });
}
