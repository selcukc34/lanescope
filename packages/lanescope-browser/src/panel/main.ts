// The side panel (panel.html): the source of the data (the branch open in
// Process Designer, or a .twx file), its state, and the Raw XML search with
// the XML view. Works in the side panel, in a tab of the extension, and as
// a plain page (then only "Open a .twx file…").

import type { RawFileInfo, RawLineHit, RawSearchOptions, RawSearchResult } from 'lanescope-core/raw-search';
import { formatBytes, formatDuration, progressText, sourceLine } from '../format';
import { MAX_EXPORT_BYTES } from '../limits';
import { chromePlatform, isExtension } from '../platform/chrome';
import { pagePlatform } from '../platform/page';
import { Connection, type ConnectionState, type Source } from './connection';
import { h, replace } from './dom';
import { SearchView } from './searchView';
import { WorkerClient } from './workerClient';
import { XmlView } from './xmlView';

const platform = isExtension() ? chromePlatform() : pagePlatform();
const worker = new WorkerClient(new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
const connection = new Connection({
  platform,
  fetch: (url, init) => fetch(url, init),
  process: (bytes) => worker.load(bytes),
  maxBytes: MAX_EXPORT_BYTES,
});

// --- Layout -----------------------------------------------------------------

const header = h('header', { class: 'source' });
const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
const fileInput = h('input', { type: 'file', accept: '.twx,.zip', hidden: true, 'aria-hidden': 'true' });
const openFileButton = h('button', { type: 'button', class: 'secondary' }, 'Open a .twx file…');
const toolbar = h('div', { class: 'toolbar' }, openFileButton, fileInput);
const empty = h('p', { class: 'empty muted' }, 'Lanescope downloads the branch open in Process Designer with your BAW session and searches it here. Nothing leaves your browser.');

let lastSearch: { query: string; options: RawSearchOptions; result: RawSearchResult; ms: number } | undefined;
let resultsScroll = 0;
/** The result row the XML view was opened from (focused again on Back). */
let openedFrom: HTMLElement | undefined;
/** Bumped by every search; an older answer is dropped. */
let searchSeq = 0;

const searchView = new SearchView({
  search: (query, options) => void runSearch(query, options),
  optionsChanged: (options) => void platform.saveSettings({ matchCase: options.matchCase, wholeWord: options.wholeWord }),
  open: (info, hit) => void openXml(info, hit),
});
const xmlView = new XmlView(() => closeXml());
const main = h('main', { class: 'work' }, searchView.element, xmlView.element);

document.body.append(h('div', { class: 'app' }, header, status, toolbar, empty, main));

openFileButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  void file.arrayBuffer().then((buf) => connection.openFile(file.name, new Uint8Array(buf)));
});

// --- Source and status ------------------------------------------------------

let shownSource: Source | undefined;

connection.onChange((s) => render(s));
render(connection.current);

function render(s: ConnectionState): void {
  renderHeader(s);
  renderStatus(s);
  const ready = s.source !== undefined;
  empty.hidden = ready || s.activity.kind !== 'idle';
  main.hidden = !ready;
  searchView.setEnabled(ready && s.activity.kind !== 'reading');
  if (s.source !== shownSource) {
    shownSource = s.source;
    closeXml();
    if (s.source) {
      // New data: the last query runs again on it.
      if (lastSearch) void runSearch(lastSearch.query, lastSearch.options);
      else searchView.focus();
    } else {
      lastSearch = undefined;
      searchView.clear();
    }
  }
}

function renderHeader(s: ConnectionState): void {
  const src = s.source;
  const refresh = refreshButton(s);
  if (!src) {
    replace(header, h('h1', {}, 'Lanescope'), h('div', { class: 'actions' }, refresh));
    return;
  }
  if (src.kind === 'baw') {
    const branch = src.branchName ?? (src.isDefault ? 'Default branch' : undefined);
    replace(
      header,
      h('h1', {}, src.app.name, src.app.shortName ? h('span', { class: 'acronym' }, src.app.shortName) : null),
      branch ? h('p', { class: 'branch' }, `Branch: ${branch}`) : null,
      h('p', { class: 'muted meta', title: readInfo(src) }, sourceLine('Downloaded', src.at, src.bytes, src.downloadMs)),
      h('div', { class: 'actions' }, refresh),
    );
    return;
  }
  const load = s.tab.kind === 'designer' ? h('button', { type: 'button', class: 'secondary' }, 'Load from Process Designer') : null;
  load?.addEventListener('click', () => void connection.refresh());
  replace(
    header,
    h('h1', {}, src.name),
    h('p', { class: 'muted meta', title: readInfo(src) }, sourceLine('Opened', src.at, src.bytes, src.summary.ms)),
    h('div', { class: 'actions' }, load),
  );
}

