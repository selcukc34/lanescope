// The data flow of one service or BPD: which step writes a tw.local path that
// a later step reads. A step is what a test case runs: a server script, the
// pre- or post-assignments of a node, or the conditions of an exclusive
// gateway. What each step reads and writes comes from analyzeScript.
//
//   links      writer → reader, for every pair where the reader reads a path
//              the writer writes (or a part of it, or a path that holds it:
//              tw.local.order and tw.local.order.total are linked both ways)
//              and the reader can run after the writer: in the same node
//              after it (pre, script, post), or in a node the flows lead to
//              from the writer's node (loops included, each node visited once)
//
//   calls      a call node (a nested service call, a BPD activity that calls a
//              service or a BPD) is a step too: it reads what its input
//              mappings read (an expression; a literal or an unmapped input
//              reads nothing) and writes the targets of its output mappings
//              (when a test gives the callee's results with returns)
//
// Not followed (see docs/design.md, "Data flow"): a path a later step writes
// again before the reader (the link is kept: the reader may see either);
// dynamic access (tw.local[name], tw.local as a value), which links nothing;
// what the callee of a call does inside (v2).

import type { TwxNode, TwxProcess, TwxService } from 'twx-kit';
import { analyzeScript, type ScriptAnalysis } from './analyze';
import { callMappingsOf, type CallNode } from './callMappings';
import type { StepKind } from './scenario';
import { analysedScriptsOf, wayTo, type AnalysedScript } from './summary';

/** One step of an object, with the tw.local paths it reads and writes. */
export interface DataFlowStep {
  kind: StepKind;
  node: { name: string; id: string };
  /** tw.local paths the step reads before it writes them (its inputs), in the order of the text. */
  reads: string[];
  /** tw.local paths the step writes. */
  writes: string[];
  /** The step uses tw.local[<name>] or tw.local as a value: what it reads or writes is not known (no link for it). */
  dynamic: boolean;
  /** A call: each input and the tw.local paths its mapping reads (a literal or an unmapped input: none). */
  inputs?: Array<{ name: string; kind: 'expression' | 'literal' | 'notMapped' | 'unsupported'; reads: string[] }>;
  /** A call: each output and the tw.local target it writes. */
  outputs?: Array<{ name: string; target: string }>;
}

/** A writer → reader pair: the reader reads what the writer wrote. */
export interface DataFlowLink {
  writer: DataFlowStep;
  reader: DataFlowStep;
  /** The paths the writer writes that the reader reads (the writer's spelling), in the writer's order. */
  paths: string[];
}

export interface DataFlow {
  kind: 'service' | 'bpd';
  name: string;
  id: string;
  /** Every step in node order (pre, script, post, gateway). */
  steps: DataFlowStep[];
  /** In writer order, then reader order. */
  links: DataFlowLink[];
}

/** The order of steps inside one node. */
const ORDER: Readonly<Record<StepKind, number>> = { preAssignment: 0, script: 1, call: 1, postAssignment: 2, gateway: 3 };

/** True when one path holds the other (or they are the same): tw.local.order and tw.local.order.total. */
export function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
}

/** The model of a service or BPD, or of what app.service / app.process returned. */
type Modelled = TwxService | TwxProcess | { model: TwxService | TwxProcess };

const modelOf = (object: Modelled): TwxService | TwxProcess => ('nodes' in object ? object : object.model);

/** A call node as the steps see it: one analysed text per input expression and per output target. */
interface CallScript {
  kind: 'call';
  node: { name: string; id: string };
  inputs: Array<{ name: string; kind: 'expression' | 'literal' | 'notMapped' | 'unsupported'; analysis?: ScriptAnalysis }>;
  outputs: Array<{ name: string; target: string; analysis: ScriptAnalysis }>;
}

