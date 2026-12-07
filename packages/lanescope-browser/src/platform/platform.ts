// What the panel needs from the browser, behind one small interface so the
// rest of the panel is plain TypeScript: the extension (./chrome) or a plain
// page (./page, e.g. panel.html opened in a normal tab while developing,
// where only "Open a .twx file…" works).

import type { TabUrl } from '../designer/designerUrl';

export interface Platform {
  /** "extension": the side panel or panel.html in a tab of the extension; "page": anywhere else. */
  readonly kind: 'extension' | 'page';
  /**
   * URL of the tab the panel works with: the active tab (in a tab of its
   * own: the tab used last before it); `{ hidden: true }` when the browser
   * does not show Lanescope that tab's URL.
   */
  targetUrl(): Promise<TabUrl>;
  /** Calls `listener` when the active tab, its URL or the granted origins may have changed. */
  onTargetChange(listener: () => void): void;
  /** True when Lanescope may send requests to `origin` (with the browser session). */
  hasOrigin(origin: string): Promise<boolean>;
  /** Asks the user to let Lanescope send requests to `origin`; only from a click. */
  requestOrigin(origin: string): Promise<boolean>;
  /** Small settings (search options): read and written as plain JSON values. */
  loadSettings(): Promise<Record<string, unknown>>;
  saveSettings(values: Record<string, unknown>): Promise<void>;
  /** A value kept under `name` apart from the settings (Changes: the baseline chosen per app); undefined when none. */
  loadStored(name: string): Promise<unknown>;
  saveStored(name: string, value: unknown): Promise<void>;
  /** Opens a page of the extension (e.g. "report.html#…") in a new tab. */
  openPage(path: string): Promise<void>;
}

/** The host permission pattern of an origin, e.g. "https://baw.example.com/*". */
export function originPattern(origin: string): string {
  return `${origin}/*`;
}
