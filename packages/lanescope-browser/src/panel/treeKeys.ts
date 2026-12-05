// What a key does in the Explorer tree (WAI-ARIA tree view pattern), apart
// from the DOM: Up / Down to the previous / next visible item, Home / End,
// Right opens a closed item or goes to its first child, Left closes an open
// item or goes to its parent, Enter and Space activate (Details, or open
// and close an item that only groups).

export interface VisibleItem {
  id: string;
  expandable: boolean;
  expanded: boolean;
  /** The item that holds it; undefined for a root. */
  parent?: string;
}

export type TreeAction =
  | { kind: 'focus'; id: string }
  | { kind: 'expand'; id: string }
  | { kind: 'collapse'; id: string }
  | { kind: 'activate'; id: string }
  | { kind: 'none' };

/** The action of `key` on the item `current` of the visible items (in order, as drawn). */
export function treeKey(key: string, items: readonly VisibleItem[], current: string): TreeAction {
  const at = items.findIndex((i) => i.id === current);
  if (at < 0) return items.length > 0 && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key) ? { kind: 'focus', id: items[0].id } : { kind: 'none' };
  const item = items[at];
  switch (key) {
    case 'ArrowDown':
      return at + 1 < items.length ? { kind: 'focus', id: items[at + 1].id } : { kind: 'none' };
    case 'ArrowUp':
      return at > 0 ? { kind: 'focus', id: items[at - 1].id } : { kind: 'none' };
    case 'Home':
      return { kind: 'focus', id: items[0].id };
    case 'End':
      return { kind: 'focus', id: items[items.length - 1].id };
    case 'ArrowRight':
      if (!item.expandable) return { kind: 'none' };
      if (!item.expanded) return { kind: 'expand', id: item.id };
      return at + 1 < items.length && items[at + 1].parent === item.id ? { kind: 'focus', id: items[at + 1].id } : { kind: 'none' };
    case 'ArrowLeft':
      if (item.expandable && item.expanded) return { kind: 'collapse', id: item.id };
      return item.parent !== undefined ? { kind: 'focus', id: item.parent } : { kind: 'none' };
    case 'Enter':
    case ' ':
      return { kind: 'activate', id: item.id };
    default:
      return { kind: 'none' };
  }
}
