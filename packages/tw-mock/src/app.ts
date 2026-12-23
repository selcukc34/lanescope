// loadTwx: an export opened for running its scripts.
//
//   const app = await loadTwx('App.twx');
//   const svc = app.service('Price Order');
//   const tw = svc.createTw({ local: { amount: 100 } });
//   svc.script('Compute Total').run(tw);          // { logs, warnings }
//   svc.gateway('Has Total?').decide(tw);         // the flow taken
//
// Loading reads the export's business objects, EPVs and environment
// variable sets, and those of every packed toolkit (opened once; scripts
// are synchronous, so every type a script may build must be known before it
// runs). Services and BPDs are read when asked for.

import { openTwx, TwxFile, type TwxBusinessObject, type TwxEnvironmentVariableSet, type TwxEpv, type TwxIssue, type TwxNode, type TwxObjectEntry, type TwxParameter, type TwxProcess, type TwxRef, type TwxService, type TwxVariable } from 'twx-kit';
import { isTwList } from './list';
import { checkScripts, type CheckOptions, type CheckResult, type MappingEntry } from './check';
import type { LintType, LintTypes } from './lint';
import { TwMockError, type TwMockScriptSource } from './errors';
import { decideGateway, gatewayCompile, type GatewayDecision } from './gateway';
import { findByIdentity, quote, type TwMockRef } from './identity';
import { createRegistry, typeNameOf, type TypeRegistry } from './objects';
import { assembleTw, DEFAULT_TIMEOUT_MS, newState, stateOf, type Tw, type TwOptions } from './tw';
import { clonePlain, deepMerge, fromCaller, fromScript, literalByType } from './values';
import { convertTo } from './convert';
import { wrapEpvs } from './epv';
import { declaredLocal, type LocalVariable } from './local';
import { asTwDate } from './twdate';
import { emptyScriptsOf, flowObjectsOf, scriptsOf, type EmptyScript, type ScriptEntry } from './scripts';
import { compile, execute, type LogEntry, type RunOptions, type RunResult } from './vm';
import { callMappingsOf, type CallInput, type CallNode, type CallOutput } from './callMappings';

/** Environment types by a readable name (proposed from the ids sample exports hold, 2093.0 to 2093.3; unverified on BAW). */
export const ENVIRONMENT_TYPES: Readonly<Record<string, string>> = {
  development: '2093.0',
  test: '2093.1',
  staging: '2093.2',
  production: '2093.3',
};

export interface LoadOptions {
  /** Read the business objects, EPVs and environment variables of the packed toolkits (default true). */
  toolkits?: boolean;
  /** For bytes: the name kept as the export's path. */
  path?: string;
  /** Default time limit of each script, in milliseconds (default 5000). */
  timeout?: number;
}

/** Options of createTw on an app, a service or a BPD. */
export interface AppTwOptions extends Omit<TwOptions, 'businessObjects'> {
  /**
   * The environment type whose environment variable values tw.env holds: a
   * name of ENVIRONMENT_TYPES or an envTypeId as written ("2093.3"). Without
   * it, each variable's default value.
   */
  environment?: string;
}

/** Opens an export (a path, its bytes, or a TwxFile already opened) for running its scripts. */
export async function loadTwx(source: string | Uint8Array | TwxFile, options: LoadOptions = {}): Promise<TwMockApp> {
  const twx =
    source instanceof TwxFile ? source : typeof source === 'string' ? await openTwx(source) : await openTwx(source, options.path !== undefined ? { path: options.path } : {});
  const warnings: string[] = [];
  const own = await readData(twx);
  const kits: Array<{ acronym: string; label: string; data: ExportData; file: TwxFile }> = [];
  if (options.toolkits !== false) {
    for (const toolkit of twx.toolkits()) {
      const file = await toolkit.open();
      if (!file) continue;
      const project = file.archive.package?.project ?? toolkit.dependency?.project;
      const acronym = project?.shortName ?? project?.name ?? toolkit.entry;
      kits.push({ acronym, label: `toolkit ${project?.name ?? toolkit.entry}`, data: await readData(file), file });
    }
  }
  const sources = [{ label: 'the export', data: own }, ...kits];
  const owner = new Map<string, string>();
  for (const { label, data } of sources) {
    for (const bo of data.businessObjects) {
      const first = owner.get(bo.name);
      // Two packed snapshots of one toolkit share a label: not worth a warning.
      if (first === undefined) owner.set(bo.name, label);
      else if (first !== label) warnings.push(`Business object ${quote(bo.name)} is defined by ${first} and ${label}; tw.object.${bo.name} builds the one of ${first}.`);
    }
  }
  const registry = createRegistry(sources.flatMap((s) => s.data.businessObjects));
  const epv: Record<string, unknown> = {};
  const epvToolkits: Record<string, unknown> = {};
  const warn = (m: string) => warnings.push(m);
  for (const e of own.epvs) epv[e.name] ??= epvValues(e, registry, warn);
  for (const kit of kits) {
    const values: Record<string, unknown> = {};
    for (const e of kit.data.epvs) values[e.name] ??= epvValues(e, registry, warn);
    if (Object.keys(values).length > 0) epvToolkits[kit.acronym] ??= values;
  }
  if (Object.keys(epvToolkits).length > 0) epv.toolkit ??= epvToolkits;
  return new TwMockApp(
    twx,
    registry,
    epv,
    own.environmentVariables,
    kits.map((k) => ({ acronym: k.acronym, sets: k.data.environmentVariables })),
    warnings,
    options.timeout ?? DEFAULT_TIMEOUT_MS,
    options.toolkits === false ? undefined : kits.map((k) => ({ scope: k.acronym, file: k.file })),
  );
}

