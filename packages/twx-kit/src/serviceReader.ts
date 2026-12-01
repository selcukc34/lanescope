// Reads a service object of a TWX export (objects/1.*.xml) into TwxService.
// Forms verified on BAW 8.6.6 exports:
//
//   service flow (12)  process/bpmn2Model/definitions/process, real elements
//                      (any namespace prefix; read by local name)
//   human service (10) process/coachflow/definitions/globalUserTask/
//                      extensionElements/userTaskImplementation; parameters in
//                      globalUserTask/ioSpecification
//   external (11)      interface/operation with extensionElements/businessSignature
//   script             scriptTask@scriptFormat, script (server, or clientSide in
//                      a client-side human service)
//   pre/post scripts   <step>/extensionElements/preAssignmentScript,
//                      postAssignmentScript; classic item/processPrePosts
//                      (location 1 pre, 2 post) when BPMN2 has none
//   call               callActivity@calledElement, activityType, mappings
//   integration        serviceTask with extensionElements/externalServiceRefPO,
//                      externalServiceRef, @operationRef
//   gateway            *Gateway@default; flow conditions = conditionExpression;
//                      test order = classic SwitchCondition/seq, joined to the
//                      flow through the classic link with the same endStateId
//   events             *EventDefinition; error settings in
//                      extensionElements/errorEventSettings
//   coach              formTask/formDefinition/coachDefinition/layout:
//                      layoutItem and contributions (nested in a section);
//                      flows leaving it carry extensionElements/coachEventBinding
//   positions          nodeVisualInfo (absolute), classic item/layoutData
//                      (processItemId "2025.<id>") and startPoint/layoutData
//
// Every child of a step is read, skipped on purpose (docs/design.md, reader
// rule) or reported as an "unknown-child" issue. A container child that is
// not a known step is a TwxUnknownNode. readNode and readFlow are shared with
// the BPD reader (./bpdReader), which passes its own classic positions,
// pre/post assignments and loops through NodeReadContext.

import {
  mergeClassicParameters,
  mergeClassicVariables,
  readActivityCondition,
  readClassicVariable,
  classicSignature,
  readDocumentation,
  readIoParameters,
  readLoop,
  readMappings,
  readScript,
  readScriptText,
  readVariable,
} from './activities';
import type {
  TwxClassicPosition,
  TwxCoachBoundaryEvent,
  TwxCoachControl,
  TwxEventDefinition,
  TwxEventNode,
  TwxFlow,
  TwxIssue,
  TwxLoop,
  TwxMessageDefinition,
  TwxNode,
  TwxNodeDiagram,
  TwxOperation,
  TwxParameter,
  TwxPoint,
  TwxPrePost,
  TwxScriptKind,
  TwxService,
  TwxServiceType,
  TwxTimerDefinition,
  TwxUserTaskSettings,
} from './model';
import { parseRef } from './resolver';
import { readLayoutPoint, readLinkVisual, readNodeVisual } from './visual';
import { attr, child, childText, children, descendants, first, textContent, type XmlElement } from './xml';

const SERVICE_TYPES: Readonly<Record<string, TwxServiceType>> = {
  '12': 'serviceFlow',
  '10': 'clientSideHumanService',
  '11': 'externalService',
  '9': 'ucaService',
  '13': 'deploymentService',
  '3': 'heritageHumanService',
};

/**
 * Children of a process or service container that are not steps: read
 * elsewhere (documentation, parameters, variables) or skipped on purpose.
 */
export const CONTAINER_CHILDREN = new Set([
  'documentation', 'extensionElements', 'ioSpecification', 'laneSet', 'dataObject', 'resourceRole',
  'incoming', 'outgoing', 'textAnnotation', 'association', 'dataInput', 'dataOutput', 'inputSet', 'outputSet',
  'dataInputAssociation', 'dataOutputAssociation', 'standardLoopCharacteristics', 'multiInstanceLoopCharacteristics',
  'auditing', 'monitoring', 'htmlHeaderTag',
]);

