// Messages between the panel and its Web Worker (./worker/worker.ts). The
// worker holds the open .twx (the text of every file, the model, the
// search index, the call graph and the Explorer trees) and answers; the
// panel only shows result rows, tree items and details. Each side checks
// what it receives (isPanelRequest / isWorkerReply) before using it.
// Requests carry an id; the reply has the same id, so the panel drops
// answers it no longer waits for.

import type { RawFileInfo, RawSearchOptions, RawSearchResult } from 'lanescope-core/raw-search';
import type { Baseline } from './baw/snapshots';
import type { SearchCaller, SearchResult, SearchTarget } from 'lanescope-core/search';
import type { IconKind, PillCategory } from 'lanescope-core/search-text';
import type { TreeIcon } from 'lanescope-core/tree-data';

/** An item of the model: an object (process, service, business object) and, optionally, an element in it. */
export interface ItemRef {
  kind: 'process' | 'service' | 'dataType';
  /** A process's id in the package, a service's object id, a toolkit object's key "<entry>#<id>", a business object's name. */
  id: string;
  /** The element; none: the object itself. */
  target?: SearchTarget;
}

/** The Explorer trees: Contents, and Calls in its two modes. */
export type TreeName = 'contents' | 'calls' | 'calledBy';

/** An Explorer item as the panel draws it. */
export interface TreeNode {
  /** Unique in its tree; the worker makes its children from it. */
  id: string;
  label: string;
  description?: string;
  tooltip?: string;
  icon: TreeIcon;
  expandable: boolean;
  /** Open at first. */
  expanded?: boolean;
  /** What Details shows for it; none for an item that only groups. */
  ref?: ItemRef;
}

/** One text of an item in Details (a script, a mapping, a condition, ...), with the query's matches. */
export interface DetailField {
  label: string;
  category: PillCategory;
  text: string;
  /** [start, end) of each match of the query in `text`. */
  matches: Array<[number, number]>;
  /** The text is longer than shown (Show XML has all of it). */
  cut?: true;
}

/** What the Details view shows of an item. */
export interface ItemDetails {
  /** The item as found (its element's target as the index has it). */
  ref: ItemRef;
  /** "Call activity", "Service flow", "Business object", ... */
  kind: string;
  name: string;
  /** The object that holds the item. */
  object: { kind: ItemRef['kind']; label: string; name: string; toolkit?: string };
  /** The item is the object itself (not an element of it). */
  isObject: boolean;
  /** The sub-processes around the element, outermost first. */
  where: string[];
  icon: IconKind;
  fields: DetailField[];
  /** Callers of the object (the `callers` request lists them). */
  callerCount: number;
  /** "called by …" / "not called". */
  calledBy?: string;
  /** Show XML can open the object's file. */
  xml: boolean;
}

/** Where the XML view opens: a file of the export, at a line (0: the top), the match marked. */
export interface XmlTarget {
  info: RawFileInfo;
  line: number;
  column: number;
  length: number;
}

/** What package.xml says about the export (to check it is the branch asked for). */
export interface ExportIdentity {
  projectId?: string;
  projectName?: string;
  projectShortName?: string;
  branchId?: string;
  branchName?: string;
  snapshotId?: string;
  snapshotName?: string;
  isToolkit?: boolean;
}

/** What the model of the export holds, or why there is none (Raw XML search still works). */
export type ModelSummary =
  | { processes: number; services: number; dataTypes: number; toolkits: number; ms: number; unavailable?: undefined }
  | { unavailable: string; ms: number };

export interface LoadSummary {
  /** Text files read (the toolkits' included). */
  files: number;
  /** Packed toolkits (nested zips) read. */
  toolkits: number;
  /** Characters of text held. */
  chars: number;
  identity: ExportIdentity;
  /** Time to read the archive, the model and its index, in ms. */
  ms: number;
  /** Time to read the archive's text alone. */
  rawMs: number;
  model: ModelSummary;
}

/** A line of an object's changes (twx-diff's labels), and the object of the app it names, when it names one (a caller, a called object). */
export interface ChangeLine {
  text: string;
  /** twx-diff's object id (the report's deep link) and the item Details shows of it in the branch, if any. */
  link?: { objectId: string; ref?: ItemRef };
}

/** An added, removed, renamed or changed object, as the pull request comment lists it (no code). */
export interface ChangeObject {
  /** twx-diff's id: the report's #object=. */
  id: string;
  /** "Process", "Service flow", ... (twx-diff's kindLabel). */
  kind: string;
  name: string;
  status: 'added' | 'removed' | 'changed' | 'renamed';
  lines: ChangeLine[];
  calledBy: ChangeLine[];
  /** What Details shows of it in the branch (none for a removed object, or one the model does not hold). */
  ref?: ItemRef;
  /** The toolkit's name for an object inside a packed toolkit. */
  toolkit?: string;
}

