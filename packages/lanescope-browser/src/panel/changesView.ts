// The Changes tab: what the branch open in Process Designer is compared
// with (the app's snapshots by track, the open track first and open, the
// others folded; each track's tip; a .twx file), and the summary of the
// comparison with the pull request comment's structure, as HTML: the
// summary table, the object counts, the toolkits, the objects by group with
// their status and lines, "Called by". A row opens Details of the object in
// the branch (Back returns here), or the full report when Details cannot
// show it (a removed object, an EPV, ...). No code: it is in the full report.
// Every text is set as text (it comes from an export or a server).

import { formatBytes, formatDuration, progressText } from '../format';
import { baselineLabel, type Baseline, type TrackGroup } from '../baw/snapshots';
import type { ChangeLine, ChangeObject, ChangesSummary, ItemRef } from '../protocol';
import type { ChangesState } from './changes';
import { h, replace } from './dom';

export interface ChangesEvents {
  choose(b: Extract<Baseline, { kind: 'snapshot' | 'track' }>): void;
  chooseFile(name: string, bytes: Uint8Array): void;
  relist(): void;
  includeToolkits(value: boolean): void;
  /** Compare: load the chosen baseline again and compare. */
  reload(): void;
  cancel(): void;
  clearCache(): void;
  openReport(link?: { object?: string }): void;
  details(ref: ItemRef): void;
}

/** Objects at most shown with their lines open; above it they start folded. */
export const OPEN_LINES_UP_TO = 20;

const STATUS_TEXT: Record<ChangeObject['status'], string> = { added: 'Added', removed: 'Removed', changed: 'Changed', renamed: 'Renamed' };

export class ChangesView {
  readonly element: HTMLElement;
  private readonly baselineButton = h('button', { type: 'button', class: 'secondary baseline-button', 'aria-expanded': 'false', 'aria-controls': 'changes-chooser' });
  private readonly reloadButton = h('button', { type: 'button', class: 'secondary reload-baseline', title: 'Load the chosen snapshot again (from the cache, else downloaded) and compare' }, 'Compare');
  /** Track groups opened or closed by the user (by track id), kept when the list is drawn again. */
  private readonly openTracks = new Map<string, boolean>();
  /** What the list was drawn from; it is drawn again only when that changes. */
  private chooserKey: unknown[] = [];
  private readonly chooser = h('div', { class: 'chooser', id: 'changes-chooser', hidden: true });
  private readonly toolkits = h('input', { type: 'checkbox', class: 'include-toolkit-contents' });
  private readonly cacheText = h('span', { class: 'muted cache-info' });
  private readonly status = h('div', { class: 'changes-status', role: 'status', 'aria-live': 'polite' });
  private readonly body = h('div', { class: 'changes-body', tabindex: -1 });
  private readonly fileInput = h('input', { type: 'file', accept: '.twx,.zip', hidden: true, 'aria-hidden': 'true' });
  private chooserOpen = false;
  private shownSummary: ChangesSummary | undefined;
  private state: ChangesState | undefined;

