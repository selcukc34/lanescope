// The objects of the branch while its export downloads: the kinds and the
// names that assets listed (./connection), for a first look only (nothing
// to click). It goes away when the export is read.

import type { QuickList as QuickListData } from './connection';
import { h, replace } from './dom';

export class QuickList {
  readonly element = h('section', { class: 'quick-list', hidden: true, 'aria-label': 'Objects of the branch' });
  private shown: QuickListData | undefined;

  show(list: QuickListData | undefined): void {
    if (list === this.shown) return;
    this.shown = list;
    this.element.hidden = list === undefined;
    if (!list) {
      replace(this.element);
      return;
    }
    replace(
      this.element,
      h('p', { class: 'muted' }, `${list.app}: ${list.count} ${list.count === 1 ? 'object' : 'objects'}. Search and the Explorer are ready once the export is read.`),
      ...list.groups.map((g) =>
        h(
          'details',
          { class: 'quick-group' },
          h('summary', {}, g.label, ' ', h('span', { class: 'badge' }, String(g.names.length))),
          h('ul', { class: 'quick-names' }, ...g.names.map((n) => h('li', {}, n))),
        ),
      ),
    );
  }
}
