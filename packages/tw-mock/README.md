# tw-mock

Runs the server-side JavaScript of an IBM Business Automation Workflow `.twx` export in Node with a mock `tw`: script tasks, the pre- and post-assignments of steps and activities, and the conditions of exclusive gateways. Tests are YAML files: no TypeScript needed, only the export from Process Designer. Built on [twx-kit](../twx-kit)'s raw model.

## Status

**Work in progress.** Private, version `0.0.0`, not published; the format and the API are **not stable**. The `tw-mock` command runs YAML test files (`tw-mock test`), checks scripts against strict ES5 (BAW's Rhino engine), extracts them to files and prepares a project. The library runs one script, one list of assignments or one gateway decision at a time, and runs scenarios from TypeScript tests. Not yet: an HTML report, scaffolding test files from an export, nested calls and running a whole flow. See [docs/design.md](docs/design.md) for the rules, the assumptions and the open questions.

## Installation

There is no binary or npm package yet: **build it from source**.

```sh
npm ci
npm run build -w tw-mock        # dist/tw-mock.cjs: one file, Node 18 or later
node packages/tw-mock/dist/tw-mock.cjs --help
```

The examples below write `tw-mock` for `node <path>/dist/tw-mock.cjs`.

## Export → init → test

1. Export the process app from Process Designer (a `.twx` file).
2. `tw-mock init` in a new folder: `exports/`, `tests/`, `tw-mock.config.json` and `.gitignore` lines (exports are ignored: they can hold business data).
3. Put the export in `exports/`, write `tests/<something>.tw.yaml` (below).
4. `tw-mock test`.

```text
my-tests/
  exports/OrderApp.twx           the export (not committed)
  tests/price-order.tw.yaml      your cases
  tests/__snapshots__/           written by --update-snapshots
  tw-mock.config.json            { "exports": "exports", "tests": "tests" }
```

## Test files

A test file names a service (or a BPD) and lists cases. Each case sets the inputs, runs one or more steps on a `tw` of its own and says what it expects.

```yaml
# tests/price-order.tw.yaml
twx: ../exports/OrderApp.twx        # optional: without it, the one .twx in exports/
service: Price Order                # or process: <BPD>; { name: …, id: … } warns about a rename
defaults:                           # every case starts from these (deep-merged)
  environment: test                 # development, test, staging, production or "2093.1"
  epv: { ShippingRules: { ratePerKg: 2.5 } }
  system: { process: { instanceId: "1001" } }
  clock: 2026-01-15T09:00:00Z       # new Date() in the scripts; without it the real time
  services:                         # stubs of tw.system.executeServiceByName
    Get Customer: { returns: { customer: { name: Alice } } }
cases:
  - name: normal order gets surcharge
    local: { amount: 100 }
    script: Compute Total           # one step: script, preAssignment, postAssignment or gateway
    expect:
      local: { total: 120 }         # partial: keys not written are not looked at

  - name: zero amount is unpriced
    local: { amount: 0 }
    steps:                          # several steps, in order, on the same tw
      - script: Compute Total
      - gateway: Has Total?
    expect:
      path: Unpriced                # where the last gateway went (target or flow name)

  - name: negative amount throws
    local: { amount: -1 }
    script: Validate
    expect:
      throws: { code: INVALID_AMOUNT }   # tw.system.throwError; error: "text" for a script error

  - name: each amount
    each: { amount: [1, 10, 1000] }      # one case per value: "each amount (amount: 10)"
    script: Compute Total
    expect: { local: { total: { $gt: 0 } } }
```

| Key | What |
| --- | --- |
| `twx` | The export, relative to the test file. Without it: the one `.twx` in the `exports` folder of `tw-mock.config.json` (an error when there are none or several). |
| `service`, `process` | The service or BPD the steps belong to: a name (else an id), or `{ name, id }`. |
| `defaults` | Inputs every case starts from; a case's own values are deep-merged over them (`services` by service name). |
| `local`, `epv`, `env`, `system` | `tw.local`, `tw.epv`, `tw.env`, `tw.system` values. Lists are YAML lists. |
| `environment` | Which environment values `tw.env` holds. An envTypeId goes in quotes (`"2093.1"`). |
| `clock` | The time scripts see (`new Date()`, `Date.now()`, `new tw.object.Date()`). |
| `services` | Stubs of `tw.system.executeServiceByName` (below). |
| `timeout` | The case's time limit in milliseconds, all steps together (default 5000). |
| `script`, `preAssignment`, `postAssignment`, `gateway` | One step, by node name (else id) or `{ name, id }`. |
| `steps` | Several steps in order: `- script: …`, `- gateway: …`. The case stops at the first error. |
| `each` | `{ <local name>: [values] }`: one case per value; several keys give every combination. |
| `expect` | What the case expects (below). Without it, the case is compared with its snapshot. |

YAML is read with the 1.2 core schema: no custom tags, no merge keys (`<<`), each key once; anchors and aliases (`&walk`, `*walk`) work. `2026-01-15` stays text, `"100"` is text, `100` a number. A mistake is reported with its line and column, and an unknown key with the closest one:

```text
tests/price-order.tw.yaml
  ✗ line 12:5: unknown key "expct" in a case — did you mean "expect"?
```

### Expectations

| Key | Passes when |
| --- | --- |
| `local` | `tw.local` has these values (partial, with matchers). |
| `path` | The last gateway went to this target node or flow (both names are accepted); a list: every gateway, in order. |
| `throws` | A script threw this BPM error (`tw.system.throwError`): `code` and a part of `message`. |
| `error` | A script failed with an error whose message contains this text. |
| `logs` | Each item matches at least one `log.*` call: `{ level: info, $contains: "text" }` or `{ level, message }`. |
| `warnings` | `none`: no warning at all (a rename, an undeclared local, …); a list: each item matches a warning. |
| `calls` | `{ Get Customer: { count: 1, inputs: { id: c1 } } }`: how many calls, and inputs at least one call had. |

A case that throws an error it does not expect fails with that error.

### Matchers

| Matcher | Passes when the value |
| --- | --- |
| `120`, `"text"`, `true`, `null` | is equal and of the same type: `"100"` is not `100`, and the message says so. A date equals its ISO text (`"2026-01-15T09:00:00.000Z"`). |
| `{ a: 1 }` | is an object with at least these keys (others are not looked at). |
| `[1, 2]` | is a list of exactly these items. |
| `{ $any: true }` | is set (null counts). |
| `{ $absent: true }` | is not set (null is a value: write `null` to expect it). |
| `{ $gt: 0 }`, `$gte`, `$lt`, `$lte` | is a number in range (several at once: `{ $gt: 0, $lt: 10 }`). |
| `{ $approx: { value: 1.2, tolerance: 0.01 } }` | is a number near the value (tolerance default 0.000001). |
| `{ $contains: "x" }` | is text containing it, or a list with an item that matches it. |
| `{ $length: 3 }` | is text or a list of that length; takes a matcher too (`{ $length: { $gt: 0 } }`). |

An unknown `$` key is an error when the file is read (`unknown matcher "$contain" — did you mean "$contains"?`).

### Service stubs

A YAML file cannot hold a function, so a script's `tw.system.executeServiceByName(name, inputs)` is answered by `services`:

```yaml
services:
  Get Customer: { returns: { customer: { name: Alice } } }   # every call
  Get Rate:
    calls:                                    # tried in order; the first whose when matches answers
      - when: { region: EU }                  # partial, with matchers
        returns: { rate: 2.5 }
      - returns: { rate: 3 }                  # no when: any call
```

A call no stub answers fails the case: `"Get Rate" was called with {"region":"US"}; no stub matched (…)`. Every call is recorded for `expect.calls` and the snapshot.

### Snapshots

A case without `expect` is compared with a snapshot. `tw-mock test --update-snapshots` writes what each such case gave (the last `tw.local`, the gateway path, a BPM error, the service calls; never the logs) to `__snapshots__/<file>.snap.yaml` next to the test file: keys sorted, dates as ISO text, so the file only changes when the result does. It says what changed (`tw.local.total changed: 120 → 125`). A later run fails on any difference, with the same sentences. Commit the snapshot files and review their changes like code.

Without a snapshot the case passes with a note; with `--ci` it fails.

> **Warning:** snapshots hold the values the scripts computed from **your test inputs**. Write those inputs yourself; never make snapshots (or test files) from real customer data.

## Running tests

```sh
tw-mock test                                   # every tests/**/*.tw.yaml
tw-mock test tests/price-order.tw.yaml other/  # files or folders
tw-mock test --filter surcharge                # cases whose name contains the text
tw-mock test --update-snapshots                # record the cases without expect
tw-mock test --ci --junit reports/junit.xml    # in CI
```

| Option | What |
| --- | --- |
| `--filter <text>` | Only the cases whose name contains the text (any case). |
| `--json` | The result as JSON on stdout (the results file's content), nothing else. |
| `--junit <file>` | Also JUnit XML: a suite per file, a test case per case (Jenkins, GitHub Actions reporters). |
| `--results <file>` | Where the results file goes (default `.tw-mock/tw-mock-results.json`); `--no-results`: none. |
| `--update-snapshots` | Write the snapshots (not with `--ci`). |
| `--ci` | A case with neither `expect` nor a snapshot fails. |
| `--verbose` | The logs and warnings of every case. |

Each export is opened once, however many files use it. Each case runs on a `tw` of its own: one that fails does not stop the others. A failure is explained in sentences, without a stack trace; for a script that failed, the line is quoted (on the terminal only: `--json`, `--junit` and the results file hold no script text):

```text
tests/price-order.tw.yaml (service "Price Order")
  ✗ zero amount is unpriced
    Has Total? went to "Priced", expected "Unpriced".
      tested: tw.local.total > 0 → true
  ✗ normal order gets surcharge
    tw.local.total is 120, expected 125.

Cases: 2 failed, 0 passed, 2 total
Time: 0.02 s
```

Exit code: **0** every case passed, **1** a case failed, **2** a test file, `tw-mock.config.json` or an export could not be used (or a node it names does not exist).

## CI

The export must be available to the job; it is ignored by git by default because it can hold business data (`tw-mock init --track-exports` only in a private repository). A GitHub Actions job, building tw-mock from source:

```yaml
- uses: actions/checkout@v4
  with: { repository: selcukc34/lanescope, path: lanescope }
- uses: actions/setup-node@v4
  with: { node-version: 20 }
- run: npm ci && npm run build -w tw-mock
  working-directory: lanescope
- run: node lanescope/packages/tw-mock/dist/tw-mock.cjs test --ci --junit reports/junit.xml
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: tw-mock-results
    path: |
      reports/
      .tw-mock/tw-mock-results.json
```

## Other commands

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

## Library

### Scenarios in Vitest or Jest

The YAML format is a plain object for `runScenario`; the matchers are exported too.

```ts
import { beforeAll, expect, it } from 'vitest';
import { loadTwx, match, runScenario, type TwMockApp } from 'tw-mock';

let app: TwMockApp;
beforeAll(async () => {
  app = await loadTwx('./exports/OrderApp.twx');
});

it('prices orders', () => {
  const result = runScenario(app, {
    service: 'Price Order',
    defaults: { environment: 'test', clock: '2026-01-15T09:00:00Z' },
    cases: [
      { name: 'surcharge', local: { amount: 100 }, script: 'Compute Total', expect: { local: { total: 120 } } },
      { name: 'unpriced', local: { amount: 0 }, steps: [{ script: 'Compute Total' }, { gateway: 'Has Total?' }], expect: { path: 'Unpriced' } },
    ],
  });
  // Every failure as the sentence the command line prints.
  expect(result.cases.flatMap((c) => c.failures)).toEqual([]);
});

it('uses the matchers on its own', () => {
  expect(match({ total: 120 }, { total: { $approx: { value: 120, tolerance: 0.01 } } }, 'tw.local')).toEqual([]);
});
```

### One script at a time

```ts
import { loadTwx, createTw, runScript, TwMockBpmError } from 'tw-mock';

const app = await loadTwx('./exports/App.twx'); // a path, the bytes, or a twx-kit TwxFile
const svc = app.service('Price Order'); // by name, else id; or { name, id }

const tw = svc.createTw({ local: { amount: 100 }, environment: 'development', clock: '2026-01-15T09:00:00Z' });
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

### What it provides

| Export | What |
| --- | --- |
| `loadTwx(source, { toolkits?, timeout? })` | Opens an export: its business objects, EPVs and environment variables and those of its packed toolkits. Returns a `TwMockApp`. |
| `runScenario(app, scenario, { filter?, snapshots?, updateSnapshots?, ci? })` | Runs test cases (the YAML format as an object): a `ScenarioResult` with each case's status, failures (sentences), the steps that ran, the service calls and its snapshot data. |
| `match(actual, expected, path?)`, `matches`, `checkExpectation` | The matchers: every difference as a sentence; whether a value passes; the problems of an expectation. |
| `parseScenarioYaml(text, file)`, `runTests(options, io)` | What `tw-mock test` uses: a test file read and checked (problems with line and column), and the command itself. |
| `app.service(ref)`, `app.process(ref)` | A service or a BPD (`TwMockService`, `TwMockProcess`), by name, id or `{ name, id }`. |
| `.createTw({ local, epv, env, system, environment, clock, timeout })` | A `tw` with the object's inputs, outputs and private variables and their defaults, every EPV and environment variable of the export. |
| `.script(node)`, `.preAssignment(node)`, `.postAssignment(node)` | A server script (`run(tw)`, `compile()`); BPD pre- and post-assignments run as `target = value` lists. |
| `.gateway(node).decide(tw)` | The flow an exclusive gateway takes. |
| `createTw(options)`, `runScript(tw, text)`, `evaluate(tw, expression)` | The same runtime without an export. |
| `createList`, `isTwList`, `TwMap`, `twWarnings(tw)` | The mock list and map, and every warning a `tw` collected. |
| `TwMockError`, `TwMockNotMockedError`, `TwMockLookupError`, `TwMockScriptError` | What it throws when something cannot run. A script error names the object, the node, the kind and the line (and the text of a flow condition). |
| `TwMockBpmError` | What `tw.system.throwError(code, message?)` throws (`code`, `errorMessage`): a result to test for, not a failure of tw-mock. |
| `app.check({ es5: true, includeClientSide?, includeToolkits? })`, `checkEs5(text, { kind })` | The strict ES5 check over the export, or over one text. |
| `app.scripts()`, `extractScripts(app, dir)`, `initProject(dir)`, `runCli(argv, io)` | What the other commands use. |

Nothing is written to the console: `log.info`, `log.debug`, `log.warn` and `log.error` are collected in `result.logs`.

## Not a security sandbox

Scripts run in `node:vm`, which is **not a security boundary**: a script can reach Node through the objects it is given. Run only exports you trust (your own).

## License

Apache-2.0. The `tw-mock` bundle includes `yaml` (ISC), acorn (MIT), jszip (MIT or GPL-3.0) and fast-xml-parser (MIT).
