// Converts a BPD of a TWX export, read by twx-kit into TwxProcess, into a
// Process of the shared model. twx-kit reads both models of the BPD object
// (the BPMN2 model and the classic pool > lane > flowObject model, see its
// bpdReader); this side decides what the viewer shows:
//
//   kinds             FlowNodeKind by element (and activityType of a call); a
//                     BAW system task is drawn as a task with a service type,
//                     as Bob writes it
//   lanes             twx-kit's lanes; their bands (Lane.bounds) stacked from
//                     y 0 when every lane has a height and the classic model
//                     has lanes, the pool's width as their width
//   bounds            classic position (relative to its lane) + the tops of
//                     the lanes above; size from nodeVisualInfo, else the
//                     default size of the kind (nodeSize). A boundary event
//                     takes x,y from nodeVisualInfo. Nodes inside a
//                     sub-process are placed in its own diagram.
//   performer         a user task that BAW assigns to the users of its lane
//   default flows     kept only on gateways (BAW also writes them on
//                     activities and events)
//   activity details  user task settings, timers, scripts, call mappings and
//                     signatures, variables and parameters (./convert)
//   loops             of tasks, calls and sub-processes (./convert toLoop)
//
// Pre/post assignments, activity conditions, message definitions and
// EPV links are in the raw model but not shown. Shapes not seen in a real
// export are not guessed at: they are reported as warnings and left out.

import { docText, type TwxCallNode, type TwxEventNode, type TwxLane, type TwxLaneDiagram, type TwxNode, type TwxProcess } from 'twx-kit/core';
import { nodeSize } from '../model/nodeSize';
import type { Flow, FlowNode, FlowNodeKind, Lane, Process, TimerSettings, UserTaskSettings } from '../model/model';
import type { TwxConversion } from './context';
import { callMappings, NON_FLOW_ELEMENTS, parametersOf, toDataParameter, toLoop, toScript, toVariable } from './convert';
import { setPorts, visualBounds, withXmlIds } from './diagram';

export { portLocation } from './diagram';

export type BpdReadResult =
  | { kind: 'process'; process: Process; warnings: string[] }
  /** An embedded (event) subprocess saved as an object of its own: its nodes are part of its parent BPD. */
  | { kind: 'embedded'; parentId: string }
  | { kind: 'skipped'; warning: string }
  /** The object, or the BPMN2 model inside it, has a DOCTYPE: rejected, never parsed. */
  | { kind: 'rejected'; reason: 'doctype' };

const EVENTS: Readonly<Record<string, FlowNodeKind>> = {
  startEvent: 'startEvent',
  endEvent: 'endEvent',
  intermediateCatchEvent: 'intermediateEvent',
  intermediateThrowEvent: 'intermediateEvent',
  boundaryEvent: 'intermediateEvent',
};

const GATEWAYS: Readonly<Record<string, FlowNodeKind>> = {
  exclusiveGateway: 'exclusiveGateway',
  parallelGateway: 'parallelGateway',
  inclusiveGateway: 'inclusiveGateway',
  eventBasedGateway: 'eventBasedGateway',
};

/** BPMN2 task elements other than callActivity. */
const TASKS: Readonly<Record<string, FlowNodeKind>> = {
  scriptTask: 'scriptTask',
  userTask: 'userTask',
  serviceTask: 'serviceTask',
  sendTask: 'serviceTask',
  receiveTask: 'serviceTask',
  businessRuleTask: 'task',
  task: 'task',
  manualTask: 'task',
};

const SUB_PROCESSES = new Set(['subProcess', 'adHocSubProcess', 'transaction']);

/**
 * callActivity extensionElements/activityType values.
 * A BAW system task is drawn as a task with a service type, as Bob writes it
 * (bpmn:Task with icp:serviceType), so both inputs give the same diagram.
 */
const ACTIVITY_TYPES: Readonly<Record<string, FlowNodeKind>> = {
  UserTask: 'userTask',
  InlineUserTask: 'userTask',
  ServiceTask: 'task',
  SystemTask: 'task',
  ScriptTask: 'task',
  RuleTask: 'task',
  DecisionTask: 'task',
  CalledProcess: 'callActivity',
};

