# CLAUDE.md (packages/lanescope)

Rules for **Lanescope** (`lanescope`), a read-only VS Code extension that renders IBM BAW processes as BPMN diagrams inside IBM Bob (a VS Code based IDE). The repository-wide rules (language, monorepo, `local/`, guards, git, F5) are in the root [CLAUDE.md](../../CLAUDE.md). Paths below are relative to this package.

## Read-only

- The extension is strictly read-only. It never modifies, writes, or deploys `.bpmn`, `.xsd`, `.zip` or `.twx` files.
- Exports (images, reports, etc.) go to **new** files only and never overwrite an input.

## Inputs

1. Bob output: a single `.bpmn` file, or a `.zip` containing one `.bpmn` and its `.xsd`.
2. IBM BAW `.twx` exports.

## Architecture

| Path | Responsibility |
| --- | --- |
| `lanescope-core` (package) | The Node-free logic, shared with the browser extension and the twx-diff report: the shared model, the TWX conversion (twx-kit's raw model into the model), the diagram XML and its layout (`lanescope-core/diagram`: toDiagramXml, layout, orthogonal router, flow label placement), keyword search, Raw XML search over bytes (`lanescope-core/raw-text`, `lanescope-core/raw-search`), the call graph and the Explorer tree data. See [../lanescope-core/README.md](../lanescope-core/README.md) |
| `src/input/` | Bob file and zip readers (zip reading and the DOCTYPE guard are in twx-kit), the texts of the opened file read from disk for the Raw XML search (`rawFile.ts`) |
| `src/bpmn/` | Bob BPMN reading (`bpmnReader.ts`), ELK in a worker thread (`elkRunner.ts`), and `diagram.ts`: `lanescope-core/diagram` with that worker as its ELK runner (what Lanescope lays out and draws through) |
| `src/xsd/` | XSD handling |
| `src/twx/` | Reads a `.twx` from disk (`twxFile.ts`: twx-kit opens it, `lanescope-core/twx` converts it) |
| `src/validate/` | Validation |
| `src/diff/` | Version comparison: `compare.ts` chooses the engine (twx-diff for two TWX exports, `diff.ts` for anything with Bob output), `twxDiffView.ts` maps twx-diff's result onto the diagram and the Changes tab |
| `src/trace/` | Description traceability check |
| `src/views/` | Custom editor and the Explorer trees (`explorerTree.ts` wraps `lanescope-core/tree-data`) |
| `webview/` | bpmn-js UI |

Parsing, layout, validation, comparison and trace code (`src/input`, `src/bpmn`, `src/xsd`, `src/twx`, `src/validate`, `src/diff`, `src/trace`) must **not** import the `vscode` module, so it is unit-testable in plain Node. ESLint (root `eslint.config.mjs`) enforces this. Code that the browser extension needs too (no `vscode`, no Node API) goes to `lanescope-core`.

## Libraries

Approved runtime dependencies: `jszip`, `bpmn-moddle`, `fast-xml-parser`, `elkjs`, `bpmn-js` (NavigatedViewer only), and the workspace packages `twx-kit`, `lanescope-core`, `twx-diff` and `twx-diff-report` (bundled into `dist/extension.js` and the webview bundles, imported by package name only: `twx-kit`, `lanescope-core`, `twx-diff`, `twx-diff-report` or `<package>/<subpath>`). **Ask before adding any other runtime dependency.**

## Webview

- Strict Content Security Policy.
- Only bundled local scripts (`dist/webview/`); no CDN, no inline scripts.
- No network requests.

## Build

`node esbuild.mjs` (`npm run build` at the root) produces three bundles:
- `dist/extension.js`: extension host (platform `node`, format `cjs`, `vscode` external). ELK runs only in the layout worker: `lanescope-core/diagram-elk` is aliased to a stub (`src/bpmn/noElkInThread.ts`).
- `dist/webview/main.js`: webview UI (platform `browser`, format `iife`).
- `dist/webview/report.js`: the diff report panel (Open report), twx-diff-report's page (platform `browser`, format `iife`).

`npm run package` at the root writes `lanescope-<version>.vsix` into this folder.

## Tests

- vitest. Tests live in `test/**/*.test.ts`. Committed fixtures (Bob output) are in `test/fixtures/synthetic/bob/`; `test/paths.ts` names the folders.
- The TWX conversion is covered in CI by twx-kit's in-memory synthetic export, imported by package name (`twx-kit/testing`, wrapped by `test/syntheticPackage.ts`). The tests of the conversion, search and call graph alone are in `packages/lanescope-core/test/`. Write its XML by hand; never copy from a real export or an IBM toolkit. The readers into the raw model (archive, `package.xml`, BPDs, services, business objects, EPVs, environment variables, UCAs, zip, DOCTYPE, text) are tested in `packages/twx-kit/test/`.
- Tests against real BAW exports take their paths from `test/localFixtures.ts` (files in `<repo root>/local/fixtures/`) and are skipped (`describe.skipIf` / `it.skipIf`) when the file is not there.
- Tests write files only to `<repo root>/local/output/lanescope/` or the OS temp folder.
- Run `npm test` and `npm run build` at the root before finishing any task.
- Refactorings of the reading pipeline: `npm run golden -- before` first, `npm run golden -- after` when done; `diff -r` of the two folders under `local/output/lanescope/golden/` must be empty. The `compare__*.json` files there hold what the comparison gives for pairs of versions (Bob v1 and v2, and the real pairs under `local/fixtures/`).
