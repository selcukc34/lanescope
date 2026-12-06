// The diagrams of the selected object: bpmn-js's NavigatedViewer for the head
// and one for the base, shown one at a time ("Head", "Base") or side by side
// with their zoom and scroll kept together. Each import marks the elements
// the level names (ls-diff-added, -changed, -removed, -inside). A click
// selects an element; a double click opens a sub-process or the object a
// call calls (onOpen).

import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import type { DiagramLevel, DiagramSide, Mark } from '../types';
import { h } from './dom';

type ModuleDeclaration = NonNullable<NonNullable<ConstructorParameters<typeof NavigatedViewer>[0]>['additionalModules']>[number];

/**
 * bpmn-js's drill-down puts an arrow on collapsed sub-processes that switches
 * the canvas to an empty plane of its own; the report opens a sub-process's
 * level instead (as Lanescope does, packages/lanescope/webview/drilldown.ts).
 */
const NO_BPMN_DRILLDOWN: ModuleDeclaration = {
  drilldownOverlayBehavior: ['value', {}],
  drilldownBreadcrumbs: ['value', {}],
};

interface DiagramElement {
  id: string;
  type: string;
  labelTarget?: DiagramElement;
  businessObject?: { name?: string };
}

interface Viewbox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Canvas {
  zoom(level: 'fit-viewport'): number;
  viewbox(box?: Viewbox): Viewbox;
  addMarker(element: DiagramElement | string, marker: string): void;
  removeMarker(element: DiagramElement | string, marker: string): void;
  scrollToElement(element: DiagramElement, padding?: number): void;
  resized(): void;
}

interface EventBus {
  on(event: string, callback: (e: { element?: DiagramElement; viewbox?: Viewbox }) => void): void;
}

const MARKERS: Readonly<Record<Mark, string>> = {
  added: 'ls-diff-added',
  changed: 'ls-diff-changed',
  removed: 'ls-diff-removed',
  inside: 'ls-diff-inside',
};

export interface PaneEvents {
  /** An element was clicked (undefined: the pool or empty canvas). */
  select(side: DiagramSide, diagramId: string | undefined): void;
  /** An element was double-clicked. */
  open(side: DiagramSide, diagramId: string): void;
}

class SideViewer {
  readonly box: HTMLElement;
  readonly host: HTMLElement;
  private viewer: NavigatedViewer | undefined;
  level: DiagramLevel | undefined;
  private selected: string | undefined;
  private generation = 0;

  constructor(
    readonly side: DiagramSide,
    private readonly events: PaneEvents,
    private readonly onViewbox: (side: DiagramSide, box: Viewbox) => void,
  ) {
    this.host = h('div', { class: 'canvas', 'data-side': side });
    this.box = h('div', { class: 'canvas-box', hidden: true }, h('div', { class: 'canvas-label' }, side === 'head' ? 'Head' : 'Base'), this.host);
  }

  private create(): NavigatedViewer {
    const style = getComputedStyle(document.documentElement);
    const color = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    const v = new NavigatedViewer({
      container: this.host,
      keyboard: { bind: false },
      additionalModules: [NO_BPMN_DRILLDOWN],
      bpmnRenderer: {
        defaultFillColor: color('--canvas-bg', '#ffffff'),
        defaultStrokeColor: color('--canvas-fg', '#000000'),
        defaultLabelColor: color('--canvas-fg', '#000000'),
      },
    });
    const bus = v.get<EventBus>('eventBus');
    const target = (e: { element?: DiagramElement }) => {
      const el = e.element?.labelTarget ?? e.element;
      return el && el.type !== 'bpmn:Participant' && el.type !== 'bpmn:Process' ? el.id : undefined;
    };
    bus.on('element.click', (e) => this.events.select(this.side, target(e)));
    bus.on('element.dblclick', (e) => {
      const id = target(e);
      if (id !== undefined) this.events.open(this.side, id);
    });
    bus.on('canvas.viewbox.changed', (e) => {
      if (e.viewbox) this.onViewbox(this.side, e.viewbox);
    });
    return v;
  }

  /** Draws a level (when it is another one) and marks its elements. */
  async show(level: DiagramLevel, xml: string): Promise<string[]> {
    if (this.level === level) return [];
    const generation = ++this.generation;
    this.viewer ??= this.create();
    const result = await this.viewer.importXML(xml);
    if (generation !== this.generation) return [];
    this.level = level;
    this.selected = undefined;
    const canvas = this.canvas();
    canvas.resized();
    canvas.zoom('fit-viewport');
    for (const [id, el] of Object.entries(level.elements)) if (el.mark) canvas.addMarker(id, MARKERS[el.mark]);
    return ((result.warnings ?? []) as unknown[]).map((w) => String((w as { message?: unknown })?.message ?? w));
  }

