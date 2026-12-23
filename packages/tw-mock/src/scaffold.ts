// `tw-mock scaffold`: YAML test files from an export, that run as written.
//
//   one <name>.tw.yaml per service flow (and other service with a server
//   script) and per BPD with a server script, a pre/post assignment or a
//   conditional exclusive gateway; client-side human services, external
//   services and objects with nothing to run are skipped (and counted)
//
//   defaults   a fixed clock; the EPVs and environment variables used, as
//              comments (their values are never copied: they come from the
//              export when the test runs); a stub per service called; the
//              declared inputs and every "needs a value" path, with
//              placeholders by type
//   cases      one per server script and pre/post assignment (recorded as
//              a snapshot by the first tw-mock test); one per flow of each conditional gateway,
//              with the scripts on the way, expecting the flow's target
//              (`path`); a commented-out `throws` suggestion per literal
//              throwError code
//
// Every case is run once while scaffolding (a probe, with the export loaded
// as the test will load it). A gateway case gets inputs that make its flow's
// condition hold: solved from the condition, else searched among a few
// values; a case no inputs were found for is written commented out, with the
// condition to make hold. A script that fails on the placeholder inputs (and
// on every value tried) gets `skip:` with the reason (what is not mocked, or
// the first error), so the file runs and says what to look at; a skipped case
// is never counted as passed. The output is deterministic: the same
// export gives the same files (the header's date apart).

import { parseExpressionAt, type Node } from 'acorn';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { stringify } from 'yaml';
import { SYSTEM_DATA_TYPES, type TwxFile, type TwxNode, type TwxProcess, type TwxService } from 'twx-kit';
import { hasSignature, type TwMockApp } from './app';
import { BAW_ERRORS } from './errors';
import { TwMockError } from './errors';
import { closestNames, quote, type TwMockRef } from './identity';
import type { TypeRegistry } from './objects';
import { kebabName, safeSegment, shortId, writeInside } from './paths';
import { runScenario, type CaseResult, type Scenario, type ScenarioCase, type ScenarioExpect, type ScenarioInputs, type ScenarioStep, type StepKind } from './scenario';
import { emptyScriptsOf, flowObjectsOf } from './scripts';
import { summarizeObject, wayTo, type AnalysedScript, type GatewayFlowSummary, type GatewaySummary, type ObjectSummary, type VariableSummary } from './summary';
import { chainWay, dataFlow, sameStep, STEP_ORDER, type DataFlow, type DataFlowLink, type DataFlowStep } from './dataFlow';
import { deepMerge, isPlainObject } from './values';
import { parseScenarioYaml, type ScenarioFile } from './yamlScenario';
import { parse as parseYaml, parseDocument, isMap, isSeq, isScalar, LineCounter } from 'yaml';
import { findByIdentity } from './identity';
import { expandCases, stepsOf } from './scenario';
import { hasMadeUpValues, inputsFingerprint, parseScaffoldMeta, renderScaffoldMeta, type ScaffoldMetaCase } from './scaffoldMeta';

/** The clock every scaffolded file starts with. */
export const SCAFFOLD_CLOCK = '2026-01-01T09:00:00.000Z';
/** The time limit of one probe (a case run while scaffolding), in milliseconds. */
const PROBE_TIMEOUT_MS = 500;
/** Probes per case at most (the search for inputs). */
const PROBE_BUDGET = 150;
/** Chain cases per service or BPD at most (--max-chains). */
export const DEFAULT_MAX_CHAINS = 20;
/** The comment chain cases start with. */
export const CHAIN_SECTION = 'chain cases: run several steps together so a change in one step shows up in the steps that read its output';
/** The line every scaffolded file starts its header with after the first one. */
export const PLACEHOLDER_NOTE = 'Replace placeholder values (0, "") with realistic ones: snapshots only catch changes on the paths these values take.';

export interface ScaffoldOptions {
  /** Only these services (names or ids). With processes: only those objects. */
  services?: readonly string[];
  /** Only these BPDs (names or ids). */
  processes?: readonly string[];
  /** Also the packed toolkits' services and BPDs (under toolkits/<acronym>/). */
  includeToolkits?: boolean;
  /** The export's file name, for the header. */
  source?: string;
  /** The header's date (YYYY-MM-DD); false: no date (deterministic output for tests). Default: today. */
  date?: string | false;
  /** The `twx:` line of a file (relative to the file), or undefined for none. */
  twxFor?: (file: string) => string | undefined;
  /** Chain cases per object at most (default 20); the others are counted and named in a comment. */
  maxChains?: number;
  /**
   * --add-missing: the test file an object already has (any name). Its cases,
   * comments and order are kept; the cases it lacks are appended.
   */
  existing?: (object: { kind: 'service' | 'process'; name: string; id: string; toolkit?: string }) => ExistingTestFile | undefined;
}

/** A test file that exists, for --add-missing. */
export interface ExistingTestFile {
  /** Relative to the output folder, "/" separators. */
  file: string;
  text: string;
  parsed: ScenarioFile;
  /** Its scaffold sidecar (__snapshots__/<name>.scaffold.yaml), when there is one. */
  meta: ReadonlyMap<string, ScaffoldMetaCase>;
}

/** One file to write. */
export interface ScaffoldFile {
  /** Relative to the output folder, "/" separators. */
  file: string;
  /**
   * The names earlier versions of scaffold gave the file (kebab-case without
   * camelCase words apart, "testserviceflow.tw.yaml"; the object's name as
   * it is, "TestServiceFlow.tw.yaml"): when only one of them exists, it is
   * the file (kept, or overwritten with --force), never renamed.
   */
  legacyFiles?: string[];
  kind: 'service' | 'process';
  name: string;
  id: string;
  /** The toolkit's acronym; undefined for the export's own objects. */
  toolkit?: string;
  content: string;
  /** Active cases. */
  cases: number;
  /** Commented-out cases: throws suggestions and gateway paths without inputs. */
  commented: number;
  /** "needs a value" paths in defaults.local. */
  needsValue: number;
  /** Cases written with skip: their script fails on every input tried. */
  skipped: number;
  /** The skipped cases with their reasons. */
  skips: Array<{ name: string; reason: string }>;
  /** Gateway cases written commented out: no inputs found that reach the flow. */
  unreachedPaths: number;
  /** Gateway cases that decide the gateway alone (the steps before it never reach the flow). */
  gatewayAlone: number;
  /** Server script tasks with no script: a comment each, no case. */
  emptyScripts: string[];
  /** Chain cases written (active; included in cases). */
  chains: number;
  /** Chain cases written commented out (no inputs found that take their way). */
  chainsCommented: number;
  /** Chains left out by maxChains. */
  chainsNotWritten: number;
  /** The scaffold sidecar (__snapshots__/<name>.scaffold.yaml): a fingerprint of each case's inputs and its steps' ids. */
  meta: string;
  /** new: a file to write; add: cases appended to a file that exists (--add-missing). */
  mode: 'new' | 'add';
  /** add: the cases appended (name, commented out or not, what it is). */
  added?: Array<{ name: string; commented: boolean; what: 'script' | 'gateway' | 'chain' | 'throws' }>;
  /** add: cases of the file whose steps the export no longer has, and why. */
  stale?: string[];
  /** add: the cases could not be appended (the file's shape); nothing is written. */
  cannotAdd?: string;
  /** add: the twx: line put into a file that had none (the one export that holds its object). */
  twxAdded?: string;
}

/** An object left out, and why. */
export interface ScaffoldSkip {
  kind: 'service' | 'process';
  name: string;
  id: string;
  toolkit?: string;
  reason: 'nothing to run' | 'client-side human service' | 'external service' | 'no case runs';
  /** For "no case runs": why (the first problem the probes met). */
  detail?: string;
}

export interface ScaffoldPlan {
  files: ScaffoldFile[];
  skipped: ScaffoldSkip[];
  /** Empty server script tasks of the objects looked at (in a file as a comment, or in an object that got no file). */
  emptyScripts: Array<{ kind: 'service' | 'process'; name: string; node: string; toolkit?: string }>;
}

interface Candidate {
  model: TwxService | TwxProcess;
  file: TwxFile;
  toolkit?: string;
  /** The file, relative to the output folder. */
  out: string;
  /** The names scaffold gave the file before (kebab-case without camelCase words apart; the object's name as it is). */
  legacyOuts: string[];
}

/** The files `tw-mock scaffold` writes for an export opened with loadTwx (toolkits loaded). Writes nothing. */
export function planScaffold(app: TwMockApp, options: ScaffoldOptions = {}): ScaffoldPlan {
  const warningsBefore = app.warnings.length;
  try {
    const candidates = candidatesOf(app, options);
    const plan: ScaffoldPlan = { files: [], skipped: [], emptyScripts: [] };
    for (const c of candidates) {
      const kind = c.model.kind === 'service' ? 'service' : 'process';
      const base = { kind, name: c.model.name, id: c.model.id, ...(c.toolkit !== undefined ? { toolkit: c.toolkit } : {}) } as const;
      for (const e of emptyScriptsOf(c.model)) plan.emptyScripts.push({ kind, name: c.model.name, node: e.holder, ...(c.toolkit !== undefined ? { toolkit: c.toolkit } : {}) });
      if (c.model.kind === 'service' && c.model.serviceType === 'clientSideHumanService') {
        plan.skipped.push({ ...base, reason: 'client-side human service' });
        continue;
      }
      if (c.model.kind === 'service' && c.model.serviceType === 'externalService') {
        plan.skipped.push({ ...base, reason: 'external service' });
        continue;
      }
      const summary = summarizeObject(c.model, app.registry);
      if (summary.scripts.length === 0) {
        plan.skipped.push({ ...base, reason: 'nothing to run' });
        continue;
      }
      const built = new FileBuilder(app, c, summary, options).build();
      if (built.cases === 0) plan.skipped.push({ ...base, reason: 'no case runs', detail: built.problem ?? 'no case runs as written' });
      else plan.files.push(built.file);
    }
    return plan;
  } finally {
    // Probes add lookup and createTw warnings: they are not the caller's.
    app.warnings.length = warningsBefore;
  }
}

