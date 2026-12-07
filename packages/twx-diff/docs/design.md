# twx-diff design

Status: **first version** (schema 1). Compares two IBM BAW `.twx` exports of the same app (two snapshots) and reports what changed, so that a pull request that updates a `.twx` kept in git can be reviewed without opening Process Designer. Planned consumers: an interactive HTML report, a GitHub Action that comments on pull requests, Lanescope's Changes tab for `.twx`, and the browser extension.

## Constraints

- **Depends on twx-kit only**, through its Node-free entry `twx-kit/core`. Not on lanescope-core: twx-diff is meant to be published to npm, and a published package cannot depend on a private one. `scripts/check-package-boundaries.mjs` enforces both.
- **The root entry is Node-free**: it takes bytes or opened `TwxFile`s, so the browser extension can use it. `scripts/check-browser-safe.mjs` bundles it for the browser. Reading files and the CLI are in `twx-diff/node` and the `twx-diff` bin.
- **The raw model, not Lanescope's.** Comparison runs on twx-kit's `TwxArchive` / `TwxFile` / `TwxObjectModel`. Lanescope's diagram comparison (Bob BPMN) stays in Lanescope; its matching rules and comments (`packages/lanescope/src/diff/diff.ts`) are the source of the element matching below.
- **twx-kit's limits apply unchanged** (file size, entries, entry size, total size, the DOCTYPE guard). A result holds TWX content and file names only, never a path.
- No new runtime dependency: the line diff is a small Myers implementation of our own (`src/lineDiff.ts`), which avoids a licence question and a bundle cost for a few dozen lines.

## API

| Import | What |
| --- | --- |
| `twx-diff` | `diffTwx(baseBytes, headBytes, options)` → `TwxDiffResult`; `diffApps(base, head, options)` (two opened exports, either side may be missing) → `AppDiff`; `diffExportSets(base[], head[], options)` → `TwxDiffResult` (paired by app); `appKey(packageInfo)`, `pairExports(base[], head[])`; `renderText(result)`, `renderMarkdown(result, { includeCode, maxLength, linkFor })`, `escapeMarkdown`; `TwxDiffError`; the result types (`src/types.ts`). |
| `twx-diff/node` | `openExport(path)`, `diffPaths(base, head, options)` (files or folders), `runCli(argv, io)`. |
| `twx-diff` (bin) | `twx-diff <base> <head> [--format text\|markdown\|json] [--include-toolkits] [--include-code]`. Exit code 0: no difference, 1: differences, 2: error. |

## Result (schema 1)

The full types with comments are in `src/types.ts`; in short:

```ts
interface TwxDiffResult { schemaVersion: 1; hasChanges: boolean; apps: AppDiff[] }

interface AppDiff {
  key: string; name: string; shortName?: string; isToolkit: boolean;
  status: 'added' | 'removed' | 'changed' | 'unchanged';
  base?: ExportHeader; head?: ExportHeader;          // file name, branch, snapshot, buildVersion, fixPack, object counts
  counts: DiffCounts;                                 // added/removed/changed per category, object totals, layout-only, regenerated and versionId-only counts
  matching: MatchCounts;                              // pairs per matching pass, objects and elements
  toolkits: ToolkitChange[];                          // added / removed / snapshot changed ("1.2 → 1.3"), optional contents
  objects: ObjectDiff[];                              // every object, unchanged ones included
  issues: DiffIssue[];
}

interface ObjectDiff {
  kind; serviceType?; status: 'added' | 'removed' | 'renamed' | 'changed' | 'unchanged';
  id; baseId?; name; previousName?; matchedBy?: 'id' | 'name'; versionIdChanged?;
  changes: FieldChange[];        // object-level values: { field, before?, after?, note? }
  items: ItemChange[];           // inputs, outputs, variables, fields, EPV / environment variables, EPV links, operations
  elements: ElementChange[];     // nodes, flows, lanes (with enclosing sub-processes and the called object)
  scripts: ScriptChange[];       // location, kind, +/− line counts, before/after text, hunks
  mappings: MappingChange[];     // location, direction, parameter name, before/after expression
  layoutOnlyElements: number; layoutElements: LayoutElement[]; layoutOnly?: boolean; regenerated?: boolean;
  summary?: ObjectSummary;       // added / removed objects: inputs, outputs, activities, scripts, calls, fields, ...
  callers: CallerRef[];          // "Loan Process › Check Credit" (head; base for removed objects)
  digest?: { base?; head? };     // objects compared by content only
}
```

