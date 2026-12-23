// What a service or a BPD does, from the analysis of each of its scripts
// (analyze.ts): its declared inputs, the paths its scripts read that have no
// value (not an input, no default: "needs a value"), the outputs written, the
// EPVs and environment variables used, the services called, the BPM errors
// thrown, the tw.system paths read, and its exclusive gateways with their
// conditions. `tw-mock scaffold` writes its test files from it.

import type { TwxFlow, TwxNode, TwxProcess, TwxService, TwxVariable } from 'twx-kit';
import { analyzeScript, type PathHint, type ScriptAnalysis } from './analyze';
import type { TypeRegistry } from './objects';
import { typeNameOf } from './objects';

/** A script of the object, analysed. */
export interface AnalysedScript {
  /** script: a server script task; preAssignment / postAssignment: a service's pre/post script or a BPD's assignment list; condition: a flow condition. */
  kind: 'script' | 'preAssignment' | 'postAssignment' | 'condition';
  node: { name: string; id: string };
  /** For a condition: the flow. */
  flow?: { name: string; id: string };
  text: string;
  analysis: ScriptAnalysis;
}

/** A declared variable. */
export interface VariableSummary {
  name: string;
  role: 'input' | 'output' | 'private';
  /** The type's name (a System Data type or a business object); undefined when unknown. */
  type?: string;
  /** The type's id, for business objects. */
  typeId?: string;
  isList: boolean;
  hasDefault: boolean;
  defaultValue?: string;
}

/** A tw.local path a script reads before anything writes it, with no input or default behind it. */
export interface NeedsValue {
  /** e.g. "tw.local.amount" or "tw.local.order.total". */
  path: string;
  /** The variable: "amount". */
  root: string;
  /** The declared variable, when it is one (an output or a private variable without a default). */
  declared?: VariableSummary;
  /** The scripts that read it first (node names; "<gateway> condition" for a condition). */
  readBy: string[];
  hints: PathHint[];
  literals: Array<string | number | boolean | null>;
}

/** A flow leaving an exclusive gateway. */
export interface GatewayFlowSummary {
  id: string;
  name: string;
  targetId: string;
  targetName: string;
  /** The condition as written; undefined when the flow has none (or an empty one). */
  condition?: string;
  isDefault: boolean;
  /** Service flows: the test order. */
  conditionOrder?: number;
}

/** An exclusive gateway with at least one condition. */
export interface GatewaySummary {
  id: string;
  name: string;
  flows: GatewayFlowSummary[];
}

/** What one service or BPD does. */
export interface ObjectSummary {
  kind: 'service' | 'bpd';
  name: string;
  id: string;
  serviceType?: TwxService['serviceType'];
  inputs: VariableSummary[];
  outputs: VariableSummary[];
  variables: VariableSummary[];
  needsValue: NeedsValue[];
  /** Declared outputs a script writes. */
  outputsWritten: string[];
  /** tw.epv.<epv>.<variable> paths read. */
  epvs: string[];
  /** tw.env.<name> paths read. */
  envs: string[];
  /** Services called with executeServiceByName (literal names), with what the scripts read of each result. */
  services: Array<{ name: string; reads: string[][]; by: string[] }>;
  dynamicServices: boolean;
  errorCodes: Array<{ code: string; by: string[] }>;
  dynamicErrorCodes: boolean;
  /** tw.system paths read (not called), beyond process.instanceId and process.name in a BPD. */
  system: string[];
  unmocked: Array<{ api: string; by: string[] }>;
  gateways: GatewaySummary[];
  scripts: AnalysedScript[];
}

/** tw.system paths every tw of a BPD has (DEFAULT_SYSTEM and the runner's process.name); a service flow has none (tw.system.process is undefined there, as on BAW). */
const SYSTEM_GIVEN = new Set(['tw.system.process', 'tw.system.process.instanceId', 'tw.system.process.name']);

