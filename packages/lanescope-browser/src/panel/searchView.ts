// The Search tab: one search box with a scope, as in Lanescope:
//
//   Keyword   the model (names, documentation, scripts, conditions,
//             mappings, task settings, called services, inside service
//             flows and sub-processes); Include toolkits. Scripts are always
//             searched (Lanescope's showScripts setting is not here).
//   Raw XML   the text of every file of the export, packed toolkits
//             included; Match case, Whole word.
//
// Keyword results open Details; Raw XML results open the XML view. Arrow
// keys move between results; Enter opens one.

import { matchesSummary, MIN_QUERY_LENGTH, TOOLKITS_NOT_SEARCHED, truncatedNote, type SearchResult } from 'lanescope-core/search';
import { rawMatchesSummary, rawTruncatedNote, type RawSearchOptions, type RawSearchResult } from 'lanescope-core/raw-search';
import { formatDuration } from '../format';
import { h, replace } from './dom';
import { keywordResults, type KeywordEvents } from './keywordResults';
import { rawResults, type OpenRaw } from './rawResults';

export type SearchScope = 'keyword' | 'raw';

export interface SearchSettings extends RawSearchOptions {
  scope: SearchScope;
  includeToolkits: boolean;
}

export interface SearchViewEvents extends KeywordEvents {
  search(query: string, settings: SearchSettings): void;
  settingsChanged(settings: SearchSettings): void;
  openRaw: OpenRaw;
}

const PLACEHOLDERS: Record<SearchScope, string> = {
  keyword: 'Search names, scripts, mappings, conditions…',
  raw: 'Search the XML of every file',
};

export class SearchView {
  readonly element: HTMLElement;
  private readonly scopeSelect = h('select', { class: 'scope', 'aria-label': 'Search in' }, h('option', { value: 'keyword' }, 'Keyword'), h('option', { value: 'raw' }, 'Raw XML'));
  private readonly input = h('input', {
    type: 'search',
    class: 'query',
    'aria-label': 'Search text',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: 200,
  });
  private readonly matchCase = h('input', { type: 'checkbox', class: 'match-case' });
  private readonly wholeWord = h('input', { type: 'checkbox', class: 'whole-word' });
  private readonly includeToolkits = h('input', { type: 'checkbox', class: 'include-toolkits' });
  private readonly rawOptions = h(
    'div',
    { class: 'search-options raw-options' },
    h('label', {}, this.matchCase, ' Match case'),
    h('label', {}, this.wholeWord, ' Whole word'),
    h('span', { class: 'muted hint' }, 'Plain text; XML entities are decoded too.'),
  );
  private readonly toolkitsLabel = h('label', {}, this.includeToolkits, ' Include toolkits');
  private readonly keywordOptions = h('div', { class: 'search-options keyword-options' }, this.toolkitsLabel, h('span', { class: 'muted hint' }, 'Scripts are searched too.'));
  private readonly button = h('button', { type: 'submit' }, 'Search');
  private readonly status = h('div', { class: 'search-status', role: 'status', 'aria-live': 'polite' });
  readonly results = h('div', { class: 'results', role: 'region', 'aria-label': 'Search results' });
  /** Why keyword search is not available for the open file. */
  private keywordUnavailable: string | undefined;

