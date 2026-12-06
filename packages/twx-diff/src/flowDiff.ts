// Compares the elements of two versions of a BPD or a service: nodes, flows
// and lanes, their scripts and mappings. The matching follows Lanescope's
// version comparison (packages/lanescope/src/diff/diff.ts), on twx-kit's raw
// model:
//
// Nodes are paired in three passes; each pass looks only at the nodes the
// earlier passes left unpaired:
//   a. Same id and the same kind family. BPMN2 element ids are stable
//      between snapshots of one app.
//   b. Same name, kind family and scope (parents paired, or both at the top
//      level), when that name is unique on both sides. Ids change when an
//      element is copied or the app imported again. Repeated until nothing
//      new pairs, so the children of a sub-process paired here can pair too.
//   c. Renamed: same kind family, paired lanes, the same paired predecessors
//      and the same paired successors (neither set empty), when there is one
//      candidate on each side. Repeated until nothing new pairs. Catches a
//      rename whose id changed too.
// Kind families: activities (calls, tasks, script tasks, integration steps,
// coaches, sub-processes, unknown elements), gateways, start events, end
// events and intermediate (and boundary) events. A change of kind within a
// family is a change ("Type"). Flows pair by id, else by paired source and
// target when one flow on each side joins them. Lanes pair by id, else by a
// unique name. The lanes of a sub-process's own diagram pair the same way,
// within each pair of sub-processes; nodes are paired again with them, so
// pass c works for the nodes inside too.
//
// Positions, sizes, ports and lane heights are compared apart: an element
// whose only differences are layout is counted, not listed.

import type { TwxFlow, TwxLane, TwxNode, TwxProcess, TwxService } from 'twx-kit/core';
import type { PairContext } from './context';
import { diffText, normalizeLineEnds } from './lineDiff';
import { capitalize, family, flagChange, linesNote, loopText, nodeType, scriptKindLabel, stableJson, textChange, timerText, type Family } from './labels';
import { flowScripts, nodeMappings, nodeScripts, type MappingSlot, type ScriptSlot } from './slots';
import { displayName, enclosingNames, plainDocumentation, type Side } from './side';
import type { CalledRef, ElementChange, FieldChange, LayoutElement, Location, MappingChange, ScriptChange } from './types';

type FlowModel = TwxProcess | TwxService;

export interface ElementsDiff {
  elements: ElementChange[];
  scripts: ScriptChange[];
  mappings: MappingChange[];
  /** Elements whose only differences are layout. */
  layoutElements: LayoutElement[];
  /** Object-level layout (pool width, a service's start point) differs. */
  objectLayout: boolean;
  matches: { byId: number; byName: number; byNeighbors: number };
}

// ---------------------------------------------------------------------------
// Matching

/** Pairs of base and head ids, both ways. */
class Matching {
  readonly toHead = new Map<string, string>();
  readonly toBase = new Map<string, string>();

  add(baseId: string, headId: string): void {
    this.toHead.set(baseId, headId);
    this.toBase.set(headId, baseId);
  }
}

/** Marks a base id that has no pair, so it never equals a head id. */
const UNPAIRED = '\u0001';
const SEP = '\u0000';
/** Most times nodes are paired again with the lanes of newly paired sub-processes; a guard. */
const MAX_LANE_ROUNDS = 8;

/** Pairs the items whose key occurs exactly once on each side; returns how many were paired. */
function pairUnique<B extends { id: string }, H extends { id: string }>(
  m: Matching,
  base: B[],
  head: H[],
  baseKey: (b: B) => string | undefined,
  headKey: (h: H) => string | undefined,
): number {
  const group = <T>(items: T[], key: (t: T) => string | undefined) => {
    const out = new Map<string, T[]>();
    for (const item of items) {
      const k = key(item);
      if (k === undefined) continue;
      const list = out.get(k);
      if (list) list.push(item);
      else out.set(k, [item]);
    }
    return out;
  };
  const headGroups = group(head, headKey);
  let paired = 0;
  for (const [key, bs] of group(base, baseKey)) {
    const hs = headGroups.get(key);
    if (bs.length === 1 && hs?.length === 1) {
      m.add(bs[0].id, hs[0].id);
      paired++;
    }
  }
  return paired;
}