type PrePostNode = TwxNode & {
  script?: { kind: string; text: string };
  preAssignment?: { text: string };
  postAssignment?: { text: string };
  preAssignments?: Array<{ target: string; value: string }>;
  postAssignments?: Array<{ target: string; value: string }>;
};

/** A server script, pre/post script or assignment list of an object: what a scenario step runs. */
export interface StepScript {
  kind: 'script' | 'preAssignment' | 'postAssignment';
  node: { name: string; id: string };
  /** The text (a BPD assignment list as "target = value;" lines). */
  text: string;
  /** The kind analyzeScript reads it as. */
  analysisKind: string;
}

/** Every server script, pre/post script and BPD assignment list of an object that is not empty, in node order (pre, script, post); none for a client-side human service. */
export function stepScriptsOf(model: TwxService | TwxProcess): StepScript[] {
  const out: StepScript[] = [];
  if (model.kind === 'service' && model.serviceType === 'clientSideHumanService') return out;
  for (const n of model.nodes as PrePostNode[]) {
    const node = { name: n.name, id: n.id };
    const add = (kind: StepScript['kind'], text: string, analysisKind: string) => {
      if (text.trim() !== '') out.push({ kind, node, text, analysisKind });
    };
    if (model.kind === 'service') {
      if (n.preAssignment) add('preAssignment', n.preAssignment.text, 'preAssignment');
    } else if (n.preAssignments?.length) {
      add('preAssignment', assignmentText(n.preAssignments), 'preAssignments');
    }
    if (n.kind === 'script' && n.script?.kind === 'server') add('script', n.script.text, 'server');
    if (model.kind === 'service') {
      if (n.postAssignment) add('postAssignment', n.postAssignment.text, 'postAssignment');
    } else if (n.postAssignments?.length) {
      add('postAssignment', assignmentText(n.postAssignments), 'postAssignments');
    }
  }
  return out;
}

/** Every server script, pre/post script or assignment list and exclusive gateway condition of an object, analysed, in node order then flow order. */
export function analysedScriptsOf(model: TwxService | TwxProcess): AnalysedScript[] {
  if (model.kind === 'service' && model.serviceType === 'clientSideHumanService') return [];
  const out: AnalysedScript[] = stepScriptsOf(model).map((s) => ({ kind: s.kind, node: s.node, text: s.text, analysis: analyzeScript(s.text, s.analysisKind) }));
  for (const g of model.nodes) {
    if (g.kind !== 'gateway' || g.gatewayType !== 'exclusive') continue;
    for (const f of model.flows) {
      if (f.sourceId !== g.id || !conditionOf(f)) continue;
      out.push({ kind: 'condition', node: { name: g.name, id: g.id }, flow: { name: f.name, id: f.id }, text: f.condition!.text, analysis: analyzeScript(f.condition!.text, 'flowCondition') });
    }
  }
  return out;
}

/**
 * The nodes on the shortest way from a start event (of the same scope: the
 * object, or the sub-process the node is in) to a node, the node left out;
 * empty when no flow leads there.
 */
export function wayTo(model: TwxService | TwxProcess, nodeId: string): TwxNode[] {
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const target = nodes.get(nodeId) as (TwxNode & { parentId?: string }) | undefined;
  if (!target) return [];
  const starts = model.nodes.filter((n) => n.kind === 'event' && n.position === 'start' && (n as { parentId?: string }).parentId === target.parentId);
  const next = new Map<string, string[]>();
  for (const f of model.flows) next.set(f.sourceId, [...(next.get(f.sourceId) ?? []), f.targetId]);
  const from = new Map<string, string | undefined>();
  const queue = starts.map((n) => n.id);
  for (const id of queue) from.set(id, undefined);
  for (let i = 0; i < queue.length && !from.has(nodeId); i++) {
    for (const t of next.get(queue[i]) ?? []) {
      if (from.has(t)) continue;
      from.set(t, queue[i]);
      queue.push(t);
    }
  }
  if (!from.has(nodeId) || starts.some((n) => n.id === nodeId)) return [];
  const way: TwxNode[] = [];
  for (let at = from.get(nodeId); at !== undefined; at = from.get(at)) way.unshift(nodes.get(at) as TwxNode);
  return way;
}