/** Children every step may have: read, or skipped on purpose (incoming/outgoing repeat the flows). */
export const STEP_CHILDREN = new Set([
  'documentation', 'extensionElements', 'incoming', 'outgoing', 'dataInputAssociation', 'dataOutputAssociation',
  'ioSpecification', 'inputSet', 'outputSet', 'dataInput', 'dataOutput', 'standardLoopCharacteristics',
  'multiInstanceLoopCharacteristics', 'resourceRole', 'performer', 'auditing', 'monitoring',
]);

/** extensionElements children of a step: read, or skipped on purpose (see docs/design.md, reader rule). */
export const STEP_EXTENSIONS = new Set([
  'nodeVisualInfo', 'activityType', 'preAssignmentScript', 'postAssignmentScript', 'externalServiceRefPO',
  'externalServiceRef', 'endStateId', 'saveExecutionContext', 'loopSettings', 'activityExtension',
  'deleteTaskOnCompletion', 'default', 'correlationParameterId', 'validationStayOnPagePaths', 'mobileReady',
  'exposedAs', 'exposedInApp', 'isEmbedded', 'activityPerformer', 'userTaskSettings',
  // Client-side human service end events: where the browser goes next (coach UI, out of scope).
  'navigationInstructions',
]);

/** Children of a sequence flow and of its extensionElements: read or skipped on purpose. */
const FLOW_CHILDREN = new Set(['documentation', 'extensionElements', 'conditionExpression']);
const FLOW_EXTENSIONS = new Set(['linkVisualInfo', 'coachEventBinding', 'sequenceFlowImplementation', 'happySequence', 'endStateId']);

const EVENT_POSITIONS: Readonly<Record<string, TwxEventNode['position']>> = {
  startEvent: 'start',
  endEvent: 'end',
  intermediateCatchEvent: 'intermediateCatch',
  intermediateThrowEvent: 'intermediateThrow',
  boundaryEvent: 'boundary',
};

const GATEWAY_TYPES: Readonly<Record<string, 'exclusive' | 'inclusive' | 'parallel' | 'eventBased' | 'complex'>> = {
  exclusiveGateway: 'exclusive',
  inclusiveGateway: 'inclusive',
  parallelGateway: 'parallel',
  eventBasedGateway: 'eventBased',
  complexGateway: 'complex',
};

const TASK_ELEMENTS = new Set(['task', 'serviceTask', 'userTask', 'sendTask', 'receiveTask', 'manualTask', 'businessRuleTask']);

/** Sub-process elements: nodes of a BPD whose children are nodes too. */
export const SUB_PROCESS_ELEMENTS = new Set(['subProcess', 'adHocSubProcess', 'transaction']);

/** What readNode needs from the object reader (service or BPD). */
export interface NodeReadContext {
  objectId: string;
  scriptKind: TwxScriptKind;
  issues: TwxIssue[];
  /** The classic model's position of a node, when the reader knows it while reading the node. */
  classicPosition(id: string): TwxClassicPosition | undefined;
  /** Pre- and post-assignments of a node (scripts in services, assignment lists in BPDs). */
  prePost(el: XmlElement, id: string): TwxPrePost;
  /** Loop settings of an activity. */
  loop(el: XmlElement, id: string): TwxLoop | undefined;
  /** BPDs: sub-processes are nodes whose children the caller reads. Services read them as unknown nodes. */
  subProcesses?: boolean;
  /** Children and extensionElements children known to this reader besides the shared ones. */
  stepChildren?: ReadonlySet<string>;
  stepExtensions?: ReadonlySet<string>;
}

interface ReadContext extends NodeReadContext {
  /** Classic pre/post scripts by node id. */
  prePosts: Map<string, { pre?: string; post?: string }>;
}

