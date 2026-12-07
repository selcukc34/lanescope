// The side panel (panel.html): the source of the data (the branch open in
// Process Designer, or a .twx file), its state, and three tabs: Search
// (Keyword or Raw XML), Explorer (Contents, Calls, Called by) and Changes
// (the branch compared with a snapshot). A result, an Explorer item or a
// changed object opens Details or the XML view over the tab; Back
// returns (./navigator). Works in the side panel, in a tab of the
// extension, and as a plain page (then only "Open a .twx file…").

import type { RawFileInfo, RawLineHit } from 'lanescope-core/raw-search';
import { INDEXING_TOOLKITS, type SearchCaller } from 'lanescope-core/search';
import { formatBytes, formatDuration, progressText, sourceLine } from '../format';
import { MAX_EXPORT_BYTES } from '../limits';
import { chromePlatform, isExtension } from '../platform/chrome';
import { pagePlatform } from '../platform/page';
import type { ItemDetails, ItemRef, LoadSummary, XmlTarget } from '../protocol';
import { ChangesController, type Head } from './changes';
import { ChangesView } from './changesView';
import { Connection, type ConnectionState, type Source } from './connection';
import { DetailsView } from './detailsView';
import { h, replace } from './dom';
import { ExplorerView } from './explorerView';
import { Navigator } from './navigator';
import { QuickList } from './quickList';
import { SearchView, type SearchSettings } from './searchView';
import { WorkerClient } from './workerClient';
import { XmlView } from './xmlView';