Order is stable: apps by key (pairs, then added, then removed); objects by kind (BPD, service, business object, EPV, environment variables, UCA, then the other kinds by name), then name, then id; elements in model order (removed ones in the base's order); scripts and mappings in model order; items by group, then model order.

## Apps

- **Identity.** `appKey(packageInfo)` is `project.id`, else `project.shortName`. Two exports of different apps are an error (`TwxDiffError`), never a comparison.
- **Pairing exports** (`pairExports`): by app key, never by file name (an export's name changes with each snapshot: "App - 1.2.twx" → "App - 1.3.twx"). Two exports of one app on one side are an error that names both files. An export without a readable `package.xml` is an error. Exports left unpaired are added or removed apps (every object of them added or removed). Toolkit exports (`isToolkit`) pair the same way.

## Objects

**Matching**, each pass over what the earlier passes left:

1. Same object id. BAW object ids (`25.…`, `1.…`, `12.…`, ...) are stable between snapshots of one app.
2. Same kind and the same name, when the name is unique on both sides among the objects left.

Sub-process diagram objects (`25.<sub-process id>` with `parentBpdId`) are not listed: their lanes are compared as part of their BPD's sub-process.

**versionId shortcut.** `package.xml` gives each object a `versionId`. When both sides have one and they are equal, the object is unchanged and is not read (`skippedByVersionId`). When they differ, both sides are read and compared; when the comparison finds nothing (only `lastModified` and the like changed), the object is unchanged and counted as `versionIdOnly`, not reported. `useVersionIds: false` turns the shortcut off (to measure it).

**Compared, by kind:**

| Kind | Compared |
| --- | --- |
| BPD | name, documentation, inputs / outputs / variables (type, list, default, correlator), EPV links, lanes, nodes, flows, sub-processes (with their own lanes), scripts, mappings |
| Service (every type) | name, type, documentation, inputs / outputs / variables, EPV links, external service operations, steps, flows, scripts, mappings. Coach UI is out of scope: a coach is "changed" with the field that changed (controls, events, validation paths), nothing more |
| Business object | documentation, type, shared, fields (type, list, required, hidden, default, documentation) |
| EPV | documentation, variables (type, default) |
| Environment variables | documentation, variables (type, default, value per environment type). Values of variables whose name looks secret (password, secret, token, key, credential) are masked as `***` in the result |
| UCA | enabled, service, trigger (message / schedule and its settings), implementation type, queue |
| Every other kind (managed assets, coach views, external service files, REST services, themes, participants, ...) | the normalised XML: changed or unchanged, with a digest of each side; no detail |

Normalised XML: line ends normalised, and `lastModified`, `lastModifiedBy`, `localLastModification`, `versionId`, `guid` and `parameterMappingId` removed (they change on every save, or are generated again on every export). For a BPD or a service whose detailed comparison finds no change and no layout change but whose normalised XML differs, the object is changed with the note "Other content changed (not compared in detail)", so nothing changes silently. For these the XML is compared as a sorted list of lines: BAW writes the classic `item` elements of a service in no fixed order, so two exports of an unchanged service can differ in line order only (seen on a real pair with equal versionIds).

**Regenerated objects.** BAW generates some objects and names them after their id (the client-side human service of an inline user task, the service of a UCA; twx-kit's `isGeneratedServiceName`), and generates the ids of their elements again when it saves them. Their elements pair by name and kind (the second matching pass). When that finds no change and no layout change but the XML differs, the object is unchanged with `regenerated: true` (counted in `counts.objects.regenerated`, "regenerated by BAW, no visible change") instead of "Other content changed". A real change makes it changed, as any object.

**Layout.** Positions, sizes, ports, lane heights and pool widths are compared apart. An element whose only differences are layout is not listed among the changes: it is counted in `layoutOnlyElements` and named in `layoutElements` (the renderers show the first five: 'Layout only (moved or resized): Start, flow "To End" and 2 more'). An object whose only differences are layout is unchanged with `layoutOnly: true` (counted in `counts.objects.layoutOnly`).

**Added and removed objects** carry a `summary` (services: inputs, outputs, activity count and names, script count and lines, mapping count, the objects they call; BPDs: activities, lanes, flows, calls; business objects: their fields; EPVs and environment variables: their variables). Their scripts and mappings are in `scripts` and `mappings` as added or removed, with their text.

**Callers.** Every added, removed, renamed or changed object lists the elements that call it (call activities and nested calls, integration steps, UCAs and message events), from the head (from the base for a removed object), with their location ("Loan Process › Check Credit"). An element whose called object changed has `calls` set, so a renderer can link the activity to the object's entry and back.

## Elements of a process or a service

Nodes are paired in three passes (from Lanescope's `diff.ts`), each over what the earlier passes left:

- a. **Same id** and the same kind family. BPMN2 element ids are stable between snapshots of one app.
- b. **Same name**, kind family and scope (the parents paired, or both at the top level), when the name is unique on both sides. Repeated until nothing new pairs, so the children of a sub-process paired here pair too.
- c. **Renamed**: the same kind family, paired lanes, the same paired predecessors and the same paired successors (neither empty), when there is one candidate on each side. Repeated until nothing new pairs.

Kind families: activities (calls, tasks, script tasks, integration steps, coaches, sub-processes, unknown nodes), gateways, start events, end events, intermediate and boundary events. A change of kind within a family is a change ("Type"). Flows pair by id, else by paired source and target when one flow on each side joins them. Lanes pair by id, else by a unique name; the lanes of a sub-process's own diagram pair the same way within each pair of sub-processes, and nodes are paired again with them.

Compared on nodes: name, type, lane, documentation, the called object (by identity: an app object through the object matching, a toolkit object by toolkit project and id), activity type, user task settings, timer, error and message settings, interrupting and repeating, the host of a boundary event, loop settings, the activity condition, the default flow, the external service and operation, coach controls, events and validation paths. On flows: name, source, target, default, condition order, coach event. On lanes: name. Scripts and mappings are compared as below and named on their element ("Script: changed (+3 −1 lines)").

## Scripts and mappings

- **Scripts** of every node and flow: script tasks (server or client-side), service pre- and post-assignment scripts, BPD pre- and post-assignments (written as `target = value` lines), activity conditions, flow conditions, loop and completion conditions, message event scripts. Line ends are normalised to `\n`. A changed script has its location, kind, added and removed line counts, both texts and unified hunks (3 lines of context). Myers' O(ND) line diff, after the common head and tail are cut; past 2,000 edits it gives up and reports the whole script replaced.
- **Mappings** of calls, integration steps and message events, keyed by direction and parameter name (from the callee's signature when the export holds the callee, else from the mapping's other side, else the parameter id); the expression before and after.

The result always holds the code; whether it is shown is the renderer's choice (`includeCode`).

## Toolkits

- **Dependencies**: `package.xml` dependencies of both sides and the packed toolkits, keyed by the toolkit's project id (short name, else snapshot id). Added, removed, or snapshot changed ("Kit 1.2 → 1.3"). Packed toolkits are compared by entry name (the snapshot id) first; only a toolkit packed on one side is opened (its `package.xml`) to name it.
- **`includeToolkitContents`** (off by default): for each toolkit whose snapshot changed and that both exports pack, both toolkits are opened (twx-kit reads them lazily, under the export's limits) and their objects compared with the same engine; the result is the toolkit's `contents`.

## Renderers

Both are Node-free.

- `renderText(result)`: plain text for a terminal. Control characters of names and texts are replaced, so an export cannot send escape sequences to the terminal.
- `renderMarkdown(result, { includeCode = false, maxLength = 60000 })`: GitHub-flavoured markdown for a pull request comment. Per app: a heading, the snapshots, a summary table (added / removed / changed of processes, services, activities, flows, scripts, mappings, variables, business objects, toolkits) with a line on how it counts, the object totals (layout-only and regenerated objects only counted there), the toolkit changes, then one `<details>` section per added, removed, renamed or changed object, with an anchor. Activity lines link to the section of the object they call (a changed call: 'Called: "Old" → [New](#…)', plain text when the new object has no section); an object's section lists its callers. A script appears once: a script held by a listed node or flow in that element's line ("Script task "Compute Total": Script: changed (+2 −1 lines)"; an added or removed element with its scripts' line counts), any other script (those of an added or removed object) on a line of its own ("Script changed (+5 −2 lines): Process › Activity › pre-assignment"). With `includeCode` a `diff` code block of its hunks follows that line (the text of added scripts in full). Mappings follow the same rule ("Input mappings: changed: amount" in the element's line, "(input mappings: amount)" for an added or removed element; with `includeCode` their expressions as nested items). Toolkit lines: "Added: Kit (snapshot 1.0)", "Snapshot changed: Kit: 1.2 → 1.3". An object BAW named after its id is shown by what calls it ('Generated UI of "Review" (Loan Process)'), else as "Unnamed <kind>" and the first 8 digits of its id; the id itself is only in the JSON. `renderText` follows the same rules. Every name and text is escaped for markdown and HTML (and `@` and `#` cannot mention or link); code blocks use a fence longer than any backtick run inside. When the output would pass `maxLength`, object sections are dropped from the end, in their stable order, and the line "N more objects, see the full report" closes it. `linkFor(objectId, nodeId, { app, toolkit })` (optional) gives another page for an object or an element of it (a pull request comment links into the HTML report: `<report>#object=<id>&node=<id>`): the object's title links to it, each element line to the element, calls and callers to theirs, and the section anchors are left out; where it returns `undefined` (or a URL that is not `http(s)` or a `#` fragment) the link stays the section's anchor. `toolkit` is the toolkit's key for an object inside a packed toolkit.

## CLI

`twx-diff <base> <head> [--format text|markdown|json] [--include-toolkits] [--include-code]`. Each side is a `.twx` file or a folder (its `.twx` files, not recursive); folders are paired with `pairExports`. Exit code 0 when nothing differs, 1 when something does, 2 on an error (unreadable file, a twx-kit limit, a DOCTYPE in `package.xml`, two different apps, two exports of one app on one side), as `git diff --exit-code` does. Errors go to stderr as one line, `twx-diff: <message>`.

## Not compared (first version)

- Coach UI, coach view content, managed asset payloads (only their XML record, which holds the file's length), the content of external service files beyond their XML record.
- Participants and other unknown kinds in detail.
- Toolkit contents unless asked for, and toolkits that only one side packs.
