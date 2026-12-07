// The worker's model of the open .twx, apart from messaging (so it is
// tested in Node): lanescope-core's ProcessPackage read from the same bytes
// as the Raw XML corpus, its call graph (toolkit callees located), the
// keyword search index (the toolkits' index made on first use, as
// Lanescope's "Indexing toolkits…"), the Explorer trees, and what the
// panel's Details view shows of one item. The heavy objects stay here; the
// panel gets result rows, tree items and details.
//
// Items are named by an ItemRef (object kind and id, and the element in
// it), not by an index position: the app's index and the one with the
// toolkits number their objects differently.

import { buildCallGraph, readServiceDiagrams, type CallGraph } from 'lanescope-core/call-graph';
import { parseLevelKey, type Process, type ProcessPackage } from 'lanescope-core/model';
import { lineStartsOf, type RawFileInfo } from 'lanescope-core/raw-search';
import { findObject, foldCase, MIN_QUERY_LENGTH, search, type SearchCaller, type SearchIndex, type SearchResult, type SearchTarget } from 'lanescope-core/search';
import { buildSearchIndex } from 'lanescope-core/search-index';
import { calledByText, groupIcon, pillCategory, type IconKind, type PillCategory } from 'lanescope-core/search-text';
import { CallsTree, ContentsTree, type RevealTarget, type TreeItemData } from 'lanescope-core/tree-data';
import { twxToProcessPackage } from 'lanescope-core/twx';
import { openTwx, type TwxFile } from 'twx-kit/core';
import type { DetailField, ItemDetails, ItemRef, ModelSummary, TreeName, TreeNode, XmlTarget } from '../protocol';

/** Longest text of one field in Details; a longer script is cut (the XML view shows all of it). */
export const MAX_DETAIL_TEXT = 20_000;

/** What the model needs of the Raw XML corpus read from the same bytes. */
export interface CorpusView {
  files(): readonly RawFileInfo[];
  text(path: string): string | undefined;
}

export class ModelHolder {
  private pkg: ProcessPackage | undefined;
  /** The export as twx-kit opened it (kept when the model cannot be made): Changes compares it as the head. */
  private file: { fileName: string; file: TwxFile } | undefined;
  private graph: CallGraph | undefined;
  private appIndex: SearchIndex | undefined;
  private toolkitIndex: Promise<SearchIndex> | undefined;
  private trees = new Map<TreeName, ContentsTree | CallsTree>();
  private unavailable: string | undefined;
  /** The Raw XML corpus of the same bytes, for Show XML. */
  corpus: CorpusView | undefined;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Reads the model; a .twx the model cannot take (no process with a diagram) leaves Raw XML search only. */
  async load(bytes: Uint8Array, fileName: string): Promise<ModelSummary> {
    this.clear();
    const started = this.now();
    let pkg: ProcessPackage;
    try {
      const file = await openTwx(bytes, { path: fileName });
      this.file = { fileName, file };
      pkg = await twxToProcessPackage(file);
    } catch (err) {
      this.unavailable = err instanceof Error ? err.message : String(err);
      return { unavailable: this.unavailable, ms: this.now() - started };
    }
    const services = await readServiceDiagrams(pkg);
    const graph = await buildCallGraph(pkg, services, { toolkits: true });
    const appIndex = await buildSearchIndex(pkg, { showScripts: true });
    this.pkg = pkg;
    this.graph = graph;
    this.appIndex = appIndex;
    return {
      processes: pkg.processes.length,
      services: services.length,
      dataTypes: pkg.dataTypes.length,
      toolkits: pkg.source.twx?.packedToolkits ?? 0,
      ms: this.now() - started,
    };
  }

  clear(): void {
    this.pkg = undefined;
    this.file = undefined;
    this.graph = undefined;
    this.appIndex = undefined;
    this.toolkitIndex = undefined;
    this.trees.clear();
    this.unavailable = undefined;
  }

  /** The open export as twx-kit opened it, for Changes; undefined when none is open or twx-kit could not open it. */
  get twx(): { fileName: string; file: TwxFile } | undefined {
    return this.file;
  }

