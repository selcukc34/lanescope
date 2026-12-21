# Changelog

## Unreleased

### Added

- YAML test files (`*.tw.yaml`) and `tw-mock test`: cases on a service or BPD (a script, pre/post assignment or gateway step, or `steps`), `defaults` deep-merged into each case, `each` for one case per value, expectations on `tw.local` (partial, with the matchers `$any`, `$absent`, `$gt`, `$gte`, `$lt`, `$lte`, `$approx`, `$contains`, `$length`), the gateway path, BPM errors (`throws`) and script errors (`error`), logs, warnings and service calls. Read with `yaml` (ISC, a new dependency; YAML 1.2 core schema, no custom tags) and checked as read: every problem with its line and column, an unknown key with the closest one. Failures in sentences (`tw.local.total is 100, expected 120.`, `Has Total? went to "Priced", expected "Unpriced".` with the conditions tested); the line of a script that failed quoted on the terminal only. Options `--filter`, `--json`, `--junit`, `--results` / `--no-results`, `--verbose`; exit 0, 1, 2. Each export is opened once; each case runs on a `tw` of its own, within its `timeout`.
- Service stubs: `services: { <name>: { returns } }` or `{ calls: [{ when, returns }] }` answer `tw.system.executeServiceByName`; every call is recorded; a call no stub answers fails the case with its inputs.
- `clock` (in `createTw` and test files): `new Date()`, `Date.now()` and `new tw.object.Date()` give a fixed time.
- Snapshots: a case without `expect` is compared with `__snapshots__/<file>.snap.yaml` (the last `tw.local`, the path, a BPM error, the service calls; sorted, dates as ISO text); `--update-snapshots` writes them and names each change (`tw.local.total changed: 120 → 125`); `--ci` fails a case with neither.
- The results file (`.tw-mock/tw-mock-results.json`, schema `tw-mock-results/1`): each case's status, failures, the nodes and flows that ran (names and ids), errors and calls; no script text.
- Library: `runScenario`, `expandCases`, `checkScenario`, `match`, `matches`, `checkExpectation`, `parseScenarioYaml`, `runTests` and the snapshot helpers, for Vitest or Jest tests.
- Strict ES5 check (`checkEs5`, `app.check({ es5: true })`) with acorn: every post-ES5 feature by name, expressions and programs, Rhino extensions (E4X, `for each`) and XML character references left in the text named; lines counted as acorn counts them (LF, CR LF, a lone CR); client-side scripts and toolkits on request.
- The `tw-mock` command line (`dist/tw-mock.cjs`): `check --es5` (text or `--json`; exit 0, 1, 2), `extract` (every script to a file, `index.json`, safe names), `init` (`.gitignore` lines, `exports/`, `tests/`, `tw-mock.config.json`; `--track-exports`).

- Package skeleton and runtime core: `loadTwx` and `createTw`; server script tasks, service pre- and post-assignment scripts, BPD pre- and post-assignments and exclusive gateway decisions run in `node:vm` with a mock `tw` (`tw.local` from the declared variables and their defaults, every EPV and environment variable of the export and its toolkits, `tw.object` business objects and lists, `tw.system` from options). Objects and nodes are found by name with the id as fallback, with rename and id-change warnings.
- `tw.system.throwError(code, message?)` throws a `TwMockBpmError`; `tw.system` service calls run a function the test passes in `system`.
- A flow condition compiles only when its turn comes; its error names the gateway, the flow and the condition text.