function lanesOf(model: FlowModel): TwxLane[] {
  return model.kind === 'bpd' ? (model.lanes?.lanes ?? []) : [];
}

function matchLanes(base: TwxLane[], head: TwxLane[]): Matching {
  const m = new Matching();
  const headIds = new Set(head.map((l) => l.id));
  for (const b of base) if (headIds.has(b.id) && !m.toBase.has(b.id)) m.add(b.id, b.id);
  pairUnique(
    m,
    base.filter((b) => !m.toHead.has(b.id)),
    head.filter((h) => !m.toBase.has(h.id)),
    (l) => l.name.trim() || undefined,
    (l) => l.name.trim() || undefined,
  );
  return m;
}

/** The pairs of `processLanes` and of the own lanes of every pair of sub-processes. */
function withSubProcessLanes(processLanes: Matching, base: FlowModel, head: FlowModel, nodes: Matching): Matching {
  const m = new Matching();
  for (const [b, h] of processLanes.toHead) m.add(b, h);
  const headById = new Map(head.nodes.map((n) => [n.id, n]));
  for (const b of base.nodes) {
    if (b.kind !== 'subProcess' || !b.lanes) continue;
    const hId = nodes.toHead.get(b.id);
    const h = hId !== undefined ? headById.get(hId) : undefined;
    if (h?.kind !== 'subProcess' || !h.lanes) continue;
    for (const [bl, hl] of matchLanes(b.lanes.lanes, h.lanes.lanes).toHead) m.add(bl, hl);
  }
  return m;
}

function edges(flows: TwxFlow[]): { prev: Map<string, Set<string>>; next: Map<string, Set<string>> } {
  const prev = new Map<string, Set<string>>();
  const next = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key);
    if (set) set.add(value);
    else map.set(key, new Set([value]));
  };
  for (const f of flows) {
    add(next, f.sourceId, f.targetId);
    add(prev, f.targetId, f.sourceId);
  }
  return { prev, next };
}

interface NodeMatching {
  nodes: Matching;
  by: Map<string, 'id' | 'name' | 'neighbors'>;
  counts: { byId: number; byName: number; byNeighbors: number };
}

function matchNodes(base: FlowModel, head: FlowModel, lanes: Matching): NodeMatching {
  const m = new Matching();
  const by = new Map<string, 'id' | 'name' | 'neighbors'>();
  const counts = { byId: 0, byName: 0, byNeighbors: 0 };
  const unpairedBase = () => base.nodes.filter((n) => !m.toHead.has(n.id));
  const unpairedHead = () => head.nodes.filter((n) => !m.toBase.has(n.id));
  const mark = (pass: 'id' | 'name' | 'neighbors') => {
    for (const id of m.toBase.keys()) if (!by.has(id)) by.set(id, pass);
  };

  // a. Same id, same family.
  const headById = new Map(head.nodes.map((n) => [n.id, n]));
  for (const b of base.nodes) {
    const h = headById.get(b.id);
    if (h && !m.toBase.has(h.id) && family(b) === family(h)) {
      m.add(b.id, h.id);
      counts.byId++;
    }
  }
  mark('id');

  // b. Same name, family and scope; unique on both sides.
  const baseScope = (n: TwxNode) => (n.parentId === undefined ? '' : (m.toHead.get(n.parentId) ?? UNPAIRED + n.parentId));
  for (;;) {
    const paired = pairUnique(
      m,
      unpairedBase(),
      unpairedHead(),
      (n) => (n.name.trim() ? [family(n), baseScope(n), n.name.trim()].join(SEP) : undefined),
      (n) => (n.name.trim() ? [family(n), n.parentId ?? '', n.name.trim()].join(SEP) : undefined),
    );
    counts.byName += paired;
    if (paired === 0) break;
  }
  mark('name');

  // c. Same family, lane and paired neighbours; one candidate on each side.
  const baseEdges = edges(base.flows);
  const headEdges = edges(head.flows);
  const baseLane = (n: TwxNode) => (n.laneId === undefined ? '' : (lanes.toHead.get(n.laneId) ?? UNPAIRED + n.laneId));
  const pairedIds = (ids: Set<string> | undefined, map: (id: string) => string | undefined) =>
    [...new Set([...(ids ?? [])].map(map).filter((id): id is string => id !== undefined))].sort();
  const neighbourKey = (fam: Family, lane: string, prev: string[], next: string[]) =>
    prev.length === 0 || next.length === 0 ? undefined : [fam, lane, prev.join(','), next.join(',')].join(SEP);
  for (;;) {
    const toHead = (id: string) => m.toHead.get(id);
    const ifPaired = (id: string) => (m.toBase.has(id) ? id : undefined);
    const paired = pairUnique(
      m,
      unpairedBase(),
      unpairedHead(),
      (n) => neighbourKey(family(n), baseLane(n), pairedIds(baseEdges.prev.get(n.id), toHead), pairedIds(baseEdges.next.get(n.id), toHead)),
      (n) => neighbourKey(family(n), n.laneId ?? '', pairedIds(headEdges.prev.get(n.id), ifPaired), pairedIds(headEdges.next.get(n.id), ifPaired)),
    );
    counts.byNeighbors += paired;
    if (paired === 0) break;
  }
  mark('neighbors');
  return { nodes: m, by, counts };
}