interface ExportData {
  businessObjects: TwxBusinessObject[];
  epvs: TwxEpv[];
  environmentVariables: TwxEnvironmentVariableSet[];
}

async function readData(file: TwxFile): Promise<ExportData> {
  const out: ExportData = { businessObjects: [], epvs: [], environmentVariables: [] };
  for (const entry of file.archive.objects) {
    if (!entry.inArchive) continue;
    if (entry.kind !== 'businessObject' && entry.kind !== 'epv' && entry.kind !== 'environmentVariables') continue;
    const model = await file.readObject(entry.id);
    if (model?.kind === 'businessObject') out.businessObjects.push(model);
    else if (model?.kind === 'epv') out.epvs.push(model);
    else if (model?.kind === 'environmentVariables') out.environmentVariables.push(model);
  }
  return out;
}

function epvValues(e: TwxEpv, registry: TypeRegistry, warn: (m: string) => void): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const v of e.variables) out[v.name] = literalByType(v.defaultValue, typeNameOf(registry, v.type), `EPV ${e.name}.${v.name}`, warn);
  return out;
}

function environmentValue(variable: TwxEnvironmentVariableSet['variables'][number], typeId: string | undefined): string {
  const forType = typeId !== undefined ? variable.environmentValues?.find((v) => v.environmentTypeId === typeId) : undefined;
  return forType?.value ?? variable.defaultValue ?? '';
}

/** An export opened with loadTwx. */
export class TwMockApp {
  /** Lookup warnings (renamed, id changed), createTw warnings of its services and BPDs, and load warnings (EPV defaults, duplicate types). */
  readonly warnings: string[];

  constructor(
    /** The export as twx-kit reads it. */
    readonly twx: TwxFile,
    /** The business objects tw.object builds. */
    readonly registry: TypeRegistry,
    private readonly epvTemplate: Record<string, unknown>,
    private readonly envSets: readonly TwxEnvironmentVariableSet[],
    private readonly kitEnvSets: ReadonlyArray<{ acronym: string; sets: readonly TwxEnvironmentVariableSet[] }>,
    warnings: string[],
    /** Default time limit of each script, in milliseconds. */
    readonly timeout: number,
    private kitFiles?: ReadonlyArray<{ scope: string; file: TwxFile }>,
  ) {
    this.warnings = warnings;
  }

  /** Every script of the export's services and BPDs (and, with includeToolkits, of the packed toolkits'). */
  async scripts(options: { includeToolkits?: boolean } = {}): Promise<ScriptEntry[]> {
    const out = flowObjectsOf(this.twx).flatMap((m) => scriptsOf(m, 'app'));
    if (options.includeToolkits) for (const { scope, file } of await this.toolkitFiles()) out.push(...flowObjectsOf(file).flatMap((m) => scriptsOf(m, scope)));
    return out;
  }

  /**
   * Checks the scripts: strict ES5 (es5: true) and lint (lint: true), one or
   * both. Client-side scripts and toolkits are left out unless asked for.
   * The empty server script tasks are listed in the result (`empty`).
   */
  async check(options: CheckOptions): Promise<CheckResult> {
    if (!options.es5 && !options.lint) throw new TwMockError('Nothing to check: pass { es5: true }, { lint: true } or both.');
    const includeToolkits = options.includeToolkits ?? false;
    const scripts = await this.scripts({ includeToolkits });
    const files = [{ scope: 'app', file: this.twx }, ...(includeToolkits ? await this.toolkitFiles() : [])];
    // undeclared-local: the names each object declares (objects whose variables twx-kit reads), and its calls' mappings.
    const declared = new Map<string, Set<string>>();
    const mappings = new Map<string, MappingEntry[]>();
    // twlist-on-native: the types of each object's variables (none for an object without a signature) and of business object fields.
    const types = new Map<string, LintTypes>();
    const typeOf = (v: { type?: TwxRef; isList: boolean }): LintType => ({ type: typeNameOf(this.registry, v.type), isList: v.isList });
    const field = (typeName: string, name: string): LintType | undefined => {
      const f = this.registry.byName.get(typeName)?.fields.find((x) => x.name === name);
      return f ? typeOf(f) : undefined;
    };
    for (const { scope, file } of files) {
      for (const m of flowObjectsOf(file)) {
        const locals = new Map(hasSignature(m, file.issues) ? [...m.inputs, ...m.outputs, ...m.variables].map((v) => [v.name, typeOf(v)] as const) : []);
        types.set(`${scope}\u0000${m.id}`, { local: (name) => locals.get(name), field });
        if (!hasSignature(m, file.issues)) continue;
        declared.set(`${scope}\u0000${m.id}`, new Set([...m.inputs, ...m.outputs, ...m.variables].map((v) => v.name)));
        mappings.set(`${scope}\u0000${m.id}`, mappingEntries(scope, m));
      }
    }
    const withMappings: ScriptEntry[] = [];
    const added = new Set<string>();
    for (const [i, e] of scripts.entries()) {
      withMappings.push(e);
      const key = `${e.scope}\u0000${e.objectId}`;
      const next = scripts[i + 1];
      // After an object's last script: its mappings.
      if (!added.has(key) && (next === undefined || `${next.scope}\u0000${next.objectId}` !== key)) {
        added.add(key);
        withMappings.push(...(mappings.get(key) ?? []));
      }
    }
    for (const [key, list] of mappings) if (!added.has(key)) withMappings.push(...list);
    const result = checkScripts(
      withMappings,
      options,
      await this.emptyScripts({ includeToolkits }),
      (scope, objectId) => declared.get(`${scope}\u0000${objectId}`),
      (scope, objectId) => types.get(`${scope}\u0000${objectId}`),
    );
    // The objects with scripts whose signature twx-kit does not read: a note (tw-mock test does not check their tw.local names).
    const withScripts = new Set(scripts.filter((e) => !e.clientSide || options.includeClientSide).map((e) => `${e.scope}\u0000${e.objectId}`));
    for (const { scope, file } of files) {
      for (const m of flowObjectsOf(file)) {
        if (withScripts.has(`${scope}\u0000${m.id}`) && !hasSignature(m, file.issues)) result.unsigned.push({ scope, objectKind: m.kind === 'service' ? 'service' : 'bpd', objectName: m.name, objectId: m.id });
      }
    }
    return result;
  }