/**
 * Reads a service object (the root element of its file). Undefined when the
 * file holds no <process>. Problems are pushed to `issues`.
 */
export function readService(root: XmlElement, objectId: string, issues: TwxIssue[]): TwxService | undefined {
  const process = child(root, 'process') ?? first(root, 'process');
  if (!process) return undefined;
  const processType = childText(process, 'processType');
  const serviceType = (processType !== undefined ? SERVICE_TYPES[processType] : undefined) ?? 'unknown';
  const task = child(child(child(process, 'coachflow'), 'definitions'), 'globalUserTask');
  const container =
    serviceType === 'clientSideHumanService'
      ? child(child(task, 'extensionElements'), 'userTaskImplementation')
      : child(child(child(process, 'bpmn2Model'), 'definitions'), 'process');
  const signature = serviceType === 'clientSideHumanService' ? task : container;
  const report = (issue: Omit<TwxIssue, 'objectId'>) => issues.push({ ...issue, objectId });

  const service: TwxService = {
    kind: 'service',
    id: attr(process, 'id') ?? objectId,
    name: attr(process, 'name') ?? '',
    serviceType,
    inputs: [],
    outputs: [],
    variables: [],
    epvs: [],
    nodes: [],
    flows: [],
    hasModel: container !== undefined && signature !== undefined,
  };
  if (processType !== undefined) service.processType = processType;
  const description = childText(process, 'description');
  if (description !== undefined) service.description = description;
  const isShadow = childText(child(task, 'extensionElements'), 'isShadow');
  if (isShadow !== undefined) service.isShadow = isShadow.toLowerCase() === 'true';
  const startPoint = readLayoutPoint(child(process, 'startPoint'));
  if (startPoint) service.startPoint = startPoint;

  const classicParams = classicSignature(children(process, 'processParameter'), 'processParameterId');
  if (service.hasModel) {
    const documentation = readDocumentation(container);
    if (documentation !== undefined) service.documentation = documentation;
    const io = readIoParameters(signature);
    service.inputs = mergeClassicParameters(io.inputs, classicParams.filter((p) => p.direction === 'input'), report);
    service.outputs = mergeClassicParameters(io.outputs, classicParams.filter((p) => p.direction === 'output'), report);
    service.variables = mergeClassicVariables(
      children(container, 'dataObject').map(readVariable),
      children(process, 'processVariable').map(readClassicVariable),
      report,
    );
    const classic = classicPositions(process);
    const ctx: ReadContext = {
      objectId,
      scriptKind: serviceType === 'clientSideHumanService' ? 'clientSide' : 'server',
      issues,
      classicPosition: (id) => {
        const at = classic.get(id);
        return at ? { kind: 'absolute', location: at } : undefined;
      },
      prePost: (el, id) => prePost(el, id, ctx),
      loop: (el) => readLoop(el),
      prePosts: classicPrePosts(process),
    };
    readContainer(container!, service, ctx);
    setConditionOrder(service.flows, process);
  } else {
    service.inputs = classicParams.filter((p) => p.direction === 'input');
    service.outputs = classicParams.filter((p) => p.direction === 'output');
    if (serviceType === 'serviceFlow' || serviceType === 'clientSideHumanService') {
      report({ code: 'no-model', message: `Service "${service.name}" has no BPMN2 model in the export.` });
    }
  }
  service.epvs = epvLinks(signature, process);
  if (serviceType === 'externalService') service.operations = operations(root);
  return service;
}

/** EPVs a service uses: BPMN2 ioSpecification/extensionElements/epvProcessLinks, else the classic EPV_PROCESS_LINK. */
function epvLinks(signature: XmlElement | undefined, process: XmlElement) {
  const links = child(child(child(signature, 'ioSpecification'), 'extensionElements'), 'epvProcessLinks');
  const bpmn = children(links, 'epvProcessLinkRef').map((r) => attr(r, 'epvId')).filter((id): id is string => id !== undefined);
  const ids = bpmn.length > 0 ? bpmn : children(process, 'EPV_PROCESS_LINK').map((l) => childText(l, 'epvId')).filter((id): id is string => id !== undefined);
  return ids.map(parseRef);
}