function matchFlows(base: TwxFlow[], head: TwxFlow[], nodes: Matching): Matching {
  const m = new Matching();
  const headIds = new Set(head.map((f) => f.id));
  for (const b of base) if (headIds.has(b.id) && !m.toBase.has(b.id)) m.add(b.id, b.id);
  pairUnique(
    m,
    base.filter((b) => !m.toHead.has(b.id)),
    head.filter((h) => !m.toBase.has(h.id)),
    (f) => {
      const source = nodes.toHead.get(f.sourceId);
      const target = nodes.toHead.get(f.targetId);
      return source !== undefined && target !== undefined ? source + SEP + target : undefined;
    },
    (f) => f.sourceId + SEP + f.targetId,
  );
  return m;
}

// ---------------------------------------------------------------------------
// Comparison

/** One side of the comparison of a pair of objects: the side, the model, the object's name and lookups. */
interface View {
  side: Side;
  model: FlowModel;
  objectName: string;
  objectId: string;
  nodes: Map<string, TwxNode>;
  flows: Map<string, TwxFlow>;
  lanes: Map<string, TwxLane>;
}

function view(side: Side, model: FlowModel, objectId: string, objectName: string): View {
  const subLanes = model.nodes.flatMap((n) => (n.kind === 'subProcess' ? (n.lanes?.lanes ?? []) : []));
  return {
    side,
    model,
    objectName,
    objectId,
    nodes: new Map(model.nodes.map((n) => [n.id, n])),
    flows: new Map(model.flows.map((f) => [f.id, f])),
    lanes: new Map([...lanesOf(model), ...subLanes].map((l) => [l.id, l])),
  };
}

/** A flow's name as shown: its name, else "Source → Target". */
function flowName(f: TwxFlow, v: View): string {
  if (f.name.trim()) return f.name.trim();
  const end = (id: string) => displayName(v.nodes.get(id)?.name);
  return `${end(f.sourceId)} → ${end(f.targetId)}`;
}

function flowEnclosing(f: TwxFlow, v: View): string[] {
  const source = v.nodes.get(f.sourceId);
  return source ? enclosingNames({ ...(source.parentId !== undefined ? { parentId: source.parentId } : {}) }, v.nodes) : [];
}

function laneEnclosing(l: TwxLane, v: View): string[] {
  const owner = v.model.nodes.find((n) => n.kind === 'subProcess' && n.lanes?.lanes.some((x) => x.id === l.id));
  return owner ? [...enclosingNames(owner, v.nodes), displayName(owner.name)] : [];
}

/** The object a call, an integration step or a message event points at. */
export function calledRefOf(n: TwxNode, side: Side): CalledRef | undefined {
  const ref = n.kind === 'call' ? n.calledElement : n.kind === 'integration' ? n.externalService : undefined;
  if (!ref) return undefined;
  return { id: ref.id, name: side.refName(ref) ?? ref.id, scope: side.refScope(ref) };
}

