// The data of the two Explorer trees, free of the vscode module so it is
// unit-testable: Lanescope's src/views/explorerTree turns these items into
// TreeItems. Node-free (lanescope-core/tree-data).
//
// Contents: the open file, then its processes (each with its activities,
// events and gateways in diagram order, the inside of a sub-process below
// it), its services (each with the steps of its diagram), its business
// objects and, last, its packed toolkits (each with its processes and
// services; a toolkit is opened only when its item is). Calls: who calls
// whom (src/model/callGraph), from the processes nothing calls down, or, in
// "Called by" mode, from every process and service (and every toolkit
// object the file calls) up to what calls it. A call of a toolkit object
// opens to what that object calls (only its toolkit is opened).
//
// Items are made when their parent is opened, from the package the viewer
// already read: nothing is read again (a service's diagram comes from the
// package's CalleeDiagramSource, which caches it). Item ids are stable
// across reloads of the same file, so the tree keeps what was open.
// Never script or mapping text: names, kinds and short labels only.

import { isMissingCall, refKey, type CallGraph, type CallGraphNode, type CallNodeRef, type OutgoingCall } from '../model/callGraph';
import { KIND_LABELS, loopShortText, loopTypeText } from '../model/labels';
import type { CalleeDiagramSource, CallTarget, FlowNode, FlowNodeKind, Process, ProcessPackage, ServiceEntry } from '../model/model';
import { isSystemDataToolkit, parseLevelKey, toolkitLabel } from '../model/model';
import { subProcessLevelId, subProcessLevels } from '../model/subProcess';
import { MAX_PATH_DEPTH } from './navigation';

/** How an element of the current version is marked in the diagram (Lanescope's version comparison, src/diff, re-exports it). */
export type DiffMark = 'added' | 'changed';

/**
 * Where an item of the Explorer tree goes in the editor: a level of the
 * viewer and, optionally, a node on it; or a business object (the Data tab).
 */
export type RevealTarget =
  | {
      kind: 'level';
      /** The object whose diagram holds the node: a process of the package (its id in `processes`) ... */
      processId?: string;
      /** ... or a service (its object id). Exactly one of the two is set. */
      serviceId?: string;
      /** The level id that object is opened with (a process: originalId ?? id; a service: its object id). */
      levelId: string;
      /** Sub-process levels to open below the object's diagram, outermost first. */
      below: string[];
      /** The node to select; none selects nothing (the object's summary in Details). */
      nodeId?: string;
    }
  | { kind: 'dataType'; name: string };

/** What an item is drawn with; Lanescope's src/views/explorerTree maps each to a codicon. */
export type TreeIcon =
  | 'file'
  | 'group'
  | 'process'
  | 'service'
  | 'task'
  | 'userTask'
  | 'scriptTask'
  | 'serviceTask'
  | 'callActivity'
  | 'subProcess'
  | 'event'
  | 'gateway'
  | 'businessObject'
  | 'notCalled'
  | 'toolkit'
  | 'notFound'
  | 'cycle'
  | 'more';

export interface TreeItemData {
  /** Unique in its tree and stable across reloads of the same file. */
  id: string;
  label: string;
  description?: string;
  tooltip?: string;
  icon: TreeIcon;
  /** It has children (made when it is opened). */
  expandable: boolean;
  /** Open at first. */
  expanded?: boolean;
  /** Where a click goes in the editor; none for an item that only groups. */
  target?: RevealTarget;
  /** The comparison marks it (Contents only, while the changes are highlighted). */
  change?: DiffMark;
}

/** Badge and theme colour of a marked item (a FileDecoration in Lanescope's src/views/explorerTree). */
export interface ChangeDecoration {
  badge: 'A' | 'M';
  /** A VS Code theme colour id. */
  color: string;
  tooltip: string;
}

/** The decoration of a change mark: "A" in the added colour, "M" in the modified colour. */
export function changeDecoration(change: DiffMark | undefined): ChangeDecoration | undefined {
  if (change === 'added') return { badge: 'A', color: 'gitDecoration.addedResourceForeground', tooltip: 'Added' };
  if (change === 'changed') return { badge: 'M', color: 'gitDecoration.modifiedResourceForeground', tooltip: 'Changed' };
  return undefined;
}

const NODE_ICONS: Readonly<Record<FlowNodeKind, TreeIcon>> = {
  startEvent: 'event',
  endEvent: 'event',
  intermediateEvent: 'event',
  task: 'task',
  scriptTask: 'scriptTask',
  userTask: 'userTask',
  serviceTask: 'serviceTask',
  callActivity: 'callActivity',
  subProcess: 'subProcess',
  exclusiveGateway: 'gateway',
  parallelGateway: 'gateway',
  inclusiveGateway: 'gateway',
  eventBasedGateway: 'gateway',
  unknown: 'task',
};

