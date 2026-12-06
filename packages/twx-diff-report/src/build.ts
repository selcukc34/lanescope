// Builds the data of a report (Node-free): twx-diff compares the two exports,
// lanescope-core converts the processes and services the report draws into
// its model and writes their diagrams (lanescope-core/diagram), and each
// drawn element gets the mark twx-diff's result gives it. The texts the page
// shows for generated objects, locations and the summary come from
// twx-diff's own label helpers.

import { diffApps, generatedLabels, kindLabel, locationText, objectLabel, snapshotText, summaryRows, COUNTS_NOTE, toolkitText, VERSION as TWX_DIFF_VERSION } from 'twx-diff';
import type { AppDiff, NamedTwx, ObjectDiff, TwxDiffOptions } from 'twx-diff';
import { openTwx, type TwxLimits } from 'twx-kit/core';
import { toDiagramXml, type ElkRunner } from 'lanescope-core/diagram';
import { runElkInThread } from 'lanescope-core/diagram-elk';
import type { Process } from 'lanescope-core/model';
import { childCounts, subProcessDiagram, subProcessLevelId, subProcessLevels } from 'lanescope-core/sub-process';
import { readBpd } from 'lanescope-core/twx/bpdReader';
import { TwxConversion } from 'lanescope-core/twx/context';
import { readServiceDiagram } from 'lanescope-core/twx/serviceReader';
import { fitToSize, DEFAULT_MAX_BYTES } from './size';
import {
  OBJECT_GROUPS,
  REPORT_DATA_VERSION,
  type DiagramLevel,
  type DiagramSide,
  type LevelElement,
  type Mark,
  type ObjectGroup,
  type ReportData,
  type ReportObject,
  type SideDiagrams,
} from './types';
import { VERSION } from './version';

export interface ReportOptions extends TwxDiffOptions {
  /** File names shown for the two exports (a directory part is dropped). */
  baseName?: string;
  headName?: string;
  limits?: Partial<TwxLimits>;
  /** Largest report, in bytes of HTML (default 20 MB): diagrams and then code are left out above it, with a note. */
  maxBytes?: number;
  /** Runs ELK for a diagram without bounds (default: in this thread, lanescope-core/diagram-elk). */
  runElk?: ElkRunner;
  /** The time the report names as its creation (default: now). */
  now?: Date;
}

/** Compares two exports (bytes) of one app and builds the data of its report. */
export async function buildReportData(base: Uint8Array, head: Uint8Array, options: ReportOptions = {}): Promise<ReportData> {
  const fileName = (name: string) => name.split(/[\\/]/).pop() || name;
  const baseName = fileName(options.baseName ?? 'base.twx');
  const headName = fileName(options.headName ?? 'head.twx');
  const open = (bytes: Uint8Array, name: string) => openTwx(bytes, { path: name, ...(options.limits ? { limits: options.limits } : {}) });
  const [b, h] = await Promise.all([open(base, baseName), open(head, headName)]);
  return buildAppReportData({ fileName: baseName, file: b }, { fileName: headName, file: h }, options);
}