/** interface/operation of an external service: id, name and business signature. */
function operations(root: XmlElement): TwxOperation[] {
  const param = (p: XmlElement, direction: 'input' | 'output'): TwxParameter => {
    const out: TwxParameter = {
      id: attr(p, 'id') ?? '',
      name: childText(p, 'name') ?? '',
      direction,
      isList: childText(p, 'isCollection') === 'true',
      hasDefault: false,
    };
    const type = childText(p, 'typeRefPO');
    if (type) out.type = parseRef(type);
    return out;
  };
  return descendants(root, 'operation')
    .filter((o) => attr(o, 'id') !== undefined)
    .map((o) => {
      const sig = child(child(o, 'extensionElements'), 'businessSignature');
      return {
        id: attr(o, 'id')!,
        name: attr(o, 'name') ?? '',
        inputs: children(sig, 'input').map((p) => param(p, 'input')),
        outputs: children(sig, 'output').map((p) => param(p, 'output')),
      };
    });
}

/** process/item/layoutData by processItemId (and by the id without "2025."), and nothing else. */
function classicPositions(process: XmlElement): Map<string, TwxPoint> {
  const out = new Map<string, TwxPoint>();
  for (const item of children(process, 'item')) {
    const itemId = childText(item, 'processItemId');
    const at = readLayoutPoint(item);
    if (!itemId || !at) continue;
    out.set(itemId, at);
    if (itemId.startsWith('2025.')) out.set(itemId.slice('2025.'.length), at);
  }
  return out;
}

/** process/item/processPrePosts: location 1 pre, 2 post, by processItemId (and without "2025."). */
function classicPrePosts(process: XmlElement): Map<string, { pre?: string; post?: string }> {
  const out = new Map<string, { pre?: string; post?: string }>();
  for (const item of children(process, 'item')) {
    const itemId = childText(item, 'processItemId');
    if (!itemId) continue;
    const scripts: { pre?: string; post?: string } = {};
    for (const pp of children(item, 'processPrePosts')) {
      const location = childText(pp, 'location');
      const script = child(pp, 'script');
      const text = script && script.attrs.isNull !== 'true' ? textContent(script) : '';
      if (text.trim().length === 0) continue;
      if (location === '1') scripts.pre = text;
      else if (location === '2') scripts.post = text;
    }
    if (scripts.pre === undefined && scripts.post === undefined) continue;
    out.set(itemId, scripts);
    if (itemId.startsWith('2025.')) out.set(itemId.slice('2025.'.length), scripts);
  }
  return out;
}

/**
 * conditionOrder of each conditioned flow: the classic Switch item's
 * SwitchCondition/seq, joined to its link (processLinkId "2027.<flow id>")
 * through endStateId.
 */
function setConditionOrder(flows: TwxFlow[], process: XmlElement): void {
  const seqByEndState = new Map<string, number>();
  for (const item of children(process, 'item')) {
    for (const cond of children(child(item, 'TWComponent'), 'SwitchCondition')) {
      const endState = childText(cond, 'endStateId');
      const seq = Number(childText(cond, 'seq'));
      if (endState && childText(cond, 'seq') !== undefined && Number.isFinite(seq)) seqByEndState.set(endState, seq);
    }
  }
  if (seqByEndState.size === 0) return;
  const seqByLink = new Map<string, number>();
  for (const link of children(process, 'link')) {
    const linkId = childText(link, 'processLinkId');
    const seq = seqByEndState.get(childText(link, 'endStateId') ?? '');
    if (!linkId || seq === undefined) continue;
    seqByLink.set(linkId, seq);
    if (linkId.startsWith('2027.')) seqByLink.set(linkId.slice('2027.'.length), seq);
  }
  for (const flow of flows) {
    const seq = seqByLink.get(flow.id);
    if (seq !== undefined && !flow.isDefault) flow.conditionOrder = seq;
  }
}