// ---- Contents -------------------------------------------------------------

export interface ContentsInput {
  /** File name of the opened file: the root item. */
  fileName: string;
  pkg: ProcessPackage;
  /** Marks of the chosen process's comparison, while they are highlighted. */
  changes?: { processId: string; marks: Readonly<Record<string, DiffMark>> };
}

/** The object whose diagram holds a node: a process of the package or a service. */
type Owner = { kind: 'process'; id: string } | { kind: 'service'; id: string };

/** How the children of an item are made. */
type Source =
  | { kind: 'root' }
  | { kind: 'group'; group: 'processes' | 'services' | 'types' }
  | { kind: 'toolkits' }
  | { kind: 'toolkit'; entry: string }
  | { kind: 'toolkitGroup'; entry: string; group: 'processes' | 'services' }
  | { kind: 'diagram'; owner: Owner }
  | { kind: 'subProcess'; owner: Owner; nodeId: string }
  | { kind: 'leaf' };

interface Entry {
  item: TreeItemData;
  parent: string | undefined;
  source: Source;
}

/** A diagram's nodes by the node that holds them (undefined: the top), each list in diagram order. */
interface DiagramIndex {
  process: Process;
  byParent: Map<string | undefined, FlowNode[]>;
  /** The node that holds a node (its sub-process), when there is one. */
  parentOf: Map<string, string | undefined>;
}

const CONTENTS = 'contents';

export class ContentsTree {
  private readonly entries = new Map<string, Entry>();
  private readonly diagrams = new Map<string, Promise<DiagramIndex | undefined>>();
  private readonly services: ServiceEntry[];

  constructor(private readonly input: ContentsInput) {
    this.services = input.pkg.calleeDiagrams?.list() ?? [];
  }

  /** The root: the opened file. */
  roots(): TreeItemData[] {
    const item: TreeItemData = { id: CONTENTS, label: this.input.fileName, icon: 'file', expandable: true, expanded: true, tooltip: this.input.pkg.source.path };
    this.entries.set(item.id, { item, parent: undefined, source: { kind: 'root' } });
    return [item];
  }

  /** The item that holds `item`; undefined for the root (or an item this tree did not make). */
  parent(item: TreeItemData): TreeItemData | undefined {
    const parent = this.entries.get(item.id)?.parent;
    return parent !== undefined ? this.entries.get(parent)?.item : undefined;
  }

  async children(item: TreeItemData): Promise<TreeItemData[]> {
    const entry = this.entries.get(item.id);
    if (!entry) return [];
    const source = entry.source;
    if (source.kind === 'root') return this.groups(item.id);
    if (source.kind === 'group') return this.groupChildren(item.id, source.group);
    if (source.kind === 'toolkits') return this.toolkitItems(item.id);
    if (source.kind === 'toolkit') return this.toolkitGroups(item.id, source.entry);
    if (source.kind === 'toolkitGroup') return this.toolkitObjects(item.id, source.entry, source.group);
    if (source.kind === 'diagram') return this.nodeItems(item.id, source.owner, undefined);
    if (source.kind === 'subProcess') return this.nodeItems(item.id, source.owner, source.nodeId);
    return [];
  }

