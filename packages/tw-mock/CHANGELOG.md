# Changelog

## Unreleased

### Added

- Package skeleton and runtime core: `loadTwx` and `createTw`; server script tasks, service pre- and post-assignment scripts, BPD pre- and post-assignments and exclusive gateway decisions run in `node:vm` with a mock `tw` (`tw.local` from the declared variables and their defaults, every EPV and environment variable of the export and its toolkits, `tw.object` business objects and lists, `tw.system` from options). Objects and nodes are found by name with the id as fallback, with rename and id-change warnings.
- `tw.system.throwError(code, message?)` throws a `TwMockBpmError`; `tw.system` service calls run a function the test passes in `system`.
- A flow condition compiles only when its turn comes; its error names the gateway, the flow and the condition text.