/** What the Changes tab shows of a comparison: the pull request comment's structure, as data. */
export interface ChangesSummary {
  app: string;
  /** "1.0 → 1.1" (twx-diff's snapshotText). */
  snapshots: string;
  base: string;
  head: string;
  status: 'added' | 'removed' | 'changed' | 'unchanged';
  rows: Array<{ label: string; added: number; removed: number; changed: number }>;
  countsNote: string;
  /** "Objects: 3 added, … ; layout only: …; regenerated by BAW …". */
  objectsLine: string;
  toolkits: string[];
  issues: number;
  groups: Array<{ label: string; objects: ChangeObject[] }>;
  hasChanges: boolean;
  includeToolkits: boolean;
}

/** The baseline the worker is to compare with: by its cache key, with its bytes when the panel downloaded or read them. */
export interface BaselineRequest {
  /** Identifies the baseline (the cache key of a snapshot). */
  key: string;
  baseline: Baseline;
  /** The app open in Process Designer (a file baseline must be of it). */
  headAppId?: string;
  /** Transferred; none: from the worker's cache or what it holds. */
  bytes?: ArrayBuffer;
  /** Keep the bytes in the cache (snapshots only). */
  cache: boolean;
  /** Load it again (from the bytes or the cache), not the one held: the user chose it. */
  fresh?: boolean;
}

export type PanelRequest =
  /** Read the .twx (its bytes are transferred, not copied). Replaces what the worker held. */
  | { type: 'load'; id: number; bytes: ArrayBuffer; name: string }
  /** Raw XML search. */
  | { type: 'search'; id: number; query: string; options: RawSearchOptions }
  /** The text of one file, for the XML view. */
  | { type: 'file'; id: number; path: string }
  /** Keyword search of the model, the toolkits' objects too when asked. */
  | { type: 'keywordSearch'; id: number; query: string; includeToolkits: boolean }
  | { type: 'details'; id: number; ref: ItemRef; query?: string }
  | { type: 'callers'; id: number; ref: ItemRef }
  | { type: 'treeRoots'; id: number; tree: TreeName }
  | { type: 'treeChildren'; id: number; tree: TreeName; node: string }
  /** The file of an item, for the XML view, at the item's line. */
  | { type: 'showXml'; id: number; ref: ItemRef }
  /** Sets the baseline of Changes; answered "baseline" (needBytes when neither held nor cached). */
  | ({ type: 'baseline'; id: number } & BaselineRequest)
  /** Compares the baseline with the open export. */
  | { type: 'compare'; id: number; includeToolkits: boolean }
  /** Builds the full report's data of the last comparison and stores it for report.html. */
  | { type: 'report'; id: number }
  /** Empties the snapshot cache (and the stored reports). */
  | { type: 'clearCache'; id: number }
  | { type: 'cacheInfo'; id: number };

export type WorkerReply =
  | { type: 'loaded'; id: number; summary: LoadSummary }
  | { type: 'searched'; id: number; result: RawSearchResult; ms: number }
  | { type: 'file'; id: number; path: string; text?: string }
  | { type: 'keywordSearched'; id: number; result: SearchResult; ms: number; indexMs?: number }
  | { type: 'details'; id: number; details?: ItemDetails }
  | { type: 'callers'; id: number; callers: SearchCaller[] }
  | { type: 'tree'; id: number; nodes: TreeNode[] }
  | { type: 'xml'; id: number; target?: XmlTarget; text?: string }
  | { type: 'baseline'; id: number; ready: boolean; fromCache: boolean; ms: number }
  | { type: 'compared'; id: number; summary: ChangesSummary; ms: number }
  | { type: 'report'; id: number; reportId: string; ms: number }
  | { type: 'cache'; id: number; entries: number; bytes: number }
  | { type: 'failed'; id: number; message: string };

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isString = (v: unknown): v is string => typeof v === 'string';
const isOptions = (v: unknown): v is RawSearchOptions => isRecord(v) && typeof v.matchCase === 'boolean' && typeof v.wholeWord === 'boolean';
const TREES: readonly unknown[] = ['contents', 'calls', 'calledBy'];
const KINDS: readonly unknown[] = ['process', 'service', 'dataType'];

export function isTarget(v: unknown): v is SearchTarget {
  if (!isRecord(v)) return false;
  switch (v.type) {
    case 'node':
    case 'flow':
      return isString(v.id) && Array.isArray(v.levels) && v.levels.every(isString);
    case 'dataType':
      return isString(v.name);
    case 'root':
      return true;
    default:
      return false;
  }
}

