// Compares the objects of two exports (or of two snapshots of a toolkit):
// pairs them, skips those whose versionId did not change, compares the rest
// by kind, lists added and removed objects with a summary of what they hold,
// and names the callers of every object that changed.
//
// Objects are paired by id, then by kind and name (unique on both sides
// among the objects left). Sub-process diagram objects are part of their BPD
// and not listed.

import type {
  TwxBusinessObject,
  TwxEnvironmentVariableSet,
  TwxEpv,
  TwxObjectEntry,
  TwxObjectKind,
  TwxObjectModel,
  TwxParameter,
  TwxProcess,
  TwxRef,
  TwxService,
  TwxUca,
  TwxVariable,
} from 'twx-kit/core';
import { PairContext } from './context';
import { diffElements, wholeMappings, wholeScripts } from './flowDiff';
import { flagChange, isActivity, isGeneratedObject, stableJson, textChange, typeText } from './labels';
import { digest, normalizeObjectXml, unorderedContent } from './normalize';
import { compareText, displayName, enclosingNames, plainDocumentation, type Side } from './side';
import { flowScripts, lineCount, nodeMappings, nodeScripts } from './slots';
import type {
  DiffCounts,
  DiffIssue,
  FieldChange,
  ItemChange,
  ItemGroup,
  MatchCounts,
  MappingChange,
  ObjectDiff,
  ObjectSummary,
  ScriptChange,
  Tally,
  TwxDiffOptions,
} from './types';

export interface ObjectsDiff {
  objects: ObjectDiff[];
  counts: DiffCounts;
  matching: MatchCounts;
  issues: DiffIssue[];
}

const KIND_ORDER: TwxObjectKind[] = ['bpd', 'service', 'businessObject', 'epv', 'environmentVariables', 'uca'];

function kindRank(kind: TwxObjectKind): number {
  const i = KIND_ORDER.indexOf(kind);
  return i >= 0 ? i : KIND_ORDER.length;
}

/** Kind (the known ones first, the rest by name), then name, then id. */
export function compareObjects(a: ObjectDiff, b: ObjectDiff): number {
  return kindRank(a.kind) - kindRank(b.kind) || compareText(a.kind, b.kind) || compareText(a.name, b.name) || compareText(a.id, b.id);
}

/** Names of variables whose values are masked in the result. */
const SECRET_NAME = /pass(word|wd)?|secret|token|api[-_]?key|private[-_]?key|credential/i;
export const MASK = '***';

const emptyTally = (): Tally => ({ added: 0, removed: 0, changed: 0 });

export function emptyCounts(): DiffCounts {
  return {
    processes: emptyTally(),
    services: emptyTally(),
    activities: emptyTally(),
    flows: emptyTally(),
    scripts: emptyTally(),
    mappings: emptyTally(),
    variables: emptyTally(),
    businessObjects: emptyTally(),
    otherObjects: emptyTally(),
    toolkits: emptyTally(),
    objects: { added: 0, removed: 0, renamed: 0, changed: 0, unchanged: 0, versionIdOnly: 0, skippedByVersionId: 0, layoutOnly: 0, regenerated: 0, layoutOnlyElements: 0 },
  };
}

