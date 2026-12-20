# tw-mock

Runs the server-side JavaScript of an IBM Business Automation Workflow `.twx` export in Node with a mock `tw`: script tasks, the pre- and post-assignments of steps and activities, and the conditions of exclusive gateways. Built on [twx-kit](../twx-kit)'s raw model.

## Status

**Work in progress.** Private, version `0.0.0`, not published; the API is **not stable**. The library runs one script, one list of assignments or one gateway decision at a time; the `tw-mock` command checks scripts against strict ES5 (BAW's Rhino engine), extracts them to files and prepares a project. Not yet: YAML test files, `tw-mock test`, scaffolding, snapshots, nested calls and running a whole flow. See [docs/design.md](docs/design.md) for the rules, the assumptions and the open questions.

## Installation

For now, build it from this repository (a standalone binary and an npm package come later):

```sh
npm ci
npm run build -w tw-mock        # dist/tw-mock.cjs: one file, Node 18 or later
node packages/tw-mock/dist/tw-mock.cjs --help
```

## Command line

```sh
# Every server script, pre/post script, BPD assignment, condition, loop setting,
# message event script and default value, against strict ES5.
tw-mock check exports/App.twx --es5
tw-mock check exports/*.twx --es5 --include-client-side --include-toolkits --json > es5.json

# Every script as a file (default .tw-mock/extract/<app>/), with index.json.
tw-mock extract exports/App.twx --out scripts

# A project for tw-mock tests: .gitignore lines, exports/, tests/, tw-mock.config.json.
tw-mock init
```

`check` prints the problems by object, script and line, with the line quoted (on the terminal only; `--json` holds no script text), and a summary such as `4 problems in 2 scripts of 48 checked`. Exit code: 0 clean, 1 problems found, 2 usage or read error. `extract` refuses a folder that is not empty unless `--force` is given. `init` changes no existing file except by appending missing lines to `.gitignore`; with `--track-exports` it does not ignore `*.twx` (exports can contain business data: only in a private repository, if CI needs them).

## Not a security sandbox

Scripts run in `node:vm`, which is **not a security boundary**: a script can reach Node through the objects it is given. Run only exports you trust (your own).

## Example

```ts
import { loadTwx, createTw, runScript, TwMockBpmError } from 'tw-mock';

const app = await loadTwx('./exports/App.twx'); // a path, the bytes, or a twx-kit TwxFile
const svc = app.service('Price Order'); // by name, else id; or { name, id }

const tw = svc.createTw({ local: { amount: 100 }, environment: 'development' });
const result = svc.script('Compute Total').run(tw); // { logs, warnings }; tw.local is changed
console.log(tw.local.total, result.logs);

const flow = svc.gateway('Has Total?').decide(tw); // { id, name, targetId, targetName, isDefault, tested, ... }

const bpd = app.process('Order BPD');
const bpdTw = bpd.createTw();
bpd.preAssignment('Review Order').run(bpdTw).assignments; // [{ target, value, result }]

// A BPM error a script throws is the result a test checks:
try {
  svc.script('Validate Order').run(svc.createTw({ local: { amount: -1 } }));
} catch (e) {
  if (e instanceof TwMockBpmError) console.log(e.code); // tw.system.throwError("NEGATIVE_AMOUNT", ...)
}

// Service calls are stubbed with a function:
const stubbed = svc.createTw({
  system: { executeServiceByName: (name, inputs) => ({ total: inputs.amount * 2 }) },
});

// Without an export:
const plain = createTw({ local: { items: ['a'] }, system: { user: { fullName: 'Test User' } } });
runScript(plain, 'tw.local.count = tw.local.items.listLength;');
```

## What it provides

| Export | What |
| --- | --- |
| `loadTwx(source, { toolkits?, timeout? })` | Opens an export: its business objects, EPVs and environment variables and those of its packed toolkits. Returns a `TwMockApp`. |
| `app.service(ref)`, `app.process(ref)` | A service or a BPD (`TwMockService`, `TwMockProcess`), by name, id or `{ name, id }`. |
| `.createTw({ local, epv, env, system, environment, timeout })` | A `tw` with the object's inputs, outputs and private variables and their defaults, every EPV and environment variable of the export. |
| `.script(node)`, `.preAssignment(node)`, `.postAssignment(node)` | A server script (`run(tw)`, `compile()`); BPD pre- and post-assignments run as `target = value` lists. |
| `.gateway(node).decide(tw)` | The flow an exclusive gateway takes. |
| `createTw(options)`, `runScript(tw, text)`, `evaluate(tw, expression)` | The same runtime without an export. |
| `createList`, `isTwList`, `TwMap`, `twWarnings(tw)` | The mock list and map, and every warning a `tw` collected. |
| `TwMockError`, `TwMockNotMockedError`, `TwMockLookupError`, `TwMockScriptError` | What it throws when something cannot run. A script error names the object, the node, the kind and the line (and the text of a flow condition). |
| `app.check({ es5: true, includeClientSide?, includeToolkits? })`, `checkEs5(text, { kind })` | The strict ES5 check over the export, or over one text. |
| `app.scripts()`, `extractScripts(app, dir)`, `initProject(dir)`, `runCli(argv, io)` | What the command line uses. |
| `TwMockBpmError` | What `tw.system.throwError(code, message?)` throws (`code`, `errorMessage`): a result to test for, not a failure of tw-mock. |

Nothing is written to the console: `log.info`, `log.debug`, `log.warn` and `log.error` are collected in `result.logs`.

## License

Apache-2.0.
