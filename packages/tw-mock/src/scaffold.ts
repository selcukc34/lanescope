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
import { existsSync, lstatSync } from 'node:fs';
import * as path from 'node:path';
import { stringify } from 'yaml';
import { SYSTEM_DATA_TYPES, type TwxFile, type TwxNode, type TwxProcess, type TwxService } from 'twx-kit';
import type { TwMockApp } from './app';
import { TwMockError } from './errors';
import { closestNames, quote, type TwMockRef } from './identity';
import type { TypeRegistry } from './objects';
import { kebabName, safeSegment, shortId, writeInside } from './paths';
import { runScenario, type CaseResult, type Scenario, type ScenarioCase, type ScenarioExpect, type ScenarioInputs, type ScenarioStep, type StepKind } from './scenario';
import { emptyScriptsOf, flowObjectsOf } from './scripts';
import { summarizeObject, wayTo, type AnalysedScript, type GatewayFlowSummary, type GatewaySummary, type ObjectSummary, type VariableSummary } from './summary';
import { deepMerge, isPlainObject } from './values';
import { parseScenarioYaml } from './yamlScenario';

/** The clock every scaffolded file starts with. */
export const SCAFFOLD_CLOCK = '2026-01-01T09:00:00.000Z';
/** The time limit of one probe (a case run while scaffolding), in milliseconds. */
const PROBE_TIMEOUT_MS = 500;
/** Probes per case at most (the search for inputs). */
const PROBE_BUDGET = 150;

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
}