/** The data of the report of one app from two opened exports (either may be missing: an app added or removed). */
export async function buildAppReportData(base: NamedTwx | undefined, head: NamedTwx | undefined, options: ReportOptions = {}): Promise<ReportData> {
  const app = await diffApps(base, head, options);
  const sides: Partial<Record<DiagramSide, SideReader>> = {};
  if (base) sides.base = new SideReader(base, options.runElk ?? runElkInThread);
  if (head) sides.head = new SideReader(head, options.runElk ?? runElkInThread);
  for (const side of Object.values(sides)) await side.prepare();

  const objects = listObjects(app);
  const keys = new KeyIndex(objects);
  const diagrams: Record<string, string> = {};
  const store = (xml: string) => {
    const key = `d${Object.keys(diagrams).length + 1}`;
    diagrams[key] = xml;
    return key;
  };
  for (const o of objects) {
    const diff = o.diff;
    if (!diff || o.toolkit !== undefined || (diff.kind !== 'bpd' && diff.kind !== 'service')) continue;
    const ids: Record<DiagramSide, string | undefined> = {
      head: diff.status === 'removed' ? undefined : diff.id,
      base: diff.status === 'added' ? undefined : (diff.baseId ?? diff.id),
    };
    for (const side of ['head', 'base'] as const) {
      const reader = sides[side];
      const id = ids[side];
      if (!reader || id === undefined) continue;
      const read = reader.process(diff.kind, id);
      if (read === undefined) continue;
      o.diagrams ??= {};
      if (typeof read === 'string') {
        (o.diagrams.omitted ??= {})[side] = read;
        continue;
      }
      try {
        o.diagrams[side] = await reader.levels(read, marksOf(diff, side), side, keys, store);
      } catch (err) {
        (o.diagrams.omitted ??= {})[side] = `The diagram cannot be drawn: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  const data: ReportData = {
    reportVersion: REPORT_DATA_VERSION,
    generator: { name: 'twx-diff-report', version: VERSION, twxDiffVersion: TWX_DIFF_VERSION, generatedAt: (options.now ?? new Date()).toISOString() },
    app: {
      key: app.key,
      name: app.name,
      ...(app.shortName !== undefined ? { shortName: app.shortName } : {}),
      isToolkit: app.isToolkit,
      status: app.status,
      ...(app.base ? { base: app.base } : {}),
      ...(app.head ? { head: app.head } : {}),
      snapshots: snapshotText(app),
    },
    summary: {
      rows: summaryRows(app.counts).map(([label, t]) => ({ label, ...t })),
      countsNote: COUNTS_NOTE,
      objects: app.counts.objects,
      toolkits: app.toolkits.map((t) => ({
        status: t.status,
        text: toolkitText(t),
        direct: t.direct,
        ...(t.contents ? { changedInside: t.contents.objects.filter((x) => x.status !== 'unchanged').length } : {}),
      })),
      issues: app.issues,
    },
    objects,
    diagrams,
    notes: [],
  };
  return fitToSize(data, options.maxBytes ?? DEFAULT_MAX_BYTES);
}

/** The group of an object in the list. */
export function groupOf(o: Pick<ObjectDiff, 'kind'>): ObjectGroup {
  switch (o.kind) {
    case 'bpd':
      return 'processes';
    case 'service':
      return 'services';
    case 'businessObject':
      return 'businessObjects';
    case 'epv':
      return 'epvs';
    case 'environmentVariables':
      return 'environmentVariables';
    default:
      return 'other';
  }
}

/** True for the objects the report lists: every changed one, and the unchanged ones it lists hidden (layout only, regenerated). */
function listed(o: ObjectDiff): boolean {
  return o.status !== 'unchanged' || o.regenerated === true || o.layoutOnly === true;
}

/** The report's entries for the objects of an app and its toolkit changes, in group order. */
function listObjects(app: AppDiff): ReportObject[] {
  const out: ReportObject[] = [];
  const entry = (o: ObjectDiff, labels: Map<string, string>, key: string, toolkit?: string): ReportObject => ({
    key,
    group: groupOf(o),
    label: objectLabel(o),
    kindLabel: kindLabel(o),
    status: o.status,
    ...(o.status === 'unchanged' ? { hiddenBy: o.regenerated ? ('regenerated' as const) : ('layoutOnly' as const) } : {}),
    ...(toolkit !== undefined ? { toolkit } : {}),
    diff: o,
    scriptWhere: o.scripts.map((s) => locationText(s.location, s.objectId, labels)),
    mappingWhere: o.mappings.map((m) => locationText(m.location, m.objectId, labels)),
    callerWhere: o.callers.map((c) => locationText(c.location, c.objectId, labels)),
  });
  const labels = generatedLabels(app.objects);
  for (const o of app.objects) if (listed(o)) out.push(entry(o, labels, o.id));
  for (const t of app.toolkits) {
    const { contents, ...change } = t;
    out.push({
      key: `toolkit:${t.key}`,
      group: 'toolkits',
      label: t.shortName && t.shortName !== t.name ? `${t.name} (${t.shortName})` : t.name,
      kindLabel: 'Toolkit',
      status: t.status,
      toolkitChange: change,
    });
    if (!contents) continue;
    const inner = generatedLabels(contents.objects);
    for (const o of contents.objects) if (listed(o)) out.push(entry(o, inner, `${t.key}/${o.id}`, t.name));
  }
  const order = (o: ReportObject) => OBJECT_GROUPS.indexOf(o.group);
  return out.map((o, i) => ({ o, i })).sort((a, b) => order(a.o) - order(b.o) || a.i - b.i).map((x) => x.o);
}

/** Report keys by the object ids of each side (the head's ids, and the base's), for the calls a diagram makes. */
class KeyIndex {
  private readonly bySide: Record<DiagramSide, Map<string, string>> = { head: new Map(), base: new Map() };

  constructor(objects: ReportObject[]) {
    for (const o of objects) {
      const d = o.diff;
      if (!d || o.toolkit !== undefined) continue;
      if (d.status !== 'removed') this.bySide.head.set(d.id, o.key);
      if (d.status !== 'added') this.bySide.base.set(d.baseId ?? d.id, o.key);
    }
  }

  key(side: DiagramSide, objectId: string): string | undefined {
    return this.bySide[side].get(objectId);
  }
}

/** The marks of one side, by the element's id in the export (twx-diff's ids). */
export function marksOf(diff: ObjectDiff, side: DiagramSide): Map<string, Mark> {
  const marks = new Map<string, Mark>();
  // An added or removed object is new or gone as a whole: nothing in it is marked.
  if (diff.status === 'added' || diff.status === 'removed') return marks;
  const baseIdOf = new Map(diff.elements.map((e) => [e.id, e.baseId ?? e.id]));
  for (const e of diff.elements) {
    if (side === 'head') {
      if (e.status === 'added') marks.set(e.id, 'added');
      else if (e.status === 'changed') marks.set(e.id, 'changed');
    } else if (e.status === 'removed') {
      marks.set(e.id, 'removed');
    } else if (e.status === 'changed') {
      marks.set(e.baseId ?? e.id, 'changed');
    }
  }
  // A script or mapping that changed marks the element that holds it.
  for (const held of [...diff.scripts, ...diff.mappings]) {
    if (held.holderId === undefined) continue;
    if (side === 'head' && held.status === 'removed' && !baseIdOf.has(held.holderId)) continue;
    const id = side === 'head' ? held.holderId : (baseIdOf.get(held.holderId) ?? held.holderId);
    if (!marks.has(id)) marks.set(id, 'changed');
  }
  return marks;
}

/** One side of the comparison: its export converted on demand into Lanescope's model, and drawn. */
class SideReader {
  private readonly ctx: TwxConversion;

  constructor(
    named: NamedTwx,
    private readonly runElk: ElkRunner,
  ) {
    this.ctx = new TwxConversion(named.file);
  }

  async prepare(): Promise<void> {
    await this.ctx.nameGeneratedServices();
  }

  /** The process or service as Lanescope's model; a reason when it has no diagram to draw; undefined for an object without a diagram. */
  process(kind: 'bpd' | 'service', id: string): Process | string | undefined {
    if (kind === 'bpd') {
      const read = readBpd(id, this.ctx);
      if (read.kind === 'process') return read.process;
      if (read.kind === 'skipped') return read.warning;
      if (read.kind === 'rejected') return 'The object holds a DOCTYPE and is not read.';
      return undefined;
    }
    return readServiceDiagram(id, this.ctx);
  }

  /** Draws a process and each of its sub-processes, with the marks and calls of their elements. */
  async levels(process: Process, marks: Map<string, Mark>, side: DiagramSide, keys: KeyIndex, store: (xml: string) => string): Promise<SideDiagrams> {
    const counts = childCounts(process);
    const opens = (node: Process['nodes'][number]) => (node.kind === 'subProcess' && (counts.get(node.id) ?? 0) > 0 ? subProcessLevelId(node) : undefined);
    const kind = (p: Process) =>
      p.subProcess ? (p.subProcess.eventSubProcess ? 'Event sub-process' : 'Sub-process') : process.source?.kind === 'bpd' ? 'Process' : serviceKind(process);
    const levels: DiagramLevel[] = [];
    const draw = async (p: Process, id: string, parent: string | undefined) => {
      const { xml, layout } = await toDiagramXml(p, { runElk: this.runElk });
      const elements: Record<string, LevelElement> = {};
      const add = (diagramId: string, twxId: string, extra: Omit<LevelElement, 'twxId' | 'mark'> = {}) => {
        const mark = marks.get(twxId);
        elements[diagramId] = { twxId, ...(mark ? { mark } : {}), ...extra };
      };
      for (const n of p.nodes) {
        if (layout.hiddenNodeIds.has(n.id)) continue;
        const level = opens(n);
        const called = n.calledElement;
        const key = called ? keys.key(side, called.id) : undefined;
        add(n.id, n.originalId ?? n.id, {
          ...(level !== undefined ? { opens: level } : {}),
          ...(called ? { calls: { name: called.name ?? called.id, ...(key !== undefined ? { key } : {}) } } : {}),
        });
      }
      for (const f of p.flows) if (!layout.hiddenFlowIds.has(f.id)) add(f.id, f.originalId ?? f.id);
      const laneIds = new Map(p.lanes.map((l) => [l.id, l.originalId ?? l.id]));
      for (const l of layout.lanes) if (!l.synthetic) add(l.id, laneIds.get(l.id) ?? l.id);
      levels.push({ id, name: p.name || p.id, kind: kind(p), ...(parent !== undefined ? { parent } : {}), xml: store(xml), elements });
    };
    await draw(process, '', undefined);
    for (const node of process.nodes) {
      const level = opens(node);
      if (level === undefined) continue;
      const sub = subProcessDiagram(process, level);
      if (!sub) continue;
      const chain = subProcessLevels(process, node);
      await draw(sub, level, chain.length > 0 ? chain[chain.length - 1] : '');
    }
    markInside(levels);
    return { levels };
  }
}

function serviceKind(process: Process): string {
  if (process.source?.kind === 'serviceFlow') return 'Service flow';
  if (process.source?.kind === 'humanService') return 'Client-side human service';
  return 'Service';
}

/** Marks a sub-process "inside" when its own diagram (or one below it) marks something, unless it is marked itself. */
function markInside(levels: DiagramLevel[]): void {
  const byId = new Map(levels.map((l) => [l.id, l]));
  const hasMarks = new Map<string, boolean>();
  const visit = (level: DiagramLevel, seen: Set<string>): boolean => {
    const known = hasMarks.get(level.id);
    if (known !== undefined) return known;
    let any = false;
    for (const el of Object.values(level.elements)) {
      if (el.opens !== undefined && !seen.has(el.opens)) {
        const below = byId.get(el.opens);
        if (below && visit(below, new Set([...seen, el.opens])) && el.mark === undefined) el.mark = 'inside';
      }
      if (el.mark !== undefined) any = true;
    }
    hasMarks.set(level.id, any);
    return any;
  };
  for (const level of levels) visit(level, new Set([level.id]));
}
