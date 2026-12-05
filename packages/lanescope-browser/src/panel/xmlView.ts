// The read-only XML view of one file of the open .twx: line numbers, the
// result's line in view and marked, long lines scrolling sideways. Only the
// lines in view are in the DOM (a file can have 100 000 lines). Text is set
// as text nodes; nothing is parsed or run.

import { lineStartsOf, type RawFileInfo } from 'lanescope-core/raw-search';
import { rawFileInfoText, rawFileTitle } from 'lanescope-core/search-text';
import { h, replace } from './dom';
import { LINE_HEIGHT, lineText, MAX_SHOWN_LINE, scrollTopFor, shownLine, visibleRange } from './xmlLines';

export interface XmlTarget {
  info: RawFileInfo;
  text: string;
  /** 1-based line of the result; 0 when the file is opened from its name. */
  line: number;
  /** Where the match is in that line as written; length 0: no mark. */
  column: number;
  length: number;
}

export class XmlView {
  readonly element: HTMLElement;
  private readonly title = h('h2', { class: 'xml-title' });
  private readonly subtitle = h('p', { class: 'xml-subtitle muted' });
  private readonly lineInfo = h('span', { class: 'xml-line-info muted' });
  private readonly scroller = h('div', { class: 'xml-scroll', tabindex: 0, role: 'region', 'aria-label': 'File content' });
  private readonly inner = h('div', { class: 'xml-inner' });
  private readonly copyPath = h('button', { type: 'button', class: 'secondary' }, 'Copy path');
  private readonly copyLine = h('button', { type: 'button', class: 'secondary' }, 'Copy line');
  private target: XmlTarget | undefined;
  private starts: number[] = [];
  private frame = 0;
  private drawn = { first: -1, last: -1 };

  constructor(onBack: () => void) {
    const back = h('button', { type: 'button', class: 'back' }, '← Back');
    back.addEventListener('click', onBack);
    this.copyPath.addEventListener('click', () => void this.copy(this.copyPath, this.target?.info.path ?? ''));
    this.copyLine.addEventListener('click', () => {
      const t = this.target;
      if (t && t.line > 0) void this.copy(this.copyLine, lineText(t.text, this.starts, t.line - 1));
    });
    this.scroller.append(this.inner);
    this.scroller.addEventListener('scroll', () => this.schedule());
    this.element = h(
      'section',
      { class: 'xml-view', hidden: true, 'aria-label': 'XML view' },
      h('div', { class: 'xml-bar view-bar' }, back, h('span', { class: 'spacer' }), this.copyPath, this.copyLine),
      h('div', { class: 'xml-head' }, this.title, this.subtitle, this.lineInfo),
      this.scroller,
    );
    this.element.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onBack();
      }
    });
  }

  show(target: XmlTarget): void {
    this.target = target;
    this.starts = lineStartsOf(target.text);
    replace(this.title, rawFileTitle(target.info));
    replace(this.subtitle, rawFileInfoText(target.info, false));
    replace(this.lineInfo, target.line > 0 ? `Line ${target.line} of ${this.starts.length}` : `${this.starts.length} lines`);
    this.copyLine.hidden = target.line <= 0;
    const digits = String(this.starts.length).length;
    let longest = 0;
    for (let i = 0; i < this.starts.length; i++) {
      const end = i + 1 < this.starts.length ? this.starts[i + 1] : target.text.length;
      longest = Math.max(longest, Math.min(end - this.starts[i], MAX_SHOWN_LINE + 2));
    }
    this.inner.style.height = `${this.starts.length * LINE_HEIGHT}px`;
    this.inner.style.minWidth = `calc(${digits + 2}ch + ${longest}ch + 2rem)`;
    this.inner.style.setProperty('--gutter', `${digits + 1}ch`);
    this.element.hidden = false;
    this.drawn = { first: -1, last: -1 };
    replace(this.inner);
    const line = Math.max(0, target.line - 1);
    this.scroller.scrollTop = target.line > 0 ? scrollTopFor(line, this.scroller.clientHeight) : 0;
    this.draw();
    // The match in view sideways: a few characters before it.
    const ch = this.charWidth();
    this.scroller.scrollLeft = target.length > 0 ? Math.max(0, (target.column - 20) * ch) : 0;
    this.scroller.focus({ preventScroll: true });
  }

  hide(): void {
    this.element.hidden = true;
    this.target = undefined;
    replace(this.inner);
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const t = this.target;
    if (!t) return;
    const { first, last } = visibleRange(this.scroller.scrollTop, this.scroller.clientHeight || 600, this.starts.length);
    if (first === this.drawn.first && last === this.drawn.last) return;
    this.drawn = { first, last };
    const rows: HTMLElement[] = [];
    for (let i = first; i < last; i++) {
      const isTarget = i === t.line - 1;
      const shown = shownLine(lineText(t.text, this.starts, i), isTarget ? { column: t.column, length: t.length } : undefined);
      const code = h('span', { class: 'xml-code' });
      if (shown.mark) {
        code.append(shown.text.slice(0, shown.mark.start), h('mark', {}, shown.text.slice(shown.mark.start, shown.mark.end)), shown.text.slice(shown.mark.end));
      } else {
        code.append(shown.text);
      }
      const row = h('div', { class: `xml-line${isTarget ? ' target' : ''}` }, h('span', { class: 'xml-ln', 'aria-hidden': 'true' }, String(i + 1)), code);
      row.style.top = `${i * LINE_HEIGHT}px`;
      rows.push(row);
    }
    replace(this.inner, ...rows);
  }

  private charWidth(): number {
    const probe = h('span', { class: 'xml-code xml-probe' }, '0000000000');
    this.inner.append(probe);
    const w = probe.getBoundingClientRect().width / 10;
    probe.remove();
    return w > 0 ? w : 7;
  }

  private async copy(button: HTMLButtonElement, text: string): Promise<void> {
    const label = button.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copy failed';
    }
    setTimeout(() => (button.textContent = label), 1200);
  }
}