  /**
   * What Details shows of an object of the app (twx-diff's kind, id and
   * name): a process by its BPD's id, a service by its id, a business object
   * by its name; undefined for another kind or one the model does not hold.
   */
  refOfObject(o: { kind: string; id: string; name: string }): ItemRef | undefined {
    const index = this.appIndex;
    if (!index || !this.pkg) return undefined;
    if (o.kind === 'bpd') {
      const p = this.pkg.processes.find((x) => (x.originalId ?? x.id) === o.id);
      return p && findObject(index, 'process', p.id) !== undefined ? { kind: 'process', id: p.id } : undefined;
    }
    if (o.kind === 'service') return findObject(index, 'service', o.id) !== undefined ? { kind: 'service', id: o.id } : undefined;
    if (o.kind === 'businessObject') return findObject(index, 'dataType', o.name) !== undefined ? { kind: 'dataType', id: o.name, target: { type: 'dataType', name: o.name } } : undefined;
    return undefined;
  }

  /** Keyword search, as Lanescope's over the whole file; with the toolkits once asked for (their index is made then). */
  async keywordSearch(query: string, includeToolkits: boolean): Promise<{ result: SearchResult; ms: number; indexMs?: number }> {
    const app = this.need();
    let index = app;
    let indexMs: number | undefined;
    if (includeToolkits && this.hasToolkits()) {
      const before = this.now();
      const fresh = this.toolkitIndex === undefined;
      index = await this.ensureToolkitIndex();
      if (fresh) indexMs = this.now() - before;
    }
    const started = this.now();
    const result = search(index, query);
    return { result, ms: this.now() - started, ...(indexMs !== undefined ? { indexMs } : {}) };
  }

  /** The roots of an Explorer tree. */
  roots(tree: TreeName): TreeNode[] {
    return this.tree(tree).roots().map(toNode);
  }

  /** The children of an item the tree made (opened now: a toolkit, a service diagram). */
  async children(tree: TreeName, id: string): Promise<TreeNode[]> {
    return (await this.tree(tree).children({ id } as TreeItemData)).map(toNode);
  }

  /** What Details shows of an item; undefined when the file does not hold it. `query` is marked in its texts. */
  async details(ref: ItemRef, query?: string): Promise<ItemDetails | undefined> {
    const found = await this.find(ref);
    if (!found) return undefined;
    const { index, object, group } = found;
    const g = index.groups[group];
    const o = index.objects[object];
    const needle = query !== undefined && query.trim().length >= MIN_QUERY_LENGTH ? foldCase(query.trim()) : undefined;
    const fields: DetailField[] = index.fields
      .filter((f) => f.group === group)
      .map((f) => detailField(f.label, f.text, needle));
    const calledBy = calledByText(o);
    const located = await this.xmlLocation(ref);
    return {
      ref: { kind: o.kind, id: o.id, target: g.target },
      kind: g.kind,
      name: g.name || o.name,
      object: { kind: o.kind, label: o.label, name: o.name, ...(o.toolkit !== undefined ? { toolkit: o.toolkit } : {}) },
      isObject: g.target.type === 'root' || g.target.type === 'dataType',
      where: g.where,
      icon: groupIcon(g, o) satisfies IconKind,
      fields,
      callerCount: o.calledBy?.length ?? 0,
      ...(calledBy !== undefined ? { calledBy } : {}),
      xml: located !== undefined,
    };
  }

  /** What calls the object of `ref`: processes' activities, then services' steps (the toolkits' too for a toolkit object). */
  async callers(ref: ItemRef): Promise<SearchCaller[]> {
    const found = await this.find(ref);
    return found ? (found.index.objects[found.object].calledBy ?? []) : [];
  }