const platform = isExtension() ? chromePlatform() : pagePlatform();
const worker = new WorkerClient(new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
const connection = new Connection({
  platform,
  fetch: (url, init) => fetch(url, init),
  process: (bytes, name) => worker.load(bytes, name),
  maxBytes: MAX_EXPORT_BYTES,
});

const changes = new ChangesController({ fetch: (url, init) => fetch(url, init), worker, platform, maxBytes: MAX_EXPORT_BYTES });

// --- Layout -----------------------------------------------------------------

const header = h('header', { class: 'source' });
const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
const quickList = new QuickList();
const fileInput = h('input', { type: 'file', accept: '.twx,.zip', hidden: true, 'aria-hidden': 'true' });
const openFileButton = h('button', { type: 'button', class: 'secondary' }, 'Open a .twx file…');
const toolbar = h('div', { class: 'toolbar' }, openFileButton, fileInput);
const empty = h('p', { class: 'empty muted' }, 'Lanescope downloads the branch open in Process Designer with your BAW session and searches it here. Nothing leaves your browser.');

type Tab = 'search' | 'explorer' | 'changes';
const TABS: readonly Tab[] = ['search', 'explorer', 'changes'];
/** What is shown over the tab: Details of an item, or a file in the XML view. `from` takes the focus back on Back. */
type View =
  | { kind: 'details'; ref: ItemRef; query?: string; details?: ItemDetails; callers: SearchCaller[]; from?: HTMLElement }
  | { kind: 'xml'; target: XmlTarget; text: string; from?: HTMLElement };

let tab: Tab = 'search';
const nav = new Navigator<View>();
let lastSearch: { query: string; settings: SearchSettings } | undefined;
/** Bumped by every search; an older answer is dropped. */
let searchSeq = 0;
/** Bumped by every Details or XML view opened; a slower older one is dropped. */
let viewSeq = 0;
let toolkitsIndexed = false;
let model: LoadSummary['model'] | undefined;

const searchView = new SearchView({
  search: (query, settings) => void runSearch(query, settings),
  settingsChanged: (s) => void platform.saveSettings({ ...s }),
  openRaw: (info, hit) => void openRaw(info, hit),
  details: (ref, query) => void openDetails(ref, query),
});
const explorerView = new ExplorerView({
  roots: (tree) => worker.treeRoots(tree),
  children: (tree, id) => worker.treeChildren(tree, id),
  details: (node) => {
    if (node.ref) void openDetails(node.ref);
  },
});
const detailsView = new DetailsView({
  back: () => back(),
  details: (ref, query) => void openDetails(ref, query),
  showXml: (ref) => void showXml(ref),
});
const xmlView = new XmlView(() => back());
const changesView = new ChangesView({
  choose: (b) => void changes.choose(b),
  chooseFile: (name, bytes) => void changes.chooseFile(name, bytes),
  relist: () => void changes.listChoices(),
  includeToolkits: (v) => void changes.setIncludeToolkits(v),
  reload: () => void changes.reload(),
  cancel: () => changes.cancel(),
  clearCache: () => void changes.clearCache(),
  openReport: (link) => void changes.openReport(link),
  details: (ref) => void openDetails(ref),
});
changes.onChange((s) => changesView.render(s));
changesView.render(changes.current);

const tabButtons = new Map<Tab, HTMLButtonElement>();
const tabList = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Lanescope' });
for (const [name, label] of [['search', 'Search'], ['explorer', 'Explorer'], ['changes', 'Changes']] as const) {
  const b = h('button', { type: 'button', role: 'tab', class: 'tab', id: `tab-${name}`, 'aria-controls': `panel-${name}`, 'aria-selected': String(name === tab), tabindex: name === tab ? 0 : -1 }, label);
  b.addEventListener('click', () => void selectTab(name));
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const other = TABS[(TABS.indexOf(name) + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    void selectTab(other).then(() => tabButtons.get(other)?.focus());
  });
  tabButtons.set(name, b);
  tabList.append(b);
}
searchView.element.id = 'panel-search';
searchView.element.setAttribute('role', 'tabpanel');
searchView.element.setAttribute('aria-labelledby', 'tab-search');
explorerView.element.id = 'panel-explorer';
explorerView.element.setAttribute('role', 'tabpanel');
explorerView.element.setAttribute('aria-labelledby', 'tab-explorer');
explorerView.element.hidden = true;
changesView.element.id = 'panel-changes';
changesView.element.setAttribute('role', 'tabpanel');
changesView.element.setAttribute('aria-labelledby', 'tab-changes');
changesView.element.hidden = true;
const main = h('main', { class: 'work' }, tabList, searchView.element, explorerView.element, changesView.element, detailsView.element, xmlView.element);

document.body.append(h('div', { class: 'app' }, header, status, quickList.element, toolbar, empty, main));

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
  quickList.show(s.activity.kind === 'downloading' || s.activity.kind === 'reading' ? s.quickList : undefined);
  const ready = s.source !== undefined;
  empty.hidden = ready || s.activity.kind !== 'idle';
  main.hidden = !ready;
  searchView.setEnabled(ready && s.activity.kind !== 'reading');
  if (s.source !== shownSource) {
    shownSource = s.source;
    nav.clear();
    showView(undefined);
    toolkitsIndexed = false;
    model = s.source?.summary.model;
    searchView.setModel(model);
    explorerView.reset(model?.unavailable);
    void changes.setHead(headOf(s.source));
    if (s.source) {
      if (tab === 'explorer') void explorerView.show();
      // New data: the last query runs again on it.
      if (lastSearch) void runSearch(lastSearch.query, { ...lastSearch.settings, ...(model?.unavailable !== undefined ? { scope: 'raw' as const } : {}) });
      else if (tab === 'search') searchView.focus();
    } else {
      lastSearch = undefined;
      searchView.clear();
    }
  }
}

