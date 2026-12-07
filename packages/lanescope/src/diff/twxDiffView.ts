// Lanescope's view of twx-diff's result (packages/twx-diff) for two TWX
// exports of one app: what the Changes tab and the diagram take from a
// comparison (./diff's entries, marks and enclosing sub-processes) for the
// drawn process or service, and the app's other changed objects, each with
// where it leads (ChangeLink). Pure and Node-free:
// no vscode, no file access.
//
// Ids. twx-diff names elements by their ids in the export (ElementChange.id,
// .baseId); Lanescope's diagram ids are those ids made safe for XML, the
// export's id kept in `originalId` (lanescope-core/twx). An element is mapped
// to the diagram through that id: added and changed ones in the current
// version, removed ones in the base. An element with no diagram element (one
// Lanescope does not draw) is still listed, without a mark, and named in
// `unmapped`.
//
// Texts are twx-diff's own labels (the ones its markdown and text renderers
// use, so the pull request comment and the HTML report say the same):
// 'Call activity "Check Credit" in Sub-process', 'Called: "Old" → "New"',
// 'Script: changed (+2 −1 lines)', 'Renamed from "Old"'. Sub-processes with
// changes inside get "Inner changes: N" and their mark as in ./diff
// (rollUpSubProcesses).
//
// Code. An entry's `code` holds its mapped expressions before and after (the
// Details tab shows mappings whatever lanescope.showScripts says) and, only
// with `showScripts`, its scripts line by line (twx-diff's hunks); without it
// script text stays on the host and only twx-diff's line counts are shown.
// The other objects get twx-diff's lines only, never code.

import {
  elementTitle,
  fieldText,
  generatedLabels,
  itemText,
  kindLabel,
  layoutText,
  linesNote,
  listedObjects,
  locationText,
  mappingTitle,
  objectLabel,
  placeMappings,
  placeScripts,
  scriptKindLabel,
  toolkitText,
  wholeMappingsNote,
  wholeScriptsNote,
  type AppDiff,
  type ElementChange,
  type Hunk,
  type MappingChange,
  type ObjectDiff,
  type ObjectStatus,
  type ScriptChange,
} from 'twx-diff';
import type { FlowNode, Process } from 'lanescope-core/model';
import { rollUpSubProcesses, type CodeChange, type CodeHunk, type DiffEntry, type DiffLists, type ProcessDiff } from './diff';

/** The comparison of the shown process, as ./diff gives it for Bob output. */
export type ProcessEntries = Pick<ProcessDiff, 'added' | 'removed' | 'changed' | 'counts' | 'marks' | 'enclosing'>;

export interface TwxProcessView extends ProcessEntries {
  /** Listed elements with no diagram element to mark (or select), by their twx-diff title. */
  unmapped: string[];
  /** 'Layout only (moved or resized): Start, flow "To End"' when elements only moved. */
  layout?: string;
}

/**
 * Where a row or a line of Other objects leads, by twx-diff's ids (the
 * export's object and element ids): `diagram`, the object's diagram in
 * Lanescope with that element selected (the host maps the ids to the
 * diagram's, and opens the report when the head has no such diagram);
 * `report`, the diff report at that object and element (#object=…&node=…),
 * at its top without an object (a toolkit). `dataType`: a business object,
 * shown in the Data tab too.
 */
export interface ChangeLink {
  open: 'diagram' | 'report';
  objectId?: string;
  nodeId?: string;
  dataType?: string;
}

/** A line of an object in Other objects, and where it leads (none: plain text). */
export interface OtherLine {
  text: string;
  link?: ChangeLink;
}

/** One changed object of the app other than the shown process, or a toolkit dependency. */
export interface OtherObjectRow {
  status: Exclude<ObjectStatus, 'unchanged'>;
  /** "Service flow", "Business object", "Toolkit", ... */
  kind: string;
  /** Its name ("Generated UI of …" for one BAW names after its id), or the toolkit with its snapshots. */
  label: string;
  /** Where its title leads. */
  link: ChangeLink;
  /** twx-diff's lines for it, as its renderers write them (without code), but its callers. */
  lines: OtherLine[];
  /** Who calls it ("Called by:"), each with a link to the calling element. */
  callers: OtherLine[];
}