/** The services and BPDs to look at, with their file names (made over every object, so a filter does not change them). */
function candidatesOf(app: TwMockApp, options: ScaffoldOptions): Candidate[] {
  const scopes: Array<{ file: TwxFile; toolkit?: string; folder: string }> = [{ file: app.twx, folder: '' }];
  if (options.includeToolkits) for (const kit of app.toolkits) scopes.push({ file: kit.file, toolkit: kit.scope, folder: `toolkits/${safeSegment(kit.scope)}/` });
  const all: Candidate[] = [];
  const seen = new Set<string>();
  for (const scope of scopes) {
    const taken = new Set<string>();
    const legacyTaken = new Set<string>();
    const oldTaken = new Set<string>();
    for (const model of flowObjectsOf(scope.file)) {
      // Two packed snapshots of one toolkit: the first is kept.
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      // Kebab-case ("Test Process 1" → test-process-1); a name another object has gets a short id ("helper-000045").
      const base = kebabName(model.name) || `object-${shortId(model.id)}`;
      let name = base;
      if (taken.has(name)) name = `${base}-${shortId(model.id)}`;
      for (let n = 2; taken.has(name); n++) name = `${base}-${shortId(model.id)}-${n}`;
      taken.add(name);
      // The names scaffold gave files before (kebab-case with camelCase words together; the object's name as it is): a file of such a name is kept, not written again under the new name.
      let legacy = safeSegment(model.name || model.id);
      if (legacyTaken.has(legacy.toLowerCase())) legacy = safeSegment(`${model.name}~${model.id}`);
      legacyTaken.add(legacy.toLowerCase());
      const oldBase = kebabName(model.name, { camelCase: false }) || `object-${shortId(model.id)}`;
      let oldKebab = oldBase;
      if (oldTaken.has(oldKebab)) oldKebab = `${oldBase}-${shortId(model.id)}`;
      oldTaken.add(oldKebab);
      const out = `${scope.folder}${name}.tw.yaml`;
      const legacyOuts = [...new Set([`${scope.folder}${oldKebab}.tw.yaml`, `${scope.folder}${legacy}.tw.yaml`])].filter((f) => f !== out);
      all.push({ model, file: scope.file, ...(scope.toolkit !== undefined ? { toolkit: scope.toolkit } : {}), out, legacyOuts });
    }
  }
  const services = options.services ?? [];
  const processes = options.processes ?? [];
  if (services.length === 0 && processes.length === 0) return all;
  const pick = (refs: readonly string[], kind: 'service' | 'bpd', what: string) =>
    refs.map((ref) => {
      const of = all.filter((c) => c.model.kind === kind);
      const hit = of.filter((c) => c.model.name === ref || c.model.id === ref);
      if (hit.length === 0) {
        const close = closestNames(ref, of.map((c) => ({ name: c.model.name, id: c.model.id })));
        throw new TwMockError(`no ${what} ${quote(ref)} in the export${options.includeToolkits ? ' or its toolkits' : ''}.${close.length > 0 ? ` Closest names: ${close.map((x) => quote(x.name)).join(', ')}.` : ''}`);
      }
      return hit;
    });
  const chosen = new Set([...pick(services, 'service', 'service'), ...pick(processes, 'bpd', 'process')].flat());
  return all.filter((c) => chosen.has(c));
}

// --- Placeholders -------------------------------------------------------------

/** A value with the text the file shows for it (0.0 for a Decimal). */
class Shown {
  constructor(
    readonly value: unknown,
    readonly text: string,
  ) {}
}

/** The plain value (for a probe) of a placeholder tree. */
function plain(value: unknown): unknown {
  if (value instanceof Shown) return value.value;
  if (Array.isArray(value)) return value.map(plain);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}

/** The placeholder of a declared type: String "", Integer 0, Decimal 0.0, Boolean false, Date the clock, a business object with its fields (two levels), a list []. */
function placeholderOf(type: string | undefined, typeId: string | undefined, isList: boolean, registry: TypeRegistry, depth = 0): unknown {
  if (isList) return [];
  switch (type) {
    case 'String':
      return '';
    case 'Integer':
      return 0;
    case 'Decimal':
      return new Shown(0, '0.0');
    case 'Boolean':
      return false;
    case 'Date':
      return SCAFFOLD_CLOCK;
    case 'NameValuePair':
      return { name: '', value: '' };
    default:
      break;
  }
  const bo = typeId !== undefined ? registry.byId.get(typeId) : type !== undefined ? registry.byName.get(type) : undefined;
  if (!bo || bo.fields.length === 0 || depth >= 2) return null;
  const out: Record<string, unknown> = {};
  for (const f of bo.fields) {
    out[f.name] = placeholderOf(f.type ? typeName(registry, f.type.id) : undefined, f.type?.id, f.isList, registry, depth + 1);
  }
  return out;
}

/** A type's name by id: a System Data type, else a business object. */
function typeName(registry: TypeRegistry, id: string): string | undefined {
  return SYSTEM_DATA_TYPES[id] ?? registry.byId.get(id)?.name;
}

/** What the uses of a path say it is, as a placeholder. */
function leafOf(hints: readonly string[]): unknown {
  if (hints.includes('list')) return [];
  if (hints.includes('date')) return SCAFFOLD_CLOCK;
  if (hints.includes('number')) return 0;
  if (hints.includes('string')) return '';
  if (hints.includes('boolean')) return false;
  return null;
}

/** Sets a nested key path in a placeholder tree (objects made on the way; a placeholder that is not an object is replaced). */
function setPath(target: Record<string, unknown>, keys: readonly string[], value: unknown, keep = true): void {
  let at = target;
  keys.forEach((key, i) => {
    if (i === keys.length - 1) {
      if (!keep || !Object.hasOwn(at, key) || at[key] === null) at[key] = value;
      return;
    }
    if (!isPlainObject(at[key])) at[key] = {};
    at = at[key] as Record<string, unknown>;
  });
}

/** The key paths of the leaves of a plain object tree. */
function leavesOf(value: Record<string, unknown>, prefix: string[] = []): string[][] {
  return Object.entries(value).flatMap(([k, v]) => (isPlainObject(v) && Object.keys(v).length > 0 ? leavesOf(v, [...prefix, k]) : [[...prefix, k]]));
}

/** A copy without one leaf (objects left empty by it removed too). */
function withoutLeaf(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = { ...value };
  const [head, ...rest] = keys;
  if (rest.length === 0) delete out[head];
  else if (isPlainObject(out[head])) {
    const inner = withoutLeaf(out[head] as Record<string, unknown>, rest);
    if (Object.keys(inner).length === 0) delete out[head];
    else out[head] = inner;
  }
  return out;
}

// --- YAML -----------------------------------------------------------------------

/** A scalar as YAML text (block context). */
function scalar(value: unknown): string {
  if (value instanceof Shown) return value.text;
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') {
    const text = stringify(value, { lineWidth: 0 }).replace(/\n$/, '');
    return text.includes('\n') ? JSON.stringify(value) : text;
  }
  return String(value);
}

/** A scalar safe inside a flow collection ({ … }, [ … ]). */
function flowScalar(value: unknown): string {
  if (typeof value === 'string') {
    const plainSafe = /^[A-Za-z_][A-Za-z0-9 _.\-/?()]*$/.test(value) && !/ $/.test(value) && !/^(true|false|null|yes|no|on|off|~)$/i.test(value);
    return plainSafe ? value : JSON.stringify(value);
  }
  return scalar(value);
}

const comment = (text: string) => text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max = 240) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A map as block YAML lines; `notes` puts a comment after a key (by key path, "a.b"). */
function block(value: Record<string, unknown>, indent: number, notes: ReadonlyMap<string, string> = new Map(), prefix = ''): string[] {
  const pad = ' '.repeat(indent);
  const lines: string[] = [];
  for (const [key, v] of Object.entries(value)) {
    const at = prefix ? `${prefix}.${key}` : key;
    const note = notes.get(at);
    const tail = note ? `  # ${comment(note)}` : '';
    if (isPlainObject(v) && Object.keys(v).length > 0) {
      lines.push(`${pad}${scalar(key)}:${tail}`);
      lines.push(...block(v, indent + 2, notes, at));
    } else if (Array.isArray(v) && v.length > 0) {
      lines.push(`${pad}${scalar(key)}: [${v.map((x) => flowScalar(plain(x))).join(', ')}]${tail}`);
    } else {
      lines.push(`${pad}${scalar(key)}: ${isPlainObject(v) ? '{}' : Array.isArray(v) ? '[]' : scalar(v)}${tail}`);
    }
  }
  return lines;
}

function refText(ref: TwMockRef): string {
  if (typeof ref === 'string') return scalar(ref);
  return `{ ${Object.entries(ref)
    .map(([k, v]) => `${k}: ${flowScalar(v)}`)
    .join(', ')} }`;
}

// --- Cases ------------------------------------------------------------------------

/** A case as it is written. */
interface DraftCase {
  name: string;
  /** Comment lines above "- name:" (without "#"). */
  above: string[];
  /** Comment lines inside the case, after the name. */
  notes: string[];
  local?: Record<string, unknown>;
  localNote?: string;
  steps: Array<{ kind: StepKind; ref: TwMockRef }>;
  /** The case does not run: the reason. */
  skip?: string;
  expect?: ScenarioExpect;
  /** Written as comments (not run). */
  commented: boolean;
  /** A comment only, not a case (an empty script): not counted as commented out. */
  note?: boolean;
  /** What the case covers, for tw-mock scaffold --add-missing: step:<kind>:<node id>, gateway:<id>:<path>, chain:<kind>:<node id>, throws:<node id>:<code>. */
  key?: string;
  /** A chain case. */
  chain?: boolean;
  /** A throws suggestion: the key of its script's case (--add-missing adds it only with that case). */
  parentKey?: string;
  /** --add-missing: stubs and tw.system values the file's defaults lack. */
  system?: Record<string, unknown>;
  services?: Record<string, unknown>;
}

class FileBuilder {
  private readonly registry: TypeRegistry;
  private readonly kind: 'service' | 'process';
  private readonly ref: { name: string; id: string };
  private readonly local: Record<string, unknown> = {};
  private readonly localNotes = new Map<string, string>();
  private readonly localComments: string[] = [];
  private readonly system: Record<string, unknown> = {};
  private readonly systemNotes = new Map<string, string>();
  private readonly services: Record<string, { returns: Record<string, unknown> }> = {};
  private readonly serviceComments = new Map<string, string>();
  private readonly cases: DraftCase[] = [];
  private readonly names = new Set<string>();
  private counts = { skipped: 0, unreachedPaths: 0, gatewayAlone: 0 };
  private readonly emptyScripts: ReturnType<typeof emptyScriptsOf>;
  /** The first problem a probe met (for an object without a case that runs). */
  private problem?: string;
  /** What every probe starts from. */
  private probeDefaults!: ScenarioInputs;
  /** The data flow of the object (writer → reader links), for chain cases. */
  private flow!: DataFlow;
  private chainCounts = { chains: 0, commented: 0, notWritten: 0 };
  /**
   * The tw.local names a script reads that the object does not declare (its
   * variables read: hasSignature). Never given as inputs: on BAW reading one
   * stops the script, and the case shows it (fatal).
   */
  private readonly undeclared = new Set<string>();

  constructor(
    private readonly app: TwMockApp,
    private readonly candidate: Candidate,
    private readonly summary: ObjectSummary,
    private readonly options: ScaffoldOptions,
  ) {
    this.registry = app.registry;
    this.kind = candidate.model.kind === 'service' ? 'service' : 'process';
    this.ref = { name: candidate.model.name, id: candidate.model.id };
    this.emptyScripts = emptyScriptsOf(candidate.model);
    this.existing = options.existing?.({ kind: this.kind, name: candidate.model.name, id: candidate.model.id, ...(candidate.toolkit !== undefined ? { toolkit: candidate.toolkit } : {}) });
  }

  /** --add-missing: the file the object already has. */
  private readonly existing?: ExistingTestFile;

