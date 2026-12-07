# lanescope-core

The Node-free logic of Lanescope, shared by the tools in this repository that show IBM Business Automation Workflow `.twx` exports:

- **Lanescope**, the read-only VS Code extension (`packages/lanescope`), which bundles it into `dist/extension.js` (and its types into the webview).
- **lanescope-browser** (`packages/lanescope-browser`), the Chrome and Edge side panel next to Process Designer, which bundles it into its panel and worker.
- **twx-diff-report** (`packages/twx-diff-report`), the HTML report of a comparison of two exports, which converts the changed processes and services and draws them with `lanescope-core/diagram`.

Private: not published, version `0.0.0`. It is used inside this workspace only, by package name (`lanescope-core` or `lanescope-core/<subpath>`).

## What it holds

| Import | What |
| --- | --- |
| `lanescope-core` | Everything below in one entry, for the browser extension. |
| `lanescope-core/model` | The shared model (`ProcessPackage`, `Process`, `FlowNode`, `CalleeDiagramSource`, ...). |
| `lanescope-core/twx` | A `.twx` into the model: `readTwxBytes(bytes)`, `twxToProcessPackage(twxFile)`, `dependencyLabel`. The converter's modules are `lanescope-core/twx/<module>`. |
| `lanescope-core/search`, `lanescope-core/search-index` | Keyword search: `buildSearchIndex(pkg, options)`, `search(index, query, options)` (whole file, callers, calling context). |
| `lanescope-core/raw-text`, `lanescope-core/raw-search` | Raw XML search: `readRawArchive(bytes)` (every text file of the archive, named after the object it holds) and `searchRaw(corpus, query, options)` (match case, whole word, XML entities decoded, line numbers, snippets, a result limit). `cacheDecodedText: false` keeps less between searches (the browser extension uses it). |
| `lanescope-core/diagram` | A `Process` as BPMN 2.0 XML with a bpmndi section, ready for bpmn-js: `toDiagramXml(process, options)`, `layoutProcess` (the lane bands, ELK for a diagram without bounds, the orthogonal router, flow label placement), `icpDescriptor`. ELK runs through the `ElkRunner` given as `options.runElk`: Lanescope's worker thread (`packages/lanescope/src/bpmn/elkRunner.ts`), or `runElkInThread` from `lanescope-core/diagram-elk` (the calling thread). A diagram whose nodes all have bounds (a BAW export) needs no ELK. Not in the root entry, so a bundle that draws nothing does not hold bpmn-moddle. |
| `lanescope-core/call-graph` | Who calls whom, toolkit callees included: `buildCallGraph(pkg)`, `CallGraph` (callers and calls). |
| `lanescope-core/tree-data` | The items of the Explorer trees: `ContentsTree`, `CallsTree` (Calls / Called by). |
| `lanescope-core/search-text` | Small texts of search results shared by both UIs: a Raw XML file's title and location (`rawFileTitle`, `rawFileInfoText`, `splitRawPath`), `callerWhere`, `calledByText`, `pillCategory`, `objectIcon`, `groupIcon`. |
| `lanescope-core/navigation`, `labels`, `sub-process`, `ids`, `node-size`, `doctype-messages` | Small helpers the above share. |
| `lanescope-core/diff-marks.css` | The marks of a comparison on a bpmn-js diagram (`ls-diff-added`, `-changed`, `-removed`, `-inside`) and their colours (`--ls-diff-*`: VS Code's git decoration colours, light and dark), for Lanescope's webview and the twx-diff report. Imported by their bundles. |

## Node-free

Nothing in `src/` imports `vscode`, `node:*` or a Node builtin (`fs`, `path`, `os`, `crypto`, `buffer`, ...), or uses `Buffer` or `process`: only `Uint8Array`, `TextDecoder` and standard JavaScript. The dependencies are twx-kit, through its Node-free entry `twx-kit/core`, and, for `src/diagram`, bpmn-moddle and elkjs (its types, and its browser build in `diagram-elk`). Reading files from disk and the worker thread stay in Lanescope.

Three checks keep it so:

- `tsconfig.src.json` type-checks `src/` without Node's types (`npm run typecheck`).
- ESLint rejects `vscode`, `node:*`, Node builtins, Lanescope and bpmn-js here (elkjs only through its types and its bundled build), and the `Buffer` and `process` globals (`npm run lint`).
- `npm run check:browser-safe` at the repository root bundles every file of `src/` for the browser with esbuild, without shims, and fails on anything that needs Node (CI runs it).

## Tests

`npm test` at the root. The conversion, search and call graph tests use twx-kit's synthetic export (`twx-kit/testing`); tests against real exports read them from `<repo root>/local/fixtures/` (names in `test/localFixtures.ts`) and are skipped without them. Tests run in Node; `test/browser/` runs the bundle without Node's APIs (a diagram drawn from the export's bounds and one laid out by ELK in the same thread among it). The layout itself is tested in Lanescope (`packages/lanescope/test/bpmn/`, `test/twx/`), with the Bob fixtures and the golden snapshot.
