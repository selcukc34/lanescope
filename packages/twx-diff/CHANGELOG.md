# Changelog

## Unreleased

### Fixed

- Scripts and conditions BAW wrote with `&#xD;` line ends no longer show `&#xD;` at the end of each line in code diffs: twx-kit decodes the reference to a CR and the line diff normalises line ends. Both sides are decoded the same way, so it makes no change appear; an export compared with itself is still unchanged.

### Added

- First version of the comparison of two `.twx` exports of one app, on twx-kit's raw model (result `schemaVersion` 1).
- Apps: `appKey` (project id, else short name); two exports of different apps are an error; `pairExports` pairs sets of exports by app, not by file name, and reports added and removed apps; two exports of one app on one side are an error.
- Objects paired by id, then by kind and a unique name; objects whose `package.xml` versionId did not change are not read; objects whose versionId changed but whose content did not are unchanged (counted).
- Objects BAW generates and names after their id (the UI of an inline user task, a UCA's service) whose element ids were generated again, with no other change, are unchanged and counted as regenerated; the renderers name them by what calls them ("Generated UI of …"), else "Unnamed <kind>" and a short id.
- Processes and services compared element by element: nodes paired by id, by name and by paired neighbours (Lanescope's matching), flows and lanes, sub-processes with their own lanes; names, types, lanes, documentation, called objects, task, timer, error and message settings, loops, conditions, default flows, coach controls and events; inputs, outputs, variables, EPV links. Layout-only changes are counted apart and the elements named (`layoutElements`).
- Business objects (fields), EPVs and environment variables (defaults, values per environment; secret-looking values masked), UCAs; every other kind by its normalised XML.
- Scripts (script tasks, pre/post assignments, conditions, loop and message scripts) with a line diff (Myers, unified hunks) and both texts; mappings by parameter name.
- Added and removed objects with a summary of what they hold; callers of every changed object.
- Toolkit dependencies (added, removed, snapshot changed) and, with `includeToolkitContents`, the objects of toolkits whose snapshot changed.
- `renderText` and `renderMarkdown` (summary table with a line on how it counts, collapsible sections, links between activities and the objects they call, each script and mapping on one line only, toolkit lines with their snapshots, layout-only elements named, escaping, `includeCode`, `maxLength`).
- `renderMarkdown`'s `linkFor` option: object titles, element lines, calls and callers link to another page (the HTML report's deep links) instead of the sections inside the markdown; `escapeMarkdown` exported.
- `twx-diff/node` (`diffPaths`, `openExport`) and the `twx-diff` command line (`--format text|markdown|json`, `--include-toolkits`, `--include-code`; exit code 0, 1 or 2).
- The renderers' labels exported for other views of the result (`objectLabel`, `generatedLabels`, `kindLabel`, `summaryRows`, `COUNTS_NOTE`, `toolkitText`, `snapshotText`, `locationText`, `fieldText`, `itemText`, `elementTitle`, `elementChangesText`, `mappingTitle`, `layoutText`, `scriptKindLabel`), `VERSION`, and the synthetic pair as `twx-diff/testing`.
- `regeneratedText` exported with the other labels (lanescope-browser's Changes summary writes the comment's object counts with it).