  /**
   * Where the item is in the files of the export: the object's file and,
   * for an element, the line of its id there (else the top of the file).
   */
  async xmlLocation(ref: ItemRef): Promise<Omit<XmlTarget, 'info'> & { path: string } | undefined> {
    const path = this.objectPath(ref);
    const text = path !== undefined ? this.corpus?.text(path) : undefined;
    if (path === undefined || text === undefined) return undefined;
    const id = await this.sourceId(ref);
    if (id !== undefined) {
      for (const attr of [`id="${id}"`, `id=&quot;${id}&quot;`]) {
        const at = text.indexOf(attr);
        if (at < 0) continue;
        const starts = lineStartsOf(text);
        const line = lineIndex(starts, at);
        const column = at - starts[line] + attr.indexOf(id);
        return { path, line: line + 1, column, length: id.length };
      }
    }
    return { path, line: 0, column: 0, length: 0 };
  }

  private need(): SearchIndex {
    if (this.appIndex) return this.appIndex;
    throw new Error(this.unavailable !== undefined ? `Keyword search and the Explorer are not available for this file: ${this.unavailable}` : 'No file is open.');
  }

  private hasToolkits(): boolean {
    return (this.pkg?.calleeDiagrams?.toolkits?.().length ?? 0) > 0;
  }

  private ensureToolkitIndex(): Promise<SearchIndex> {
    const pkg = this.pkg;
    if (!pkg) return Promise.reject(new Error('No file is open.'));
    this.toolkitIndex ??= buildSearchIndex(pkg, { showScripts: true, includeToolkits: true });
    return this.toolkitIndex;
  }

  private tree(name: TreeName): ContentsTree | CallsTree {
    this.need();
    let tree = this.trees.get(name);
    if (!tree) {
      const pkg = this.pkg!;
      tree =
        name === 'contents'
          ? new ContentsTree({ fileName: pkg.source.path, pkg })
          : new CallsTree({ graph: this.graph!, mode: name, ...(pkg.calleeDiagrams ? { source: pkg.calleeDiagrams } : {}) });
      this.trees.set(name, tree);
    }
    return tree;
  }

  /** The object and group of a ref: in the app's index, or the toolkits' for a toolkit object (made now). */
  private async find(ref: ItemRef): Promise<{ index: SearchIndex; object: number; group: number } | undefined> {
    const app = this.need();
    const isToolkit = parseLevelKey(ref.id).entry !== undefined;
    const index = isToolkit && this.hasToolkits() ? await this.ensureToolkitIndex() : app;
    // A toolkit's BPD opens like a service (the trees target it by serviceId): the other kind is tried too.
    const other = ref.kind === 'process' ? 'service' : ref.kind === 'service' ? 'process' : undefined;
    const object = findObject(index, ref.kind, ref.id) ?? (other !== undefined ? findObject(index, other, ref.id) : undefined);
    if (object === undefined) return undefined;
    const want = ref.target ?? (ref.kind === 'dataType' ? { type: 'dataType' as const, name: ref.id } : { type: 'root' as const });
    let group = -1;
    let root = -1;
    for (let g = 0; g < index.groups.length; g++) {
      const x = index.groups[g];
      if (x.object !== object) continue;
      if (root < 0 && (x.target.type === 'root' || x.target.type === 'dataType')) root = g;
      if (sameTarget(x.target, want)) {
        group = g;
        break;
      }
    }
    if (group < 0) group = root;
    return group < 0 ? undefined : { index, object, group };
  }

  /** The path of the object's file: "objects/<id>.xml", in its toolkit's zip for a toolkit object; a business object by its name. */
  private objectPath(ref: ItemRef): string | undefined {
    if (!this.corpus || !this.pkg) return undefined;
    if (ref.kind === 'dataType') {
      const files = this.corpus.files().filter((f) => f.toolkit === undefined && f.title === ref.id);
      return (files.find((f) => /business object/i.test(f.kind ?? '')) ?? files[0])?.path;
    }
    const process = ref.kind === 'process' ? this.pkg.processes.find((p) => p.id === ref.id) : undefined;
    const { entry, id } = parseLevelKey(process ? (process.originalId ?? process.id) : ref.id);
    return entry !== undefined ? `${entry}!/objects/${id}.xml` : `objects/${id}.xml`;
  }

