// What the keyword search looks at, in one place. buildSearchIndex walks the
// model of the whole open file: every process (with the nodes inside its
// sub-processes), every service of a TWX export, called or not (its diagram,
// as the viewer draws it when the service is opened), and every business
// object. Who calls whom comes from src/model/callGraph; from it the index
// works out where each object is drawn and who calls each service and
// linked process: activities of processes and steps of services. It reads
// nothing new itself: processes come with the package, the service diagrams
// from the package's CalleeDiagramSource (cached there).
// Packed toolkits are read only with includeToolkits: then every BPD and
// service of each packed toolkit is indexed like the export's (after them),
// with its callers in the export and in the toolkits. Pure: no vscode.
//
// With showScripts off, script text (and a loop's expressions and
// conditions, which are code too) is not put in the index at all; the index
// only counts what it left out.

import { KIND_LABELS, loopTypeText } from '../model/labels';
import { buildCallGraph, isMissingCall, readServiceDiagrams, refKey, type CallNodeRef, type MissingCall } from '../model/callGraph';
import type { CalledElement, CallTarget, CoachSummary, DataMapping, DataParameter, FlowNode, Process, ProcessPackage, ProcessVariable, ServiceEntry } from '../model/model';
import { subProcessLevels } from '../model/subProcess';
import type { SearchCaller, SearchField, SearchGroup, SearchIndex, SearchLevel, SearchObject, SearchTarget } from './search';

export interface SearchIndexOptions {
  /** lanescope.showScripts: when false, no script text is indexed. */
  showScripts: boolean;
  /** Also index the BPDs and services of the packed toolkits (each toolkit is opened). */
  includeToolkits?: boolean;
}

/** The search object kind of a located object: a BPD is a process, anything else a service. */
const objectKindOf = (t: Pick<CallTarget, 'objectKind'>): 'process' | 'service' => (t.objectKind === 'bpd' ? 'process' : 'service');

class IndexBuilder {
  readonly objects: SearchObject[] = [];
  readonly groups: SearchGroup[] = [];
  readonly fields: SearchField[] = [];
  scriptsOmitted = 0;

  constructor(private readonly showScripts: boolean) {}

  object(o: SearchObject): number {
    this.objects.push(o);
    return this.objects.length - 1;
  }

  group(object: number, target: SearchTarget, kind: string, name: string, where: string[]): number {
    this.groups.push({ object, target, kind, name, where });
    return this.groups.length - 1;
  }

  add(group: number, label: string, text: string | undefined, extra: Pick<SearchField, 'isName' | 'dataField'> = {}): void {
    if (text === undefined || text.trim() === '') return;
    this.fields.push({ group, label, text, ...extra });
  }

  script(group: number, label: string, text: string | undefined): void {
    if (text === undefined || text.trim() === '') return;
    if (!this.showScripts) {
      this.scriptsOmitted++;
      return;
    }
    this.add(group, label, text);
  }
}

