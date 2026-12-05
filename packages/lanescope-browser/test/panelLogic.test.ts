// The DOM-free parts of the panel: the keys of the Explorer tree and the
// way back from Details and the XML view.

import { describe, expect, it } from 'vitest';
import { Navigator } from '../src/panel/navigator';
import { treeKey, type VisibleItem } from '../src/panel/treeKeys';

// root (open) > group (open) > leaf, other; root2 (closed)
const items: VisibleItem[] = [
  { id: 'root', expandable: true, expanded: true },
  { id: 'group', expandable: true, expanded: true, parent: 'root' },
  { id: 'leaf', expandable: false, expanded: false, parent: 'group' },
  { id: 'other', expandable: false, expanded: false, parent: 'root' },
  { id: 'root2', expandable: true, expanded: false },
];

describe('treeKey', () => {
  it('moves up and down the visible items, to the first and the last', () => {
    expect(treeKey('ArrowDown', items, 'group')).toEqual({ kind: 'focus', id: 'leaf' });
    expect(treeKey('ArrowUp', items, 'group')).toEqual({ kind: 'focus', id: 'root' });
    expect(treeKey('ArrowUp', items, 'root')).toEqual({ kind: 'none' });
    expect(treeKey('ArrowDown', items, 'root2')).toEqual({ kind: 'none' });
    expect(treeKey('Home', items, 'leaf')).toEqual({ kind: 'focus', id: 'root' });
    expect(treeKey('End', items, 'leaf')).toEqual({ kind: 'focus', id: 'root2' });
  });

  it('opens and closes with Right and Left, and goes to a child or the parent', () => {
    expect(treeKey('ArrowRight', items, 'root2')).toEqual({ kind: 'expand', id: 'root2' });
    expect(treeKey('ArrowRight', items, 'group')).toEqual({ kind: 'focus', id: 'leaf' });
    expect(treeKey('ArrowRight', items, 'leaf')).toEqual({ kind: 'none' });
    expect(treeKey('ArrowLeft', items, 'group')).toEqual({ kind: 'collapse', id: 'group' });
    expect(treeKey('ArrowLeft', items, 'leaf')).toEqual({ kind: 'focus', id: 'group' });
    expect(treeKey('ArrowLeft', items, 'root2')).toEqual({ kind: 'none' });
  });

  it('activates with Enter and Space; ignores other keys and unknown items', () => {
    expect(treeKey('Enter', items, 'leaf')).toEqual({ kind: 'activate', id: 'leaf' });
    expect(treeKey(' ', items, 'root')).toEqual({ kind: 'activate', id: 'root' });
    expect(treeKey('a', items, 'root')).toEqual({ kind: 'none' });
    expect(treeKey('ArrowDown', items, 'gone')).toEqual({ kind: 'focus', id: 'root' });
    expect(treeKey('Enter', items, 'gone')).toEqual({ kind: 'none' });
  });
});

describe('Navigator', () => {
  it('goes back through what was opened, to the tab at the bottom', () => {
    const nav = new Navigator<string>();
    nav.push('details A');
    nav.push('details B');
    nav.push('xml B');
    expect(nav.depth).toBe(3);
    expect(nav.back()).toBe('details B');
    expect(nav.back()).toBe('details A');
    expect(nav.back()).toBeUndefined();
    expect(nav.back()).toBeUndefined();
  });

  it('keeps the newest views only, and empties', () => {
    const nav = new Navigator<number>(3);
    for (let i = 1; i <= 5; i++) nav.push(i);
    expect([nav.depth, nav.top]).toEqual([3, 5]);
    expect([nav.back(), nav.back(), nav.back()]).toEqual([4, 3, undefined]);
    nav.push(9);
    nav.clear();
    expect(nav.top).toBeUndefined();
  });
});
