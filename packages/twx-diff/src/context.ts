// What comparing one pair of objects needs: both sides, and the object
// matching, through which an app reference of the base is compared with one
// of the head.

import type { TwxRef } from 'twx-kit/core';
import type { Side } from './side';

export class PairContext {
  constructor(
    readonly base: Side,
    readonly head: Side,
    /** Base object id → head object id, for every pair of objects. */
    readonly objectsToHead: ReadonlyMap<string, string>,
  ) {}

  /** A base refKey in the head's terms: an app object through the object matching. */
  mapKey(baseKey: string): string {
    if (!baseKey.startsWith('app:')) return baseKey;
    const id = baseKey.slice(4);
    const head = this.objectsToHead.get(id);
    return head !== undefined ? `app:${head}` : `app-unpaired:${id}`;
  }

  /** True when two references name the same object (both missing counts as the same). */
  sameRef(b: TwxRef | undefined, h: TwxRef | undefined): boolean {
    if (!b || !h) return !b && !h;
    return this.mapKey(this.base.refKey(b)) === this.head.refKey(h);
  }
}
