// Reads a BPD object of a TWX export (objects/25.*.xml) into TwxProcess.
// Forms verified on BAW 8.6.6 exports.
//
// A BPD object carries two models of the same diagram, with the same flow
// object ids:
//   - <bpmn2Data>: the BPMN2 model as escaped XML. The source of the nodes,
//     flows, names, conditions, scripts, mappings, loops, pre/post
//     assignments, activity conditions and event definitions. Nodes are read
//     by the service reader's readNode; sub-processes are walked here, their
//     nodes carry the sub-process id as parentId.
//   - <BusinessProcessDiagram>: the classic model, pool > lane > flowObject.
//     Read for the lanes (names, order, heights; their flow objects, attached
//     boundary events included) and the positions: flowObject/position/location
//     relative to its lane. It leaves out lanes without flow objects, which
//     BAW still draws; those come from the BPMN2 laneSet (empty, with their
//     nodeVisualInfo height), in laneSet order. Without classic lanes, the
//     BPMN2 laneSet gives the lanes. Also read: pool/privateVariable (variable
//     defaults), pool/trackedField, pool/inputParameter (instance
//     correlators), pool/epv (EPV links when BPMN2 has none), and the
//     flowObject's assignments and loop fields when BPMN2 has none.
//
//   pre/post          BPMN2 <activity>/extensionElements/preAssignment and
//   assignments       postAssignment: target in <from>, value in <to>; classic
//                     flowObject/assignment (assignTime 1 pre, 2 post, same
//                     reversal) when BPMN2 has none
//   loops             extensionElements/loopSettings; classic component
//                     loopType (1 standard, 2 multi-instance), loopCondition,
//                     loopMaximum, startQuantity, MIOrdering (0 sequential),
//                     MIFlowCondition (0 All, 1 Complex), MIComplexCondition,
//                     cancelRemainingInstances when BPMN2 has none
//   sub-process       objects/25.<sub-process id> with parentBpdId and no BPMN2
//   diagrams          model: the sub-process's lanes, and the lane and classic
//                     position of the nodes directly inside it
//
// A difference between the two models is a "model-mismatch" issue; BPMN2
// wins. Problems are issues; reading goes on.

import {
  classicSignature,
  mergeClassicParameters,
  readDocumentation,
  readIoParameters,
  readLoop,
  readVariable,
} from './activities';
import type {
  TwxAssignment,
  TwxClassicPosition,
  TwxIssue,
  TwxLane,
  TwxLaneDiagram,
  TwxLoop,
  TwxNode,
  TwxPoint,
  TwxPrePost,
  TwxProcess,
  TwxVariable,
} from './model';
import { parseRef } from './resolver';
import { CONTAINER_CHILDREN, readFlow, readNode, type NodeReadContext } from './serviceReader';
import { readNodeVisual } from './visual';
import { attr, child, childText, children, descendants, first, parseXml, textContent, type XmlElement } from './xml';
import { DoctypeError } from './xmlGuard';

/** Children of a BPD activity known to this reader besides the shared ones (team routing, decision 9). */
const BPD_STEP_CHILDREN = new Set(['activityPerformer']);
/** extensionElements children of a BPD node known to this reader besides the shared ones. */
const BPD_STEP_EXTENSIONS = new Set(['preAssignment', 'postAssignment']);

/** The classic model of one diagram: its lanes and the positions of its flow objects. */
interface ClassicDiagram {
  lanes: TwxLaneDiagram;
  positions: Map<string, TwxClassicPosition>;
  /** flowObject elements by id (assignments and loop fields). */
  flowObjects: Map<string, XmlElement>;
}

/**
 * Reads a BPD object (the root element of its file). Undefined when the file
 * holds no <bpd>. Problems are pushed to `issues`.
 * @param otherObject the XML of another object of the export by id, for the
 *   diagrams of the BPD's sub-processes; without it their nodes have no lane
 *   and no classic position.
 */