/** Compares the objects of two sides; either may be missing (an added or removed app: every object added or removed). */
export async function diffObjects(base: Side | undefined, head: Side | undefined, options: TwxDiffOptions = {}): Promise<ObjectsDiff> {
  const useVersionIds = options.useVersionIds ?? true;
  const baseList = base?.listed() ?? [];
  const headList = head?.listed() ?? [];
  const matching: MatchCounts = { objects: { byId: 0, byName: 0 }, elements: { byId: 0, byName: 0, byNeighbors: 0 } };

  // Pairing: by id, then by kind and a name unique on both sides.
  const toHead = new Map<string, string>();
  const toBase = new Map<string, string>();
  const headIds = new Set(headList.map((e) => e.id));
  for (const b of baseList) {
    if (headIds.has(b.id)) {
      toHead.set(b.id, b.id);
      toBase.set(b.id, b.id);
      matching.objects.byId++;
    }
  }
  const nameKey = (e: TwxObjectEntry) => (e.name?.trim() ? `${e.kind}\u0000${e.name.trim()}` : undefined);
  const group = (list: TwxObjectEntry[], paired: Map<string, string>) => {
    const out = new Map<string, TwxObjectEntry[]>();
    for (const e of list) {
      const k = paired.has(e.id) ? undefined : nameKey(e);
      if (k !== undefined) out.set(k, [...(out.get(k) ?? []), e]);
    }
    return out;
  };
  const headByName = group(headList, toBase);
  for (const [k, bs] of group(baseList, toHead)) {
    const hs = headByName.get(k);
    if (bs.length === 1 && hs?.length === 1) {
      toHead.set(bs[0].id, hs[0].id);
      toBase.set(hs[0].id, bs[0].id);
      matching.objects.byName++;
    }
  }

  const objects: ObjectDiff[] = [];
  const counts = emptyCounts();
  const pair = base && head ? new PairContext(base, head, toHead) : undefined;
  const baseById = new Map(baseList.map((e) => [e.id, e]));

  for (const h of headList) {
    const baseId = toBase.get(h.id);
    const b = baseId !== undefined ? baseById.get(baseId) : undefined;
    if (!b || !pair) {
      objects.push(await listWhole(head!, h, 'added'));
      continue;
    }
    const versionIdChanged = b.versionId !== undefined && h.versionId !== undefined && b.versionId !== h.versionId;
    if (useVersionIds && b.versionId !== undefined && b.versionId === h.versionId && (b.name ?? '') === (h.name ?? '')) {
      counts.objects.skippedByVersionId++;
      objects.push(unchanged(h, b));
      continue;
    }
    const diff = await comparePair(pair, b, h);
    if (versionIdChanged) diff.versionIdChanged = true;
    if (diff.status === 'unchanged' && !diff.layoutOnly && !diff.regenerated && versionIdChanged) counts.objects.versionIdOnly++;
    matching.elements.byId += diff.elementMatches?.byId ?? 0;
    matching.elements.byName += diff.elementMatches?.byName ?? 0;
    matching.elements.byNeighbors += diff.elementMatches?.byNeighbors ?? 0;
    delete diff.elementMatches;
    objects.push(diff);
  }
  for (const b of baseList) if (!toHead.has(b.id) || !pair) objects.push(await listWhole(base!, b, 'removed'));

  // Callers: the head's for added and changed objects, the base's for removed ones.
  for (const o of objects) {
    if (o.status === 'unchanged') continue;
    const side = o.status === 'removed' ? base : head;
    if (!side) continue;
    o.callers = (await side.callerIndex()).get(`app:${o.id}`) ?? [];
  }

  objects.sort(compareObjects);
  for (const o of objects) count(counts, o);
  const issues = [...(base?.issues() ?? []), ...(head?.issues() ?? [])];
  return { objects, counts, matching, issues };
}

type Working = ObjectDiff & { elementMatches?: { byId: number; byName: number; byNeighbors: number } };

function unchanged(h: TwxObjectEntry, b: TwxObjectEntry): ObjectDiff {
  return {
    kind: h.kind,
    status: 'unchanged',
    id: h.id,
    ...(b.id !== h.id ? { baseId: b.id } : {}),
    name: h.name ?? h.id,
    matchedBy: b.id === h.id ? 'id' : 'name',
    changes: [],
    items: [],
    elements: [],
    scripts: [],
    mappings: [],
    layoutOnlyElements: 0,
    layoutElements: [],
    callers: [],
  };
}

function count(counts: DiffCounts, o: ObjectDiff): void {
  const c = counts.objects;
  c[o.status]++;
  if (o.layoutOnly) c.layoutOnly++;
  if (o.regenerated) c.regenerated++;
  c.layoutOnlyElements += o.layoutOnlyElements;
  const status = o.status === 'renamed' ? 'changed' : o.status;
  if (status !== 'unchanged') {
    const tally = o.kind === 'bpd' ? counts.processes : o.kind === 'service' ? counts.services : o.kind === 'businessObject' ? counts.businessObjects : counts.otherObjects;
    tally[status]++;
  }
  for (const e of o.elements) {
    if (e.element === 'node') counts.activities[e.status]++;
    if (e.element === 'flow') counts.flows[e.status]++;
  }
  for (const s of o.scripts) counts.scripts[s.status]++;
  for (const m of o.mappings) counts.mappings[m.status]++;
  if (o.kind === 'bpd' || o.kind === 'service') {
    for (const i of o.items) if (i.group === 'input' || i.group === 'output' || i.group === 'variable') counts.variables[i.status]++;
  }
}

