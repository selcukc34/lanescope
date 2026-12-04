// The extension's side of Platform: the only module of the panel that calls
// chrome.*. It reads tab URLs (the "tabs" permission) and never a page's
// content; it asks for one origin at a time (optional host permissions).

import { originPattern, type Platform } from './platform';

const SETTINGS_KEY = 'settings';

/** True inside the extension (chrome.runtime.id is set only there). */
export function isExtension(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string';
}

export function chromePlatform(): Platform {
  const ownPrefix = chrome.runtime.getURL('');
  const isOwn = (t: chrome.tabs.Tab) => t.url !== undefined && t.url.startsWith(ownPrefix);
  return {
    kind: 'extension',
    async targetUrl() {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active && !isOwn(active)) return active.url;
      // panel.html open in a tab of its own: the web page used last before it.
      const tabs = (await chrome.tabs.query({})).filter((t) => !isOwn(t) && t.url !== undefined && /^https?:/.test(t.url));
      tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
      return tabs[0]?.url;
    },
    onTargetChange(listener) {
      chrome.tabs.onActivated.addListener(() => listener());
      // Any tab's URL: in a tab of its own, the panel follows a tab in the background.
      // The same branch again is not downloaded again (Connection.refreshTab).
      chrome.tabs.onUpdated.addListener((_id, change) => {
        if (change.url !== undefined) listener();
      });
      chrome.tabs.onRemoved.addListener(() => listener());
      chrome.windows.onFocusChanged.addListener(() => listener());
      chrome.permissions.onAdded.addListener(() => listener());
      chrome.permissions.onRemoved.addListener(() => listener());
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
  };
}