/** The call nodes of an object with their mappings analysed (none for a client-side human service). */
export function callScriptsOf(model: TwxService | TwxProcess, calleeOf?: (node: CallNode) => TwxService | TwxProcess | undefined): CallScript[] {
  if (model.kind === 'service' && model.serviceType === 'clientSideHumanService') return [];
  const out: CallScript[] = [];
  for (const n of model.nodes) {
    if (n.kind !== 'call') continue;
    const m = callMappingsOf(n, calleeOf?.(n));
    out.push({
      kind: 'call',
      node: { name: n.name, id: n.id },
      inputs: m.inputs.map((i) => ({ name: i.name, kind: i.kind, ...(i.kind === 'expression' ? { analysis: analyzeScript(i.value ?? '', 'default') } : {}) })),
      outputs: m.outputs.map((o) => ({ name: o.name, target: o.target, analysis: analyzeScript(`${o.target} = null;`, 'server') })),
    });
  }
  return out;
}

export interface DataFlowOptions {
  /** Names a call's parameters from the callee's signature (app.calleeOf); without it, from what the export writes. */
  calleeOf?: (node: CallNode) => TwxService | TwxProcess | undefined;
}

/** The data flow of a service or BPD (a model, or what app.service / app.process returned). */
export function dataFlow(object: Modelled, options: DataFlowOptions = {}): DataFlow {
  const model = modelOf(object);
  const own = 'nodes' in object ? undefined : (object as { calleeOf?: (node: CallNode) => TwxService | TwxProcess | undefined }).calleeOf;
  const calleeOf = options.calleeOf ?? (own ? (node: CallNode) => own.call(object, node) : undefined);
  const steps = stepsOf([...analysedScriptsOf(model), ...callScriptsOf(model, calleeOf)], model.nodes);
  const reach = reachability(model);
  const links: DataFlowLink[] = [];
  for (const writer of steps) {
    if (writer.writes.length === 0) continue;
    for (const reader of steps) {
      if (reader === writer || reader.reads.length === 0) continue;
      const paths = writer.writes.filter((w) => reader.reads.some((r) => pathsOverlap(w, r)));
      if (paths.length === 0 || !canFollow(writer, reader, reach)) continue;
      links.push({ writer, reader, paths });
    }
  }
  return { kind: model.kind === 'service' ? 'service' : 'bpd', name: model.name, id: model.id, steps, links };
}

/** The steps of an object from its analysed scripts: a gateway's conditions are one step. */
function stepsOf(scripts: ReadonlyArray<AnalysedScript | CallScript>, nodes: readonly TwxNode[]): DataFlowStep[] {
  const out: DataFlowStep[] = [];
  const gateways = new Map<string, DataFlowStep>();
  const addPaths = (step: DataFlowStep, a: ScriptAnalysis) => {
    for (const p of a.paths) {
      if (p.namespace !== 'local') continue;
      if (p.access === 'dynamic') {
        step.dynamic = true;
        continue;
      }
      if (p.access === 'read' && !step.reads.includes(p.path)) step.reads.push(p.path);
      if (p.written && !step.writes.includes(p.path)) step.writes.push(p.path);
    }
  };
  for (const s of scripts) {
    if (s.kind === 'call') {
      const step: DataFlowStep = { kind: 'call', node: s.node, reads: [], writes: [], dynamic: false, inputs: [], outputs: [] };
      for (const i of s.inputs) {
        if (i.analysis) addPaths(step, i.analysis);
        const reads = i.analysis ? i.analysis.paths.filter((p) => p.namespace === 'local' && p.access === 'read').map((p) => p.path) : [];
        step.inputs?.push({ name: i.name, kind: i.kind, reads: [...new Set(reads)] });
      }
      for (const o of s.outputs) {
        addPaths(step, o.analysis);
        step.outputs?.push({ name: o.name, target: o.target });
      }
      out.push(step);
      continue;
    }
    let step: DataFlowStep;
    if (s.kind === 'condition') {
      const existing = gateways.get(s.node.id);
      if (existing) step = existing;
      else {
        step = { kind: 'gateway', node: s.node, reads: [], writes: [], dynamic: false };
        gateways.set(s.node.id, step);
        out.push(step);
      }
    } else {
      step = { kind: s.kind, node: s.node, reads: [], writes: [], dynamic: false };
      out.push(step);
    }
    addPaths(step, s.analysis);
  }
  // Node order as the model lists the nodes (analysedScriptsOf puts the conditions last), then pre, script, post.
  const index = new Map(nodes.map((n, i) => [n.id, i] as const));
  return out.sort((a, b) => (index.get(a.node.id) ?? 0) - (index.get(b.node.id) ?? 0) || ORDER[a.kind] - ORDER[b.kind]);
}

