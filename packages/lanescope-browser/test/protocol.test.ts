// The checks of the panel <-> worker messages: well-formed ones pass, anything else is dropped.

import { describe, expect, it } from 'vitest';
import { isPanelRequest, isWorkerReply } from '../src/protocol';

describe('isPanelRequest', () => {
  it('takes load, search and file requests', () => {
    expect(isPanelRequest({ type: 'load', id: 1, bytes: new ArrayBuffer(2) })).toBe(true);
    expect(isPanelRequest({ type: 'search', id: 2, query: 'x', options: { matchCase: false, wholeWord: true } })).toBe(true);
    expect(isPanelRequest({ type: 'file', id: 3, path: 'objects/a.xml' })).toBe(true);
  });

  it.each([
    [null],
    ['load'],
    [{ type: 'load', id: 1, bytes: [1, 2] }],
    [{ type: 'load', id: -1, bytes: new ArrayBuffer(1) }],
    [{ type: 'search', id: 1, query: 'x' }],
    [{ type: 'search', id: 1, query: 1, options: { matchCase: false, wholeWord: false } }],
    [{ type: 'search', id: 1, query: 'x', options: { matchCase: 'no', wholeWord: false } }],
    [{ type: 'file', id: 1.5, path: 'a' }],
    [{ type: 'eval', id: 1, code: '1' }],
  ])('drops %j', (m) => {
    expect(isPanelRequest(m)).toBe(false);
  });
});

describe('isWorkerReply', () => {
  it('takes loaded, searched, file and failed replies', () => {
    expect(isWorkerReply({ type: 'loaded', id: 1, summary: { files: 1, toolkits: 0, chars: 1, identity: {}, ms: 1 } })).toBe(true);
    expect(isWorkerReply({ type: 'searched', id: 1, result: { files: [], names: [] }, ms: 1 })).toBe(true);
    expect(isWorkerReply({ type: 'file', id: 1, path: 'a' })).toBe(true);
    expect(isWorkerReply({ type: 'file', id: 1, path: 'a', text: 'x' })).toBe(true);
    expect(isWorkerReply({ type: 'failed', id: 1, message: 'm' })).toBe(true);
  });

  it.each([[undefined], [{ type: 'loaded', id: 1 }], [{ type: 'searched', id: 1, result: {}, ms: 1 }], [{ type: 'file', id: 1, path: 'a', text: 3 }], [{ type: 'failed', id: 'x', message: 'm' }], [{ type: 'other', id: 1 }]])(
    'drops %j',
    (m) => {
      expect(isWorkerReply(m)).toBe(false);
    },
  );
});
