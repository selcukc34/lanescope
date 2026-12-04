// Converts a service of a TWX export, read by twx-kit into TwxService, into
// Lanescope's model, two ways:
//   - serviceInternals: CalleeInternals for the details panel, its steps in
//     flow order, its variables and parameters, and the coaches of a
//     client-side human service. One level deep: a call step names the
//     service it calls (and keeps its id) but is not followed. Works on any
//     service on its own (TwxConversion.internals).
//   - readServiceDiagram: the same steps as a Process to draw, with BAW's
//     positions (nodeVisualInfo, else the classic item/layoutData), read when
//     the viewer opens the service (./calleeDiagrams).
// Only service flows (processType 12) and client-side human services (10)
// are converted. The viewer knows these steps (forms verified on BAW 8.6.6
// exports, see twx-kit's service reader):
//
//   script             script task
//   call               callActivity with activityType CalledProcess (or none)
//   REST               serviceTask bound to an external service operation
//   gateway            exclusiveGateway; conditions kept as written
//   error boundary     boundaryEvent with one errorEventDefinition and its settings
//   error end event    endEvent + errorEventDefinition
//   coach              formTask and its controls
//   human service      intermediateThrowEvent + stayOnPageEventDefinition or
//   events             postponeTaskEventDefinition
//
// Anything else is not guessed at: the step is kind "unknown" and a warning
// is reported once.

import type { TwxEventNode, TwxFlow, TwxNode, TwxService } from 'twx-kit';
import { nodeSize } from '../bpmn/layout';
import type {
  Bounds,
  CalleeInternals,
  CalleeStep,
  CoachSummary,
  ErrorBoundary,
  Flow,
  FlowNode,
  FlowNodeKind,
  Process,
} from '../model/model';
import type { TwxConversion } from './context';
import { callMappings, NON_FLOW_ELEMENTS, parametersOf, toDataParameter, toScript, toVariable } from './convert';
import { setPorts, visualBounds, withXmlIds } from './diagram';
import { docText } from 'twx-kit/text';

/** processType of the services whose inside is read. */
const SERVICE_FLOW = '12';
const HUMAN_SERVICE = '10';

/** Event definitions of an intermediate throw event in a human service. */
const THROW_EVENTS: Readonly<Record<string, string>> = {
  stayOnPage: 'Stay on page',
  postponeTask: 'Postpone task',
};

/** A service flow or a client-side human service with its label; undefined for others; null (with a warning) without a BPMN2 model. */
function convertible(service: TwxService, warn: (message: string) => void): { service: TwxService; label: string } | undefined | null {
  if (service.processType !== SERVICE_FLOW && service.processType !== HUMAN_SERVICE) return undefined;
  const label = `Service "${service.name || service.id}"`;
  if (!service.hasModel) {
    warn(`${label} has no BPMN2 model in the export; its steps are not shown.`);
    return null;
  }
  return { service, label };
}

/**
 * The inside of a service, one level deep. Undefined for a service that is
 * not a service flow or a client-side human service, or that has no BPMN2
 * model to read.
 */
export function serviceInternals(raw: TwxService, ctx: TwxConversion): CalleeInternals | undefined {
  const service = convertible(raw, (m) => ctx.warn(m));
  if (!service) return undefined;
  const read = readSteps(raw, { ctx, label: service.label, nameById: new Map(), warn: (m) => ctx.warn(m) });
  const internals: CalleeInternals = { steps: read.steps, flows: read.flows };
  Object.assign(internals, serviceData(raw, ctx));
  if (raw.processType === HUMAN_SERVICE) {
    internals.coaches = internals.steps
      .filter((s) => s.kind === 'coach')
      .map((s) => read.coaches.get(s.id))
      .filter((c): c is CoachSummary => c !== undefined);
  }
  return internals;
}

