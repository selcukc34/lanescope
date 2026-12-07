// The checks of the panel <-> worker messages: well-formed ones pass, anything else is dropped.

import { describe, expect, it } from 'vitest';
import { isItemRef, isPanelRequest, isWorkerReply } from '../src/protocol';

const REF = { kind: 'process', id: 'p1', target: { type: 'node', id: 'n1', levels: ['sub:a'] } };
const SNAP = { kind: 'snapshot', appId: '2066.a', snapshotId: '2064.s', name: '1.0', trackId: '2063.b', trackName: 'Main' };
const SUMMARY = {
  app: 'A',
  snapshots: '1.0',
  base: 'b',
  head: 'h',
  status: 'changed',
  rows: [],
  countsNote: '',
  objectsLine: '',
  toolkits: [],
  issues: 0,
  groups: [{ label: 'Services', objects: [{ id: '1.x', kind: 'Service flow', name: 'S', status: 'changed', lines: [{ text: 'l', link: { objectId: '1.y', ref: REF } }], calledBy: [], ref: REF }] }],
  hasChanges: true,
  includeToolkits: false,
};

describe('isPanelRequest', () => {
  it('takes every request the panel sends', () => {
    expect(isPanelRequest({ type: 'load', id: 1, bytes: new ArrayBuffer(2), name: 'a.twx' })).toBe(true);
    expect(isPanelRequest({ type: 'search', id: 2, query: 'x', options: { matchCase: false, wholeWord: true } })).toBe(true);
    expect(isPanelRequest({ type: 'file', id: 3, path: 'objects/a.xml' })).toBe(true);
    expect(isPanelRequest({ type: 'keywordSearch', id: 4, query: 'x', includeToolkits: true })).toBe(true);
    expect(isPanelRequest({ type: 'details', id: 5, ref: REF, query: 'order' })).toBe(true);
    expect(isPanelRequest({ type: 'details', id: 5, ref: { kind: 'dataType', id: 'Order', target: { type: 'dataType', name: 'Order' } } })).toBe(true);
    expect(isPanelRequest({ type: 'callers', id: 6, ref: { kind: 'service', id: '1.x' } })).toBe(true);
    expect(isPanelRequest({ type: 'treeRoots', id: 7, tree: 'calledBy' })).toBe(true);
    expect(isPanelRequest({ type: 'treeChildren', id: 8, tree: 'contents', node: 'contents/processes' })).toBe(true);
    expect(isPanelRequest({ type: 'showXml', id: 9, ref: { kind: 'process', id: 'p1', target: { type: 'root' } } })).toBe(true);
    expect(isPanelRequest({ type: 'baseline', id: 10, key: 'k', baseline: SNAP, cache: true })).toBe(true);
    expect(isPanelRequest({ type: 'baseline', id: 10, key: 'k', baseline: SNAP, cache: true, bytes: new ArrayBuffer(1), headAppId: '2066.a' })).toBe(true);
    expect(isPanelRequest({ type: 'baseline', id: 10, key: 'k', baseline: SNAP, cache: true, fresh: true })).toBe(true);
    expect(isPanelRequest({ type: 'baseline', id: 10, key: 'k', baseline: { kind: 'track', appId: 'a', trackId: 't', trackName: 'T' }, cache: false })).toBe(true);
    expect(isPanelRequest({ type: 'baseline', id: 10, key: 'k', baseline: { kind: 'file', name: 'a.twx' }, cache: false })).toBe(true);
    expect(isPanelRequest({ type: 'compare', id: 11, includeToolkits: false })).toBe(true);
    expect(isPanelRequest({ type: 'report', id: 12 })).toBe(true);
    expect(isPanelRequest({ type: 'clearCache', id: 13 })).toBe(true);
    expect(isPanelRequest({ type: 'cacheInfo', id: 14 })).toBe(true);
  });

  it.each([
    [null],
    ['load'],
    [{ type: 'load', id: 1, bytes: [1, 2], name: 'a' }],
    [{ type: 'load', id: 1, bytes: new ArrayBuffer(1) }],
    [{ type: 'load', id: -1, bytes: new ArrayBuffer(1), name: 'a' }],
    [{ type: 'search', id: 1, query: 'x' }],
    [{ type: 'search', id: 1, query: 1, options: { matchCase: false, wholeWord: false } }],
    [{ type: 'search', id: 1, query: 'x', options: { matchCase: 'no', wholeWord: false } }],
    [{ type: 'file', id: 1.5, path: 'a' }],
    [{ type: 'keywordSearch', id: 1, query: 'x' }],
    [{ type: 'details', id: 1, ref: { kind: 'activity', id: 'x' } }],
    [{ type: 'details', id: 1, ref: { kind: 'process', id: 'x', target: { type: 'node', id: 'n' } } }],
    [{ type: 'details', id: 1, ref: REF, query: 3 }],
    [{ type: 'callers', id: 1, ref: { kind: 'service' } }],
    [{ type: 'treeRoots', id: 1, tree: 'files' }],
    [{ type: 'treeChildren', id: 1, tree: 'calls' }],
    [{ type: 'showXml', id: 1, ref: { kind: 'process', id: 'x'.repeat(3000) } }],
    [{ type: 'eval', id: 1, code: '1' }],
    [{ type: 'baseline', id: 1, key: 'k', baseline: SNAP }],
    [{ type: 'baseline', id: 1, key: 'k', baseline: { ...SNAP, snapshotId: 1 }, cache: true }],
    [{ type: 'baseline', id: 1, key: 'k', baseline: { kind: 'url', url: 'https://x' }, cache: true }],
    [{ type: 'baseline', id: 1, key: 'k', baseline: SNAP, cache: true, bytes: [1] }],
    [{ type: 'compare', id: 1 }],
    [{ type: 'baseline', id: 1, key: 'k', baseline: SNAP, cache: true, fresh: 'yes' }],
  ])('drops %j', (m) => {
    expect(isPanelRequest(m)).toBe(false);
  });

  it('checks an item ref and its target', () => {
    expect(isItemRef(REF)).toBe(true);
    expect(isItemRef({ kind: 'service', id: '1.x', target: { type: 'flow', id: 'f', levels: [] } })).toBe(true);
    expect(isItemRef({ kind: 'service', id: '1.x', target: { type: 'flow', id: 'f', levels: [1] } })).toBe(false);
    expect(isItemRef({ kind: 'service', id: '1.x', target: { type: 'other' } })).toBe(false);
  });
});