/** BPD assignments as one program: "target = value;" lines (as `tw-mock extract` writes them). */
function assignmentText(list: ReadonlyArray<{ target: string; value: string }>): string {
  return list.map((a) => `${a.target} = ${a.value};`).join('\n');
}

/** A flow's condition; an empty one counts as none (as the gateway runner). */
export function conditionOf(flow: TwxFlow): string | undefined {
  return flow.condition && flow.condition.text.trim() !== '' ? flow.condition.text : undefined;
}

/** The exclusive gateways of an object that have at least one condition. */
export function gatewaysOf(model: TwxService | TwxProcess): GatewaySummary[] {
  const names = new Map(model.nodes.map((n) => [n.id, n.name]));
  const out: GatewaySummary[] = [];
  for (const g of model.nodes) {
    if (g.kind !== 'gateway' || g.gatewayType !== 'exclusive') continue;
    const flows = model.flows
      .filter((f) => f.sourceId === g.id)
      .map((f) => {
        const condition = conditionOf(f);
        return {
          id: f.id,
          name: f.name,
          targetId: f.targetId,
          targetName: names.get(f.targetId) ?? '',
          ...(condition !== undefined ? { condition } : {}),
          isDefault: f.isDefault || f.id === g.defaultFlowId,
          ...(f.conditionOrder !== undefined ? { conditionOrder: f.conditionOrder } : {}),
        };
      });
    if (flows.some((f) => f.condition !== undefined)) out.push({ id: g.id, name: g.name, flows });
  }
  return out;
}

function variableSummary(v: TwxVariable, role: VariableSummary['role'], registry: TypeRegistry | undefined): VariableSummary {
  const type = registry ? typeNameOf(registry, v.type) : undefined;
  const bo = registry && v.type ? registry.byId.get(v.type.id) : undefined;
  return {
    name: v.name,
    role,
    ...(type !== undefined ? { type } : {}),
    ...(bo ? { typeId: bo.id } : {}),
    isList: v.isList,
    hasDefault: v.hasDefault && v.defaultValue !== undefined && v.defaultValue.trim() !== '',
    ...(v.defaultValue !== undefined && v.defaultValue.trim() !== '' ? { defaultValue: v.defaultValue } : {}),
  };
}

const holderLabel = (s: AnalysedScript) =>
  s.kind === 'condition' ? `${s.node.name || s.node.id} condition` : s.kind === 'script' ? s.node.name || s.node.id : `${s.node.name || s.node.id} ${s.kind === 'preAssignment' ? 'pre' : 'post'}-assignment`;

