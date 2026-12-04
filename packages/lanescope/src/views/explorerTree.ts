// The Explorer trees of the Lanescope editor: "Lanescope Contents" (what the
// open file holds) and "Lanescope Calls" (who calls whom). Both follow the
// Lanescope editor that was active last and show what its viewer read
// (lanescope-core/tree-data builds the items; nothing is read again). A
// click on an item goes there in the editor (ViewerSession.reveal); with
// lanescope.explorer.followSelection on, the Contents tree follows the
// selection in the editor. Read-only: nothing here writes a file.

import * as vscode from 'vscode';
import { buildCallGraph, type CallGraph } from 'lanescope-core/call-graph';
import type { ProcessPackage } from 'lanescope-core/model';
import type { RevealTarget } from './protocol';
import { CallsTree, changeDecoration, ContentsTree, type CallsMode, type TreeIcon, type TreeItemData } from 'lanescope-core/tree-data';
import type { RenderedState, ViewerSelection, ViewerSession } from './viewerSession';

export const CONTENTS_VIEW = 'lanescope.contents';
export const CALLS_VIEW = 'lanescope.calls';
export const TREE_OPEN_COMMAND = 'lanescope.tree.open';
export const COLLAPSE_ALL_COMMAND = 'lanescope.tree.collapseAll';
export const REVEAL_IN_TREE_COMMAND = 'lanescope.tree.revealSelection';
export const SHOW_CALLED_BY_COMMAND = 'lanescope.calls.showCalledBy';
export const SHOW_CALLS_COMMAND = 'lanescope.calls.showCalls';
/** Context key: the mode of the Calls tree ("calls" or "calledBy"), for its title buttons. */
const CALLS_MODE_KEY = 'lanescope.calls.mode';
/** URI scheme of the tree items that carry a change mark (for their FileDecoration). */
const DECORATION_SCHEME = 'lanescope-tree';

const ICONS: Readonly<Record<TreeIcon, string>> = {
  file: 'file',
  group: 'list-unordered',
  process: 'type-hierarchy',
  service: 'server-process',
  task: 'symbol-method',
  userTask: 'person',
  scriptTask: 'code',
  serviceTask: 'gear',
  callActivity: 'call-outgoing',
  subProcess: 'symbol-namespace',
  event: 'circle-large-outline',
  gateway: 'git-merge',
  businessObject: 'symbol-structure',
  notCalled: 'circle-slash',
  toolkit: 'package',
  notFound: 'question',
  cycle: 'sync',
  more: 'ellipsis',
};

/** One open Lanescope editor, as the trees know it. */
interface Viewer {
  panel: vscode.WebviewPanel;
  session: ViewerSession;
  fileName: string;
  state?: RenderedState;
}

