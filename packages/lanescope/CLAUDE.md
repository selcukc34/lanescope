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
| `src/input/` | Bob file and zip readers, DOCTYPE messages (zip reading and the DOCTYPE guard are in twx-kit), the texts of the files inside the opened file for the Raw XML search (`rawText.ts`, through `twx-kit/text-entries`) |
| `src/model/` | Shared intermediate model |
| `src/bpmn/` | BPMN reading and layout |
| `src/xsd/` | XSD handling |
| `src/twx/` | TWX conversion: twx-kit reads the export into its raw model (archive, BPDs, services, business objects); `src/twx` converts the raw model into the shared model and never reads object XML itself |
| `src/validate/` | Validation |
| `src/diff/` | Version comparison |
| `src/trace/` | Description traceability check |
| `src/search/` | Keyword search index and query; Raw XML search (`rawSearch.ts`: plain text over the raw files, no regular expressions) |
| `src/views/` | Custom editor and the Explorer trees (`treeData.ts` builds their items, vscode-free) |
| `webview/` | bpmn-js UI |

Parsing, model, layout, validation, comparison, trace and search code (`src/input`, `src/model`, `src/bpmn`, `src/xsd`, `src/twx`, `src/validate`, `src/diff`, `src/trace`, `src/search`) must **not** import the `vscode` module, so it is unit-testable in plain Node. ESLint (root `eslint.config.mjs`) enforces this.

## Libraries

Approved runtime dependencies: `jszip`, `bpmn-moddle`, `fast-xml-parser`, `elkjs`, `bpmn-js` (NavigatedViewer only), and the workspace package `twx-kit` (bundled into `dist/extension.js`, imported by package name only: `twx-kit` or `twx-kit/<subpath>`). **Ask before adding any other runtime dependency.**

## Webview

- Strict Content Security Policy.
- Only bundled local scripts (`dist/webview/`); no CDN, no inline scripts.
- No network requests.

## Build

`node esbuild.mjs` (`npm run build` at the root) produces two bundles:
- `dist/extension.js`: extension host (platform `node`, format `cjs`, `vscode` external).
- `dist/webview/main.js`: webview UI (platform `browser`, format `iife`).

`npm run package` at the root writes `lanescope-<version>.vsix` into this folder.

## Tests

- vitest. Tests live in `test/**/*.test.ts`. Committed fixtures (Bob output) are in `test/fixtures/synthetic/bob/`; `test/paths.ts` names the folders.
- The TWX conversion is covered in CI by twx-kit's in-memory synthetic export, imported by package name (`twx-kit/testing`, wrapped by `test/syntheticPackage.ts`). Write its XML by hand; never copy from a real export or an IBM toolkit. The readers into the raw model (archive, `package.xml`, BPDs, services, business objects, EPVs, environment variables, UCAs, zip, DOCTYPE, text) are tested in `packages/twx-kit/test/`.
- Tests against real BAW exports take their paths from `test/localFixtures.ts` (files in `<repo root>/local/fixtures/`) and are skipped (`describe.skipIf` / `it.skipIf`) when the file is not there.
- Tests write files only to `<repo root>/local/output/lanescope/` or the OS temp folder.
- Run `npm test` and `npm run build` at the root before finishing any task.
- Refactorings of the reading pipeline: `npm run golden -- before` first, `npm run golden -- after` when done; `diff -r` of the two folders under `local/output/lanescope/golden/` must be empty.