/** The summary of one service or BPD. `registry` names the types (loadTwx's app.registry). */
export function summarizeObject(model: TwxService | TwxProcess, registry?: TypeRegistry): ObjectSummary {
  const inputs = model.inputs.map((v) => variableSummary(v, 'input', registry));
  const outputs = model.outputs.map((v) => variableSummary(v, 'output', registry));
  const variables = model.variables.map((v) => variableSummary(v, 'private', registry));
  const declared = new Map<string, VariableSummary>();
  // A name declared twice: an input wins (the caller's value), else the one with a default.
  for (const v of [...variables, ...outputs, ...inputs]) {
    const prev = declared.get(v.name);
    if (!prev || v.role === 'input' || (v.hasDefault && prev.role !== 'input')) declared.set(v.name, v);
  }
  const hasValue = (root: string) => {
    const all = [...inputs, ...outputs, ...variables].filter((v) => v.name === root);
    return all.some((v) => v.role === 'input' || v.hasDefault);
  };
  const scripts = analysedScriptsOf(model);
  // A condition reads what the scripts on the way to its gateway wrote: that is not a value the test must give.
  const writtenOnTheWay = new Map<string, Set<string>>();
  for (const s of scripts) {
    if (s.kind !== 'condition' || writtenOnTheWay.has(s.node.id)) continue;
    const way = new Set(wayTo(model, s.node.id).map((n) => n.id));
    const roots = new Set<string>();
    for (const x of scripts) if (x.kind !== 'condition' && way.has(x.node.id)) for (const p of x.analysis.paths) if (p.namespace === 'local' && p.written) roots.add(p.path.split('.')[2]);
    writtenOnTheWay.set(s.node.id, roots);
  }
  const needs = new Map<string, NeedsValue>();
  const outputsWritten = new Set<string>();
  const epvs = new Set<string>();
  const envs = new Set<string>();
  const services = new Map<string, { name: string; reads: string[][]; by: string[] }>();
  const errorCodes = new Map<string, string[]>();
  const system = new Set<string>();
  const unmocked = new Map<string, string[]>();
  let dynamicServices = false;
  let dynamicErrorCodes = false;
  const push = (list: string[], v: string) => {
    if (!list.includes(v)) list.push(v);
  };
  for (const s of scripts) {
    const a = s.analysis;
    const by = holderLabel(s);
    for (const p of a.paths) {
      if (p.namespace === 'epv') epvs.add(p.path);
      if (p.namespace === 'env') envs.add(p.path);
      if (p.namespace !== 'local' || p.access === 'dynamic') continue;
      const root = p.path.split('.')[2];
      if (p.written && outputs.some((o) => o.name === root)) outputsWritten.add(root);
      if (p.access !== 'read' || hasValue(root)) continue;
      if (s.kind === 'condition' && writtenOnTheWay.get(s.node.id)?.has(root)) continue;
      const entry = needs.get(p.path) ?? { path: p.path, root, ...(declared.has(root) ? { declared: declared.get(root) } : {}), readBy: [], hints: [], literals: [] };
      push(entry.readBy, by);
      for (const h of p.hints) if (!entry.hints.includes(h)) entry.hints.push(h);
      for (const l of p.literals) if (!entry.literals.includes(l)) entry.literals.push(l);
      needs.set(p.path, entry);
    }
    for (const name of a.services) {
      const entry = services.get(name) ?? { name, reads: [], by: [] };
      push(entry.by, by);
      for (const r of a.serviceResults[name] ?? []) if (!entry.reads.some((x) => x.join('.') === r.join('.'))) entry.reads.push(r);
      services.set(name, entry);
    }
    dynamicServices ||= a.dynamicServices;
    dynamicErrorCodes ||= a.dynamicErrorCodes;
    for (const code of a.errorCodes) push(errorCodes.get(code) ?? (errorCodes.set(code, []).get(code) as string[]), by);
    for (const p of a.system) if (model.kind === 'service' || !SYSTEM_GIVEN.has(p)) system.add(p);
    for (const u of a.unmocked) push(unmocked.get(u.api) ?? (unmocked.set(u.api, []).get(u.api) as string[]), by);
  }
  // A deeper path covers a shorter one of the same variable (tw.local.order.total covers tw.local.order).
  const needsValue = [...needs.values()].filter((n) => ![...needs.keys()].some((k) => k !== n.path && k.startsWith(`${n.path}.`)));
  return {
    kind: model.kind === 'service' ? 'service' : 'bpd',
    name: model.name,
    id: model.id,
    ...(model.kind === 'service' ? { serviceType: model.serviceType } : {}),
    inputs,
    outputs,
    variables,
    needsValue,
    outputsWritten: outputs.map((o) => o.name).filter((n) => outputsWritten.has(n)),
    epvs: [...epvs],
    envs: [...envs],
    services: [...services.values()],
    dynamicServices,
    errorCodes: [...errorCodes.entries()].map(([code, by]) => ({ code, by })),
    dynamicErrorCodes,
    system: [...system].filter((p) => ![...system].some((q) => q !== p && q.startsWith(`${p}.`))),
    unmocked: [...unmocked.entries()].map(([api, by]) => ({ api, by })),
    gateways: gatewaysOf(model),
    scripts,
  };
}