  /** The server script tasks with no script, of the export's services and BPDs (and, with includeToolkits, of the packed toolkits'). */
  async emptyScripts(options: { includeToolkits?: boolean } = {}): Promise<EmptyScript[]> {
    const out = flowObjectsOf(this.twx).flatMap((m) => emptyScriptsOf(m, 'app'));
    if (options.includeToolkits) for (const { scope, file } of await this.toolkitFiles()) out.push(...flowObjectsOf(file).flatMap((m) => emptyScriptsOf(m, scope)));
    return out;
  }

  /** The packed toolkits as opened files (opened now when loadTwx was told not to). */
  private async toolkitFiles(): Promise<ReadonlyArray<{ scope: string; file: TwxFile }>> {
    if (!this.kitFiles) {
      const files: Array<{ scope: string; file: TwxFile }> = [];
      for (const toolkit of this.twx.toolkits()) {
        const file = await toolkit.open();
        if (!file) continue;
        const project = file.archive.package?.project ?? toolkit.dependency?.project;
        files.push({ scope: project?.shortName ?? project?.name ?? toolkit.entry, file });
      }
      this.kitFiles = files;
    }
    return this.kitFiles;
  }

  /**
   * A service of the export, by name (else id) or { name, id }. When the
   * export has no service of that name or id, the packed toolkits' services
   * are looked at (loaded with toolkits).
   */
  service(ref: TwMockRef): TwMockService {
    const { entry, warnings, file, scope } = this.find(ref, 'service', 'Service');
    const model = file.readObjectNow(entry.id);
    if (model?.kind !== 'service') throw new TwMockError(`Service ${quote(entry.name ?? entry.id)} cannot be read from the export.`);
    return new TwMockService(this, model, warnings, scope, hasSignature(model, file.issues));
  }

  /** A BPD of the export, by name (else id) or { name, id }; else of a packed toolkit, as service(). */
  process(ref: TwMockRef): TwMockProcess {
    const { entry, warnings, file, scope } = this.find(ref, 'bpd', 'Process');
    const model = file.readObjectNow(entry.id);
    if (model?.kind !== 'bpd' || !model.hasModel) throw new TwMockError(`Process ${quote(entry.name ?? entry.id)} cannot be read from the export.`);
    return new TwMockProcess(this, model, warnings, scope, hasSignature(model, file.issues));
  }

  /**
   * The service or BPD a call node names (its calledElement), in the export
   * or a packed toolkit; undefined when neither holds it. Read without a
   * lookup warning: it gives the callee's signature (parameter names).
   */
  calleeOf(ref: TwxRef | undefined): TwxService | TwxProcess | undefined {
    if (!ref) return undefined;
    for (const file of [this.twx, ...this.toolkits.map((k) => k.file)]) {
      const entry = file.archive.objects.find((o) => o.id === ref.id && o.inArchive);
      if (!entry) continue;
      const model = file.readObjectNow(entry.id);
      if (model?.kind === 'service' || model?.kind === 'bpd') return model;
    }
    return undefined;
  }

  /** The packed toolkits loaded with the export (empty when loadTwx was told toolkits: false). */
  get toolkits(): ReadonlyArray<{ scope: string; file: TwxFile }> {
    return this.kitFiles ?? [];
  }

