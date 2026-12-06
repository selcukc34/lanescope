// The rows of a code diff: line numbers, folds of unchanged stretches, and
// the side-by-side pairing.

import { diffText } from 'twx-diff';
import { describe, expect, it } from 'vitest';
import { codeRows, MIN_FOLD, splitRows, type CodeRow } from '../src/codeRows';

const lines = (n: number, change?: Record<number, string>) => Array.from({ length: n }, (_, i) => change?.[i + 1] ?? `line ${i + 1}`).join('\n');
const script = (before: string | undefined, after: string | undefined) => ({ before, after, hunks: diffText(before, after).hunks });
const shape = (rows: CodeRow[]) => rows.map((r) => (r.kind === 'fold' ? `fold ${r.lines.length}` : `${r.op[0]} ${r.base ?? '-'} ${r.head ?? '-'}`));

describe('code rows', () => {
  it('folds the unchanged stretches before and after a change', () => {
    const rows = codeRows(script(lines(20), lines(20, { 10: 'changed' })));
    expect(shape(rows)).toEqual(['fold 6', 'c 7 7', 'c 8 8', 'c 9 9', 'r 10 -', 'a - 10', 'c 11 11', 'c 12 12', 'c 13 13', 'fold 7']);
    const folds = rows.filter((r): r is Extract<CodeRow, { kind: 'fold' }> => r.kind === 'fold');
    expect(folds[0].lines[0]).toEqual({ text: 'line 1', base: 1, head: 1 });
    expect(folds[1].lines[6]).toEqual({ text: 'line 20', base: 20, head: 20 });
  });

  it('keeps line numbers apart once lines were added, and shows short stretches', () => {
    const before = lines(12);
    const after = ['new 0', ...before.split('\n').slice(0, 5), 'new 6', ...before.split('\n').slice(5)].join('\n');
    const rows = codeRows(script(before, after));
    expect(shape(rows)[0]).toBe('a - 1');
    const last = rows[rows.length - 1];
    expect(last.kind === 'fold' ? last.lines[last.lines.length - 1] : last).toEqual({ text: 'line 12', base: 12, head: 14 });
    expect(rows.filter((r) => r.kind === 'fold').every((r) => r.kind === 'fold' && r.lines.length >= MIN_FOLD)).toBe(true);
  });

  it('shows a whole added or removed script', () => {
    expect(shape(codeRows(script(undefined, 'a\nb')))).toEqual(['a - 1', 'a - 2']);
    expect(shape(codeRows(script('a\nb', undefined)))).toEqual(['r 1 -', 'r 2 -']);
  });

  it('shows the hunks alone when the whole texts were left out', () => {
    const s = script(lines(30), lines(30, { 5: 'x', 25: 'y' }));
    const rows = codeRows({ hunks: s.hunks });
    expect(shape(rows).filter((r) => r.startsWith('fold'))).toEqual(['fold 0', 'fold 0']);
  });

  it('pairs removed and added lines side by side', () => {
    const rows = splitRows(codeRows(script('a\nb\nc', 'a\nB\nB2\nc')));
    expect(rows.map((r) => (r.kind === 'fold' ? 'fold' : `${r.left?.op ?? '-'}:${r.left?.line ?? ''}|${r.right?.op ?? '-'}:${r.right?.line ?? ''}`))).toEqual([
      'context:1|context:1',
      'removed:2|added:2',
      '-:|added:3',
      'context:3|context:4',
    ]);
  });
});