/** icp:serviceType of a system task, by the processType of the service it calls. */
const SERVICE_TYPES: Readonly<Record<string, string>> = {
  '12': 'ServiceFlow',
};

/** Issue codes of twx-kit's BPD reader for an object without a BPMN2 model to show. */
const MODEL_ISSUES = ['doctype', 'unreadable-model', 'no-process', 'no-model'] as const;

/**
 * Converts one BPD object (25.…) of the export. The object is read by
 * twx-kit (readObjectNow); why it cannot be shown comes from its issues.
 */
export function readBpd(id: string, ctx: TwxConversion): BpdReadResult {
  const file = ctx.file;
  const raw = file.readObjectNow(id);
  const issue = (codes: readonly string[]) => file.readIssues.find((i) => i.objectId === id && codes.includes(i.code));
  if (!raw) {
    if (issue(['doctype'])) return { kind: 'rejected', reason: 'doctype' };
    // twx-kit never quotes the parser's message: it can quote the object.
    return { kind: 'skipped', warning: `Cannot read objects/${id}.xml: it is not well-formed XML.` };
  }
  if (raw.kind !== 'bpd') return { kind: 'skipped', warning: 'An object file under objects/25.* holds no <bpd> element.' };
  const label = `BPD "${raw.name || raw.id}"`;
  if (!raw.hasModel) {
    switch (issue(MODEL_ISSUES)?.code) {
      case 'doctype':
        return { kind: 'rejected', reason: 'doctype' };
      case 'unreadable-model':
        return { kind: 'skipped', warning: `The BPMN2 model of ${label} could not be parsed; it is not shown.` };
      case 'no-process':
        return { kind: 'skipped', warning: `${label} has no BPMN2 process in the export and is not shown.` };
      default:
        if (raw.parentBpdId !== undefined) return { kind: 'embedded', parentId: raw.parentBpdId };
        return { kind: 'skipped', warning: `${label} has no BPMN2 model in the export and is not shown.` };
    }
  }
  const warnings: string[] = [];
  return { kind: 'process', process: convertBpd(raw, ctx, label, warnings), warnings };
}

function convertBpd(raw: TwxProcess, ctx: TwxConversion, label: string, warnings: string[]): Process {
  const nodes: FlowNode[] = [];
  const rawById = new Map<string, TwxNode>();
  for (const source of raw.nodes) {
    // twx-kit reads these as unknown nodes; the viewer leaves them out, as it always has.
    if (source.kind === 'unknown' && NON_FLOW_ELEMENTS.has(source.element)) continue;
    rawById.set(source.id, source);
    const node = convertNode(source, ctx, label, warnings);
    if (node.kind === 'unknown') {
      warnings.push(`${label}: unsupported element <${source.element}> "${node.name || node.id}" read as kind "unknown".`);
    }
    nodes.push(node);
  }

  // A default flow is a gateway setting; BAW also writes `default` on activities and events.
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]));
  const flows: Flow[] = raw.flows.map((f) => {
    const flow: Flow = { id: f.id, name: f.name, sourceId: f.sourceId, targetId: f.targetId, isDefault: false };
    const kind = kindById.get(f.sourceId);
    flow.isDefault = kind !== undefined && kind.endsWith('Gateway') && rawById.get(f.sourceId)?.defaultFlowId === f.id;
    const condition = f.condition?.text.trim();
    if (condition) flow.condition = condition;
    setPorts(flow, f.visual);
    return flow;
  });

  const lanes = toLanes(raw.lanes);
  const subLanes = new Map<string, TwxLaneDiagram>();
  for (const source of raw.nodes) if (source.kind === 'subProcess' && source.lanes) subLanes.set(source.id, source.lanes);
  for (const node of nodes) {
    const source = rawById.get(node.id)!;
    const diagram = node.parentId === undefined ? raw.lanes : subLanes.get(node.parentId);
    placeNode(node, source, diagram?.lanes ?? []);
  }

  const process: Process = {
    id: raw.id,
    name: raw.name || raw.id,
    documentation: docText(raw.documentation) ?? docText(raw.description) ?? '',
    source: { kind: 'bpd' },
    lanes,
    nodes,
    flows,
  };
  const variables = raw.variables.map((v) => toVariable(v, ctx));
  if (variables.length > 0) process.variables = variables;
  const inputs = raw.inputs.map((p) => toDataParameter(p, ctx));
  const outputs = raw.outputs.map((p) => toDataParameter(p, ctx));
  if (inputs.length > 0) process.inputs = inputs;
  if (outputs.length > 0) process.outputs = outputs;
  return withXmlIds(process);
}

