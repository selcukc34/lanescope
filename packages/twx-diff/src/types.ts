// The result of comparing two .twx exports: plain JSON, ordered so that the
// same inputs always give the same output (schemaVersion 1). Every name and
// text in it comes from the exports; file system paths never appear (an
// export is named by its file name only). See docs/design.md.

import type { TwxObjectKind, TwxScriptKind } from 'twx-kit/core';

export const SCHEMA_VERSION = 1;

/** What happened to something between the base and the head. */
export type DiffStatus = 'added' | 'removed' | 'changed' | 'unchanged';

/** An object's status: `renamed` when its name is the only change, else as DiffStatus. */
export type ObjectStatus = DiffStatus | 'renamed';

/** The comparison of two sets of exports (or of one pair). */
export interface TwxDiffResult {
  schemaVersion: typeof SCHEMA_VERSION;
  /** True when any app, toolkit or object differs (layout-only and versionId-only changes do not count). */
  hasChanges: boolean;
  /** One entry per app, in base-key order: pairs first, then added apps, then removed apps. */
  apps: AppDiff[];
}

/** One app (or toolkit export) compared between the base and the head. */
export interface AppDiff {
  /** appKey(): the project id, else its short name. */
  key: string;
  /** Project name (head, else base). */
  name: string;
  shortName?: string;
  isToolkit: boolean;
  /** `added` / `removed`: the app is in one set of exports only. */
  status: DiffStatus;
  base?: ExportHeader;
  head?: ExportHeader;
  counts: DiffCounts;
  matching: MatchCounts;
  /** Toolkit dependencies whose snapshot was added, removed or changed (unchanged ones left out), in name order. */
  toolkits: ToolkitChange[];
  /** Every object, unchanged ones included, in kind, name, id order. */
  objects: ObjectDiff[];
  /** Problems found while reading (unreadable objects, toolkits), as twx-kit reports them. */
  issues: DiffIssue[];
}

/** What package.xml says about one export. */
export interface ExportHeader {
  /** The file name only (never a path). */
  fileName: string;
  projectId?: string;
  branch?: string;
  snapshot?: string;
  /** e.g. "8.6.6". */
  buildVersion?: string;
  fixPack?: string;
  /** Objects of the export (sub-process diagram objects included). */
  objectCount: number;
  objectsByKind: Partial<Record<TwxObjectKind, number>>;
  /** toolkits/*.zip entries. */
  packedToolkits: number;
}

export interface Tally {
  added: number;
  removed: number;
  changed: number;
}

/**
 * Counts of an app. `processes`, `services`, `businessObjects`,
 * `otherObjects` count objects (renamed ones as changed); `activities`
 * (every flow node: activities, events, gateways) and `flows` count elements
 * of the processes and services found in both exports; `scripts`,
 * `mappings` count every script and mapping change, those of added and
 * removed objects included; `variables` counts inputs, outputs and private
 * variables of processes and services found in both.
 */
export interface DiffCounts {
  processes: Tally;
  services: Tally;
  activities: Tally;
  flows: Tally;
  scripts: Tally;
  mappings: Tally;
  variables: Tally;
  businessObjects: Tally;
  otherObjects: Tally;
  toolkits: Tally;
  objects: ObjectCounts;
}

export interface ObjectCounts {
  added: number;
  removed: number;
  renamed: number;
  changed: number;
  unchanged: number;
  /** Unchanged objects read because their versionId differed: the content was the same. */
  versionIdOnly: number;
  /** Unchanged objects not read at all: the same versionId on both sides. */
  skippedByVersionId: number;
  /** Unchanged objects whose only differences are positions, sizes or ports. */
  layoutOnly: number;
  /** Unchanged objects BAW generates (named after their id) whose XML differs only by ids BAW generated again: no visible change. */
  regenerated: number;
  /** Elements (nodes, flows, lanes) of changed or unchanged objects whose only differences are layout. */
  layoutOnlyElements: number;
}

/** How many pairs each matching pass made. */
export interface MatchCounts {
  /** Objects: same id, then same kind and name (unique on both sides among those left). */
  objects: { byId: number; byName: number };
  /** Nodes of the processes and services found in both: same id, same name, same paired neighbours. */
  elements: { byId: number; byName: number; byNeighbors: number };
}

/** A toolkit the export depends on (package.xml) or packs. */
export interface ToolkitChange {
  /** The toolkit's project id, else its short name, else its snapshot id. */
  key: string;
  name: string;
  shortName?: string;
  status: DiffStatus;
  /** True when package.xml lists it as a dependency (on either side); false when it is only packed (a dependency of a dependency). */
  direct: boolean;
  baseSnapshot?: string;
  headSnapshot?: string;
  /** With includeToolkitContents, for a toolkit whose snapshot changed: its objects compared. */
  contents?: ToolkitContents;
}

export interface ToolkitContents {
  counts: DiffCounts;
  matching: MatchCounts;
  objects: ObjectDiff[];
  issues: DiffIssue[];
}