  build(): { file: ScaffoldFile; cases: number; problem?: string } {
    this.defaults();
    this.probeDefaults = {
      clock: SCAFFOLD_CLOCK,
      timeout: PROBE_TIMEOUT_MS,
      ...(Object.keys(this.local).length > 0 ? { local: plain(this.local) as Record<string, unknown> } : {}),
      ...(Object.keys(this.system).length > 0 ? { system: plain(this.system) as Record<string, unknown> } : {}),
      ...(Object.keys(this.services).length > 0 ? { services: plain(this.services) as Record<string, { returns: unknown }> } : {}),
    };
    if (this.existing) {
      // The file's own defaults win: the cases added are probed as they will run in it.
      const ex = this.existing.parsed.scenario.defaults ?? {};
      this.probeDefaults = {
        ...this.probeDefaults,
        ...(ex.epv ? { epv: ex.epv } : {}),
        ...(ex.env ? { env: ex.env } : {}),
        ...(ex.environment !== undefined ? { environment: ex.environment } : {}),
        ...(ex.clock !== undefined ? { clock: ex.clock } : {}),
        local: deepMerge((this.probeDefaults.local ?? {}) as Record<string, unknown>, ex.local),
        system: deepMerge((this.probeDefaults.system ?? {}) as Record<string, unknown>, ex.system),
        services: { ...(this.probeDefaults.services ?? {}), ...(ex.services ?? {}) },
      };
    }
    this.buildCases();
    if (this.existing) return this.buildAdditions(this.existing);
    const active = this.cases.filter((c) => !c.commented);
    // A test file needs a case that runs: an object without one gets no file (the plan says why).
    if (active.length === 0) return { file: undefined as unknown as ScaffoldFile, cases: 0, ...(this.problem !== undefined ? { problem: this.problem } : {}) };
    const content = this.render();
    // The file must read back as written (a scaffold bug otherwise).
    parseScenarioYaml(content, this.candidate.out);
    const file: ScaffoldFile = {
      file: this.candidate.out,
      ...(this.candidate.legacyOuts.length > 0 ? { legacyFiles: this.candidate.legacyOuts } : {}),
      kind: this.kind,
      name: this.ref.name,
      id: this.ref.id,
      ...(this.candidate.toolkit !== undefined ? { toolkit: this.candidate.toolkit } : {}),
      content,
      cases: active.length,
      commented: this.cases.filter((c) => c.commented && !c.note).length,
      needsValue: this.summary.needsValue.filter((n) => !this.undeclared.has(n.root)).length,
      ...this.counts,
      skips: active.filter((c) => c.skip !== undefined).map((c) => ({ name: c.name, reason: c.skip as string })),
      emptyScripts: this.emptyScripts.map((e) => e.holder),
      chains: this.chainCounts.chains,
      chainsCommented: this.chainCounts.commented,
      chainsNotWritten: this.chainCounts.notWritten,
      meta: this.metaOf(content, new Set(active.map((c) => c.name)), path.basename(this.candidate.out)),
      mode: 'new',
    };
    return { file, cases: active.length };
  }

