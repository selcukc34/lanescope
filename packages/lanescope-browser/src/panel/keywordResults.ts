// The results of a keyword search, as Lanescope's Search tab groups them:
// one group per object (its kind and name, a toolkit badge, the match
// count, what calls it, a Callers list), then its elements (where they are
// and their name) with one row per match (the field as a pill, the text
// around the match marked). Every row opens Details; nothing is drawn.

import type { SearchCaller, SearchHit, SearchResult, SearchResultGroup, SearchResultObject } from 'lanescope-core/search';
import { callerWhere, calledByText, groupIcon, objectIcon, pillCategory, type IconKind } from 'lanescope-core/search-text';
import type { ItemRef } from '../protocol';
import { h } from './dom';
import { group } from './resultGroup';

/** Objects shown open; the rest start folded. */
export const OPEN_OBJECTS = 8;

export interface KeywordEvents {
  /** Opens Details of an item; `query` is marked there. */
  details(ref: ItemRef, query?: string): void;
}

export function keywordResults(result: SearchResult, events: KeywordEvents): HTMLElement[] {
  const out: HTMLElement[] = [];
  let toolkitShown = false;
  result.objects.forEach((o, i) => {
    if (o.object.toolkit !== undefined && !toolkitShown) {
      toolkitShown = true;
      out.push(h('h2', { class: 'divider' }, 'In toolkits'));
    }
    out.push(objectGroup(o, i < OPEN_OBJECTS, result.query, events));
  });
  return out;
}

export function icon(kind: IconKind | string, label?: string): HTMLElement {
  return h('span', { class: 'icon', 'data-icon': kind, 'aria-hidden': label === undefined ? 'true' : undefined, title: label });
}

function objectGroup(o: SearchResultObject, open: boolean, query: string, events: KeywordEvents): HTMLElement {
  const { object } = o;
  const ref: ItemRef = { kind: object.kind, id: object.id };
  const title = h('span', {}, icon(objectIcon(object)), h('span', { class: 'muted' }, `${object.label}: `), h('strong', {}, object.name || '(unnamed)'));
  const rows = o.groups.map((g) => elementGroup(ref, g, query, events));
  return group({
    title,
    subtitle: calledByText(object),
    before: callersList(object.calledBy ?? [], events),
    rows,
    open,
    kind: `object ${object.kind}${object.toolkit !== undefined ? ' toolkit' : ''}`,
    count: o.hitCount,
    ...(object.toolkit !== undefined ? { badge: object.toolkit } : {}),
    tooltip: object.label,
  });
}

/** "Callers (n)": opens below the head; a row opens Details of the calling activity. */
export function callersList(callers: readonly SearchCaller[], events: KeywordEvents, startOpen = false): HTMLElement | null {
  if (callers.length === 0) return null;
  const list = h('ul', { class: 'callers', hidden: !startOpen });
  const toggle = h('button', { type: 'button', class: 'link callers-toggle nav', 'aria-expanded': String(startOpen), title: 'Show or hide what calls it' }, `${startOpen ? '▾' : '▸'} Callers (${callers.length})`);
  toggle.addEventListener('click', () => {
    const now = list.hidden;
    list.hidden = !now;
    toggle.setAttribute('aria-expanded', String(now));
    toggle.textContent = `${now ? '▾' : '▸'} Callers (${callers.length})`;
  });
  for (const c of callers) {
    const where = callerWhere(c);
    const row = h(
      'button',
      { type: 'button', class: 'row caller-row', title: `Details of ${c.name} ${where}` },
      icon(c.via === 'service' ? 'service' : 'process'),
      h('span', { class: 'caller-name' }, c.name),
      h('span', { class: 'muted' }, ` ${where}`),
      c.toolkit !== undefined ? h('span', { class: 'toolkit-badge', title: `In toolkit ${c.toolkit}` }, c.toolkit) : null,
    );
    row.addEventListener('click', () => events.details(callerRef(c)));
    list.append(h('li', {}, row));
  }
  return h('div', { class: 'callers-box' }, toggle, list);
}

/** The activity or step of a caller, in the object that holds it. */
export function callerRef(c: SearchCaller): ItemRef {
  return { kind: c.via, id: c.ownerId, target: { type: 'node', id: c.nodeId, levels: [...c.levels] } };
}

function elementGroup(object: ItemRef, g: SearchResultGroup, query: string, events: KeywordEvents): HTMLElement {
  const { group: el } = g;
  const ref: ItemRef = { ...object, target: el.target };
  const head = h(
    'button',
    { type: 'button', class: 'row element-head', title: `${el.kind}: details` },
    icon(groupIcon(el, { kind: object.kind, label: el.kind }), el.kind),
    el.where.length > 0 ? h('span', { class: 'muted' }, `${el.where.join(' › ')} › `) : null,
    h('span', { class: 'element-name' }, el.name || '(unnamed)'),
    h('span', { class: 'muted element-kind' }, ` ${el.kind}`),
  );
  head.addEventListener('click', () => events.details(ref, query));
  const hits = g.hits.map((hit) => h('li', {}, hitRow(ref, hit, query, events)));
  return h('li', { class: 'element' }, head, h('ul', { class: 'hits' }, ...hits));
}

function hitRow(ref: ItemRef, hit: SearchHit, query: string, events: KeywordEvents): HTMLButtonElement {
  const row = h(
    'button',
    { type: 'button', class: 'row hit-row', title: 'Details' },
    h('span', { class: 'pill', 'data-category': pillCategory(hit.label) }, hit.label),
    h('span', { class: 'snippet' }, hit.before, h('mark', {}, hit.match), hit.after),
  );
  row.addEventListener('click', () => events.details(ref, query));
  return row;
}