/** Reads the steps and flows of a container (a BPMN2 process or a userTaskImplementation), in document order. */
function readContainer(container: XmlElement, service: TwxService, ctx: ReadContext): void {
  for (const el of container.children) {
    if (el.name === 'sequenceFlow') {
      service.flows.push(readFlow(el, ctx));
      continue;
    }
    if (CONTAINER_CHILDREN.has(el.name)) continue;
    const id = attr(el, 'id');
    if (!id) {
      ctx.issues.push({ code: 'missing-id', message: `A <${el.name}> without an id is not read.`, objectId: ctx.objectId, element: el.name });
      continue;
    }
    service.nodes.push(readNode(el, id, ctx));
  }
  const defaults = new Map(service.nodes.map((n) => [n.id, n.defaultFlowId]));
  for (const flow of service.flows) flow.isDefault = defaults.get(flow.sourceId) === flow.id;
  for (const node of service.nodes) {
    if (node.kind !== 'coach') continue;
    node.boundaryEvents = service.flows.filter((f) => f.sourceId === node.id && f.coachEvent).map((f) => f.coachEvent!);
  }
}

/** A sequence flow: ids, condition (kept as written), coach event binding, ports. */
export function readFlow(el: XmlElement, ctx: NodeReadContext): TwxFlow {
  const id = attr(el, 'id') ?? '';
  const flow: TwxFlow = {
    id,
    name: attr(el, 'name') ?? '',
    sourceId: attr(el, 'sourceRef') ?? '',
    targetId: attr(el, 'targetRef') ?? '',
    isDefault: false,
  };
  const documentation = readDocumentation(el);
  if (documentation !== undefined) flow.documentation = documentation;
  const expressions = children(el, 'conditionExpression');
  if (expressions.length > 0) {
    const language = attr(expressions[0], 'type');
    // Kept exactly as written: the editor puts tabs around the operator.
    flow.condition = { kind: 'flowCondition', ...(language ? { language } : {}), text: expressions.map(textContent).join('') };
  }
  const binding = child(child(el, 'extensionElements'), 'coachEventBinding');
  if (binding) {
    const event: TwxCoachBoundaryEvent = { flowId: id };
    const bindingId = attr(binding, 'id');
    const path = childText(binding, 'coachEventPath');
    if (bindingId !== undefined) event.bindingId = bindingId;
    if (path !== undefined) event.controlPath = path;
    flow.coachEvent = event;
  }
  const visual = readLinkVisual(el);
  if (visual) flow.visual = visual;
  reportUnknownChildren(el, id, FLOW_CHILDREN, FLOW_EXTENSIONS, ctx);
  return flow;
}