export function scriptChange(
  location: Location,
  objectId: string,
  holderId: string | undefined,
  slot: ScriptSlot,
  status: ScriptChange['status'],
  before: string | undefined,
  after: string | undefined,
): ScriptChange {
  const d = diffText(before, after);
  return {
    location: [...location, scriptKindLabel(slot.kind)],
    objectId,
    ...(holderId !== undefined ? { holderId } : {}),
    scriptKind: slot.kind,
    status,
    ...(slot.language ? { language: slot.language } : {}),
    linesAdded: d.linesAdded,
    linesRemoved: d.linesRemoved,
    ...(before !== undefined ? { before: normalizeLineEnds(before) } : {}),
    ...(after !== undefined ? { after: normalizeLineEnds(after) } : {}),
    hunks: d.hunks,
  };
}

/** Scripts of one holder, as added or removed (an added or removed element or object). */
export function wholeScripts(slots: ScriptSlot[], status: 'added' | 'removed', location: Location, objectId: string, holderId: string | undefined): ScriptChange[] {
  return slots.map((s) => scriptChange(location, objectId, holderId, s, status, status === 'removed' ? s.text : undefined, status === 'added' ? s.text : undefined));
}

export function wholeMappings(slots: MappingSlot[], status: 'added' | 'removed', location: Location, objectId: string, holderId: string | undefined): MappingChange[] {
  return slots.map((m) => ({
    location,
    objectId,
    ...(holderId !== undefined ? { holderId } : {}),
    direction: m.direction,
    parameter: m.parameter,
    status,
    ...(status === 'removed' ? { before: m.value } : { after: m.value }),
  }));
}

/** Compares the scripts and mappings of a pair of holders; adds their changes and a note per kind to `changes`. */
function compareCode(
  b: { scripts: ScriptSlot[]; mappings: MappingSlot[] },
  h: { scripts: ScriptSlot[]; mappings: MappingSlot[] },
  location: Location,
  objectId: string,
  holderId: string,
  out: { scripts: ScriptChange[]; mappings: MappingChange[] },
  changes: FieldChange[],
): void {
  const baseScripts = new Map(b.scripts.map((s) => [s.kind, s]));
  const headScripts = new Map(h.scripts.map((s) => [s.kind, s]));
  for (const hs of h.scripts) {
    const bs = baseScripts.get(hs.kind);
    if (bs && bs.text === hs.text) continue;
    const change = scriptChange(location, objectId, holderId, hs, bs ? 'changed' : 'added', bs?.text, hs.text);
    out.scripts.push(change);
    changes.push({ field: capitalize(scriptKindLabel(hs.kind)), note: `${bs ? 'changed' : 'added'} (${linesNote(change.linesAdded, change.linesRemoved)})` });
  }
  for (const bs of b.scripts) {
    if (headScripts.has(bs.kind)) continue;
    const change = scriptChange(location, objectId, holderId, bs, 'removed', bs.text, undefined);
    out.scripts.push(change);
    changes.push({ field: capitalize(scriptKindLabel(bs.kind)), note: `removed (${linesNote(change.linesAdded, change.linesRemoved)})` });
  }

  const baseMappings = new Map(b.mappings.map((m) => [m.key, m]));
  const headMappings = new Map(h.mappings.map((m) => [m.key, m]));
  const touched = { input: [] as string[], output: [] as string[] };
  for (const hm of h.mappings) {
    const bm = baseMappings.get(hm.key);
    if (bm && bm.value === hm.value) continue;
    out.mappings.push({
      location,
      objectId,
      holderId,
      direction: hm.direction,
      parameter: hm.parameter,
      status: bm ? 'changed' : 'added',
      ...(bm ? { before: bm.value } : {}),
      after: hm.value,
    });
    touched[hm.direction].push(hm.parameter);
  }
  for (const bm of b.mappings) {
    if (headMappings.has(bm.key)) continue;
    out.mappings.push({ location, objectId, holderId, direction: bm.direction, parameter: bm.parameter, status: 'removed', before: bm.value });
    touched[bm.direction].push(bm.parameter);
  }
  if (touched.input.length > 0) changes.push({ field: 'Input mappings', note: `changed: ${[...new Set(touched.input)].join(', ')}` });
  if (touched.output.length > 0) changes.push({ field: 'Output mappings', note: `changed: ${[...new Set(touched.output)].join(', ')}` });
}