function convertNode(source: TwxNode, ctx: TwxConversion, label: string, warnings: string[]): FlowNode {
  const node: FlowNode = {
    id: source.id,
    // Names are kept as written, trailing spaces included.
    name: source.name,
    kind: 'unknown',
    originalType: source.element,
    inputs: [],
    outputs: [],
  };
  if (source.parentId !== undefined) node.parentId = source.parentId;
  const doc = docText(source.documentation);
  if (doc) node.documentation = doc;

  const kind = EVENTS[source.element] ?? GATEWAYS[source.element] ?? TASKS[source.element];
  if (kind) {
    node.kind = kind;
    if (source.kind === 'script') {
      const script = toScript(source.script);
      if (script) node.script = script;
    }
    if (source.kind === 'event') {
      const timer = convertTimer(source, `${label}: timer "${node.name || node.id}"`, warnings);
      if (timer) node.timer = timer;
    }
  } else if (SUB_PROCESSES.has(source.element)) {
    node.kind = 'subProcess';
    if (source.kind === 'subProcess' && source.triggeredByEvent) {
      node.originalType = 'subProcess (event)';
      node.triggeredByEvent = true;
    }
    if (source.kind === 'subProcess') {
      const lanes = toLanes(source.lanes);
      if (lanes.length > 0) node.lanes = lanes;
    }
  } else if (source.kind === 'call') {
    convertCall(source, node, ctx, `${label}: "${node.name || node.id}"`, warnings);
  }
  if (source.kind === 'call' || source.kind === 'task' || source.kind === 'script' || source.kind === 'subProcess') {
    const loop = toLoop(source.loop);
    if (loop) node.loop = loop;
  }
  return node;
}