// ---------------------------------------------------------------------------
// A pair of objects

/** The references of a model whose names are shown (toolkit objects need reading). */
function refsOf(model: TwxObjectModel | undefined): TwxRef[] {
  if (!model) return [];
  const refs: Array<TwxRef | undefined> = [];
  const vars = (list: TwxVariable[]) => list.forEach((v) => refs.push(v.type));
  switch (model.kind) {
    case 'bpd':
    case 'service':
      vars(model.inputs);
      vars(model.outputs);
      vars(model.variables);
      refs.push(...model.epvs);
      for (const n of model.nodes) {
        if (n.kind === 'call') refs.push(n.calledElement);
        if (n.kind === 'integration') refs.push(n.externalService);
        if (n.kind === 'event') for (const d of n.definitions) if (d.kind === 'message') refs.push(d.uca);
      }
      break;
    case 'businessObject':
      model.fields.forEach((f) => refs.push(f.type));
      break;
    case 'epv':
      model.variables.forEach((v) => refs.push(v.type));
      break;
    case 'uca':
      refs.push(model.service);
      break;
    default:
      break;
  }
  return refs.filter((r): r is TwxRef => r !== undefined);
}

async function comparePair(pair: PairContext, b: TwxObjectEntry, h: TwxObjectEntry): Promise<Working> {
  const [bm, hm] = await Promise.all([pair.base.model(b.id), pair.head.model(h.id)]);
  await pair.base.prefetch(refsOf(bm));
  await pair.head.prefetch(refsOf(hm));
  const out: Working = {
    kind: h.kind,
    ...(hm?.kind === 'service' ? { serviceType: hm.serviceType } : {}),
    status: 'unchanged',
    id: h.id,
    ...(b.id !== h.id ? { baseId: b.id } : {}),
    name: h.name ?? hm?.name ?? h.id,
    matchedBy: b.id === h.id ? 'id' : 'name',
    changes: [],
    items: [],
    elements: [],
    scripts: [],
    mappings: [],
    layoutOnlyElements: 0,
    layoutElements: [],
    callers: [],
  };
  const baseName = b.name ?? bm?.name ?? b.id;
  let layout = false;
  let detailed = true;

  if (bm && hm && (bm.kind === 'bpd' || bm.kind === 'service') && bm.kind === hm.kind && bm.hasModel !== false && (hm as TwxProcess | TwxService).hasModel !== false) {
    const hp = hm as TwxProcess | TwxService;
    compareFlowObject(pair, bm, hp, out.changes, out.items);
    const elements = diffElements(pair, bm, hp, baseName, out.name, h.id, b.id);
    out.elements = elements.elements;
    out.scripts = elements.scripts;
    out.mappings = elements.mappings;
    out.layoutElements = elements.layoutElements;
    out.layoutOnlyElements = elements.layoutElements.length;
    out.elementMatches = elements.matches;
    layout = elements.objectLayout || elements.layoutElements.length > 0;
  } else if (bm?.kind === 'businessObject' && hm?.kind === 'businessObject') {
    compareBusinessObjects(pair, bm, hm, out.changes, out.items);
  } else if (bm?.kind === 'epv' && hm?.kind === 'epv') {
    compareEpvs(pair, bm, hm, out.changes, out.items);
  } else if (bm?.kind === 'environmentVariables' && hm?.kind === 'environmentVariables') {
    compareEnvironmentVariables(bm, hm, out.changes, out.items);
  } else if (bm?.kind === 'uca' && hm?.kind === 'uca') {
    compareUcas(pair, bm, hm, out.changes);
  } else {
    detailed = false;
    if (bm?.kind === 'managedAsset' && hm?.kind === 'managedAsset') {
      textChange(out.changes, 'Asset type', bm.assetType, hm.assetType);
      textChange(out.changes, 'MIME type', bm.mimeType, hm.mimeType);
    }
  }

  // Content the detailed comparison does not cover (or every other kind): the normalised XML.
  const semantic = () => out.changes.length + out.items.length + out.elements.length + out.scripts.length + out.mappings.length > 0;
  if (!semantic() && !layout) {
    const [bx, hx] = await Promise.all([pair.base.file.objectXml(b.id), pair.head.file.objectXml(h.id)]);
    // Objects compared in detail: line order ignored (see unorderedContent); every other kind: as written.
    const content = detailed ? unorderedContent : normalizeObjectXml;
    const bn = bx !== undefined ? content(bx) : undefined;
    const hn = hx !== undefined ? content(hx) : undefined;
    if (!detailed) out.digest = { ...(bn !== undefined ? { base: digest(bn) } : {}), ...(hn !== undefined ? { head: digest(hn) } : {}) };
    if (bn !== hn) {
      if (bn === undefined || hn === undefined) out.changes.push({ field: 'Content', note: 'could not be read on one side' });
      // BAW generates the ids inside such an object again on every save; its elements were paired by name and type and nothing visible changed.
      else if (detailed && isGeneratedObject(h.kind, h.id, out.name)) out.regenerated = true;
      else out.changes.push({ field: detailed ? 'Other content' : 'Content', note: detailed ? 'changed (not compared in detail)' : 'changed' });
    }
  }

  const renamed = baseName.trim() !== out.name.trim();
  if (renamed) out.previousName = baseName;
  if (semantic()) out.status = 'changed';
  else if (renamed) out.status = 'renamed';
  else if (layout) out.layoutOnly = true;
  return out;
}