  /** The id an element has in its file (the model may have made it a valid XML id). */
  private async sourceId(ref: ItemRef): Promise<string | undefined> {
    const t = ref.target;
    if (!t || (t.type !== 'node' && t.type !== 'flow')) return undefined;
    const diagram = await this.diagramOf(ref);
    const el = t.type === 'node' ? diagram?.nodes.find((n) => n.id === t.id) : diagram?.flows.find((f) => f.id === t.id);
    return el ? (el.originalId ?? el.id) : undefined;
  }

  private async diagramOf(ref: ItemRef): Promise<Process | undefined> {
    if (ref.kind === 'process' && parseLevelKey(ref.id).entry === undefined) return this.pkg?.processes.find((p) => p.id === ref.id);
    return (await this.pkg?.calleeDiagrams?.read(ref.id))?.process;
  }
}

function sameTarget(a: SearchTarget, b: SearchTarget): boolean {
  if (a.type !== b.type) return false;
  if ((a.type === 'node' || a.type === 'flow') && (b.type === 'node' || b.type === 'flow')) return a.id === b.id;
  if (a.type === 'dataType' && b.type === 'dataType') return a.name === b.name;
  return true;
}

/** A field of Details: its text (cut at MAX_DETAIL_TEXT) and where the query is in it. */
function detailField(label: string, text: string, needle: string | undefined): DetailField {
  const cut = text.length > MAX_DETAIL_TEXT;
  const shown = cut ? text.slice(0, MAX_DETAIL_TEXT) : text;
  const matches: Array<[number, number]> = [];
  if (needle !== undefined) {
    const folded = foldCase(shown);
    for (let at = folded.indexOf(needle); at >= 0 && matches.length < 500; at = folded.indexOf(needle, at + needle.length)) matches.push([at, at + needle.length]);
  }
  return { label, category: pillCategory(label) satisfies PillCategory, text: shown, matches, ...(cut ? { cut: true } : {}) };
}

/** 0-based line of an offset. */
function lineIndex(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A tree item for the panel, with the item it shows in Details (none for an item that only groups). */
export function toNode(item: TreeItemData): TreeNode {
  const ref = refOfItem(item);
  return {
    id: item.id,
    label: item.label,
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(item.tooltip !== undefined ? { tooltip: item.tooltip } : {}),
    icon: item.icon,
    expandable: item.expandable,
    ...(item.expanded ? { expanded: true } : {}),
    ...(ref ? { ref } : {}),
  };
}

/**
 * The item an Explorer item shows: its reveal target, else (a service or
 * process without a diagram has none) the object its id names.
 */
export function refOfItem(item: Pick<TreeItemData, 'id' | 'target'>): ItemRef | undefined {
  if (item.target) return refOfTarget(item.target);
  // Contents: "contents/s/<id>", "contents/p/<id>"; Calls: "calls/<mode>/<kind>:<id>" or "…|<node>><kind>:<id>" (tree-data's item ids).
  const contents = /^contents\/([ps])\/(.+)$/.exec(item.id);
  if (contents && !contents[2].includes('/n/')) return { kind: contents[1] === 'p' ? 'process' : 'service', id: contents[2] };
  const key = /(?:^calls\/(?:calls|calledBy)\/|>)(process|service):([^|>]+)$/.exec(item.id);
  if (key) return { kind: key[1] as 'process' | 'service', id: key[2] };
  // "Called by": a toolkit object the file calls, "calls/calledBy/toolkit/<entry>#<id>".
  const toolkit = /^calls\/calledBy\/toolkit\/(.+)$/.exec(item.id);
  return toolkit ? { kind: parseLevelKey(toolkit[1]).id.startsWith('25.') ? 'process' : 'service', id: toolkit[1] } : undefined;
}

export function refOfTarget(t: RevealTarget): ItemRef {
  if (t.kind === 'dataType') return { kind: 'dataType', id: t.name, target: { type: 'dataType', name: t.name } };
  const ref: ItemRef = t.processId !== undefined ? { kind: 'process', id: t.processId } : { kind: 'service', id: t.serviceId! };
  return t.nodeId !== undefined ? { ...ref, target: { type: 'node', id: t.nodeId, levels: [...t.below] } } : ref;
}