/** The search index of a whole package: processes, services and business objects. */
export async function buildSearchIndex(pkg: ProcessPackage, options: SearchIndexOptions): Promise<SearchIndex> {
  const b = new IndexBuilder(options.showScripts);
  const services = await readServiceDiagrams(pkg);
  const source = pkg.calleeDiagrams;
  const withToolkits = options.includeToolkits === true && (source?.toolkits?.().length ?? 0) > 0;
  const graph = await buildCallGraph(pkg, services, withToolkits ? { toolkits: true } : {});

  // A service opens below the first activity of a process that calls it, else on its own.
  const levelOf = (ref: CallNodeRef): SearchLevel => {
    if (ref.kind === 'process') return { processId: ref.id, below: [] };
    const c = graph.callers(ref).find((s) => s.from.kind === 'process');
    return c ? { processId: c.from.id, below: [...c.levels, ref.id] } : { serviceId: ref.id, below: [] };
  };
  const callersOf = (ref: CallNodeRef): SearchCaller[] =>
    graph.callers(ref).map((site) => {
      const owner = levelOf(site.from);
      return {
        via: site.from.kind,
        ownerId: site.from.id,
        ownerName: graph.node(site.from)?.name ?? site.from.id,
        nodeId: site.nodeId,
        name: site.name,
        levels: site.levels,
        level: { ...owner, below: [...owner.below, ...site.levels] },
      };
    });
  /**
   * The services and linked processes a diagram calls directly ("service:<id>",
   * "process:<id>"), which the "Shown process" scope takes in; with the
   * toolkits, also the toolkit objects it calls ("service:<entry>#<id>").
   */
  const callsOf = (ref: CallNodeRef) => {
    const keys = graph.callees(ref).map((s) => refKey(s.to));
    if (withToolkits) {
      for (const call of graph.outgoing(ref)) {
        const location = isMissingCall(call) ? call.missing.location : undefined;
        if (location?.toolkit) keys.push(`${objectKindOf(location)}:${location.key}`);
      }
    }
    return [...new Set(keys)].filter((k) => k !== refKey(ref));
  };

  for (const process of pkg.processes) {
    const ref: CallNodeRef = { kind: 'process', id: process.id };
    const callers = callersOf(ref);
    const o = b.object({
      kind: 'process',
      label: 'Process',
      name: process.name || process.id,
      id: process.id,
      levelId: process.originalId ?? process.id,
      ...(callers.length > 0 ? { calledBy: callers } : {}),
      level: levelOf(ref),
      calls: callsOf(ref),
    });
    indexProcess(b, o, process, 'Process');
  }

  for (const { entry, diagram } of services) {
    const ref: CallNodeRef = { kind: 'service', id: entry.id };
    const o = b.object({
      kind: 'service',
      label: entry.kind,
      name: entry.name,
      id: entry.id,
      levelId: entry.id,
      calledBy: callersOf(ref),
      openable: diagram !== undefined,
      ...(diagram ? { level: levelOf(ref), calls: callsOf(ref) } : {}),
    });
    if (diagram) {
      indexProcess(b, o, diagram, entry.kind);
    } else {
      const g = b.group(o, { type: 'root' }, entry.kind, entry.name, []);
      b.add(g, 'Name', entry.name, { isName: true });
    }
  }

  for (const t of pkg.dataTypes) {
    const o = b.object({ kind: 'dataType', label: 'Business object', name: t.name, id: t.name });
    const g = b.group(o, { type: 'dataType', name: t.name }, 'Business object', t.name, []);
    b.add(g, 'Name', t.name, { isName: true });
    b.add(g, 'Documentation', t.documentation);
    for (const f of t.fields) b.add(g, 'Field', `${f.name} : ${f.type}${f.list ? '[]' : ''}`, { dataField: f.name });
  }
  if (withToolkits) {
    /** The export's calls of a toolkit object, as callers. */
    const appCallers = (key: string): SearchCaller[] =>
      graph.toolkitCallers(key).map((site: MissingCall) => {
        const owner = levelOf(site.from);
        return {
          via: site.from.kind,
          ownerId: site.from.id,
          ownerName: graph.node(site.from)?.name ?? site.from.id,
          nodeId: site.nodeId,
          name: site.name,
          levels: site.levels,
          level: { ...owner, below: [...owner.below, ...site.levels] },
        };
      });
    /** A toolkit object opens below the first process of the export that calls it, else on its own. */
    const toolkitLevel = (key: string): SearchLevel => {
      const c = graph.toolkitCallers(key).find((s) => s.from.kind === 'process');
      return c ? { processId: c.from.id, below: [...c.levels, key] } : { serviceId: key, below: [] };
    };
    await indexToolkits(b, pkg, appCallers, toolkitLevel);
  }
  return {
    objects: b.objects,
    groups: b.groups,
    fields: b.fields,
    scriptsOmitted: b.scriptsOmitted,
    toolkitsNotSearched: (pkg.source.twx?.packedToolkits ?? 0) > 0 && !withToolkits,
    ...(withToolkits ? { toolkitsSearched: true as const } : {}),
  };
}

/**
 * The BPDs and services of every packed toolkit, after the export's
 * objects: each toolkit opened, each diagram read through the package's
 * source (as the viewer draws it) and indexed like the export's. Callers:
 * the export's calls of it, then the toolkits' (with their toolkit).
 */