/** Name, documentation, type, inputs, outputs, variables, EPV links and operations of a BPD or a service. */
function compareFlowObject(pair: PairContext, b: TwxProcess | TwxService, h: TwxProcess | TwxService, changes: FieldChange[], items: ItemChange[]): void {
  textChange(changes, 'Documentation', plainDocumentation(b.documentation ?? b.description), plainDocumentation(h.documentation ?? h.description));
  if (b.kind === 'service' && h.kind === 'service') textChange(changes, 'Service type', b.serviceType, h.serviceType);
  items.push(...compareVariables(pair, 'input', b.inputs, h.inputs));
  items.push(...compareVariables(pair, 'output', b.outputs, h.outputs));
  items.push(...compareVariables(pair, 'variable', b.variables, h.variables));
  items.push(...compareRefs(pair, 'epv', b.epvs, h.epvs));
  if (b.kind === 'service' && h.kind === 'service') {
    const ops = (s: TwxService) => new Map((s.operations ?? []).map((o) => [o.name, o]));
    const bo = ops(b);
    const ho = ops(h);
    const signature = (side: Side, list: TwxParameter[]) => list.map((p) => `${p.name}: ${typeText(side.refName(p.type), p.isList) ?? '?'}`).join(', ');
    for (const [name, o] of ho) {
      const old = bo.get(name);
      if (!old) {
        items.push({ group: 'operation', status: 'added', name, changes: [] });
        continue;
      }
      const c: FieldChange[] = [];
      textChange(c, 'Inputs', signature(pair.base, old.inputs), signature(pair.head, o.inputs));
      textChange(c, 'Outputs', signature(pair.base, old.outputs), signature(pair.head, o.outputs));
      if (c.length > 0) items.push({ group: 'operation', status: 'changed', name, changes: c });
    }
    for (const name of bo.keys()) if (!ho.has(name)) items.push({ group: 'operation', status: 'removed', name, changes: [] });
  }
}