describe('isWorkerReply', () => {
  const summary = { files: 1, toolkits: 0, chars: 1, identity: {}, ms: 1, rawMs: 1, model: { unavailable: 'x', ms: 1 } };

  it('takes every reply the worker sends', () => {
    expect(isWorkerReply({ type: 'loaded', id: 1, summary })).toBe(true);
    expect(isWorkerReply({ type: 'searched', id: 1, result: { files: [], names: [] }, ms: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'file', id: 1, path: 'a' })).toBe(true);
    expect(isWorkerReply({ type: 'file', id: 1, path: 'a', text: 'x' })).toBe(true);
    expect(isWorkerReply({ type: 'keywordSearched', id: 1, result: { objects: [] }, ms: 1, indexMs: 2 })).toBe(true);
    expect(isWorkerReply({ type: 'details', id: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'details', id: 1, details: { ref: REF, name: 'n', fields: [] } })).toBe(true);
    expect(isWorkerReply({ type: 'callers', id: 1, callers: [{ ownerId: 'p', nodeId: 'n', name: 'x' }] })).toBe(true);
    expect(isWorkerReply({ type: 'tree', id: 1, nodes: [{ id: 'a', label: 'A', icon: 'group', expandable: true }] })).toBe(true);
    expect(isWorkerReply({ type: 'xml', id: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'xml', id: 1, target: { info: { path: 'a' }, line: 2, column: 0, length: 1 }, text: 'x' })).toBe(true);
    expect(isWorkerReply({ type: 'failed', id: 1, message: 'm' })).toBe(true);
    expect(isWorkerReply({ type: 'baseline', id: 1, ready: true, fromCache: false, ms: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'compared', id: 1, summary: SUMMARY, ms: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'report', id: 1, reportId: 'r', ms: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'cache', id: 1, entries: 0, bytes: 0 })).toBe(true);
  });

  it.each([
    [undefined],
    [{ type: 'loaded', id: 1 }],
    [{ type: 'loaded', id: 1, summary: { files: 1, identity: {} } }],
    [{ type: 'searched', id: 1, result: {}, ms: 1 }],
    [{ type: 'file', id: 1, path: 'a', text: 3 }],
    [{ type: 'keywordSearched', id: 1, result: { objects: {} }, ms: 1 }],
    [{ type: 'details', id: 1, details: { ref: { kind: 'x', id: 'a' }, name: 'n', fields: [] } }],
    [{ type: 'callers', id: 1, callers: [{ ownerId: 1 }] }],
    [{ type: 'tree', id: 1, nodes: [{ id: 'a', label: 'A', icon: 'group' }] }],
    [{ type: 'xml', id: 1, target: { info: { path: 'a' }, line: 2 } }],
    [{ type: 'failed', id: 'x', message: 'm' }],
    [{ type: 'other', id: 1 }],
    [{ type: 'baseline', id: 1, ready: 'yes', fromCache: false, ms: 1 }],
    [{ type: 'compared', id: 1, summary: { ...SUMMARY, groups: [{ label: 'S', objects: [{ id: 1 }] }] }, ms: 1 }],
    [{ type: 'compared', id: 1, summary: { ...SUMMARY, groups: [{ label: 'S', objects: [{ ...SUMMARY.groups[0].objects[0], lines: [{ text: 1 }] }] }] }, ms: 1 }],
    [{ type: 'report', id: 1, ms: 1 }],
    [{ type: 'cache', id: 1, entries: '1', bytes: 0 }],
  ])('drops %j', (m) => {
    expect(isWorkerReply(m)).toBe(false);
  });
});