  /** A tw with the export's types, EPVs and environment variables, and tw.local as given. */
  createTw(options: AppTwOptions = {}): Tw {
    const state = newState(this.registry, options.timeout ?? this.timeout, options.clock);
    const local: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(options.local ?? {})) local[key] = fromCaller(value, state);
    return assembleTw({ state, local, epv: this.epvFor(options), env: this.envFor(options), system: options.system ?? {} });
  }

  /**
   * @internal tw.epv for createTw: every EPV, then options.epv merged in, each value a TwEpvVariable. For
   * an object of a toolkit (scope), its toolkit's EPVs are also at tw.epv.<epv>,
   * as the toolkit's own scripts name them.
   */
  epvFor(options: AppTwOptions, scope?: string): Record<string, unknown> {
    const epv = clonePlain(this.epvTemplate) as Record<string, unknown>;
    const own = scope !== undefined ? (epv.toolkit as Record<string, unknown> | undefined)?.[scope] : undefined;
    // Each value a TwEpvVariable, as on BAW (golden q16-epv-values; epv.ts).
    return wrapEpvs(deepMerge(own && typeof own === 'object' ? { ...epv, ...(clonePlain(own) as Record<string, unknown>) } : epv, options.epv));
  }

  /** @internal tw.env for createTw: every environment variable (the app's, then the toolkits' under their name too), then options.env merged in. */
  envFor(options: AppTwOptions, scope?: string): Record<string, unknown> {
    const typeId = options.environment !== undefined ? (ENVIRONMENT_TYPES[options.environment.toLowerCase()] ?? options.environment) : undefined;
    const env: Record<string, unknown> = {};
    for (const set of this.envSets) for (const v of set.variables) if (!Object.hasOwn(env, v.name)) env[v.name] = environmentValue(v, typeId);
    const kits: Record<string, Record<string, unknown>> = {};
    for (const { acronym, sets } of this.kitEnvSets) {
      for (const set of sets) {
        for (const v of set.variables) {
          const value = environmentValue(v, typeId);
          kits[acronym] ??= {};
          if (!Object.hasOwn(kits[acronym], v.name)) kits[acronym][v.name] = value;
          if (!Object.hasOwn(env, v.name)) env[v.name] = value;
        }
      }
    }
    if (Object.keys(kits).length > 0 && !Object.hasOwn(env, 'toolkit')) env.toolkit = kits;
    // An object of a toolkit: its toolkit's variables win at tw.env.<name>.
    if (scope !== undefined && kits[scope]) Object.assign(env, kits[scope]);
    return deepMerge(env, options.env);
  }

  private find(ref: TwMockRef, kind: 'service' | 'bpd', what: string): { entry: TwxObjectEntry; warnings: string[]; file: TwxFile; scope?: string } {
    const entriesOf = (file: TwxFile) =>
      file.archive.objects.filter((o) => o.kind === kind && o.inArchive && (kind !== 'bpd' || isProcess(file, o.id))).map((entry) => ({ id: entry.id, name: entry.name ?? '', entry }));
    const own = entriesOf(this.twx);
    const { name, id } = typeof ref === 'string' ? { name: ref, id: ref } : ref;
    const inExport = own.some((e) => e.name === name || e.id === id);
    if (!inExport && this.kitFiles && this.kitFiles.length > 0) {
      // Not the export's: a packed toolkit's (two snapshots of one toolkit hold the same ids: the first is kept).
      const seen = new Set<string>();
      const kit = this.kitFiles.flatMap(({ scope, file }) =>
        entriesOf(file)
          .filter((e) => !seen.has(e.id) && seen.add(e.id))
          .map((e) => ({ ...e, file, scope })),
      );
      if (kit.some((e) => e.name === name || e.id === id)) {
        const { item, warnings } = findByIdentity(kit, ref, `${what} of a toolkit`);
        this.warnings.push(...warnings);
        return { entry: item.entry, warnings, file: item.file, scope: item.scope };
      }
    }
    const { item, warnings } = findByIdentity(own, ref, what);
    this.warnings.push(...warnings);
    return { entry: item.entry, warnings, file: this.twx };
  }
}

/** Part of the warning for a tw.local name a test gives that the object does not declare (shown without --verbose). */
export const GIVEN_NOT_DECLARED = 'not declared in';

/** Said of a service or BPD whose signature twx-kit does not read (no input, output or private variable). */
export const SIGNATURE_NOT_READABLE = 'signature not readable, undeclared-name check off (twx-kit reads no input, output or private variable for it, or the classic XML declares one its BPMN2 model lacks: a script may use any tw.local name here, though BAW stops one that is not declared).';

/** The input and output mappings of an object's calls and integration steps, as entries checked for undeclared names only. */
function mappingEntries(scope: string, m: TwxService | TwxProcess): MappingEntry[] {
  const out: MappingEntry[] = [];
  for (const node of m.nodes) {
    if (!('mappings' in node) || !node.mappings) continue;
    const parts = [
      ...node.mappings.inputs.flatMap((x, i) => (x.kind === 'mapped' && x.value.trim() !== '' ? [{ text: x.value, checkKind: 'flowCondition', label: `[${i + 1}] input` }] : [])),
      // An output's target is written: checked as an assignment to it.
      ...node.mappings.outputs.flatMap((x, i) => (x.kind === 'mapped' && x.value.trim() !== '' ? [{ text: `${x.value.trim()} = null;`, checkKind: 'server', label: `[${i + 1}] output` }] : [])),
    ];
    if (parts.length === 0) continue;
    out.push({
      scope,
      objectKind: m.kind === 'service' ? 'service' : 'bpd',
      objectName: m.name,
      objectId: m.id,
      holder: node.name || node.id,
      holderId: node.id,
      holderKind: 'node',
      kind: 'mapping',
      clientSide: false,
      text: parts.map((p) => p.text).join('\n'),
      parts,
      mappingOnly: true,
    });
  }
  return out;
}