export function readBpd(
  root: XmlElement,
  objectId: string,
  issues: TwxIssue[],
  otherObject?: (id: string) => string | undefined,
): TwxProcess | undefined {
  const bpd = child(root, 'bpd') ?? first(root, 'bpd');
  if (!bpd) return undefined;
  const report = (issue: Omit<TwxIssue, 'objectId'>) => issues.push({ ...issue, objectId });
  const id = attr(bpd, 'id') ?? childText(bpd, 'bpdId') ?? objectId;
  const process: TwxProcess = {
    kind: 'bpd',
    id,
    name: attr(bpd, 'name') ?? '',
    hasModel: false,
    inputs: [],
    outputs: [],
    variables: [],
    epvs: [],
    nodes: [],
    flows: [],
  };
  const parentBpdId = childText(bpd, 'parentBpdId');
  if (parentBpdId !== undefined) process.parentBpdId = parentBpdId;
  const description = childText(bpd, 'description');
  if (description !== undefined) process.description = description;
  const label = `BPD "${process.name || id}"`;

  const data = childText(bpd, 'bpmn2Data');
  if (!data) {
    // A sub-process diagram object has no BPMN2 model of its own: its BPD reads it.
    if (parentBpdId === undefined) report({ code: 'no-model', message: `${label} has no BPMN2 model in the export.` });
    return process;
  }
  let definitions: XmlElement;
  try {
    definitions = parseXml(data);
  } catch (err) {
    // Parser messages can quote the model: never pass them on.
    if (err instanceof DoctypeError) report({ code: 'doctype', message: `The BPMN2 model of ${label} has a DOCTYPE declaration and is not read.` });
    else report({ code: 'unreadable-model', message: `The BPMN2 model of ${label} is not well-formed XML and is not read.` });
    return process;
  }
  const bpmnProcess = first(definitions, 'process');
  if (!bpmnProcess) {
    report({ code: 'no-process', message: `${label} has no BPMN2 process in the export.` });
    return process;
  }
  process.hasModel = true;
  const bpmnId = attr(bpmnProcess, 'id');
  if (bpmnId !== undefined) process.bpmnId = bpmnId;
  const documentation = readDocumentation(bpmnProcess);
  if (documentation !== undefined) process.documentation = documentation;

  const pools = children(bpd, 'BusinessProcessDiagram').flatMap((d) => children(d, 'pool'));
  const classic = readClassicDiagram(bpd, bpmnProcess);
  const ctx: NodeReadContext = {
    objectId,
    scriptKind: 'server',
    issues,
    // Set after the walk: which diagram places a node depends on its sub-process.
    classicPosition: () => undefined,
    prePost: (el, nodeId) => prePost(el, nodeId, classic.flowObjects.get(nodeId), report),
    loop: (el, nodeId) => loop(el, nodeId, classic.flowObjects.get(nodeId), report),
    subProcesses: true,
    stepChildren: BPD_STEP_CHILDREN,
    stepExtensions: BPD_STEP_EXTENSIONS,
  };
  walk(bpmnProcess, undefined, process, ctx);
  const defaults = new Map(process.nodes.map((n) => [n.id, n.defaultFlowId]));
  for (const flow of process.flows) flow.isDefault = defaults.get(flow.sourceId) === flow.id;

  const lanes = classic.lanes.lanes.length > 0 ? classic.lanes : bpmnLanes(bpmnProcess);
  if (lanes.lanes.length > 0) process.lanes = lanes;
  place(process.nodes, lanes.lanes, classic.positions, undefined);
  if (otherObject) readSubProcessDiagrams(process.nodes, otherObject, report);

  const io = readIoParameters(bpmnProcess);
  const signature = classicSignature(children(bpd, 'bpdParameter'), 'bpdParameterId');
  process.inputs = mergeClassicParameters(io.inputs, signature.filter((p) => p.direction === 'input'), report);
  process.outputs = mergeClassicParameters(io.outputs, signature.filter((p) => p.direction === 'output'), report);
  const correlators = new Map(
    pools.flatMap((p) => children(p, 'inputParameter')).map((p) => [childText(p, 'bpdParameterId'), childText(p, 'isProcessInstanceCorrelator')]),
  );
  for (const input of process.inputs) {
    const flag = correlators.get(input.id);
    if (flag !== undefined) input.correlator = flag.toLowerCase() === 'true';
  }
  process.variables = readVariables(bpmnProcess, pools, report);
  process.epvs = epvLinks(bpmnProcess, pools);
  return process;
}

// ---------------------------------------------------------------------------
// BPMN2 model