function readInfo(src: Source): string {
  const s = src.summary;
  return `${s.files} files (${s.toolkits} toolkits) read in ${formatDuration(s.ms)}, ${formatBytes(s.chars)} of text`;
}

function refreshButton(s: ConnectionState): HTMLButtonElement | null {
  const can = s.tab.kind === 'designer' || s.source?.kind === 'baw';
  const busy = ['resolving', 'downloading', 'reading'].includes(s.activity.kind);
  if (!can) return null;
  const b = h('button', { type: 'button', class: 'secondary', disabled: busy, title: 'Download the branch again (after you save in Process Designer)' }, 'Refresh');
  b.addEventListener('click', () => void connection.refresh());
  return b;
}

function renderStatus(s: ConnectionState): void {
  const a = s.activity;
  const tabNote = s.tab.kind === 'other' ? h('p', { class: s.source ? 'muted' : '' }, s.tab.message) : null;
  switch (a.kind) {
    case 'idle':
      replace(status, tabNote);
      return;
    case 'needs-permission': {
      const allow = h('button', { type: 'button', class: 'primary' }, `Allow Lanescope on ${a.origin}`);
      allow.addEventListener('click', () => void connection.allow());
      replace(
        status,
        h('p', {}, `Lanescope needs your permission to send requests to ${a.origin}. It uses your BAW session in this browser and asks for no password.`),
        allow,
        a.denied ? h('p', { class: 'muted' }, 'Permission was not granted.') : null,
      );
      return;
    }
    case 'https-only':
      replace(status, h('p', {}, `Lanescope connects to BAW over HTTPS only; ${a.origin} is not HTTPS.`));
      return;
    case 'resolving':
      replace(status, h('p', {}, 'Finding the process app of this branch…'), cancelButton());
      return;
    case 'downloading': {
      const bar = h('progress', { 'aria-label': 'Download progress' });
      if (a.total !== undefined) {
        bar.max = a.total;
        bar.value = a.received;
      }
      replace(status, h('p', {}, `${a.app.name}: ${progressText(a.received, a.total)}`), bar, cancelButton());
      return;
    }
    case 'reading':
      replace(status, h('p', {}, `Reading ${a.label}…`));
      return;
    case 'error': {
      const details = a.details && a.details.length > 0 ? h('details', {}, h('summary', {}, 'Details'), h('pre', {}, a.details.join('\n'))) : null;
      replace(status, h('p', { class: 'error-text', role: 'alert' }, a.message), details, tabNote);
      return;
    }
  }
}

function cancelButton(): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'secondary' }, 'Cancel');
  b.addEventListener('click', () => connection.cancel());
  return b;
}

// --- Search and XML view ----------------------------------------------------

async function runSearch(query: string, options: RawSearchOptions): Promise<void> {
  closeXml();
  searchView.searching();
  const seq = ++searchSeq;
  try {
    const { result, ms } = await worker.search(query, options);
    // An answer to an older query is dropped.
    if (seq !== searchSeq) return;
    lastSearch = { query, options, result, ms };
    searchView.show(result, ms);
  } catch (err) {
    if (seq === searchSeq) searchView.failed(err instanceof Error ? err.message : String(err));
  }
}

async function openXml(info: RawFileInfo, hit: Pick<RawLineHit, 'line' | 'column' | 'length'>): Promise<void> {
  const text = await worker.file(info.path);
  if (text === undefined) return;
  resultsScroll = searchView.results.scrollTop;
  openedFrom = document.activeElement instanceof HTMLElement && searchView.results.contains(document.activeElement) ? document.activeElement : undefined;
  searchView.element.hidden = true;
  xmlView.show({ info, text, line: hit.line, column: hit.column, length: hit.length });
}

function closeXml(): void {
  if (xmlView.element.hidden) return;
  xmlView.hide();
  searchView.element.hidden = false;
  searchView.results.scrollTop = resultsScroll;
  (openedFrom ?? searchView.results.querySelector<HTMLElement>('button.row'))?.focus({ preventScroll: true });
  openedFrom = undefined;
}

// --- Start ------------------------------------------------------------------

void platform.loadSettings().then((s) => {
  searchView.options = { matchCase: s.matchCase === true, wholeWord: s.wholeWord === true };
});
platform.onTargetChange(() => void connection.refreshTab());
void connection.refreshTab();