/** Variables, inputs and outputs of a service; each left out when empty. */
function serviceData(service: TwxService, ctx: TwxConversion): Pick<Process, 'variables' | 'inputs' | 'outputs'> {
  const out: Pick<Process, 'variables' | 'inputs' | 'outputs'> = {};
  const variables = service.variables.map((v) => toVariable(v, ctx));
  if (variables.length > 0) out.variables = variables;
  const inputs = service.inputs.map((p) => toDataParameter(p, ctx));
  const outputs = service.outputs.map((p) => toDataParameter(p, ctx));
  if (inputs.length > 0) out.inputs = inputs;
  if (outputs.length > 0) out.outputs = outputs;
  return out;
}

/**
 * A service flow or a client-side human service (1.…) as a diagram: every
 * step a node, every sequence flow a flow, error boundaries as events
 * attached to their step. Positions come from nodeVisualInfo (absolute, as in
 * BAW's editor), else from the classic model (item/layoutData x,y); when a
 * node has neither, the layout lays out the whole diagram. A service has no
 * lanes: it is drawn as one pool. Undefined for any other object, or one not
 * in the export. Problems are reported to the conversion and to `warnings`.
 */
export function readServiceDiagram(id: string, ctx: TwxConversion, warnings: string[] = []): Process | undefined {
  const objectId = id.slice(id.lastIndexOf('/') + 1).trim();
  const raw = objectId.startsWith('1.') ? ctx.service(objectId) : undefined;
  if (!raw) return undefined;
  const warn = (m: string) => {
    ctx.warn(m);
    if (!warnings.includes(m)) warnings.push(m);
  };
  const service = convertible(raw, warn);
  if (!service) return undefined;
  const read = readSteps(raw, { ctx, label: service.label, nameById: new Map(), warn });

  const nodes: FlowNode[] = [];
  for (const step of read.steps) {
    const source = read.sources.get(step.id)!;
    const node = stepNode(step, read.coaches.get(step.id), ctx);
    const doc = docText(source.documentation);
    if (doc) node.documentation = doc;
    const bounds = nodeBounds(source, node, raw);
    if (bounds) node.bounds = bounds;
    nodes.push(node);
  }
  for (const b of read.boundaries) {
    if (!b.boundary || !b.hostId) continue;
    const node: FlowNode = {
      id: b.id,
      name: b.boundary.name,
      kind: 'intermediateEvent',
      originalType: 'boundaryEvent',
      inputs: [],
      outputs: [],
      attachedToId: b.hostId,
      errorEvent: { catchAll: b.boundary.catchAll, ...(b.boundary.errorCode !== undefined ? { errorCode: b.boundary.errorCode } : {}) },
      eventType: 'Error',
    };
    const vis = visualBounds(b.node.diagram?.visual);
    if (vis && vis.width > 0 && vis.height > 0) node.bounds = vis;
    nodes.push(node);
  }

  const documentation = docText(raw.documentation) ?? docText(raw.description) ?? '';
  const process: Process = {
    id: raw.id,
    // A generated service (inline user task, UCA) is named after its owner, as everywhere else.
    name: ctx.callee(raw.id)?.name ?? (raw.name || raw.id),
    documentation,
    source: { kind: raw.processType === HUMAN_SERVICE ? 'humanService' : 'serviceFlow', processType: raw.processType },
    lanes: [],
    nodes,
    flows: read.flows.map((f) => ({ ...f })),
    ...serviceData(raw, ctx),
  };
  return withXmlIds(process);
}

/** A step of a service as a diagram node. */
function stepNode(step: CalleeStep, coach: CoachSummary | undefined, ctx: TwxConversion): FlowNode {
  const node: FlowNode = {
    id: step.id,
    name: step.name,
    kind: STEP_NODE_KINDS[step.kind],
    originalType: step.originalType,
    inputs: step.inputs ? [...step.inputs] : [],
    outputs: step.outputs ? [...step.outputs] : [],
  };
  if (step.script) node.script = step.script;
  if (step.inputMappings) node.inputMappings = step.inputMappings;
  if (step.outputMappings) node.outputMappings = step.outputMappings;
  if (step.restOperation) node.restOperation = step.restOperation;
  if (step.eventType) node.eventType = step.eventType;
  if (step.kind === 'end' && step.eventType?.startsWith('Error')) {
    const code = step.eventType.slice('Error'.length).trim();
    node.errorEvent = code ? { errorCode: code } : {};
  }
  if (coach) node.coach = coach;
  if (step.kind === 'call' && step.calledId !== undefined) {
    node.calledElement = { id: step.calledId };
    if (step.calledName !== undefined) node.calledElement.name = step.calledName;
    if (step.calledKind !== undefined) node.calledElement.kind = step.calledKind;
    const internals = ctx.internals(step.calledId);
    if (internals) node.calledElement.internals = internals;
  }
  return node;
}

