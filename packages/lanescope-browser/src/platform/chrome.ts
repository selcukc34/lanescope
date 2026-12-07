// The extension's side of Platform: the only module of the panel that calls
// chrome.*. It reads tab URLs and never a page's content; it asks for one
// origin at a time (optional host permissions).
//
// Without the "tabs" permission the browser shows Lanescope a tab's URL
// only for an origin it holds, or for the tab its toolbar button was clicked
// on (activeTab, until that tab navigates). The service worker passes that
// click on (./actionClick), so the panel knows the URL of a Designer tab on
// a BAW not allowed yet and can ask for it.

import type { TabUrl } from '../designer/designerUrl';
import { isActionClicked } from './actionClick';
import { originPattern, type Platform } from './platform';

const SETTINGS_KEY = 'settings';

/** True inside the extension (chrome.runtime.id is set only there). */
export function isExtension(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string';
}

export function chromePlatform(): Platform {
  const ownPrefix = chrome.runtime.getURL('');
  const isOwn = (t: chrome.tabs.Tab) => t.url !== undefined && t.url.startsWith(ownPrefix);
  /** URLs of tabs the toolbar button was clicked on, until they navigate or close. */
  const clicked = new Map<number, string>();
  const urlOf = (t: chrome.tabs.Tab): TabUrl => t.url ?? (t.id !== undefined ? clicked.get(t.id) : undefined) ?? { hidden: true };
  const listeners: Array<() => void> = [];
  const changed = () => {
    for (const l of listeners) l();
  };

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || !isActionClicked(message)) return;
    if (message.url !== undefined) clicked.set(message.tabId, message.url);
    changed();
  });
  chrome.tabs.onActivated.addListener(() => changed());
  // A tab's URL (where Lanescope may see it), or its loading (a navigation, also where it may not).
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.url !== undefined || change.status === 'loading') {
      clicked.delete(id);
      changed();
    }
  });
  chrome.tabs.onRemoved.addListener((id) => {
    clicked.delete(id);
    changed();
  });
  chrome.windows.onFocusChanged.addListener(() => changed());
  chrome.permissions.onAdded.addListener(() => changed());
  chrome.permissions.onRemoved.addListener(() => changed());

  return {
    kind: 'extension',
    async targetUrl() {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active && !isOwn(active)) return urlOf(active);
      // panel.html open in a tab of its own: the tab used last before it.
      const tabs = (await chrome.tabs.query({})).filter((t) => !isOwn(t) && (t.url === undefined || /^https?:/.test(t.url)));
      tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
      return tabs[0] ? urlOf(tabs[0]) : undefined;
    },
    onTargetChange(listener) {
      // Any tab: in a tab of its own, the panel follows a tab in the background.
      // The same branch again is not downloaded again (Connection.refreshTab).
      listeners.push(listener);
    },
    hasOrigin(origin) {
      return chrome.permissions.contains({ origins: [originPattern(origin)] });
    },
    async requestOrigin(origin) {
      try {
        return await chrome.permissions.request({ origins: [originPattern(origin)] });
      } catch {
        // An origin the manifest does not allow (http) cannot be requested.
        return false;
      }
    },
    async loadSettings() {
      const items = await chrome.storage.local.get([SETTINGS_KEY]);
      const value = items[SETTINGS_KEY];
      return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    },
    async saveSettings(values) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: values });
    },
    async loadStored(name) {
      return (await chrome.storage.local.get([name]))[name];
    },
    async saveStored(name, value) {
      await chrome.storage.local.set({ [name]: value });
    },
    async openPage(path) {
      // tabs.create needs no permission (only reading other tabs' URLs does).
      await chrome.tabs.create({ url: chrome.runtime.getURL(path) });
    },
  };
}
