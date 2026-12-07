// twx-diff-report/ui: the report page, on any host that gives it the data
// (ReportHost): the HTML file (./standalone, the data in the page and the
// selection in the URL hash) or, later, the browser extension's diff tab.
//
// Layout: the header (app, snapshots, generator, summary table, toolkits),
// the object list on the left (grouped by kind, filtered by status, kind and
// text; objects BAW regenerated and layout-only ones hidden unless asked
// for), the selected object in the middle (its diagrams with Head, Base or
// Side by side, a breadcrumb of the levels and objects opened; then its
// tables and code diffs), and the selected element on the right.

import { formatDeepLink, type DeepLink, type DiagramView } from '../deepLink';
// For hosts that keep the selection in a URL (the HTML file, the browser extension's report page) without the root entry's builder.
export { formatDeepLink, parseDeepLink, type DeepLink } from '../deepLink';
import { GROUP_LABELS, OBJECT_GROUPS, type DiagramLevel, type DiagramSide, type ObjectGroup, type ReportData, type ReportObject } from '../types';
import type { CodeMode } from './codeView';
import { nodePanel, objectSections, type DetailActions } from './details';
import { DiagramPane } from './diagramPane';
import { append, badge, button, h, replace } from './dom';

/** What the page needs from where it runs. */
export interface ReportHost {
  readonly data: ReportData;
  /** The selection to open with (the URL hash of the HTML file). */
  initialLink(): DeepLink;
  /** Calls `listener` when the selection is changed from outside (the hash edited). */
  onLinkChange(listener: (link: DeepLink) => void): void;
  /** The page's selection changed (the HTML file writes it into the hash). */
  linkChanged(link: DeepLink): void;
}

interface Stop {
  key: string;
  level: string;
}

const STATUS_FILTERS: Array<[string, string]> = [
  ['', 'All changes'],
  ['added', 'Added'],
  ['removed', 'Removed'],
  ['changed', 'Changed'],
  ['renamed', 'Renamed'],
];