export interface OtherObjects {
  rows: OtherObjectRow[];
  /** Objects BAW generated again with no visible change (not listed). */
  regenerated: number;
  /** Objects whose only differences are positions and sizes (not listed). */
  layoutOnly: number;
}

/** The export's id of a model element (its diagram id is a safe replacement when it differs). */
const exportId = (x: { id: string; originalId?: string }): string => x.originalId ?? x.id;

/** The process object of the app that `root` (a BPD of the current version) was read from. */
export function processObject(app: AppDiff, root: Process): ObjectDiff | undefined {
  const id = exportId(root);
  return app.objects.find((o) => o.kind === 'bpd' && o.id === id && o.status !== 'removed');
}

/** The object of the app a drawn process or service diagram of the current version was read from. */
export function drawnObject(app: AppDiff, drawn: Process): ObjectDiff | undefined {
  const id = exportId(drawn);
  return app.objects.find((o) => (o.kind === 'bpd' || o.kind === 'service') && o.id === id && o.status !== 'removed');
}

/** The process of the base version that `object` (paired by twx-diff) was read from. */
export function baseProcess(object: ObjectDiff, processes: Process[]): Process | undefined {
  const id = object.baseId ?? object.id;
  return processes.find((p) => exportId(p) === id);
}

/** Export id → diagram id of every node, flow and lane of a process (the lanes of sub-processes included). */
function diagramIds(p: Process): Map<string, string> {
  const ids = new Map<string, string>();
  const add = (x: { id: string; originalId?: string }) => ids.set(exportId(x), x.id);
  for (const n of p.nodes) {
    add(n);
    for (const l of n.lanes ?? []) add(l);
  }
  for (const f of p.flows) add(f);
  for (const l of p.lanes) add(l);
  return ids;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "@@ -3,4 +3,5 @@" hunks; the whole text as one hunk for an added or removed script. */
function scriptCode(s: ScriptChange): CodeChange {
  const title = `${capitalize(scriptKindLabel(s.scriptKind))} ${s.status} (${linesNote(s.linesAdded, s.linesRemoved)})`;
  if (s.hunks.length > 0) return { title, hunks: s.hunks.map(hunkOf) };
  const text = s.status === 'removed' ? s.before : s.after;
  const lines = (text ?? '').split('\n');
  const op = s.status === 'removed' ? ('removed' as const) : ('added' as const);
  const header = op === 'added' ? `@@ -0,0 +1,${lines.length} @@` : `@@ -1,${lines.length} +0,0 @@`;
  return { title, hunks: [{ header, lines: lines.map((text) => ({ op, text })) }] };
}

function hunkOf(h: Hunk): CodeHunk {
  return { header: `@@ -${h.baseStart},${h.baseLines} +${h.headStart},${h.headLines} @@`, lines: h.lines.map((l) => ({ op: l.op, text: l.text })) };
}

function mappingCode(m: MappingChange): CodeChange {
  const lines: CodeHunk['lines'] = [
    ...(m.before !== undefined ? [{ op: 'removed' as const, text: m.before }] : []),
    ...(m.after !== undefined ? [{ op: 'added' as const, text: m.after }] : []),
  ];
  return { title: mappingTitle(m), hunks: [{ header: '', lines }] };
}

/** The change lines of a changed element: its rename, then twx-diff's fields. */
function elementLines(e: ElementChange): string[] {
  return [...(e.previousName !== undefined ? [`Renamed from "${e.previousName}"`] : []), ...e.changes.map(fieldText)];
}

/**
 * The entries of the shown process: `object` is its process object in
 * twx-diff's result, `base` the base version's process it was paired with
 * (undefined when twx-diff found none), `current` the process drawn.
 */
export function twxProcessView(object: ObjectDiff, base: Process | undefined, current: Process, labels: Map<string, string>, options: { showScripts: boolean }): TwxProcessView {
  const currentIds = diagramIds(current);
  const baseIds = base ? diagramIds(base) : new Map<string, string>();
  const out: DiffLists = { added: [], removed: [], changed: [], marks: {} };
  const unmapped: string[] = [];
  const scripts = placeScripts(object);
  const mappings = placeMappings(object);
  const code = (e: ElementChange): CodeChange[] => [
    ...(mappings.byElement.get(e) ?? []).map(mappingCode),
    ...(options.showScripts ? (scripts.byElement.get(e) ?? []).map(scriptCode) : []),
  ];
  const withCode = (entry: DiffEntry, e: ElementChange): DiffEntry => {
    const c = code(e);
    return c.length > 0 ? { ...entry, code: c } : entry;
  };

  // The process itself: its name, values, inputs, outputs and variables, and code no listed element holds.
  const processLines = [
    ...(object.previousName !== undefined ? [`Renamed from "${object.previousName}"`] : []),
    ...object.changes.map(fieldText),
    ...object.items.map(itemText),
    ...scripts.own.map((s) => `${s.status === 'changed' ? 'Script changed' : s.status === 'added' ? 'Script added' : 'Script removed'} (${linesNote(s.linesAdded, s.linesRemoved)}): ${locationText(s.location, s.objectId, labels)}`),
    ...mappings.own.map((m) => `${mappingTitle(m)} at ${locationText(m.location, m.objectId, labels)}`),
  ];
  if (processLines.length > 0) {
    out.changed.push({ elementType: 'process', currentId: current.id, ...(base ? { baseId: base.id } : {}), label: `${kindLabel(object)} "${current.name || current.id}"`, changes: processLines });
  }

  for (const e of object.elements) {
    const title = elementTitle(e);
    if (e.status === 'removed') {
      const baseId = baseIds.get(e.id);
      if (baseId === undefined) unmapped.push(title);
      const label = `${title}${wholeScriptsNote(scripts.byElement.get(e) ?? [])}${wholeMappingsNote(mappings.byElement.get(e) ?? [])}`;
      out.removed.push(withCode({ elementType: e.element, ...(baseId !== undefined ? { baseId } : {}), label, changes: [] }, e));
      continue;
    }
    const currentId = currentIds.get(e.id);
    if (currentId === undefined) unmapped.push(title);
    if (e.status === 'added') {
      const label = `${title}${wholeScriptsNote(scripts.byElement.get(e) ?? [])}${wholeMappingsNote(mappings.byElement.get(e) ?? [])}`;
      out.added.push(withCode({ elementType: e.element, ...(currentId !== undefined ? { currentId } : {}), label, changes: [] }, e));
      if (currentId !== undefined) out.marks[currentId] = 'added';
      continue;
    }
    const baseId = baseIds.get(e.baseId ?? e.id);
    out.changed.push(
      withCode({ elementType: e.element, ...(currentId !== undefined ? { currentId } : {}), ...(baseId !== undefined ? { baseId } : {}), label: title, changes: elementLines(e) }, e),
    );
    if (currentId !== undefined) out.marks[currentId] = 'changed';
  }

  // An added object: twx-diff lists what it holds, not its elements; all of it is new.
  if (object.status === 'added') {
    out.added.push({ elementType: 'process', currentId: current.id, label: `${kindLabel(object)} "${current.name || current.id}"`, changes: [] });
    for (const x of [...current.nodes, ...current.flows]) out.marks[x.id] = 'added';
  }
  const enclosing = base ? rollUpSubProcesses(out, base, current, subProcessPairs(object, base, current, baseIds, currentIds), subProcessLabel(current)) : {};
  const layout = layoutText(object);
  return {
    added: out.added,
    removed: out.removed,
    changed: out.changed,
    counts: { added: out.added.length, removed: out.removed.length, changed: out.changed.length },
    marks: out.marks,
    enclosing,
    unmapped,
    ...(layout !== undefined ? { layout } : {}),
  };
}

/**
 * Base diagram node id → current diagram node id, for the sub-processes
 * around removed elements: the pair twx-diff lists (a changed node), else the
 * node with the same export id, else the one sub-process of the same name.
 */
function subProcessPairs(object: ObjectDiff, base: Process, current: Process, baseIds: Map<string, string>, currentIds: Map<string, string>): (baseNodeId: string) => string | undefined {
  const paired = new Map<string, string>();
  const removed = new Set<string>();
  for (const e of object.elements) {
    if (e.element !== 'node') continue;
    if (e.status === 'changed') paired.set(e.baseId ?? e.id, e.id);
    if (e.status === 'removed') removed.add(e.id);
  }
  const baseNodes = new Map(base.nodes.map((n) => [n.id, n]));
  const exportIdOf = new Map([...baseIds].map(([exported, diagram]) => [diagram, exported]));
  return (baseNodeId) => {
    const exported = exportIdOf.get(baseNodeId);
    if (exported === undefined || removed.has(exported)) return undefined;
    const byId = currentIds.get(paired.get(exported) ?? exported);
    if (byId !== undefined) return byId;
    const name = baseNodes.get(baseNodeId)?.name.trim();
    const named = name ? current.nodes.filter((n) => n.kind === 'subProcess' && n.name.trim() === name) : [];
    return named.length === 1 ? named[0].id : undefined;
  };
}

/** 'Sub-process "Check Stock"' (with " in Outer" when nested), as twx-diff titles an element. */
function subProcessLabel(current: Process): (node: FlowNode) => string {
  const byId = new Map(current.nodes.map((n) => [n.id, n]));
  return (node) => {
    const around: string[] = [];
    for (let at = node.parentId; at !== undefined && byId.has(at) && around.length < current.nodes.length; at = byId.get(at)!.parentId) {
      around.unshift(byId.get(at)!.name.trim() || '(unnamed)');
    }
    const kind = node.triggeredByEvent ? 'Event sub-process' : 'Sub-process';
    return `${kind} "${node.name.trim() || '(unnamed)'}"${around.length > 0 ? ` in ${around.join(' › ')}` : ''}`;
  };
}

/**
 * The app's other changes: every listed object but `shownId` (the object
 * drawn), then the toolkit dependencies, with twx-diff's lines and where each
 * leads (see ChangeLink). Objects BAW regenerated and layout-only ones are
 * only counted, as twx-diff counts them.
 */
export function otherObjects(app: AppDiff, shownId: string | undefined): OtherObjects {
  const labels = generatedLabels(app.objects);
  const rows: OtherObjectRow[] = listedObjects(app)
    .filter((o) => o.id !== shownId)
    .map((o) => {
      const { lines, callers } = objectLines(o, labels);
      return { status: o.status as OtherObjectRow['status'], kind: kindLabel(o), label: labels.get(o.id) ?? objectLabel(o), link: objectLink(o), lines, callers };
    });
  for (const t of app.toolkits) {
    if (t.status === 'unchanged') continue;
    rows.push({ status: t.status, kind: 'Toolkit', label: `${toolkitText(t)}${t.direct ? '' : ' (packed only)'}`, link: { open: 'report' }, lines: [], callers: [] });
  }
  return { rows, regenerated: app.counts.objects.regenerated, layoutOnly: app.counts.objects.layoutOnly };
}

/** Objects with a diagram of their own in Lanescope (when the head holds them). */
const DRAWN_KINDS: ReadonlySet<string> = new Set(['bpd', 'service']);

/** In the head, with a diagram Lanescope can draw: its diagram is opened, else the report. */
const drawnInHead = (o: ObjectDiff) => o.status !== 'removed' && DRAWN_KINDS.has(o.kind);

/**
 * Where an object's title leads: its diagram in the head, with its first
 * added or changed node or flow selected; the report for a removed object or
 * one without a diagram (a business object also shows its type in the Data
 * tab).
 */
function objectLink(o: ObjectDiff): ChangeLink {
  if (!drawnInHead(o)) return { open: 'report', objectId: o.id, ...(o.kind === 'businessObject' ? { dataType: o.name } : {}) };
  const first = o.elements.find((e) => e.status !== 'removed' && e.element !== 'lane');
  return { open: 'diagram', objectId: o.id, ...(first ? { nodeId: first.id } : {}) };
}

/** Where a line about an element (or a script or mapping it holds) of `o` leads: the element in the diagram, or in the report when it is gone. */
function elementLink(o: ObjectDiff, elementId: string | undefined, removed: boolean): ChangeLink {
  if (drawnInHead(o) && !removed) return { open: 'diagram', objectId: o.id, ...(elementId !== undefined ? { nodeId: elementId } : {}) };
  return { open: 'report', objectId: o.id, ...(elementId !== undefined ? { nodeId: elementId } : {}) };
}

/**
 * An object's lines, as twx-diff's renderers write them without code (the
 * pull request comment's items, without its links and markdown escaping),
 * and its callers (the comment's "Called by:" line, one link each).
 */
function objectLines(o: ObjectDiff, labels: Map<string, string>): { lines: OtherLine[]; callers: OtherLine[] } {
  const out: OtherLine[] = [];
  const text = (t: string) => out.push({ text: t });
  if (o.previousName !== undefined) text(`Renamed from "${o.previousName}"`);
  const s = o.summary;
  if (s) {
    if (s.inputs) text(`Inputs: ${s.inputs.join(', ')}`);
    if (s.outputs) text(`Outputs: ${s.outputs.join(', ')}`);
    if (s.activities !== undefined) text(`Activities: ${s.activities}${s.activityNames ? ` (${s.activityNames.join(', ')})` : ''}`);
    if (s.lanes) text(`Lanes: ${s.lanes.join(', ')}`);
    if (s.flows !== undefined) text(`Flows: ${s.flows}`);
    if (s.scripts !== undefined) text(`Scripts: ${s.scripts} (${s.scriptLines ?? 0} lines); mappings: ${s.mappings ?? 0}`);
    if (s.calls) text(`Calls: ${s.calls.join(', ')}`);
    if (s.fields) text(`Fields: ${s.fields.join(', ')}`);
  }
  for (const c of o.changes) text(fieldText(c));
  for (const i of o.items) text(itemText(i));
  const scripts = placeScripts(o);
  const mappings = placeMappings(o);
  for (const e of o.elements) {
    const link = e.element === 'lane' ? undefined : elementLink(o, e.id, e.status === 'removed');
    const line = (t: string) => out.push({ text: t, ...(link ? { link } : {}) });
    if (e.status === 'changed') {
      line(`${elementTitle(e)}: ${elementLines(e).join('; ')}`);
      continue;
    }
    const calls = e.calls ? ` → calls ${e.calls.scope === 'app' ? (labels.get(e.calls.id) ?? e.calls.name) : `${e.calls.name} (${e.calls.scope})`}` : '';
    line(`${e.status === 'added' ? 'Added' : 'Removed'} ${elementTitle(e)}${wholeScriptsNote(scripts.byElement.get(e) ?? [])}${wholeMappingsNote(mappings.byElement.get(e) ?? [])}${calls}`);
  }
  for (const sc of scripts.own) {
    out.push({
      text: `${sc.status === 'changed' ? 'Script changed' : sc.status === 'added' ? 'Script added' : 'Script removed'} (${linesNote(sc.linesAdded, sc.linesRemoved)}): ${locationText(sc.location, sc.objectId, labels)}`,
      link: elementLink(o, sc.holderId, sc.status === 'removed'),
    });
  }
  for (const m of mappings.own) out.push({ text: `${mappingTitle(m)} at ${locationText(m.location, m.objectId, labels)}`, link: elementLink(o, m.holderId, m.status === 'removed') });
  const layout = layoutText(o);
  if (layout !== undefined) text(layout);
  // A caller of a removed object is in the base: its diagram is opened if the head still has it (the host falls back to the report).
  const callers = o.callers.map((c) => ({
    text: locationText(c.location, c.objectId, labels),
    link: DRAWN_KINDS.has(c.objectKind) ? { open: 'diagram' as const, objectId: c.objectId, ...(c.elementId !== undefined ? { nodeId: c.elementId } : {}) } : { open: 'report' as const, objectId: c.objectId },
  }));
  return { lines: out, callers };
}