async function indexToolkits(
  b: IndexBuilder,
  pkg: ProcessPackage,
  appCallers: (key: string) => SearchCaller[],
  toolkitLevel: (key: string) => SearchLevel,
): Promise<void> {
  const source = pkg.calleeDiagrams!;
  interface Item {
    entry: ServiceEntry;
    kind: 'process' | 'service';
    badge: string;
    diagram?: Process;
  }
  const items: Item[] = [];
  for (const t of source.toolkits?.() ?? []) {
    const contents = await source.toolkitContents?.(t.entry);
    if (!contents) continue;
    const badge = contents.toolkit.shortName ?? contents.toolkit.name;
    for (const [kind, list] of [['process', contents.processes], ['service', contents.services]] as const) {
      for (const entry of list) {
        const diagram = source.openability(entry.id).openable ? (await source.read(entry.id))?.process : undefined;
        items.push({ entry, kind, badge, ...(diagram ? { diagram } : {}) });
      }
    }
  }
  // Who calls each toolkit object from inside the toolkits, and what each toolkit diagram calls.
  const toolkitCallers = new Map<string, SearchCaller[]>();
  const calls = new Map<string, string[]>();
  for (const item of items) {
    if (!item.diagram) continue;
    const out: string[] = [];
    for (const n of item.diagram.nodes) {
      if (!n.calledElement) continue;
      const location = await source.locate?.(n.calledElement.id, item.entry.id);
      if (!location?.toolkit || location.key === item.entry.id) continue;
      out.push(`${objectKindOf(location)}:${location.key}`);
      const levels = subProcessLevels(item.diagram, n);
      const list = toolkitCallers.get(location.key) ?? [];
      list.push({
        via: item.kind,
        ownerId: item.entry.id,
        ownerName: item.entry.name,
        nodeId: n.id,
        name: n.name || n.id,
        levels,
        level: { serviceId: item.entry.id, below: [...levels] },
        toolkit: item.badge,
      });
      toolkitCallers.set(location.key, list);
    }
    calls.set(item.entry.id, [...new Set(out)]);
  }
  for (const item of items) {
    const key = item.entry.id;
    const callers = [...appCallers(key), ...(toolkitCallers.get(key) ?? [])];
    const o = b.object({
      kind: item.kind,
      label: item.entry.kind,
      name: item.entry.name,
      id: key,
      levelId: key,
      calledBy: callers,
      openable: item.diagram !== undefined,
      toolkit: item.badge,
      ...(item.diagram ? { level: toolkitLevel(key), calls: calls.get(key) ?? [] } : {}),
    });
    if (item.diagram) {
      indexProcess(b, o, item.diagram, item.entry.kind);
    } else {
      const g = b.group(o, { type: 'root' }, item.entry.kind, item.entry.name, []);
      b.add(g, 'Name', item.entry.name, { isName: true });
    }
  }
}

