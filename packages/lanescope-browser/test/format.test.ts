// The panel's text helpers and the XML view's line arithmetic.

import { describe, expect, it } from 'vitest';
import { fileSubtitle, fileTitle, formatBytes, formatClock, formatDuration, progressText, sourceLine, splitPath } from '../src/format';
import { lineText, MAX_SHOWN_LINE, scrollTopFor, shownLine, visibleRange } from '../src/panel/xmlLines';

describe('format', () => {
  it('writes sizes, durations and times', () => {
    expect([formatBytes(900), formatBytes(2048), formatBytes(15.5 * 1024 * 1024)]).toEqual(['900 B', '2 KB', '15.5 MB']);
    expect([formatDuration(450), formatDuration(3240)]).toEqual(['450 ms', '3.2 s']);
    expect(formatClock(new Date(2026, 0, 1, 9, 5))).toBe('09:05');
    expect(sourceLine('Downloaded', new Date(2026, 0, 1, 14, 30), 14.8 * 1024 * 1024, 3200)).toBe('Downloaded 14:30 · 14.8 MB · 3.2 s');
  });

  it('writes download progress with and without a total', () => {
    expect(progressText(7 * 1024 * 1024, 14 * 1024 * 1024)).toBe('Downloading… 50% (7.0 MB of 14.0 MB)');
    expect(progressText(3 * 1024 * 1024)).toBe('Downloading… 3.0 MB');
  });

  it('names files as result heads do', () => {
    expect(splitPath('toolkits/a.zip!/objects/1.x.xml')).toEqual({ dir: 'toolkits/a.zip!/objects/', name: '1.x.xml' });
    expect(fileTitle({ path: 'objects/1.x.xml', title: 'Price Order', kind: 'Service flow' })).toBe('Price Order — Service flow');
    expect(fileTitle({ path: 'objects/1.x.xml' })).toBe('1.x.xml');
    expect(fileSubtitle({ path: 'toolkits/a.zip!/objects/1.y.xml', toolkit: 'Kit' })).toBe('Toolkit: Kit · toolkits/a.zip!/objects/1.y.xml');
  });
});

describe('XML view lines', () => {
  it('draws the lines in view and some around them', () => {
    expect(visibleRange(0, 180, 1000, 18, 5)).toEqual({ first: 0, last: 15 });
    expect(visibleRange(1800, 180, 1000, 18, 5)).toEqual({ first: 95, last: 115 });
    expect(visibleRange(17_900, 180, 1000, 18, 5)).toEqual({ first: 989, last: 1000 });
    expect(visibleRange(0, 180, 0)).toEqual({ first: 0, last: 0 });
  });

  it('puts the result line a third down the view', () => {
    expect(scrollTopFor(0, 300)).toBe(0);
    expect(scrollTopFor(100, 300, 18)).toBe(1700);
  });

  it('gives a line without its line break', () => {
    const text = 'a\r\nbb\ncc\rd';
    const starts = [0, 3, 6, 9];
    expect([0, 1, 2, 3].map((i) => lineText(text, starts, i))).toEqual(['a', 'bb', 'cc', 'd']);
  });

  it('marks the match; cuts a very long line around it', () => {
    expect(shownLine('<a>name</a>', { column: 3, length: 4 })).toEqual({ text: '<a>name</a>', mark: { start: 3, end: 7 } });
    expect(shownLine('<a/>')).toEqual({ text: '<a/>' });
    const long = `${'x'.repeat(10_000)}NEEDLE${'y'.repeat(10_000)}`;
    const cut = shownLine(long, { column: 10_000, length: 6 });
    expect(cut.text.startsWith('…')).toBe(true);
    expect(cut.text.endsWith('…')).toBe(true);
    expect(cut.text.slice(cut.mark!.start, cut.mark!.end)).toBe('NEEDLE');
    expect(cut.text.length).toBeLessThanOrEqual(MAX_SHOWN_LINE + 2);
    const head = shownLine(long);
    expect(head.text).toBe(`${'x'.repeat(MAX_SHOWN_LINE)}…`);
  });
});
