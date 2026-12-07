// The code diff of a script: unified (both line numbers, then the line) or
// side by side (base left, head right), added and removed lines coloured,
// unchanged stretches between the changes folded behind a button.

import type { ScriptChange } from 'twx-diff';
import { codeRows, splitRows, type CodeRow, type SplitRow } from '../codeRows';
import { badge, button, h, type Child } from './dom';

export type CodeMode = 'unified' | 'split';

const sign = (op: string) => (op === 'added' ? '+' : op === 'removed' ? '−' : ' ');

function foldRow(lines: Array<{ text: string; base: number; head: number }>, columns: number, expand: (rows: HTMLTableRowElement[]) => void, mode: CodeMode): HTMLTableRowElement {
  const label = lines.length > 0 ? `Show ${lines.length} unchanged line${lines.length === 1 ? '' : 's'}` : 'Lines not in the report';
  const cell = h('td', { colspan: columns });
  const row = h('tr', { class: 'fold' }, cell);
  if (lines.length === 0) {
    cell.append(label);
    return row;
  }
  cell.append(
    button(label, () => {
      const rows = lines.map((l) =>
        mode === 'unified'
          ? h('tr', { class: 'context' }, h('td', { class: 'ln' }, String(l.base)), h('td', { class: 'ln' }, String(l.head)), h('td', { class: 'sign' }, ' '), h('td', {}, l.text))
          : h('tr', { class: 'context' }, h('td', { class: 'ln' }, String(l.base)), h('td', {}, l.text), h('td', { class: 'ln' }, String(l.head)), h('td', {}, l.text)),
      );
      expand(rows);
    }),
  );
  return row;
}

function unifiedTable(rows: CodeRow[]): HTMLTableElement {
  const body = h('tbody');
  for (const r of rows) {
    if (r.kind === 'fold') {
      const fold = foldRow(r.lines, 4, (lines) => fold.replaceWith(...lines), 'unified');
      body.append(fold);
      continue;
    }
    body.append(
      h(
        'tr',
        { class: r.op },
        h('td', { class: 'ln' }, r.base !== undefined ? String(r.base) : ''),
        h('td', { class: 'ln' }, r.head !== undefined ? String(r.head) : ''),
        h('td', { class: 'sign', 'aria-hidden': 'true' }, sign(r.op)),
        h('td', {}, r.text),
      ),
    );
  }
  return h('table', { class: 'code unified' }, body);
}

function splitTable(rows: SplitRow[]): HTMLTableElement {
  const body = h('tbody');
  for (const r of rows) {
    if (r.kind === 'fold') {
      const fold = foldRow(r.lines, 4, (lines) => fold.replaceWith(...lines), 'split');
      body.append(fold);
      continue;
    }
    const side = (l: { text: string; line: number; op: string } | undefined): Child[] =>
      l ? [h('td', { class: `ln ${l.op}` }, String(l.line)), h('td', { class: l.op }, l.text)] : [h('td', { class: 'ln' }), h('td')];
    const tr = h('tr', {});
    tr.append(...(side(r.left).filter(Boolean) as Node[]), ...(side(r.right).filter(Boolean) as Node[]));
    body.append(tr);
  }
  return h('table', { class: 'code split' }, body);
}

/** One script's code diff, with its location (a link to the element that holds it, when `reveal` is given). */
export function scriptBlock(script: ScriptChange, where: string, mode: CodeMode, reveal?: () => void): HTMLElement {
  const what = script.status === 'added' ? 'Script added' : script.status === 'removed' ? 'Script removed' : 'Script changed';
  const location = reveal ? button(where, reveal, { class: 'link', title: 'Show in the diagram' }) : h('span', {}, where);
  const rows = codeRows(script);
  return h(
    'section',
    { class: 'code-block' },
    h('div', { class: 'code-head' }, badge(script.status), h('strong', {}, what), location, h('span', { class: 'muted' }, `+${script.linesAdded} −${script.linesRemoved}`), script.language ? h('span', { class: 'muted' }, script.language) : null),
    h('div', { class: 'code-scroll' }, mode === 'unified' ? unifiedTable(rows) : splitTable(splitRows(rows))),
  );
}