/** The nodes, flows and data of one diagram (a process or a service), as groups of object `o`. */
function indexProcess(b: IndexBuilder, o: number, process: Process, kindLabel: string): void {
  const nodeById = new Map(process.nodes.map((n) => [n.id, n]));
  const laneName = new Map([...process.lanes, ...process.nodes.flatMap((n) => n.lanes ?? [])].map((l) => [l.id, l.name]));
  const levelsOf = (node: FlowNode | undefined) => (node ? subProcessLevels(process, node) : []);
  /** Names of the sub-processes around a node, outermost first. */
  const whereOf = (node: FlowNode | undefined): string[] => {
    const names: string[] = [];
    const seen = new Set<string>();
    let parent = node?.parentId !== undefined ? nodeById.get(node.parentId) : undefined;
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      names.unshift(parent.name || parent.id);
      parent = parent.parentId !== undefined ? nodeById.get(parent.parentId) : undefined;
    }
    return names;
  };

  for (const node of process.nodes) {
    const g = b.group(o, { type: 'node', id: node.id, levels: levelsOf(node) }, KIND_LABELS[node.kind], node.name, whereOf(node));
    b.add(g, 'Name', node.name, { isName: true });
    b.add(g, 'Documentation', node.documentation);
    b.add(g, 'Lane', node.laneId !== undefined ? laneName.get(node.laneId) : undefined);
    b.add(g, 'Performer', node.performer);
    if (node.calledElement) b.add(g, 'Calls', calledName(node.calledElement));
    b.script(g, 'Script', node.script?.text);
    addParameters(b, g, node.inputs, node.outputs, node.inputMappings, node.outputMappings);
    if (node.userTask) {
      b.add(g, 'Assignment', node.userTask.assignment);
      b.add(g, 'Priority', node.userTask.priority);
      b.add(g, 'Due date', node.userTask.dueDate);
      b.add(g, 'Subject', node.userTask.subject);
    }
    if (node.timer) b.add(g, 'Timer', node.timer.unit ? `${node.timer.duration} ${node.timer.unit}` : node.timer.duration);
    if (node.restOperation) {
      b.add(g, 'REST service', node.restOperation.service);
      b.add(g, 'Operation', node.restOperation.operation);
    }
    if (node.coach) addCoach(b, g, node.coach);
    b.add(g, 'Event', node.eventType);
    b.add(g, 'Catches', node.errorEvent?.errorCode);
    if (node.loop) {
      b.add(g, 'Loop', loopTypeText(node.loop));
      // A loop's expressions and conditions are code: indexed like scripts.
      if (node.loop.kind === 'standard') {
        b.script(g, 'Loop maximum', node.loop.maximum);
        b.script(g, 'Loop condition', node.loop.condition);
      } else if (node.loop.kind === 'multiInstance') {
        b.script(g, 'Loop instances', node.loop.instances);
        b.script(g, 'Completion condition', node.loop.completionCondition);
      }
    }
  }

  for (const flow of process.flows) {
    const source = nodeById.get(flow.sourceId);
    const g = b.group(o, { type: 'flow', id: flow.id, levels: levelsOf(source) }, flow.isDefault ? 'Default flow' : 'Sequence flow', flow.name, whereOf(source));
    b.add(g, 'Name', flow.name, { isName: true });
    b.add(g, 'Condition', flow.condition);
  }

  const g = b.group(o, { type: 'root' }, kindLabel, process.name, []);
  b.add(g, 'Name', process.name, { isName: true });
  b.add(g, 'Documentation', process.documentation);
  for (const v of process.variables ?? []) b.add(g, 'Variable', variableText(v));
  for (const p of process.inputs ?? []) b.add(g, 'Input', parameterText(p));
  for (const p of process.outputs ?? []) b.add(g, 'Output', parameterText(p));
}

/** A call's mappings (every parameter of the callee) replace its plain parameter list, as in the panel. */
function addParameters(
  b: IndexBuilder,
  g: number,
  inputs: DataParameter[],
  outputs: DataParameter[],
  inputMappings: DataMapping[] | undefined,
  outputMappings: DataMapping[] | undefined,
): void {
  if (inputMappings) for (const m of inputMappings) b.add(g, 'Input mapping', inputMappingText(m));
  else for (const p of inputs) b.add(g, 'Input', parameterText(p));
  if (outputMappings) for (const m of outputMappings) b.add(g, 'Output mapping', outputMappingText(m));
  else for (const p of outputs) b.add(g, 'Output', parameterText(p));
}

function addCoach(b: IndexBuilder, g: number, coach: CoachSummary): void {
  for (const k of coach.controls) {
    b.add(g, 'Control', k.label ?? k.id);
    b.add(g, 'Control type', k.type);
    b.add(g, 'Binding', k.binding);
  }
}

function calledName(c: CalledElement): string {
  return c.name ?? c.id;
}

/** "customerId = tw.local.order.customerId", "customerId: not mapped". */
function inputMappingText(m: DataMapping): string {
  if (!m.mapped) return `${m.parameter}: not mapped`;
  return `${m.parameter} = ${m.literal ? `"${m.value ?? ''}"` : (m.value ?? '')}`;
}

/** "result → tw.local.result", "result: not mapped". */
function outputMappingText(m: DataMapping): string {
  return m.mapped ? `${m.parameter} → ${m.value ?? ''}` : `${m.parameter}: not mapped`;
}

function parameterText(p: DataParameter): string {
  const type = p.typeName ?? p.typeRef;
  return `${p.name || p.id}${type ? ` : ${type}${p.isCollection ? '[]' : ''}` : ''}`;
}

function variableText(v: ProcessVariable): string {
  const type = v.typeName ?? v.typeRef;
  const base = `${v.name}${type ? ` : ${type}${v.isCollection ? '[]' : ''}` : ''}`;
  return v.defaultValue !== undefined ? `${base} = ${v.defaultValue}` : base;
}
