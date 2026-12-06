// Line diff of two texts: Myers' O(ND) algorithm ("An O(ND) Difference
// Algorithm and Its Variations", 1986) over lines, after the common head and
// tail are cut, and unified hunks with 3 lines of context. Written here
// rather than taken from a package: a few dozen lines, no licence question,
// nothing added to the browser bundle.
//
// The trace keeps, for each edit distance d, only the diagonals -d-1..d+1
// it can reach, so memory grows with D² (not D × (N + M)). Past MAX_EDITS
// edits the diff gives up and reports every line removed and added.

import type { Hunk, HunkLine } from './types';

/** Most edits the line diff looks for before reporting the whole text replaced. */
export const MAX_EDITS = 2000;

/** Lines of context around each change in a hunk. */
export const CONTEXT_LINES = 3;

/** Line ends normalised to "\n". */
export function normalizeLineEnds(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** The lines of a text ("" has none; a final line end does not start another line). */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = normalizeLineEnds(text).split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export interface LineDiff {
  linesAdded: number;
  linesRemoved: number;
  hunks: Hunk[];
}

type Op = { op: HunkLine['op']; text: string };

/** The edits that turn `a` into `b`: equal lines as context, the rest removed or added. */
export function editScript(a: string[], b: string[], maxEdits = MAX_EDITS): Op[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const middleA = a.slice(head, a.length - tail);
  const middleB = b.slice(head, b.length - tail);
  const context = (lines: string[]): Op[] => lines.map((text) => ({ op: 'context', text }));
  const middle = myers(middleA, middleB, maxEdits) ?? [
    ...middleA.map((text): Op => ({ op: 'removed', text })),
    ...middleB.map((text): Op => ({ op: 'added', text })),
  ];
  return [...context(a.slice(0, head)), ...middle, ...context(a.slice(a.length - tail))];
}

/** Myers' greedy algorithm with backtracking; undefined when it needs more than maxEdits edits. */
function myers(a: string[], b: string[], maxEdits: number): Op[] | undefined {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ op: 'added', text }));
  if (m === 0) return a.map((text) => ({ op: 'removed', text }));
  // v[k] for diagonal k = x - y is the furthest x reached; stored with an offset.
  const max = n + m;
  const v = new Array<number>(2 * max + 3).fill(0);
  const at = (k: number) => k + max + 1;
  /** trace[d]: v over diagonals -d-1..d+1 at the start of step d. */
  const trace: number[][] = [];
  let found = -1;
  for (let d = 0; d <= Math.min(max, maxEdits); d++) {
    trace.push(v.slice(at(-d - 1), at(d + 1) + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[at(k - 1)] < v[at(k + 1)]) ? v[at(k + 1)] : v[at(k - 1)] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[at(k)] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return undefined;

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const row = trace[d];
    const get = (k: number) => row[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
    const prevX = get(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ op: 'context', text: a[x - 1] });
      x--;
      y--;
    }
    if (x === prevX) ops.push({ op: 'added', text: b[prevY] });
    else ops.push({ op: 'removed', text: a[prevX] });
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push({ op: 'context', text: a[x - 1] });
    x--;
    y--;
  }
  return ops.reverse();
}

/** Unified hunks of an edit script, with `context` lines around each change. */
export function hunksOf(ops: Op[], context = CONTEXT_LINES): Hunk[] {
  const hunks: Hunk[] = [];
  const changed = ops.map((o, i) => (o.op === 'context' ? -1 : i)).filter((i) => i >= 0);
  if (changed.length === 0) return hunks;
  // Line numbers before each op.
  const baseLine: number[] = [];
  const headLine: number[] = [];
  let bl = 1;
  let hl = 1;
  for (const o of ops) {
    baseLine.push(bl);
    headLine.push(hl);
    if (o.op !== 'added') bl++;
    if (o.op !== 'removed') hl++;
  }
  let i = 0;
  while (i < changed.length) {
    const start = Math.max(0, changed[i] - context);
    let end = changed[i];
    while (i + 1 < changed.length && changed[i + 1] - end <= 2 * context + 1) end = changed[++i];
    i++;
    const stop = Math.min(ops.length - 1, end + context);
    const lines = ops.slice(start, stop + 1).map((o) => ({ op: o.op, text: o.text }));
    hunks.push({
      baseStart: baseLine[start],
      baseLines: lines.filter((l) => l.op !== 'added').length,
      headStart: headLine[start],
      headLines: lines.filter((l) => l.op !== 'removed').length,
      lines,
    });
  }
  return hunks;
}

/** The line diff of two texts (either may be missing: an added or removed script). */
export function diffText(before: string | undefined, after: string | undefined): LineDiff {
  const ops = editScript(splitLines(before ?? ''), splitLines(after ?? ''));
  return {
    linesAdded: ops.filter((o) => o.op === 'added').length,
    linesRemoved: ops.filter((o) => o.op === 'removed').length,
    hunks: hunksOf(ops),
  };
}
