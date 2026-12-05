// The pure part of the XML view (./xmlView): which lines are drawn for a
// scroll position, and how a very long line is cut so the match stays in view.

/** Height of one line of the XML view in px (panel.css: .xml-line). */
export const LINE_HEIGHT = 18;
/** Lines drawn above and below the visible ones. */
export const OVERSCAN = 30;
/** Longest part of one line drawn; minified files can have lines of megabytes. */
export const MAX_SHOWN_LINE = 4000;

/** First and last (exclusive) 0-based line to draw. */
export function visibleRange(scrollTop: number, viewHeight: number, lineCount: number, lineHeight = LINE_HEIGHT, overscan = OVERSCAN): { first: number; last: number } {
  const first = Math.max(0, Math.floor(scrollTop / lineHeight) - overscan);
  const last = Math.min(lineCount, Math.ceil((scrollTop + viewHeight) / lineHeight) + overscan);
  return { first, last: Math.max(first, last) };
}

export interface ShownLine {
  /** Text drawn (with "…" where it was cut). */
  text: string;
  /** Where the match is in `text`, when it is drawn. */
  mark?: { start: number; end: number };
}

/**
 * What is drawn of a line: the whole line when it is short; else
 * MAX_SHOWN_LINE characters, starting a little before the match when there is one.
 */
export function shownLine(line: string, match?: { column: number; length: number }, max = MAX_SHOWN_LINE): ShownLine {
  const markOf = (offset: number) =>
    match && match.length > 0 && match.column >= offset && match.column + match.length <= offset + max
      ? { start: match.column - offset, end: match.column - offset + match.length }
      : undefined;
  if (line.length <= max) {
    const mark = match && match.length > 0 ? { start: match.column, end: Math.min(line.length, match.column + match.length) } : undefined;
    return mark ? { text: line, mark } : { text: line };
  }
  const from = match && match.column > max / 2 ? Math.min(match.column - 200, line.length - max) : 0;
  const before = from > 0 ? '…' : '';
  const mark = markOf(from);
  const text = before + line.slice(from, from + max) + (from + max < line.length ? '…' : '');
  return mark ? { text, mark: { start: mark.start + before.length, end: mark.end + before.length } } : { text };
}

/** The line text without its line break. */
export function lineText(text: string, starts: readonly number[], line: number): string {
  let end = line + 1 < starts.length ? starts[line + 1] : text.length;
  while (end > starts[line] && (text.charCodeAt(end - 1) === 10 || text.charCodeAt(end - 1) === 13)) end--;
  return text.slice(starts[line], end);
}

/** Where to scroll so `line` (0-based) is a third down the view. */
export function scrollTopFor(line: number, viewHeight: number, lineHeight = LINE_HEIGHT): number {
  return Math.max(0, line * lineHeight - Math.floor(viewHeight / 3));
}