/** Mounts the report into `root` (its children are replaced). */
export function mountReport(root: HTMLElement, host: ReportHost): void {
  const data = host.data;
  const byKey = new Map(data.objects.map((o) => [o.key, o]));
  const keyById = new Map<string, string>();
  for (const o of data.objects) {
    if (!o.diff || o.toolkit !== undefined) continue;
    keyById.set(o.diff.id, o.key);
    if (o.diff.baseId !== undefined && !keyById.has(o.diff.baseId)) keyById.set(o.diff.baseId, o.key);
  }

  // --- State ------------------------------------------------------------------
  let current: ReportObject | undefined;
  let view: DiagramView = 'head';
  /** The objects and levels opened, the shown one last (the breadcrumb). */
  let trail: Stop[] = [];
  let selected: { side: DiagramSide; diagramId: string } | undefined;
  let codeMode: CodeMode = 'unified';
  let lastHash = '';
  const filters = { text: '', status: '', group: '', regenerated: false, layoutOnly: false };

  // --- Layout -----------------------------------------------------------------
  const header = h('header');
  const list = h('ul', { class: 'object-list', 'aria-label': 'Objects' });
  const nav = h('nav', { 'aria-label': 'Changed objects' });
  const main = h('main', { tabindex: '-1' });
  const panel = h('aside', { 'aria-label': 'Selected element', 'aria-live': 'polite' });
  const pane = new DiagramPane({
    select: (side, diagramId) => selectElement(side, diagramId, false),
    open: (side, diagramId) => openElement(side, diagramId),
  });
  replace(root, h('div', { class: 'report' }, header, nav, main, panel));

  renderHeader();
  renderFilters();
  renderList();

  // --- Header -----------------------------------------------------------------
  function renderHeader(): void {
    const app = data.app;
    const g = data.generator;
    const side = (label: string, x: ReportData['app']['base']) =>
      x ? h('span', {}, `${label}: `, h('strong', {}, x.snapshot ?? x.fileName), x.branch ? ` (branch ${x.branch})` : '', x.buildVersion ? `, BAW ${x.buildVersion}` : '') : null;
    // twx-diff's summary table turned on its side: one column per category, so the header stays short.
    const cells = (key: 'added' | 'removed' | 'changed') => data.summary.rows.map((r) => h('td', { class: 'n' }, String(r[key])));
    const counts = h(
      'table',
      { class: 'counts', 'aria-label': 'Summary' },
      h('thead', {}, h('tr', {}, h('th', {}), ...data.summary.rows.map((r) => h('th', { class: 'n', scope: 'col' }, r.label)))),
      h('tbody', {}, ...(['added', 'removed', 'changed'] as const).map((k) => h('tr', {}, h('th', { scope: 'row' }, k[0].toUpperCase() + k.slice(1)), ...cells(k)))),
    );
    const o = data.summary.objects;
    const objects = `Objects: ${o.added} added, ${o.removed} removed, ${o.changed + o.renamed} changed, ${o.unchanged} unchanged` +
      (o.layoutOnly + o.layoutOnlyElements > 0 ? `; layout only: ${o.layoutOnly} object(s), ${o.layoutOnlyElements} element(s)` : '') +
      (o.regenerated > 0 ? `; regenerated by BAW, no visible change: ${o.regenerated} object(s)` : '') +
      '.';
    const toolkits = data.summary.toolkits.map((t) =>
      h('li', {}, badge(t.status), ' ', t.text, t.direct ? '' : ' (packed only)', t.changedInside !== undefined ? `; ${t.changedInside} object(s) changed inside` : ''),
    );
    const status = app.status === 'added' ? 'New app' : app.status === 'removed' ? 'App removed' : app.status === 'unchanged' ? 'No changes' : '';
    append(
      header,
      h('h1', { class: 'title' }, `${app.name}${app.shortName ? ` (${app.shortName})` : ''}${app.isToolkit ? ' (toolkit)' : ''}`, app.snapshots ? h('span', { class: 'muted' }, `  ${app.snapshots}`) : null),
      h(
        'p',
        { class: 'meta' },
        status ? h('strong', {}, status) : null,
        side('Base', app.base),
        side('Head', app.head),
        h('span', {}, `Generated ${g.generatedAt.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC')} by twx-diff-report ${g.version} (twx-diff ${g.twxDiffVersion})`),
      ),
      h(
        'div',
        { class: 'header-body' },
        counts,
        h(
          'div',
          { class: 'header-notes' },
          h('p', {}, objects),
          h('p', { class: 'muted small' }, data.summary.countsNote),
          toolkits.length > 0 ? h('details', { class: 'summary-details' }, h('summary', {}, `Toolkits changed (${toolkits.length})`), h('ul', {}, ...toolkits)) : null,
          data.summary.issues.length > 0
            ? h('details', { class: 'summary-details' }, h('summary', {}, `Reading issues (${data.summary.issues.length})`), h('ul', {}, ...data.summary.issues.map((i) => h('li', {}, `${i.side}: ${i.message}`))))
            : null,
        ),
      ),
      data.notes.length > 0 ? h('div', { class: 'notes', role: 'note' }, ...data.notes.map((n) => h('div', {}, n))) : null,
    );
  }

  // --- List -------------------------------------------------------------------
  function renderFilters(): void {
    const text = h('input', { type: 'search', placeholder: 'Filter by name', 'aria-label': 'Filter by name' });
    text.addEventListener('input', () => {
      filters.text = text.value.trim().toLowerCase();
      renderList();
    });
    const select = (label: string, options: Array<[string, string]>, set: (v: string) => void) => {
      const s = h('select', { 'aria-label': label }, ...options.map(([v, l]) => h('option', { value: v }, l)));
      s.addEventListener('change', () => {
        set(s.value);
        renderList();
      });
      return s;
    };
    const check = (label: string, set: (v: boolean) => void) => {
      const c = h('input', { type: 'checkbox' });
      c.addEventListener('change', () => {
        set(c.checked);
        renderList();
      });
      return h('label', {}, c, label);
    };
    nav.append(
      h(
        'div',
        { class: 'filters' },
        text,
        select('Status', STATUS_FILTERS, (v) => (filters.status = v)),
        select('Kind', [['', 'All kinds'], ...OBJECT_GROUPS.map((g): [string, string] => [g, GROUP_LABELS[g]])], (v) => (filters.group = v)),
        check(`Regenerated by BAW (${data.objects.filter((o) => o.hiddenBy === 'regenerated').length})`, (v) => (filters.regenerated = v)),
        check(`Layout only (${data.objects.filter((o) => o.hiddenBy === 'layoutOnly').length})`, (v) => (filters.layoutOnly = v)),
      ),
      list,
    );
    list.addEventListener('keydown', onListKey);
  }

  function visible(o: ReportObject): boolean {
    if (o.hiddenBy === 'regenerated' && !filters.regenerated && o !== current) return false;
    if (o.hiddenBy === 'layoutOnly' && !filters.layoutOnly && o !== current) return false;
    if (filters.status && o.status !== filters.status) return false;
    if (filters.group && o.group !== filters.group) return false;
    if (filters.text) {
      const hay = `${o.label} ${o.kindLabel} ${o.diff?.previousName ?? ''} ${o.diff?.id ?? ''} ${o.toolkit ?? ''}`.toLowerCase();
      if (!hay.includes(filters.text)) return false;
    }
    return true;
  }

  function renderList(): void {
    const groups = new Map<ObjectGroup, ReportObject[]>();
    for (const o of data.objects) if (visible(o)) groups.set(o.group, [...(groups.get(o.group) ?? []), o]);
    list.replaceChildren();
    for (const g of OBJECT_GROUPS) {
      const items = groups.get(g);
      if (!items) continue;
      list.append(h('li', { class: 'group-title', role: 'presentation' }, `${GROUP_LABELS[g]} (${items.length})`));
      for (const o of items) {
        const item = h(
          'button',
          { type: 'button', class: 'object-item', 'data-key': o.key, title: `${o.kindLabel}: ${o.label}`, 'aria-current': o === current ? 'true' : undefined, tabindex: o === current ? '0' : '-1' },
          h('span', { class: 'name' }, o.label),
          o.toolkit !== undefined ? h('span', { class: 'muted' }, o.toolkit) : null,
          badge(o.hiddenBy === 'regenerated' ? 'regenerated' : o.hiddenBy === 'layoutOnly' ? 'layout only' : o.status),
        );
        item.addEventListener('click', () => void selectObject(o.key, {}));
        list.append(h('li', {}, item));
      }
    }
    const items = listButtons();
    if (items.length === 0) list.append(h('li', { class: 'empty muted' }, data.objects.length === 0 ? 'Nothing changed.' : 'No object matches the filter.'));
    else if (!items.some((b) => b.tabIndex === 0)) items[0].tabIndex = 0;
  }

  function listButtons(): HTMLButtonElement[] {
    return [...list.querySelectorAll<HTMLButtonElement>('button.object-item')];
  }

  /** Arrow keys, Home and End move through the list; Enter and Space select (the buttons' own behaviour). */
  function onListKey(e: KeyboardEvent): void {
    const items = listButtons();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(items.length - 1, at + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, at - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0 || items.length === 0) return;
    e.preventDefault();
    for (const b of items) b.tabIndex = -1;
    items[next].tabIndex = 0;
    items[next].focus();
  }

  // --- Selection --------------------------------------------------------------
  const sidesOf = (o: ReportObject | undefined): DiagramSide[] => (['head', 'base'] as const).filter((s) => o?.diagrams?.[s] !== undefined);
  const levelOf = (o: ReportObject, side: DiagramSide, id: string): DiagramLevel | undefined => o.diagrams?.[side]?.levels.find((l) => l.id === id);
  const viewSides = (): DiagramSide[] => (view === 'side' ? ['base', 'head'] : [view]);
  const stop = () => trail[trail.length - 1];

  /** Selects an object: from the list (a new breadcrumb), or opened from another (added to it). */
  async function selectObject(key: string, opts: { view?: DiagramView; level?: string; push?: boolean; node?: string; nodeSide?: DiagramSide }): Promise<void> {
    const o = byKey.get(key);
    if (!o) {
      showMissing(key);
      return;
    }
    const sides = sidesOf(o);
    const previous = current;
    current = o;
    selected = undefined;
    const wanted = opts.view ?? (previous && previous !== o ? view : undefined) ?? 'head';
    view = wanted === 'side' && sides.length === 2 ? 'side' : wanted !== 'side' && sides.includes(wanted) ? wanted : (sides[0] ?? 'head');
    const level = opts.level ?? '';
    trail = opts.push ? [...trail, { key, level }] : [{ key, level }];
    renderList();
    await renderObject();
    if (opts.node !== undefined) revealTwx(opts.node, opts.nodeSide);
    else showObjectPanel();
    writeLink();
  }

  function showMissing(key: string): void {
    current = undefined;
    trail = [];
    replace(main, h('div', { class: 'sections' }, h('p', {}, `"${key}" is not in this report: it did not change, or the report was cut to its size limit.`)));
    replace(panel);
    renderList();
  }

  /** Draws the selected object: title, view selector, breadcrumb, diagrams, sections. */
  async function renderObject(): Promise<void> {
    const o = current!;
    const sides = sidesOf(o);
    const title = h('div', { class: 'object-head' }, h('h2', {}, o.label, badge(o.hiddenBy === 'regenerated' ? 'regenerated' : o.hiddenBy === 'layoutOnly' ? 'layout only' : o.status), h('span', { class: 'muted' }, o.kindLabel + (o.toolkit !== undefined ? ` in ${o.toolkit}` : ''))));
    const body: Node[] = [title];
    if (o.diagrams) {
      const views: Array<[DiagramView, string, boolean]> = [
        ['head', 'Head', sides.includes('head')],
        ['base', 'Base', sides.includes('base')],
        ['side', 'Side by side', sides.length === 2],
      ];
      const selector = h('div', { class: 'views', role: 'group', 'aria-label': 'Diagram' });
      for (const [v, label, enabled] of views) {
        selector.append(
          button(label, () => void setView(v), { 'aria-pressed': view === v ? 'true' : 'false', disabled: !enabled, 'data-view': v, title: enabled ? undefined : v === 'head' ? 'The object is not in the head' : v === 'base' ? 'The object is not in the base' : 'The object is in one export only' }),
        );
      }
      const legend = h('div', { class: 'legend', 'aria-hidden': 'true' }, h('span', { class: 'l-added' }, 'added'), h('span', { class: 'l-changed' }, 'changed'), h('span', { class: 'l-removed' }, 'removed'), h('span', { class: 'l-inside' }, 'changes inside'));
      body.push(h('div', { class: 'toolbar' }, selector, crumbs(), legend));
      const omitted = Object.entries(o.diagrams.omitted ?? {}).map(([side, why]) => h('p', { class: 'diagram-note muted' }, `${side === 'head' ? 'Head' : 'Base'}: ${why}`));
      body.push(...omitted);
      if (sides.length > 0) body.push(pane.element);
    }
    body.push(objectSections(o, detailActions()));
    replace(main, ...body);
    if (sides.length > 0) await showLevels();
  }

  /** The breadcrumb: each object and level opened; the last is shown. */
  function crumbs(): HTMLElement {
    const nav = h('nav', { class: 'crumbs', 'aria-label': 'Levels' });
    const entries: Array<{ label: string; to: () => void }> = [];
    trail.forEach((s, i) => {
      const o = byKey.get(s.key)!;
      const side = (view === 'side' ? 'head' : view) as DiagramSide;
      const chain: DiagramLevel[] = [];
      for (let l = levelOf(o, side, s.level) ?? levelOf(o, 'base', s.level); l && l.id !== ''; l = l.parent !== undefined ? (levelOf(o, side, l.parent) ?? levelOf(o, 'base', l.parent)) : undefined) chain.unshift(l);
      entries.push({ label: o.label, to: () => goTo(i, '') });
      for (const l of chain) entries.push({ label: l.name, to: () => goTo(i, l.id) });
    });
    entries.forEach((e, i) => {
      if (i > 0) nav.append(h('span', { class: 'muted', 'aria-hidden': 'true' }, '›'));
      nav.append(i === entries.length - 1 ? h('span', { class: 'current', 'aria-current': 'page' }, e.label) : button(e.label, e.to));
    });
    return nav;
  }

  /** Back to a stop of the breadcrumb, at one of its levels. */
  function goTo(index: number, level: string): void {
    const s = trail[index];
    trail = [...trail.slice(0, index), { key: s.key, level }];
    if (s.key !== current?.key) {
      const keep = trail;
      void selectObject(s.key, { level }).then(() => {
        trail = keep;
        void refreshToolbar();
      });
      return;
    }
    void refreshLevels();
  }

  async function refreshLevels(): Promise<void> {
    selected = undefined;
    await refreshToolbar();
    await showLevels();
    showObjectPanel();
    writeLink();
  }

  async function refreshToolbar(): Promise<void> {
    const toolbar = main.querySelector('.toolbar');
    const old = toolbar?.querySelector('.crumbs');
    if (old) old.replaceWith(crumbs());
    for (const b of main.querySelectorAll<HTMLButtonElement>('.views button')) b.setAttribute('aria-pressed', b.dataset.view === view ? 'true' : 'false');
  }

  async function showLevels(): Promise<void> {
    const o = current!;
    const id = stop()?.level ?? '';
    const shown: Partial<Record<DiagramSide, { level: DiagramLevel; xml: string }>> = {};
    for (const side of viewSides()) {
      const level = levelOf(o, side, id) ?? levelOf(o, side, '');
      if (level) shown[side] = { level, xml: data.diagrams[level.xml] ?? '' };
    }
    main.dataset.level = id;
    try {
      await pane.show(shown);
    } catch (err) {
      pane.element.after(h('p', { class: 'diagram-note' }, `The diagram cannot be drawn: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  async function setView(v: DiagramView): Promise<void> {
    if (!current || v === view) return;
    const keep = selected;
    view = v;
    await refreshToolbar();
    await showLevels();
    if (keep) {
      const twx = shownLevel(keep.side)?.elements[keep.diagramId]?.twxId;
      if (twx !== undefined) revealTwx(twx, keep.side);
    }
    writeLink();
  }

  const shownLevel = (side: DiagramSide): DiagramLevel | undefined => {
    const o = current;
    if (!o) return undefined;
    const id = stop()?.level ?? '';
    return levelOf(o, side, id) ?? levelOf(o, side, '');
  };

  /** An element was selected in a diagram (a click, or from a table): its panel, and the same element on the other side. */
  function selectElement(side: DiagramSide, diagramId: string | undefined, reveal: boolean): void {
    if (!current) return;
    if (diagramId === undefined) {
      selected = undefined;
      pane.select(side, undefined);
      showObjectPanel();
      writeLink();
      return;
    }
    selected = { side, diagramId };
    pane.select(side, diagramId, reveal);
    const element = shownLevel(side)?.elements[diagramId];
    if (view === 'side' && element) {
      const otherSide: DiagramSide = side === 'head' ? 'base' : 'head';
      const otherId = counterpart(element.twxId, side);
      const other = shownLevel(otherSide);
      const match = other && otherId !== undefined ? Object.entries(other.elements).find(([, e]) => e.twxId === otherId)?.[0] : undefined;
      if (match) pane.selectOther(otherSide, match);
    }
    replace(panel, nodePanel(current, side, element, pane.info(side, diagramId), detailActions()));
    writeLink();
  }

  /** The id an element has on the other side (a changed element may have another id in the base). */
  function counterpart(twxId: string, side: DiagramSide): string | undefined {
    const d = current?.diff;
    if (!d) return twxId;
    const e = d.elements.find((x) => (side === 'head' ? x.id === twxId : (x.baseId ?? x.id) === twxId));
    if (!e) return twxId;
    if (e.status === 'added' || e.status === 'removed') return undefined;
    return side === 'head' ? (e.baseId ?? e.id) : e.id;
  }

  /** A double click: opens a sub-process, or the object a call calls. */
  function openElement(side: DiagramSide, diagramId: string): void {
    const element = shownLevel(side)?.elements[diagramId];
    if (!element) return;
    if (element.opens !== undefined) openLevel(side, element.opens);
    else if (element.calls?.key !== undefined) void selectObject(element.calls.key, { push: true });
  }

  function openLevel(_side: DiagramSide, level: string): void {
    if (!current) return;
    trail = [...trail.slice(0, -1), { key: current.key, level }];
    void refreshLevels();
  }

  /** Shows an element by its id in the export: on its side (switching views if needed), at its level, selected and scrolled to. */
  function revealTwx(twxId: string, preferred?: DiagramSide): void {
    const o = current;
    if (!o?.diagrams) return;
    const order: DiagramSide[] = preferred ? [preferred, preferred === 'head' ? 'base' : 'head'] : view === 'base' ? ['base', 'head'] : ['head', 'base'];
    for (const side of order) {
      for (const level of o.diagrams[side]?.levels ?? []) {
        const hit = Object.entries(level.elements).find(([, e]) => e.twxId === twxId);
        if (!hit) continue;
        void (async () => {
          const needView = view === 'side' || view === side ? view : side;
          const levelChanged = (stop()?.level ?? '') !== level.id;
          if (levelChanged) trail = [...trail.slice(0, -1), { key: o.key, level: level.id }];
          if (needView !== view) {
            view = needView;
            await refreshToolbar();
            await showLevels();
          } else if (levelChanged) {
            await refreshToolbar();
            await showLevels();
          }
          selectElement(side, hit[0], true);
          pane.element.scrollIntoView({ block: 'nearest' });
        })();
        return;
      }
    }
  }

  function showObjectPanel(): void {
    if (!current) return;
    const o = current;
    const level = stop()?.level ?? '';
    const lvl = shownLevel(view === 'base' ? 'base' : 'head') ?? shownLevel('base');
    replace(
      panel,
      h('h2', { class: 'panel-title' }, level ? (lvl?.name ?? o.label) : o.label),
      h('p', { class: 'muted' }, level ? (lvl?.kind ?? '') : o.kindLabel),
      o.diagrams && sidesOf(o).length > 0 ? h('p', { class: 'muted' }, 'Click an element of the diagram to see its changes; double-click a sub-process or a call to open it.') : null,
    );
  }

  function detailActions(): DetailActions {
    return {
      reveal: (twxId, side) => revealTwx(twxId, side),
      open: (key) => void selectObject(key, { push: true }),
      openLevel: (side, level) => openLevel(side, level),
      has: (key) => byKey.has(key),
      keyOf: (id) => keyById.get(id),
      codeMode,
      setCodeMode: (mode) => {
        codeMode = mode;
        if (current) void renderObject().then(() => (selected ? selectElement(selected.side, selected.diagramId, false) : showObjectPanel()));
      },
      drawn: (twxId, side) => (current?.diagrams?.[side]?.levels ?? []).some((l) => Object.values(l.elements).some((e) => e.twxId === twxId)),
    };
  }

  // --- Deep links ---------------------------------------------------------------
  function link(): DeepLink {
    if (!current) return {};
    const twx = selected ? shownLevel(selected.side)?.elements[selected.diagramId]?.twxId : undefined;
    const level = stop()?.level ?? '';
    const sides = sidesOf(current);
    return {
      object: current.key,
      ...(twx !== undefined ? { node: twx } : {}),
      ...(sides.length > 0 && view !== (sides[0] ?? 'head') ? { view } : {}),
      ...(level && twx === undefined ? { level } : {}),
    };
  }

  function writeLink(): void {
    const l = link();
    lastHash = formatDeepLink(l);
    host.linkChanged(l);
  }

  async function applyLink(l: DeepLink): Promise<void> {
    // The hash the page wrote itself: nothing to do.
    if (current && formatDeepLink(l) === lastHash) return;
    if (l.object === undefined) {
      const first = data.objects.find((o) => o.hiddenBy === undefined);
      if (first) await selectObject(first.key, {});
      return;
    }
    await selectObject(l.object, { ...(l.view ? { view: l.view } : {}), ...(l.level ? { level: l.level } : {}), ...(l.node !== undefined ? { node: l.node } : {}) });
  }

  host.onLinkChange((l) => void applyLink(l));
  void applyLink(host.initialLink());
}