  /**
   * The item of a selection in the viewer: the node `nodeId` of the object
   * the drawn path shows (its last level that is not the inside of a
   * sub-process), or that object when no node is given. Makes the items on
   * the way down, so that the tree can open them.
   */
  async find(path: readonly string[], nodeId?: string): Promise<TreeItemData | undefined> {
    const levelId = [...path].reverse().find((id) => !id.startsWith('sub:'));
    if (levelId === undefined) return undefined;
    const owner = this.ownerOf(levelId);
    if (!owner) return undefined;
    const [root] = this.roots();
    const groups = this.groups(root.id);
    const group = groups.find((g) => g.id === groupId(owner.kind === 'process' ? 'processes' : 'services'));
    if (!group) return undefined;
    const top = (await this.children(group)).find((i) => i.id === ownerItemId(owner));
    if (!top || nodeId === undefined) return top;
    const index = await this.diagram(owner);
    if (!index || !index.parentOf.has(nodeId)) return top;
    // The sub-processes around the node, outermost first, then the node.
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let at: string | undefined = nodeId; at !== undefined && !seen.has(at); at = index.parentOf.get(at)) {
      seen.add(at);
      chain.unshift(at);
    }
    let item = top;
    for (const id of chain) {
      const next = (await this.children(item)).find((i) => i.id === nodeItemId(owner, id));
      if (!next) return item;
      item = next;
    }
    return item;
  }

  private ownerOf(levelId: string): Owner | undefined {
    const process = this.input.pkg.processes.find((p) => (p.originalId ?? p.id) === levelId || p.id === levelId);
    if (process) return { kind: 'process', id: process.id };
    return this.services.some((s) => s.id === levelId) ? { kind: 'service', id: levelId } : undefined;
  }

  private add(item: TreeItemData, parent: string, source: Source): TreeItemData {
    this.entries.set(item.id, { item, parent, source });
    return item;
  }

  /** Processes, services and business objects: each group only when it holds something. */
  private groups(parent: string): TreeItemData[] {
    const { pkg } = this.input;
    const groups: Array<[group: 'processes' | 'services' | 'types', label: string, count: number]> = [
      ['processes', 'Processes', pkg.processes.length],
      ['services', 'Services', this.services.length],
      ['types', 'Business objects', pkg.dataTypes.length],
    ];
    const items = groups
      .filter(([, , count]) => count > 0)
      .map(([group, label, count]) =>
        this.add(
          { id: groupId(group), label, description: String(count), icon: 'group', expandable: true, ...(group === 'processes' ? { expanded: true } : {}) },
          parent,
          { kind: 'group', group },
        ),
      );
    const toolkits = pkg.calleeDiagrams?.toolkits?.() ?? [];
    if (toolkits.length > 0) {
      items.push(
        this.add(
          { id: `${CONTENTS}/toolkits`, label: 'Toolkits', description: String(toolkits.length), icon: 'group', expandable: true, tooltip: 'Toolkits packed in the export, opened when their item is' },
          parent,
          { kind: 'toolkits' },
        ),
      );
    }
    return items;
  }

  /** The packed toolkits: name and acronym, the snapshot as description. Reads each toolkit's index (its package.xml), not its objects. */
  private async toolkitItems(parent: string): Promise<TreeItemData[]> {
    const source = this.input.pkg.calleeDiagrams;
    const out: TreeItemData[] = [];
    for (const t of source?.toolkits?.() ?? []) {
      const info = (await source?.toolkitInfo?.(t.entry)) ?? t;
      const label = toolkitLabel(info);
      out.push(
        this.add(
          {
            id: `${CONTENTS}/tk/${t.entry}`,
            label,
            ...(info.snapshot ? { description: info.snapshot } : {}),
            icon: 'toolkit',
            expandable: true,
            tooltip: `Toolkit: ${label}${info.snapshot ? `, snapshot ${info.snapshot}` : ''}`,
          },
          parent,
          { kind: 'toolkit', entry: t.entry },
        ),
      );
    }
    return out;
  }

  /** A toolkit's Processes and Services; the toolkit is opened now. */
  private async toolkitGroups(parent: string, entry: string): Promise<TreeItemData[]> {
    const contents = await this.input.pkg.calleeDiagrams?.toolkitContents?.(entry);
    if (!contents) {
      return [this.add({ id: `${parent}/unreadable`, label: 'Cannot be read', icon: 'notFound', expandable: false, tooltip: 'The toolkit could not be read; see the Warnings tab' }, parent, { kind: 'leaf' })];
    }
    const groups: Array<['processes' | 'services', string, number]> = [
      ['processes', 'Processes', contents.processes.length],
      ['services', 'Services', contents.services.length],
    ];
    const items = groups
      .filter(([, , count]) => count > 0)
      .map(([group, label, count]) =>
        this.add({ id: `${parent}/${group}`, label, description: String(count), icon: 'group', expandable: true }, parent, { kind: 'toolkitGroup', entry, group }),
      );
    if (items.length > 0) return items;
    return [this.add({ id: `${parent}/empty`, label: 'No processes or services', icon: 'more', expandable: false, tooltip: 'The export packs no process or service file of this toolkit' }, parent, { kind: 'leaf' })];
  }

  /** The processes or services of a toolkit: each opens as a diagram of its own (a level keyed "<entry>#<id>"), with its nodes below. */
  private async toolkitObjects(parent: string, entry: string, group: 'processes' | 'services'): Promise<TreeItemData[]> {
    const source = this.input.pkg.calleeDiagrams;
    const contents = await source?.toolkitContents?.(entry);
    if (!source || !contents) return [];
    const short = contents.toolkit.shortName ?? contents.toolkit.name;
    return contents[group].map((s) => {
      const owner: Owner = { kind: 'service', id: s.id };
      const openability = source.openability(s.id);
      const openable = openability.openable;
      return this.add(
        {
          id: ownerItemId(owner),
          label: s.name,
          description: group === 'services' ? s.kind : undefined,
          icon: group === 'processes' ? 'process' : 'service',
          expandable: openable,
          tooltip: `${s.kind}: ${s.name}${generatedId(s)} (toolkit ${short})${openability.openable ? '' : ` (${openability.reason})`}`,
          ...(openable ? { target: { kind: 'level' as const, serviceId: s.id, levelId: s.id, below: [] } } : {}),
        },
        parent,
        { kind: 'diagram', owner },
      );
    });
  }

  private groupChildren(parent: string, group: 'processes' | 'services' | 'types'): TreeItemData[] {
    const { pkg } = this.input;
    if (group === 'processes') {
      return pkg.processes.map((p) => {
        const owner: Owner = { kind: 'process', id: p.id };
        const marks = this.marksOf(p.id);
        const changed = marks !== undefined && Object.values(marks).some((m) => m === 'added' || m === 'changed');
        return this.add(
          {
            id: ownerItemId(owner),
            label: p.name || p.id,
            icon: 'process',
            expandable: p.nodes.length > 0,
            tooltip: `Process: ${p.name || p.id}`,
            target: { kind: 'level', processId: p.id, levelId: p.originalId ?? p.id, below: [] },
            ...(changed ? { change: 'changed' as const } : {}),
          },
          parent,
          { kind: 'diagram', owner },
        );
      });
    }
    if (group === 'services') {
      const source = pkg.calleeDiagrams;
      return this.services.map((s) => {
        const owner: Owner = { kind: 'service', id: s.id };
        const openability = source?.openability(s.id);
        const openable = openability?.openable === true;
        return this.add(
          {
            id: ownerItemId(owner),
            label: s.name,
            description: s.kind,
            icon: 'service',
            expandable: openable,
            tooltip: `${s.kind}: ${s.name}${generatedId(s)}${openability && !openability.openable ? ` (${openability.reason})` : ''}`,
            ...(openable ? { target: { kind: 'level' as const, serviceId: s.id, levelId: s.id, below: [] } } : {}),
          },
          parent,
          { kind: 'diagram', owner },
        );
      });
    }
    return pkg.dataTypes.map((t) =>
      this.add(
        { id: `${CONTENTS}/t/${t.name}`, label: t.name, icon: 'businessObject', expandable: false, tooltip: `Business object: ${t.name}`, target: { kind: 'dataType', name: t.name } },
        parent,
        { kind: 'leaf' },
      ),
    );
  }

  /** The marks of the comparison for the nodes of process `processId`, when it is the compared one. */
  private marksOf(processId: string): Readonly<Record<string, DiffMark>> | undefined {
    const changes = this.input.changes;
    return changes && changes.processId === processId ? changes.marks : undefined;
  }

  /** The nodes held directly by `holder` (undefined: the top of the diagram) of the owner's diagram. */
  private async nodeItems(parent: string, owner: Owner, holder: string | undefined): Promise<TreeItemData[]> {
    const index = await this.diagram(owner);
    if (!index) return [];
    const marks = owner.kind === 'process' ? this.marksOf(owner.id) : undefined;
    const ownerLevel = owner.kind === 'process' ? this.processLevel(owner.id) : owner.id;
    return (index.byParent.get(holder) ?? []).map((node) => {
      const below = levelsAbove(index, node.id);
      const loop = loopShortText(node.loop);
      const kind = KIND_LABELS[node.kind];
      const loopType = loopTypeText(node.loop);
      const mark = marks?.[node.id];
      const isSub = node.kind === 'subProcess' && (index.byParent.get(node.id)?.length ?? 0) > 0;
      return this.add(
        {
          id: nodeItemId(owner, node.id),
          label: node.name || kind,
          ...(loop ? { description: loop } : {}),
          icon: NODE_ICONS[node.kind],
          expandable: isSub,
          tooltip: `${kind}${node.name ? `: ${node.name}` : ''}${loopType ? ` (${loopType})` : ''}`,
          target: {
            kind: 'level',
            ...(owner.kind === 'process' ? { processId: owner.id } : { serviceId: owner.id }),
            levelId: ownerLevel,
            below,
            nodeId: node.id,
          },
          ...(mark ? { change: mark } : {}),
        },
        parent,
        isSub ? { kind: 'subProcess', owner, nodeId: node.id } : { kind: 'leaf' },
      );
    });
  }

  private processLevel(processId: string): string {
    const p = this.input.pkg.processes.find((x) => x.id === processId);
    return p ? (p.originalId ?? p.id) : processId;
  }

  /** The diagram of an owner, indexed once: a process from the package, a service through its source. */
  private diagram(owner: Owner): Promise<DiagramIndex | undefined> {
    const key = `${owner.kind}:${owner.id}`;
    let pending = this.diagrams.get(key);
    if (!pending) {
      pending = this.readDiagram(owner);
      this.diagrams.set(key, pending);
    }
    return pending;
  }

  private async readDiagram(owner: Owner): Promise<DiagramIndex | undefined> {
    if (owner.kind === 'process') {
      const p = this.input.pkg.processes.find((x) => x.id === owner.id);
      return p ? indexDiagram(p) : undefined;
    }
    const source = this.input.pkg.calleeDiagrams;
    if (!source?.openability(owner.id).openable) return undefined;
    const diagram = await source.read(owner.id);
    return diagram ? indexDiagram(diagram.process) : undefined;
  }
}