  /** The sidecar of a file's text: each case named in `names` that has values scaffold made up (merged with `keep`, the entries the file had). */
  private metaOf(content: string, names: ReadonlySet<string>, testFile: string, keep: ReadonlyMap<string, ScaffoldMetaCase> = new Map()): string {
    const scenario = parseScenarioYaml(content, testFile).scenario;
    const entries = new Map(keep);
    for (const c of expandCases(scenario)) {
      if (!names.has(c.name) || (typeof c.skip === 'string' && c.skip !== '') || !hasMadeUpValues(c)) continue;
      const steps = stepsOf(c).flatMap((st) => {
        const [kind, ref] = Object.entries(st)[0] as [StepKind, TwMockRef];
        const node = resolveNode(this.candidate.model.nodes, ref);
        return node ? [{ kind, name: node.name, id: node.id }] : [];
      });
      entries.set(c.name, { inputs: inputsFingerprint(c), steps });
    }
    const order = expandCases(scenario).map((c) => c.name);
    return renderScaffoldMeta(testFile, [...entries].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)));
  }

  // --- --add-missing ---

  /** The cases the existing file lacks, appended to its text; its stale steps reported. */
  private buildAdditions(ex: ExistingTestFile): { file: ScaffoldFile; cases: number } {
    const model = this.candidate.model;
    const scenario = ex.parsed.scenario;
    const covered = new Set<string>();
    const names = new Set<string>(scenario.cases.map((c) => c.name));
    // Cases kept as comments ("# - name: …") count as there: the user chose to keep them so.
    for (const m of ex.text.matchAll(/^[ \t]*#[ \t]*-[ \t]*name:[ \t]*(.+?)[ \t]*$/gm)) {
      try {
        const v = parseYaml(m[1]);
        if (typeof v === 'string') names.add(v);
      } catch {
        names.add(m[1]);
      }
    }
    const stale: string[] = [];
    scenario.cases.forEach((c) => {
      const steps = stepsOf(c);
      const resolved = steps.map((st) => {
        const [kind, ref] = Object.entries(st)[0] as [StepKind, TwMockRef];
        return { kind, ref, node: resolveNode(model.nodes, ref) };
      });
      resolved.forEach((r, j) => {
        if (r.node) return;
        const shown = typeof r.ref === 'string' ? r.ref : (r.ref.name ?? r.ref.id ?? '?');
        const recorded = ex.meta.get(c.name)?.steps[j];
        const refId = typeof r.ref === 'object' ? r.ref.id : undefined;
        const byId = (refId !== undefined ? model.nodes.find((n) => n.id === refId) : undefined) ?? (recorded ? model.nodes.find((n) => n.id === recorded.id) : undefined);
        if (byId) stale.push(`case ${quote(c.name)} refers to a step that no longer exists (${quote(shown)}); its id ${byId.id} is now ${quote(byId.name || byId.id)}: renamed? write ${r.kind}: ${refText(byId.name || byId.id)}`);
        else {
          const close = closestNames(shown, model.nodes.filter((n) => n.name !== '').map((n) => ({ name: n.name, id: n.id })));
          stale.push(`case ${quote(c.name)} refers to a step that no longer exists (${quote(shown)}; renamed? see id${close.length > 0 ? `; closest names: ${close.map((x) => quote(x.name)).join(', ')}` : ''})`);
        }
      });
      const nodes = resolved.map((r) => r.node);
      if (nodes.some((n) => !n) || resolved.length === 0) return;
      const last = resolved[resolved.length - 1];
      if (resolved.length === 1 && last.kind !== 'gateway') covered.add(`step:${last.kind}:${last.node!.id}`);
      if (last.kind === 'gateway' && c.expect?.path !== undefined) covered.add(`gateway:${last.node!.id}:${typeof c.expect.path === 'string' ? c.expect.path : c.expect.path[c.expect.path.length - 1]}`);
      if (resolved.length > 1 && last.kind !== 'gateway') covered.add(`chain:${last.kind}:${last.node!.id}`);
      if (resolved.length === 1 && c.expect?.throws?.code !== undefined) covered.add(`throws:${last.node!.id}:${String(c.expect.throws.code)}`);
    });
    const missing = this.cases.filter((c) => c.key !== undefined && !c.note && c.name !== '' && !covered.has(c.key) && !names.has(c.name));
    const addedKeys = new Set(missing.map((c) => c.key));
    // A throws suggestion comes with its script's case, not on its own.
    const additions = missing.filter((c) => c.parentKey === undefined || addedKeys.has(c.parentKey));
    // What the cases need that the file's defaults lack goes into each case.
    const exDefaults = scenario.defaults ?? {};
    const extraLocal = missingLeaves(plain(this.local) as Record<string, unknown>, exDefaults.local ?? {});
    const extraSystem = missingLeaves(plain(this.system) as Record<string, unknown>, exDefaults.system ?? {});
    const extraServices = Object.fromEntries(Object.entries(plain(this.services) as Record<string, unknown>).filter(([k]) => !Object.hasOwn(exDefaults.services ?? {}, k)));
    const date = this.options.date === false ? '' : ` on ${this.options.date ?? new Date().toISOString().slice(0, 10)}`;
    const lines: string[] = [];
    let chainSection = ex.text.includes(CHAIN_SECTION);
    const used = new Set(names);
    for (const c of additions) {
      if (c.name !== '' && used.has(c.name)) {
        let n = 2;
        while (used.has(`${c.name} (${n})`)) n++;
        c.name = `${c.name} (${n})`;
      }
      used.add(c.name);
      if (!c.commented && Object.keys(extraLocal).length > 0) c.local = deepMerge(extraLocal, c.local ?? {});
      if (!c.commented && Object.keys(extraSystem).length > 0) c.system = extraSystem;
      if (!c.commented && Object.keys(extraServices).length > 0) c.services = extraServices;
      const above = c.above.filter((a) => a !== CHAIN_SECTION);
      if (c.chain && !chainSection) {
        lines.push(`  # ${CHAIN_SECTION}`);
        chainSection = true;
      }
      lines.push(`  # added by scaffold${date}`);
      for (const a of above) lines.push(`  # ${comment(a)}`);
      const body = this.caseLines(c);
      lines.push(...(c.commented ? body.map((l) => `  # ${l.slice(2)}`) : body));
    }
    // A file without twx: gets the line of the one export that holds its object (it was matched to this export so).
    const twx = ex.parsed.twx === undefined ? this.options.twxFor?.(ex.file) : undefined;
    const withTwx = twx !== undefined ? insertTwx(ex.text, twx, date) : ex.text;
    let twxAdded: string | undefined;
    if (twx !== undefined && withTwx !== ex.text) {
      try {
        if (parseScenarioYaml(withTwx, ex.file).twx === twx) twxAdded = twx;
      } catch {
        // Kept without the line: the file would not read back.
      }
    }
    const base = twxAdded !== undefined ? withTwx : ex.text;
    const appended = additions.length > 0 ? appendCases(base, lines) : { text: base };
    const what = (c: DraftCase): 'script' | 'gateway' | 'chain' | 'throws' => (c.chain ? 'chain' : c.key!.startsWith('gateway:') ? 'gateway' : c.key!.startsWith('throws:') ? 'throws' : 'script');
    const content = appended.text ?? base;
    let error = appended.error;
    if (error === undefined && additions.length > 0) {
      try {
        const again = parseScenarioYaml(content, ex.file);
        if (again.scenario.cases.length !== scenario.cases.length + additions.filter((c) => !c.commented).length) error = 'the cases did not read back as appended';
      } catch (err) {
        error = `the file would not read back (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`;
      }
    }
    const activeAdded = additions.filter((c) => !c.commented);
    const file: ScaffoldFile = {
      file: ex.file,
      kind: this.kind,
      name: this.ref.name,
      id: this.ref.id,
      ...(this.candidate.toolkit !== undefined ? { toolkit: this.candidate.toolkit } : {}),
      content: error === undefined ? content : base,
      cases: activeAdded.length,
      commented: additions.filter((c) => c.commented && c.name !== '').length,
      needsValue: 0,
      skipped: activeAdded.filter((c) => c.skip !== undefined).length,
      skips: activeAdded.filter((c) => c.skip !== undefined).map((c) => ({ name: c.name, reason: c.skip as string })),
      unreachedPaths: additions.filter((c) => c.commented && c.key?.startsWith('gateway:')).length,
      gatewayAlone: 0,
      emptyScripts: [],
      chains: activeAdded.filter((c) => c.chain).length,
      chainsCommented: additions.filter((c) => c.chain && c.commented).length,
      chainsNotWritten: this.chainCounts.notWritten,
      meta: error === undefined && additions.length > 0 ? this.metaOf(content, new Set(activeAdded.map((c) => c.name)), path.basename(ex.file), ex.meta) : '',
      mode: 'add',
      added: additions.map((c) => ({ name: c.name, commented: c.commented, what: what(c) })),
      stale,
      ...(error !== undefined ? { cannotAdd: error } : {}),
      ...(twxAdded !== undefined ? { twxAdded } : {}),
    };
    return { file, cases: Math.max(1, activeAdded.length) };
  }

  // --- defaults ---

  private defaults(): void {
    const s = this.summary;
    for (const v of s.inputs) {
      if (Object.hasOwn(this.local, v.name)) continue;
      if (v.hasDefault) {
        this.localComments.push(`${v.name}: default ${clip(comment(v.defaultValue ?? ''), 80)} (from the export; give a value here to override it)`);
        continue;
      }
      this.local[v.name] = placeholderOf(v.type, v.typeId, v.isList, this.registry);
      this.localNotes.set(v.name, `input (${typeLabel(v)})`);
    }
    const signed = hasSignature(this.candidate.model, this.candidate.file.issues);
    for (const n of s.needsValue) {
      if (!n.declared && signed) {
        if (!this.undeclared.has(n.root)) this.localComments.push(undeclaredNote(n.root, this.what));
        this.undeclared.add(n.root);
        continue;
      }
      const keys = n.path.split('.').slice(2);
      const base = n.declared ? placeholderOf(n.declared.type, n.declared.typeId, n.declared.isList, this.registry) : undefined;
      if (keys.length === 1) {
        if (!Object.hasOwn(this.local, n.root)) this.local[n.root] = base !== undefined && base !== null ? base : leafOf(n.hints);
        else if (this.local[n.root] === null) this.local[n.root] = leafOf(n.hints);
      } else {
        if (!Object.hasOwn(this.local, n.root) || !isPlainObject(this.local[n.root])) this.local[n.root] = isPlainObject(base) ? base : {};
        setPath(this.local, keys, leafOf(n.hints));
      }
      const what = n.declared ? `${n.declared.role === 'output' ? 'an output' : 'a private variable'} without a default` : 'not declared';
      const note = `needs a value: read by ${n.readBy.map((b) => quote(b)).join(', ')} before anything sets it (${what})`;
      const at = keys.length === 1 ? n.root : keys.join('.');
      this.localNotes.set(at, this.localNotes.has(at) ? `${this.localNotes.get(at)}; ${note}` : note);
    }
    for (const p of s.system) {
      const keys = p.split('.').slice(2);
      setPath(this.system, keys, '');
      this.systemNotes.set(
        keys.join('.'),
        keys[0] === 'process' && this.kind === 'service'
          ? `read by a script; tw.system.process is undefined in a service flow run on its own (as on BAW): given here as if a process called it`
          : `read by a script; tw-mock has no value for ${p} unless it is given here`,
      );
    }
    for (const svc of s.services) {
      const returns: Record<string, unknown> = {};
      const target = this.findService(svc.name);
      for (const r of svc.reads) {
        const keys = [...r];
        let leaf: unknown = '';
        if (keys[keys.length - 1] === 'listLength') {
          keys.pop();
          leaf = [];
        } else if (keys[keys.length - 1] === 'length' && keys.length > 1) {
          keys.pop();
        }
        if (keys.length === 0) continue;
        const output = target?.outputs.find((o) => o.name === keys[0]);
        if (output && keys.length === 1) leaf = placeholderOf(typeNameOfVar(this.registry, output), output.type?.id, output.isList, this.registry);
        setPath(returns, keys, leaf);
      }
      this.services[svc.name] = { returns };
      const outputs = target?.outputs.map((o) => `${o.name} (${typeLabel({ type: typeNameOfVar(this.registry, o), isList: o.isList })})`) ?? [];
      const read = svc.reads.length > 0 ? `; the scripts read ${svc.reads.map((r) => `result.${r.join('.')}`).join(', ')}` : '';
      this.serviceComments.set(svc.name, `${target ? `outputs in the export: ${outputs.length > 0 ? outputs.join(', ') : 'none'}` : 'not in the export'}${read}`);
    }
  }

  private findService(name: string): TwxService | undefined {
    const files = [this.app.twx, ...this.app.toolkits.map((k) => k.file)];
    for (const file of files) {
      for (const entry of file.archive.objects) {
        if (entry.kind !== 'service' || !entry.inArchive || entry.name !== name) continue;
        const model = file.readObjectNow(entry.id);
        if (model?.kind === 'service') return model;
      }
    }
    return undefined;
  }

  // --- cases ---

  private nodeRef(node: { name: string; id: string }): TwMockRef {
    if (node.name === '') return node.id;
    const same = this.candidate.model.nodes.filter((n) => n.name === node.name);
    return same.length === 1 ? node.name : { name: node.name, id: node.id };
  }

  private caseName(base: string, node?: { id: string }): string {
    let name = base;
    if (this.names.has(name) && node) name = `${base} [${node.id}]`;
    for (let n = 2; this.names.has(name); n++) name = `${base} (${n})`;
    this.names.add(name);
    return name;
  }

  private buildCases(): void {
    const byNode = new Map<string, AnalysedScript[]>();
    for (const s of this.summary.scripts) if (s.kind !== 'condition') byNode.set(s.node.id, [...(byNode.get(s.node.id) ?? []), s]);
    const gateways = new Map(this.summary.gateways.map((g) => [g.id, g]));
    const empty = new Set(this.emptyScripts.map((e) => e.holderId));
    for (const node of this.candidate.model.nodes) {
      // An empty script: nothing to test, a comment where its case would be.
      if (empty.has(node.id)) this.cases.push({ name: '', above: [`${node.name || node.id}: empty script, nothing to test`], notes: [], steps: [], commented: true, note: true });
      for (const s of byNode.get(node.id) ?? []) this.scriptCase(s);
      const g = gateways.get(node.id);
      if (g) this.gatewayCases(g);
    }
    this.chainCases();
  }

  private readsWrites(analyses: ReadonlyArray<AnalysedScript['analysis']>): string[] {
    const reads: string[] = [];
    const writes: string[] = [];
    const notes: string[] = [];
    for (const a of analyses) {
      for (const p of a.paths) {
        if (p.access !== 'write' && !reads.includes(p.path) && !writes.includes(p.path)) reads.push(p.access === 'dynamic' ? `${p.path}[…] (computed)` : p.path);
        if (p.written && p.namespace === 'local' && !writes.includes(p.path)) writes.push(p.path);
      }
      notes.push(...a.notes);
      for (const u of a.unmocked) notes.push(`uses what tw-mock does not mock: ${u.api} (line ${u.line})`);
      if (a.dynamicServices) notes.push('calls a service by a computed name: add its stub under defaults.services');
    }
    return [...(reads.length > 0 ? [`reads: ${clip(reads.join(', '), 400)}`] : []), ...(writes.length > 0 ? [`writes: ${clip(writes.join(', '), 400)}`] : []), ...[...new Set(notes)]];
  }

  private scriptCase(s: AnalysedScript): void {
    const kind = s.kind as 'script' | 'preAssignment' | 'postAssignment';
    const label = kind === 'script' ? s.node.name || s.node.id : `${s.node.name || s.node.id}: ${kind === 'preAssignment' ? 'pre' : 'post'}-assignment${this.kind === 'process' ? 's' : ''}`;
    const draft: DraftCase = { name: this.caseName(label, s.node), above: [], notes: this.readsWrites([s.analysis]), steps: [{ kind, ref: this.nodeRef(s.node) }], commented: false, key: `step:${kind}:${s.node.id}` };
    const vars = this.varsOf([s]);
    const found = this.search(draft, vars, undefined, (r) => r.status === 'passed');
    if (found.ok) {
      if (found.override) {
        draft.local = found.override;
        draft.localNote = 'scaffold chose these values: with the placeholders in defaults the script fails; replace them with values of your own';
      }
    } else if (this.stopsOnUndeclared(found.result, draft)) {
      // Not skipped: it stops on the undeclared name as on BAW, and the test says so.
    } else {
      const message = failureMessage(found.result);
      this.problem ??= message;
      const unmocked = notMocked(message) ?? s.analysis.unmocked[0]?.api;
      draft.skip = skipReason(message, s.analysis.unmocked[0]?.api);
      draft.notes.push(
        `with the placeholder inputs (and the other values scaffold tried) the script fails: ${clip(message, 200)}`,
        unmocked !== undefined
          ? 'the script uses what tw-mock does not mock: the case is skipped (it does not count as passed)'
          : 'adjust local (or the stubs) so that it runs, then remove skip to record a snapshot',
        `if this error is what the script should give, replace skip with: expect: { error: ${clip(message, 200)} }`,
      );
      this.counts.skipped++;
    }
    this.cases.push(draft);
    for (const code of s.analysis.errorCodes) this.throwsSuggestion(s, kind, code, vars);
    if (s.analysis.dynamicErrorCodes) this.cases.push({ name: '', above: [`${label} throws BPM errors with a computed code: add a case with expect: { throws: { code: … } } of your own.`], notes: [], steps: [], commented: true });
  }

  private throwsSuggestion(s: AnalysedScript, kind: 'script' | 'preAssignment' | 'postAssignment', code: string, vars: SearchVar[]): void {
    const name = this.caseName(`${s.node.name || s.node.id} throws ${code}`, s.node);
    const draft: DraftCase = { name, above: [], notes: [], steps: [{ kind, ref: this.nodeRef(s.node) }], expect: { throws: { code } }, commented: true, key: `throws:${s.node.id}:${code}`, parentKey: `step:${kind}:${s.node.id}` };
    const found = this.search(draft, vars, undefined, (r) => r.status === 'passed');
    if (found.ok) {
      if (found.override) draft.local = found.override;
      draft.above.push(`Suggestion: ${s.node.name || s.node.id} can throw ${code} (tw.system.throwError). Scaffold found inputs that throw it (checked); uncomment to keep the case.`);
    } else {
      draft.above.push(`Suggestion: ${s.node.name || s.node.id} can throw ${code} (tw.system.throwError). Set local so that it does, then uncomment.`);
      draft.local = {};
    }
    this.cases.push(draft);
  }

  private gatewayCases(g: GatewaySummary): void {
    const label = g.name || g.id;
    // A condition that does not compile fails every case of the gateway (seen in exports: an operator without its right side).
    try {
      (this.kind === 'service' ? this.app.service(this.ref) : this.app.process(this.ref)).gateway(this.nodeRef(g)).compile();
    } catch (err) {
      const message = err instanceof Error ? err.message.split('\n')[0] : String(err);
      this.problem ??= message;
      this.counts.unreachedPaths += g.flows.length;
      this.cases.push({ name: '', above: [`No cases for ${label}: a condition of its flows does not compile (${clip(message, 200)}). Fix it in Process Designer, then run scaffold again.`], notes: [], steps: [], commented: true });
      return;
    }
    const conditionless = g.flows.filter((f) => f.condition === undefined && !f.isDefault);
    const ordered = this.kind === 'service' ? [...g.flows.filter((f) => !f.isDefault)].sort((a, b) => (a.conditionOrder ?? Infinity) - (b.conditionOrder ?? Infinity)) : g.flows.filter((f) => !f.isDefault);
    for (const f of g.flows) {
      const target = f.targetName || f.targetId;
      if (f.condition === undefined && !f.isDefault) {
        this.cases.push({ name: '', above: [`No case for the flow from ${label} to ${quote(target)}: it has no condition and is not the default flow (BAW throws when the gateway reaches it).`], notes: [], steps: [], commented: true });
        continue;
      }
      if (f.isDefault && conditionless.length > 0) {
        this.cases.push({
          name: '',
          above: [`No case for the default flow from ${label} to ${quote(target)}: the flow to ${quote(conditionless[0].targetName || conditionless[0].targetId)} has no condition, so the gateway never gets to its default.`],
          notes: [],
          steps: [],
          commented: true,
        });
        continue;
      }
      const want = pathName(g, f);
      if (want === undefined) {
        this.cases.push({ name: '', above: [`No case for the flow from ${label} to ${quote(target)}: no name tells it apart from the gateway's other flows (name the flow or its target).`], notes: [], steps: [], commented: true });
        continue;
      }
      // The conditions to make true and false: service flows, the ones tested before it; BPDs, the ones before it in document order.
      const before = f.isDefault ? ordered : ordered.slice(0, ordered.indexOf(f));
      const wishes: Array<[string, boolean]> = [...before.filter((x) => x.condition !== undefined).map((x) => [x.condition as string, false] as [string, boolean]), ...(f.condition !== undefined ? [[f.condition, true] as [string, boolean]] : [])];
      const conditionNote = f.isDefault
        ? `default flow: taken when no condition holds (${clip(ordered.map((x) => comment(x.condition ?? '')).join('; '), 300)})`
        : `condition${f.name ? ` (flow ${quote(f.name)})` : ''}: ${clip(comment(f.condition ?? ''), 300)}`;
      const make = (gatewayAlone: boolean): DraftCase => ({
        name: '',
        above: [],
        notes: [conditionNote],
        steps: gatewayAlone ? [{ kind: 'gateway', ref: this.nodeRef(g) }] : [...this.stepsTo(g), { kind: 'gateway', ref: this.nodeRef(g) }],
        expect: { path: want },
        commented: false,
        key: `gateway:${g.id}:${want}`,
      });
      const conditionScripts = this.summary.scripts.filter((s) => s.kind === 'condition' && s.node.id === g.id);
      const direct = solveConditions(wishes, (p) => this.typeOfPath(p));
      let draft = make(false);
      const viaSteps = this.stepScripts(g);
      let found = this.search(draft, this.varsOf([...conditionScripts, ...viaSteps]), direct, (r) => r.status === 'passed');
      let alone = false;
      if (!found.ok && draft.steps.length > 1) {
        const single = make(true);
        const again = this.search(single, this.varsOf(conditionScripts), direct, (r) => r.status === 'passed');
        if (again.ok) {
          draft = single;
          found = again;
          alone = true;
        }
      }
      draft.name = this.caseName(`${label} → ${want}`, g);
      draft.notes.push(...this.readsWrites(conditionScripts.map((s) => s.analysis)).filter((l) => l.startsWith('reads:') || l.startsWith('not analysed')));
      if (found.ok) {
        if (found.override) {
          draft.local = found.override;
          draft.localNote = f.isDefault ? 'scaffold chose these values so that no condition holds (checked); replace them with values of your own' : 'scaffold chose these values so that the condition holds (checked); replace them with values of your own';
        }
        if (alone) {
          draft.notes.push(`with the scripts before it (${this.stepLabels(g)}), no input scaffold tried reaches ${quote(want)}: this case decides the gateway alone`);
          this.counts.gatewayAlone++;
        }
      } else if (this.stopsOnUndeclared(found.result, draft)) {
        // Not commented out: the condition stops on the undeclared name as on BAW.
      } else {
        draft.commented = true;
        this.problem ??= found.result.failures[0];
        const went = wentTo(found.result);
        draft.above.push(
          `Scaffold found no inputs that reach ${quote(want)}${went ? ` (with the values it tried, ${label} goes to ${quote(went)})` : ''}.`,
          f.isDefault ? 'Adjust local so that no condition holds, then uncomment this case.' : `Adjust local so that ${clip(comment(f.condition ?? ''), 300)} holds, then uncomment this case.`,
        );
        draft.local = draft.local ?? {};
        this.counts.unreachedPaths++;
      }
      this.cases.push(draft);
    }
  }

  /** The conditions to make true and false so that a gateway takes flow f: service flows, the ones tested before it; BPDs, the ones before it in document order. */
  private wishesFor(g: GatewaySummary, f: GatewayFlowSummary): Array<[string, boolean]> {
    const ordered = this.kind === 'service' ? [...g.flows.filter((x) => !x.isDefault)].sort((a, b) => (a.conditionOrder ?? Infinity) - (b.conditionOrder ?? Infinity)) : g.flows.filter((x) => !x.isDefault);
    const before = f.isDefault ? ordered : ordered.slice(0, ordered.indexOf(f));
    return [...before.filter((x) => x.condition !== undefined).map((x) => [x.condition as string, false] as [string, boolean]), ...(f.condition !== undefined ? [[f.condition, true] as [string, boolean]] : [])];
  }

  /** A step's label in a case name: the node, and which assignments. */
  private stepLabel(step: { kind: string; node: { name: string; id: string } }): string {
    const name = step.node.name || step.node.id;
    if (step.kind === 'preAssignment' || step.kind === 'postAssignment') return `${name}: ${step.kind === 'preAssignment' ? 'pre' : 'post'}-assignment${this.kind === 'process' ? 's' : ''}`;
    return name;
  }

  /**
   * The steps of a chain along a way (start → … → the reader's node): each
   * node's pre-assignment, script and post-assignment, each conditional
   * gateway (with the node the way goes on to), and at the reader's node
   * the steps up to the reader (a call: its input mappings). Calls, tasks and
   * other nodes on the way are not run (listed in a comment).
   */
  private chainSteps(way: readonly TwxNode[], reader: DataFlowStep): { steps: Array<{ kind: StepKind; node: { name: string; id: string }; next?: string }>; notRun: string[] } {
    const steps: Array<{ kind: StepKind; node: { name: string; id: string }; next?: string }> = [];
    const notRun: string[] = [];
    const gateways = new Map(this.summary.gateways.map((g) => [g.id, g]));
    way.forEach((node, i) => {
      const last = i === way.length - 1;
      const scripts = this.summary.scripts.filter((s) => s.kind !== 'condition' && s.node.id === node.id);
      const own = scripts.filter((s) => !last || STEP_ORDER[s.kind as StepKind] < STEP_ORDER[reader.kind] || s.kind === reader.kind);
      for (const s of own) steps.push({ kind: s.kind as StepKind, node: s.node });
      if (last && reader.kind === 'call') steps.push({ kind: 'call', node: reader.node });
      if (last) return;
      if (gateways.has(node.id)) steps.push({ kind: 'gateway', node: { name: node.name, id: node.id }, next: way[i + 1].id });
      else if (scripts.length === 0 && node.kind !== 'event' && node.kind !== 'gateway') notRun.push(`${quote(node.name || node.id)} (a ${node.kind}: not run)`);
    });
    return { steps, notRun };
  }

  /**
   * One chain case per step that reads what another step wrote (gateways
   * are left out: their gateway cases run the way to them): the steps on
   * the shortest way from the start through a writer to the reader, without
   * expect, so that its snapshot holds what the reader made of the writer's
   * value. A reader with several writers gets one chain: the way through the
   * most of them. At most maxChains per object (the readers of the most
   * paths, then the longest chains).
   */
  private chainCases(): void {
    const model = this.candidate.model;
    this.flow = dataFlow(model, { calleeOf: (n) => this.app.calleeOf(n.calledElement) });
    const byReader = new Map<string, { reader: DataFlowStep; links: DataFlowLink[] }>();
    for (const link of this.flow.links) {
      if (link.reader.kind === 'gateway') continue;
      const key = `${link.reader.kind}:${link.reader.node.id}`;
      const entry = byReader.get(key) ?? { reader: link.reader, links: [] };
      entry.links.push(link);
      byReader.set(key, entry);
    }
    type Chain = { reader: DataFlowStep; links: DataFlowLink[]; writers: DataFlowLink[]; way: TwxNode[]; steps: ReturnType<FileBuilder['chainSteps']>; paths: number; order: number };
    const chains: Chain[] = [];
    const order = new Map(this.flow.steps.map((st, i) => [`${st.kind}:${st.node.id}`, i] as const));
    for (const { reader, links } of byReader.values()) {
      let best: Chain | undefined;
      for (const link of links) {
        const way = chainWay(model, link.writer, reader);
        if (!way) continue;
        const steps = this.chainSteps(way, reader);
        const writers = links.filter((l) => steps.steps.some((x) => sameStep(x, l.writer)));
        if (!writers.includes(link)) continue;
        const candidate: Chain = { reader, links, writers, way, steps, paths: new Set(links.flatMap((l) => l.paths)).size, order: order.get(`${reader.kind}:${reader.node.id}`) ?? 0 };
        if (!best || writers.length > best.writers.length || (writers.length === best.writers.length && steps.steps.length < best.steps.steps.length)) best = candidate;
      }
      if (best) chains.push(best);
    }
    const max = Math.max(0, this.options.maxChains ?? DEFAULT_MAX_CHAINS);
    const chosen = new Set([...chains].sort((a, b) => b.paths - a.paths || b.steps.steps.length - a.steps.steps.length || a.order - b.order).slice(0, max));
    this.chainCounts.notWritten = chains.length - chosen.size;
    let first = true;
    for (const chain of chains.filter((c) => chosen.has(c)).sort((a, b) => a.order - b.order)) {
      const draft = this.chainCase(chain);
      if (first) {
        draft.above.unshift(CHAIN_SECTION);
        first = false;
      }
      this.cases.push(draft);
    }
    if (this.chainCounts.notWritten > 0) {
      this.cases.push({
        name: '',
        above: [`${this.chainCounts.notWritten} chain${this.chainCounts.notWritten === 1 ? '' : 's'} not written (more than ${max} in this ${this.kind}); raise with --max-chains.`],
        notes: [],
        steps: [],
        commented: true,
        note: true,
      });
    }
  }

  private chainCase(chain: { reader: DataFlowStep; links: DataFlowLink[]; writers: DataFlowLink[]; steps: ReturnType<FileBuilder['chainSteps']> }): DraftCase {
    const { reader, links, writers } = chain;
    const label = `chain: ${writers.map((l) => this.stepLabel(l.writer)).join(', ')} → ${this.stepLabel(reader)}${reader.kind === 'call' ? ' (inputs)' : ''}`;
    const steps = chain.steps.steps;
    const draft: DraftCase = {
      name: this.caseName(label, reader.node),
      above: [],
      notes: [],
      steps: steps.map((x) => ({ kind: x.kind, ref: this.nodeRef(x.node) })),
      commented: false,
      key: `chain:${reader.kind}:${reader.node.id}`,
      chain: true,
    };
    for (const l of writers) {
      const passed = reader.kind === 'call' ? (reader.inputs ?? []).filter((i) => i.reads.some((r) => l.paths.some((p) => p === r || r.startsWith(`${p}.`) || p.startsWith(`${r}.`)))).map((i) => i.name) : [];
      draft.notes.push(`${quote(this.stepLabel(l.writer))} writes ${l.paths.join(', ')}; ${quote(this.stepLabel(reader))} ${reader.kind === 'call' ? `passes ${l.paths.length > 1 ? 'them' : 'it'} on${passed.length > 0 ? ` (input${passed.length > 1 ? 's' : ''} ${passed.map((n) => quote(n)).join(', ')})` : ''}` : `reads ${l.paths.length > 1 ? 'them' : 'it'}`}`);
    }
    const others = links.filter((l) => !writers.includes(l));
    if (others.length > 0) draft.notes.push(`also written by ${others.map((l) => quote(this.stepLabel(l.writer))).join(', ')} on another way (not in this chain)`);
    draft.notes.push('steps: the shortest way from the start through the writer to the reader; no expect: the snapshot holds what the reader made of it');
    draft.notes.push('compares the shape of the result (types, missing fields, nulls); write snapshot: values to compare exact values');
    if (chain.steps.notRun.length > 0) draft.notes.push(`on the way, not run here: ${clip(chain.steps.notRun.join(', '), 300)}`);
    // The gateways on the way must take it: their conditions are what the search solves.
    const gateways = new Map(this.summary.gateways.map((g) => [g.id, g]));
    const wishes: Array<[string, boolean]> = [];
    const conditionScripts: AnalysedScript[] = [];
    for (const st of steps) {
      if (st.kind !== 'gateway') continue;
      const g = gateways.get(st.node.id) as GatewaySummary;
      const f = g.flows.find((x) => x.targetId === st.next);
      if (!f || (f.condition === undefined && !f.isDefault)) {
        draft.commented = true;
        draft.above.push(`No inputs can take the way of ${quote(draft.name)}: the flow from ${g.name || g.id} to ${quote(f?.targetName || st.next || '?')} has no condition and is not the default flow.`);
        this.chainCounts.commented++;
        return draft;
      }
      wishes.push(...this.wishesFor(g, f));
      conditionScripts.push(...this.summary.scripts.filter((x) => x.kind === 'condition' && x.node.id === g.id));
    }
    const stepScripts = steps.flatMap((x) => this.summary.scripts.filter((sc) => sc.kind === x.kind && sc.node.id === x.node.id));
    const followsWay = (r: CaseResult) =>
      r.status === 'passed' &&
      steps.every((x) => x.kind !== 'gateway' || r.ran.some((ran) => ran.kind === 'gateway' && ran.node.id === x.node.id && ran.flow?.targetId === x.next));
    const direct = wishes.length > 0 ? solveConditions(wishes, (p) => this.typeOfPath(p)) : undefined;
    const found = this.search(draft, this.varsOf([...stepScripts, ...conditionScripts]), direct, followsWay);
    if (found.ok) {
      if (found.override) {
        draft.local = found.override;
        draft.localNote = 'scaffold chose these values so that the chain takes this way (checked); replace them with values of your own';
      }
      this.chainCounts.chains++;
    } else if (this.stopsOnUndeclared(found.result, draft)) {
      this.chainCounts.chains++;
    } else {
      draft.commented = true;
      const went = found.result.ran.find((ran) => ran.kind === 'gateway' && steps.some((x) => x.kind === 'gateway' && x.node.id === ran.node.id && ran.flow && ran.flow.targetId !== x.next));
      const reason = found.result.status !== 'passed' ? `the chain fails: ${clip(failureMessage(found.result), 200)}` : went ? `with the values it tried, ${went.node.name || went.node.id} goes to ${quote(went.flow?.targetName || went.flow?.name || '?')}` : 'no values it tried take this way';
      draft.above.push(`Scaffold found no inputs for ${quote(draft.name)} (${reason}). Adjust local so that it runs and takes this way, then uncomment it.`);
      draft.local = draft.local ?? {};
      this.chainCounts.commented++;
    }
    return draft;
  }

  private pathTo(g: { id: string }): TwxNode[] {
    return wayTo(this.candidate.model, g.id);
  }

  /** The scripts on the way, in order: each node's pre-assignment, script and post-assignment. */
  private stepScripts(g: { id: string }): AnalysedScript[] {
    const out: AnalysedScript[] = [];
    for (const node of this.pathTo(g)) for (const s of this.summary.scripts) if (s.kind !== 'condition' && s.node.id === node.id) out.push(s);
    return out;
  }

  private stepsTo(g: { id: string }): Array<{ kind: StepKind; ref: TwMockRef }> {
    return this.stepScripts(g).map((s) => ({ kind: s.kind as StepKind, ref: this.nodeRef(s.node) }));
  }

  private stepLabels(g: { id: string }): string {
    return [...new Set(this.stepScripts(g).map((s) => quote(s.node.name || s.node.id)))].join(', ');
  }

  /** What the way to a gateway passes without running it (calls, tasks, other gateways). */
  private skippedOnTheWay(g: { id: string }): string[] {
    const ran = new Set(this.stepScripts(g).map((s) => s.node.id));
    return this.pathTo(g)
      .filter((n) => n.kind !== 'event' && !ran.has(n.id))
      .map((n) => `${quote(n.name || n.id)} (${n.kind === 'gateway' ? 'a gateway: not decided' : `a ${n.kind}: not run`})`);
  }

  private typeOfPath(p: string): string | undefined {
    const keys = p.split('.').slice(2);
    let v: unknown = this.local;
    for (const k of keys) v = isPlainObject(v) ? v[k] : undefined;
    v = v instanceof Shown ? v.value : v;
    if (Array.isArray(v)) return 'list';
    if (typeof v === 'number') return 'number';
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'string') return v === SCAFFOLD_CLOCK ? 'date' : 'string';
    if (isPlainObject(v)) return 'object';
    const declared = [...this.summary.inputs, ...this.summary.outputs, ...this.summary.variables].find((x) => x.name === keys[0]);
    if (declared && keys.length === 1) return declared.isList ? 'list' : (TYPE_KIND[declared.type ?? ''] ?? (declared.typeId ? 'object' : undefined));
    const hints = this.summary.scripts.flatMap((s) => s.analysis.paths.filter((x) => x.path === p).flatMap((x) => x.hints));
    return hints.includes('list') ? 'list' : hints.includes('number') ? 'number' : hints.includes('string') ? 'string' : hints.includes('boolean') ? 'boolean' : undefined;
  }

  /** The tw.local paths a search varies: what the scripts read (inputs and paths without a value first). */
  private varsOf(scripts: readonly AnalysedScript[]): SearchVar[] {
    // Each path once (at most 12), with the literals every script compares it with.
    const literals = new Map<string, Array<string | number | boolean | null>>();
    for (const s of scripts) {
      for (const p of s.analysis.paths) {
        if (p.namespace !== 'local' || p.access !== 'read') continue;
        if (!literals.has(p.path)) {
          if (literals.size >= 12) continue;
          literals.set(p.path, []);
        }
        const list = literals.get(p.path) as Array<string | number | boolean | null>;
        for (const l of p.literals) if (!list.includes(l)) list.push(l);
      }
    }
    return [...literals].map(([p, l]) => ({ path: p, candidates: candidatesFor(this.typeOfPath(p), l) }));
  }

  /** Runs one case on the export (as the test will), with the probe defaults. */
  /** True (and a note on the case) when the case stops on a name the object does not declare: it runs, and fails as on BAW. */
  private stopsOnUndeclared(result: CaseResult, draft: DraftCase): boolean {
    const name = undeclaredNameOf(result);
    if (name === undefined || !this.undeclared.has(name)) return false;
    draft.notes.push(`stops on BAW: tw.local.${name} is read but not declared in ${this.what} (UndeclaredVariableRuntimeException); fix the name in Process Designer, or declare it`);
    return true;
  }

  /** "service \"Name\"" or "process \"Name\"". */
  private get what(): string {
    return `${this.kind} ${quote(this.ref.name)}`;
  }

  private probe(draft: DraftCase, local?: Record<string, unknown>): CaseResult {
    const c: ScenarioCase = { name: draft.name || 'probe', steps: draft.steps.map((s) => ({ [s.kind]: s.ref }) as ScenarioStep) };
    const caseLocal = local ?? (draft.local ? (plain(draft.local) as Record<string, unknown>) : undefined);
    if (caseLocal) c.local = caseLocal;
    if (draft.expect) c.expect = draft.expect;
    const scenario: Scenario = { [this.kind]: this.ref, defaults: this.probeDefaults, cases: [c] };
    return runScenario(this.app, scenario).cases[0];
  }

  /**
   * Inputs for which the case passes: the placeholders; the values solved
   * from the conditions; then one variable at a time over a few values. The
   * first that passes wins (in that order: deterministic).
   */
  private search(draft: DraftCase, allVars: readonly SearchVar[], allDirect: Record<string, unknown> | undefined, accept: (r: CaseResult) => boolean): { ok: boolean; override?: Record<string, unknown>; result: CaseResult } {
    // An undeclared name is never given: the case is to stop on it, as the script does on BAW.
    const vars = allVars.filter((v) => !this.undeclared.has(v.path.split('.')[2] ?? ''));
    const direct = allDirect && Object.fromEntries(Object.entries(allDirect).filter(([k]) => !this.undeclared.has(k)));
    let result = this.probe(draft, {});
    if (accept(result)) return { ok: true, result };
    if (result.status === 'error') return { ok: false, result };
    let budget = PROBE_BUDGET;
    const tryOverride = (override: Record<string, unknown>) => {
      budget--;
      const r = this.probe(draft, override);
      result = r;
      return accept(r);
    };
    const bases: Array<Record<string, unknown>> = [];
    if (direct && Object.keys(direct).length > 0) {
      if (tryOverride(direct)) return { ok: true, ...this.minimal(draft, direct, accept, result) };
      bases.push(direct);
    }
    bases.push({});
    for (const base of bases) {
      for (const v of vars) {
        for (const value of v.candidates) {
          if (budget <= 0) return { ok: false, result };
          const override = deepMerge(base, {});
          setPath(override, v.path.split('.').slice(2), value, false);
          if (tryOverride(override)) return { ok: true, ...this.minimal(draft, override, accept, result) };
        }
      }
    }
    return { ok: false, result };
  }

  /** The override without the values it does not need (each left out in turn, in order, while the case still passes). */
  private minimal(draft: DraftCase, override: Record<string, unknown>, accept: (r: CaseResult) => boolean, result: CaseResult): { override?: Record<string, unknown>; result: CaseResult } {
    let current = override;
    for (const leaf of leavesOf(current)) {
      const without = withoutLeaf(current, leaf);
      const r = this.probe(draft, without);
      if (accept(r)) {
        current = without;
        result = r;
      }
    }
    return Object.keys(current).length > 0 ? { override: current, result } : { result };
  }

  // --- render ---

  private render(): string {
    const lines: string[] = [];
    const s = this.summary;
    const what = `${this.kind} ${quote(this.ref.name)}${this.candidate.toolkit !== undefined ? ` of toolkit ${this.candidate.toolkit}` : ''}`;
    const date = this.options.date === false ? '' : ` on ${this.options.date ?? new Date().toISOString().slice(0, 10)}`;
    lines.push(`# tw-mock tests for ${what}, scaffolded from ${this.options.source ?? 'the export'}${date}.`);
    lines.push('# Fill in values and expectations; the first `tw-mock test` records each case without `expect` as a snapshot.');
    lines.push(`# ${PLACEHOLDER_NOTE}`);
    if (s.needsValue.some((n) => !this.undeclared.has(n.root))) lines.push('# Values marked "needs a value" are read by a script before anything sets them: give them values that make sense.');
    const twx = this.options.twxFor?.(this.candidate.out);
    if (twx !== undefined) lines.push(`twx: ${scalar(twx)}`);
    lines.push(`${this.kind}:`, `  name: ${scalar(this.ref.name)}`, `  id: ${scalar(this.ref.id)}`);
    lines.push('defaults:', `  clock: ${SCAFFOLD_CLOCK}  # the time scripts see (new Date())`);
    if (s.envs.length > 0) lines.push('  # environment: test  # which environment values tw.env holds (development, test, staging, production); default: each variable\'s default value');
    for (const p of [...s.epvs, ...s.envs]) lines.push(`  # uses ${p} — value comes from the export; override here if needed`);
    if (Object.keys(this.system).length > 0) lines.push('  system:', ...block(this.system, 4, this.systemNotes));
    if (Object.keys(this.services).length > 0) {
      lines.push('  services:');
      for (const [name, stub] of Object.entries(this.services)) {
        lines.push(`    ${scalar(name)}:`, `      # ${comment(this.serviceComments.get(name) ?? '')}`);
        if (Object.keys(stub.returns).length === 0) lines.push('      returns: {}');
        else lines.push('      returns:', ...block(stub.returns, 8));
      }
    }
    if (Object.keys(this.local).length > 0 || this.localComments.length > 0) {
      lines.push('  local:');
      lines.push(...block(this.local, 4, this.localNotes));
      for (const c of this.localComments) lines.push(`    # ${comment(c)}`);
    }
    lines.push('cases:');
    const active = this.cases.filter((c) => !c.commented);
    if (active.length === 0) lines.push('  []  # no case runs as written: see the comments below');
    for (const c of this.cases) {
      const body = c.name === '' ? [] : this.caseLines(c);
      for (const a of c.above) lines.push(`  # ${comment(a)}`);
      lines.push(...(c.commented ? body.map((l) => `  # ${l.slice(2)}`) : body));
    }
    return `${lines.join('\n')}\n`;
  }

  private caseLines(c: DraftCase): string[] {
    const lines = [`  - name: ${scalar(c.name)}`];
    for (const n of c.notes) lines.push(`    # ${comment(n)}`);
    if (c.skip !== undefined) lines.push(`    skip: ${scalar(c.skip)}`);
    const gateway = c.steps.find((s) => s.kind === 'gateway');
    if (gateway && c.steps.length > 1 && !c.chain) {
      const gw = this.summary.gateways.find((g) => g.name === (typeof gateway.ref === 'string' ? gateway.ref : gateway.ref.name) || g.id === (typeof gateway.ref === 'string' ? gateway.ref : gateway.ref.id));
      const skipped = gw ? this.skippedOnTheWay(gw) : [];
      lines.push('    # steps: the scripts on the shortest way from the start to the gateway');
      if (skipped.length > 0) lines.push(`    # on the way, not run here: ${clip(skipped.join(', '), 300)}`);
    }
    if (c.local !== undefined) {
      if (c.localNote) lines.push(`    # ${comment(c.localNote)}`);
      lines.push(...(Object.keys(c.local).length === 0 ? ['    local: {}'] : ['    local:', ...block(c.local, 6)]));
    }
    if (c.system !== undefined) lines.push('    system:', ...block(c.system, 6));
    if (c.services !== undefined) {
      lines.push('    services:');
      for (const [name, stub] of Object.entries(c.services)) lines.push(`      ${scalar(name)}:`, ...block(stub as Record<string, unknown>, 8));
    }
    if (c.steps.length === 1) lines.push(`    ${c.steps[0].kind}: ${refText(c.steps[0].ref)}`);
    else lines.push('    steps:', ...c.steps.map((s) => `      - ${s.kind}: ${refText(s.ref)}`));
    if (c.expect) {
      lines.push('    expect:');
      if (c.expect.path !== undefined) lines.push(`      path: ${scalar(c.expect.path)}`);
      if (c.expect.error !== undefined) lines.push(`      error: ${scalar(c.expect.error)}`);
      if (c.expect.throws !== undefined) lines.push(`      throws: { code: ${flowScalar(c.expect.throws.code)} }`);
    }
    return lines;
  }
}

