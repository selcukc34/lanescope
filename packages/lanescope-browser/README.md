# Lanescope for Chrome and Edge

A side panel next to IBM Business Automation Workflow (BAW) Process Designer. It downloads the branch open in Process Designer with your own browser session and searches it in the browser. Read-only; the data stays in your browser.

Private: not published to the Chrome Web Store or Edge Add-ons. Version 0.1.0 has one feature, **Raw XML search**; keyword search, Callers and the Explorer tree are planned. Not affiliated with IBM.

## What it does

1. Open a process app in Process Designer, then open Lanescope from the toolbar: the side panel opens.
2. The panel reads the tab's URL (`…/WebPD/jsp/bootstrap.jsp?containerRef=2063.…`): the branch open in Designer. A context root before `/WebPD` is fine.
3. The first time for a BAW server, the panel asks to send requests to it: **Allow Lanescope on https://…**.
4. It finds the process app of the branch (`GET /rest/bpm/wle/v1/processApps`) and downloads the branch tip (`GET /bpm/repo/projects/{app}/export?branch={branch}`), with progress and Cancel. If no single app holds the branch, nothing is downloaded. If the export's `package.xml` names another app or branch, it is dropped.
5. A Web Worker reads the `.twx` (lanescope-core and twx-kit) and answers the searches.
6. **Raw XML search** searches the text of every file of the export, packed toolkits included, as Lanescope for VS Code does: plain text, **Match case**, **Whole word**, XML entities decoded (`a < b` finds `a &lt; b`), at most 2000 matches. Results are grouped by file, named after the object the file holds (name and kind), the app's files first, then each toolkit's; file names are matched too. A result opens the file in a read-only XML view at that line, with the match marked.
7. **Refresh** downloads the branch tip again (after you save in Designer). Nothing refreshes on its own.

**Open a .twx file…** reads an export from disk the same way (for working offline, and for the tests).

## Rules it keeps

- **No credentials.** It never asks for, stores or logs a password or token. Every request is `fetch(url, { credentials: "include" })`: your BAW sign-in in this browser. On 401 or 403 it says "Sign in to BAW in this browser, then press Refresh."
- **Designer is not touched.** No content script, no `scripting` permission: it reads the tab's URL, never the page.
- **Data stays in the browser.** Requests go to the BAW origin of the Designer tab only. No analytics, no telemetry, no remote code. The `.twx` and its text are kept in memory only; `chrome.storage` holds two settings (Match case, Whole word).
- **Fewest permissions.** See below. No host permission at install; one origin at a time, when you click Allow.
- **Untrusted text stays text.** Names, paths and XML from an export or a server are put on the page as text only (no `innerHTML`; ESLint enforces it). The extension pages run under `script-src 'self'; object-src 'none'`.

## Permissions

| Permission | Why |
| --- | --- |
| `sidePanel` | The panel next to Process Designer. |
| `storage` | Two settings (Match case, Whole word). |
| `tabs` | The URL of the active tab, to know whether it is Process Designer and which branch is open, and to follow tab changes. Without it the URL of a tab is visible only for origins already granted, so the panel could not know which origin to ask for. Chrome shows this as "Read your browsing history"; the panel reads the URL of the active tab only, keeps nothing and sends nothing. |
| `optional_host_permissions: https://*/*` | Asked for one origin at a time (`https://your-baw-host/*`) when you click **Allow Lanescope on …**, so requests to that BAW carry your session. Only HTTPS. You can remove it in the extension's details. |

There is no `host_permissions` entry, no `<all_urls>`, no content script, no `web_accessible_resources`.

## Install (unpacked)

Build it first: `npm ci` and `npm run build` at the repository root (or `npm run package` for the zip). The extension is in `packages/lanescope-browser/dist/`.

- **Chrome:** `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose `packages/lanescope-browser/dist`.
- **Edge:** `edge://extensions` → turn on **Developer mode** → **Load unpacked** → the same folder.

Then pin Lanescope in the toolbar. `npm run package` writes `local/output/lanescope-browser/lanescope-browser-<version>.zip` (manifest at the root, as both stores take it); nothing is published.

## Supported versions

- Chrome and Edge 116 or later (Manifest V3, side panel API). Safari and Firefox are not planned.
- BAW: only what has been tried. The REST calls were checked on BAW 8.6.6 (23.0.2), traditional (WebSphere), Workflow Center, context root `/`. Other versions, Cloud Pak for Business Automation and SSO set-ups are untested.

## Limits

- It follows the **process app and branch** open in Designer, not the process or service open inside it: Designer's URL does not change when you open one. Searches cover the whole app.
- Process apps only: a toolkit open in Designer is not found (`processApps` does not list toolkits).
- A branch is found when it is the app's default branch or a snapshot names it.
- Each download is the whole branch tip with its packed toolkits (often 10–25 MB); there is no cache.
- The worker holds the text of every file in memory: for a 14 MB export about 46 million characters, and more once searches have built their case-folded copies.

## Development

| Path | What |
| --- | --- |
| `src/platform/` | The only code that calls `chrome.*` (`chrome.ts`); `page.ts` for `panel.html` opened as a plain page |
| `src/designer/` | Reads the Designer URL |
| `src/baw/` | The REST calls, the process app of a branch, the error messages |
| `src/panel/` | The panel: connection flow (`connection.ts`, no DOM), search view, XML view, DOM helpers |
| `src/worker/` | The Web Worker: reads the `.twx`, runs the searches |
| `src/protocol.ts` | Panel ↔ worker messages, checked on both sides |
| `static/` | `manifest.json` (its version comes from `package.json`), `panel.html`, `panel.css`, icons |

- `node esbuild.mjs` builds `dist/` (`--production`: minified, no source maps; `--watch`).
- Tests: `npm test` at the root. Unit tests run with a fake platform and a fake `fetch` (synthetic answers, `test/fakeBaw.ts`). `test/e2e/` loads the extension into headless Chrome with a fake BAW over HTTPS; it is skipped without Chrome (`LANESCOPE_CHROME` names another binary, e.g. Edge).
- `npm run check:browser-safe` at the root bundles `src/` for the browser and fails on anything that needs Node.