function groupId(group: 'processes' | 'services' | 'types'): string {
  return `${CONTENTS}/${group}`;
}

function ownerItemId(owner: Owner): string {
  return `${CONTENTS}/${owner.kind === 'process' ? 'p' : 's'}/${owner.id}`;
}

function nodeItemId(owner: Owner, nodeId: string): string {
  return `${ownerItemId(owner)}/n/${nodeId}`;
}

/** The sub-process levels around a node, outermost first: what the viewer opens to draw it. */
function levelsAbove(index: DiagramIndex, nodeId: string): string[] {
  const byId = new Map(index.process.nodes.map((n) => [n.id, n]));
  const levels: string[] = [];
  const seen = new Set<string>([nodeId]);
  for (let at = index.parentOf.get(nodeId); at !== undefined && !seen.has(at); at = index.parentOf.get(at)) {
    seen.add(at);
    const sub = byId.get(at);
    if (sub) levels.unshift(subProcessLevelId(sub));
  }
  return levels;
}

/**
 * Indexes a diagram for the tree: every node under the node that holds it
 * (a boundary event read without a parent goes where its host is), each
 * list in diagram order.
 */
export function indexDiagram(process: Process): DiagramIndex {
  const byId = new Map(process.nodes.map((n) => [n.id, n]));
  const parentOf = new Map<string, string | undefined>();
  for (const n of process.nodes) {
    const host = n.parentId === undefined && n.attachedToId !== undefined ? byId.get(n.attachedToId) : undefined;
    const parent = host ? host.parentId : n.parentId;
    parentOf.set(n.id, parent !== undefined && parent !== n.id && byId.has(parent) ? parent : undefined);
  }
  const byParent = new Map<string | undefined, FlowNode[]>();
  for (const n of diagramOrder(process)) {
    const parent = parentOf.get(n.id);
    const list = byParent.get(parent);
    if (list) list.push(n);
    else byParent.set(parent, [n]);
  }
  return { process, byParent, parentOf };
}