/** Inputs, outputs or variables by name. */
function compareVariables(pair: PairContext, group: ItemGroup, base: Array<TwxVariable | TwxParameter>, head: Array<TwxVariable | TwxParameter>): ItemChange[] {
  const out: ItemChange[] = [];
  const name = (v: TwxVariable) => v.name || v.id;
  const baseBy = new Map(base.map((v) => [name(v), v]));
  const headNames = new Set(head.map(name));
  const type = (side: Side, v: TwxVariable) => typeText(side.refName(v.type), v.isList);
  for (const h of head) {
    const b = baseBy.get(name(h));
    if (!b) {
      out.push({ group, status: 'added', name: name(h), ...optionalDetail(type(pair.head, h)), changes: [] });
      continue;
    }
    const c: FieldChange[] = [];
    if (!pair.sameRef(b.type, h.type)) textChange(c, 'Type', pair.base.refName(b.type), pair.head.refName(h.type));
    flagChange(c, 'List', b.isList, h.isList);
    textChange(c, 'Default', b.hasDefault ? b.defaultValue : undefined, h.hasDefault ? h.defaultValue : undefined);
    flagChange(c, 'Correlator', (b as TwxParameter).correlator, (h as TwxParameter).correlator);
    flagChange(c, 'Tracked', b.tracked, h.tracked);
    flagChange(c, 'Transient', b.transient, h.transient);
    textChange(c, 'Documentation', plainDocumentation(b.documentation), plainDocumentation(h.documentation));
    if (c.length > 0) out.push({ group, status: 'changed', name: name(h), changes: c });
  }
  for (const b of base) if (!headNames.has(name(b))) out.push({ group, status: 'removed', name: name(b), ...optionalDetail(type(pair.base, b)), changes: [] });
  return out;
}

/** A set of references (EPV links) by identity. */
function compareRefs(pair: PairContext, group: ItemGroup, base: TwxRef[], head: TwxRef[]): ItemChange[] {
  const out: ItemChange[] = [];
  const baseKeys = new Set(base.map((r) => pair.mapKey(pair.base.refKey(r))));
  const headKeys = new Set(head.map((r) => pair.head.refKey(r)));
  for (const r of head) if (!baseKeys.has(pair.head.refKey(r))) out.push({ group, status: 'added', name: pair.head.refName(r) ?? r.id, changes: [] });
  for (const r of base) if (!headKeys.has(pair.mapKey(pair.base.refKey(r)))) out.push({ group, status: 'removed', name: pair.base.refName(r) ?? r.id, changes: [] });
  return out;
}

function compareBusinessObjects(pair: PairContext, b: TwxBusinessObject, h: TwxBusinessObject, changes: FieldChange[], items: ItemChange[]): void {
  textChange(changes, 'Documentation', plainDocumentation(b.documentation), plainDocumentation(h.documentation));
  textChange(changes, 'Class type', b.classType, h.classType);
  flagChange(changes, 'Shared', b.isShared, h.isShared);
  const baseBy = new Map(b.fields.map((f) => [f.name, f]));
  const headNames = new Set(h.fields.map((f) => f.name));
  for (const f of h.fields) {
    const old = baseBy.get(f.name);
    if (!old) {
      items.push({ group: 'field', status: 'added', name: f.name, ...optionalDetail(typeText(pair.head.refName(f.type), f.isList)), changes: [] });
      continue;
    }
    const c: FieldChange[] = [];
    if (!pair.sameRef(old.type, f.type)) textChange(c, 'Type', pair.base.refName(old.type), pair.head.refName(f.type));
    flagChange(c, 'List', old.isList, f.isList);
    flagChange(c, 'Required', old.required, f.required);
    flagChange(c, 'Hidden', old.hidden, f.hidden);
    textChange(c, 'Default', old.defaultValue, f.defaultValue);
    textChange(c, 'Documentation', plainDocumentation(old.documentation), plainDocumentation(f.documentation));
    if (c.length > 0) items.push({ group: 'field', status: 'changed', name: f.name, changes: c });
  }
  for (const f of b.fields) {
    if (!headNames.has(f.name)) items.push({ group: 'field', status: 'removed', name: f.name, ...optionalDetail(typeText(pair.base.refName(f.type), f.isList)), changes: [] });
  }
}

