# tw-mock

Runs the server-side JavaScript of an IBM Business Automation Workflow `.twx` export in Node with a mock `tw`: script tasks, the pre- and post-assignments of steps and activities, and the conditions of exclusive gateways. Built on [twx-kit](../twx-kit)'s raw model.

## Status

**Work in progress.** Private, version `0.0.0`, not published; the API is **not stable**. This version runs one script, one list of assignments or one gateway decision at a time. Not yet: a command line, YAML test files, an ES5 check, scaffolding, snapshots, nested calls and running a whole flow. See [docs/design.md](docs/design.md) for the rules, the assumptions and the open questions.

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
| `TwMockBpmError` | What `tw.system.throwError(code, message?)` throws (`code`, `errorMessage`): a result to test for, not a failure of tw-mock. |

Nothing is written to the console: `log.info`, `log.debug`, `log.warn` and `log.error` are collected in `result.logs`.

## License

Apache-2.0.
