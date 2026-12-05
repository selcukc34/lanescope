// The Explorer tab: lanescope-core's Explorer trees, as Lanescope has them:
// Contents (the file, its processes with their elements, its services, its
// business objects and "Toolkits") and Calls (who calls whom; "Called by"
// turns it around). Items are made by the worker when their parent opens;
// the depth limit and cycle marks are core's. A click (or Enter) on an item
// opens its Details; an item that only groups opens and closes. Nothing
// here goes to Process Designer.
//
// A WAI-ARIA tree: role tree / treeitem / group, aria-expanded, aria-level,
// one item in the tab order (./treeKeys has the keys).

import type { TreeName, TreeNode } from '../protocol';
import { h, replace } from './dom';
import { icon } from './keywordResults';
import { treeKey, type VisibleItem } from './treeKeys';

export interface ExplorerEvents {
  roots(tree: TreeName): Promise<TreeNode[]>;
  children(tree: TreeName, id: string): Promise<TreeNode[]>;
  details(node: TreeNode): void;
}

const MODES: Array<[TreeName, string]> = [
  ['contents', 'Contents'],
  ['calls', 'Calls'],
  ['calledBy', 'Called by'],
];

interface Item {
  node: TreeNode;
  li: HTMLLIElement;
  row: HTMLElement;
  parent?: string;
  level: number;
  expanded: boolean;
  /** The children's list, once made. */
  group?: HTMLUListElement;
  loading?: Promise<void>;
}

class Tree {
  readonly element: HTMLUListElement;
  readonly items = new Map<string, Item>();
  private focused: string | undefined;
  loaded: Promise<void> | undefined;

  constructor(
    readonly name: TreeName,
    label: string,
    private readonly events: ExplorerEvents,
  ) {
    this.element = h('ul', { class: 'tree', role: 'tree', 'aria-label': label });
    this.element.addEventListener('keydown', (e) => this.onKey(e));
  }

  /** The roots, and the items open at first below them. */
  load(): Promise<void> {
    this.loaded ??= (async () => {
      const roots = await this.events.roots(this.name);
      this.element.append(...roots.map((n, i) => this.make(n, undefined, 1, i, roots.length)));
      if (roots[0]) this.setFocus(roots[0].id, false);
      for (const n of roots) if (n.expanded) await this.expand(n.id);
    })();
    return this.loaded;
  }

  focus(): void {
    const id = this.focused ?? this.visible()[0]?.id;
    if (id !== undefined) this.items.get(id)?.li.focus();
  }

