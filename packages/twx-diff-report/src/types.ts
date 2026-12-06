// The data of a report: what the page shows, as plain JSON (reportVersion 1).
// It holds twx-diff's result for one app (each object's ObjectDiff as it is),
// the texts twx-diff's renderers would show for it (labels of generated
// objects, locations, summary rows), and the diagrams of the processes and
// services the report draws, as BPMN XML with the ids to mark. Never the
// exports themselves, and never a file system path.

import type { DiffIssue, DiffStatus, ExportHeader, ObjectCounts, ObjectDiff, ObjectStatus, Tally, ToolkitChange } from 'twx-diff';

export const REPORT_DATA_VERSION = 1;

export interface ReportData {
  reportVersion: typeof REPORT_DATA_VERSION;
  generator: {
    name: 'twx-diff-report';
    version: string;
    twxDiffVersion: string;
    /** ISO 8601, UTC. */
    generatedAt: string;
  };
  app: ReportApp;
  summary: ReportSummary;
  /** Every object the report lists, in group order, then twx-diff's order (kind, name, id). */
  objects: ReportObject[];
  /** BPMN 2.0 XML with diagram interchange, by key (DiagramLevel.xml). */
  diagrams: Record<string, string>;
  /** What the report left out to stay under its size limit, and why; empty when nothing was. */
  notes: string[];
}

export interface ReportApp {
  key: string;
  name: string;
  shortName?: string;
  isToolkit: boolean;
  status: DiffStatus;
  base?: ExportHeader;
  head?: ExportHeader;
  /** "1.2 → 1.3" (twx-diff's snapshotText). */
  snapshots: string;
}

export interface ReportSummary {
  /** twx-diff's summary table (summaryRows), in its order. */
  rows: Array<{ label: string } & Tally>;
  /** How the rows count (twx-diff's COUNTS_NOTE). */
  countsNote: string;
  objects: ObjectCounts;
  /** Toolkit dependencies added, removed or changed, as twx-diff names them (toolkitText). */
  toolkits: Array<{ status: DiffStatus; text: string; direct: boolean; changedInside?: number }>;
  issues: DiffIssue[];
}

/** The groups of the object list, in order. */
export const OBJECT_GROUPS = ['processes', 'services', 'businessObjects', 'epvs', 'environmentVariables', 'toolkits', 'other'] as const;
export type ObjectGroup = (typeof OBJECT_GROUPS)[number];

export const GROUP_LABELS: Readonly<Record<ObjectGroup, string>> = {
  processes: 'Processes',
  services: 'Services',
  businessObjects: 'Business objects',
  epvs: 'EPVs',
  environmentVariables: 'Environment variables',
  toolkits: 'Toolkits',
  other: 'Other',
};

/** One entry of the object list: an object of the app (or of a toolkit, with includeToolkitContents) or a toolkit dependency. */
export interface ReportObject {
  /** Unique in the report, used by deep links: the object id (head; base for a removed object), "toolkit:<key>" for a toolkit dependency, "<toolkit key>/<id>" for an object inside a toolkit. */
  key: string;
  group: ObjectGroup;
  /** The name shown: twx-diff's objectLabel (objects BAW generates are named after what calls them). */
  label: string;
  /** "Process", "Service flow", "Business object", "Toolkit", ... */
  kindLabel: string;
  status: ObjectStatus;
  /** Unchanged objects listed only on request (hidden by default). */
  hiddenBy?: 'regenerated' | 'layoutOnly';
  /** The toolkit an object inside a toolkit belongs to. */
  toolkit?: string;
  /** The object's comparison, as twx-diff gives it (undefined for a toolkit dependency). */
  diff?: ObjectDiff;
  /** A toolkit dependency (group "toolkits"). */
  toolkitChange?: Omit<ToolkitChange, 'contents'>;
  /** Locations of diff.scripts and diff.mappings, in their order, as twx-diff shows them (locationText). */
  scriptWhere?: string[];
  mappingWhere?: string[];
  /** Locations of diff.callers, in their order. */
  callerWhere?: string[];
  /** The diagrams of a process or service; undefined for objects without one. */
  diagrams?: ObjectDiagrams;
}

export type DiagramSide = 'base' | 'head';

export interface ObjectDiagrams {
  head?: SideDiagrams;
  base?: SideDiagrams;
  /** Why a side has no diagram although the object has one (too large, not readable, left out for the size limit). */
  omitted?: Partial<Record<DiagramSide, string>>;
}

/** The diagrams of one side: the object's own (level id "") and those of its sub-processes. */
export interface SideDiagrams {
  levels: DiagramLevel[];
}

/** How the report marks an element: as Lanescope's comparison does, and "inside" for a sub-process with changes inside. */
export type Mark = 'added' | 'removed' | 'changed' | 'inside';

export interface DiagramLevel {
  /** "" for the object's diagram, else the sub-process's level id ("sub:<id>", lanescope-core/sub-process). */
  id: string;
  name: string;
  /** "Process", "Service flow", "Sub-process", ... */
  kind: string;
  /** The level that holds this one (a sub-process's); undefined for the object's diagram. */
  parent?: string;
  /** Key of the XML in ReportData.diagrams. */
  xml: string;
  /** Every element drawn (nodes, flows, lanes), by its id in the diagram XML. */
  elements: Record<string, LevelElement>;
}

export interface LevelElement {
  /** The element's id in the export: the id twx-diff names it by. */
  twxId: string;
  mark?: Mark;
  /** A sub-process: the level it opens. */
  opens?: string;
  /** A call: the object it calls; `key` when the report lists that object. */
  calls?: { name: string; key?: string };
}
