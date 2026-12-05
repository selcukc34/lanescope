// The checks of the panel <-> worker messages: well-formed ones pass, anything else is dropped.

import { describe, expect, it } from 'vitest';
import { isItemRef, isPanelRequest, isWorkerReply } from '../src/protocol';

const REF = { kind: 'process', id: 'p1', target: { type: 'node', id: 'n1', levels: ['sub:a'] } };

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
  ])('drops %j', (m) => {
    expect(isWorkerReply(m)).toBe(false);
  });
});
