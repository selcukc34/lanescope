# Changelog

## Unreleased

### Added

- Strict ES5 check (`checkEs5`, `app.check({ es5: true })`) with acorn: every post-ES5 feature by name, expressions and programs, Rhino extensions (E4X, `for each`) and XML character references left in the text named; lines counted as acorn counts them (LF, CR LF, a lone CR); client-side scripts and toolkits on request.
- The `tw-mock` command line (`dist/tw-mock.cjs`): `check --es5` (text or `--json`; exit 0, 1, 2), `extract` (every script to a file, `index.json`, safe names), `init` (`.gitignore` lines, `exports/`, `tests/`, `tw-mock.config.json`; `--track-exports`).

- Package skeleton and runtime core: `loadTwx` and `createTw`; server script tasks, service pre- and post-assignment scripts, BPD pre- and post-assignments and exclusive gateway decisions run in `node:vm` with a mock `tw` (`tw.local` from the declared variables and their defaults, every EPV and environment variable of the export and its toolkits, `tw.object` business objects and lists, `tw.system` from options). Objects and nodes are found by name with the id as fallback, with rename and id-change warnings.
- `tw.system.throwError(code, message?)` throws a `TwMockBpmError`; `tw.system` service calls run a function the test passes in `system`.
- A flow condition compiles only when its turn comes; its error names the gateway, the flow and the condition text.