/**
 * The nodes of a diagram in reading order: left to right, then top to
 * bottom, by their bounds when every node has them (a TWX export, Bob
 * output with a diagram). Without bounds: the order of the flows from the
 * nodes nothing leads to (the start events), then the nodes no flow
 * reaches, in document order. A boundary event comes right after the
 * activity it is attached to.
 */
export function diagramOrder(process: Process): FlowNode[] {
  const ids = new Set(process.nodes.map((n) => n.id));
  const attached = (n: FlowNode) => n.attachedToId !== undefined && n.attachedToId !== n.id && ids.has(n.attachedToId);
  const ordered = readingOrder(process);
  const boundaries = new Map<string, FlowNode[]>();
  for (const n of ordered) {
    if (!attached(n)) continue;
    const list = boundaries.get(n.attachedToId!);
    if (list) list.push(n);
    else boundaries.set(n.attachedToId!, [n]);
  }
  const out: FlowNode[] = [];
  const seen = new Set<string>();
  const put = (n: FlowNode) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    out.push(n);
    for (const b of boundaries.get(n.id) ?? []) put(b);
  };
  for (const n of ordered) if (!attached(n)) put(n);
  // A boundary event whose chain of hosts never reaches a plain node (a cycle): where it is.
  for (const n of ordered) put(n);
  return out;
}