/** One file to write. */
export interface ScaffoldFile {
  /** Relative to the output folder, "/" separators. */
  file: string;
  /** The name an earlier scaffold gave the file (the object's name as it is): when only that file exists, it is the file (kept, or overwritten with --force). */
  legacyFile?: string;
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
  /** The name scaffold gave the file before file names were kebab-case. */
  legacyOut: string;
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
      // The name scaffold gave files before (the object's name as it is): a file of that name is kept, not written again under the new name.
      let legacy = safeSegment(model.name || model.id);
      if (legacyTaken.has(legacy.toLowerCase())) legacy = safeSegment(`${model.name}~${model.id}`);
      legacyTaken.add(legacy.toLowerCase());
      all.push({ model, file: scope.file, ...(scope.toolkit !== undefined ? { toolkit: scope.toolkit } : {}), out: `${scope.folder}${name}.tw.yaml`, legacyOut: `${scope.folder}${legacy}.tw.yaml` });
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
  }

  build(): { file: ScaffoldFile; cases: number; problem?: string } {
    this.defaults();
    this.probeDefaults = {
      clock: SCAFFOLD_CLOCK,
      timeout: PROBE_TIMEOUT_MS,
      ...(Object.keys(this.local).length > 0 ? { local: plain(this.local) as Record<string, unknown> } : {}),
      ...(Object.keys(this.system).length > 0 ? { system: plain(this.system) as Record<string, unknown> } : {}),
      ...(Object.keys(this.services).length > 0 ? { services: plain(this.services) as Record<string, { returns: unknown }> } : {}),
    };
    this.buildCases();
    const active = this.cases.filter((c) => !c.commented);
    // A test file needs a case that runs: an object without one gets no file (the plan says why).
    if (active.length === 0) return { file: undefined as unknown as ScaffoldFile, cases: 0, ...(this.problem !== undefined ? { problem: this.problem } : {}) };
    const content = this.render();
    // The file must read back as written (a scaffold bug otherwise).
    parseScenarioYaml(content, this.candidate.out);
    const file: ScaffoldFile = {
      file: this.candidate.out,
      ...(this.candidate.legacyOut !== this.candidate.out ? { legacyFile: this.candidate.legacyOut } : {}),
      kind: this.kind,
      name: this.ref.name,
      id: this.ref.id,
      ...(this.candidate.toolkit !== undefined ? { toolkit: this.candidate.toolkit } : {}),
      content,
      cases: active.length,
      commented: this.cases.filter((c) => c.commented && !c.note).length,
      needsValue: this.summary.needsValue.length,
      ...this.counts,
      skips: active.filter((c) => c.skip !== undefined).map((c) => ({ name: c.name, reason: c.skip as string })),
      emptyScripts: this.emptyScripts.map((e) => e.holder),
    };
    return { file, cases: active.length };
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
    for (const n of s.needsValue) {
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
      this.systemNotes.set(keys.join('.'), `read by a script; tw-mock has no value for ${p} unless it is given here`);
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
    const draft: DraftCase = { name: this.caseName(label, s.node), above: [], notes: this.readsWrites([s.analysis]), steps: [{ kind, ref: this.nodeRef(s.node) }], commented: false };
    const vars = this.varsOf([s]);
    const found = this.search(draft, vars, undefined, (r) => r.status === 'passed');
    if (found.ok) {
      if (found.override) {
        draft.local = found.override;
        draft.localNote = 'scaffold chose these values: with the placeholders in defaults the script fails; replace them with values of your own';
      }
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
    const draft: DraftCase = { name, above: [], notes: [], steps: [{ kind, ref: this.nodeRef(s.node) }], expect: { throws: { code } }, commented: true };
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
    const out: SearchVar[] = [];
    const add = (p: string, literals: ReadonlyArray<string | number | boolean | null>) => {
      if (out.some((v) => v.path === p) || out.length >= 12) return;
      out.push({ path: p, candidates: candidatesFor(this.typeOfPath(p), literals) });
    };
    for (const s of scripts) for (const p of s.analysis.paths) if (p.namespace === 'local' && p.access === 'read') add(p.path, p.literals);
    return out;
  }

  /** Runs one case on the export (as the test will), with the probe defaults. */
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
  private search(draft: DraftCase, vars: readonly SearchVar[], direct: Record<string, unknown> | undefined, accept: (r: CaseResult) => boolean): { ok: boolean; override?: Record<string, unknown>; result: CaseResult } {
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
    if (s.needsValue.length > 0) lines.push('# Values marked "needs a value" are read by a script before anything sets them: give them values that make sense.');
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
    if (gateway && c.steps.length > 1) {
      const gw = this.summary.gateways.find((g) => g.name === (typeof gateway.ref === 'string' ? gateway.ref : gateway.ref.name) || g.id === (typeof gateway.ref === 'string' ? gateway.ref : gateway.ref.id));
      const skipped = gw ? this.skippedOnTheWay(gw) : [];
      lines.push('    # steps: the scripts on the shortest way from the start to the gateway');
      if (skipped.length > 0) lines.push(`    # on the way, not run here: ${clip(skipped.join(', '), 300)}`);
    }
    if (c.local !== undefined) {
      if (c.localNote) lines.push(`    # ${comment(c.localNote)}`);
      lines.push(...(Object.keys(c.local).length === 0 ? ['    local: {}'] : ['    local:', ...block(c.local, 6)]));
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
  /** Files an earlier scaffold named after the object (plan file → that file): used in place of the kebab-case name, never renamed. */
  legacy: Record<string, string>;
}

/** Writes the plan's files inside `dir`; a file that exists is kept unless force (never through a symbolic link). */
export function writeScaffold(plan: ScaffoldPlan, dir: string, options: WriteScaffoldOptions = {}): WriteScaffoldResult {
  const out: WriteScaffoldResult = { written: [], overwritten: [], kept: [], legacy: {} };
  const there = (file: string) => existsSync(path.resolve(dir, file)) || isLink(path.resolve(dir, file));
  for (const f of plan.files) {
    // A file of the old name ("Quote Order.tw.yaml") stands for the object: it is kept (or overwritten), not doubled under the new name.
    const target = !there(f.file) && f.legacyFile !== undefined && there(f.legacyFile) ? f.legacyFile : f.file;
    if (target !== f.file) out.legacy[f.file] = target;
    const exists = there(target);
    if (exists && !options.force) {
      out.kept.push(f.file);
      continue;
    }
    if (!options.dryRun) writeInside(dir, target, f.content);
    out.written.push(f.file);
    if (exists) out.overwritten.push(f.file);
  }
  return out;
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
