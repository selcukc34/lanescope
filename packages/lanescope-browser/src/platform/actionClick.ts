// The toolbar button, without the "tabs" permission: a click on it gives
// Lanescope the tab it was clicked on (activeTab), its URL included. The
// service worker (../background.ts) opens the side panel and tells the
// panel which tab that was and its URL; the panel uses that URL for the
// tab until the tab navigates. Only the extension itself can send this
// message (no content script, no externally_connectable).

export const ACTION_CLICKED = 'lanescope:action-clicked';

export interface ActionClicked {
  type: typeof ACTION_CLICKED;
  tabId: number;
  url?: string;
}

export function isActionClicked(m: unknown): m is ActionClicked {
  if (m === null || typeof m !== 'object') return false;
  const r = m as Record<string, unknown>;
  return r.type === ACTION_CLICKED && typeof r.tabId === 'number' && Number.isInteger(r.tabId) && (r.url === undefined || (typeof r.url === 'string' && r.url.length <= 8192));
}

/** The part of chrome.* the service worker uses (a fake one in tests). */
export interface BackgroundApi {
  sidePanel: {
    setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
    open(options: { windowId: number }): Promise<void>;
  };
  action: { onClicked: { addListener(cb: (tab: { id?: number; url?: string; windowId: number }) => void): void } };
  runtime: { sendMessage(message: ActionClicked): Promise<unknown> };
}

/**
 * The service worker's work: the toolbar button opens the side panel (at
 * once, while the click counts as the user's gesture) and passes the tab on.
 */
export function installBackground(api: BackgroundApi): void {
  api.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
  api.action.onClicked.addListener((tab) => {
    api.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
    if (tab.id === undefined) return;
    // No panel listening yet (it is opening): it reads the tab itself, which activeTab now shows it.
    api.runtime.sendMessage({ type: ACTION_CLICKED, tabId: tab.id, ...(tab.url !== undefined ? { url: tab.url } : {}) }).catch(() => undefined);
  });
}
