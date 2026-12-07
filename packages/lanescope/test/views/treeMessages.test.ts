// The messages between the Explorer trees and the viewer: "reveal" (host ->
// webview, a clicked tree item) and "selectionChanged" (webview -> host, the
// tree follows it), their checks, and what the session does with them and
// tells the trees after a render.

import { describe, expect, it } from 'vitest';
import type { ProcessPackage } from 'lanescope-core/model';
import { MAX_PATH_DEPTH } from 'lanescope-core/navigation';
import { isRevealMessage, parseWebviewMessage, type HostMessage } from '../../src/views/protocol';
import { ViewerSession, type RenderedState, type ViewerSelection } from '../../src/views/viewerSession';
import { BPD_ID, PRICE_SERVICE_ID, syntheticTwxPackage } from '../syntheticPackage';
import { BPD_ENTRY, editedTwxPackage, renameInBpd } from '../twxPairs';

describe('selectionChanged from the webview', () => {
  it('is accepted with a path and an optional node id', () => {
    expect(parseWebviewMessage({ type: 'selectionChanged', path: ['25.a', 'sub:x'], nodeId: 'n1' })).toEqual({ type: 'selectionChanged', path: ['25.a', 'sub:x'], nodeId: 'n1' });
    expect(parseWebviewMessage({ type: 'selectionChanged', path: ['25.a'] })).toEqual({ type: 'selectionChanged', path: ['25.a'] });
  });

  it('is refused with an empty or too deep path, a bad id or anything else in it', () => {
    const tooDeep = Array.from({ length: MAX_PATH_DEPTH + 1 }, (_, i) => `1.${i}`);
    for (const bad of [
      { type: 'selectionChanged', path: [] },
      { type: 'selectionChanged', path: tooDeep },
      { type: 'selectionChanged', path: 'a' },
      { type: 'selectionChanged', path: [''] },
      { type: 'selectionChanged', path: ['x'.repeat(257)] },
      { type: 'selectionChanged', path: ['a'], nodeId: 5 },
      { type: 'selectionChanged', path: ['a'], nodeId: '' },
      { type: 'selectionChanged', path: ['a'], script: 'x' },
    ]) {
      expect(parseWebviewMessage(bad)).toBeUndefined();
    }
  });
});

describe('reveal from the host', () => {
  it('is a level of a process or a service (exactly one), with sub-process levels and a node, or a business object', () => {
    expect(isRevealMessage({ type: 'reveal', target: { kind: 'level', processId: 'p', levelId: '25.p', below: ['sub:s'], nodeId: 'n' } })).toBe(true);
    expect(isRevealMessage({ type: 'reveal', target: { kind: 'level', serviceId: '1.s', levelId: '1.s', below: [] } })).toBe(true);
    expect(isRevealMessage({ type: 'reveal', target: { kind: 'dataType', name: 'Order' } })).toBe(true);
  });

  it('is dropped in any other shape', () => {
    for (const bad of [
      null,
      { type: 'reveal' },
      { type: 'reveal', target: { kind: 'level', levelId: '25.p', below: [] } },
      { type: 'reveal', target: { kind: 'level', processId: 'p', serviceId: '1.s', levelId: '25.p', below: [] } },
      { type: 'reveal', target: { kind: 'level', processId: 'p', below: [] } },
      { type: 'reveal', target: { kind: 'level', processId: 'p', levelId: '25.p', below: 'sub:s' } },
      { type: 'reveal', target: { kind: 'level', processId: 'p', levelId: '25.p', below: Array.from({ length: MAX_PATH_DEPTH }, () => 'sub:s') } },
      { type: 'reveal', target: { kind: 'level', processId: 'p', levelId: '25.p', below: [], nodeId: 3 } },
      { type: 'reveal', target: { kind: 'dataType', name: '' } },
      { type: 'reveal', target: { kind: 'other' } },
    ]) {
      expect(isRevealMessage(bad)).toBe(false);
    }
  });
});

/** A session on `pkg` that records what it posts, renders for the trees and hears of the selection. */
async function session(pkg: ProcessPackage, base?: ProcessPackage) {
  const posted: HostMessage[] = [];
  const rendered: RenderedState[] = [];
  const selections: ViewerSelection[] = [];
  const s = new ViewerSession({
    fileName: 'order.twx',
    load: async () => pkg,
    post: (m) => void posted.push(m),
    rendered: (state) => void rendered.push(state),
    selectionChanged: (selection) => void selections.push(selection),
    ...(base ? { comparer: { chooseBase: async () => '/work/base.twx', loadBase: async () => base, failed: () => undefined } } : {}),
  });
  return { s, posted, rendered, selections };
}

describe('the session and the trees', () => {
  it('sends a clicked item to the webview only once a diagram is drawn', async () => {
    const pkg = await syntheticTwxPackage();
    const { s, posted } = await session(pkg);
    const target = { kind: 'level' as const, serviceId: PRICE_SERVICE_ID, levelId: PRICE_SERVICE_ID, below: [], nodeId: 'svc_call' };
    expect(s.reveal(target)).toBe(false);
    await s.handleMessage({ type: 'ready' });
    expect(s.reveal(target)).toBe(true);
    expect(posted[posted.length - 1]).toEqual({ type: 'reveal', target });
    s.dispose();
    expect(s.reveal(target)).toBe(false);
  });

  it('tells the trees the package of every good render, and passes the selection on', async () => {
    const pkg = await syntheticTwxPackage();
    const { s, rendered, selections } = await session(pkg);
    await s.handleMessage({ type: 'ready' });
    expect(rendered).toHaveLength(1);
    expect(rendered[0].pkg).toBe(pkg);
    expect(rendered[0].rootProcessId).toBe(pkg.processes[0].id);
    expect(rendered[0].changes).toBeUndefined();
    expect(s.shownPackage).toBe(pkg);

    await s.handleMessage({ type: 'selectionChanged', path: [BPD_ID], nodeId: 'node_review' });
    expect(selections).toEqual([{ path: [BPD_ID], nodeId: 'node_review' }]);
    expect(s.currentSelection).toEqual({ path: [BPD_ID], nodeId: 'node_review' });
    // A message of another shape is dropped.
    await s.handleMessage({ type: 'selectionChanged', path: [] });
    expect(selections).toHaveLength(1);
  });

  it('gives the marks of the comparison while Highlight changes is on, none after it is turned off', async () => {
    const pkg = await editedTwxPackage({}, { [BPD_ENTRY]: renameInBpd('Review Order', 'Review Order Again') });
    const { s, rendered } = await session(pkg, await syntheticTwxPackage());
    await s.handleMessage({ type: 'ready' });
    await s.requestCompare();
    const marked = rendered[rendered.length - 1];
    expect(marked.changes?.processId).toBe(pkg.processes[0].id);
    const review = pkg.processes[0].nodes.find((n) => n.name === 'Review Order Again')!.id;
    expect(marked.changes?.marks[review]).toBe('changed');

    await s.handleMessage({ type: 'setOptions', options: { ...s.currentOptions, highlightChanges: false } });
    expect(rendered[rendered.length - 1].changes).toBeUndefined();
  });
});
