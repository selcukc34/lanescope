// The extension's service worker: the toolbar button opens the side panel.
// Nothing else runs here; the panel does all the work.

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
