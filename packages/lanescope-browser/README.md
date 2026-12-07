# Lanescope for Chrome and Edge

A side panel next to IBM Business Automation Workflow (BAW) Process Designer. It downloads the branch open in Process Designer with your own browser session, and searches and browses it in the browser as Lanescope for VS Code does: keyword search of the model, Raw XML search, Details with Callers, and the Explorer trees. **Changes** compares the branch with a snapshot (say, the one in production) before you take a snapshot or open a pull request. Read-only; the data stays in your browser.

Private: not published to the Chrome Web Store or Edge Add-ons. Not affiliated with IBM.

## What it does

1. Open a process app in Process Designer, then click Lanescope in the toolbar: the side panel opens.
2. The panel reads the tab's URL (`…/WebPD/jsp/bootstrap.jsp?containerRef=2063.…`): the branch open in Designer. A context root before `/WebPD` is fine. Lanescope has no `tabs` permission: the browser shows it a tab's URL only after you click its toolbar button on that tab, or for a BAW you allowed already (see Permissions).
3. The first time for a BAW server, the panel asks to send requests to it: **Allow Lanescope on https://…**.
4. It asks BAW which project the branch belongs to (`GET /rest/bpm/wle/pd/v1/assets?containerRef={branch}`, the call Process Designer makes itself) and lists the branch's objects by kind while the export downloads. When that call does not answer as expected, it finds the process app with `GET /rest/bpm/wle/v1/processApps` instead. Then it downloads the branch tip (`GET /bpm/repo/projects/{app}/export?branch={branch}`), with progress and Cancel. If no single app holds the branch, nothing is downloaded. If the export's `package.xml` names another app or branch, it is dropped.
5. A Web Worker reads the `.twx` once (lanescope-core and twx-kit): the text of every file for Raw XML search, and the model (processes, services, business objects), its call graph and its search index for the rest. The panel gets result rows, tree items and details only.
6. **Refresh** downloads the branch tip again (after you save in Designer). Nothing refreshes on its own.

**Open a .twx file…** reads an export from disk the same way (for working offline, and for the tests). An export without a process diagram has Raw XML search only.

## Search

One search box with a scope, as in Lanescope:

- **Keyword** searches the model as Lanescope's keyword search does: names, documentation, script code, conditions, input and output mappings, task settings (assignment, due date, …), the names of called services, inside service flows and sub-processes. **Include toolkits** searches the processes and services of the packed toolkits too (their index is made on the first such search). Results are grouped by object (what calls it, a **Callers** list), then by element, each match with the text around it marked. Scripts are always searched: Lanescope's `lanescope.showScripts` setting has no counterpart here, as nothing leaves the browser.
- **Raw XML** searches the text of every file of the export, packed toolkits included: plain text, **Match case**, **Whole word**, XML entities decoded (`a < b` finds `a &lt; b`), at most 2000 matches. Results are grouped by file, named after the object the file holds, the app's files first, then each toolkit's; file names are matched too. A result opens the file in a read-only XML view at that line, with the match marked.

Arrow keys move between results; Enter opens one.

## Changes

"What did I change since production?" without leaving Process Designer: the branch open in Designer (its tip, as the panel downloaded it) compared with a snapshot you pick, with [twx-diff](../twx-diff) and [twx-diff-report](../twx-diff-report).

