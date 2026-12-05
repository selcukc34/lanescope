// The panel's way back: what Details and the XML view were opened over,
// as a stack. The tab (Search or Explorer) is the bottom; each Details or
// XML view opened from there goes on top; Back takes the top off and shows
// what is under it again. Pure (the DOM is main.ts's).

/** Most views kept; the oldest go first. */
export const MAX_DEPTH = 50;

export class Navigator<T> {
  private stack: T[] = [];

  constructor(private readonly max = MAX_DEPTH) {}

  get top(): T | undefined {
    return this.stack[this.stack.length - 1];
  }

  get depth(): number {
    return this.stack.length;
  }

  push(entry: T): void {
    this.stack.push(entry);
    if (this.stack.length > this.max) this.stack.splice(0, this.stack.length - this.max);
  }

  /** Takes the top off; the entry to show now, or undefined for the tab. */
  back(): T | undefined {
    this.stack.pop();
    return this.top;
  }

  clear(): void {
    this.stack = [];
  }
}