function compareEpvs(pair: PairContext, b: TwxEpv, h: TwxEpv, changes: FieldChange[], items: ItemChange[]): void {
  textChange(changes, 'Documentation', plainDocumentation(b.documentation), plainDocumentation(h.documentation));
  const baseBy = new Map(b.variables.map((v) => [v.name, v]));
  const headNames = new Set(h.variables.map((v) => v.name));
  for (const v of h.variables) {
    const old = baseBy.get(v.name);
    if (!old) {
      items.push({ group: 'epvVariable', status: 'added', name: v.name, ...optionalDetail(maskValue(v.name, v.defaultValue)), changes: [] });
      continue;
    }
    const c: FieldChange[] = [];
    if (!pair.sameRef(old.type, v.type)) textChange(c, 'Type', pair.base.refName(old.type), pair.head.refName(v.type));
    textChange(c, 'Default', maskValue(v.name, old.defaultValue), maskValue(v.name, v.defaultValue));
    if (c.length === 0 && old.defaultValue !== v.defaultValue) c.push({ field: 'Default', note: 'changed (masked)' });
    if (c.length > 0) items.push({ group: 'epvVariable', status: 'changed', name: v.name, changes: c });
  }
  for (const v of b.variables) if (!headNames.has(v.name)) items.push({ group: 'epvVariable', status: 'removed', name: v.name, changes: [] });
}

function compareEnvironmentVariables(b: TwxEnvironmentVariableSet, h: TwxEnvironmentVariableSet, changes: FieldChange[], items: ItemChange[]): void {
  textChange(changes, 'Documentation', plainDocumentation(b.documentation), plainDocumentation(h.documentation));
  const baseBy = new Map(b.variables.map((v) => [v.name, v]));
  const headNames = new Set(h.variables.map((v) => v.name));
  for (const v of h.variables) {
    const old = baseBy.get(v.name);
    if (!old) {
      items.push({ group: 'environmentVariable', status: 'added', name: v.name, ...optionalDetail(maskValue(v.name, v.defaultValue)), changes: [] });
      continue;
    }
    const c: FieldChange[] = [];
    textChange(c, 'Type', old.typeId, v.typeId);
    const value = (field: string, before: string | undefined, after: string | undefined) => {
      if ((before ?? '') === (after ?? '')) return;
      const masked = maskValue(v.name, before) === MASK || maskValue(v.name, after) === MASK;
      if (masked) c.push({ field, note: 'changed (masked)' });
      else textChange(c, field, before, after);
      if (!masked && c.length === 0) c.push({ field, note: 'changed (whitespace)' });
    };
    value('Default', old.defaultValue, v.defaultValue);
    const envs = new Set([...(old.environmentValues ?? []), ...(v.environmentValues ?? [])].map((e) => e.environmentTypeId));
    for (const env of [...envs].sort()) {
      value(
        `Value (${env})`,
        old.environmentValues?.find((e) => e.environmentTypeId === env)?.value,
        v.environmentValues?.find((e) => e.environmentTypeId === env)?.value,
      );
    }
    textChange(c, 'Documentation', plainDocumentation(old.documentation), plainDocumentation(v.documentation));
    if (c.length > 0) items.push({ group: 'environmentVariable', status: 'changed', name: v.name, changes: c });
  }
  for (const v of b.variables) if (!headNames.has(v.name)) items.push({ group: 'environmentVariable', status: 'removed', name: v.name, changes: [] });
}

function compareUcas(pair: PairContext, b: TwxUca, h: TwxUca, changes: FieldChange[]): void {
  textChange(changes, 'Documentation', plainDocumentation(b.documentation), plainDocumentation(h.documentation));
  flagChange(changes, 'Enabled', b.enabled, h.enabled);
  if (!pair.sameRef(b.service, h.service)) textChange(changes, 'Service', pair.base.refName(b.service), pair.head.refName(h.service));
  textChange(changes, 'Trigger', b.trigger.kind, h.trigger.kind);
  if (b.trigger.kind === 'scheduled' && h.trigger.kind === 'scheduled') {
    const schedule = (t: typeof b.trigger & { kind: 'scheduled' }) => stableJson(t);
    if (schedule(b.trigger) !== schedule(h.trigger)) changes.push({ field: 'Schedule', note: 'changed' });
  }
  textChange(changes, 'Implementation type', b.implementationType, h.implementationType);
  textChange(changes, 'Queue', b.queue, h.queue);
}