export function isItemRef(v: unknown): v is ItemRef {
  return isRecord(v) && KINDS.includes(v.kind) && isString(v.id) && v.id.length <= 2000 && (v.target === undefined || isTarget(v.target));
}

export function isPanelRequest(m: unknown): m is PanelRequest {
  if (!isRecord(m) || !isId(m.id)) return false;
  switch (m.type) {
    case 'load':
      return m.bytes instanceof ArrayBuffer && isString(m.name);
    case 'search':
      return isString(m.query) && isOptions(m.options);
    case 'file':
      return isString(m.path);
    case 'keywordSearch':
      return isString(m.query) && typeof m.includeToolkits === 'boolean';
    case 'details':
      return isItemRef(m.ref) && (m.query === undefined || isString(m.query));
    case 'callers':
    case 'showXml':
      return isItemRef(m.ref);
    case 'treeRoots':
      return TREES.includes(m.tree);
    case 'treeChildren':
      return TREES.includes(m.tree) && isString(m.node);
    case 'baseline':
      return isString(m.key) && isBaseline(m.baseline) && typeof m.cache === 'boolean' && (m.bytes === undefined || m.bytes instanceof ArrayBuffer) && (m.headAppId === undefined || isString(m.headAppId)) && (m.fresh === undefined || typeof m.fresh === 'boolean');
    case 'compare':
      return typeof m.includeToolkits === 'boolean';
    case 'report':
    case 'clearCache':
    case 'cacheInfo':
      return true;
    default:
      return false;
  }
}

function isBaseline(v: unknown): v is Baseline {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'snapshot':
      return isString(v.appId) && isString(v.snapshotId) && isString(v.name) && isString(v.trackId) && isString(v.trackName);
    case 'track':
      return isString(v.appId) && isString(v.trackId) && isString(v.trackName);
    case 'file':
      return isString(v.name);
    default:
      return false;
  }
}

const isLines = (v: unknown) => Array.isArray(v) && v.every((l) => isRecord(l) && isString(l.text) && (l.link === undefined || (isRecord(l.link) && isString(l.link.objectId))));

function isSummary(v: unknown): v is ChangesSummary {
  return (
    isRecord(v) &&
    isString(v.app) &&
    Array.isArray(v.rows) &&
    Array.isArray(v.groups) &&
    v.groups.every((g) => isRecord(g) && isString(g.label) && Array.isArray(g.objects) && g.objects.every((o) => isRecord(o) && isString(o.id) && isString(o.name) && isLines(o.lines) && isLines(o.calledBy) && (o.ref === undefined || isItemRef(o.ref))))
  );
}

const isTreeNode = (v: unknown): v is TreeNode => isRecord(v) && isString(v.id) && isString(v.label) && isString(v.icon) && typeof v.expandable === 'boolean' && (v.ref === undefined || isItemRef(v.ref));

export function isWorkerReply(m: unknown): m is WorkerReply {
  if (!isRecord(m) || !isId(m.id)) return false;
  switch (m.type) {
    case 'loaded':
      return isRecord(m.summary) && typeof m.summary.files === 'number' && isRecord(m.summary.identity) && isRecord(m.summary.model);
    case 'searched':
      return isRecord(m.result) && Array.isArray(m.result.files) && Array.isArray(m.result.names) && typeof m.ms === 'number';
    case 'file':
      return isString(m.path) && (m.text === undefined || isString(m.text));
    case 'keywordSearched':
      return isRecord(m.result) && Array.isArray(m.result.objects) && typeof m.ms === 'number' && (m.indexMs === undefined || typeof m.indexMs === 'number');
    case 'details':
      return m.details === undefined || (isRecord(m.details) && isItemRef(m.details.ref) && Array.isArray(m.details.fields) && isString(m.details.name));
    case 'callers':
      return Array.isArray(m.callers) && m.callers.every((c) => isRecord(c) && isString(c.ownerId) && isString(c.nodeId) && isString(c.name));
    case 'tree':
      return Array.isArray(m.nodes) && m.nodes.every(isTreeNode);
    case 'xml':
      return (m.target === undefined && m.text === undefined) || (isRecord(m.target) && isRecord(m.target.info) && isString(m.target.info.path) && typeof m.target.line === 'number' && isString(m.text));
    case 'baseline':
      return typeof m.ready === 'boolean' && typeof m.fromCache === 'boolean' && typeof m.ms === 'number';
    case 'compared':
      return isSummary(m.summary) && typeof m.ms === 'number';
    case 'report':
      return isString(m.reportId) && typeof m.ms === 'number';
    case 'cache':
      return typeof m.entries === 'number' && typeof m.bytes === 'number';
    case 'failed':
      return isString(m.message);
    default:
      return false;
  }
}
