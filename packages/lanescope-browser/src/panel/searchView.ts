// The Raw XML search of the panel: the query with Match case and Whole
// word, and the results as Lanescope shows them: file names first, then one
// group per file (the open app's files first, then each toolkit's), headed
// by the object the file holds (name and kind) and its path, each line with
// its number and the matches marked. A result opens the file in the XML
// view. Arrow keys move between results; Enter opens one.

import { MIN_QUERY_LENGTH } from 'lanescope-core/search';
import { rawMatchesSummary, rawTruncatedNote, type RawFileInfo, type RawFileResult, type RawLineHit, type RawNameHit, type RawSearchOptions, type RawSearchResult } from 'lanescope-core/raw-search';
import { fileSubtitle, fileTitle, formatDuration } from '../format';
import { h, marked, replace } from './dom';

/** Files shown open; the rest start folded. */
export const OPEN_FILES = 10;

export interface SearchViewEvents {
  search(query: string, options: RawSearchOptions): void;
  optionsChanged(options: RawSearchOptions): void;
  open(info: RawFileInfo, hit: Pick<RawLineHit, 'line' | 'column' | 'length'>): void;
}

export class SearchView {
  readonly element: HTMLElement;
  private readonly input = h('input', {
    type: 'search',
    class: 'query',
    placeholder: 'Search the XML of the process app',
    'aria-label': 'Search text',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: 200,
  });
  private readonly matchCase = h('input', { type: 'checkbox', class: 'match-case' });
  private readonly wholeWord = h('input', { type: 'checkbox', class: 'whole-word' });
  private readonly button = h('button', { type: 'submit' }, 'Search');
  private readonly status = h('div', { class: 'search-status', role: 'status', 'aria-live': 'polite' });
  readonly results = h('div', { class: 'results', role: 'region', 'aria-label': 'Search results' });

  constructor(private readonly events: SearchViewEvents) {
    const form = h(
      'form',
      { class: 'search-form', role: 'search' },
      h('div', { class: 'search-row' }, this.input, this.button),
      h(
        'div',
        { class: 'search-options' },
        h('label', {}, this.matchCase, ' Match case'),
        h('label', {}, this.wholeWord, ' Whole word'),
        h('span', { class: 'muted hint' }, 'Plain text; XML entities are decoded too.'),
      ),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.events.search(this.input.value, this.options);
    });
    for (const box of [this.matchCase, this.wholeWord]) {
      box.addEventListener('change', () => {
        this.events.optionsChanged(this.options);
        if (this.input.value.trim().length >= MIN_QUERY_LENGTH) this.events.search(this.input.value, this.options);
      });
    }
    this.results.addEventListener('keydown', (e) => this.onKey(e));
    this.element = h('section', { class: 'search', 'aria-label': 'Raw XML search' }, form, this.status, this.results);
  }

  get options(): RawSearchOptions {
    return { matchCase: this.matchCase.checked, wholeWord: this.wholeWord.checked };
  }

  set options(o: RawSearchOptions) {
    this.matchCase.checked = o.matchCase;
    this.wholeWord.checked = o.wholeWord;
  }

  get query(): string {
    return this.input.value;
  }

  setEnabled(enabled: boolean): void {
    this.input.disabled = !enabled;
    this.button.disabled = !enabled;
  }

  focus(): void {
    this.input.focus();
  }

  searching(): void {
    replace(this.status, h('span', { class: 'muted' }, 'Searching…'));
  }

  failed(message: string): void {
    replace(this.status, h('span', { class: 'error-text' }, message));
    replace(this.results);
  }

  clear(): void {
    replace(this.status);
    replace(this.results);
  }

  show(result: RawSearchResult, ms: number): void {
    if (result.tooShort) {
      replace(this.status, h('span', { class: 'muted' }, `Type at least ${MIN_QUERY_LENGTH} characters.`));
      replace(this.results);
      return;
    }
    const summary = rawMatchesSummary(result);
    const note = rawTruncatedNote(result);
    replace(
      this.status,
      h('span', {}, summary || 'No matches.'),
      h('span', { class: 'muted' }, ` · ${result.searchedFiles} files in ${formatDuration(ms)}`),
      note ? h('div', { class: 'note' }, note) : null,
    );
    const groups: HTMLElement[] = [];
    if (result.names.length > 0) groups.push(this.namesGroup(result.names));
    let toolkitShown = false;
    result.files.forEach((f, i) => {
      if (f.toolkit !== undefined && !toolkitShown) {
        toolkitShown = true;
        groups.push(h('h2', { class: 'divider' }, 'In toolkits'));
      }
      groups.push(this.fileGroup(f, i < OPEN_FILES));
    });
    replace(this.results, ...groups);
    this.results.scrollTop = 0;
  }

  private namesGroup(names: RawNameHit[]): HTMLElement {
    const rows = names.map((n) => {
      const info = h('span', { class: 'muted row-info' }, n.field === 'path' ? (n.title !== undefined ? fileTitle(n) : '') : n.path);
      const content = [marked(n.parts, 'snippet'), ' ', info];
      if (!n.openable) return h('li', {}, h('div', { class: 'row binary', title: 'Not a text file' }, ...content, h('span', { class: 'muted' }, ' (binary)')));
      const row = h('button', { type: 'button', class: 'row', title: `Open ${n.path}` }, ...content);
      row.addEventListener('click', () => this.events.open(n, { line: 0, column: 0, length: 0 }));
      return h('li', {}, row);
    });
    return this.group(`File names (${names.length})`, undefined, rows, true, 'names');
  }

  private fileGroup(file: RawFileResult, open: boolean): HTMLElement {
    const rows = file.lines.map((hit) => {
      const row = h(
        'button',
        { type: 'button', class: 'row', title: `Open ${file.path} at line ${hit.line}` },
        h('span', { class: 'ln', 'aria-label': `Line ${hit.line}` }, String(hit.line)),
        marked(hit.parts, 'snippet'),
        hit.matches > 1 ? h('span', { class: 'muted count', title: `${hit.matches} matches in this line` }, ` ×${hit.matches}`) : null,
      );
      row.addEventListener('click', () => this.events.open(file, hit));
      return h('li', {}, row);
    });
    return this.group(fileTitle(file), fileSubtitle(file), rows, open, file.toolkit !== undefined ? 'toolkit' : 'app', file.hitCount);
  }

  private group(title: string, subtitle: string | undefined, rows: HTMLElement[], open: boolean, kind: string, count?: number): HTMLElement {
    const list = h('ul', { class: 'rows', hidden: !open });
    list.append(...rows);
    const head = h(
      'button',
      { type: 'button', class: 'group-head', 'aria-expanded': String(open) },
      h('span', { class: 'twisty', 'aria-hidden': 'true' }),
      h('span', { class: 'group-title' }, title),
      count !== undefined ? h('span', { class: 'badge' }, String(count)) : null,
    );
    head.addEventListener('click', () => {
      const nowOpen = list.hidden;
      list.hidden = !nowOpen;
      head.setAttribute('aria-expanded', String(nowOpen));
    });
    return h('section', { class: `group ${kind}` }, h('h3', { class: 'group-heading' }, head), subtitle ? h('p', { class: 'group-subtitle muted' }, subtitle) : null, list);
  }

  /** Up / Down / Home / End between the visible results and group heads. */
  private onKey(e: KeyboardEvent): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = [...this.results.querySelectorAll<HTMLElement>('button.group-head, button.row')].filter((b) => b.offsetParent !== null);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? Math.min(items.length - 1, at + 1) : Math.max(0, at - 1);
    e.preventDefault();
    items[next].focus();
  }
}
