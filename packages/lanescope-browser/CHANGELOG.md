# Changelog

## 0.1.0 — Unreleased

### Added

- Side panel for Chrome and Edge (Manifest V3) next to BAW Process Designer: reads the branch open in Designer from the tab's URL, asks for that BAW origin on a click, finds the branch's process app and downloads the branch tip with the browser session (progress, Cancel, Refresh). Nothing is downloaded when no single app holds the branch, and an export whose `package.xml` names another app or branch is dropped.
- Messages for a missing session (401 / 403), 404, 406, server and network errors, with the technical part under Details.
- **Open a .twx file…** reads an export from disk the same way.
- **Raw XML search** over every file of the export, packed toolkits included (Match case, Whole word, XML entities decoded, at most 2000 matches), grouped by file and named after the objects; a result opens a read-only XML view at its line.
- **Keyword search** of the model, as in Lanescope (names, documentation, scripts, conditions, mappings, task settings, called services, inside service flows and sub-processes), with **Include toolkits**; one search box with a Keyword | Raw XML scope. Scripts are always searched.
- **Details** of an item (no diagram): kind, name, where it is, its texts with the query marked, **Callers**, and **Show XML** (the object's file at the element's line); **Back** returns step by step.
- **Explorer**: Contents and Calls / Called by from lanescope-core, opened on demand, with keyboard navigation and tree roles.
- The worker reads the `.twx` once into the Raw XML text and the model (call graph, search index; the toolkits' index on first use).
- The app of the branch comes from BAW's `assets` call (`processApps` when it does not answer), and the branch's objects are listed while the export downloads.
- **Changes**: the branch compared with a snapshot (twx-diff). The app's snapshots by track (the open track first; each track's tip too) from `processApps` and `branches`, the choice remembered per app, or a `.twx` file; the export's `package.xml` must name the app and the snapshot or track chosen (BAW sends another app's snapshot for a wrong id without an error). The summary has the pull request comment's structure (table, counts, toolkits, objects by group with their lines and Called by; no code); a row opens Details, Back returns. **Include toolkit contents**. Choosing an item (the chosen one too) or **Compare** always loads it again and compares. Snapshot exports are cached in IndexedDB (200 MB, least recently used first; **Clear cache** also lets go of the baseline held in memory, shown as "not loaded"); the tip is never cached. **Open full report**: twx-diff-report's page in `report.html` (a new tab), its data from IndexedDB, deep links `#report=…&object=…&node=…`. No new permission.

### Changed

- No `tabs` permission: the `activeTab` permission and the toolbar button show Lanescope the Designer tab's URL; Chrome no longer warns "Read your browsing history" at install.
- The worker keeps no entity-decoded copy of each file between Raw XML searches (less memory; the text is decoded again when needed).