/** One object (BPD, service, business object, ...) compared. */
export interface ObjectDiff {
  kind: TwxObjectKind;
  /** Services: TwxServiceType ("serviceFlow", "clientSideHumanService", ...). */
  serviceType?: string;
  status: ObjectStatus;
  /** Id in the head (in the base for a removed object). */
  id: string;
  /** Id in the base, when it differs from `id` (paired by name). */
  baseId?: string;
  /** Name in the head (in the base for a removed object). */
  name: string;
  /** Name in the base, when it differs. */
  previousName?: string;
  /** How the object was paired; undefined for added and removed objects. */
  matchedBy?: 'id' | 'name';
  /** True when package.xml gives the two sides different versionIds. */
  versionIdChanged?: boolean;
  /** Object-level changes (documentation, settings, ...). */
  changes: FieldChange[];
  /** Inputs, outputs, variables, business object fields, EPV and environment variables, ... */
  items: ItemChange[];
  /** Nodes, flows and lanes of a process or service: added, removed and changed ones. */
  elements: ElementChange[];
  scripts: ScriptChange[];
  mappings: MappingChange[];
  /** Elements whose only differences are layout (not listed in `elements`). */
  layoutOnlyElements: number;
  /** Those elements, in model order (nodes, flows, lanes). */
  layoutElements: LayoutElement[];
  /** True for an unchanged object whose only differences are layout. */
  layoutOnly?: boolean;
  /** True for an unchanged object BAW generates whose XML differs only by ids BAW generated again (see ObjectCounts.regenerated). */
  regenerated?: boolean;
  /** Added and removed objects: what they hold. */
  summary?: ObjectSummary;
  /** Who calls this object (head; base for a removed object). Set for added, removed, renamed and changed objects. */
  callers: CallerRef[];
  /** Objects compared by content only: a digest of the normalised XML of each side. */
  digest?: { base?: string; head?: string };
}

/** An element whose only differences are layout: moved or resized. */
export interface LayoutElement {
  element: ElementType;
  /** Id in the head. */
  id: string;
  /** Name as shown (see ElementChange.name). */
  name: string;
}

/** A changed value. `note` alone when the values are not shown (e.g. "changed (+3 −1 lines)"). */
export interface FieldChange {
  field: string;
  before?: string;
  after?: string;
  note?: string;
}

export type ItemGroup = 'input' | 'output' | 'variable' | 'field' | 'epvVariable' | 'environmentVariable' | 'epv' | 'operation';

/** A named member of an object compared by name. */
export interface ItemChange {
  group: ItemGroup;
  status: Exclude<DiffStatus, 'unchanged'>;
  name: string;
  /** Added and removed items: their type or value, e.g. "Decimal[]". */
  detail?: string;
  changes: FieldChange[];
}

export type ElementType = 'node' | 'flow' | 'lane';

/** A node, flow or lane of a process or service. */
export interface ElementChange {
  element: ElementType;
  status: Exclude<DiffStatus, 'unchanged'>;
  /** Id in the head (base for removed). */
  id: string;
  baseId?: string;
  /** Name as shown: a flow without a name is "Source → Target". */
  name: string;
  previousName?: string;
  /** e.g. "Call activity", "Script task", "Exclusive gateway", "Flow", "Lane". */
  type: string;
  /** Names of the sub-processes around it, outermost first. */
  enclosing: string[];
  matchedBy?: 'id' | 'name' | 'neighbors';
  changes: FieldChange[];
  /** Calls: the object it calls (head; base for removed), for linking to that object's entry. */
  calls?: CalledRef;
}

/** The object a call, an integration step or a UCA points at. */
export interface CalledRef {
  /** Object id. */
  id: string;
  name: string;
  /** "app" for the export's own objects, else the toolkit's name. */
  scope: string;
}

/** Where a script or a mapping is: "Process › Activity › pre-assignment". */
export type Location = string[];

export interface ScriptChange {
  location: Location;
  /** The object that holds it. */
  objectId: string;
  /** The node or flow that holds it. */
  holderId?: string;
  scriptKind: TwxScriptKind;
  status: Exclude<DiffStatus, 'unchanged'>;
  language?: string;
  linesAdded: number;
  linesRemoved: number;
  /** Text with line ends normalised to "\n". Renderers show it only when asked (includeCode). */
  before?: string;
  after?: string;
  hunks: Hunk[];
}

/** A unified-diff hunk (3 lines of context); line numbers from 1. */
export interface Hunk {
  baseStart: number;
  baseLines: number;
  headStart: number;
  headLines: number;
  lines: HunkLine[];
}

export interface HunkLine {
  op: 'context' | 'added' | 'removed';
  text: string;
}

export interface MappingChange {
  location: Location;
  objectId: string;
  holderId?: string;
  direction: 'input' | 'output';
  /** The parameter's name (from the callee's signature), else as the mapping writes it, else its id. */
  parameter: string;
  status: Exclude<DiffStatus, 'unchanged'>;
  /** The expression as written; a literal keeps its quotes. */
  before?: string;
  after?: string;
}

/** What an added or removed object holds. */
export interface ObjectSummary {
  inputs?: string[];
  outputs?: string[];
  variables?: number;
  /** Processes and services: activities (tasks, calls, scripts, sub-processes, coaches, ...). */
  activities?: number;
  /** Their names, in model order (at most 25). */
  activityNames?: string[];
  flows?: number;
  lanes?: string[];
  scripts?: number;
  scriptLines?: number;
  mappings?: number;
  /** Names of the objects it calls, sorted. */
  calls?: string[];
  /** Business objects: "name: Type", "name: Type[]". EPVs, environment variables: their names. */
  fields?: string[];
}

/** An element that calls an object. */
export interface CallerRef {
  objectId: string;
  objectName: string;
  objectKind: TwxObjectKind;
  elementId?: string;
  elementName?: string;
  /** "Process › Sub-process › Activity". */
  location: Location;
  via: 'call' | 'integration' | 'uca' | 'message';
}

export interface DiffIssue {
  side: 'base' | 'head';
  code: string;
  message: string;
  objectId?: string;
}

/** Options of the comparison. */
export interface TwxDiffOptions {
  /** Compare the objects of toolkits whose snapshot changed (both snapshots must be packed). Off by default. */
  includeToolkitContents?: boolean;
  /** Skip objects whose package.xml versionId is the same on both sides (default true). Off only to measure. */
  useVersionIds?: boolean;
}