const TYPE_KIND: Readonly<Record<string, string>> = { String: 'string', Integer: 'number', Decimal: 'number', Boolean: 'boolean', Date: 'date' };

function typeNameOfVar(registry: TypeRegistry, v: { type?: { id: string } }): string | undefined {
  return v.type ? typeName(registry, v.type.id) : undefined;
}

function typeLabel(v: Pick<VariableSummary, 'type' | 'isList'>): string {
  const t = v.type ?? 'type unknown';
  return v.isList ? `list of ${t}` : t;
}

/** The name `path` expects for a flow: its target's name when no other flow of the gateway shares it, else the flow's own name when unique. */
function pathName(g: GatewaySummary, f: GatewayFlowSummary): string | undefined {
  const others = g.flows.filter((x) => x !== f);
  if (f.targetName !== '' && !others.some((x) => x.targetName === f.targetName || x.name === f.targetName)) return f.targetName;
  if (f.name !== '' && !others.some((x) => x.name === f.name || x.targetName === f.name)) return f.name;
  return undefined;
}

function wentTo(r: CaseResult): string | undefined {
  const last = [...r.ran].reverse().find((x) => x.kind === 'gateway' && x.flow);
  return last?.flow ? last.flow.targetName || last.flow.name : undefined;
}

/** The skip reason of a script case that fails on every value tried: what is not mocked (from the message, else the analysis), else the first error. */
export function skipReason(message: string, unmockedApi?: string): string {
  const unmocked = notMocked(message) ?? unmockedApi;
  return unmocked !== undefined ? `uses ${clip(unmocked, 120)}, not mocked in v1` : `fails with every value scaffold tried: ${clip(message, 200)}; fill in local`;
}

