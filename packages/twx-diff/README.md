# twx-diff

Compares two IBM Business Automation Workflow `.twx` exports of the same app (two snapshots) and reports what changed: processes, services, business objects, EPVs, environment variables, UCAs and the other objects; the activities, flows and lanes inside processes and services; scripts line by line; mappings; toolkit dependencies. It is meant for reviewing a pull request that updates a `.twx` kept in git, without opening Process Designer.

## Status

Private, version `0.0.0`, not published yet (the name is meant for npm). The result format is versioned (`schemaVersion: 1`); the API is **not stable**. Built on [twx-kit](../twx-kit)'s raw model, and on nothing else. See [docs/design.md](docs/design.md) for the matching rules and what is compared.

## What it provides

| Import | What |
| --- | --- |
| `twx-diff` | Node-free (runs in a browser): `diffTwx(baseBytes, headBytes, options)`, `diffApps(base, head, options)` (two opened exports), `diffExportSets(base[], head[], options)` (paired by app), `appKey`, `pairExports`, `renderText`, `renderMarkdown`, `escapeMarkdown` (the renderer's escaping, for text around its output), `TwxDiffError`, the result types; the labels the renderers use (`objectLabel`, `generatedLabels`, `kindLabel`, `summaryRows`, `toolkitText`, `locationText`, `fieldText`, `placeScripts`, `wholeScriptsNote`, `regeneratedText`, …) for other views of the result (the HTML report, Lanescope's Changes tab, lanescope-browser's Changes tab), and `VERSION`. |
| `twx-diff/node` | Reading from disk: `openExport(path)`, `diffPaths(base, head, options)` (files or folders), `runCli(argv, io)`. |
| `twx-diff` (bin) | The command line below (`dist/twx-diff.cjs`, built by `npm run build`). |
| `twx-diff/testing` | The synthetic pair of the tests (`syntheticPair()`, built in memory from twx-kit's synthetic export), for packages built on the result (twx-diff-report). |

Options: `includeToolkitContents` (default false) also compares the objects of a toolkit whose snapshot changed; `useVersionIds` (default true) skips objects whose `package.xml` versionId did not change.

## Example

```ts
import { readFile } from 'node:fs/promises';
import { diffTwx, renderMarkdown } from 'twx-diff';

const result = await diffTwx(await readFile('Loans - 1.2.twx'), await readFile('Loans - 1.3.twx'), {
  baseName: 'Loans - 1.2.twx',
  headName: 'Loans - 1.3.twx',
});
for (const o of result.apps[0].objects) if (o.status !== 'unchanged') console.log(o.status, o.kind, o.name);
console.log(renderMarkdown(result, { includeCode: false, maxLength: 60000 }));
```

[twx-diff-report](../twx-diff-report) turns a result into a self-contained HTML report (diagrams, code diffs); twx-diff does not depend on it.

## Command line

```sh
twx-diff <base> <head> [--format text|markdown|json] [--include-toolkits] [--include-code]
```

- `<base>`, `<head>`: two `.twx` files of the same app, or two folders of `.twx` files (not recursive), paired by app and never by file name ("App - 1.2.twx" and "App - 1.3.twx" are the same app).
- `--format`: `text` (default), `markdown` (for a pull request comment: a summary table and one collapsible section per changed object) or `json` (the whole result).
- `--include-toolkits`: compare the objects of toolkits whose snapshot changed.
- `--include-code`: show script hunks and mapping expressions (hidden by default: "Script changed (+5 −2 lines)").
- Exit code: `0` no differences, `1` differences, `2` error (a file that cannot be read, a limit, a DOCTYPE in `package.xml`, two different apps, two exports of one app in one folder), as `git diff --exit-code`. Errors are one line on stderr.

Inside this repository: `npm run build -w twx-diff`, then `node packages/twx-diff/dist/twx-diff.cjs <base> <head>`.

## Result

`TwxDiffResult` (`src/types.ts`): per app, the export headers (file name, branch, snapshot, BAW version), counts per category, the number of pairs each matching pass made, toolkit changes, and every object with its status (`added`, `removed`, `renamed`, `changed`, `unchanged`), its changed values, items (inputs, outputs, variables, fields, ...), elements (nodes, flows, lanes), scripts (location, line counts, both texts, hunks), mappings, what an added or removed object holds, and who calls it. Layout-only changes (positions, sizes, ports) are counted and named, not listed as changes. Objects BAW generates (named after their id) whose element ids it generated again, with nothing else changed, are counted as regenerated, not reported. The result holds file names only, never a path.

## Limits

- Reading is twx-kit's: the same limits (file size, entry count, entry size, total size, so a zip bomb stops) and the DOCTYPE guard.
- Coach UI, coach views, managed file payloads and external service files are compared by their normalised XML only (changed or not, with a digest).
- Values of environment variables and EPV variables whose name looks secret (password, secret, token, key, credential) are masked as `***`.
- The markdown renderer escapes every name and text for markdown and HTML, keeps `@` and `#` from mentioning or linking, and cuts at `maxLength` by dropping whole object sections from the end ("N more objects, see the full report").
- `renderMarkdown`'s `linkFor(objectId, nodeId, { app, toolkit })` sends object titles, element lines, calls and callers to another page (the HTML report's deep links, as [lanescope-action](../lanescope-action) does); only `http(s)` URLs and `#` fragments are used, percent-encoded where a link could break. Without it, links go to the sections inside the markdown.
- Toolkit contents are compared only on request and only when both snapshots are packed.

## Tests

`npm test` at the root. The comparison runs on two snapshots of twx-kit's synthetic export built in memory (`test/syntheticPair.ts`: one edit per scenario); the JSON result and the markdown and text renderings are file snapshots under `test/__snapshots__/`. Tests against real exports read `<repo root>/local/fixtures/pairs/diff-base.twx` and `diff-head.twx` and are skipped without them.

## License

Apache-2.0. Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