/** A flow node of a service or a BPD; a sub-process's children are left to the caller. */
export function readNode(el: XmlElement, id: string, ctx: NodeReadContext): TwxNode {
  const base = {
    id,
    // Names are kept as written, trailing spaces included.
    name: el.attrs.name ?? '',
    element: el.name,
  };
  const documentation = readDocumentation(el);
  const extensions = child(el, 'extensionElements');
  const defaultFlowId = attr(el, 'default') ?? childText(extensions, 'default');
  const diagram: TwxNodeDiagram = {};
  const visual = readNodeVisual(el);
  if (visual) diagram.visual = visual;
  const classic = ctx.classicPosition(id);
  if (classic) diagram.classic = classic;
  const common = {
    ...base,
    ...(documentation !== undefined ? { documentation } : {}),
    ...(defaultFlowId !== undefined ? { defaultFlowId } : {}),
    ...(visual || classic ? { diagram } : {}),
  };

  let node: TwxNode;
  const extra = new Set<string>();
  const position = EVENT_POSITIONS[el.name];
  const gatewayType = GATEWAY_TYPES[el.name];
  if (position) {
    node = readEvent(el, common, position, ctx);
    for (const c of el.children) if (c.name.endsWith('EventDefinition') || c.name === 'eventDefinitionRef') extra.add(c.name);
  } else if (gatewayType) {
    node = { kind: 'gateway', ...common, gatewayType };
    const eventGatewayType = attr(el, 'eventGatewayType');
    if (eventGatewayType !== undefined) node.eventGatewayType = eventGatewayType;
    if (attr(el, 'instantiate') !== undefined) node.instantiate = attr(el, 'instantiate') === 'true';
  } else if (el.name === 'scriptTask') {
    node = { kind: 'script', ...common, ...ctx.prePost(el, id), ...activityExtras(el, id, ctx) };
    const script = readScript(el, ctx.scriptKind);
    if (script) node.script = script;
    extra.add('script');
  } else if (el.name === 'callActivity') {
    node = { kind: 'call', ...common, ...ctx.prePost(el, id), ...activityExtras(el, id, ctx), mappings: readMappings(el) };
    const activityType = childText(extensions, 'activityType');
    const called = attr(el, 'calledElement');
    if (activityType !== undefined) node.activityType = activityType;
    if (called) node.calledElement = parseRef(called);
    const settings = child(extensions, 'userTaskSettings');
    if (settings) node.userTask = readUserTask(settings);
  } else if (el.name === 'serviceTask' && childText(extensions, 'externalServiceRefPO') !== undefined) {
    node = {
      kind: 'integration',
      ...common,
      ...ctx.prePost(el, id),
      externalService: parseRef(childText(extensions, 'externalServiceRefPO')!),
      mappings: readMappings(el),
    };
    const ref = childText(extensions, 'externalServiceRef');
    const operationRef = attr(el, 'operationRef');
    if (ref !== undefined) node.externalServiceRef = ref;
    if (operationRef !== undefined) node.operationRef = operationRef;
  } else if (el.name === 'formTask') {
    node = { kind: 'coach', ...common, controls: readControls(el), boundaryEvents: [] };
    const paths = childText(extensions, 'validationStayOnPagePaths');
    if (paths !== undefined) node.validationStayOnPagePaths = paths;
    extra.add('formDefinition');
  } else if (TASK_ELEMENTS.has(el.name)) {
    node = { kind: 'task', ...common, ...activityExtras(el, id, ctx) };
  } else if (ctx.subProcesses && SUB_PROCESS_ELEMENTS.has(el.name)) {
    node = { kind: 'subProcess', ...common, triggeredByEvent: attr(el, 'triggeredByEvent') === 'true', ...activityExtras(el, id, ctx) };
    // Its children are nodes and flows, read by the caller; only extensionElements is checked here.
    for (const c of el.children) extra.add(c.name);
  } else {
    return { kind: 'unknown', ...common, raw: el };
  }
  const known = new Set([...STEP_CHILDREN, ...(ctx.stepChildren ?? []), ...extra]);
  const knownExtensions = ctx.stepExtensions ? new Set([...STEP_EXTENSIONS, ...ctx.stepExtensions]) : STEP_EXTENSIONS;
  reportUnknownChildren(el, id, known, knownExtensions, ctx);
  return node;
}

/** Loop and activity condition of an activity, each left out when absent. */
function activityExtras(el: XmlElement, id: string, ctx: NodeReadContext) {
  const loop = ctx.loop(el, id);
  const condition = readActivityCondition(el);
  return { ...(loop ? { loop } : {}), ...(condition ? { condition } : {}) };
}