/** What a "… is not mocked" message names (tw.system.user, XML (E4X), TWList.listAddSelected), else undefined. */
function notMocked(message: string): string | undefined {
  const m = /(?:^|: )([^:]+?) is not mocked\b/.exec(message);
  return m ? m[1] : undefined;
}

/** The message a failing case gives: the script's own message where there is one. */
function failureMessage(r: CaseResult): string {
  const text = r.scriptError?.message ?? r.failures[0] ?? 'the case failed';
  return text.split('\n')[0];
}

// --- Search and solving ---------------------------------------------------------------

/** The comment scaffold writes for a name a script reads that the object does not declare. */
export function undeclaredNote(name: string, what: string): string {
  return `tw.local.${name} is read here but not declared in ${what}: on BAW this stops the script (UndeclaredVariableRuntimeException)`;
}

/** The name a case stopped on with UndeclaredVariableRuntimeException, or undefined. */
function undeclaredNameOf(result: CaseResult): string | undefined {
  if (result.fatal?.bawClass !== BAW_ERRORS.undeclared) return undefined;
  return /parameter (\S+) found in/.exec(result.fatal.message)?.[1];
}

interface SearchVar {
  /** e.g. "tw.local.amount". */
  path: string;
  candidates: unknown[];
}

/** A few values for a variable: from the literals it is compared with, then by its type. */
function candidatesFor(type: string | undefined, literals: ReadonlyArray<string | number | boolean | null>): unknown[] {
  const out: unknown[] = [];
  const add = (v: unknown) => {
    if (!out.some((x) => JSON.stringify(x) === JSON.stringify(v))) out.push(v);
  };
  for (const l of literals) {
    if (typeof l === 'number') [l + 1, l - 1, l, l * 10].forEach(add);
    else if (typeof l === 'string') [l, l === '' ? 'x' : ''].forEach(add);
    else if (typeof l === 'boolean') [l, !l].forEach(add);
  }
  if (type === 'number' || type === undefined) [1, 10, 100, 1000, 10000, -1, 0].forEach(add);
  if (type === 'boolean' || type === undefined) [true, false].forEach(add);
  if (type === 'string' || type === undefined) ['x', ''].forEach(add);
  if (type === 'list') [[''], []].forEach(add);
  if (type === undefined) add(null);
  return out;
}