function readingOrder(process: Process): FlowNode[] {
  const nodes = process.nodes;
  if (nodes.length > 0 && nodes.every((n) => n.bounds !== undefined)) {
    return [...nodes].sort((a, b) => a.bounds!.x - b.bounds!.x || a.bounds!.y - b.bounds!.y);
  }
  const outgoing = new Map<string, string[]>();
  const incoming = new Set<string>();
  for (const f of process.flows) {
    const list = outgoing.get(f.sourceId);
    if (list) list.push(f.targetId);
    else outgoing.set(f.sourceId, [f.targetId]);
    incoming.add(f.targetId);
  }
  const rank = new Map<string, number>();
  const queue = nodes.filter((n) => !incoming.has(n.id)).map((n) => n.id);
  for (const id of queue) rank.set(id, rank.size);
  for (let i = 0; i < queue.length; i++) {
    for (const next of outgoing.get(queue[i]) ?? []) {
      if (rank.has(next)) continue;
      rank.set(next, rank.size);
      queue.push(next);
    }
  }
  const position = new Map(nodes.map((n, i) => [n.id, i]));
  const order = (n: FlowNode) => rank.get(n.id) ?? nodes.length + position.get(n.id)!;
  return [...nodes].sort((a, b) => order(a) - order(b));
}

// ---- Calls ------------------------------------------------------------------

/** "calls": from the processes nothing calls down to what they call. "calledBy": from every process and service up to its callers. */
export type CallsMode = 'calls' | 'calledBy';

export interface CallsInput {
  graph: CallGraph;
  mode: CallsMode;
  /** The package's source: a call of a toolkit object opens to what it calls. */
  source?: CalleeDiagramSource;
}

interface CallsEntry {
  item: TreeItemData;
  /** The graph nodes from the root down to this item (refKeys, toolkit objects by their key); empty for a group or a leaf. */
  path: string[];
  ref?: CallNodeRef;
  /** The "Not called" group: its children are given. */
  group?: TreeItemData[];
  /** A packed toolkit's object: what it calls ("calls"), or who in the file calls it ("calledBy" roots). */
  toolkit?: CallTarget;
}

const NOT_CALLED_ID = 'calls/notCalled';

export class CallsTree {
  private readonly entries = new Map<string, CallsEntry>();

  constructor(private readonly input: CallsInput) {}

  get mode(): CallsMode {
    return this.input.mode;
  }

  roots(): TreeItemData[] {
    const { graph, mode } = this.input;
    if (mode === 'calledBy') {
      // Every node of the file, then every toolkit object it calls.
      return [...graph.nodes().map((n) => this.nodeItem(n, [], undefined)), ...graph.toolkitTargets().map((t) => this.toolkitRoot(t))];
    }
    const { processes, services } = callRoots(graph);
    const roots = processes.map((n) => this.nodeItem(n, [], undefined));
    if (services.length > 0) {
      const group: TreeItemData = {
        id: NOT_CALLED_ID,
        label: 'Not called',
        description: String(services.length),
        tooltip: 'Services that no process or service of the file calls',
        icon: 'notCalled',
        expandable: true,
      };
      this.entries.set(group.id, { item: group, path: [], group: services.map((n) => this.nodeItem(n, [], undefined, NOT_CALLED_ID)) });
      roots.push(group);
    }
    return roots;
  }

  async children(item: TreeItemData): Promise<TreeItemData[]> {
    const entry = this.entries.get(item.id);
    if (!entry) return [];
    if (entry.group) return entry.group;
    const { graph, mode } = this.input;
    if ((entry.ref || entry.toolkit) && entry.path.length >= MAX_PATH_DEPTH) {
      const more: TreeItemData = { id: `${item.id}|…`, label: '…', tooltip: `Calls deeper than ${MAX_PATH_DEPTH} levels are not listed`, icon: 'more', expandable: false };
      this.entries.set(more.id, { item: more, path: [] });
      return [more];
    }
    if (entry.toolkit) {
      if (mode === 'calledBy') {
        return graph.toolkitCallers(entry.toolkit.key).map((site) => {
          const via = `via ${site.name}`;
          return this.nodeItem(graph.node(site.from)!, entry.path, { call: site, via, target: siteTarget(graph, site) }, item.id);
        });
      }
      return this.toolkitCalls(item.id, entry.path, entry.toolkit);
    }
    const ref = entry.ref;
    if (!ref) return [];
    if (mode === 'calledBy') {
      return graph.callers(ref).map((site) => this.siteItem(item.id, entry.path, site, site.from));
    }
    return graph.outgoing(ref).map((call) => this.siteItem(item.id, entry.path, call, isMissingCall(call) ? undefined : call.to));
  }