export class ExplorerTrees implements vscode.Disposable {
  private readonly viewers = new Map<vscode.WebviewPanel, Viewer>();
  /** The editor the trees show: the Lanescope editor that was active last, while it is open. */
  private shown: Viewer | undefined;
  private contents: ContentsTree | undefined;
  private calls: CallsTree | undefined;
  private callsMode: CallsMode = 'calls';
  /** The package `calls` was built from. */
  private callsPackage: ProcessPackage | undefined;
  /** The call graph of each package, built the first time the Calls tree needs it. */
  private readonly graphs = new WeakMap<ProcessPackage, Promise<CallGraph>>();
  private readonly contentsProvider = new ContentsProvider(this);
  private readonly callsProvider = new CallsProvider(this);
  private readonly decorations = new ChangeDecorations();
  private readonly contentsView: vscode.TreeView<TreeItemData>;
  private readonly callsView: vscode.TreeView<TreeItemData>;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly followSelection: () => boolean) {
    this.contentsView = vscode.window.createTreeView(CONTENTS_VIEW, { treeDataProvider: this.contentsProvider, showCollapseAll: true });
    this.callsView = vscode.window.createTreeView(CALLS_VIEW, { treeDataProvider: this.callsProvider, showCollapseAll: true });
    void vscode.commands.executeCommand('setContext', CALLS_MODE_KEY, this.callsMode);
    this.disposables.push(
      this.contentsView,
      this.callsView,
      this.decorations,
      vscode.window.registerFileDecorationProvider(this.decorations),
      vscode.commands.registerCommand(TREE_OPEN_COMMAND, (target: RevealTarget) => this.open(target)),
      vscode.commands.registerCommand(COLLAPSE_ALL_COMMAND, () => this.collapseAll()),
      vscode.commands.registerCommand(REVEAL_IN_TREE_COMMAND, () => this.revealSelection()),
      vscode.commands.registerCommand(SHOW_CALLED_BY_COMMAND, () => this.setCallsMode('calledBy')),
      vscode.commands.registerCommand(SHOW_CALLS_COMMAND, () => this.setCallsMode('calls')),
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  /** A Lanescope editor opened. */
  attach(panel: vscode.WebviewPanel, session: ViewerSession, fileName: string): vscode.Disposable {
    const viewer: Viewer = { panel, session, fileName };
    this.viewers.set(panel, viewer);
    if (panel.active || !this.shown) this.show(viewer);
    const state = panel.onDidChangeViewState(() => {
      if (panel.active && this.shown !== viewer) this.show(viewer);
    });
    return new vscode.Disposable(() => {
      state.dispose();
      this.viewers.delete(panel);
      if (this.shown === viewer) this.show([...this.viewers.values()].find((v) => v.panel.active) ?? [...this.viewers.values()].pop());
    });
  }

  /** A viewer drew a diagram: the trees show its package (again, when it changed). */
  rendered(panel: vscode.WebviewPanel, state: RenderedState): void {
    const viewer = this.viewers.get(panel);
    if (!viewer) return;
    const before = viewer.state;
    viewer.state = state;
    if (this.shown !== viewer) return;
    const samePackage = before?.pkg === state.pkg;
    if (samePackage && sameChanges(before, state)) return;
    this.rebuild(!samePackage);
  }

  /** The selection changed in a viewer: the Contents tree follows it, when it is shown and the setting is on. */
  selectionChanged(panel: vscode.WebviewPanel, selection: ViewerSelection): void {
    if (this.shown?.panel !== panel || !this.followSelection() || !this.contentsView.visible) return;
    void this.reveal(selection, false);
  }

  /** The Contents tree for the shown viewer; undefined while there is none, or nothing is drawn yet. */
  contentsTree(): ContentsTree | undefined {
    const viewer = this.shown;
    if (!viewer?.state) return undefined;
    this.contents ??= new ContentsTree({ fileName: viewer.fileName, pkg: viewer.state.pkg, ...(viewer.state.changes ? { changes: viewer.state.changes } : {}) });
    return this.contents;
  }

  /** The Calls tree for the shown viewer; its call graph is built on first use. */
  async callsTree(): Promise<CallsTree | undefined> {
    const viewer = this.shown;
    const pkg = viewer?.state?.pkg;
    if (!pkg) return undefined;
    if (this.calls?.mode === this.callsMode && this.callsPackage === pkg) return this.calls;
    let graph = this.graphs.get(pkg);
    if (!graph) {
      graph = buildCallGraph(pkg, undefined, { toolkits: true });
      this.graphs.set(pkg, graph);
    }
    const built = await graph;
    // Another file or mode meanwhile: the newer call builds its own.
    if (this.shown?.state?.pkg !== pkg) return undefined;
    if (this.calls?.mode !== this.callsMode || this.callsPackage !== pkg) {
      this.calls = new CallsTree({ graph: built, mode: this.callsMode, ...(pkg.calleeDiagrams ? { source: pkg.calleeDiagrams } : {}) });
      this.callsPackage = pkg;
    }
    return this.calls;
  }

  /** What the trees say while they have no items: undefined shows the welcome text. */
  message(): string | undefined {
    if (!this.shown) return undefined;
    return this.shown.state ? undefined : 'Loading…';
  }

  decorate(item: TreeItemData): vscode.Uri | undefined {
    return this.decorations.uriFor(item);
  }

  private show(viewer: Viewer | undefined): void {
    this.shown = viewer;
    this.rebuild(true);
  }

  private rebuild(packageChanged: boolean): void {
    this.contents = undefined;
    if (packageChanged) {
      this.calls = undefined;
      this.callsPackage = undefined;
    }
    const message = this.message();
    this.contentsView.message = message;
    this.callsView.message = message;
    this.decorations.clear();
    this.contentsProvider.refresh();
    if (packageChanged) this.callsProvider.refresh();
  }

  private open(target: RevealTarget): void {
    const viewer = this.shown;
    if (!viewer) return;
    // The editor may be behind another tab: bring it up, keep the focus in the tree.
    if (!viewer.panel.visible) viewer.panel.reveal(viewer.panel.viewColumn, true);
    viewer.session.reveal(target);
  }

  /** Lanescope: Reveal in Explorer Tree: the editor's selection in the Contents tree, which gets the focus. */
  private async revealSelection(): Promise<void> {
    const viewer = this.shown;
    const selection = viewer?.session.currentSelection;
    if (!viewer || !selection) {
      void vscode.window.showInformationMessage('Open a diagram in Lanescope to reveal its selection.');
      return;
    }
    await vscode.commands.executeCommand(`${CONTENTS_VIEW}.focus`);
    await this.reveal(selection, true);
  }

  private async reveal(selection: ViewerSelection, focus: boolean): Promise<void> {
    const tree = this.contentsTree();
    if (!tree) return;
    const item = await tree.find(selection.path, selection.nodeId);
    // The tree was rebuilt meanwhile: the item is of an older package.
    if (!item || tree !== this.contents) return;
    try {
      await this.contentsView.reveal(item, { select: true, focus, expand: false });
    } catch {
      // The view went away or the item is no longer there: nothing to show.
    }
  }

  private async collapseAll(): Promise<void> {
    for (const view of [CONTENTS_VIEW, CALLS_VIEW]) {
      try {
        await vscode.commands.executeCommand(`workbench.actions.treeView.${view}.collapseAll`);
      } catch {
        // The view has not been shown yet: nothing is open in it.
      }
    }
  }

  private setCallsMode(mode: CallsMode): void {
    if (this.callsMode === mode) return;
    this.callsMode = mode;
    void vscode.commands.executeCommand('setContext', CALLS_MODE_KEY, mode);
    this.callsView.title = mode === 'calls' ? 'Lanescope Calls' : 'Lanescope Called By';
    this.callsProvider.refresh();
  }
}

function sameChanges(a: RenderedState | undefined, b: RenderedState): boolean {
  const x = a?.changes;
  const y = b.changes;
  if (!x || !y) return x === y;
  if (x.processId !== y.processId) return false;
  const keys = Object.keys(x.marks);
  return keys.length === Object.keys(y.marks).length && keys.every((k) => x.marks[k] === y.marks[k]);
}

function treeItem(trees: ExplorerTrees, data: TreeItemData): vscode.TreeItem {
  const state = !data.expandable
    ? vscode.TreeItemCollapsibleState.None
    : data.expanded
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.Collapsed;
  const item = new vscode.TreeItem(data.label, state);
  item.id = data.id;
  if (data.description !== undefined) item.description = data.description;
  if (data.tooltip !== undefined) item.tooltip = data.tooltip;
  item.iconPath = new vscode.ThemeIcon(ICONS[data.icon]);
  const uri = trees.decorate(data);
  if (uri) item.resourceUri = uri;
  if (data.target) item.command = { command: TREE_OPEN_COMMAND, title: 'Show in Editor', arguments: [data.target] };
  return item;
}

class ContentsProvider implements vscode.TreeDataProvider<TreeItemData> {
  private readonly changed = new vscode.EventEmitter<TreeItemData | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly trees: ExplorerTrees) {}

  refresh(): void {
    this.changed.fire(undefined);
  }

  getTreeItem(element: TreeItemData): vscode.TreeItem {
    return treeItem(this.trees, element);
  }

  async getChildren(element?: TreeItemData): Promise<TreeItemData[]> {
    const tree = this.trees.contentsTree();
    if (!tree) return [];
    return element ? tree.children(element) : tree.roots();
  }

  getParent(element: TreeItemData): TreeItemData | undefined {
    return this.trees.contentsTree()?.parent(element);
  }
}

