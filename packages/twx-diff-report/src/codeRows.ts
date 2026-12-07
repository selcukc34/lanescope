// The rows of a script's code diff, as the page shows it: every line of both
// texts in order, with its line numbers, and the unchanged stretches between
// twx-diff's hunks as folds (shown on request). Pure, no DOM.
//
// twx-diff gives the whole text of each side and unified hunks with three
// lines of context; the lines between two hunks (and before the first, after
// the last) are equal on both sides, so the base's lines fill them.

import type { Hunk, ScriptChange } from 'twx-diff';

export type CodeRow =
  | { kind: 'line'; op: 'context' | 'added' | 'removed'; text: string; base?: number; head?: number }
  | { kind: 'fold'; lines: Array<{ text: string; base: number; head: number }> };

/** Lines of a text as twx-diff splits them ("" has none; a final line end starts no line). */
export function textLines(text: string | undefined): string[] {
  if (text === undefined || text === '') return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Shorter unchanged stretches than this are shown, not folded. */
export const MIN_FOLD = 4;

/**
 * The rows of a script change. Without the whole texts (left out for the
 * size limit) only the hunks are shown, with a fold of no lines between
 * them standing for what is not known.
 */
export function codeRows(script: Pick<ScriptChange, 'before' | 'after' | 'hunks'>): CodeRow[] {
  const base = textLines(script.before);
  const known = script.before !== undefined || script.after !== undefined;
  const rows: CodeRow[] = [];
  let b = 1;
  let h = 1;
  const gap = (until: number) => {
    const lines: Array<{ text: string; base: number; head: number }> = [];
    while (b < until) lines.push({ text: base[b - 1] ?? '', base: b++, head: h++ });
    if (lines.length === 0) return;
    if (lines.length < MIN_FOLD) for (const l of lines) rows.push({ kind: 'line', op: 'context', ...l });
    else rows.push({ kind: 'fold', lines });
  };
  script.hunks.forEach((hunk: Hunk, i) => {
    if (known) gap(hunk.baseStart);
    else if (i > 0 || hunk.baseStart > 1) rows.push({ kind: 'fold', lines: [] });
    b = hunk.baseStart;
    h = hunk.headStart;
    for (const l of hunk.lines) {
      if (l.op === 'context') rows.push({ kind: 'line', op: 'context', text: l.text, base: b++, head: h++ });
      else if (l.op === 'removed') rows.push({ kind: 'line', op: 'removed', text: l.text, base: b++ });
      else rows.push({ kind: 'line', op: 'added', text: l.text, head: h++ });
    }
  });
  if (known) gap(base.length + 1);
  return rows;
}

/** A row of the side-by-side view: a base line on the left, a head line on the right (either may be missing). */
export type SplitRow =
  | { kind: 'pair'; left?: { text: string; line: number; op: 'context' | 'removed' }; right?: { text: string; line: number; op: 'context' | 'added' } }
  | { kind: 'fold'; lines: Array<{ text: string; base: number; head: number }> };

/** The rows side by side: removed and added lines of one change paired line by line. */
export function splitRows(rows: CodeRow[]): SplitRow[] {
  const out: SplitRow[] = [];
  let removed: Array<{ text: string; line: number }> = [];
  let added: Array<{ text: string; line: number }> = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const l = removed[i];
      const r = added[i];
      out.push({ kind: 'pair', ...(l ? { left: { ...l, op: 'removed' as const } } : {}), ...(r ? { right: { ...r, op: 'added' as const } } : {}) });
    }
    removed = [];
    added = [];
  };
  for (const row of rows) {
    if (row.kind === 'fold') {
      flush();
      out.push(row);
    } else if (row.op === 'removed') {
      removed.push({ text: row.text, line: row.base! });
    } else if (row.op === 'added') {
      added.push({ text: row.text, line: row.head! });
    } else {
      flush();
      out.push({ kind: 'pair', left: { text: row.text, line: row.base!, op: 'context' }, right: { text: row.text, line: row.head!, op: 'context' } });
    }
  }
  flush();
  return out;
}
