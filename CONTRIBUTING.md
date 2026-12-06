# Contributing to Lanescope

Thanks for your interest in Lanescope. Bug reports, ideas and pull requests are welcome.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). To report a security issue, follow [SECURITY.md](SECURITY.md); please don't open a public issue for it.

## Repository layout

This repository is an npm workspace. Each package lives in `packages/<name>/`; the Lanescope extension is in `packages/lanescope/`, the browser extension in `packages/lanescope-browser/`, their shared Node-free logic in `packages/lanescope-core/`, the TWX reader in `packages/twx-kit/` and the TWX comparison in `packages/twx-diff/`. The root holds the shared tooling: one `package-lock.json`, the dev dependencies, `eslint.config.mjs`, `tsconfig.base.json`, `vitest.config.ts` and the repository checks in `scripts/`.

Packages import each other by package name only (for example `'twx-kit'`), never through a relative path out of their folder. `npm run lint` checks this.

## Ground rules

- **Read-only.** The extension never writes, changes or deploys a `.bpmn`, `.xsd`, `.zip` or `.twx` file. A change that would break this will not be merged.
- **No network.** The extension and its webview make no network requests and send no telemetry. Webview scripts are bundled locally; no CDN.
- **Dependencies.** The runtime dependencies are `jszip`, `bpmn-moddle`, `fast-xml-parser`, `elkjs` and `bpmn-js`. Please open an issue before adding another one.
- **English** for code, comments, UI text, commit messages and docs.
- Parsing, model, layout and validation code (`packages/lanescope/src/input`, `bpmn`, `xsd`, `validate`, `diff`, `trace`) does not import `vscode`, so it can be tested in plain Node. `packages/lanescope-core` (model, TWX conversion, search, call graph, tree data) uses no Node API either, so it runs in a browser. ESLint and `npm run check:browser-safe` check this.

## Never commit BAW exports: the local/ folder

`.twx` files can contain customer processes, endpoints, user names and IBM toolkit content. **Never commit BAW exports.** Everything private, and everything tests and tools write, goes under `local/` at the repository root, which git ignores:

| Folder | Holds |
| --- | --- |
| `local/fixtures/` | Real BAW exports, under the names in `packages/lanescope/test/localFixtures.ts` |
| `local/f5/` | Copies for manual testing (`npm run f5:prepare`) |
| `local/output/` | Test and tool output |
| `local/notes/` | Your notes |

- Tests against real exports are skipped when a file is missing. CI runs without them.
- To test the TWX readers in CI, extend the synthetic export in `packages/lanescope/test/syntheticTwx.ts`. Write its XML by hand; don't copy it from a real export or an IBM toolkit.
- Don't commit anything derived from a real export either (screenshots, extracted XML, test output), nor customer names, endpoints or personal paths.
- `npm run lint` runs `scripts/check-tracked-files.mjs`, which fails when git tracks a file that must not be in the repository. CI also scans every push and pull request with gitleaks.

## Build and test

Requires Node.js 20 or later (CI uses Node.js 22). Run everything from the repository root:

```sh
npm ci                # install the exact locked dependencies of every package
npm run lint          # ESLint, package boundary check, tracked-file guard
npm run typecheck     # tsc for every package and the repository scripts
npm test              # all unit tests (vitest), every package and scripts/
npm run build         # type-check, then bundle into packages/lanescope/dist/
npm run package       # production build, then packages/lanescope/lanescope-<version>.vsix
```

To run a script of one package only, add `-w <package>`, for example `npm run watch -w lanescope` or `npm test -w lanescope`.

Tests live in `packages/<name>/test/**/*.test.ts`. Add or update tests with every change in behavior.

## Run the extension from source (F5)

1. Open the repository root folder in VS Code or IBM Bob.
2. Run `npm run f5:prepare`. It deletes `local/f5/` and writes fresh copies there: the committed Bob fixtures, `synthetic.twx` (the synthetic export of `twx-kit/testing`) and the `.twx` files under `local/fixtures/`, if any. Anything made there by hand is lost on the next run.
3. Press **F5** ("Run Lanescope"). This builds `packages/lanescope` and opens an Extension Development Host window.
4. In that window, open files from `local/f5/` only. Never open or edit the committed fixtures in `packages/*/test/fixtures/`.

## Optional pre-commit hook

To run the tracked-file guard before every commit, you can add a hook yourself. It is not installed for you. For example, `.git/hooks/pre-commit` (make it executable with `chmod +x`):

```sh
#!/bin/sh
# Runs against the index, so staged files are checked.
exec node scripts/check-tracked-files.mjs
```

## Branches and pull requests

1. Fork the repository (or create a branch if you have write access). Branch from `main` with a short descriptive name, for example `fix/empty-lane-height` or `feat/service-variables`.
2. Keep a pull request to one topic. Stage files by name (`git add <path>`), not with `git add -A` or `git add .`. Run `npm run lint && npm test && npm run build` before pushing.
3. Add a line to the **Unreleased** section of `packages/lanescope/CHANGELOG.md` for any change users will notice.
4. Open the pull request against `main` and fill in the template. CI (secret scan, tracked-file guard, lint, tests, build, package) must pass.
5. A maintainer reviews it. Write the title as you would a commit message.

## Releases

Maintainers release by updating `version` in `packages/lanescope/package.json`, moving the **Unreleased** notes to a `## <version> — <date>` section in `packages/lanescope/CHANGELOG.md`, and pushing a `v<version>` tag. The release workflow checks that the tag matches the package version, runs CI and attaches the `.vsix` to a GitHub Release.