/** twx-kit's note that a classic parameter or variable has no BPMN2 counterpart: a name the BPMN2 lists lack. */
const UNMATCHED_DECLARATION = /^The classic (parameter|variable) /;

/**
 * True when twx-kit reads the object's variables, so that tw.local is checked
 * for undeclared names against its inputs, outputs and private variables
 * together (a BPD or a service with private variables only is checked too):
 * its BPMN2 model is read, at least one variable of any kind is in it, and
 * the classic XML declares nothing the BPMN2 model lacks (`issues`: the
 * export's issues; twx-kit says "model-mismatch"). Without its BPMN2 model,
 * an input or an output read from the classic XML is enough. Otherwise, an
 * object with no variable read at all is not checked: whether it has none
 * or twx-kit missed them is not known (lenient, with a warning).
 */
export function hasSignature(model: TwxService | TwxProcess, issues: readonly TwxIssue[] = []): boolean {
  const unmatched = issues.some((i) => i.objectId === model.id && i.code === 'model-mismatch' && UNMATCHED_DECLARATION.test(i.message));
  if (unmatched) return false;
  if (!model.hasModel) return model.inputs.length + model.outputs.length > 0;
  return model.inputs.length + model.outputs.length + model.variables.length > 0;
}

/** A BPD with a model (not the diagram object of a sub-process). */
function isProcess(file: TwxFile, id: string): boolean {
  const model = file.readObjectNow(id);
  return model?.kind === 'bpd' && model.hasModel && model.parentBpdId === undefined;
}

/** A variable as tw.local declares it. */
interface Declaration {
  variable: TwxVariable | TwxParameter;
  role: 'input' | 'output' | 'private';
}

/** What a service and a BPD share: tw.local from their declarations, nodes by identity, gateways. */
abstract class TwMockFlowObject<M extends TwxService | TwxProcess> {
  constructor(
    protected readonly app: TwMockApp,
    /** The raw model (twx-kit). */
    readonly model: M,
    /** Warnings of finding this object (renamed, id changed). */
    readonly warnings: readonly string[],
    /** The toolkit (acronym) the object belongs to; undefined for the export's own. */
    readonly scope?: string,
    /** Whether twx-kit reads its variables (hasSignature): tw.local is then checked for undeclared names. */
    readonly signed: boolean = hasSignature(model),
  ) {}

  get name(): string {
    return this.model.name;
  }

  get id(): string {
    return this.model.id;
  }

  protected abstract get what(): string;