/** extensionElements/userTaskSettings of a user task, values as written. */
function readUserTask(settings: XmlElement): TwxUserTaskSettings {
  const out: TwxUserTaskSettings = {};
  const assignmentType = childText(settings, 'activityAssignmentType');
  const priority = childText(child(settings, 'activityPriority'), 'priority');
  const subject = childText(settings, 'subject');
  if (assignmentType !== undefined) out.assignmentType = assignmentType;
  if (priority !== undefined) out.priority = priority;
  const due = child(settings, 'activityDueDate');
  if (due) {
    const dueDate: NonNullable<TwxUserTaskSettings['dueDate']> = {};
    const type = attr(due, 'type');
    const value = child(due, 'dueDate');
    if (type !== undefined) dueDate.type = type;
    if (value) {
      dueDate.value = textContent(value);
      const unit = attr(value, 'unit');
      const timeOfDay = attr(value, 'timeOfDay');
      if (unit !== undefined) dueDate.unit = unit;
      if (timeOfDay !== undefined) dueDate.timeOfDay = timeOfDay;
    }
    out.dueDate = dueDate;
  }
  if (subject !== undefined) out.subject = subject;
  return out;
}

/** Pre- and post-assignment scripts: BPMN2 first, the classic processPrePosts when BPMN2 has none. */
function prePost(el: XmlElement, id: string, ctx: ReadContext): TwxPrePost {
  const ext = child(el, 'extensionElements');
  const out: TwxPrePost = {};
  const classic = ctx.prePosts.get(id);
  const pick = (tag: string, kind: 'preAssignment' | 'postAssignment', classicText: string | undefined) => {
    const bpmn = readScriptText(child(ext, tag), kind);
    if (bpmn && classicText !== undefined && classicText !== bpmn.text) {
      ctx.issues.push({
        code: 'model-mismatch',
        message: `The classic ${kind} script differs from the BPMN2 one; the BPMN2 script is read.`,
        objectId: ctx.objectId,
        elementId: id,
      });
    }
    return bpmn ?? (classicText !== undefined ? { kind, text: classicText } : undefined);
  };
  const pre = pick('preAssignmentScript', 'preAssignment', classic?.pre);
  const post = pick('postAssignmentScript', 'postAssignment', classic?.post);
  if (pre) out.preAssignment = pre;
  if (post) out.postAssignment = post;
  return out;
}

function readEvent(el: XmlElement, common: Omit<TwxEventNode, 'kind' | 'position' | 'definitions'>, position: TwxEventNode['position'], ctx: NodeReadContext): TwxEventNode {
  const node: TwxEventNode = {
    kind: 'event',
    ...common,
    position,
    definitions: el.children.filter((c) => c.name.endsWith('EventDefinition')).map(eventDefinition),
    ...ctx.prePost(el, common.id),
  };
  const correlation = childText(child(el, 'extensionElements'), 'correlationParameterId');
  if (correlation !== undefined) {
    for (const def of node.definitions) if (def.kind === 'message') def.correlationParameterId = correlation;
  }
  const attached = attr(el, 'attachedToRef');
  if (attached !== undefined) node.attachedToId = attached;
  const cancel = attr(el, 'cancelActivity');
  if (cancel === 'true' || cancel === 'false') node.interrupting = cancel === 'true';
  const parallel = attr(el, 'parallelMultiple');
  if (parallel === 'true' || parallel === 'false') node.parallelMultiple = parallel === 'true';
  const mappings = readMappings(el);
  if (mappings.outputs.length > 0) node.outputMappings = mappings.outputs;
  if (mappings.inputs.length > 0) node.inputMappings = mappings.inputs;
  const endStateId = childText(child(el, 'extensionElements'), 'endStateId');
  if (endStateId !== undefined) node.endStateId = endStateId;
  return node;
}

const TIMER_FIELDS = [
  'dateType',
  'relativeDirection',
  'relativeTime',
  'relativeTimeResolution',
  'toleranceInterval',
  'toleranceIntervalResolution',
  'useCalendar',
] as const;

