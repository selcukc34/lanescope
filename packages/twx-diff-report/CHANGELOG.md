# Changelog

## Unreleased

### Added

- First version: a self-contained HTML report of twx-diff's comparison of two `.twx` exports (data `reportVersion` 1).
- `buildReportData(baseBytes, headBytes, options)` and `renderReportHtml(data, assets)` (Node-free); `twx-diff-report/node` (`writeReports`, `loadReportAssets`) and the `twx-diff-report` command line (two files, or two folders paired by app with an `index.html`; `--include-toolkits`, `--max-size`; exit code 0, 1 or 2).
- Header with the snapshots, versions and twx-diff's summary; an object list grouped by kind with status badges and filters (regenerated and layout-only objects on request); diagrams of processes, services and their sub-processes with Lanescope's marks: Head, Base and Side by side (zoom kept together), a side panel per element, drill-down into sub-processes and called objects with a breadcrumb; code diffs of scripts (unified or side by side, folds); tables of mappings and every other change.
- Deep links (`#object=…&node=…`), keyboard navigation of the list, light and dark themes.
- `twx-diff-report/esbuild` (`buildUi`) for bundles that embed the page (lanescope-action).
- `twx-diff-report/ui` also exports `parseDeepLink` and `formatDeepLink` (for lanescope-browser's report page, which does not bundle the root entry).
- No network request: strict Content Security Policy with hashes, everything inline, data and script escaped for HTML; a size limit (20 MB by default) that leaves out diagrams and then code, with notes.