const STEP_NODE_KINDS: Readonly<Record<CalleeStep['kind'], FlowNodeKind>> = {
  start: 'startEvent',
  end: 'endEvent',
  script: 'scriptTask',
  call: 'callActivity',
  rest: 'serviceTask',
  gateway: 'exclusiveGateway',
  // A coach is a page the user works on: drawn as a user task.
  coach: 'userTask',
  event: 'intermediateEvent',
  unknown: 'unknown',
};

/** nodeVisualInfo when it has a size, else the classic position (or the start point) with the default size of the kind. */
function nodeBounds(source: TwxNode, node: FlowNode, service: TwxService): Bounds | undefined {
  const vis = visualBounds(source.diagram?.visual);
  if (vis && vis.width > 0 && vis.height > 0) return vis;
  const classic = source.diagram?.classic;
  const at = (classic?.kind === 'absolute' ? classic.location : undefined) ?? (node.kind === 'startEvent' ? service.startPoint : undefined);
  return at ? { x: at.x, y: at.y, ...nodeSize(node.kind) } : undefined;
}

interface ReadContext {
  ctx: TwxConversion;
  label: string;
  /** Reports a problem (each once to the conversion). */
  warn(message: string): void;
  /** Step and boundary names by id (the id when unnamed), for flow targets. */
  nameById: Map<string, string>;
}

interface Boundary {
  id: string;
  node: TwxEventNode;
  hostId?: string;
  boundary?: ErrorBoundary;
}

interface ReadSteps {
  steps: CalleeStep[];
  flows: Flow[];
  coaches: Map<string, CoachSummary>;
  /** Error boundaries, attached to their step in `steps` as well. */
  boundaries: Boundary[];
  /** Raw node by step id. */
  sources: Map<string, TwxNode>;
}

function readSteps(service: TwxService, rc: ReadContext): ReadSteps {
  const steps: CalleeStep[] = [];
  const sources = new Map<string, TwxNode>();
  const boundaries: Boundary[] = [];
  const coaches = new Map<string, CoachSummary>();
  const flows = service.flows.map(toFlow);
  const gateways = new Set<string>();

  for (const node of service.nodes) {
    // twx-kit reads these as unknown nodes; the viewer leaves them out.
    if (node.kind === 'unknown' && NON_FLOW_ELEMENTS.has(node.element)) continue;
    // Names are kept as written, trailing spaces included.
    rc.nameById.set(node.id, node.name || node.id);
    if (node.kind === 'event' && node.element === 'boundaryEvent') {
      const b = readBoundary(node, rc);
      if (b) {
        boundaries.push(b);
        continue;
      }
    }
    const step = readStep(node, rc);
    if (step.kind === 'gateway') gateways.add(node.id);
    if (step.kind === 'coach' && node.kind === 'coach') {
      coaches.set(node.id, {
        id: node.id,
        name: node.name,
        controls: node.controls.map((c) => ({
          id: c.id,
          ...(c.label ? { label: c.label } : {}),
          ...(c.view ? { viewRef: c.view.raw } : {}),
          ...(c.binding ? { binding: c.binding } : {}),
        })),
      });
    }
    sources.set(node.id, node);
    steps.push(step);
  }

  const stepIds = new Set(steps.map((s) => s.id));
  // A default flow is a gateway setting.
  const defaults = new Map(service.nodes.filter((n) => gateways.has(n.id)).map((n) => [n.id, n.defaultFlowId]));
  for (const flow of flows) {
    flow.isDefault = defaults.get(flow.sourceId) === flow.id;
  }
  const nameOf = (id: string) => rc.nameById.get(id) ?? id;
  for (const step of steps) {
    if (step.kind !== 'gateway') continue;
    step.conditions = flows
      .filter((f) => f.sourceId === step.id)
      .map((f) => ({ to: nameOf(f.targetId), ...(f.condition !== undefined ? { condition: f.condition } : {}), isDefault: f.isDefault }));
  }

  // Attach each error boundary to its step; the step's error path follows it in the order.
  const boundaryTargets = new Map<string, string[]>();
  for (const b of boundaries) {
    const out = flows.filter((f) => f.sourceId === b.id);
    if (b.boundary) {
      if (out.length > 1) rc.warn(`${rc.label}: error boundary "${b.boundary.name || b.id}" has more than one outgoing flow; only the first target is shown.`);
      if (out[0]) b.boundary.to = nameOf(out[0].targetId);
    }
    const host = steps.find((s) => s.id === b.hostId);
    if (host && b.boundary) {
      (host.errorBoundaries ??= []).push(b.boundary);
      const targets = boundaryTargets.get(host.id) ?? [];
      targets.push(...out.map((f) => f.targetId));
      boundaryTargets.set(host.id, targets);
    }
  }

  return { steps: flowOrder(steps, flows, boundaryTargets, stepIds), flows, coaches, boundaries, sources };
}

