// Platform for panel.html opened as a plain page (outside the extension):
// there is no tab to follow and no BAW origin to ask for, so only "Open a
// .twx file…" works. Settings stay in localStorage.

import type { Platform } from './platform';

const SETTINGS_KEY = 'lanescope.settings';

export function pagePlatform(): Platform {
  return {
    kind: 'page',
    targetUrl: async () => undefined,
    onTargetChange: () => undefined,
    hasOrigin: async () => false,
    requestOrigin: async () => false,
    async loadSettings() {
      try {
        const value: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
        return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    },
    async saveSettings(values) {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(values));
      } catch {
        // Storage unavailable (e.g. a file:// page): settings are not kept.
      }
    },
    async loadStored(name) {
      try {
        const v = localStorage.getItem(`lanescope.${name}`);
        return v === null ? undefined : (JSON.parse(v) as unknown);
      } catch {
        return undefined;
      }
    },
    async saveStored(name, value) {
      try {
        localStorage.setItem(`lanescope.${name}`, JSON.stringify(value));
      } catch {
        // Not kept.
      }
    },
    async openPage(path) {
      window.open(new URL(path, location.href).href, '_blank', 'noopener');
    },
  };
}
