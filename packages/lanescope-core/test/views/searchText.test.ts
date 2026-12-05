// The texts of search results both UIs show (Lanescope's webview and the
// browser extension's panel).

import { describe, expect, it } from 'vitest';
import { calledByText, callerWhere, groupIcon, objectIcon, pillCategory, rawFileInfoText, rawFileKind, rawFileTitle, splitRawPath } from '../../src/views/searchText';

describe('search-text', () => {
  it('names a file of the Raw XML search by the object it holds, else by its file name', () => {
    expect(splitRawPath('toolkits/a.zip!/objects/1.y.xml')).toEqual({ dir: 'toolkits/a.zip!/objects/', name: '1.y.xml' });
    expect(splitRawPath('package.xml')).toEqual({ dir: '', name: 'package.xml' });
    expect(rawFileTitle({ path: 'objects/1.y.xml', title: 'Approve Order', kind: 'Service flow' })).toBe('Approve Order — Service flow');
    expect(rawFileTitle({ path: 'objects/1.y.xml', title: 'Approve Order' })).toBe('Approve Order — Object');
    expect(rawFileTitle({ path: 'META-INF/package.xml' })).toBe('package.xml');
    expect(rawFileKind({})).toBe('Object');
  });

  it('says where a file is: its toolkit and path, or its object when the path is shown', () => {
    const f = { path: 'toolkits/a.zip!/objects/1.y.xml', title: 'Rate', kind: 'Service flow', toolkit: 'Utilities' };
    expect(rawFileInfoText(f, false)).toBe('Toolkit: Utilities · toolkits/a.zip!/objects/1.y.xml');
    expect(rawFileInfoText(f, true)).toBe('Rate — Service flow · Toolkit: Utilities');
    expect(rawFileInfoText({ path: 'objects/x.xml' }, false)).toBe('objects/x.xml');
  });

  it('says where a caller is and what calls an object', () => {
    expect(callerWhere({ via: 'process', ownerName: 'Order' })).toBe('in Process: Order');
    expect(callerWhere({ via: 'service', ownerName: 'Price' })).toBe('in Service: Price');
    const caller = (via: 'process' | 'service', ownerName: string) => ({ via, ownerName, ownerId: 'x', nodeId: 'n', name: 'n', levels: [], level: { below: [] } });
    expect(calledByText({ kind: 'service', calledBy: [caller('process', 'Order'), caller('process', 'Order'), caller('service', 'Price')] })).toBe('called by Order, Service: Price');
    expect(calledByText({ kind: 'service', calledBy: [] })).toBe('not called');
    expect(calledByText({ kind: 'process', calledBy: [] })).toBeUndefined();
    expect(calledByText({ kind: 'process' })).toBeUndefined();
  });

  it('sorts field labels into pill categories and picks icons', () => {
    expect(['Name', 'Script', 'Loop condition', 'Condition', 'Input mapping', 'Field', 'Lane', 'Calls', 'Binding', 'Variable'].map(pillCategory)).toEqual([
      'name',
      'script',
      'script',
      'condition',
      'mapping',
      'field',
      'setting',
      'call',
      'coach',
      'data',
    ]);
    expect(objectIcon({ kind: 'service', label: 'Client-side human service' })).toBe('humanService');
    expect(objectIcon({ kind: 'service', label: 'Service flow' })).toBe('service');
    const process = { kind: 'process' as const, label: 'Process' };
    expect(groupIcon({ target: { type: 'node', id: 'a', levels: [] }, kind: 'Script task' }, process)).toBe('scriptTask');
    expect(groupIcon({ target: { type: 'flow', id: 'f', levels: [] }, kind: 'Sequence flow' }, process)).toBe('flow');
    expect(groupIcon({ target: { type: 'root' }, kind: 'Process' }, process)).toBe('process');
  });
});