/** Breadth first from the start events along the flows (and error paths); unreached steps last, in document order. */
function flowOrder(steps: CalleeStep[], flows: Flow[], boundaryTargets: Map<string, string[]>, stepIds: Set<string>): CalleeStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const next = new Map<string, string[]>();
  for (const f of flows) {
    const list = next.get(f.sourceId) ?? [];
    list.push(f.targetId);
    next.set(f.sourceId, list);
  }
  const seen = new Set<string>();
  const order: CalleeStep[] = [];
  const queue: string[] = steps.filter((s) => s.kind === 'start').map((s) => s.id);
  queue.forEach((id) => seen.add(id));
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(byId.get(id)!);
    for (const target of [...(next.get(id) ?? []), ...(boundaryTargets.get(id) ?? [])]) {
      if (!stepIds.has(target) || seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  for (const s of steps) if (!seen.has(s.id)) order.push(s);
  return order;
}

function toFlow(raw: TwxFlow): Flow {
  const flow: Flow = { id: raw.id, name: raw.name, sourceId: raw.sourceId, targetId: raw.targetId, isDefault: false };
  // Kept exactly as written: the editor puts tabs around the operator.
  if (raw.condition && raw.condition.text.trim().length > 0) flow.condition = raw.condition.text;
  setPorts(flow, raw.visual);
  return flow;
}

function readStep(node: TwxNode, rc: ReadContext): CalleeStep {
  const step: CalleeStep = { id: node.id, name: node.name, kind: 'unknown', originalType: node.element };
  const definitions = node.kind === 'event' ? node.definitions : [];
  switch (node.element) {
    case 'startEvent':
      if (definitions.length === 0) step.kind = 'start';
      break;
    case 'endEvent': {
      const def = definitions[0];
      if (definitions.length === 0) {
        step.kind = 'end';
      } else if (definitions.length === 1 && def.kind === 'error') {
        step.kind = 'end';
        step.eventType = def.errorCode ? `Error ${def.errorCode}` : 'Error';
      }
      break;
    }
    case 'intermediateThrowEvent': {
      const type = definitions.length === 1 ? THROW_EVENTS[definitions[0].kind] : undefined;
      if (type) {
        step.kind = 'event';
        step.eventType = type;
      }
      break;
    }
    case 'scriptTask': {
      step.kind = 'script';
      const script = node.kind === 'script' ? toScript(node.script) : undefined;
      if (script) step.script = script;
      break;
    }
    case 'callActivity':
      if (node.kind === 'call') readCall(node, step, rc);
      break;
    case 'serviceTask':
      if (node.kind === 'integration') readRest(node, step, rc);
      break;
    case 'exclusiveGateway':
      step.kind = 'gateway';
      break;
    case 'formTask':
      step.kind = 'coach';
      break;
  }
  if (step.kind === 'unknown') {
    rc.warn(`${rc.label}: unsupported step <${node.element}> "${node.name || node.id}" read as kind "unknown".`);
  }
  return step;
}

function readCall(node: Extract<TwxNode, { kind: 'call' }>, step: CalleeStep, rc: ReadContext): void {
  const calledRef = node.calledElement?.raw;
  if (!calledRef || (node.activityType !== undefined && node.activityType !== 'CalledProcess')) return;
  step.kind = 'call';
  const calledId = calledRef.replace(/^\//, '').trim();
  step.calledId = calledId;
  // Toolkit services (System Data SQL Execute Statement, …) are not among the app's objects.
  const callee = rc.ctx.callee(calledId);
  if (callee) {
    step.calledName = callee.name;
    step.calledKind = callee.generated ? `${callee.kind}, generated` : callee.kind;
  }
  const inputs = callee ? parametersOf(callee, 'input') : [];
  const outputs = callee ? parametersOf(callee, 'output') : [];
  if (inputs.length > 0) step.inputs = inputs;
  if (outputs.length > 0) step.outputs = outputs;
  const label = `${rc.label}: "${step.name || step.id}"`;
  Object.assign(step, withWarnings(rc, (w) => callMappings(node.mappings, inputs, outputs, callee !== undefined, label, w)));
}

/** A REST step: the external service and operation it is bound to. */
function readRest(node: Extract<TwxNode, { kind: 'integration' }>, step: CalleeStep, rc: ReadContext): void {
  step.kind = 'rest';
  const serviceRef = node.externalService.raw;
  const serviceId = serviceRef.slice(serviceRef.lastIndexOf('/') + 1).trim();
  const service = rc.ctx.objectName(serviceId);
  const rest: CalleeStep['restOperation'] = { service: service ?? serviceId, serviceId };
  const opRef = node.operationRef;
  const opId = opRef ? opRef.slice(opRef.lastIndexOf(':') + 1) : undefined;
  const operation = opId ? rc.ctx.service(serviceId)?.operations?.find((o) => o.id === opId) : undefined;
  if (operation?.name) rest.operation = operation.name;
  step.restOperation = rest;

  const inputs = (operation?.inputs ?? []).map((p) => toDataParameter(p, rc.ctx));
  const outputs = (operation?.outputs ?? []).map((p) => toDataParameter(p, rc.ctx));
  if (inputs.length > 0) step.inputs = inputs;
  if (outputs.length > 0) step.outputs = outputs;
  const label = `${rc.label}: "${step.name || step.id}"`;
  Object.assign(step, withWarnings(rc, (w) => callMappings(node.mappings, inputs, outputs, operation !== undefined, label, w)));
}

/** An error boundary event; undefined (read as a step) when it is not one of a verified form. */
function readBoundary(node: TwxEventNode, rc: ReadContext): Boundary | undefined {
  const def = node.definitions[0];
  if (node.definitions.length !== 1 || def.kind !== 'error' || def.catchAll === undefined) return undefined;
  const boundary: ErrorBoundary = { id: node.id, name: node.name, catchAll: def.catchAll };
  if (def.errorCode) boundary.errorCode = def.errorCode;
  if (!node.attachedToId) {
    rc.warn(`${rc.label}: error boundary "${node.name || node.id}" is attached to no step and is not shown.`);
  }
  return { id: node.id, node, ...(node.attachedToId ? { hostId: node.attachedToId } : {}), boundary };
}

/** Runs a shared converter that reports into an array, and passes its warnings on (each once). */
function withWarnings<T>(rc: ReadContext, read: (warnings: string[]) => T): T {
  const warnings: string[] = [];
  const result = read(warnings);
  warnings.forEach((w) => rc.warn(w));
  return result;
}