  constructor(private readonly events: SearchViewEvents) {
    const form = h('form', { class: 'search-form', role: 'search' }, h('div', { class: 'search-row' }, this.scopeSelect, this.input, this.button), this.keywordOptions, this.rawOptions);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.events.search(this.input.value, this.settings);
    });
    this.scopeSelect.addEventListener('change', () => {
      this.applyScope();
      this.changed(true);
    });
    for (const box of [this.matchCase, this.wholeWord, this.includeToolkits]) box.addEventListener('change', () => this.changed(true));
    this.input.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown') return;
      const first = this.navItems()[0];
      if (!first) return;
      e.preventDefault();
      first.focus();
    });
    this.results.addEventListener('keydown', (e) => this.onKey(e));
    this.element = h('section', { class: 'search', 'aria-label': 'Search' }, form, this.status, this.results);
    this.applyScope();
  }

  get settings(): SearchSettings {
    return {
      scope: this.scopeSelect.value === 'raw' ? 'raw' : 'keyword',
      includeToolkits: this.includeToolkits.checked,
      matchCase: this.matchCase.checked,
      wholeWord: this.wholeWord.checked,
    };
  }

  set settings(s: Partial<SearchSettings>) {
    if (s.scope !== undefined) this.scopeSelect.value = s.scope;
    if (s.includeToolkits !== undefined) this.includeToolkits.checked = s.includeToolkits;
    if (s.matchCase !== undefined) this.matchCase.checked = s.matchCase;
    if (s.wholeWord !== undefined) this.wholeWord.checked = s.wholeWord;
    this.applyScope();
  }

  get query(): string {
    return this.input.value;
  }

  /** What the open file allows: keyword search needs the model; Include toolkits needs packed toolkits. */
  setModel(model: { unavailable?: string; toolkits?: number } | undefined): void {
    this.keywordUnavailable = model?.unavailable;
    this.toolkitsLabel.hidden = (model?.toolkits ?? 0) === 0;
    // A file without a model: Raw XML search is what is left.
    if (this.keywordUnavailable !== undefined && this.settings.scope === 'keyword') this.scopeSelect.value = 'raw';
    this.applyScope();
  }

  setEnabled(enabled: boolean): void {
    this.input.disabled = !enabled;
    this.button.disabled = !enabled;
    this.scopeSelect.disabled = !enabled;
  }

  focus(): void {
    this.input.focus();
  }

  searching(note = 'Searching…'): void {
    replace(this.status, h('span', { class: 'muted' }, note));
  }

  failed(message: string): void {
    replace(this.status, h('span', { class: 'error-text' }, message));
    replace(this.results);
  }

  clear(): void {
    replace(this.status);
    replace(this.results);
  }

  showKeyword(result: SearchResult, ms: number, indexMs?: number): void {
    if (this.tooShort(result.tooShort)) return;
    const notes = [truncatedNote(result), result.toolkitsNotSearched && !this.toolkitsLabel.hidden ? TOOLKITS_NOT_SEARCHED : undefined].filter((n): n is string => n !== undefined);
    replace(
      this.status,
      h('span', {}, result.objects.length > 0 ? matchesSummary(result) : `No matches for "${result.query}".`),
      h('span', { class: 'muted' }, ` · ${formatDuration(ms)}${indexMs !== undefined ? ` (toolkits indexed in ${formatDuration(indexMs)})` : ''}`),
      ...notes.map((n) => h('div', { class: 'note' }, n)),
    );
    this.render(keywordResults(result, this.events));
  }

  showRaw(result: RawSearchResult, ms: number): void {
    if (this.tooShort(result.tooShort)) return;
    const summary = rawMatchesSummary(result);
    const note = rawTruncatedNote(result);
    replace(
      this.status,
      h('span', {}, summary || 'No matches.'),
      h('span', { class: 'muted' }, ` · ${result.searchedFiles} files in ${formatDuration(ms)}`),
      note ? h('div', { class: 'note' }, note) : null,
    );
    this.render(rawResults(result, this.events.openRaw));
  }

  /** The results take the keys again (after Back): the row used last, else the first. */
  focusResults(row?: HTMLElement): void {
    const target = row && this.results.contains(row) ? row : this.navItems()[0];
    (target ?? this.input).focus({ preventScroll: true });
  }

  private tooShort(tooShort: boolean): boolean {
    if (!tooShort) return false;
    replace(this.status, h('span', { class: 'muted' }, `Type at least ${MIN_QUERY_LENGTH} characters.`));
    replace(this.results);
    return true;
  }

  private render(nodes: HTMLElement[]): void {
    replace(this.results, ...nodes);
    this.results.scrollTop = 0;
  }

  private applyScope(): void {
    const scope = this.settings.scope;
    const keywordOff = this.keywordUnavailable !== undefined;
    (this.scopeSelect.options[0] as HTMLOptionElement).disabled = keywordOff;
    this.keywordOptions.hidden = scope !== 'keyword';
    this.rawOptions.hidden = scope !== 'raw';
    this.input.placeholder = PLACEHOLDERS[scope];
    if (keywordOff && scope === 'keyword') this.keywordOptions.hidden = true;
  }

  /** A setting changed: saved, and the query searched again with it. */
  private changed(rerun: boolean): void {
    this.events.settingsChanged(this.settings);
    if (rerun && this.input.value.trim().length >= MIN_QUERY_LENGTH) this.events.search(this.input.value, this.settings);
  }

  private navItems(): HTMLElement[] {
    return [...this.results.querySelectorAll<HTMLElement>('button.group-head, button.row, button.nav')].filter((b) => b.offsetParent !== null);
  }

  /** Up / Down / Home / End between the visible results and group heads; Up from the first goes to the search box. */
  private onKey(e: KeyboardEvent): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = this.navItems();
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    if (e.key === 'ArrowUp' && at === 0) {
      this.input.focus();
      return;
    }
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? Math.min(items.length - 1, at + 1) : Math.max(0, at - 1);
    items[next].focus();
  }
}