type AnyNode = Node & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- ESTree nodes, read by their shape

/** Values that make each condition hold (true) or not (false), for the simple forms: comparisons with a literal, tests of a variable, !, && and ||. */
function solveConditions(wishes: ReadonlyArray<[string, boolean]>, typeOf: (path: string) => string | undefined): Record<string, unknown> | undefined {
  const values = new Map<string, unknown>();
  for (const [text, want] of wishes) {
    let node: AnyNode;
    try {
      node = parseExpressionAt(text, 0, { ecmaVersion: 5 }) as AnyNode;
    } catch {
      continue;
    }
    solve(node, want, typeOf, values);
  }
  if (values.size === 0) return undefined;
  const out: Record<string, unknown> = {};
  for (const [p, v] of values) setPath(out, p.split('.').slice(2), v, false);
  return out;
}

/** A tw.local path a node stands for ("tw.local.a.b"); `length` names .length / .listLength at its end. */
function localPath(node: AnyNode): { path: string; length?: 'length' | 'listLength' } | undefined {
  const names: string[] = [];
  let at = node;
  while (at.type === 'MemberExpression' && !at.computed) {
    names.unshift(at.property.name as string);
    at = at.object;
  }
  if (at.type !== 'Identifier' || at.name !== 'tw' || names[0] !== 'local' || names.length < 2) return undefined;
  const last = names[names.length - 1];
  if (names.length > 2 && (last === 'length' || last === 'listLength')) return { path: ['tw', ...names.slice(0, -1)].join('.'), length: last };
  return { path: ['tw', ...names].join('.') };
}

function literalOf(node: AnyNode): { ok: boolean; value?: unknown } {
  if (node.type === 'Literal') return { ok: true, value: node.value };
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument.type === 'Literal' && typeof node.argument.value === 'number') return { ok: true, value: -node.argument.value };
  if (node.type === 'Identifier' && node.name === 'undefined') return { ok: true, value: null };
  return { ok: false };
}

function truthy(type: string | undefined): unknown {
  return type === 'number' ? 1 : type === 'string' ? 'x' : type === 'list' ? [''] : type === 'object' ? {} : type === 'date' ? SCAFFOLD_CLOCK : true;
}

function falsy(type: string | undefined): unknown {
  return type === 'number' ? 0 : type === 'string' ? '' : type === 'boolean' ? false : null;
}

