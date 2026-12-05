// Details of one item of the model, read-only (no diagram is drawn): what
// it is and its name, where it is (the object, the sub-processes around it,
// the toolkit), its texts (script, mappings, conditions, settings) with the
// query marked, what calls its object (Callers), and Show XML, which opens
// the object's file in the XML view. Back returns to where it was opened
// from. Every text is set as text: it comes from the export.

import type { SearchCaller } from 'lanescope-core/search';
import type { DetailField, ItemDetails, ItemRef } from '../protocol';
import { h, replace } from './dom';
import { callersList, icon } from './keywordResults';

export interface DetailsEvents {
  back(): void;
  details(ref: ItemRef, query?: string): void;
  showXml(ref: ItemRef): void;
}

export class DetailsView {
  readonly element: HTMLElement;
  private readonly body = h('div', { class: 'details-body', tabindex: -1 });
  private readonly xmlButton = h('button', { type: 'button', class: 'secondary show-xml' }, 'Show XML');
  private current: ItemDetails | undefined;

  constructor(private readonly events: DetailsEvents) {
    const back = h('button', { type: 'button', class: 'back' }, '← Back');
    back.addEventListener('click', () => events.back());
    this.xmlButton.addEventListener('click', () => {
      if (this.current) events.showXml(this.current.ref);
    });
    this.element = h('section', { class: 'details-view', hidden: true, 'aria-label': 'Details' }, h('div', { class: 'view-bar' }, back, h('span', { class: 'spacer' }), this.xmlButton), this.body);
    this.element.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        events.back();
      }
    });
  }

  /** Shows an item; its callers come with it (the worker's `callers`). */
  show(d: ItemDetails, callers: readonly SearchCaller[]): void {
    this.current = d;
    this.xmlButton.hidden = !d.xml;
    const location = [`${d.object.label}: ${d.object.name}`, ...d.where].join(' › ');
    const objectLink = d.isObject ? null : h('button', { type: 'button', class: 'link nav open-object', title: `Details of the ${d.object.label.toLowerCase()}` }, `${d.object.label}: ${d.object.name}`);
    objectLink?.addEventListener('click', () => this.events.details({ kind: d.object.kind, id: d.ref.id }));
    replace(
      this.body,
      h('p', { class: 'details-kind muted' }, icon(d.icon), ` ${d.kind}`),
      h('h2', { class: 'details-name' }, d.name || '(unnamed)'),
      d.isObject
        ? null
        : h('p', { class: 'details-where muted' }, 'In ', objectLink, d.where.length > 0 ? ` › ${d.where.join(' › ')}` : ''),
      d.object.toolkit !== undefined ? h('p', { class: 'details-toolkit muted' }, 'Toolkit: ', h('span', { class: 'toolkit-badge' }, d.object.toolkit)) : null,
      d.calledBy !== undefined ? h('p', { class: 'details-called-by muted' }, d.calledBy) : null,
      callersList(callers, this.events, true),
      d.fields.length > 0 ? h('div', { class: 'fields' }, ...d.fields.map(field)) : h('p', { class: 'muted' }, 'Nothing more is known of it.'),
    );
    this.body.setAttribute('aria-label', `${d.kind} ${d.name}, ${location}`);
    this.element.hidden = false;
    this.body.scrollTop = 0;
    // The first match in view.
    const mark = this.body.querySelector('mark');
    if (mark) mark.scrollIntoView({ block: 'center' });
    this.body.focus({ preventScroll: true });
  }

  /** The item is gone (the file changed, or it is not in it). */
  missing(): void {
    this.current = undefined;
    this.xmlButton.hidden = true;
    replace(this.body, h('p', { class: 'muted' }, 'This item is not in the open file.'));
    this.element.hidden = false;
    this.body.focus({ preventScroll: true });
  }

  hide(): void {
    this.element.hidden = true;
    this.current = undefined;
    replace(this.body);
  }
}

/** A text of the item: its label as a pill, the text as written (white space kept), matches marked. */
function field(f: DetailField): HTMLElement {
  const text = h('pre', { class: `field-text${f.category === 'script' || f.category === 'condition' || f.category === 'mapping' ? ' code' : ''}` });
  let at = 0;
  for (const [start, end] of f.matches) {
    if (start < at) continue;
    text.append(f.text.slice(at, start), h('mark', {}, f.text.slice(start, end)));
    at = end;
  }
  text.append(f.text.slice(at));
  if (f.cut) text.append(h('span', { class: 'muted' }, '\n… (cut; Show XML has all of it)'));
  return h('div', { class: 'field' }, h('span', { class: 'pill', 'data-category': f.category }, f.label), text);
}