/** Nodes and flows of a process or sub-process, in document order; a sub-process's children follow it. */
function walk(container: XmlElement, parentId: string | undefined, process: TwxProcess, ctx: NodeReadContext): void {
  for (const el of container.children) {
    if (el.name === 'sequenceFlow') {
      process.flows.push(readFlow(el, ctx));
      continue;
    }
    if (CONTAINER_CHILDREN.has(el.name)) continue;
    const id = attr(el, 'id');
    if (!id) {
      ctx.issues.push({ code: 'missing-id', message: `A <${el.name}> without an id is not read.`, objectId: ctx.objectId, element: el.name });
      continue;
    }
    const node = readNode(el, id, ctx);
    if (parentId !== undefined) node.parentId = parentId;
    process.nodes.push(node);
    if (node.kind === 'subProcess') walk(el, id, process, ctx);
  }
}

/** Top-level lanes of the BPMN2 laneSet, used when the classic model has none. */
function bpmnLanes(bpmnProcess: XmlElement): TwxLaneDiagram {
  return {
    lanes: children(bpmnProcess, 'laneSet').flatMap((set) =>
      children(set, 'lane').map((el) => {
        const lane: TwxLane = { id: attr(el, 'id') ?? '', name: el.attrs.name ?? '', nodeIds: flowNodeRefs(el), source: 'bpmn2' };
        const height = readNodeVisual(el)?.height;
        if (height !== undefined && height > 0) lane.height = height;
        return lane;
      }),
    ),
  };
}

function flowNodeRefs(lane: XmlElement): string[] {
  return children(lane, 'flowNodeRef')
    .map((r) => textContent(r).trim())
    .filter((s) => s.length > 0);
}

// ---------------------------------------------------------------------------
// Pre- and post-assignments, loops

/** BPMN2 assignments, else the classic ones; a difference is an issue. */
function prePost(el: XmlElement, nodeId: string, flowObject: XmlElement | undefined, report: (issue: Omit<TwxIssue, 'objectId'>) => void): TwxPrePost {
  const ext = child(el, 'extensionElements');
  const classic = children(flowObject, 'assignment');
  const out: TwxPrePost = {};
  const pick = (tag: 'preAssignment' | 'postAssignment', assignTime: string) => {
    const bpmn = children(ext, tag).map((a) => assignment(a));
    const old = classic.filter((a) => childText(a, 'assignTime') === assignTime).map((a) => assignment(a));
    if (bpmn.length > 0 && old.length > 0 && JSON.stringify(bpmn) !== JSON.stringify(old)) {
      report({ code: 'model-mismatch', message: `The classic ${tag}s differ from the BPMN2 ones; the BPMN2 ones are read.`, elementId: nodeId });
    }
    return bpmn.length > 0 ? bpmn : old;
  };
  const pre = pick('preAssignment', '1');
  const post = pick('postAssignment', '2');
  if (pre.length > 0) out.preAssignments = pre;
  if (post.length > 0) out.postAssignments = post;
  return out;
}

/** One assignment: BAW writes the target in <from> and the value in <to>. */
function assignment(el: XmlElement): TwxAssignment {
  const text = (name: string) => {
    const c = child(el, name);
    return c && c.attrs.isNull !== 'true' ? textContent(c) : '';
  };
  return { target: text('from'), value: text('to') };
}

/** extensionElements/loopSettings, else the classic loop fields; a difference is an issue. */
function loop(el: XmlElement, nodeId: string, flowObject: XmlElement | undefined, report: (issue: Omit<TwxIssue, 'objectId'>) => void): TwxLoop | undefined {
  const bpmn = readLoop(el);
  const classic = classicLoop(child(flowObject, 'component'));
  if (bpmn && classic && bpmn.kind !== 'unknown' && JSON.stringify(bpmn) !== JSON.stringify(classic)) {
    report({ code: 'model-mismatch', message: 'The classic loop settings differ from the BPMN2 ones; the BPMN2 ones are read.', elementId: nodeId });
  }
  return bpmn ?? classic;
}