  /** A child: the node at the other end of a call (`next`), or a leaf for a call the file cannot follow. */
  private siteItem(parentId: string, path: string[], call: OutgoingCall, next: CallNodeRef | undefined): TreeItemData {
    const via = `via ${call.name}`;
    const target = siteTarget(this.input.graph, call);
    if (isMissingCall(call)) {
      const location = call.missing.location;
      if (location?.toolkit) return this.toolkitItem(`${parentId}|${call.nodeId}>${call.missing.ref}`, path, location, via, target, call.missing.name);
      const tag = call.missing.toolkit ? '(toolkit)' : location ? '(no diagram)' : '(not found)';
      const label = call.missing.name ?? localRef(call.missing.ref);
      const item: TreeItemData = {
        id: `${parentId}|${call.nodeId}>${call.missing.ref}`,
        label,
        description: `${tag} ${via}`,
        tooltip: call.missing.toolkit ? `${label}: in a toolkit that the export does not pack` : location ? `${label}: in this file, without a diagram` : `${label}: not in this file`,
        icon: call.missing.toolkit ? 'toolkit' : 'notFound',
        expandable: false,
        ...(target ? { target } : {}),
      };
      this.entries.set(item.id, { item, path: [] });
      return item;
    }
    const node = this.input.graph.node(next!)!;
    const key = refKey(next!);
    if (path.includes(key)) {
      const item: TreeItemData = {
        id: `${parentId}|${call.nodeId}>${key}`,
        label: node.name,
        description: `(cycle) ${via}`,
        tooltip: `${node.name} is already in this chain of calls`,
        icon: 'cycle',
        expandable: false,
        ...(target ? { target } : {}),
      };
      this.entries.set(item.id, { item, path: [] });
      return item;
    }
    return this.nodeItem(node, path, { call, via, target }, parentId);
  }

  /**
   * A call of a packed toolkit's object: "(toolkit X)", expandable to what the
   * object calls; "(declared only)" when its file is not packed ("(built into
   * BAW)" for System Data, which no export packs); "(cycle)" when it is
   * already in this chain of calls.
   */
  private toolkitItem(id: string, path: string[], location: CallTarget, via: string, target: RevealTarget | undefined, name?: string): TreeItemData {
    const toolkit = location.toolkit!;
    const short = toolkit.shortName ?? toolkit.name;
    const label = name ?? location.name ?? location.id;
    const cycle = path.includes(location.key);
    const builtIn = !location.inArchive && isSystemDataToolkit(toolkit);
    const tag = builtIn
      ? `(built into BAW, toolkit ${short})`
      : !location.inArchive
        ? `(declared only, toolkit ${short})`
        : cycle
          ? `(cycle, toolkit ${short})`
          : `(toolkit ${short})`;
    const item: TreeItemData = {
      id,
      label,
      description: `${tag} ${via}`,
      tooltip: builtIn
        ? `${label}: in toolkit ${toolkitLabel(toolkit)}, which is built into every BAW server; exports do not include its content`
        : !location.inArchive
          ? `${label}: declared in toolkit ${toolkitLabel(toolkit)} but not packed in this export`
          : `${label}: in toolkit ${toolkitLabel(toolkit)}${toolkit.snapshot ? `, snapshot ${toolkit.snapshot}` : ''}`,
      icon: cycle ? 'cycle' : 'toolkit',
      expandable: location.inArchive && !cycle && this.input.source !== undefined,
      ...(target ? { target } : {}),
    };
    this.entries.set(id, { item, path: [...path, location.key], ...(location.inArchive && !cycle ? { toolkit: location } : {}) });
    return item;
  }

  /** "Called by" mode: a toolkit object the file calls, as a root whose children are its callers in the file. */
  private toolkitRoot(location: CallTarget): TreeItemData {
    const { graph } = this.input;
    const toolkit = location.toolkit!;
    const label = location.name ?? location.id;
    const id = `calls/calledBy/toolkit/${location.key}`;
    const item: TreeItemData = {
      id,
      label,
      description: `(toolkit ${toolkit.shortName ?? toolkit.name})`,
      tooltip: `${label}: in toolkit ${toolkitLabel(toolkit)}`,
      icon: 'toolkit',
      expandable: graph.toolkitCallers(location.key).length > 0,
    };
    this.entries.set(id, { item, path: [location.key], toolkit: location });
    return item;
  }

  /** What a toolkit object calls: read now (only its toolkit is opened), each call located from inside that toolkit. */
  private async toolkitCalls(parentId: string, path: string[], location: CallTarget): Promise<TreeItemData[]> {
    const source = this.input.source;
    const diagram = source ? await source.read(location.key) : undefined;
    if (!source || !diagram) return [];
    const out: TreeItemData[] = [];
    const target = (nodeId: string): RevealTarget => ({ kind: 'level', serviceId: location.key, levelId: location.key, below: subProcessLevelsOf(diagram.process, nodeId), nodeId });
    for (const n of diagram.process.nodes) {
      const ref = n.calledElement?.id;
      if (ref === undefined) continue;
      const via = `via ${n.name || n.id}`;
      const found = await source.locate?.(ref, location.key);
      const id = `${parentId}|${n.id}>${ref}`;
      if (found?.toolkit) {
        out.push(this.toolkitItem(id, path, found, via, target(n.id), n.calledElement?.name));
        continue;
      }
      const label = n.calledElement?.name ?? localRef(ref);
      const item: TreeItemData = { id, label, description: `(not found) ${via}`, tooltip: `${label}: not in this file`, icon: 'notFound', expandable: false, target: target(n.id) };
      this.entries.set(id, { item, path: [] });
      out.push(item);
    }
    return out;
  }