- **Compare with:** the app's snapshots, newest first, grouped by track (the track open in Designer first and unfolded, the others folded), each with its date; badges **tip** (nothing changed on the track since that snapshot) and **active**. Each track also offers its **Tip** (its latest state: the feature track's tip against the main track's, say). Your choice is remembered per BAW and app ("Main › 1.4") and runs when you open the tab again; nothing is proposed for you the first time. Choosing an item, also the one chosen already, always loads it again and compares (a snapshot from the cache, else downloaded); **Compare** next to the choice does the same. The list stays open after a choice; a track's head only opens and closes its group. **Compare with a .twx file…** takes an export from disk instead (a snapshot Process Center no longer holds, an export someone sent you).
- The snapshots come from `GET /rest/bpm/wle/v1/processApps` (`installedSnapshots`: every snapshot not archived), the tracks from `GET /bpm/repo/projects/{app}/branches`; a snapshot is downloaded with `GET /bpm/repo/projects/{app}/export?snapshot={id}`, a track's tip with `?branch={id}`. Session only, no CSRF token. Where a snapshot is installed (a PROD server) is not shown: BAW says that only through `/ops` calls that need a CSRF token.
- BAW does not check that a snapshot or a track belongs to the app: it sends **another app's snapshot** for a snapshot id of another app, and the app's default track for a track of another app, without an error. The worker reads the export's `package.xml` and compares only when it names the app and the snapshot (or track) chosen; otherwise it says so and keeps nothing. A `.twx` file must be of the same app.
- **The summary** has the structure of [lanescope-action](../lanescope-action)'s pull request comment, as HTML and with twx-diff's own labels: the table of added, removed and changed elements, the object counts (layout only, regenerated by BAW), the toolkit snapshots, then the objects by group (Processes, Services, Business objects, EPVs, Environment variables, Other) with their status and their lines, and **Called by**. No code: scripts show their line counts, mappings where they are. A row opens **Details** of the object in the branch (Back returns to Changes); a line that names another object (a call, a caller) opens that one. A removed object, or one Details does not know (an EPV, say), opens in the full report. **Include toolkit contents** also compares the objects of toolkits whose snapshot changed.
- **Open full report** (or a row's **In report**): twx-diff-report's page (diagrams with Lanescope's marks, Head, Base, Side by side, code diffs, tables) in a new tab of the extension (`report.html`). The data is not in its URL: the worker stores it in the extension's IndexedDB and the URL names it by id, followed by the report's deep link (`report.html#report=<id>&object=<object id>&node=<element id>`), so a row opens the report at its object and editing the hash moves the selection. The last three reports are kept.
- **Refresh** (after you save in Designer) downloads the tip again and compares it with the baseline the worker holds: no second download.

### The cache

A snapshot never changes, so its export is kept in the extension's IndexedDB (`lanescope` database, in this browser profile only), keyed by the BAW origin, the app and the snapshot id: choosing it again, or opening the panel again, downloads nothing. At most 200 MB; the snapshots used least recently go first, and one larger than that is not kept. The branch tip, a track's tip and a `.twx` file are never kept. **Clear cache** removes the snapshots and the stored reports, and the worker lets go of the baseline it holds in memory (a snapshot, a track's tip or a file): the comparison shown goes, the choice stays, shown as "Main › 1.4 — not loaded", until you choose it again or press **Compare** (it is then downloaded again). The panel shows what is kept ("Cache: 2 snapshots, 26 MB").

## Details

A keyword result, a caller or an Explorer item opens **Details**, read-only: what the item is and its name, where it is (the process or service, the sub-processes around it, the toolkit), its texts (script, mappings, conditions, settings) with the query marked, and **Callers**: the activities and steps that call its process or service, each opening Details of its own. **Show XML** opens the file of the object in the XML view, at the line of the element. **Back** (or Escape) returns to where you came from, through every step.

## Explorer

The trees of Lanescope's Explorer, from lanescope-core:

- **Contents**: the export, its processes (with their activities, events and gateways; the inside of a sub-process below it), its services (with their steps), its business objects and **Toolkits** (each packed toolkit's processes and services, read when opened).
- **Calls**: who calls whom, from the processes nothing calls down; **Called by** turns it around, from every process and service (and every toolkit object the app calls) up to its callers. Cycles and the depth limit are marked as in Lanescope.

Items open when you open them. A click or Enter opens Details; arrow keys move (Right and Left open and close). Nothing in the Explorer goes to Process Designer.

## Rules it keeps

- **No credentials.** It never asks for, stores or logs a password or token. Every request is `fetch(url, { credentials: "include" })`: your BAW sign-in in this browser. On 401 or 403 it says "Sign in to BAW in this browser, then press Refresh."
- **Designer is not touched.** No content script, no `scripting` permission: it reads the tab's URL, never the page, and never moves Designer to an item.
- **Data stays in the browser.** Requests go to the BAW origin of the Designer tab only. No analytics, no telemetry, no remote code. The branch's `.twx`, its text and its model are kept in memory only; snapshot exports and the full reports' data are kept in the extension's IndexedDB (see [The cache](#the-cache)); `chrome.storage` holds four settings (the search scope, Include toolkits, Match case, Whole word) and the snapshot chosen per app.
- **Fewest permissions.** See below. No `tabs` permission, no host permission at install; one origin at a time, when you click Allow.
- **Untrusted text stays text.** Names, paths and XML from an export or a server are put on the page as text only (no `innerHTML`; ESLint enforces it). The extension pages (the panel and `report.html`) run under `script-src 'self'; object-src 'none'`.

## Permissions

| Permission | Why |
| --- | --- |
| `sidePanel` | The panel next to Process Designer. |
| `storage` | Four settings (search scope, Include toolkits, Match case, Whole word) and the snapshot chosen per app for Changes. |
| `activeTab` | A click on Lanescope's toolbar button shows it the URL of that tab (until the tab navigates), to know whether it is Process Designer and which branch is open. Chrome shows no warning for it. |
| `optional_host_permissions: https://*/*` | Asked for one origin at a time (`https://your-baw-host/*`) when you click **Allow Lanescope on …**, so requests to that BAW carry your session. Only HTTPS. You can remove it in the extension's details. |

There is no `tabs` permission (Chrome shows it at install as "Read your browsing history"), no `host_permissions` entry, no `<all_urls>`, no content script, no `web_accessible_resources`. Changes added none: IndexedDB needs no permission, and opening `report.html` in a new tab (`chrome.tabs.create`) needs none either.

Without `tabs`, the browser shows Lanescope a tab's URL only for an origin you allowed, or for the tab you clicked its toolbar button on. So:

- **First time on a BAW:** click Lanescope's toolbar button on the Process Designer tab. The panel opens, reads the branch from that tab, and asks **Allow Lanescope on https://…**.
- **Afterwards:** for an allowed BAW the panel follows the tabs on its own (switching tabs, another branch).
- On a tab it cannot see, the panel says so and asks for the click; it never guesses.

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
- No diagrams: Details lists what Lanescope's side panel shows; Show XML shows the file as written.
- The app of a branch comes from `assets` (Process Designer's own call). It is not documented by IBM and was tried only on BAW 8.6.6 (with a script, not yet with a browser session); when it fails, `processApps` is used, which lists process apps only (not toolkits), and finds a branch when it is the app's default branch or a snapshot names it.
- Each download is the whole branch tip with its packed toolkits (often 10–25 MB); the tip is never cached (snapshots are, for Changes).
- The worker holds the text of every file and the model in memory: for a 13–14 MB export about 46 million characters of text, measured at about 80 MB of worker heap after opening and 160–170 MB once Raw XML searches have built their case-folded copies (Chrome 158, headless). Changes adds the baseline export and the comparison: for a 13 MB tip and a 12.8 MB snapshot, 74 MB after opening and 89 MB after comparing, with toolkit contents and after the full report (Chrome, headless).
- Changes compares a process app's branch: a toolkit open in Designer has no snapshot list here (processApps lists process apps only), but **Compare with a .twx file…** works.
- The full report is made in the worker (diagrams laid out with ELK there); elkjs's bundled build, run in a worker, installs a message handler of its own, which the worker removes after each layout.

## Development

| Path | What |
| --- | --- |
| `src/platform/` | The only code that calls `chrome.*` (`chrome.ts`); the toolbar button and its message (`actionClick.ts`, used by `src/background.ts`); `page.ts` for `panel.html` opened as a plain page |
| `src/designer/` | Reads the Designer URL |
| `src/baw/` | The REST calls, the app of a branch (`assets.ts`, `processApps.ts`), the snapshots and tracks for Changes and the check of a baseline's `package.xml` (`snapshots.ts`), the error messages |
| `src/panel/` | The panel: connection flow (`connection.ts`, no DOM), Search (`searchView.ts`, `keywordResults.ts`, `rawResults.ts`), Details, Explorer (`explorerView.ts`, keys in `treeKeys.ts`), Changes (`changes.ts`, no DOM; `changesView.ts`), the XML view, the way back (`navigator.ts`), the quick list, DOM helpers |
| `src/worker/` | The Web Worker: `session.ts` answers each request; `corpus.ts` (Raw XML), `model.ts` (model, index, call graph, trees, Details), `changes.ts` (baseline, comparison, report data), `changesSummary.ts` (the summary), `baselineCache.ts` (LRU) |
| `src/storage/` | The extension's IndexedDB: the snapshot cache and the reports' data |
| `src/report/` | `report.html`: twx-diff-report's page on a host of its own (`main.ts`), its hash (`hash.ts`) |
| `src/protocol.ts` | Panel ↔ worker messages, checked on both sides |
| `static/` | `manifest.json` (its version comes from `package.json`), `panel.html`, `panel.css`, `report.html`, icons |

- `node esbuild.mjs` builds `dist/` (`--production`: minified, no source maps; `--watch`).
- Tests: `npm test` at the root. Unit tests run with a fake platform and a fake `fetch` (synthetic answers, `test/fakeBaw.ts`); the worker's answers run on twx-kit's synthetic export (`test/session.test.ts`), Changes on twx-diff's synthetic pair (`test/changes.test.ts`: the baseline check, the cache, the summary, the report data; `test/changesFlow.test.ts`: the panel's flow with a fake worker). `test/e2e/` loads the extension into headless Chrome with a fake BAW over HTTPS (assets, processApps, branches, the export of the branch and of snapshots, one of them answered with another snapshot) and goes through the flows: download, both searches, Details, Callers, Show XML, Back, the Explorer, Include toolkits, the processApps fallback, the toolbar-button flow without `tabs`, and Changes (the snapshots by track, a comparison, Details and Back, the wrong snapshot refused, the cache, the full report from IndexedDB with a deep link, no console error, no CSP violation, no request but to the fake BAW). It is skipped without Chrome (`LANESCOPE_CHROME` names another binary, e.g. Edge).
- `npm run check:browser-safe` at the root bundles `src/` for the browser and fails on anything that needs Node.
