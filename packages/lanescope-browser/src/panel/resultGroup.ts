// A folding group of search results: a head (twisty, title, count, a
// badge) that opens and closes its rows, and a muted line under it.

import { h } from './dom';

export interface GroupSpec {
  title: string | Node;
  subtitle?: string;
  /** Before the rows (e.g. a Callers list). */
  before?: HTMLElement | null;
  rows: HTMLElement[];
  open: boolean;
  /** A class of the group: "app", "toolkit", "names", "object". */
  kind: string;
  count?: number;
  /** A badge after the title (a toolkit's acronym). */
  badge?: string;
  tooltip?: string;
}

export function group(spec: GroupSpec): HTMLElement {
  const list = h('ul', { class: 'rows', hidden: !spec.open });
  list.append(...spec.rows);
  const head = h(
    'button',
    { type: 'button', class: 'group-head', 'aria-expanded': String(spec.open), ...(spec.tooltip ? { title: spec.tooltip } : {}) },
    h('span', { class: 'twisty', 'aria-hidden': 'true' }),
    h('span', { class: 'group-title' }, spec.title),
    spec.badge !== undefined ? h('span', { class: 'toolkit-badge', title: `In toolkit ${spec.badge}` }, spec.badge) : null,
    spec.count !== undefined ? h('span', { class: 'badge' }, String(spec.count)) : null,
  );
  const body = h('div', { class: 'group-body', hidden: !spec.open });
  if (spec.before) body.append(spec.before);
  body.append(list);
  list.hidden = false;
  head.addEventListener('click', () => {
    const nowOpen = body.hidden;
    body.hidden = !nowOpen;
    head.setAttribute('aria-expanded', String(nowOpen));
  });
  return h(
    'section',
    { class: `group ${spec.kind}` },
    h('h3', { class: 'group-heading' }, head),
    spec.subtitle ? h('p', { class: 'group-subtitle muted' }, spec.subtitle) : null,
    body,
  );
}