interface Ctx {
  pair: PairContext;
  base: View;
  head: View;
  nodes: Matching;
  flows: Matching;
  lanes: Matching;
  inService: boolean;
}

function compareNodes(b: TwxNode, h: TwxNode, ctx: Ctx): { changes: FieldChange[]; layout: boolean } {
  const out: FieldChange[] = [];
  const { pair } = ctx;
  textChange(out, 'Type', nodeType(b, ctx.inService), nodeType(h, ctx.inService));
  const lanePaired = b.laneId === undefined ? h.laneId === undefined : ctx.lanes.toHead.get(b.laneId) === h.laneId;
  if (!lanePaired) textChange(out, 'Lane', ctx.base.lanes.get(b.laneId ?? '')?.name ?? b.laneId, ctx.head.lanes.get(h.laneId ?? '')?.name ?? h.laneId);
  textChange(out, 'Documentation', plainDocumentation(b.documentation), plainDocumentation(h.documentation));

  // The default flow, by the target it leads to.
  const baseDefault = b.defaultFlowId !== undefined ? (ctx.flows.toHead.get(b.defaultFlowId) ?? UNPAIRED + b.defaultFlowId) : undefined;
  if ((b.defaultFlowId !== undefined || h.defaultFlowId !== undefined) && baseDefault !== h.defaultFlowId) {
    const target = (v: View, id: string | undefined) => {
      const f = id !== undefined ? v.flows.get(id) : undefined;
      return f ? flowName(f, v) : undefined;
    };
    out.push({ field: 'Default flow', ...optional('before', target(ctx.base, b.defaultFlowId)), ...optional('after', target(ctx.head, h.defaultFlowId)) });
  }

  if (b.kind === 'call' && h.kind === 'call') {
    if (!pair.sameRef(b.calledElement, h.calledElement)) {
      out.push({ field: 'Called', ...optional('before', pair.base.refName(b.calledElement)), ...optional('after', pair.head.refName(h.calledElement)) });
    }
    textChange(out, 'Activity type', b.activityType, h.activityType);
    textChange(out, 'Assignment', b.userTask?.assignmentType, h.userTask?.assignmentType);
    textChange(out, 'Priority', b.userTask?.priority, h.userTask?.priority);
    const due = (d: NonNullable<typeof b.userTask>['dueDate']) => (d ? [d.value, d.unit, d.timeOfDay ? `at ${d.timeOfDay}` : undefined].filter(Boolean).join(' ') : undefined);
    textChange(out, 'Due date', due(b.userTask?.dueDate), due(h.userTask?.dueDate));
    textChange(out, 'Subject', b.userTask?.subject, h.userTask?.subject);
  }
  if (b.kind === 'integration' && h.kind === 'integration') {
    if (!pair.sameRef(b.externalService, h.externalService)) {
      out.push({ field: 'External service', ...optional('before', pair.base.refName(b.externalService)), ...optional('after', pair.head.refName(h.externalService)) });
    }
    const operation = (ref: string | undefined) => ref?.split(':').pop();
    textChange(out, 'Operation', operation(b.operationRef), operation(h.operationRef));
  }
  if ('loop' in b || 'loop' in h) {
    const bl = 'loop' in b ? b.loop : undefined;
    const hl = 'loop' in h ? h.loop : undefined;
    textChange(out, 'Loop', loopText(bl), loopText(hl));
  }
  if ('condition' in b || 'condition' in h) {
    const bc = 'condition' in b ? b.condition : undefined;
    const hc = 'condition' in h ? h.condition : undefined;
    flagChange(out, 'Conditional', bc?.enabled, hc?.enabled);
  }
  if (b.kind === 'event' && h.kind === 'event') {
    const attached = b.attachedToId !== undefined ? ctx.nodes.toHead.get(b.attachedToId) : undefined;
    if ((b.attachedToId !== undefined || h.attachedToId !== undefined) && attached !== h.attachedToId) {
      textChange(out, 'Attached to', ctx.base.nodes.get(b.attachedToId ?? '')?.name, ctx.head.nodes.get(h.attachedToId ?? '')?.name);
    }
    flagChange(out, 'Interrupting', b.interrupting, h.interrupting);
    flagChange(out, 'Repeating', b.parallelMultiple, h.parallelMultiple);
    textChange(out, 'Timer', timerText(b.definitions.find((d) => d.kind === 'timer')), timerText(h.definitions.find((d) => d.kind === 'timer')));
    const error = (n: typeof b) => {
      const d = n.definitions.find((x) => x.kind === 'error');
      return d?.kind === 'error' ? (d.catchAll ? 'catch all' : (d.errorCode ?? '')) || 'error' : undefined;
    };
    textChange(out, 'Error', error(b), error(h));
    const message = (n: typeof b) => {
      const d = n.definitions.find((x) => x.kind === 'message');
      return d?.kind === 'message' ? d : undefined;
    };
    const bm = message(b);
    const hm = message(h);
    if (bm || hm) {
      if (!pair.sameRef(bm?.uca, hm?.uca)) out.push({ field: 'UCA', ...optional('before', pair.base.refName(bm?.uca)), ...optional('after', pair.head.refName(hm?.uca)) });
      flagChange(out, 'Consume message', bm?.consumeMessage, hm?.consumeMessage);
      flagChange(out, 'Durable subscription', bm?.durableSubscription, hm?.durableSubscription);
      textChange(out, 'Correlation parameter', bm?.correlationParameterId, hm?.correlationParameterId);
    }
    const others = (n: typeof b) => stableJson(n.definitions.filter((d) => d.kind === 'unknown'));
    if (others(b) !== others(h)) out.push({ field: 'Event definition', note: 'changed' });
  }
  if (b.kind === 'gateway' && h.kind === 'gateway') {
    textChange(out, 'Event gateway type', b.eventGatewayType, h.eventGatewayType);
    flagChange(out, 'Instantiate', b.instantiate, h.instantiate);
  }
  if (b.kind === 'coach' && h.kind === 'coach') {
    const controls = (n: typeof b) => new Map(n.controls.map((c) => [c.id, stableJson(c)]));
    const bc = controls(b);
    const hc = controls(h);
    const ids = [...new Set([...hc.keys(), ...bc.keys()])].filter((id) => bc.get(id) !== hc.get(id));
    if (ids.length > 0) out.push({ field: 'Coach controls', note: `changed: ${ids.join(', ')}` });
    // By the control that fires each event; binding ids are generated.
    const events = (n: typeof b) => stableJson(n.boundaryEvents.map((e) => e.controlPath ?? '').sort());
    if (events(b) !== events(h)) out.push({ field: 'Coach events', note: 'changed' });
    textChange(out, 'Validation paths', b.validationStayOnPagePaths, h.validationStayOnPagePaths);
  }
  if (b.kind === 'unknown' && h.kind === 'unknown' && stableJson(b.raw) !== stableJson(h.raw)) out.push({ field: 'Content', note: 'changed' });
  return { changes: out, layout: stableJson(b.diagram ?? null) !== stableJson(h.diagram ?? null) };
}