const FLIP: Readonly<Record<string, string>> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '==': '==', '!=': '!=', '===': '===', '!==': '!==' };

function solve(node: AnyNode, want: boolean, typeOf: (path: string) => string | undefined, out: Map<string, unknown>): void {
  if (node.type === 'LogicalExpression') {
    const both = (node.operator === '&&') === want;
    if (both) {
      solve(node.left, want, typeOf, out);
      solve(node.right, want, typeOf, out);
    } else {
      solve(node.left, want, typeOf, out);
    }
    return;
  }
  if (node.type === 'UnaryExpression' && node.operator === '!') return solve(node.argument, !want, typeOf, out);
  const p = localPath(node);
  if (p && !p.length) {
    out.set(p.path, want ? truthy(typeOf(p.path)) : falsy(typeOf(p.path)));
    return;
  }
  if (node.type !== 'BinaryExpression' || !FLIP[node.operator]) return;
  let op = node.operator as string;
  let left = localPath(node.left);
  let lit = literalOf(node.right);
  if (!left || !lit.ok) {
    left = localPath(node.right);
    lit = literalOf(node.left);
    op = FLIP[op];
  }
  if (!left || !lit.ok) return;
  const value = valueFor(op, lit.value, want, left.length ? 'number' : typeOf(left.path));
  if (value === NONE) return;
  if (left.length === 'listLength') out.set(left.path, Array.from({ length: Math.max(0, Math.floor(value as number)) }, () => ''));
  else if (left.length === 'length') out.set(left.path, 'x'.repeat(Math.max(0, Math.floor(value as number))));
  else out.set(left.path, value);
}

const NONE = Symbol('none');

/** A value v with `v <op> literal` equal to `want`. */
function valueFor(op: string, literal: unknown, want: boolean, type: string | undefined): unknown {
  const negate: Readonly<Record<string, string>> = { '<': '>=', '>=': '<', '>': '<=', '<=': '>', '==': '!=', '!=': '==', '===': '!==', '!==': '===' };
  const o = want ? op : negate[op];
  if (o === '==' || o === '===') return literal ?? null;
  if (o === '!=' || o === '!==') {
    if (literal === null || literal === undefined) return truthy(type);
    if (typeof literal === 'number') return literal + 1;
    if (typeof literal === 'boolean') return !literal;
    if (typeof literal === 'string') return literal === '' ? 'x' : '';
    return NONE;
  }
  if (typeof literal !== 'number') return NONE;
  if (o === '<') return literal - 1;
  if (o === '<=') return literal;
  if (o === '>') return literal + 1;
  if (o === '>=') return literal;
  return NONE;
}

/** A node by a reference as a test file gives it (as the runner finds it: name, else id; { name, id }), without warnings; undefined when none. */
function resolveNode(nodes: readonly TwxNode[], ref: TwMockRef): TwxNode | undefined {
  try {
    return findByIdentity(nodes, ref, 'Node').item;
  } catch {
    return undefined;
  }
}

/** The leaves of `plan` that `existing` does not have (by key path). */
function missingLeaves(plan: Record<string, unknown>, existing: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(plan)) {
    if (!Object.hasOwn(existing, k)) out[k] = v;
    else if (isPlainObject(v) && isPlainObject(existing[k])) {
      const inner = missingLeaves(v, existing[k] as Record<string, unknown>);
      if (Object.keys(inner).length > 0) out[k] = inner;
    }
  }
  return out;
}

/**
 * The text with case lines (written for "  - name:" items) appended at its
 * end, at the indentation of the file's own cases. Only when `cases` is the
 * last key of the file and a block list (or the empty "cases: []" scaffold
 * writes for none): nothing before it changes.
 */
/**
 * The text with a twx: line (and a comment) before its top-level service:
 * or process: key; unchanged when the file has no such key or has twx:.
 */
export function insertTwx(text: string, twx: string, date = ''): string {
  if (/^twx[ \t]*:/m.test(text)) return text;
  const at = text.search(/^(service|process)[ \t]*:/m);
  if (at < 0) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = [`# twx: added by scaffold --add-missing${date}: the export this file runs on, so a second export in the folder does not leave it without one.`, `twx: ${scalar(twx)}`];
  return `${text.slice(0, at)}${lines.join(eol)}${eol}${text.slice(at)}`;
}

export function appendCases(text: string, caseLines: readonly string[]): { text?: string; error?: string } {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, keepSourceTokens: false });
  if (doc.errors.length > 0 || !isMap(doc.contents)) return { error: 'the file does not read as a map' };
  const pairs = doc.contents.items;
  const last = pairs[pairs.length - 1];
  if (!last || !isScalar(last.key) || last.key.value !== 'cases') return { error: 'cases is not the last key of the file: add the cases by hand (--dry-run lists them)' };
  const seq = last.value;
  const body = text.endsWith('\n') ? text : `${text}\n`;
  if (isSeq(seq) && seq.flow) {
    if (seq.items.length > 0) return { error: 'cases is written as a [ … ] list: add the cases by hand (--dry-run lists them)' };
    const replaced = body.replace(/^cases:[ \t]*\[[ \t]*\][^\n]*$/m, 'cases:');
    if (replaced === body) return { error: 'cases: [] could not be found as one line' };
    return { text: `${replaced}${caseLines.join('\n')}\n` };
  }
  if (!isSeq(seq)) return { error: 'cases is not a list' };
  let indent = 2;
  const first = seq.items[0] as { range?: [number, number, number] } | undefined;
  if (first?.range) {
    const { line } = lineCounter.linePos(first.range[0]);
    const lineText = body.split('\n')[line - 1] ?? '';
    const dash = lineText.search(/-(\s|$)/);
    if (dash >= 0) indent = dash;
  }
  const shift = (l: string) => (indent >= 2 ? `${' '.repeat(indent - 2)}${l}` : l.slice(2 - indent));
  return { text: `${body}${caseLines.map(shift).join('\n')}\n` };
}

// --- Writing ------------------------------------------------------------------------------

export interface WriteScaffoldOptions {
  /** Overwrite files that exist. */
  force?: boolean;
  /** Write nothing; say what would be written. */
  dryRun?: boolean;
}

export interface WriteScaffoldResult {
  /** Written (or, with dryRun, to be written), relative to the folder. */
  written: string[];
  /** Overwritten with force (included in written). */
  overwritten: string[];
  /** Left as they are: they exist and force was not given. */
  kept: string[];
  /** Files an earlier scaffold named otherwise (plan file → that file): used in place of the kebab-case name, never renamed. */
  legacy: Record<string, string>;
  /** --add-missing: files cases were appended to (or, with dryRun, would be). */
  appended: string[];
}

/** <folder of the test>/__snapshots__/<name without .tw.yaml>.scaffold.yaml, relative as the test file is. */
export function scaffoldMetaFileOf(testFile: string): string {
  const dir = path.posix.dirname(testFile.split(path.sep).join('/'));
  const base = path.posix.basename(testFile.split(path.sep).join('/')).replace(/\.tw\.ya?ml$/i, '');
  return `${dir === '.' ? '' : `${dir}/`}__snapshots__/${base}.scaffold.yaml`;
}

/**
 * Writes the plan's files inside `dir`, each with its scaffold sidecar; a
 * file that exists is kept unless force (never through a symbolic link). A
 * file of mode add (--add-missing) is written with its cases appended.
 */
export function writeScaffold(plan: ScaffoldPlan, dir: string, options: WriteScaffoldOptions = {}): WriteScaffoldResult {
  const out: WriteScaffoldResult = { written: [], overwritten: [], kept: [], legacy: {}, appended: [] };
  const there = (file: string) => existsSync(path.resolve(dir, file)) || isLink(path.resolve(dir, file));
  for (const f of plan.files) {
    if (f.mode === 'add') {
      const cases = (f.added?.length ?? 0) > 0 && f.cannotAdd === undefined;
      if (!cases && f.twxAdded === undefined) continue;
      if (!options.dryRun) {
        writeInside(dir, f.file, f.content);
        if (cases && f.meta !== '') writeInside(dir, scaffoldMetaFileOf(f.file), f.meta);
      }
      out.appended.push(f.file);
      continue;
    }
    // A file of an older name ("Quote Order.tw.yaml", "quoteorder.tw.yaml") stands for the object: it is kept (or overwritten), not doubled under the new name.
    const target = there(f.file) ? f.file : ((f.legacyFiles ?? []).find(there) ?? f.file);
    if (target !== f.file) out.legacy[f.file] = target;
    const exists = there(target);
    if (exists && !options.force) {
      out.kept.push(f.file);
      continue;
    }
    if (!options.dryRun) {
      writeInside(dir, target, f.content);
      writeInside(dir, scaffoldMetaFileOf(target), f.meta);
    }
    out.written.push(f.file);
    if (exists) out.overwritten.push(f.file);
  }
  return out;
}

const TEST_FILE_NAME = /\.tw\.ya?ml$/i;

/**
 * The test files under `dir` (not in __snapshots__, node_modules, .git,
 * .tw-mock) read for --add-missing, with their sidecars; a file that cannot
 * be read is listed in `unreadable` (its object gets no second file when
 * its name is the one scaffold would write).
 */
export function readExistingTests(dir: string): { files: ExistingTestFile[]; unreadable: Array<{ file: string; message: string }> } {
  const files: ExistingTestFile[] = [];
  const unreadable: Array<{ file: string; message: string }> = [];
  if (!existsSync(dir)) return { files, unreadable };
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .flatMap((e) => {
        const full = path.join(at, e.name);
        if (e.isDirectory()) return ['__snapshots__', 'node_modules', '.git', '.tw-mock'].includes(e.name) ? [] : walk(full);
        return e.isFile() && TEST_FILE_NAME.test(e.name) ? [full] : [];
      });
  for (const full of walk(dir)) {
    const file = path.relative(dir, full).split(path.sep).join('/');
    const text = readFileSync(full, 'utf8');
    try {
      const parsed = parseScenarioYaml(text, file);
      const metaPath = path.join(dir, scaffoldMetaFileOf(file));
      const meta = existsSync(metaPath) ? parseScaffoldMeta(readFileSync(metaPath, 'utf8')) : new Map<string, ScaffoldMetaCase>();
      files.push({ file, text, parsed, meta });
    } catch (err) {
      unreadable.push({ file, message: err instanceof Error ? err.message.split('\n')[0] : String(err) });
    }
  }
  return { files, unreadable };
}

/** The existing file of an object: the first whose service or process names its id, else its name (and the same kind). */
export function existingFileFinder(files: readonly ExistingTestFile[]): NonNullable<ScaffoldOptions['existing']> {
  return (object) => {
    const refOf = (f: ExistingTestFile) => (object.kind === 'service' ? f.parsed.scenario.service : f.parsed.scenario.process);
    const idOf = (r: TwMockRef | undefined) => (r === undefined ? undefined : typeof r === 'string' ? r : r.id);
    const nameOf = (r: TwMockRef | undefined) => (r === undefined ? undefined : typeof r === 'string' ? r : r.name);
    return files.find((f) => idOf(refOf(f)) === object.id) ?? files.find((f) => nameOf(refOf(f)) === object.name);
  };
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