/** The value of a variable whose name looks secret, masked. */
function maskValue(name: string, value: string | undefined): string | undefined {
  if (value === undefined || value === '') return value;
  return SECRET_NAME.test(name) ? MASK : value;
}

function optionalDetail(detail: string | undefined): { detail?: string } {
  return detail ? { detail } : {};
}

// ---------------------------------------------------------------------------
// An added or removed object

async function listWhole(side: Side, e: TwxObjectEntry, status: 'added' | 'removed'): Promise<ObjectDiff> {
  const model = await side.model(e.id);
  await side.prefetch(refsOf(model));
  const name = e.name ?? model?.name ?? e.id;
  const out: ObjectDiff = {
    kind: e.kind,
    ...(model?.kind === 'service' ? { serviceType: model.serviceType } : {}),
    status,
    id: e.id,
    name,
    changes: [],
    items: [],
    elements: [],
    scripts: [],
    mappings: [],
    layoutOnlyElements: 0,
    layoutElements: [],
    callers: [],
  };
  const summary: ObjectSummary = {};
  const params = (list: TwxParameter[]) => list.map((p) => `${p.name}${typeText(side.refName(p.type), p.isList) ? `: ${typeText(side.refName(p.type), p.isList)}` : ''}`);
  if (model && (model.kind === 'bpd' || model.kind === 'service') && model.hasModel !== false) {
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    const scripts: ScriptChange[] = [];
    const mappings: MappingChange[] = [];
    for (const n of model.nodes) {
      const location = [name, ...enclosingNames(n, byId), displayName(n.name)];
      scripts.push(...wholeScripts(nodeScripts(n), status, location, e.id, n.id));
      mappings.push(...wholeMappings(nodeMappings(n, side), status, location, e.id, n.id));
    }
    for (const f of model.flows) {
      if (!f.condition) continue;
      const end = (id: string) => displayName(byId.get(id)?.name);
      const source = byId.get(f.sourceId);
      const location = [name, ...(source ? enclosingNames(source, byId) : []), f.name.trim() || `${end(f.sourceId)} → ${end(f.targetId)}`];
      scripts.push(...wholeScripts(flowScripts(f), status, location, e.id, f.id));
    }
    out.scripts = scripts;
    out.mappings = mappings;
    const activities = model.nodes.filter(isActivity);
    if (model.inputs.length > 0) summary.inputs = params(model.inputs);
    if (model.outputs.length > 0) summary.outputs = params(model.outputs);
    if (model.variables.length > 0) summary.variables = model.variables.length;
    summary.activities = activities.length;
    if (activities.length > 0) summary.activityNames = activities.slice(0, 25).map((n) => displayName(n.name));
    summary.flows = model.flows.length;
    if (model.kind === 'bpd' && model.lanes && model.lanes.lanes.length > 0) summary.lanes = model.lanes.lanes.map((l) => displayName(l.name));
    summary.scripts = scripts.length;
    summary.scriptLines = scripts.reduce((sum, s) => sum + lineCount(s.after ?? s.before ?? ''), 0);
    summary.mappings = mappings.length;
    const calls = new Set<string>();
    for (const n of model.nodes) {
      const ref = n.kind === 'call' ? n.calledElement : n.kind === 'integration' ? n.externalService : undefined;
      if (ref) calls.add(side.refName(ref) ?? ref.id);
    }
    if (calls.size > 0) summary.calls = [...calls].sort(compareText);
  } else if (model?.kind === 'businessObject') {
    summary.fields = model.fields.map((f) => `${f.name}${typeText(side.refName(f.type), f.isList) ? `: ${typeText(side.refName(f.type), f.isList)}` : ''}`);
  } else if (model?.kind === 'epv' || model?.kind === 'environmentVariables') {
    summary.fields = model.variables.map((v) => v.name);
  } else if (model?.kind === 'uca') {
    const service = side.refName(model.service);
    if (service) summary.calls = [service];
  } else {
    const xml = await side.file.objectXml(e.id);
    if (xml !== undefined) out.digest = status === 'added' ? { head: digest(normalizeObjectXml(xml)) } : { base: digest(normalizeObjectXml(xml)) };
  }
  if (Object.keys(summary).length > 0) out.summary = summary;
  return out;
}