  canvas(): Canvas {
    return this.viewer!.get<Canvas>('canvas');
  }

  /** Selects an element (and scrolls it into view); undefined clears the selection. */
  select(diagramId: string | undefined, reveal: boolean): void {
    if (!this.viewer || !this.level) return;
    const registry = this.viewer.get<{ get(id: string): DiagramElement | undefined }>('elementRegistry');
    const canvas = this.canvas();
    if (this.selected !== undefined && registry.get(this.selected)) canvas.removeMarker(this.selected, 'ls-selected');
    this.selected = undefined;
    const el = diagramId !== undefined ? registry.get(diagramId) : undefined;
    if (!el) return;
    this.selected = diagramId;
    canvas.addMarker(el, 'ls-selected');
    if (reveal) canvas.scrollToElement(el, 80);
  }

  /** An element's name and BPMN type as drawn ("Call activity"). */
  info(diagramId: string): { name: string; type: string } {
    const el = this.viewer?.get<{ get(id: string): DiagramElement | undefined }>('elementRegistry').get(diagramId);
    const type = (el?.type ?? '').replace(/^bpmn:/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    return { name: el?.businessObject?.name ?? '', type: type ? type[0] + type.slice(1).toLowerCase() : 'Element' };
  }

  /** The number of drawn elements with each marker class. */
  markedCount(): number {
    return this.host.querySelectorAll('.ls-diff-added, .ls-diff-changed, .ls-diff-removed, .ls-diff-inside').length;
  }

  clear(): void {
    this.level = undefined;
    this.selected = undefined;
    this.generation++;
    this.viewer?.clear();
  }

  resized(): void {
    if (this.viewer && this.level) this.canvas().resized();
  }
}

export class DiagramPane {
  readonly element: HTMLElement;
  private readonly viewers: Record<DiagramSide, SideViewer>;
  private syncing = false;
  private mode: 'head' | 'base' | 'side' = 'head';

  constructor(events: PaneEvents) {
    const sync = (from: DiagramSide, box: Viewbox) => {
      if (this.mode !== 'side' || this.syncing) return;
      const other = this.viewers[from === 'head' ? 'base' : 'head'];
      if (!other.level) return;
      this.syncing = true;
      try {
        other.canvas().viewbox({ x: box.x, y: box.y, width: box.width, height: box.height });
      } finally {
        this.syncing = false;
      }
    };
    this.viewers = { base: new SideViewer('base', events, sync), head: new SideViewer('head', events, sync) };
    this.element = h('div', { class: 'diagrams' }, this.viewers.base.box, this.viewers.head.box);
    window.addEventListener('resize', () => {
      this.viewers.base.resized();
      this.viewers.head.resized();
    });
  }

  /** Shows the levels given (one side, or both side by side). Resolves with bpmn-js's import warnings. */
  async show(levels: Partial<Record<DiagramSide, { level: DiagramLevel; xml: string }>>): Promise<string[]> {
    const sides = (['base', 'head'] as const).filter((s) => levels[s] !== undefined);
    this.mode = sides.length === 2 ? 'side' : (sides[0] ?? 'head');
    this.element.classList.toggle('side', sides.length === 2);
    const warnings: string[] = [];
    for (const side of ['base', 'head'] as const) {
      const shown = levels[side];
      const viewer = this.viewers[side];
      viewer.box.hidden = !shown;
      if (!shown) viewer.clear();
    }
    for (const side of sides) warnings.push(...(await this.viewers[side].show(levels[side]!.level, levels[side]!.xml)));
    for (const side of sides) this.viewers[side].resized();
    // Side by side: both start from the head's view (the same coordinates: BAW keeps its positions).
    if (sides.length === 2) {
      const box = this.viewers.head.canvas().viewbox();
      this.syncing = true;
      try {
        this.viewers.base.canvas().viewbox({ x: box.x, y: box.y, width: box.width, height: box.height });
      } finally {
        this.syncing = false;
      }
    }
    return warnings;
  }

  select(side: DiagramSide, diagramId: string | undefined, reveal = false): void {
    this.viewers[side].select(diagramId, reveal);
    // The same element on the other side, side by side, is shown selected too.
    const other = this.viewers[side === 'head' ? 'base' : 'head'];
    if (this.mode === 'side' && other.level) other.select(undefined, false);
  }

  selectOther(side: DiagramSide, diagramId: string | undefined): void {
    this.viewers[side].select(diagramId, false);
  }

  info(side: DiagramSide, diagramId: string): { name: string; type: string } {
    return this.viewers[side].info(diagramId);
  }

  markedCount(side: DiagramSide): number {
    return this.viewers[side].markedCount();
  }
}