function eventDefinition(def: XmlElement): TwxEventDefinition {
  const settings = (name: string) => child(child(def, 'extensionElements'), name);
  switch (def.name) {
    case 'errorEventDefinition': {
      const s = settings('errorEventSettings');
      if (!s) return { kind: 'error' };
      const code = childText(s, 'errorCode');
      return { kind: 'error', catchAll: childText(s, 'catchAll') === 'true', ...(code !== undefined ? { errorCode: code } : {}) };
    }
    case 'timerEventDefinition': {
      const s = settings('timerEventSettings');
      if (!s) return { kind: 'unknown', element: def.name, raw: def };
      const timer: TwxTimerDefinition = { kind: 'timer' };
      for (const field of TIMER_FIELDS) {
        const value = childText(s, field);
        if (value !== undefined) timer[field] = value;
      }
      return timer;
    }
    case 'ucaMessageEventDefinition':
      return messageDefinition(def);
    case 'stayOnPageEventDefinition':
      return { kind: 'stayOnPage' };
    case 'postponeTaskEventDefinition':
      return { kind: 'postponeTask' };
    case 'terminateEventDefinition':
      return { kind: 'terminate' };
    default:
      return { kind: 'unknown', element: def.name, raw: def };
  }
}

/** ucaMessageEventDefinition: the UCA, the BPD event and the event's script (triggerTargetInSnapshotCtx is skipped). */
function messageDefinition(def: XmlElement): TwxMessageDefinition {
  const out: TwxMessageDefinition = { kind: 'message' };
  const uca = childText(def, 'attachedUCA');
  const eventId = childText(def, 'bpdEventId');
  const consume = childText(def, 'consumeMessage');
  const durable = childText(def, 'durableSubscription');
  if (uca !== undefined) out.uca = parseRef(uca);
  if (eventId !== undefined) out.eventId = eventId;
  if (consume !== undefined) out.consumeMessage = consume === 'true';
  if (durable !== undefined) out.durableSubscription = durable === 'true';
  const script = readScriptText(child(def, 'script'), 'messageEvent');
  if (script) out.script = script;
  return out;
}

/** Every control of a coach, nested ones (contributions of a section) included, in document order. */
function readControls(formTask: XmlElement): TwxCoachControl[] {
  const layout = child(child(child(formTask, 'formDefinition'), 'coachDefinition'), 'layout');
  const out: TwxCoachControl[] = [];
  const visit = (e: XmlElement) => {
    if ((e.name === 'layoutItem' || e.name === 'contributions') && child(e, 'layoutItemId')) {
      const control: TwxCoachControl = { id: childText(e, 'layoutItemId') ?? '' };
      const labelOption = children(e, 'configData').find((c) => childText(c, 'optionName') === '@label');
      const label = childText(labelOption, 'value');
      if (label) control.label = label;
      const view = childText(e, 'viewUUID');
      if (view) control.view = parseRef(view);
      const binding = childText(e, 'binding');
      if (binding) control.binding = binding;
      out.push(control);
    }
    for (const c of e.children) if (c.name !== 'configData') visit(c);
  };
  if (layout) layout.children.forEach(visit);
  return out;
}

/** Reports the children of an element (and of its extensionElements) that are neither read nor skipped on purpose. */
function reportUnknownChildren(el: XmlElement, elementId: string, known: ReadonlySet<string>, knownExtensions: ReadonlySet<string>, ctx: NodeReadContext): void {
  const report = (name: string) =>
    ctx.issues.push({
      code: 'unknown-child',
      message: `<${el.name}> has a child <${name}> the reader does not know; it is not read.`,
      objectId: ctx.objectId,
      elementId,
      element: name,
    });
  for (const c of el.children) if (!known.has(c.name)) report(c.name);
  for (const c of child(el, 'extensionElements')?.children ?? []) if (!knownExtensions.has(c.name)) report(c.name);
}