function convertCall(source: TwxCallNode, node: FlowNode, ctx: TwxConversion, label: string, warnings: string[]): void {
  const activityType = source.activityType ?? '';
  const calledId = source.calledElement ? source.calledElement.raw.replace(/^\//, '').trim() : undefined;

  // An unknown activity type is still a call: of a linked process (25.…) or a service.
  node.kind = ACTIVITY_TYPES[activityType] ?? 'callActivity';
  node.originalType = activityType ? `callActivity (${activityType})` : 'callActivity';

  if (node.kind === 'userTask' && source.userTask) {
    const userTask = convertUserTask(source.userTask, label, warnings);
    if (userTask) node.userTask = userTask;
  }

  const callee = calledId ? ctx.callee(calledId) : undefined;
  if (calledId) {
    node.calledElement = { id: calledId };
    // Toolkit services (System Data, …) are not among the app's objects: no name, no signature.
    if (callee) {
      node.calledElement.name = callee.name;
      node.calledElement.kind = callee.generated ? `${callee.kind}, generated` : callee.kind;
      if (node.kind === 'task' && (activityType === 'ServiceTask' || activityType === 'SystemTask')) {
        const serviceType = callee.processType ? SERVICE_TYPES[callee.processType] : undefined;
        if (serviceType) node.serviceType = serviceType;
      }
      node.inputs = parametersOf(callee, 'input');
      node.outputs = parametersOf(callee, 'output');
      // Read once per service and shared by every call of it.
      const internals = ctx.internals(calledId);
      if (internals) node.calledElement.internals = internals;
    }
  }
  Object.assign(node, callMappings(source.mappings, node.inputs, node.outputs, callee !== undefined, label, warnings));
}

function convertUserTask(settings: NonNullable<TwxCallNode['userTask']>, label: string, warnings: string[]): UserTaskSettings | undefined {
  const out: UserTaskSettings = {};
  if (settings.assignmentType) out.assignment = settings.assignmentType;
  if (settings.priority) out.priority = settings.priority;
  const due = settings.dueDate;
  if (due) {
    if (due.type !== undefined && due.type !== 'TimeCalculation') {
      warnings.push(`${label}: the due date of type "${due.type}" is not shown.`);
    } else if (due.value !== undefined) {
      const value = due.value.trim();
      if (value) out.dueDate = due.unit ? `${value} ${due.unit}` : value;
    }
  }
  if (settings.subject) out.subject = settings.subject;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Timer of an event; undefined when it has none or its settings have a form not seen in a real export. */
function convertTimer(event: TwxEventNode, label: string, warnings: string[]): TimerSettings | undefined {
  const defs = event.definitions.filter((d) => d.kind === 'timer' || (d.kind === 'unknown' && d.element === 'timerEventDefinition'));
  if (defs.length === 0) return undefined;
  const settings = defs[0];
  if (defs.length > 1 || settings.kind !== 'timer') {
    warnings.push(`${label}: timer settings of an unknown form are not shown.`);
    return undefined;
  }
  const { dateType, relativeDirection: direction } = settings;
  if ((dateType !== undefined && dateType !== 'Now') || (direction !== undefined && direction !== 'AfterStart')) {
    warnings.push(`${label}: timer settings with dateType "${dateType ?? ''}" and relativeDirection "${direction ?? ''}" are not shown.`);
    return undefined;
  }
  const duration = settings.relativeTime;
  if (!duration) {
    warnings.push(`${label}: the timer has no duration.`);
    return undefined;
  }
  const timer: TimerSettings = { duration };
  if (settings.relativeTimeResolution) timer.unit = settings.relativeTimeResolution;
  if (event.element === 'boundaryEvent') {
    if (event.interrupting !== undefined) timer.interrupting = event.interrupting;
    if (event.parallelMultiple !== undefined) timer.repeating = event.parallelMultiple;
  }
  return timer;
}

// ---------------------------------------------------------------------------
// Lanes and bounds

/**
 * Lanes as the viewer draws them. Their bands are stacked from y 0, each as
 * high as its height, only when the classic model gave lanes and every lane
 * has a height; the pool's width is their width.
 */
function toLanes(diagram: TwxLaneDiagram | undefined): Lane[] {
  const raw = diagram?.lanes ?? [];
  const lanes: Lane[] = raw.map((l) => ({ id: l.id, name: l.name, nodeIds: [...l.nodeIds] }));
  if (raw.length === 0 || !raw.some((l) => l.source === 'classic') || raw.some((l) => l.height === undefined)) return lanes;
  const width = diagram?.poolWidth !== undefined && diagram.poolWidth > 0 ? diagram.poolWidth : 0;
  let top = 0;
  raw.forEach((l, i) => {
    lanes[i].bounds = { x: 0, y: top, width, height: l.height! };
    top += l.height!;
  });
  return lanes;
}

/**
 * Lane, performer and bounds of a node from its lane diagram (the BPD's, or
 * its sub-process's): absolute bounds from the classic position and the tops
 * of the lanes above (unknown after a lane without a height).
 */
function placeNode(node: FlowNode, source: TwxNode, lanes: TwxLane[]): void {
  const lane = source.laneId !== undefined ? lanes.find((l) => l.id === source.laneId) : undefined;
  if (source.laneId !== undefined) node.laneId = source.laneId;
  // A user task that BAW assigns to the users of its lane: the lane's name is its performer.
  if (lane?.name && node.kind === 'userTask' && source.kind === 'call' && source.userTask?.assignmentType === 'Lane') {
    node.performer = lane.name;
  }

  const classic = source.diagram?.classic;
  if (!classic || classic.kind === 'absolute') return;
  let top: number | undefined = 0;
  for (const l of lanes) {
    if (l.id === classic.laneId) break;
    top = top !== undefined && l.height !== undefined ? top + l.height : undefined;
  }
  if (top === undefined || !lanes.some((l) => l.id === classic.laneId)) return;
  const vis = visualBounds(source.diagram?.visual);
  const size = vis && vis.width > 0 && vis.height > 0 ? { width: vis.width, height: vis.height } : nodeSize(node.kind);
  const at = classic.kind === 'inLane' ? classic.location : vis ? { x: vis.x, y: vis.y } : undefined;
  if (!at) return;
  node.bounds = { x: at.x, y: top + at.y, ...size };
}
