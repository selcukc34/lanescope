// Scenarios: test cases for the scripts of one service or BPD, as data.
// `tw-mock test` reads them from YAML (yamlScenario.ts); a Vitest or Jest
// test can pass the same object to runScenario.
//
//   runScenario(app, {
//     service: 'Price Order',
//     defaults: { environment: 'test', clock: '2026-01-15T09:00:00Z' },
//     cases: [
//       { name: 'surcharge', local: { amount: 100 }, script: 'Compute Total', expect: { local: { total: 120 } } },
//       { name: 'unpriced', local: { total: 0 }, gateway: 'Has Total?', expect: { path: 'Unpriced' } },
//     ],
//   });
//
// Every case gets a tw of its own (the defaults deep-merged with the case),
// runs its steps in order on it and stops at the first error. A case
// without `expect` is compared with its snapshot, when one is given.

import { type TwMockApp, type TwMockAssignments, type TwMockCall, type TwMockGateway, type TwMockProcess, type TwMockScript, type TwMockService } from './app';
import { TwMockBpmError, TwMockError, TwMockFatalError, TwMockLookupError, TwMockScriptError } from './errors';
import { outsideScript } from './running';
import type { GatewayDecision } from './gateway';
import { findByIdentity, quote, type TwMockRef } from './identity';
import { checkExpectation, describe, match, matches, type Mismatch } from './match';
import { shapeOf, distinct, type Shape } from './shape';
import { snapshotChanges, snapshotKind, toSnapshotValue, type CaseSnapshot, type SnapshotKind } from './snapshot';
import { DEFAULT_TIMEOUT_MS, stateOf, twWarnings, type Tw } from './tw';
import { deepMerge, fromCaller } from './values';
import type { LogEntry } from './vm';