/** The nodes each node leads to through one flow or more (itself only on a loop). */
function reachability(model: TwxService | TwxProcess): (from: string) => ReadonlySet<string> {
  const next = new Map<string, string[]>();
  for (const f of model.flows) next.set(f.sourceId, [...(next.get(f.sourceId) ?? []), f.targetId]);
  const cache = new Map<string, Set<string>>();
  return (from) => {
    const hit = cache.get(from);
    if (hit) return hit;
    const seen = new Set<string>();
    const queue = [...(next.get(from) ?? [])];
    while (queue.length > 0) {
      const id = queue.shift() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(next.get(id) ?? []));
    }
    cache.set(from, seen);
    return seen;
  };
}

/** The reader can run after the writer: later in the same node, or in a node the flows lead to. */
function canFollow(writer: DataFlowStep, reader: DataFlowStep, reach: (from: string) => ReadonlySet<string>): boolean {
  if (writer.node.id === reader.node.id && ORDER[reader.kind] > ORDER[writer.kind]) return true;
  return reach(writer.node.id).has(reader.node.id);
}

/** The same step (kind and node id). */
export const sameStep = (a: { kind: string; node: { id: string } }, b: { kind: string; node: { id: string } }) => a.kind === b.kind && a.node.id === b.node.id;

/**
 * The nodes of a run from a start event through the writer's node to the
 * reader's node (both included, in order; a node twice on a loop), on the
 * shortest way to the writer and then the shortest way on to the reader.
 * Undefined when no start event leads to the writer or no flow from it to the reader.
 */
export function chainWay(model: TwxService | TwxProcess, writer: DataFlowStep, reader: DataFlowStep): TwxNode[] | undefined {
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const writerNode = nodes.get(writer.node.id);
  if (!writerNode) return undefined;
  const before = wayTo(model, writer.node.id);
  if (before.length === 0) return undefined;
  if (writer.node.id === reader.node.id && ORDER[reader.kind] > ORDER[writer.kind]) return [...before, writerNode];
  const next = new Map<string, string[]>();
  for (const f of model.flows) next.set(f.sourceId, [...(next.get(f.sourceId) ?? []), f.targetId]);
  // Breadth first from the writer's successors to the reader's node (which may be the writer's node, on a loop).
  const from = new Map<string, string>();
  const queue: string[] = [];
  for (const t of next.get(writer.node.id) ?? []) {
    if (from.has(t)) continue;
    from.set(t, writer.node.id);
    queue.push(t);
  }
  for (let i = 0; i < queue.length && !from.has(`${reader.node.id}`); i++) {
    for (const t of next.get(queue[i]) ?? []) {
      if (from.has(t)) continue;
      from.set(t, queue[i]);
      queue.push(t);
    }
  }
  if (!from.has(reader.node.id)) return undefined;
  const after: TwxNode[] = [];
  for (let at: string = reader.node.id; ; at = from.get(at) as string) {
    after.unshift(nodes.get(at) as TwxNode);
    if (from.get(at) === writer.node.id) break;
  }
  return [...before, writerNode, ...after];
}

export { ORDER as STEP_ORDER };