  private make(node: TreeNode, parent: string | undefined, level: number, index: number, count: number): HTMLLIElement {
    const twisty = h('span', { class: 'twisty', 'aria-hidden': 'true' });
    const row = h(
      'div',
      { class: `tree-row${node.ref ? ' has-details' : ''}`, title: node.tooltip ?? node.label },
      twisty,
      icon(node.icon),
      h('span', { class: 'tree-label' }, node.label),
      node.description !== undefined ? h('span', { class: 'tree-description muted' }, node.description) : null,
    );
    row.style.paddingLeft = `${(level - 1) * 14 + 2}px`;
    const li = h('li', { role: 'treeitem', 'aria-level': level, 'aria-setsize': count, 'aria-posinset': index + 1, 'aria-selected': 'false', tabindex: -1, 'data-id': node.id }, row);
    if (node.expandable) li.setAttribute('aria-expanded', 'false');
    const item: Item = { node, li, row, level, expanded: false, ...(parent !== undefined ? { parent } : {}) };
    this.items.set(node.id, item);
    twisty.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setFocus(node.id, true);
      void this.toggle(node.id);
    });
    row.addEventListener('click', () => {
      this.setFocus(node.id, true);
      this.activate(node.id);
    });
    return li;
  }

  private activate(id: string): void {
    const item = this.items.get(id);
    if (!item) return;
    this.select(id);
    if (item.node.ref) this.events.details(item.node);
    else if (item.node.expandable) void this.toggle(id);
  }

  private select(id: string): void {
    for (const it of this.items.values()) it.li.setAttribute('aria-selected', String(it.node.id === id));
  }

  private toggle(id: string): Promise<void> {
    const item = this.items.get(id);
    if (!item?.node.expandable) return Promise.resolve();
    return item.expanded ? Promise.resolve(this.collapse(id)) : this.expand(id);
  }

  async expand(id: string): Promise<void> {
    const item = this.items.get(id);
    if (!item?.node.expandable || item.expanded) return;
    item.expanded = true;
    item.li.setAttribute('aria-expanded', 'true');
    if (!item.group) {
      item.loading ??= (async () => {
        const group = h('ul', { role: 'group' });
        item.li.setAttribute('aria-busy', 'true');
        try {
          const nodes = await this.events.children(this.name, id);
          group.append(...nodes.map((n, i) => this.make(n, id, item.level + 1, i, nodes.length)));
          if (nodes.length === 0) group.append(h('li', { class: 'tree-empty muted', role: 'none' }, 'Nothing here.'));
        } catch (err) {
          group.append(h('li', { class: 'tree-empty error-text', role: 'none' }, err instanceof Error ? err.message : String(err)));
        } finally {
          item.li.removeAttribute('aria-busy');
        }
        item.group = group;
        item.li.append(group);
        group.hidden = !item.expanded;
        for (const n of [...this.items.values()].filter((x) => x.parent === id && x.node.expanded)) await this.expand(n.node.id);
      })();
      await item.loading;
      return;
    }
    item.group.hidden = false;
  }

  private collapse(id: string): void {
    const item = this.items.get(id);
    if (!item?.expanded) return;
    item.expanded = false;
    item.li.setAttribute('aria-expanded', 'false');
    if (item.group) item.group.hidden = true;
  }

  private setFocus(id: string, move: boolean): void {
    const prev = this.focused !== undefined ? this.items.get(this.focused) : undefined;
    if (prev) prev.li.tabIndex = -1;
    const item = this.items.get(id);
    if (!item) return;
    item.li.tabIndex = 0;
    this.focused = id;
    if (move) item.li.focus({ preventScroll: false });
  }

  /** The items in view, in order (inside open items only). */
  private visible(): VisibleItem[] {
    const out: VisibleItem[] = [];
    const walk = (list: Element) => {
      for (const li of list.children) {
        const item = this.items.get((li as HTMLElement).dataset.id ?? '');
        if (!item) continue;
        out.push({ id: item.node.id, expandable: item.node.expandable, expanded: item.expanded, ...(item.parent !== undefined ? { parent: item.parent } : {}) });
        if (item.expanded && item.group) walk(item.group);
      }
    };
    walk(this.element);
    return out;
  }

  private onKey(e: KeyboardEvent): void {
    const li = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]');
    const current = li?.dataset.id;
    if (current === undefined) return;
    const action = treeKey(e.key, this.visible(), current);
    if (action.kind === 'none') return;
    e.preventDefault();
    e.stopPropagation();
    if (action.kind === 'focus') this.setFocus(action.id, true);
    else if (action.kind === 'expand') void this.expand(action.id);
    else if (action.kind === 'collapse') this.collapse(action.id);
    else this.activate(action.id);
  }
}

export class ExplorerView {
  readonly element: HTMLElement;
  private readonly host = h('div', { class: 'tree-host' });
  private readonly buttons = new Map<TreeName, HTMLButtonElement>();
  private trees = new Map<TreeName, Tree>();
  private mode: TreeName = 'contents';
  private unavailable: string | undefined;

  constructor(private readonly events: ExplorerEvents) {
    const bar = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Tree' });
    for (const [name, label] of MODES) {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(name === this.mode), class: 'segment' }, label);
      b.addEventListener('click', () => void this.setMode(name));
      this.buttons.set(name, b);
      bar.append(b);
    }
    this.element = h('section', { class: 'explorer', 'aria-label': 'Explorer' }, bar, this.host);
  }

  get currentMode(): TreeName {
    return this.mode;
  }

  /** A new file: the trees are made again when shown. */
  reset(unavailable?: string): void {
    this.trees = new Map();
    this.unavailable = unavailable;
    replace(this.host);
  }

  /** Shows the tree of the current mode (made on first show). */
  async show(): Promise<void> {
    if (this.unavailable !== undefined) {
      replace(this.host, h('p', { class: 'muted empty' }, `The Explorer is not available for this file: ${this.unavailable}`));
      return;
    }
    let tree = this.trees.get(this.mode);
    if (!tree) {
      tree = new Tree(this.mode, MODES.find(([n]) => n === this.mode)![1], this.events);
      this.trees.set(this.mode, tree);
    }
    replace(this.host, tree.element);
    try {
      await tree.load();
    } catch (err) {
      replace(this.host, h('p', { class: 'error-text' }, err instanceof Error ? err.message : String(err)));
    }
  }

  focus(): void {
    this.trees.get(this.mode)?.focus();
  }

  async setMode(mode: TreeName): Promise<void> {
    this.mode = mode;
    for (const [name, b] of this.buttons) b.setAttribute('aria-checked', String(name === mode));
    await this.show();
    this.focus();
  }
}
