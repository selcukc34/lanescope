// The toolbar button without the "tabs" permission: the service worker
// opens the side panel at once and passes the clicked tab on; the panel
// takes only well-formed messages.

import { describe, expect, it } from 'vitest';
import { ACTION_CLICKED, installBackground, isActionClicked, type ActionClicked, type BackgroundApi } from '../src/platform/actionClick';

function fakeApi() {
  const calls: string[] = [];
  const sent: ActionClicked[] = [];
  let click: ((tab: { id?: number; url?: string; windowId: number }) => void) | undefined;
  const api: BackgroundApi = {
    sidePanel: {
      setPanelBehavior: async (b) => void calls.push(`behavior:${b.openPanelOnActionClick}`),
      open: async (o) => void calls.push(`open:${o.windowId}`),
    },
    action: { onClicked: { addListener: (cb) => (click = cb) } },
    runtime: {
      sendMessage: async (m) => {
        calls.push('send');
        sent.push(m);
        // No panel open yet: Chrome rejects the message; the worker does not mind.
        throw new Error('Could not establish connection. Receiving end does not exist.');
      },
    },
  };
  return { api, calls, sent, click: (tab: { id?: number; url?: string; windowId: number }) => click!(tab) };
}

describe('installBackground', () => {
  it('opens the side panel on a click, then passes the tab and its URL on', async () => {
    const f = fakeApi();
    installBackground(f.api);
    expect(f.calls).toEqual(['behavior:false']);
    f.click({ id: 7, url: 'https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=2063.syn', windowId: 3 });
    await Promise.resolve();
    // open first: it must run while the click is the user's gesture.
    expect(f.calls).toEqual(['behavior:false', 'open:3', 'send']);
    expect(f.sent).toEqual([{ type: ACTION_CLICKED, tabId: 7, url: 'https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=2063.syn' }]);
    f.click({ windowId: 4 });
    expect(f.calls.slice(3)).toEqual(['open:4']);
  });
});

describe('isActionClicked', () => {
  it('takes the worker\'s message only', () => {
    expect(isActionClicked({ type: ACTION_CLICKED, tabId: 1, url: 'https://a.test/' })).toBe(true);
    expect(isActionClicked({ type: ACTION_CLICKED, tabId: 1 })).toBe(true);
    for (const m of [null, 'x', { type: ACTION_CLICKED }, { type: ACTION_CLICKED, tabId: 1.5 }, { type: ACTION_CLICKED, tabId: 1, url: 3 }, { type: ACTION_CLICKED, tabId: 1, url: 'x'.repeat(9000) }, { type: 'other', tabId: 1 }]) {
      expect(isActionClicked(m)).toBe(false);
    }
  });
});
