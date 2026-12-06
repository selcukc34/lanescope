// The line diff: Myers edit scripts, unified hunks with context, line ends,
// and the fallback past MAX_EDITS.

import { describe, expect, it } from 'vitest';
import { diffText, editScript, hunksOf, splitLines } from '../src/lineDiff';

const ops = (a: string[], b: string[]) => editScript(a, b).map((o) => `${o.op === 'added' ? '+' : o.op === 'removed' ? '-' : ' '}${o.text}`);

describe('splitLines', () => {
  it('normalises line ends and drops a final empty line', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\r\nb\rc\n')).toEqual(['a', 'b', 'c']);
    expect(splitLines('\n')).toEqual(['']);
  });
});

describe('editScript', () => {
  it('finds a shortest edit script', () => {
    expect(ops(['a', 'b', 'c', 'a', 'b', 'b', 'a'], ['c', 'b', 'a', 'b', 'a', 'c'])).toEqual(['-a', '-b', ' c', '+b', ' a', ' b', '-b', ' a', '+c']);
  });

  it('handles empty sides and equal texts', () => {
    expect(ops([], ['x'])).toEqual(['+x']);
    expect(ops(['x'], [])).toEqual(['-x']);
    expect(ops(['x', 'y'], ['x', 'y'])).toEqual([' x', ' y']);
  });

  it('turns every edit script back into the head text', () => {
    const cases: Array<[string, string]> = [
      ['a\nb\nc\nd\ne', 'a\nx\nc\ny\ne\nf'],
      ['1\n2\n3\n4\n5\n6\n7\n8', '8\n7\n6\n5\n4\n3\n2\n1'],
      ['same\nsame\nsame', 'same\nother\nsame\nsame'],
    ];
    for (const [a, b] of cases) {
      const script = editScript(splitLines(a), splitLines(b));
      expect(script.filter((o) => o.op !== 'removed').map((o) => o.text)).toEqual(splitLines(b));
      expect(script.filter((o) => o.op !== 'added').map((o) => o.text)).toEqual(splitLines(a));
    }
  });

  it('reports the whole middle replaced past the edit limit', () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`);
    const script = editScript(['head', ...a, 'tail'], ['head', ...b, 'tail'], 10);
    expect(script[0]).toEqual({ op: 'context', text: 'head' });
    expect(script.slice(1, 51).every((o) => o.op === 'removed')).toBe(true);
    expect(script.slice(51, 101).every((o) => o.op === 'added')).toBe(true);
    expect(script[101]).toEqual({ op: 'context', text: 'tail' });
  });
});

describe('hunks', () => {
  it('keeps three lines of context and joins close changes', () => {
    const base = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    const head = [...base];
    head[4] = 'changed 5';
    head[7] = 'changed 8';
    head[18] = 'changed 19';
    const hunks = hunksOf(editScript(base, head));
    expect(hunks.map((h) => [h.baseStart, h.baseLines, h.headStart, h.headLines])).toEqual([
      [2, 10, 2, 10],
      [16, 5, 16, 5],
    ]);
    expect(hunks[1].lines.map((l) => l.op)).toEqual(['context', 'context', 'context', 'removed', 'added', 'context']);
  });

  it('counts added and removed lines of a text', () => {
    expect(diffText('a\nb\n', 'a\nc\nd')).toMatchObject({ linesAdded: 2, linesRemoved: 1 });
    expect(diffText(undefined, 'x\ny')).toMatchObject({ linesAdded: 2, linesRemoved: 0, hunks: [{ baseStart: 1, baseLines: 0, headStart: 1, headLines: 2 }] });
    expect(diffText('same', 'same').hunks).toEqual([]);
  });
});