  constructor(private readonly events: ChangesEvents) {
    this.baselineButton.addEventListener('click', () => this.toggleChooser(!this.chooserOpen));
    this.reloadButton.addEventListener('click', () => events.reload());
    this.toolkits.addEventListener('change', () => events.includeToolkits(this.toolkits.checked));
    const clear = h('button', { type: 'button', class: 'secondary clear-cache', title: 'Remove the snapshot exports and reports Lanescope keeps in this browser' }, 'Clear cache');
    clear.addEventListener('click', () => events.clearCache());
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (!file) return;
      this.toggleChooser(false);
      void file.arrayBuffer().then((buf) => events.chooseFile(file.name, new Uint8Array(buf)));
    });
    this.element = h(
      'section',
      { class: 'changes', 'aria-label': 'Changes' },
      h('div', { class: 'changes-bar' }, h('span', { class: 'muted' }, 'Compare with:'), this.baselineButton, this.reloadButton),
      this.chooser,
      h(
        'div',
        { class: 'changes-options' },
        h('label', { title: 'Also compare the objects of toolkits whose snapshot changed' }, this.toolkits, ' Include toolkit contents'),
        h('span', { class: 'spacer' }),
        this.cacheText,
        clear,
      ),
      this.status,
      this.body,
      this.fileInput,
    );
  }

  render(s: ChangesState): void {
    this.state = s;
    this.toolkits.checked = s.includeToolkits;
    const busy = s.activity.kind === 'downloading' || s.activity.kind === 'comparing' || s.activity.kind === 'reporting';
    const notLoaded = !!s.baseline && !s.loaded && !busy;
    replace(this.baselineButton, s.baseline ? baselineLabel(s.baseline) : 'Choose…', notLoaded ? h('span', { class: 'muted not-loaded' }, ' — not loaded') : null, h('span', { class: 'twisty', 'aria-hidden': 'true' }));
    this.reloadButton.hidden = !s.baseline;
    this.reloadButton.disabled = busy;
    this.cacheText.textContent = s.cache && s.cache.entries > 0 ? `Cache: ${s.cache.entries} snapshot${s.cache.entries === 1 ? '' : 's'}, ${formatBytes(s.cache.bytes)}` : 'Cache: empty';
    // The first time (nothing chosen) the list is open.
    if (!s.baseline && s.head?.kind === 'baw' && !this.chooserOpen && s.choices && 'groups' in s.choices) this.toggleChooser(true);
    if (this.chooserOpen) this.renderChooser(s, false);
    this.renderStatus(s);
    if (s.summary !== this.shownSummary) {
      this.shownSummary = s.summary;
      this.renderSummary(s);
    } else if (!s.summary) {
      this.renderSummary(s);
    }
  }

  focus(): void {
    (this.body.querySelector<HTMLElement>('.change-row') ?? this.baselineButton).focus();
  }

  private toggleChooser(open: boolean): void {
    this.chooserOpen = open;
    this.chooser.hidden = !open;
    this.baselineButton.setAttribute('aria-expanded', String(open));
    if (open && this.state) this.renderChooser(this.state, true);
  }

  /** Draws the list when what it shows changed (or `force`); else only marks the chosen item, so focus and open groups stay. */
  private renderChooser(s: ChangesState, force: boolean): void {
    const key = [s.head, s.choices, s.baseline?.kind, s.baseline && 'snapshotId' in s.baseline ? s.baseline.snapshotId : undefined, s.baseline && 'trackId' in s.baseline ? s.baseline.trackId : undefined];
    const same = !force && key.length === this.chooserKey.length && key.every((v, i) => v === this.chooserKey[i]);
    if (same) return;
    this.chooserKey = key;
    const focused = document.activeElement instanceof HTMLElement && this.chooser.contains(document.activeElement) ? document.activeElement.dataset.choice : undefined;
    const fileButton = h('button', { type: 'button', class: 'secondary compare-file' }, 'Compare with a .twx file…');
    fileButton.addEventListener('click', () => this.fileInput.click());
    const parts: Array<Node | null> = [];
    if (s.head?.kind === 'baw') {
      if (!s.choices) parts.push(h('p', { class: 'muted' }, 'Listing the snapshots…'));
      else if ('error' in s.choices) {
        const retry = h('button', { type: 'button', class: 'secondary' }, 'List again');
        retry.addEventListener('click', () => this.events.relist());
        parts.push(h('p', { class: 'error-text' }, s.choices.error), s.choices.details ? h('details', {}, h('summary', {}, 'Details'), h('pre', {}, s.choices.details.join('\n'))) : null, retry);
      } else {
        parts.push(...s.choices.groups.map((g) => this.trackGroup(g, s.baseline)));
      }
    }
    parts.push(h('p', { class: 'muted chooser-file' }, fileButton, ' Not kept: read each time.'));
    replace(this.chooser, ...parts);
    if (focused !== undefined) this.chooser.querySelector<HTMLElement>(`[data-choice="${CSS.escape(focused)}"]`)?.focus();
  }

  private trackGroup(g: TrackGroup, chosen: Baseline | undefined): HTMLElement {
    const choice = (b: Extract<Baseline, { kind: 'snapshot' | 'track' }>, ...content: Array<Node | string | null>) => {
      const selected = chosen?.kind === b.kind && (b.kind === 'snapshot' ? chosen.kind === 'snapshot' && chosen.snapshotId === b.snapshotId : chosen.kind === 'track' && chosen.trackId === b.trackId) && chosen.appId === b.appId;
      const id = b.kind === 'snapshot' ? `snapshot:${b.snapshotId}` : `track:${b.trackId}`;
      const button = h('button', { type: 'button', class: 'choice', 'data-choice': id, 'aria-pressed': String(selected) }, ...content);
      // Also the one chosen already: it is loaded again (never a no-op). The list and its groups stay as they are.
      button.addEventListener('click', () => this.events.choose(b));
      return h('li', {}, button);
    };
    const appId = this.state?.head?.appId ?? '';
    const trackName = g.track.name;
    const items = [
      choice({ kind: 'track', appId, trackId: g.track.id, trackName }, 'Tip', h('span', { class: 'muted' }, g.isOpen ? ' (latest of this track; downloaded each time)' : ' (latest; downloaded each time)')),
      ...g.snapshots.map((snap) =>
        choice(
          { kind: 'snapshot', appId, snapshotId: snap.id, name: snap.name, trackId: g.track.id, trackName },
          snap.name,
          snap.createdOn ? h('span', { class: 'muted' }, ` ${snap.createdOn.slice(0, 10)}`) : null,
          snap.isTip ? h('span', { class: 'badge', title: 'Nothing changed on the track since this snapshot' }, 'tip') : null,
          snap.active ? h('span', { class: 'badge' }, 'active') : null,
        ),
      ),
    ];
    const note = g.isOpen ? h('span', { class: 'badge' }, 'open in Designer') : g.track.isDefault ? h('span', { class: 'badge' }, 'default') : null;
    const details = h('details', { class: 'track', 'data-track': g.track.id, open: this.openTracks.get(g.track.id) ?? g.isOpen }, h('summary', {}, trackName, ' ', note, h('span', { class: 'muted' }, ` ${g.snapshots.length} snapshot${g.snapshots.length === 1 ? '' : 's'}`)), h('ul', { class: 'choices' }, ...items));
    // The group's head opens and closes it only (the browser's <summary>); remembered for the next drawing.
    details.addEventListener('toggle', () => this.openTracks.set(g.track.id, details.open));
    return details;
  }

  private renderStatus(s: ChangesState): void {
    const a = s.activity;
    switch (a.kind) {
      case 'idle':
        replace(this.status);
        return;
      case 'listing':
        replace(this.status, h('p', {}, 'Listing the snapshots…'));
        return;
      case 'downloading': {
        const bar = h('progress', { 'aria-label': 'Download progress' });
        if (a.total !== undefined) {
          bar.max = a.total;
          bar.value = a.received;
        }
        const cancel = h('button', { type: 'button', class: 'secondary' }, 'Cancel');
        cancel.addEventListener('click', () => this.events.cancel());
        replace(this.status, h('p', {}, `${a.label}: ${progressText(a.received, a.total)}`), bar, cancel);
        return;
      }
      case 'comparing':
        replace(this.status, h('p', {}, `Comparing with ${a.label}…`));
        return;
      case 'reporting':
        replace(this.status, h('p', {}, 'Making the full report…'));
        return;
      case 'error':
        replace(this.status, h('p', { class: 'error-text', role: 'alert' }, a.message), a.details && a.details.length > 0 ? h('details', {}, h('summary', {}, 'Details'), h('pre', {}, a.details.join('\n'))) : null);
        return;
    }
  }

  private renderSummary(s: ChangesState): void {
    const sum = s.summary;
    if (!sum) {
      const hint = !s.head
        ? 'Open a branch in Process Designer, or a .twx file, to compare it.'
        : s.baseline
          ? ''
          : 'Choose a snapshot (for example the one in production) to see what changed since.';
      replace(this.body, hint ? h('p', { class: 'muted empty' }, hint) : null);
      return;
    }
    const report = h('button', { type: 'button', class: 'primary open-report' }, 'Open full report');
    report.addEventListener('click', () => this.events.openReport());
    const c = s.compared;
    const info = c ? `Compared in ${formatDuration(c.ms)}${c.downloadMs !== undefined ? ` after a download of ${formatDuration(c.downloadMs)}` : c.fromCache ? ' (snapshot from the cache)' : ''}.` : '';
    const objectCount = sum.groups.reduce((n, g) => n + g.objects.length, 0);
    const open = objectCount <= OPEN_LINES_UP_TO;
    replace(
      this.body,
      h('h2', { class: 'changes-app' }, sum.app),
      h('p', { class: 'changes-sides' }, `${sum.base} → ${sum.head}`, sum.snapshots ? h('span', { class: 'muted' }, ` (${sum.snapshots})`) : null),
      h('p', { class: 'muted changes-info' }, info, sum.includeToolkits ? ' With toolkit contents.' : ''),
      h('div', { class: 'actions' }, report),
      summaryTable(sum),
      h('p', { class: 'muted counts-note' }, sum.countsNote),
      h('p', { class: 'objects-line' }, sum.objectsLine),
      sum.toolkits.length > 0 ? h('div', { class: 'changes-toolkits' }, h('h3', {}, 'Toolkits'), h('ul', {}, ...sum.toolkits.map((t) => h('li', {}, t)))) : null,
      sum.issues > 0 ? h('p', { class: 'muted' }, `${sum.issues} reading issue(s), see the full report.`) : null,
      ...sum.groups.map((g) => h('div', { class: 'change-group' }, h('h3', {}, g.label, ' ', h('span', { class: 'badge' }, String(g.objects.length))), h('ul', { class: 'change-list' }, ...g.objects.map((o) => this.objectItem(o, open))))),
      !sum.hasChanges ? h('p', { class: 'no-changes' }, 'No changes.') : null,
    );
    this.body.scrollTop = 0;
  }

  private objectItem(o: ChangeObject, open: boolean): HTMLElement {
    const toggle = h('button', { type: 'button', class: 'twisty-button', 'aria-expanded': String(open), 'aria-label': `${o.lines.length + (o.calledBy.length > 0 ? 1 : 0)} lines` }, h('span', { class: 'twisty', 'aria-hidden': 'true' }));
    const title = o.ref ? 'Details of it in the branch' : 'Open it in the full report';
    const row = h(
      'button',
      { type: 'button', class: 'change-row', 'data-object': o.id, title },
      h('span', { class: 'status-badge', 'data-status': o.status }, STATUS_TEXT[o.status]),
      h('span', { class: 'change-kind muted' }, o.kind),
      h('span', { class: 'change-name' }, o.name || '(unnamed)'),
      o.toolkit !== undefined ? h('span', { class: 'toolkit-badge' }, o.toolkit) : null,
    );
    row.addEventListener('click', () => (o.ref ? this.events.details(o.ref) : this.events.openReport({ object: o.id })));
    const inReport = h('button', { type: 'button', class: 'link in-report', title: 'Open the full report at this object' }, 'In report');
    inReport.addEventListener('click', () => this.events.openReport({ object: o.id }));
    const lines = h(
      'ul',
      { class: 'change-lines', hidden: !open },
      ...o.lines.map((l) => h('li', {}, this.line(l))),
      o.calledBy.length > 0 ? h('li', { class: 'called-by' }, 'Called by: ', ...joined(o.calledBy.map((l) => this.line(l)), '; ')) : null,
    );
    toggle.addEventListener('click', () => {
      const now = lines.hidden;
      lines.hidden = !now;
      toggle.setAttribute('aria-expanded', String(now));
    });
    return h('li', { class: 'change' }, h('div', { class: 'change-head' }, toggle, row, inReport), lines);
  }

  /** A line; one that names an object Details can show is a link to it. */
  private line(l: ChangeLine): Node {
    const ref = l.link?.ref;
    if (!ref) return document.createTextNode(l.text);
    const b = h('button', { type: 'button', class: 'link nav' }, l.text);
    b.addEventListener('click', () => this.events.details(ref));
    return b;
  }
}

function summaryTable(sum: ChangesSummary): HTMLElement {
  const num = (n: number) => h('td', { class: 'n' }, String(n));
  return h(
    'table',
    { class: 'summary-table' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'n' }, 'Added'), h('th', { class: 'n' }, 'Removed'), h('th', { class: 'n' }, 'Changed'))),
    h('tbody', {}, ...sum.rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.label), num(r.added), num(r.removed), num(r.changed)))),
  );
}

function joined(nodes: Node[], separator: string): Array<Node | string> {
  return nodes.flatMap((n, i) => (i === 0 ? [n] : [separator, n]));
}