class CallsProvider implements vscode.TreeDataProvider<TreeItemData> {
  private readonly changed = new vscode.EventEmitter<TreeItemData | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly trees: ExplorerTrees) {}

  refresh(): void {
    this.changed.fire(undefined);
  }

  getTreeItem(element: TreeItemData): vscode.TreeItem {
    return treeItem(this.trees, element);
  }

  async getChildren(element?: TreeItemData): Promise<TreeItemData[]> {
    const tree = await this.trees.callsTree();
    if (!tree) return [];
    return element ? tree.children(element) : tree.roots();
  }
}

/**
 * Colours and badges the items the comparison marks ("A" added, "M"
 * changed), as the Source Control view does for files. An item carries a
 * lanescope-tree URI of its id; nothing is shown while no item is marked.
 */
class ChangeDecorations implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<undefined>();
  readonly onDidChangeFileDecorations = this.changed.event;

  uriFor(item: TreeItemData): vscode.Uri | undefined {
    if (!item.change) return undefined;
    return vscode.Uri.from({ scheme: DECORATION_SCHEME, path: `/${encodeURIComponent(item.id)}`, query: item.change });
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== DECORATION_SCHEME) return undefined;
    const d = changeDecoration(uri.query === 'added' ? 'added' : uri.query === 'changed' ? 'changed' : undefined);
    return d ? new vscode.FileDecoration(d.badge, d.tooltip, new vscode.ThemeColor(d.color)) : undefined;
  }

  /** The marks changed: every decoration is asked for again. */
  clear(): void {
    this.changed.fire(undefined);
  }

  dispose(): void {
    this.changed.dispose();
  }
}