  private nodeItem(
    node: CallGraphNode,
    above: string[],
    site: { call: OutgoingCall; via: string; target: RevealTarget | undefined } | undefined,
    parentId?: string,
  ): TreeItemData {
    const { graph, mode } = this.input;
    const key = refKey(node.ref);
    const id = site && parentId !== undefined ? `${parentId}|${site.call.nodeId}>${key}` : `calls/${mode}/${key}`;
    const more = mode === 'calledBy' ? graph.callers(node.ref).length : graph.outgoing(node.ref).length;
    const open = openTarget(node);
    const target = site ? site.target : open;
    const kind = node.ref.kind === 'service' ? node.label : undefined;
    const item: TreeItemData = {
      id,
      label: node.name,
      ...(site ? { description: site.via } : kind ? { description: kind } : {}),
      tooltip: `${node.label}: ${node.name}${node.hasDiagram ? '' : ' (no diagram)'}`,
      icon: node.ref.kind === 'process' ? 'process' : 'service',
      expandable: more > 0,
      ...(target ? { target } : {}),
    };
    this.entries.set(id, { item, path: [...above, key], ref: node.ref });
    return item;
  }
}

/**
 * The roots of the "Calls" mode: the processes nothing calls, and the
 * services nothing calls (the "Not called" group). A group of nodes that
 * only call one another, which nothing outside them reaches, would be in
 * neither: its first node joins the roots (a process) or the group (a service).
 */
export function callRoots(graph: CallGraph): { processes: CallGraphNode[]; services: CallGraphNode[] } {
  const uncalled = graph.uncalled();
  const reached = new Set<string>();
  const reach = (from: CallGraphNode) => {
    const stack = [from.ref];
    while (stack.length > 0) {
      const ref = stack.pop()!;
      const key = refKey(ref);
      if (reached.has(key)) continue;
      reached.add(key);
      for (const s of graph.callees(ref)) stack.push(s.to);
    }
  };
  const roots = [...uncalled];
  for (const n of uncalled) reach(n);
  for (const n of graph.nodes()) {
    if (reached.has(refKey(n.ref))) continue;
    roots.push(n);
    reach(n);
  }
  const order = new Map(graph.nodes().map((n, i) => [refKey(n.ref), i]));
  roots.sort((a, b) => order.get(refKey(a.ref))! - order.get(refKey(b.ref))!);
  return { processes: roots.filter((n) => n.ref.kind === 'process'), services: roots.filter((n) => n.ref.kind === 'service') };
}

/** Opening a node of the graph: its diagram as the viewer's root; none for a service without a diagram. */
function openTarget(node: CallGraphNode): RevealTarget | undefined {
  if (!node.hasDiagram) return undefined;
  return node.ref.kind === 'process'
    ? { kind: 'level', processId: node.ref.id, levelId: node.levelId, below: [] }
    : { kind: 'level', serviceId: node.ref.id, levelId: node.levelId, below: [] };
}

/** The calling activity of a call, selected where it is drawn (the Callers list goes there too). */
function siteTarget(graph: CallGraph, call: OutgoingCall): RevealTarget | undefined {
  const owner = graph.node(call.from);
  if (!owner?.hasDiagram) return undefined;
  return {
    kind: 'level',
    ...(call.from.kind === 'process' ? { processId: call.from.id } : { serviceId: call.from.id }),
    levelId: owner.levelId,
    below: [...call.levels],
    nodeId: call.nodeId,
  };
}

/** The sub-process levels around a node of a diagram, outermost first. */
function subProcessLevelsOf(process: Process, nodeId: string): string[] {
  const node = process.nodes.find((n) => n.id === nodeId);
  return node ? subProcessLevels(process, node) : [];
}

/** The object id of a reference, without a toolkit prefix. */
function localRef(ref: string): string {
  return ref.slice(ref.lastIndexOf('/') + 1);
}

/**
 * ", id 1.…" for a service BAW generated (its kind ends with ", generated"):
 * it is named after its owner, so the tooltip gives its id as well.
 */
function generatedId(s: ServiceEntry): string {
  return s.kind.endsWith(', generated') ? `, id ${parseLevelKey(s.id).id}` : '';
}