  /**
   * A tw for this object: tw.local holds the inputs, outputs and private
   * variables. A value the caller gives wins; otherwise a variable's default
   * (JavaScript, evaluated in declaration order: inputs, outputs, private
   * variables) applies; otherwise, in a service, the variable is undefined
   * (observed on BAW 23.0.2); in a BPD an input is null, a list undefined,
   * any other variable null (not measured).
   */
  createTw(options: AppTwOptions = {}): Tw {
    const state = newState(this.app.registry, options.timeout ?? this.app.timeout, options.clock);
    const given = options.local ?? {};
    const local: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(given)) local[key] = fromCaller(value, state);
    const declarations: Declaration[] = [
      ...this.model.inputs.map((variable) => ({ variable, role: 'input' as const })),
      ...this.model.outputs.map((variable) => ({ variable, role: 'output' as const })),
      ...this.model.variables.map((variable) => ({ variable, role: 'private' as const })),
    ];
    const declared = new Map<string, LocalVariable>();
    for (const key of Object.keys(given)) declared.set(key, { type: undefined, isList: false });
    for (const { variable } of declarations) declared.set(variable.name, { type: typeNameOf(this.app.registry, variable.type), isList: variable.isList });
    const tw = assembleTw({
      state,
      // An object without a signature as twx-kit reads it (no input, output or private variable, e.g. no BPMN2 model) is not checked: its tw.local takes any name.
      local: this.signed ? declaredLocal(local, declared, state, this.what) : local,
      epv: this.app.epvFor(options, this.scope),
      env: this.app.envFor(options, this.scope),
      // tw.system.process is undefined in a service flow run on its own (golden q19-system-process); pass system.process to stand for a call from a process.
      system: deepMerge(this.model.kind === 'service' ? { process: undefined } : { process: { name: this.model.name } }, options.system),
    });
    const warn = (m: string) => {
      state.warn(m);
      this.app.warnings.push(m);
    };
    if (!this.signed) warn(`${this.what}: ${SIGNATURE_NOT_READABLE}`);
    const roles = new Map<string, string[]>();
    for (const d of declarations) roles.set(d.variable.name, [...(roles.get(d.variable.name) ?? []), d.role]);
    for (const [name, list] of roles) {
      if (list.length > 1) warn(`${this.what}: tw.local.${name} is declared more than once (${list.join(', ')}); defaults apply in that order, the last one wins.`);
    }
    for (const key of Object.keys(given)) {
      if (roles.has(key)) continue;
      if (this.signed) warn(`${this.what}: tw.local.${key} is given but ${GIVEN_NOT_DECLARED} ${this.what}; on BAW this would stop the script (UndeclaredVariableRuntimeException): a script that reads it here runs only because the test gives it.`);
      else warn(`${this.what}: tw.local.${key} is given but not declared as an input, output or private variable.`);
    }
    for (const { variable, role } of declarations) {
      if (Object.hasOwn(given, variable.name)) {
        // A Date variable given as ISO text (YAML has no dates) holds a Date.
        local[variable.name] = withDates(local[variable.name], variable.type, variable.isList, this.app.registry, 0);
        continue;
      }
      if (variable.hasDefault && variable.defaultValue !== undefined && variable.defaultValue.trim() !== '') {
        const source = { object: this.model.name, node: variable.name, kind: 'default' };
        const value = fromScript(execute(tw, variable.defaultValue, source, 'default').value, state);
        // Converted as an assignment would be (a JavaScript Date becomes a TWDate); a value BAW would refuse is kept as it is.
        const c = convertTo(value, typeNameOf(this.app.registry, variable.type), variable.isList, state);
        local[variable.name] = c.ok ? c.value : value;
      } else if (!Object.hasOwn(local, variable.name)) {
        // A service flow (observed on BAW 23.0.2, golden tests): every variable without a default is undefined, inputs too.
        // A BPD (not measured yet): an input is null, a list undefined, any other variable null.
        local[variable.name] = this.model.kind === 'service' || (role !== 'input' && variable.isList) ? undefined : null;
      }
    }
    return tw;
  }

  /** A server script task, by name (else id) or { name, id }. */
  script(ref: TwMockRef): TwMockScript {
    const { node, warnings } = this.node(ref);
    if (node.kind !== 'script') throw new TwMockError(`${this.nodeLabel(node)} is ${describeNode(node)}, not a script task.`);
    if (!node.script) throw new TwMockError(`${this.nodeLabel(node)} has no script.`);
    if (node.script.kind === 'clientSide') throw new TwMockError(`${this.nodeLabel(node)}: client-side scripts run in the browser; out of scope.`);
    return new TwMockScript({ object: this.model.name, node: node.name || node.id, kind: 'server' }, node.script.text, [...this.warnings, ...warnings]);
  }

  /** An exclusive gateway, by name (else id) or { name, id }. */
  gateway(ref: TwMockRef): TwMockGateway {
    const { node, warnings } = this.node(ref);
    if (node.kind !== 'gateway') throw new TwMockError(`${this.nodeLabel(node)} is ${describeNode(node)}, not a gateway.`);
    if (node.gatewayType !== 'exclusive') throw new TwMockError(`${this.nodeLabel(node)} is a ${node.gatewayType} gateway; only exclusive gateways are decided in v1.`);
    return new TwMockGateway(this.model, node, this.model.kind === 'service' ? 'service' : 'bpd', [...this.warnings, ...warnings]);
  }

  /**
   * A call node (a nested service call, a BPD activity that calls a service
   * or a BPD): its input mappings are evaluated as BAW passes them; the
   * callee does not run.
   */
  call(ref: TwMockRef): TwMockCall {
    const { node, warnings } = this.node(ref);
    if (node.kind !== 'call') throw new TwMockError(`${this.nodeLabel(node)} is ${describeNode(node)}, not a call.`);
    this.noClientSide(node);
    const callee = this.app.calleeOf(node.calledElement);
    return new TwMockCall({ object: this.model.name, node: node.name || node.id }, node, callee, [...this.warnings, ...warnings]);
  }

  /** The service or BPD a call node of this object calls (app.calleeOf). */
  calleeOf(node: CallNode): TwxService | TwxProcess | undefined {
    return this.app.calleeOf(node.calledElement);
  }

  protected node(ref: TwMockRef): { node: TwxNode; warnings: string[] } {
    const { item, warnings } = findByIdentity(this.model.nodes, ref, `Node of ${this.what}`);
    this.app.warnings.push(...warnings);
    return { node: item, warnings };
  }

  protected nodeLabel(node: TwxNode): string {
    return `${quote(node.name || node.id)} of ${this.what}`;
  }

  protected noClientSide(node: TwxNode): void {
    if (this.model.kind === 'service' && this.model.serviceType === 'clientSideHumanService') {
      throw new TwMockError(`${this.nodeLabel(node)}: the steps of a client-side human service run in the browser; out of scope.`);
    }
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * A value given for a variable or field of type Date: ISO text made a Date,
 * in lists and in business object fields too (a few levels deep); anything
 * else as it is.
 */
function withDates(value: unknown, type: TwxRef | undefined, isList: boolean, registry: TypeRegistry, depth: number): unknown {
  if (depth > 4 || value === null || value === undefined || !type) return value;
  if (isList) {
    if (!isTwList(value)) return value;
    for (let i = 0; i < value.listLength; i++) value[i] = withDates(value[i], type, false, registry, depth + 1);
    return value;
  }
  if (typeNameOf(registry, type) === 'Date') {
    if (value instanceof Date) return asTwDate(value);
    return typeof value === 'string' && ISO_DATE.test(value.trim()) && !Number.isNaN(Date.parse(value)) ? asTwDate(new Date(value)) : value;
  }
  const bo = registry.byId.get(type.id);
  if (bo && typeof value === 'object' && !isTwList(value)) {
    const record = value as Record<string, unknown>;
    for (const field of bo.fields) if (Object.hasOwn(record, field.name)) record[field.name] = withDates(record[field.name], field.type, field.isList, registry, depth + 1);
  }
  return value;
}

function describeNode(node: TwxNode): string {
  switch (node.kind) {
    case 'call':
      return 'a call (nested calls are not run in this version)';
    case 'integration':
      return 'an integration step (integrations are out of scope)';
    case 'coach':
      return 'a coach (coaches are out of scope)';
    case 'event':
      return `an event (${node.position})`;
    case 'subProcess':
      return 'a sub-process';
    case 'unknown':
      return `a node of a form tw-mock does not know (${node.element})`;
    default:
      return `a ${node.kind}`;
  }
}

/** A service flow (or another service) of the export. */
export class TwMockService extends TwMockFlowObject<TwxService> {
  protected get what(): string {
    return `service ${quote(this.model.name)}`;
  }

  /** The pre-assignment script of a step. */
  preAssignment(ref: TwMockRef): TwMockScript {
    return this.prePost(ref, 'preAssignment');
  }

  /** The post-assignment script of a step. */
  postAssignment(ref: TwMockRef): TwMockScript {
    return this.prePost(ref, 'postAssignment');
  }

  private prePost(ref: TwMockRef, kind: 'preAssignment' | 'postAssignment'): TwMockScript {
    const { node, warnings } = this.node(ref);
    this.noClientSide(node);
    const script = 'preAssignment' in node || 'postAssignment' in node ? (node as { preAssignment?: { text: string }; postAssignment?: { text: string } })[kind] : undefined;
    if (!script) throw new TwMockError(`${this.nodeLabel(node)} has no ${kind === 'preAssignment' ? 'pre' : 'post'}-assignment script.`);
    return new TwMockScript({ object: this.model.name, node: node.name || node.id, kind }, script.text, [...this.warnings, ...warnings]);
  }
}

/** A BPD of the export. */
export class TwMockProcess extends TwMockFlowObject<TwxProcess> {
  protected get what(): string {
    return `process ${quote(this.model.name)}`;
  }

  /** The pre-assignments of an activity (target = value, in order). */
  preAssignment(ref: TwMockRef): TwMockAssignments {
    return this.assignments(ref, 'preAssignment');
  }

  /** The post-assignments of an activity (target = value, in order). */
  postAssignment(ref: TwMockRef): TwMockAssignments {
    return this.assignments(ref, 'postAssignment');
  }

  private assignments(ref: TwMockRef, kind: 'preAssignment' | 'postAssignment'): TwMockAssignments {
    const { node, warnings } = this.node(ref);
    const list = (node as { preAssignments?: TwMockAssignment[]; postAssignments?: TwMockAssignment[] })[kind === 'preAssignment' ? 'preAssignments' : 'postAssignments'];
    if (!list || list.length === 0) throw new TwMockError(`${this.nodeLabel(node)} has no ${kind === 'preAssignment' ? 'pre' : 'post'}-assignments.`);
    return new TwMockAssignments({ object: this.model.name, node: node.name || node.id, kind }, list, [...this.warnings, ...warnings]);
  }
}

/** A script of the export, ready to run. */
export class TwMockScript {
  constructor(
    /** Object, node and kind: the vm file name is "<object>/<node>/<kind>". */
    readonly source: TwMockScriptSource,
    /** The script as written. */
    readonly text: string,
    /** Warnings of the lookup, repeated in every run result. */
    readonly warnings: readonly string[],
  ) {}

  /** Runs the script; tw.local is changed in place. */
  run(tw: Tw, options: RunOptions = {}): RunResult {
    const { logs, warnings } = execute(tw, this.text, this.source, 'script', options);
    return { logs, warnings: [...this.warnings, ...warnings] };
  }

  /** Compiles the script without running it; a syntax error throws TwMockScriptError. */
  compile(): void {
    compile(this.text, this.source);
  }
}

/** One BPD pre- or post-assignment (twx-kit TwxAssignment). */
export interface TwMockAssignment {
  target: string;
  value: string;
}

/** An assignment that ran: its text and the value it assigned. */
export interface AssignmentResult extends TwMockAssignment {
  result: unknown;
}

/** The result of BPD pre- or post-assignments. */
export interface AssignmentsRunResult extends RunResult {
  /** Each assignment in the order it ran. */
  assignments: AssignmentResult[];
}

/** The pre- or post-assignments of a BPD activity: `target = value`, in order. */
export class TwMockAssignments {
  constructor(
    readonly source: TwMockScriptSource,
    readonly assignments: readonly TwMockAssignment[],
    readonly warnings: readonly string[],
  ) {}

  /** Evaluates each value and assigns it to its target, in order. */
  run(tw: Tw, options: RunOptions = {}): AssignmentsRunResult {
    const logs: LogEntry[] = [];
    const warnings = [...this.warnings];
    const done: AssignmentResult[] = [];
    const state = stateOf(tw);
    this.assignments.forEach((a, i) => {
      const source = this.at(i);
      const value = execute(tw, a.value, source, 'expression', options);
      const result = fromScript(value.value, state);
      const assigned = execute(tw, `${a.target} = __twMockValue;`, source, 'script', options, { __twMockValue: result });
      logs.push(...value.logs, ...assigned.logs);
      warnings.push(...value.warnings, ...assigned.warnings);
      done.push({ target: a.target, value: a.value, result });
    });
    return { logs, warnings, assignments: done };
  }

  /** Compiles every value and target without running them. */
  compile(): void {
    this.assignments.forEach((a, i) => {
      compile(a.value, this.at(i), 'expression');
      compile(`${a.target} = __twMockValue;`, this.at(i));
    });
  }

  private at(i: number): TwMockScriptSource {
    return { ...this.source, kind: `${this.source.kind}[${i + 1}]` };
  }
}

/** What a call step gave: the inputs passed (by parameter name) and the outputs written. */
export interface CallRunResult extends RunResult {
  /** The callee's name (or its id; the node's name when the export does not hold it). */
  service: string;
  inputs: Record<string, unknown>;
  /** The output mappings applied (a value given in returns). */
  outputs: Array<{ name: string; target: string; value: unknown }>;
}

/**
 * A call node, ready to run: its input mappings are evaluated in the
 * caller's tw as BAW passes them (an expression; a literal as its text; an
 * input with no mapping as null); the callee does not run. With `returns`
 * (output name → value) its output mappings write those values.
 */
export class TwMockCall {
  readonly inputs: readonly CallInput[];
  readonly outputs: readonly CallOutput[];

  constructor(
    readonly source: { object: string; node: string },
    readonly node: CallNode,
    readonly callee: TwxService | TwxProcess | undefined,
    readonly warnings: readonly string[],
  ) {
    const m = callMappingsOf(node, callee);
    this.inputs = m.inputs;
    this.outputs = m.outputs;
  }

  /** The name a test file and the snapshot give the call: the call node's name. */
  get name(): string {
    return this.node.name || this.node.id;
  }

  run(tw: Tw, options: RunOptions & { returns?: Record<string, unknown> } = {}): CallRunResult {
    const logs: LogEntry[] = [];
    const warnings = [...this.warnings];
    const inputs: Record<string, unknown> = {};
    const state = stateOf(tw);
    for (const input of this.inputs) {
      if (input.kind === 'notMapped') inputs[input.name] = null;
      else if (input.kind === 'literal') inputs[input.name] = input.value ?? '';
      else if (input.kind === 'unsupported') warnings.push(`${quote(this.name)}: the mapping of input ${quote(input.name)} has a form tw-mock does not read; it is not passed.`);
      else {
        const r = execute(tw, input.value ?? '', { ...this.source, kind: `inputMapping(${input.name})` }, 'expression', options);
        inputs[input.name] = fromScript(r.value, state);
        logs.push(...r.logs);
        warnings.push(...r.warnings);
      }
    }
    const outputs: CallRunResult['outputs'] = [];
    const returns = options.returns ?? {};
    for (const key of Object.keys(returns)) {
      if (!this.outputs.some((o) => o.name === key)) {
        warnings.push(`returns names ${quote(key)}, but ${quote(this.name)} maps no output of that name (${this.outputs.length > 0 ? `its outputs: ${this.outputs.map((o) => quote(o.name)).join(', ')}` : 'it maps no output'}).`);
      }
    }
    for (const o of this.outputs) {
      if (!Object.hasOwn(returns, o.name)) continue;
      const value = fromCaller(structuredClone(returns[o.name] ?? null), state);
      const r = execute(tw, `${o.target} = __twMockValue;`, { ...this.source, kind: `outputMapping(${o.name})` }, 'script', options, { __twMockValue: value });
      logs.push(...r.logs);
      warnings.push(...r.warnings);
      outputs.push({ name: o.name, target: o.target, value });
    }
    const service = this.callee?.name || this.node.calledElement?.id || this.name;
    return { service, inputs, outputs, logs, warnings };
  }

  /** Compiles every input expression and output target without running them. */
  compile(): void {
    for (const input of this.inputs) if (input.kind === 'expression') compile(input.value ?? '', { ...this.source, kind: `inputMapping(${input.name})` }, 'expression');
    for (const o of this.outputs) compile(`${o.target} = __twMockValue;`, { ...this.source, kind: `outputMapping(${o.name})` });
  }
}

/** An exclusive gateway of a service or a BPD. */
export class TwMockGateway {
  constructor(
    private readonly model: TwxService | TwxProcess,
    readonly node: Extract<TwxNode, { kind: 'gateway' }>,
    /** Service flows test conditions in conditionOrder; BPD conditions have no order. */
    readonly rules: 'service' | 'bpd',
    readonly warnings: readonly string[],
  ) {}

  /** The flow the gateway takes with this tw. */
  decide(tw: Tw, options: RunOptions = {}): GatewayDecision {
    const decision = decideGateway(this.model, this.node, this.rules, tw, options);
    return { ...decision, warnings: [...this.warnings, ...decision.warnings] };
  }

  /** Compiles every condition without evaluating it. */
  compile(): void {
    gatewayCompile(this.model, this.node);
  }
}
