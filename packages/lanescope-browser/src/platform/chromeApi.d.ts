// The part of the chrome.* extension API that Lanescope uses (Chrome and
// Edge alike), declared here instead of a dependency on @types/chrome. Only
// ./chrome.ts and ../background.ts use it. No "tabs" permission: a tab's
// url is there only where Lanescope may see it.

declare namespace chrome {
  namespace runtime {
    const id: string | undefined;
    function getURL(path: string): string;
    function sendMessage(message: unknown): Promise<unknown>;
    interface MessageSender {
      id?: string;
    }
    const onMessage: { addListener(cb: (message: unknown, sender: MessageSender) => void): void };
  }
  namespace action {
    const onClicked: { addListener(cb: (tab: tabs.Tab) => void): void };
  }
  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      active: boolean;
      windowId: number;
      lastAccessed?: number;
    }
    interface TabChangeInfo {
      url?: string;
      status?: string;
    }
    /** `url` is set only for a tab Lanescope may see: an origin it holds, or the tab its toolbar button was clicked on (activeTab). */
    function query(query: { active?: boolean; lastFocusedWindow?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    /** Opens a tab (no permission needed); Lanescope opens its own pages only. */
    function create(properties: { url: string }): Promise<Tab>;
    const onActivated: { addListener(cb: (info: { tabId: number; windowId: number }) => void): void };
    const onUpdated: { addListener(cb: (tabId: number, change: TabChangeInfo, tab: Tab) => void): void };
    const onRemoved: { addListener(cb: (tabId: number) => void): void };
  }
  namespace windows {
    const onFocusChanged: { addListener(cb: (windowId: number) => void): void };
  }
  namespace permissions {
    interface Permissions {
      origins?: string[];
      permissions?: string[];
    }
    function contains(p: Permissions): Promise<boolean>;
    function request(p: Permissions): Promise<boolean>;
    const onAdded: { addListener(cb: (p: Permissions) => void): void };
    const onRemoved: { addListener(cb: (p: Permissions) => void): void };
  }
  namespace storage {
    const local: {
      get(keys: string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  }
  namespace sidePanel {
    function setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
    function open(options: { windowId: number }): Promise<void>;
  }
}