/** The open export, for Changes. */
function headOf(src: Source | undefined): Head | undefined {
  if (!src) return undefined;
  if (src.kind === 'baw') {
    return {
      kind: 'baw',
      origin: src.target.origin,
      base: src.target.base,
      appId: src.app.id,
      appName: src.app.name,
      trackId: src.target.containerRef,
      ...(src.branchName ? { trackName: src.branchName } : {}),
    };
  }
  const appId = src.summary.identity.projectId;
  return { kind: 'file', name: src.name, ...(appId ? { appId } : {}) };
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
  const m = s.model;
  const read = `${s.files} files (${s.toolkits} toolkits) read in ${formatDuration(s.ms)}, ${formatBytes(s.chars)} of text`;
  const objects = m.unavailable !== undefined ? 'no model: Raw XML search only' : `${m.processes} processes, ${m.services} services, ${m.dataTypes} business objects`;
  return `${read}; ${objects}${src.kind === 'baw' ? `; app found with ${src.resolvedBy}` : ''}`;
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

// --- Tabs, Details and the XML view -------------------------------------------

async function selectTab(next: Tab): Promise<void> {
  nav.clear();
  tab = next;
  for (const [name, b] of tabButtons) {
    b.setAttribute('aria-selected', String(name === next));
    b.tabIndex = name === next ? 0 : -1;
  }
  showView(undefined);
  if (next === 'changes') await changes.show();
  else changes.hide();
  if (next === 'explorer') await explorerView.show();
}

/** Shows a view over the tab, or the tab itself. */
function showView(view: View | undefined): void {
  const overlay = view !== undefined;
  tabList.hidden = overlay;
  searchView.element.hidden = overlay || tab !== 'search';
  explorerView.element.hidden = overlay || tab !== 'explorer';
  changesView.element.hidden = overlay || tab !== 'changes';
  if (view?.kind !== 'details') detailsView.hide();
  if (view?.kind !== 'xml') xmlView.hide();
  if (view?.kind === 'details') {
    if (view.details) detailsView.show(view.details, view.callers);
    else detailsView.missing();
  } else if (view?.kind === 'xml') {
    xmlView.show({ ...view.target, text: view.text });
  }
}

/** The element with the focus, to take it back there on Back. */
function focusedElement(): HTMLElement | undefined {
  return document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined;
}

function push(view: View): void {
  nav.push(view);
  showView(view);
}

async function openDetails(ref: ItemRef, query?: string): Promise<void> {
  const seq = ++viewSeq;
  const from = focusedElement();
  try {
    const [details, callers] = await Promise.all([worker.details(ref, query), worker.callers(ref)]);
    if (seq !== viewSeq) return;
    push({ kind: 'details', ref, ...(query !== undefined ? { query } : {}), ...(details ? { details } : {}), callers, ...(from ? { from } : {}) });
  } catch (err) {
    if (seq === viewSeq) searchView.failed(err instanceof Error ? err.message : String(err));
  }
}

async function showXml(ref: ItemRef): Promise<void> {
  const seq = ++viewSeq;
  const from = focusedElement();
  const r = await worker.showXml(ref);
  if (seq !== viewSeq || !r) return;
  push({ kind: 'xml', target: r.target, text: r.text, ...(from ? { from } : {}) });
}

async function openRaw(info: RawFileInfo, hit: Pick<RawLineHit, 'line' | 'column' | 'length'>): Promise<void> {
  const seq = ++viewSeq;
  const from = focusedElement();
  const text = await worker.file(info.path);
  if (seq !== viewSeq || text === undefined) return;
  push({ kind: 'xml', target: { info, line: hit.line, column: hit.column, length: hit.length }, text, ...(from ? { from } : {}) });
}

/** Back: the view under the top one (or the tab), the focus where it was. */
function back(): void {
  const from = nav.top?.from;
  viewSeq++;
  const view = nav.back();
  showView(view);
  if (from?.isConnected && from.offsetParent !== null) from.focus({ preventScroll: false });
  else if (!view && tab === 'search') searchView.focusResults();
  else if (!view && tab === 'changes') changesView.focus();
  else if (!view) explorerView.focus();
}

// --- Search -------------------------------------------------------------------

/** Runs a search in the Search tab (also on new data while another tab or view is shown: its results wait there). */
async function runSearch(query: string, settings: SearchSettings): Promise<void> {
  const keyword = settings.scope === 'keyword' && model?.unavailable === undefined;
  searchView.searching(keyword && settings.includeToolkits && !toolkitsIndexed && (model?.unavailable === undefined ? model?.toolkits ?? 0 : 0) > 0 ? INDEXING_TOOLKITS : 'Searching…');
  const seq = ++searchSeq;
  try {
    if (keyword) {
      const { result, ms, indexMs } = await worker.keywordSearch(query, settings.includeToolkits);
      if (seq !== searchSeq) return;
      if (indexMs !== undefined) toolkitsIndexed = true;
      lastSearch = { query, settings };
      searchView.showKeyword(result, ms, indexMs);
    } else {
      const { result, ms } = await worker.search(query, { matchCase: settings.matchCase, wholeWord: settings.wholeWord });
      // An answer to an older query is dropped.
      if (seq !== searchSeq) return;
      lastSearch = { query, settings };
      searchView.showRaw(result, ms);
    }
  } catch (err) {
    if (seq === searchSeq) searchView.failed(err instanceof Error ? err.message : String(err));
  }
}

// --- Start ------------------------------------------------------------------

void platform.loadSettings().then((s) => {
  searchView.settings = {
    matchCase: s.matchCase === true,
    wholeWord: s.wholeWord === true,
    includeToolkits: s.includeToolkits === true,
    scope: s.scope === 'raw' ? 'raw' : 'keyword',
  };
});
platform.onTargetChange(() => void connection.refreshTab());
void connection.refreshTab();
