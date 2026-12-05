// The results of a Raw XML search, as Lanescope shows them: file names
// first, then one group per file (the open app's files first, then each
// toolkit's), headed by the object the file holds (name and kind) and its
// path, each line with its number and the matches marked. A result opens
// the file in the XML view.

import type { RawFileInfo, RawFileResult, RawLineHit, RawNameHit, RawSearchResult } from 'lanescope-core/raw-search';
import { rawFileInfoText, rawFileTitle } from 'lanescope-core/search-text';
import { h, marked } from './dom';
import { group } from './resultGroup';

/** Files shown open; the rest start folded. */
export const OPEN_FILES = 10;

export type OpenRaw = (info: RawFileInfo, hit: Pick<RawLineHit, 'line' | 'column' | 'length'>) => void;

export function rawResults(result: RawSearchResult, open: OpenRaw): HTMLElement[] {
  const groups: HTMLElement[] = [];
  if (result.names.length > 0) groups.push(namesGroup(result.names, open));
  let toolkitShown = false;
  result.files.forEach((f, i) => {
    if (f.toolkit !== undefined && !toolkitShown) {
      toolkitShown = true;
      groups.push(h('h2', { class: 'divider' }, 'In toolkits'));
    }
    groups.push(fileGroup(f, i < OPEN_FILES, open));
  });
  return groups;
}

function namesGroup(names: RawNameHit[], open: OpenRaw): HTMLElement {
  const rows = names.map((n) => {
    const info = h('span', { class: 'muted row-info' }, n.field === 'path' ? (n.title !== undefined ? rawFileTitle(n) : '') : n.path);
    const content = [marked(n.parts, 'snippet'), ' ', info];
    if (!n.openable) return h('li', {}, h('div', { class: 'row binary', title: 'Not a text file' }, ...content, h('span', { class: 'muted' }, ' (binary)')));
    const row = h('button', { type: 'button', class: 'row', title: `Open ${n.path}` }, ...content);
    row.addEventListener('click', () => open(n, { line: 0, column: 0, length: 0 }));
    return h('li', {}, row);
  });
  return group({ title: `File names (${names.length})`, rows, open: true, kind: 'names' });
}

function fileGroup(file: RawFileResult, isOpen: boolean, open: OpenRaw): HTMLElement {
  const rows = file.lines.map((hit) => {
    const row = h(
      'button',
      { type: 'button', class: 'row', title: `Open ${file.path} at line ${hit.line}` },
      h('span', { class: 'ln', 'aria-label': `Line ${hit.line}` }, String(hit.line)),
      marked(hit.parts, 'snippet'),
      hit.matches > 1 ? h('span', { class: 'muted count', title: `${hit.matches} matches in this line` }, ` ×${hit.matches}`) : null,
    );
    row.addEventListener('click', () => open(file, hit));
    return h('li', {}, row);
  });
  return group({ title: rawFileTitle(file), subtitle: rawFileInfoText(file, false), rows, open: isOpen, kind: file.toolkit !== undefined ? 'toolkit' : 'app', count: file.hitCount });
}