function compareFlows(b: TwxFlow, h: TwxFlow, ctx: Ctx): { changes: FieldChange[]; layout: boolean } {
  const out: FieldChange[] = [];
  if (ctx.nodes.toHead.get(b.sourceId) !== h.sourceId) textChange(out, 'Source', ctx.base.nodes.get(b.sourceId)?.name ?? b.sourceId, ctx.head.nodes.get(h.sourceId)?.name ?? h.sourceId);
  if (ctx.nodes.toHead.get(b.targetId) !== h.targetId) textChange(out, 'Target', ctx.base.nodes.get(b.targetId)?.name ?? b.targetId, ctx.head.nodes.get(h.targetId)?.name ?? h.targetId);
  flagChange(out, 'Default', b.isDefault, h.isDefault);
  textChange(out, 'Condition order', b.conditionOrder?.toString(), h.conditionOrder?.toString());
  textChange(out, 'Coach event', b.coachEvent?.controlPath, h.coachEvent?.controlPath);
  return { changes: out, layout: stableJson(b.visual ?? null) !== stableJson(h.visual ?? null) };
}

function optional(key: 'before' | 'after', value: string | undefined): Partial<FieldChange> {
  const v = (value ?? '').trim();
  return v ? { [key]: v } : {};
}

/** Compares the nodes, flows and lanes of two versions of a BPD or a service. */
export function diffElements(pair: PairContext, base: FlowModel, head: FlowModel, baseName: string, headName: string, headObjectId: string, baseObjectId: string): ElementsDiff {
  const b = view(pair.base, base, baseObjectId, baseName);
  const h = view(pair.head, head, headObjectId, headName);
  const processLanes = matchLanes(lanesOf(base), lanesOf(head));
  let matched = matchNodes(base, head, processLanes);
  let lanes = withSubProcessLanes(processLanes, base, head, matched.nodes);
  for (let round = 0; round < MAX_LANE_ROUNDS && lanes.toBase.size > processLanes.toBase.size; round++) {
    const again = matchNodes(base, head, lanes);
    const more = withSubProcessLanes(processLanes, base, head, again.nodes);
    const done = again.nodes.toBase.size === matched.nodes.toBase.size && more.toBase.size === lanes.toBase.size;
    matched = again;
    lanes = more;
    if (done) break;
  }
  const flows = matchFlows(base.flows, head.flows, matched.nodes);
  const ctx: Ctx = { pair, base: b, head: h, nodes: matched.nodes, flows, lanes, inService: head.kind === 'service' };

  const out: ElementsDiff = { elements: [], scripts: [], mappings: [], layoutElements: [], objectLayout: false, matches: matched.counts };
  const code = { scripts: out.scripts, mappings: out.mappings };
  const nodeLocation = (n: TwxNode, v: View): Location => [v.objectName, ...enclosingNames(n, v.nodes), displayName(n.name)];
  const flowLocation = (f: TwxFlow, v: View): Location => [v.objectName, ...flowEnclosing(f, v), flowName(f, v)];
  const holder = (n: TwxNode, v: View) => ({ scripts: nodeScripts(n), mappings: nodeMappings(n, v.side) });
  const flowHolder = (f: TwxFlow) => ({ scripts: flowScripts(f), mappings: [] as MappingSlot[] });

  // Nodes: head order, then the removed ones in the base's order.
  for (const hn of head.nodes) {
    const baseId = matched.nodes.toBase.get(hn.id);
    const bn = baseId !== undefined ? b.nodes.get(baseId) : undefined;
    const calls = calledRefOf(hn, pair.head);
    const common = { id: hn.id, name: displayName(hn.name), type: nodeType(hn, ctx.inService), enclosing: enclosingNames(hn, h.nodes), ...(calls ? { calls } : {}) };
    if (!bn) {
      const hh = holder(hn, h);
      out.scripts.push(...wholeScripts(hh.scripts, 'added', nodeLocation(hn, h), headObjectId, hn.id));
      out.mappings.push(...wholeMappings(hh.mappings, 'added', nodeLocation(hn, h), headObjectId, hn.id));
      out.elements.push({ element: 'node', status: 'added', ...common, changes: [] });
      continue;
    }
    const { changes, layout } = compareNodes(bn, hn, ctx);
    compareCode(holder(bn, b), holder(hn, h), nodeLocation(hn, h), headObjectId, hn.id, code, changes);
    const renamed = bn.name.trim() !== hn.name.trim();
    if (changes.length === 0 && !renamed) {
      if (layout) out.layoutElements.push({ element: 'node', id: hn.id, name: common.name });
      continue;
    }
    out.elements.push({
      element: 'node',
      status: 'changed',
      ...common,
      ...(bn.id !== hn.id ? { baseId: bn.id } : {}),
      ...(renamed ? { previousName: displayName(bn.name) } : {}),
      matchedBy: matched.by.get(hn.id) ?? 'id',
      changes,
    });
  }
  for (const bn of base.nodes) {
    if (matched.nodes.toHead.has(bn.id)) continue;
    const bb = holder(bn, b);
    out.scripts.push(...wholeScripts(bb.scripts, 'removed', nodeLocation(bn, b), headObjectId, bn.id));
    out.mappings.push(...wholeMappings(bb.mappings, 'removed', nodeLocation(bn, b), headObjectId, bn.id));
    const calls = calledRefOf(bn, pair.base);
    out.elements.push({ element: 'node', status: 'removed', id: bn.id, name: displayName(bn.name), type: nodeType(bn, ctx.inService), enclosing: enclosingNames(bn, b.nodes), ...(calls ? { calls } : {}), changes: [] });
  }

  // Flows.
  for (const hf of head.flows) {
    const baseId = flows.toBase.get(hf.id);
    const bf = baseId !== undefined ? b.flows.get(baseId) : undefined;
    const common = { id: hf.id, name: flowName(hf, h), type: 'Flow', enclosing: flowEnclosing(hf, h) };
    if (!bf) {
      out.scripts.push(...wholeScripts(flowScripts(hf), 'added', flowLocation(hf, h), headObjectId, hf.id));
      out.elements.push({ element: 'flow', status: 'added', ...common, changes: [] });
      continue;
    }
    const { changes, layout } = compareFlows(bf, hf, ctx);
    compareCode(flowHolder(bf), flowHolder(hf), flowLocation(hf, h), headObjectId, hf.id, code, changes);
    const renamed = bf.name.trim() !== hf.name.trim();
    if (changes.length === 0 && !renamed) {
      if (layout) out.layoutElements.push({ element: 'flow', id: hf.id, name: common.name });
      continue;
    }
    out.elements.push({
      element: 'flow',
      status: 'changed',
      ...common,
      ...(bf.id !== hf.id ? { baseId: bf.id } : {}),
      ...(renamed ? { previousName: flowName(bf, b) } : {}),
      changes,
    });
  }
  for (const bf of base.flows) {
    if (flows.toHead.has(bf.id)) continue;
    out.scripts.push(...wholeScripts(flowScripts(bf), 'removed', flowLocation(bf, b), headObjectId, bf.id));
    out.elements.push({ element: 'flow', status: 'removed', id: bf.id, name: flowName(bf, b), type: 'Flow', enclosing: flowEnclosing(bf, b), changes: [] });
  }

  // Lanes (the process's and those of sub-process diagrams).
  const headLanes = [...h.lanes.values()];
  for (const hl of headLanes) {
    const baseId = lanes.toBase.get(hl.id);
    const bl = baseId !== undefined ? b.lanes.get(baseId) : undefined;
    const common = { id: hl.id, name: displayName(hl.name), type: 'Lane', enclosing: laneEnclosing(hl, h) };
    if (!bl) {
      // The lanes of an added sub-process come with it.
      if (common.enclosing.length === 0 || isPairedOwner(hl, ctx)) out.elements.push({ element: 'lane', status: 'added', ...common, changes: [] });
      continue;
    }
    if (bl.name.trim() !== hl.name.trim()) {
      out.elements.push({ element: 'lane', status: 'changed', ...common, ...(bl.id !== hl.id ? { baseId: bl.id } : {}), previousName: displayName(bl.name), changes: [] });
    } else if ((bl.height ?? null) !== (hl.height ?? null)) {
      out.layoutElements.push({ element: 'lane', id: hl.id, name: common.name });
    }
  }
  for (const bl of b.lanes.values()) {
    if (lanes.toHead.has(bl.id)) continue;
    const enclosing = laneEnclosing(bl, b);
    if (enclosing.length === 0 || isPairedOwner(bl, ctx, 'base')) out.elements.push({ element: 'lane', status: 'removed', id: bl.id, name: displayName(bl.name), type: 'Lane', enclosing, changes: [] });
  }

  const poolWidth = (m: FlowModel) => (m.kind === 'bpd' ? (m.lanes?.poolWidth ?? null) : null);
  const startPoint = (m: FlowModel) => (m.kind === 'service' ? stableJson(m.startPoint ?? null) : null);
  out.objectLayout = poolWidth(base) !== poolWidth(head) || startPoint(base) !== startPoint(head);
  return out;
}

/** True when the sub-process that owns a lane is paired (its lanes are compared, not added or removed with it). */
function isPairedOwner(lane: TwxLane, ctx: Ctx, side: 'base' | 'head' = 'head'): boolean {
  const v = side === 'head' ? ctx.head : ctx.base;
  const owner = v.model.nodes.find((n) => n.kind === 'subProcess' && n.lanes?.lanes.some((x) => x.id === lane.id));
  if (!owner) return true;
  return side === 'head' ? ctx.nodes.toBase.has(owner.id) : ctx.nodes.toHead.has(owner.id);
}