/** The classic component's coded loop fields (see docs/design.md, Loops); undefined when it does not loop. */
function classicLoop(component: XmlElement | undefined): TwxLoop | undefined {
  const type = childText(component, 'loopType');
  const text = (name: string) => childText(component, name);
  if (type === '1') {
    const out: TwxLoop = { kind: 'standard' };
    const condition = text('loopCondition');
    const maximum = text('loopMaximum');
    if (condition !== undefined) out.condition = { kind: 'loopCondition', text: condition };
    if (maximum !== undefined) out.maximum = maximum;
    return out;
  }
  if (type === '2') {
    const out: TwxLoop = {
      kind: 'multiInstance',
      isSequential: text('MIOrdering') === '0',
      cancelRemainingInstances: text('cancelRemainingInstances') === 'true',
    };
    const instances = text('startQuantity');
    const flowCondition = text('MIFlowCondition');
    const condition = text('MIComplexCondition');
    if (instances !== undefined) out.instances = instances;
    if (flowCondition === '0') out.flowCondition = 'All';
    else if (flowCondition === '1') out.flowCondition = 'Complex';
    else if (flowCondition !== undefined) out.flowCondition = flowCondition;
    if (condition !== undefined) out.completionCondition = { kind: 'completionCondition', text: condition };
    return out;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Variables, EPV links

/**
 * BPMN2 dataObjects, with the default value from the classic
 * pool/privateVariable (same id, else same name) and tracking from
 * pool/trackedField.
 */
function readVariables(bpmnProcess: XmlElement, pools: XmlElement[], report: (issue: Omit<TwxIssue, 'objectId'>) => void): TwxVariable[] {
  const byId = new Map<string, XmlElement>();
  const byName = new Map<string, XmlElement>();
  const tracked = new Set<string>();
  for (const pool of pools) {
    for (const v of children(pool, 'privateVariable')) {
      const id = attr(v, 'id');
      const name = childText(v, 'name');
      if (id) byId.set(id, v);
      if (name && !byName.has(name)) byName.set(name, v);
    }
    for (const t of children(pool, 'trackedField')) {
      const name = childText(t, 'name');
      if (name) tracked.add(name);
    }
  }
  const used = new Set<XmlElement>();
  const variables = children(bpmnProcess, 'dataObject').map((obj) => {
    const variable = readVariable(obj);
    if (tracked.has(variable.name)) variable.tracked = true;
    const classic = byId.get(variable.id) ?? byName.get(variable.name);
    if (!classic) return variable;
    used.add(classic);
    const out: TwxVariable = { ...variable, hasDefault: childText(classic, 'hasDefault')?.toLowerCase() === 'true' };
    delete out.defaultValue;
    if (out.hasDefault) out.defaultValue = childText(classic, 'defaultValue') ?? '';
    return out;
  });
  for (const v of byId.values()) {
    if (!used.has(v)) report({ code: 'model-mismatch', message: `The classic variable ${attr(v, 'id')} has no BPMN2 counterpart.`, elementId: attr(v, 'id') });
  }
  return variables;
}

/** EPVs a BPD uses: BPMN2 ioSpecification/extensionElements/epvProcessLinks, else the classic pool/epv. */
function epvLinks(bpmnProcess: XmlElement, pools: XmlElement[]) {
  const links = child(child(child(bpmnProcess, 'ioSpecification'), 'extensionElements'), 'epvProcessLinks');
  const bpmn = children(links, 'epvProcessLinkRef').map((r) => attr(r, 'epvId')).filter((id): id is string => id !== undefined);
  const ids = bpmn.length > 0 ? bpmn : pools.flatMap((p) => children(p, 'epv')).map((e) => childText(e, 'epvId')).filter((id): id is string => id !== undefined);
  return ids.map(parseRef);
}

// ---------------------------------------------------------------------------
// Classic model: lanes and positions

/**
 * Lanes and flow object positions of the classic model of a BPD (or of a
 * sub-process diagram object). With `bpmnProcess`, lanes the classic model
 * leaves out (no flow objects) are added from the BPMN2 laneSet.
 */
function readClassicDiagram(bpd: XmlElement, bpmnProcess?: XmlElement): ClassicDiagram {
  let lanes: TwxLane[] = [];
  const positions = new Map<string, TwxClassicPosition>();
  const flowObjects = new Map<string, XmlElement>();
  for (const diagram of children(bpd, 'BusinessProcessDiagram')) {
    for (const pool of children(diagram, 'pool')) {
      for (const laneEl of children(pool, 'lane')) {
        const laneId = attr(laneEl, 'id') ?? '';
        const nodeIds: string[] = [];
        for (const fo of children(laneEl, 'flowObject')) {
          const foId = attr(fo, 'id');
          if (!foId) continue;
          nodeIds.push(foId);
          flowObjects.set(foId, fo);
          const location = readLocation(child(child(fo, 'position'), 'location'));
          if (location) positions.set(foId, { kind: 'inLane', laneId, location });
          for (const ev of descendants(fo, 'attachedEvent')) {
            const evId = attr(ev, 'id');
            if (!evId) continue;
            nodeIds.push(evId);
            positions.set(evId, { kind: 'attached', laneId, hostId: foId });
          }
        }
        const lane: TwxLane = { id: laneId, name: childText(laneEl, 'name') ?? '', nodeIds, source: 'classic' };
        const height = Number(childText(laneEl, 'height'));
        if (Number.isFinite(height) && height > 0) lane.height = height;
        lanes.push(lane);
      }
    }
  }
  if (bpmnProcess) lanes = withEmptyBpmnLanes(lanes, bpmnProcess);
  const out: TwxLaneDiagram = { lanes };
  const width = Number(attr(child(child(first(bpd, 'pool'), 'dimension'), 'size'), 'w'));
  if (Number.isFinite(width)) out.poolWidth = width;
  return { lanes: out, positions, flowObjects };
}

function readLocation(loc: XmlElement | undefined): TwxPoint | undefined {
  const x = Number(attr(loc, 'x'));
  const y = Number(attr(loc, 'y'));
  return loc && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
}

/**
 * The classic model leaves out lanes without flow objects that BAW still
 * draws (e.g. an empty System lane); the BPMN2 laneSet has them, with their
 * height in nodeVisualInfo. They are added in laneSet order, as empty lanes.
 * Lanes without a height are not added.
 */
function withEmptyBpmnLanes(lanes: TwxLane[], bpmnProcess: XmlElement): TwxLane[] {
  if (lanes.length === 0) return lanes;
  const known = new Set(lanes.map((l) => l.id));
  const merged: TwxLane[] = [];
  let next = 0;
  for (const set of children(bpmnProcess, 'laneSet')) {
    for (const el of children(set, 'lane')) {
      const id = attr(el, 'id') ?? '';
      if (known.has(id)) {
        // Classic lanes keep their own order; take them up to this one.
        while (next < lanes.length) {
          const lane = lanes[next++];
          merged.push(lane);
          if (lane.id === id) break;
        }
        continue;
      }
      if (!id || children(el, 'flowNodeRef').length > 0) continue;
      const height = readNodeVisual(el)?.height;
      if (height === undefined || !(height > 0)) continue;
      merged.push({ id, name: el.attrs.name ?? '', nodeIds: [], height, source: 'bpmn2' });
    }
  }
  merged.push(...lanes.slice(next));
  return merged;
}

/**
 * Puts the nodes the lanes name in their lane, and gives them their classic
 * position: the top-level nodes, or with `parentId` the nodes directly inside
 * that sub-process.
 */
function place(nodes: TwxNode[], lanes: TwxLane[], positions: Map<string, TwxClassicPosition>, parentId: string | undefined): void {
  const byId = new Map(nodes.filter((n) => n.parentId === parentId).map((n) => [n.id, n]));
  for (const lane of lanes) {
    for (const nodeId of lane.nodeIds) {
      const node = byId.get(nodeId);
      if (node) node.laneId = lane.id;
    }
  }
  for (const [nodeId, position] of positions) {
    const node = byId.get(nodeId);
    if (node) (node.diagram ??= {}).classic = position;
  }
}

/**
 * BAW keeps the diagram of each sub-process and event sub-process as an
 * object of its own: "25." and the sub-process id, with the BPD as its
 * parentBpdId and no BPMN2 model. Its lanes become the sub-process's lanes;
 * its flow objects, the nodes directly inside the sub-process, get their lane
 * and classic position.
 */
function readSubProcessDiagrams(nodes: TwxNode[], otherObject: (id: string) => string | undefined, report: (issue: Omit<TwxIssue, 'objectId'>) => void): void {
  for (const sub of nodes) {
    if (sub.kind !== 'subProcess') continue;
    const xml = otherObject(`25.${sub.id}`);
    if (xml === undefined) continue;
    let bpd: XmlElement | undefined;
    try {
      const root = parseXml(xml);
      bpd = child(root, 'bpd') ?? first(root, 'bpd');
    } catch {
      report({ code: 'unreadable-object', message: `The diagram of sub-process ${sub.id} (objects/25.${sub.id}.xml) cannot be parsed.`, elementId: sub.id });
      continue;
    }
    if (!bpd || !childText(bpd, 'parentBpdId')) continue;
    const classic = readClassicDiagram(bpd);
    if (classic.lanes.lanes.length > 0) sub.lanes = classic.lanes;
    place(nodes, classic.lanes.lanes, classic.positions, sub.id);
  }
}