/** What a step runs: a script task, the pre- or post-assignments of a node, a gateway decision, the input (and output) mappings of a call. */
export const STEP_KINDS = ['script', 'preAssignment', 'postAssignment', 'gateway', 'call'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** One step: exactly one of its keys. */
export type ScenarioStep = { [K in StepKind]?: TwMockRef };

/** A stand-in for a service a script calls with tw.system.executeServiceByName. */
export interface ServiceStub {
  /** What every call returns. */
  returns?: unknown;
  /** Tried in order: the first whose `when` matches the inputs (partly, as an expectation) answers; no `when` matches any call. */
  calls?: Array<{ when?: Record<string, unknown>; returns?: unknown }>;
}

/** The inputs of a case (and of `defaults`, which every case is deep-merged with). */
export interface ScenarioInputs {
  local?: Record<string, unknown>;
  epv?: Record<string, unknown>;
  env?: Record<string, unknown>;
  system?: Record<string, unknown>;
  /** development, test, staging, production or an envTypeId ("2093.1"). */
  environment?: string;
  /** The time scripts see (ISO text); without it the real time. */
  clock?: string | number | Date;
  /** Stubs of tw.system.executeServiceByName, by service name. */
  services?: Record<string, ServiceStub>;
  /** The case's time limit in milliseconds (default 5000): all its steps together. */
  timeout?: number;
}

/** What a case expects. Each part is checked; anything not written is not looked at. */
export interface ScenarioExpect {
  /** tw.local, partly: the keys written, with matchers. */
  local?: Record<string, unknown>;
  /** The target (or flow name) of the last gateway decided; a list: of every gateway, in order. */
  path?: string | string[];
  /** A BPM error (tw.system.throwError): its code and a part of its message. */
  throws?: { code?: unknown; message?: string };
  /** A part of the message of a script error (a script that failed, not a BPM error); a fatal error's message too. */
  error?: string;
  /** An error that stops the script on BAW (TwMockFatalError: try/catch does not catch it): true, or a part of its message. */
  fatal?: true | string;
  /** Each item matches at least one log call: level and message (or $contains: a part of it). */
  logs?: Array<{ level?: string; message?: unknown; $contains?: string }>;
  /** "none": the case fails on any warning; a list: each item matches at least one warning. */
  warnings?: 'none' | unknown[];
  /** Service calls by name: how many, and inputs at least one call had. */
  calls?: Record<string, { count?: unknown; inputs?: Record<string, unknown> }>;
}

/** One test case. */
export interface ScenarioCase extends ScenarioInputs, ScenarioStep {
  name: string;
  /** The case does not run: the reason, shown in the output (it does not change the exit code). */
  skip?: string;
  /** Steps in order, on the same tw (instead of a single script, preAssignment, postAssignment, gateway or call). */
  steps?: ScenarioStep[];
  /** The values the callee of each call step returns, by output name: the call's output mappings write them. */
  returns?: Record<string, unknown>;
  /** One case per value (per combination, for several keys): tw.local.<key> set to it, the value added to the name. */
  each?: Record<string, unknown[]>;
  /** Without it, the case is compared with its snapshot. */
  expect?: ScenarioExpect;
  /** What the snapshot compares: values (the default) or shape (the default of a case whose name starts with "chain:"): types, missing fields, nulls, not values. */
  snapshot?: SnapshotKind;
}

/** Test cases for one service or BPD. */
export interface Scenario {
  service?: TwMockRef;
  process?: TwMockRef;
  defaults?: ScenarioInputs;
  cases: ScenarioCase[];
}

export interface RunScenarioOptions {
  /** Run only the cases whose name contains this text (any case). */
  filter?: string;
  /** Stored snapshots by case name (the cases without expect are compared with them). */
  snapshots?: ReadonlyMap<string, CaseSnapshot>;
  /** Take the result of each case without expect as its new snapshot. */
  updateSnapshots?: boolean;
  /** A case with neither expect nor a snapshot fails (instead of passing with a note); no snapshot is written. */
  ci?: boolean;
  /** A case with neither expect nor a snapshot takes its result as its first snapshot (status "written"; the caller stores it). tw-mock test sets it unless --ci. */
  writeNewSnapshots?: boolean;
}

/** A step that ran, for reports: the node by name and id, and for a gateway the flow it took. */
export interface RanStep {
  kind: StepKind;
  node: { name: string; id: string };
  flow?: { name: string; id: string; targetName: string; targetId: string; isDefault: boolean };
  outcome: 'ok' | 'bpmError' | 'scriptError' | 'error';
}

/** One call of tw.system.executeServiceByName. */
export interface ServiceCall {
  service: string;
  inputs: unknown;
}

/** A script that failed: where, and the text of the line (for a terminal; never in a report). */
export interface ScriptFailure {
  object: string;
  node: string;
  kind: string;
  line?: number;
  message: string;
  /** The line of the script the error names. */
  sourceLine?: string;
}

export type CaseStatus = 'passed' | 'failed' | 'error' | 'skipped';

export type SnapshotStatus = 'matched' | 'changed' | 'missing' | 'written' | 'updated' | 'unchanged';

/** The result of one case. */
export interface CaseResult {
  /** The name (with the value of `each` added). */
  name: string;
  /** Index of the case in scenario.cases. */
  index: number;
  /** The case has expect (else its result is compared with a snapshot). */
  expects: boolean;
  /** passed; failed (an expectation not met, a script that failed); error (the case cannot run as written: a name not found, an expectation that cannot be used); skipped (the case has skip: it did not run). */
  status: CaseStatus;
  /** The reason of a skipped case. */
  skipReason?: string;
  /** Why it failed: one sentence each. */
  failures: string[];
  /** For a terminal: the conditions a gateway tested, the line of a script that failed, what to change. */
  details: string[];
  /** The details that quote no script or condition text: what a results file and a report without code hold. */
  plainDetails: string[];
  /** Notes such as "no expectation and no snapshot". */
  notes: string[];
  /** For an error: the key path of what is wrong in the scenario (e.g. ["cases", 2, "gateway"]). */
  errorAt?: Array<string | number>;
  /** For a failed expectation: the index of its sentence in failures, and the key path of the expectation inside the case's expect (["local", "total"]). */
  failureAt?: Map<number, Array<string | number>>;
  logs: LogEntry[];
  warnings: string[];
  ran: RanStep[];
  calls: ServiceCall[];
  /** The BPM error a script threw. */
  thrown?: { code: string; message?: string; object?: string; node?: string; kind?: string };
  /** A script that failed. */
  scriptError?: ScriptFailure;
  /** The error that stopped the case and would stop the script on BAW (try/catch does not catch it there): BAW's class and message. */
  fatal?: { bawClass: string; message: string };
  /** The case's result as snapshot data (also for cases with expect). */
  snapshot: CaseSnapshot;
  snapshotStatus?: SnapshotStatus;
  /** Changes against the stored snapshot (changed, updated). */
  snapshotChanges?: string[];
  /** Where each of snapshotChanges is (`calls of "Book Round"[0].amount`), for --verbose. */
  snapshotChangeAt?: string[];
  /** What the snapshot compares. */
  snapshotKind?: SnapshotKind;
  durationMs: number;
}

/** The result of a scenario. */
export interface ScenarioResult {
  object?: { kind: 'service' | 'process'; name: string; id: string };
  cases: CaseResult[];
  passed: number;
  failed: number;
  errors: number;
  skipped: number;
  filteredOut: number;
}

/** A case with the defaults merged in and `each` expanded. */
export interface ExpandedCase extends ScenarioCase {
  /** Index in scenario.cases. */
  index: number;
}

/** The cases to run: defaults deep-merged in (local, epv, env, system, services by name), each `each` expanded. */
export function expandCases(scenario: Scenario): ExpandedCase[] {
  const out: ExpandedCase[] = [];
  scenario.cases.forEach((c, index) => {
    const base = mergeInputs(scenario.defaults ?? {}, c);
    const merged: ExpandedCase = { ...c, ...base, index };
    delete merged.each;
    const each = c.each;
    if (!each || Object.keys(each).length === 0) return void out.push(merged);
    for (const combination of combinations(each)) {
      const label = Object.entries(combination)
        .map(([k, v]) => `${k}: ${eachLabel(v)}`)
        .join(', ');
      out.push({ ...merged, name: `${c.name} (${label})`, local: { ...(merged.local ?? {}), ...combination } });
    }
  });
  return out;
}

/**
 * A value of `each` in a case name: plain text as it is, but in quotes when it
 * could be misread (empty, spaces at an end or inside, or text that looks like
 * a number, a boolean or null); anything else as a test writes it.
 */
function eachLabel(v: unknown): string {
  if (typeof v !== 'string') return describe(v);
  const plain = v !== '' && !/\s/.test(v) && !/^(null|true|false|~|[-+]?(\d|\.\d))/i.test(v) && !/["(),:]/.test(v);
  return plain ? v : JSON.stringify(v);
}

function combinations(each: Record<string, unknown[]>): Array<Record<string, unknown>> {
  let out: Array<Record<string, unknown>> = [{}];
  for (const [key, values] of Object.entries(each)) out = out.flatMap((c) => values.map((v) => ({ ...c, [key]: v })));
  return out;
}

const merge = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) => (a || b ? deepMerge(a ?? {}, b) : undefined);

function mergeInputs(defaults: ScenarioInputs, c: ScenarioInputs): ScenarioInputs {
  const out: ScenarioInputs = {};
  const local = merge(defaults.local, c.local);
  const epv = merge(defaults.epv, c.epv);
  const env = merge(defaults.env, c.env);
  const system = merge(defaults.system, c.system);
  const services = defaults.services || c.services ? { ...defaults.services, ...c.services } : undefined;
  if (local) out.local = local;
  if (epv) out.epv = epv;
  if (env) out.env = env;
  if (system) out.system = system;
  if (services) out.services = services;
  const environment = c.environment ?? defaults.environment;
  const clock = c.clock ?? defaults.clock;
  const timeout = c.timeout ?? defaults.timeout;
  if (environment !== undefined) out.environment = environment;
  if (clock !== undefined) out.clock = clock;
  if (timeout !== undefined) out.timeout = timeout;
  return out;
}

/** The steps of a case: `steps`, or its single target. */
export function stepsOf(c: ScenarioCase): ScenarioStep[] {
  if (c.steps) return c.steps;
  return STEP_KINDS.filter((k) => c[k] !== undefined).map((k) => ({ [k]: c[k] }));
}

function stepKind(step: ScenarioStep): StepKind {
  const kinds = STEP_KINDS.filter((k) => step[k] !== undefined);
  if (kinds.length !== 1) throw new TwMockError(`a step names exactly one of ${STEP_KINDS.join(', ')} (it names ${kinds.length === 0 ? 'none' : kinds.join(' and ')}).`);
  return kinds[0];
}

/** The problems a scenario has as written (before any export is read), each at a key path. */
export function checkScenario(scenario: Scenario): Array<{ at: Array<string | number>; message: string }> {
  const out: Array<{ at: Array<string | number>; message: string }> = [];
  if ((scenario.service === undefined) === (scenario.process === undefined)) out.push({ at: [], message: 'name either a service or a process.' });
  const names = new Map<string, number>();
  const expanded = (() => {
    try {
      return expandCases(scenario);
    } catch {
      return [];
    }
  })();
  for (const c of expanded) {
    if (c.snapshot !== undefined && c.snapshot !== 'shape' && c.snapshot !== 'values') out.push({ at: ['cases', c.index, 'snapshot'], message: 'snapshot is shape (types, missing fields, nulls) or values (exact values).' });
    if (names.has(c.name)) out.push({ at: ['cases', c.index, 'name'], message: `two cases are named ${quote(c.name)}; names must be unique (snapshots and reports use them).` });
    names.set(c.name, c.index);
  }
  scenario.cases.forEach((c, i) => {
    const single = STEP_KINDS.filter((k) => c[k] !== undefined);
    if (c.steps !== undefined && single.length > 0) out.push({ at: ['cases', i, single[0]], message: `give either steps or ${single[0]}, not both.` });
    else if (c.steps === undefined && single.length === 0) out.push({ at: ['cases', i], message: `case ${quote(c.name)} runs nothing: give script, preAssignment, postAssignment, gateway, call or steps.` });
    else if (single.length > 1) out.push({ at: ['cases', i, single[1]], message: `give one of ${single.join(' and ')}; for several, use steps.` });
    (c.steps ?? []).forEach((step, j) => {
      try {
        stepKind(step);
      } catch (err) {
        out.push({ at: ['cases', i, 'steps', j], message: (err as Error).message });
      }
    });
    if (c.expect) {
      for (const p of checkExpectation(c.expect.local ?? {})) out.push({ at: ['cases', i, 'expect', 'local', ...p.at], message: p.message });
      for (const [service, e] of Object.entries(c.expect.calls ?? {})) {
        for (const p of checkExpectation(e.count ?? 0)) out.push({ at: ['cases', i, 'expect', 'calls', service, 'count', ...p.at], message: p.message });
        for (const p of checkExpectation(e.inputs ?? {})) out.push({ at: ['cases', i, 'expect', 'calls', service, 'inputs', ...p.at], message: p.message });
      }
      if (Array.isArray(c.expect.warnings)) for (const p of checkExpectation(c.expect.warnings)) out.push({ at: ['cases', i, 'expect', 'warnings', ...p.at], message: p.message });
      (c.expect.logs ?? []).forEach((l, j) => {
        for (const p of checkExpectation(l.message ?? null)) out.push({ at: ['cases', i, 'expect', 'logs', j, 'message', ...p.at], message: p.message });
      });
      if (c.expect.throws?.code !== undefined) for (const p of checkExpectation(c.expect.throws.code)) out.push({ at: ['cases', i, 'expect', 'throws', 'code', ...p.at], message: p.message });
    }
    for (const [service, stub] of Object.entries({ ...scenario.defaults?.services, ...c.services })) {
      (stub.calls ?? []).forEach((call, j) => {
        for (const p of checkExpectation(call.when ?? {})) out.push({ at: ['cases', i, 'services', service, 'calls', j, 'when', ...p.at], message: p.message });
      });
    }
  });
  return out;
}

/**
 * Runs the cases of a scenario on an export opened with loadTwx. A case
 * that fails does not stop the others. A scenario that cannot be used as
 * written (see checkScenario) gives every case the status "error".
 */
export function runScenario(app: TwMockApp, scenario: Scenario, options: RunScenarioOptions = {}): ScenarioResult {
  const filter = options.filter?.toLowerCase();
  const all = expandCases(scenario);
  const cases = filter ? all.filter((c) => c.name.toLowerCase().includes(filter)) : all;
  const result: ScenarioResult = { cases: [], passed: 0, failed: 0, errors: 0, skipped: 0, filteredOut: all.length - cases.length };
  const problems = checkScenario(scenario);
  let object: TwMockService | TwMockProcess | undefined;
  let objectError: { message: string; at: Array<string | number> } | undefined;
  if (problems.length === 0) {
    try {
      object = scenario.service !== undefined ? app.service(scenario.service) : app.process(scenario.process as TwMockRef);
      result.object = { kind: scenario.service !== undefined ? 'service' : 'process', name: object.name, id: object.id };
    } catch (err) {
      objectError = { message: errorText(err), at: [scenario.service !== undefined ? 'service' : 'process'] };
    }
  }
  for (const c of cases) {
    if (typeof c.skip === 'string' && c.skip !== '') {
      result.cases.push({ ...emptyResult(c), status: 'skipped', skipReason: c.skip });
      result.skipped++;
      continue;
    }
    const caseProblem = problems.find((p) => p.at[0] !== 'cases' || p.at[1] === c.index) ?? (objectError ? { at: objectError.at, message: objectError.message } : undefined);
    const r = caseProblem || !object ? errorCase(c, caseProblem ?? { at: [], message: 'the scenario names no service or process.' }) : runCase(object, c, options);
    result.cases.push(r);
    if (r.status === 'passed') result.passed++;
    else if (r.status === 'failed') result.failed++;
    else result.errors++;
  }
  return result;
}

function emptyResult(c: ExpandedCase): CaseResult {
  return { name: c.name, index: c.index, expects: c.expect !== undefined, status: 'passed', failures: [], details: [], plainDetails: [], notes: [], logs: [], warnings: [], ran: [], calls: [], snapshot: { local: {} }, durationMs: 0 };
}

function errorCase(c: ExpandedCase, problem: { at: Array<string | number>; message: string }): CaseResult {
  return { ...emptyResult(c), status: 'error', failures: [problem.message], errorAt: problem.at };
}

/** A step ready to run. */
type Runner =
  | { kind: 'script' | 'preAssignment' | 'postAssignment'; node: { name: string; id: string }; run: TwMockScript | TwMockAssignments }
  | { kind: 'call'; node: { name: string; id: string }; run: TwMockCall }
  | { kind: 'gateway'; node: { name: string; id: string }; run: TwMockGateway; flows: Array<{ name: string; targetName: string; condition?: string; isDefault: boolean }> };

function resolveStep(object: TwMockService | TwMockProcess, kind: StepKind, ref: TwMockRef): Runner {
  const nodeOf = () => {
    const { item } = findByIdentity(object.model.nodes, ref, 'Node');
    return { name: item.name, id: item.id };
  };
  if (kind === 'gateway') {
    const run = object.gateway(ref);
    const node = nodeOf();
    const names = new Map(object.model.nodes.map((n) => [n.id, n.name]));
    const gatewayNode = object.model.nodes.find((n) => n.id === node.id) as { defaultFlowId?: string } | undefined;
    const flows = object.model.flows
      .filter((f) => f.sourceId === node.id)
      .map((f) => ({
        name: f.name,
        targetName: names.get(f.targetId) ?? f.targetId,
        ...(f.condition && f.condition.text.trim() !== '' ? { condition: f.condition.text } : {}),
        isDefault: f.isDefault || f.id === gatewayNode?.defaultFlowId,
      }));
    return { kind, node, run, flows };
  }
  if (kind === 'call') return { kind, run: object.call(ref), node: nodeOf() };
  const run = kind === 'script' ? object.script(ref) : kind === 'preAssignment' ? object.preAssignment(ref) : object.postAssignment(ref);
  return { kind, node: nodeOf(), run };
}

/** A thrown value as one line. */
function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Raised by a service stub: no stub for the service, or no `when` matched. */
export class TwMockStubError extends TwMockError {
  constructor(message: string) {
    super(message);
    this.name = 'TwMockStubError';
  }
}

function runCase(object: TwMockService | TwMockProcess, c: ExpandedCase, options: RunScenarioOptions): CaseResult {
  const started = performance.now();
  const r = emptyResult(c);
  const what = object.model.kind === 'service' ? 'service' : 'process';
  const runners: Runner[] = [];
  const steps = stepsOf(c);
  for (const [j, step] of steps.entries()) {
    const kind = stepKind(step);
    try {
      runners.push(resolveStep(object, kind, step[kind] as TwMockRef));
    } catch (err) {
      return { ...errorCase(c, { at: c.steps ? ['cases', c.index, 'steps', j, kind] : ['cases', c.index, kind], message: errorText(err) }), durationMs: performance.now() - started };
    }
  }

  const timeout = c.timeout ?? DEFAULT_TIMEOUT_MS;
  const deadline = started + timeout;
  const calls: ServiceCall[] = r.calls;
  const kind = snapshotKindOf(c);
  /** The shape of each call's inputs, taken from the values as passed (dates stay dates), for a shape snapshot. */
  const callShapes: Array<{ service: string; shape: Shape }> = [];
  const holder: { tw?: Tw } = {};
  // Host code: a business object passed as inputs shows its fields to the snapshot and the stub's when (running.ts).
  const executeServiceByName = (name: unknown, inputs: unknown) => outsideScript(() => stubCall(name, inputs));
  const stubCall = (name: unknown, inputs: unknown) => {
    const service = String(name);
    const plainInputs = toSnapshotValue(inputs) ?? null;
    calls.push({ service, inputs: plainInputs });
    if (kind === 'shape') callShapes.push({ service, shape: shapeOf(inputs ?? null) ?? 'null' });
    const stub = c.services?.[service];
    if (!stub) {
      throw new TwMockStubError(`the script called service ${quote(service)}, which has no stub: add services: { ${JSON.stringify(service)}: { returns: … } } to the case or to defaults.`);
    }
    let returns: unknown;
    if (stub.calls) {
      const hit = stub.calls.find((call) => call.when === undefined || matches(plainInputs, call.when));
      if (!hit) throw new TwMockStubError(`${quote(service)} was called with ${describe(plainInputs)}; no stub matched (its stubs expect ${stub.calls.map((call) => describe(call.when ?? {})).join(', ')}).`);
      returns = hit.returns;
    } else {
      returns = stub.returns;
    }
    return holder.tw ? fromCaller(structuredClone(returns ?? null), stateOf(holder.tw)) : returns;
  };
  const system = { ...(c.system ?? {}) };
  if (!Object.hasOwn(system, 'executeServiceByName')) system.executeServiceByName = executeServiceByName;

  const decisions: Array<{ runner: Extract<Runner, { kind: 'gateway' }>; decision: GatewayDecision }> = [];
  const lookupWarnings: string[] = [];
  let tw: Tw | undefined;
  let stopped: unknown;
  try {
    tw = object.createTw({
      local: c.local,
      epv: c.epv,
      env: c.env,
      system,
      environment: c.environment,
      clock: c.clock,
      timeout: Math.max(1, Math.round(timeout)),
    });
    holder.tw = tw;
    for (const runner of runners) {
      const left = Math.max(1, Math.round(deadline - performance.now()));
      const ran: RanStep = { kind: runner.kind, node: runner.node, outcome: 'ok' };
      r.ran.push(ran);
      try {
        if (runner.kind === 'gateway') {
          const decision = runner.run.decide(tw, { timeout: left });
          ran.flow = { name: decision.name, id: decision.id, targetName: decision.targetName, targetId: decision.targetId, isDefault: decision.isDefault };
          decisions.push({ runner, decision });
          r.logs.push(...decision.logs);
          lookupWarnings.push(...decision.warnings);
        } else if (runner.kind === 'call') {
          // The callee does not run: what the call passes is the result (and, with returns, what its output mappings write).
          const out = runner.run.run(tw, { timeout: left, ...(c.returns ? { returns: c.returns } : {}) });
          calls.push({ service: runner.run.name, inputs: toSnapshotValue(out.inputs) ?? null });
          if (kind === 'shape') callShapes.push({ service: runner.run.name, shape: shapeOf(out.inputs) ?? 'null' });
          r.logs.push(...out.logs);
          lookupWarnings.push(...out.warnings);
        } else {
          const out = runner.run.run(tw, { timeout: left });
          r.logs.push(...out.logs);
          lookupWarnings.push(...out.warnings);
        }
      } catch (err) {
        ran.outcome = err instanceof TwMockBpmError ? 'bpmError' : err instanceof TwMockScriptError ? 'scriptError' : 'error';
        throw err;
      }
    }
  } catch (err) {
    stopped = err;
  }
  r.warnings = [...new Set([...lookupWarnings, ...(tw ? twWarnings(tw) : [])])];

  // What happened.
  let unexpected: string | undefined;
  const fatal = stopped instanceof TwMockFatalError ? stopped : stopped instanceof TwMockScriptError ? stopped.fatal : undefined;
  if (fatal) r.fatal = { bawClass: fatal.bawClass, message: fatal.bawMessage };
  if (stopped instanceof TwMockBpmError) {
    r.thrown = { code: stopped.code, ...(stopped.errorMessage !== undefined ? { message: stopped.errorMessage } : {}), object: stopped.object, node: stopped.node, kind: stopped.kind };
  } else if (stopped instanceof TwMockScriptError && stopped.cause instanceof TwMockStubError) {
    unexpected = `${scriptLabel(stopped, what)}: ${stopped.cause.message}`;
    r.scriptError = failureOf(stopped, runners);
    r.scriptError.message = stopped.cause.message;
  } else if (stopped instanceof TwMockScriptError) {
    r.scriptError = failureOf(stopped, runners);
    unexpected = `${scriptLabel(stopped, what)} failed${stopped.line !== undefined ? ` at line ${stopped.line}` : ''}: ${stopped.originalMessage}`;
  } else if (stopped instanceof TwMockLookupError) {
    return { ...errorCase(c, { at: ['cases', c.index], message: stopped.message }), durationMs: performance.now() - started };
  } else if (stopped !== undefined) {
    unexpected = errorText(stopped);
  }
  if (r.scriptError?.sourceLine !== undefined) detail(r, `${r.scriptError.line} | ${r.scriptError.sourceLine.trim()}`, true);

  r.snapshot = kind === 'shape' ? shapeSnapshotOf(tw, decisions, r.thrown, callShapes) : snapshotOf(tw, decisions, r.thrown, calls);
  if (c.expect === undefined) r.snapshotKind = kind;
  const e = c.expect;
  if (e === undefined) {
    if (unexpected !== undefined) r.failures.push(unexpected);
    else snapshotCheck(r, c, options);
  } else {
    checkExpect(r, e, unexpected, decisions, tw);
  }
  r.status = r.failures.length > 0 ? 'failed' : 'passed';
  r.durationMs = performance.now() - started;
  return r;
}

function scriptLabel(err: TwMockScriptError, what: string): string {
  const object = `${what} ${quote(err.object)}`;
  const node = quote(err.node);
  if (err.kind === 'server') return `Script ${node} of ${object}`;
  if (err.kind === 'default') return `The default value of tw.local.${err.node} of ${object}`;
  const mapping = /^(input|output)Mapping\((.*)\)$/.exec(err.kind);
  if (mapping) return `The ${mapping[1]} mapping ${quote(mapping[2])} of call ${node} of ${object}`;
  const flow = /^flowCondition\((.*)\)$/.exec(err.kind);
  if (flow) return `The condition of flow ${quote(flow[1])} at gateway ${node} of ${object}`;
  const assignment = /^(pre|post)Assignment(?:\[(\d+)\])?$/.exec(err.kind);
  if (assignment) return `The ${assignment[1]}-assignment${assignment[2] ? ` ${assignment[2]}` : ''} of ${node} of ${object}`;
  return `${err.kind} of ${node} of ${object}`;
}

/** Where a script failed and the line it names (taken from the runner that ran it). */
function failureOf(err: TwMockScriptError, runners: readonly Runner[]): ScriptFailure {
  const out: ScriptFailure = { object: err.object, node: err.node, kind: err.kind, message: err.originalMessage };
  if (err.line !== undefined) out.line = err.line;
  let text: string | undefined = err.condition;
  if (text === undefined) {
    const call = /^inputMapping\((.*)\)$/.exec(err.kind);
    const callRunner = runners.find((x) => x.kind === 'call' && x.node.name === err.node);
    if (call && callRunner?.kind === 'call') text = callRunner.run.inputs.find((i) => i.name === call[1])?.value;
    const runner = call ? undefined : runners.find((x) => x.kind !== 'gateway' && x.kind !== 'call' && x.node.name === err.node);
    if (runner && runner.kind !== 'gateway' && runner.kind !== 'call') {
      const run = runner.run;
      if ('text' in run) text = run.text;
      else {
        const i = Number(/\[(\d+)\]$/.exec(err.kind)?.[1] ?? 1) - 1;
        const a = run.assignments[i];
        if (a) text = `${a.target} = ${a.value}`;
      }
    }
  }
  if (text !== undefined && err.line !== undefined) {
    const line = text.split(/\r\n|\r|\n|\u2028|\u2029/)[err.line - 1];
    if (line !== undefined && line.trim() !== '') out.sourceLine = line;
  }
  return out;
}

/** The target of each gateway decided, in order. */
const pathOf = (decisions: ReadonlyArray<{ decision: GatewayDecision }>): string[] => decisions.map(({ decision }) => decision.targetName || decision.name || decision.targetId);

function snapshotOf(tw: Tw | undefined, decisions: ReadonlyArray<{ decision: GatewayDecision }>, thrown: CaseResult['thrown'], calls: readonly ServiceCall[]): CaseSnapshot {
  const snap: CaseSnapshot = { local: (tw ? toSnapshotValue(tw.local) : {}) as Record<string, unknown> };
  if (decisions.length > 0) snap.path = pathOf(decisions);
  if (thrown) snap.throws = thrown.message !== undefined ? { code: thrown.code, message: thrown.message } : { code: thrown.code };
  if (calls.length > 0) {
    const byService: Record<string, unknown[]> = {};
    for (const call of calls) (byService[call.service] ??= []).push(call.inputs);
    snap.calls = Object.fromEntries(Object.entries(byService).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  return snap;
}

/** What a case's snapshot compares: as it says, else shape for a chain case ("chain: …"), else values. */
export function snapshotKindOf(c: Pick<ScenarioCase, 'name' | 'snapshot'>): SnapshotKind {
  return c.snapshot ?? (/^chain:/.test(c.name) ? 'shape' : 'values');
}

/** A shape snapshot: the shape of tw.local, the gateway path taken (another way is a change of structure), the BPM error's code, the distinct shapes of each service's call inputs. */
function shapeSnapshotOf(
  tw: Tw | undefined,
  decisions: ReadonlyArray<{ decision: GatewayDecision }>,
  thrown: CaseResult['thrown'],
  calls: ReadonlyArray<{ service: string; shape: Shape }>,
): CaseSnapshot {
  const local = tw ? shapeOf(tw.local) : {};
  const snap: CaseSnapshot = { kind: 'shape', local: (local && typeof local === 'object' && !Array.isArray(local) ? local : {}) as Record<string, unknown> };
  if (decisions.length > 0) snap.path = pathOf(decisions);
  if (thrown) snap.throws = { code: thrown.code };
  if (calls.length > 0) {
    const byService: Record<string, Shape[]> = {};
    for (const call of calls) (byService[call.service] ??= []).push(call.shape);
    snap.calls = Object.fromEntries(Object.entries(byService).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, distinct(v)]));
  }
  return snap;
}

function snapshotCheck(r: CaseResult, c: ExpandedCase, options: RunScenarioOptions): void {
  const stored = options.snapshots?.get(c.name);
  const other = stored !== undefined && snapshotKind(stored) !== snapshotKind(r.snapshot);
  const changesOf = (s: CaseSnapshot) => {
    const list = other ? [{ text: `snapshot kind changed (${snapshotKind(s)} → ${snapshotKind(r.snapshot)})`, at: 'snapshot' }] : snapshotChanges(s, r.snapshot);
    if (list.length > 0) {
      r.snapshotChanges = list.map((x) => x.text);
      r.snapshotChangeAt = list.map((x) => x.at);
    }
    return list.length;
  };
  if (options.updateSnapshots) {
    if (!stored) r.snapshotStatus = 'written';
    else r.snapshotStatus = changesOf(stored) > 0 ? 'updated' : 'unchanged';
    return;
  }
  if (stored) {
    if (other) {
      r.snapshotStatus = 'changed';
      changesOf(stored);
      r.failures.push(`snapshot kind changed (the stored one compares ${snapshotKind(stored)}, the case ${snapshotKind(r.snapshot)}); run tw-mock test --update-snapshots --filter ${JSON.stringify(c.name)}`);
      return;
    }
    if (changesOf(stored) === 0) r.snapshotStatus = 'matched';
    else {
      r.snapshotStatus = 'changed';
      r.failures.push(...(r.snapshotChanges ?? []), `If this change is intended, run: tw-mock test --update-snapshots --filter ${JSON.stringify(c.name)} (or add an expect to the case).`);
    }
    return;
  }
  if (options.ci) {
    r.snapshotStatus = 'missing';
    r.failures.push('no expectation and no snapshot: with --ci no snapshot is written. Run tw-mock test to record it and commit the snapshot file (or add an expect to the case).');
  } else if (options.writeNewSnapshots) {
    r.snapshotStatus = 'written';
  } else {
    r.snapshotStatus = 'missing';
    r.notes.push('no expectation and no snapshot: tw-mock test records one (runScenario: pass writeNewSnapshots or updateSnapshots and store result.snapshot).');
  }
}

function checkExpect(r: CaseResult, e: ScenarioExpect, unexpected: string | undefined, decisions: ReadonlyArray<{ runner: Extract<Runner, { kind: 'gateway' }>; decision: GatewayDecision }>, tw: Tw | undefined): void {
  const fail = (m: string, at?: Array<string | number>) => {
    r.failures.push(m);
    if (at) (r.failureAt ??= new Map()).set(r.failures.length - 1, at);
  };
  const mismatches = (list: Mismatch[], base: Array<string | number>) => list.forEach((m) => fail(m.message, [...base, ...(m.at ?? [])]));

  // Errors.
  if (e.throws !== undefined) {
    if (r.thrown) {
      if (e.throws.code !== undefined) {
        const m = match(r.thrown.code, e.throws.code, 'the BPM error code');
        if (m.length > 0) fail(`The BPM error code is ${quote(r.thrown.code)}, expected ${describe(e.throws.code)}.`, ['throws', 'code']);
      }
      if (e.throws.message !== undefined && !(r.thrown.message ?? '').includes(e.throws.message)) {
        fail(`The BPM error message is ${r.thrown.message === undefined ? 'not set' : quote(r.thrown.message)}, expected it to contain ${quote(e.throws.message)}.`, ['throws', 'message']);
      }
    } else {
      fail(`Expected the BPM error ${e.throws.code !== undefined ? describe(e.throws.code) : ''} (tw.system.throwError), but ${unexpected !== undefined ? `instead: ${unexpected}` : 'no error was thrown'}.`.replace('  ', ' '), ['throws']);
    }
  } else if (e.error !== undefined || e.fatal !== undefined) {
    if (e.error !== undefined) {
      if (unexpected === undefined) fail(`Expected a script error containing ${quote(e.error)}, but ${r.thrown ? `the BPM error ${quote(r.thrown.code)} was thrown` : 'no error was thrown'}.`, ['error']);
      else if (!unexpected.includes(e.error)) fail(`${unexpected}\n(expected an error containing ${quote(e.error)})`, ['error']);
    }
    if (e.fatal !== undefined) {
      const part = typeof e.fatal === 'string' ? e.fatal : undefined;
      if (!r.fatal) {
        fail(`Expected an error that stops the script on BAW${part !== undefined ? ` containing ${quote(part)}` : ''}, but ${unexpected !== undefined ? `instead: ${unexpected}` : r.thrown ? `the BPM error ${quote(r.thrown.code)} was thrown` : 'no error was thrown'}.`, ['fatal']);
      } else if (part !== undefined && !`${r.fatal.bawClass}: ${r.fatal.message}`.includes(part) && !(unexpected ?? '').includes(part)) {
        fail(`${unexpected ?? ''}\n(expected a fatal error containing ${quote(part)})`, ['fatal']);
      }
    }
  } else if (unexpected !== undefined) {
    // The case stopped: what it expects after that point follows from the error.
    return void fail(unexpected);
  } else if (r.thrown) {
    fail(`BPM error ${quote(r.thrown.code)}${r.thrown.message !== undefined ? ` (${r.thrown.message})` : ''} was thrown by ${quote(r.thrown.node ?? '?')}; to expect it, write expect: { throws: { code: ${r.thrown.code} } }.`);
  }

  if (e.local !== undefined && tw) mismatches(match(tw.local, e.local, 'tw.local'), ['local']);

  if (e.path !== undefined) {
    const before = r.failures.length;
    checkPath(r, e.path, decisions);
    for (let i = before; i < r.failures.length; i++) (r.failureAt ??= new Map()).set(i, ['path']);
  }

  for (const [j, expected] of (e.logs ?? []).entries()) {
    const want = expected.$contains !== undefined ? { $contains: expected.$contains } : expected.message;
    const hit = r.logs.some((l) => (expected.level === undefined || l.level === expected.level) && (want === undefined || matches(l.message, want)));
    if (!hit) {
      const what = [expected.level !== undefined ? `level ${expected.level}` : '', want !== undefined ? `message ${describe(want)}` : ''].filter(Boolean).join(', ');
      fail(`No log matches ${what || 'the expectation'}; ${r.logs.length === 0 ? 'nothing was logged' : `logs: ${r.logs.map((l) => `${l.level} ${quote(l.message)}`).join('; ')}`}.`, ['logs', j]);
    }
  }

  if (e.warnings === 'none') {
    if (r.warnings.length > 0) fail(`Expected no warnings, got ${r.warnings.length}: ${r.warnings.join(' | ')}`, ['warnings']);
  } else if (Array.isArray(e.warnings)) {
    e.warnings.forEach((w, j) => {
      if (!r.warnings.some((x) => matches(x, w))) fail(`No warning matches ${describe(w)}; ${r.warnings.length === 0 ? 'there were none' : `warnings: ${r.warnings.join(' | ')}`}.`, ['warnings', j]);
    });
  }

  for (const [service, want] of Object.entries(e.calls ?? {})) {
    const made = r.calls.filter((call) => call.service === service);
    if (want.count !== undefined && !matches(made.length, want.count)) {
      fail(`${quote(service)} was called ${times(made.length)}, expected ${typeof want.count === 'number' ? times(want.count) : describe(want.count)}.`, ['calls', service, 'count']);
    }
    if (want.inputs !== undefined && !made.some((call) => matches(call.inputs, want.inputs))) {
      fail(
        made.length === 0
          ? `${quote(service)} was not called; expected a call with inputs ${describe(want.inputs)}.`
          : `No call of ${quote(service)} had inputs matching ${describe(want.inputs)}; calls: ${made.map((call) => describe(call.inputs)).join(', ')}.`,
        ['calls', service, 'inputs'],
      );
    }
  }
}

const times = (n: number) => (n === 1 ? 'once' : `${n} times`);

function checkPath(r: CaseResult, path: string | string[], decisions: ReadonlyArray<{ runner: Extract<Runner, { kind: 'gateway' }>; decision: GatewayDecision }>): void {
  const expected = typeof path === 'string' ? [path] : path;
  const actual = typeof path === 'string' ? decisions.slice(-1) : decisions;
  if (decisions.length === 0) {
    r.failures.push(`Expected the path ${expected.map((p) => quote(p)).join(' → ')}, but no gateway was decided${r.ran.length > 0 && r.ran[r.ran.length - 1].outcome !== 'ok' ? ' (the case stopped before)' : ' (add a gateway step)'}.`);
    return;
  }
  if (actual.length !== expected.length) {
    r.failures.push(`${decisions.length} gateways were decided (${decisions.map(({ decision }) => quote(decision.targetName)).join(' → ')}), expected ${expected.length} (${expected.map((p) => quote(p)).join(' → ')}).`);
    return;
  }
  actual.forEach(({ runner, decision }, i) => {
    const want = expected[i];
    const names = runner.flows.map((f) => ({ flow: f.name, target: f.targetName }));
    const byFlow = names.filter((n) => n.flow === want);
    const byTarget = names.filter((n) => n.target === want);
    if (byFlow.length > 0 && byTarget.length > 0 && byFlow.some((f) => !byTarget.includes(f))) {
      r.warnings.push(`Path ${quote(want)} at gateway ${quote(runner.node.name)} names a flow and a different flow's target; tw-mock accepts either.`);
    }
    if (decision.targetName === want || decision.name === want) return;
    r.failures.push(`${runner.node.name} went to ${quote(decision.targetName || decision.name)}, expected ${quote(want)}.`);
    for (const t of decision.tested) detail(r, `tested: ${oneLine(t.condition)} → ${t.result}`, true);
    if (decision.isDefault) detail(r, `no condition held: the default flow${decision.name ? ` ${quote(decision.name)}` : ''} was taken`);
    if (byFlow.length === 0 && byTarget.length === 0) {
      detail(r, `${runner.node.name} has no flow or target named ${quote(want)}; its targets: ${[...new Set(names.map((n) => quote(n.target)))].join(', ')}`);
      return;
    }
    // What to change: the condition of the flow the case expects.
    const wanted = runner.flows.find((f) => f.name === want) ?? runner.flows.find((f) => f.targetName === want);
    if (wanted?.condition !== undefined) detail(r, `to go to ${quote(want)}, adjust local so that this holds: ${oneLine(wanted.condition)}`, true);
    else if (wanted?.isDefault) detail(r, `${quote(want)} is the default flow: adjust local so that no condition holds`);
    else if (wanted) detail(r, `the flow to ${quote(want)} has no condition and is not the default flow: the gateway does not take it`);
  });
}

/** A detail of a failure; `code`: it quotes a script line or a condition (the terminal shows it, a shared report only when asked). */
function detail(r: CaseResult, text: string, code = false): void {
  r.details.push(text);
  if (!code) r.plainDetails.push(text);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
