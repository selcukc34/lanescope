# CLAUDE.md

Standing rules for the whole **lanescope** repository (public: github.com/selcukc34/lanescope). Rules for one package are in that package's `CLAUDE.md`. Not affiliated with IBM: keep IBM names out of package titles and branding.

## Language

Everything in the repository (code, comments, UI text, docs, commit messages, PR titles and descriptions) is in English. The language for chatting with the maintainer is set in CLAUDE.local.md and takes precedence for replies.

## Monorepo

npm workspaces; one `package-lock.json` and the dev dependencies at the root, runtime dependencies in each package.

| Package | Status | What it is | Rules |
| --- | --- | --- | --- |
| `packages/lanescope` | released (Open VSX `selcukc.lanescope`) | Read-only VS Code extension that renders IBM BAW processes as BPMN diagrams | [packages/lanescope/CLAUDE.md](packages/lanescope/CLAUDE.md) |
| `packages/twx-kit` | used by Lanescope (not published yet) | UI-independent reader of `.twx` exports into a raw model, shared by Lanescope and tw-mock | [packages/twx-kit/docs/design.md](packages/twx-kit/docs/design.md) |
| `packages/lanescope-browser` | private, not published | Chrome and Edge MV3 side panel next to BAW Process Designer: downloads the open branch with the browser session (no credentials, no content script, data stays in the browser) and searches and browses it with lanescope-core (keyword and Raw XML search, Details, Explorer) and compares it with a snapshot with twx-diff and twx-diff-report (Changes) | [packages/lanescope-browser/README.md](packages/lanescope-browser/README.md) |
| `packages/lanescope-core` | used by Lanescope (private) | Lanescope's Node-free logic (model, TWX conversion, diagram XML and layout in `lanescope-core/diagram`, search, call graph, Explorer tree data), for Lanescope and the browser extension; imports only `twx-kit/core` among the workspace packages (bpmn-moddle and elkjs for the diagram) | [packages/lanescope-core/README.md](packages/lanescope-core/README.md) |
| `packages/twx-diff` | private, not published yet (the name is meant for npm) | Compares two `.twx` exports of one app on twx-kit's raw model: objects, activities, flows, scripts, mappings, toolkits; JSON, text and markdown, and a `twx-diff` CLI. Node-free root entry (`twx-kit/core` only), Node part in `twx-diff/node` | [packages/twx-diff/docs/design.md](packages/twx-diff/docs/design.md) |
| `packages/twx-diff-report` | private, not published | A self-contained HTML report of a twx-diff comparison (diagrams with Lanescope's marks, code diffs, tables, deep links), with a `twx-diff-report` CLI; Node-free root entry and page, Node part in `twx-diff-report/node` | [packages/twx-diff-report/README.md](packages/twx-diff-report/README.md) |
| `packages/lanescope-action` | prepared for GitHub Marketplace, not published yet (never on npm) | GitHub Action (composite) that compares the `.twx` exports a pull request changes with a baseline, writes one updated pull request comment (no code) and attaches the HTML report per app as an unzipped workflow artifact; platform-independent core (`src/core`) and a GitHub adapter (`src/github`); `dist/` is not committed here. Released by `.github/workflows/publish-action.yml` to the release repository `selcukc34/lanescope-action` (release tree: `npm run assemble`; tags `vX.Y.Z`, `v1` there and `lanescope-action-vX.Y.Z` here) | [packages/lanescope-action/README.md](packages/lanescope-action/README.md), [docs/RELEASING.md](packages/lanescope-action/docs/RELEASING.md) |
| `packages/tw-mock` | v0.1.0 prepared (not released yet; never on npm): `tw-mock.cjs` on a GitHub Release and the Docker image `ghcr.io/selcukc34/tw-mock` | Runs the server-side JavaScript of a `.twx` (script tasks, pre/post assignments, gateway conditions) in Node with a mock `tw` (`node:vm`, not a security sandbox): `loadTwx`, `createTw`; objects and nodes by name with the id as fallback; on twx-kit's raw model. A `tw-mock` bin (`dist/tw-mock.cjs`, esbuild): `check` (strict ES5 with acorn and lint, both by default), `extract`, `init`, `scaffold`, `test` (YAML scenario files `*.tw.yaml`, read with `yaml`: cases, matchers, service stubs, a fixed clock, snapshots written on the first run; JUnit, a results file, coverage and a self-contained HTML report with `--report`, rendered Node-free by `renderReport`; `runScenario` for library tests); data flow between steps (`dataFlow`): scaffold writes chain cases (shape snapshots by default), `test` prints impact warnings, `scaffold --add-missing` appends what files lack; a `call` step evaluates a call node's input mappings without running the callee. No nested calls or whole-flow runs yet | [packages/tw-mock/docs/design.md](packages/tw-mock/docs/design.md), [docs/RELEASING.md](packages/tw-mock/docs/RELEASING.md) |

- Packages import each other **by package name only** (e.g. `'twx-kit'`), never by a relative path out of their folder or a `packages/...` path. `scripts/check-package-boundaries.mjs` enforces this.
- Allowed dependencies between packages: `lanescope` → `lanescope-core`, `twx-kit`, `twx-diff` (its root entry: Lanescope compares two TWX exports with it), `twx-diff-report` (its Node-free entries: Lanescope's Open report panel); `lanescope-browser` → `lanescope-core`, `twx-kit` (`src/` through `twx-kit/core`), `twx-diff` (its root entry), `twx-diff-report` (its Node-free entries: the Changes tab and the report page); `lanescope-core` → `twx-kit` only (through `twx-kit/core`); `twx-diff` → `twx-kit` only (`src/` through `twx-kit/core`; never `lanescope-core` or `twx-diff-report`, which are private while twx-diff is meant for npm); `twx-diff-report` → `twx-diff`, `lanescope-core`, `twx-kit` (`src/` through `twx-kit/core`); `lanescope-action` → `twx-diff`, `twx-diff-report`, `twx-kit` (`src/` through `twx-kit/core`, `twx-diff`, `twx-diff-report` and `twx-diff-report/node`); `tw-mock` → `twx-kit` only (any entry: a Node package); `twx-kit` → none; nothing imports `lanescope-browser`, `lanescope-action` or `tw-mock`. The boundary check enforces this too.
- Root commands run everything: `npm run lint` (ESLint, boundary check, tracked-file guard, browser-safe check of lanescope-core, lanescope-browser, twx-diff's root entry, twx-diff-report's root entry and page, and tw-mock's report module), `npm run typecheck`, `npm test` (every package and the repository script tests), `npm run build`, `npm run package`. CI uses the same commands.
- Tags `vX.Y.Z` are Lanescope releases (version in `packages/lanescope/package.json`). Tags `lanescope-action-vX.Y.Z` mark the commit a lanescope-action release was built from (made by `publish-action.yml`; they do not start `release.yml`). Tags `tw-mock-vX.Y.Z` are tw-mock releases (`release-tw-mock.yml`; the Docker image by hand with `docker-tw-mock.yml`); they do not start `release.yml` either. lanescope-browser has no release or publishing; CI keeps its zip as a workflow artifact.

## Private files: local/

All private files and all test or tool output live under `local/` at the repository root. `.gitignore` excludes it; nothing under it is ever committed.

| Folder | Holds |
| --- | --- |
| `local/fixtures/` | Real BAW `.twx` exports (names in `packages/lanescope/test/localFixtures.ts`) |
| `local/f5/` | Copies for manual (F5) testing, made by `npm run f5:prepare` |
| `local/output/<package>/` | Everything tests and tools write |
| `local/notes/` | Personal notes |

- BAW exports never go to the repository: they may contain customer data and IBM toolkit content. Never commit a `.twx` file, an output derived from one, or customer names, endpoints, user names or personal paths.
- Tests write only to `local/output/<package>/` or the OS temp folder, never into `test/` or a fixture folder.
- Committed fixtures are hand-written synthetic data only (under `packages/*/test/fixtures/synthetic/`, or built in memory). Never copy from a real export or an IBM toolkit.

## Guards

- `scripts/check-tracked-files.mjs` fails when git tracks a `.twx`, anything under `local/`, an old `test/fixtures/local|twx/` path, keys or certificates, `.env*` (but `.env.example`), `.npmrc`, a `.zip` outside `packages/*/test/fixtures/synthetic/`, a stray `*-description.md` or a file over 1 MB (screenshots in `media/screenshots/` excepted).
- CI runs gitleaks on every push and pull request.
- `media/screenshots/` stays at the root: the published README loads the images from `raw.githubusercontent.com/.../main/media/screenshots/`.

## Git

- Stage files by name (`git add <path> ...`). Never use `git add -A`, `git add .` or `git commit -a`. Run `git status` before every commit and make sure only intended files are staged; never commit F5 leftovers or generated test files.
- Manual (F5) testing: open the repository root, press F5, use copies under `local/f5/` only (`npm run f5:prepare`). Never create or modify files under committed fixture folders during manual tests. F5 instructions in reports must point to `local/f5/` paths.
- Never commit anything derived from `local/`.
