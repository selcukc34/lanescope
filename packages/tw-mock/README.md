# tw-mock

Runs the server-side JavaScript of an IBM Business Automation Workflow `.twx` export in Node with a mock `tw`: script tasks, the pre- and post-assignments of steps and activities, and the conditions of exclusive gateways. Tests are YAML files: no TypeScript needed, only the export from Process Designer. Built on [twx-kit](../twx-kit)'s raw model.

**Catch the side effects of a change: a change in step 3 that breaks what step 5 receives.** Scaffold writes a case per script and gateway flow, and chain cases that run a writer together with the steps that read what it writes; after a new export, `tw-mock test` says which result changed and which other steps read it.

> **Two kinds of files.** Commit both.
>
> | File | What it is | Who writes it |
> | --- | --- | --- |
> | `tests/*.tw.yaml` | What to run and what to expect: the cases, their inputs, `expect` | **You** (scaffold writes a first version; `scaffold --add-missing` appends cases to it) |
> | `tests/__snapshots__/*.snap.yaml` | The recorded results of the cases without `expect` | **tw-mock** (`tw-mock test` writes new ones; only `--update-snapshots` changes them) |
>
> `tests/__snapshots__/*.scaffold.yaml` is scaffold's note of the values it chose for each case (to count the cases that still run on them); commit it with the test file, or delete it to stop the count.
>
> **Values or shape.** A snapshot compares the **values** a case gave (`tw.local.total changed: 120 → 125`), or only their **shape**: the type of each path, the fields that are there, nulls, the shape of list items and of what a call is passed, a BPM error's code, the gateway path taken (`tw.local.total is now text (was a number).`). One-step cases compare values; chain cases (`chain: …`) compare the shape, so a new value in the writer breaks only the writer's case, and a new type breaks the chains too. `snapshot: values` or `snapshot: shape` on a case chooses.

When a test breaks:

| The change is | Do |
| --- | --- |
| **Intended** (you changed the script in BAW and exported again) | Accept it: `tw-mock test --update-snapshots --filter "<case>"`, or write the new value as an `expect` in the case. Then check the steps the impact warning names. |
| **Not intended** | Fix the script in Process Designer and export again; do not update the snapshot. |

## A 5-minute start

Get `tw-mock.cjs` (Node.js 22 or later (Node 20 is end-of-life; it still works but is not recommended)) from a [release](#installation), export the process app from Process Designer (a `.twx` file), then:

```sh
tw-mock init                         # exports/, tests/, tw-mock.config.json, .gitignore lines
#   put the export in exports/
tw-mock scaffold                     # 1. a test file per service and BPD that runs as written
tw-mock test                         # 2. records what each case without expect gives: every case passes
#   export again after a change in Process Designer
tw-mock test                         # 3. names each changed result, and the steps that read it
tw-mock check                        # 4. strict ES5 (BAW's Rhino) and lint: mistakes that run but do not work
tw-mock test --report reports/r.html # 5. an HTML report: results, coverage, changes (no code unless asked)
```

```text
$ tw-mock scaffold
Scaffolding tests from OrderApp.twx into tests/
  wrote tests/synthetic-order.tw.yaml (2 cases, 1 needs a value)
  wrote tests/price-order.tw.yaml (3 cases, 1 needs a value)
  wrote tests/quote-order.tw.yaml (5 cases, 1 commented out)
  wrote tests/send-digest.tw.yaml (1 case)
Wrote 4 test files with 11 cases (and 1 commented out); 2 values marked "needs a value".
1 empty script: nothing to test (a comment in the file; not counted in coverage).
Skipped 1 object: 1 with no server script, assignment or condition.

Next: tw-mock test (records a snapshot for each case without expect)

$ tw-mock test
...
Cases: 11 passed, 11 total
Snapshots: 5 written
Coverage: 5/5 scripts, 6/6 gateway flows (run with --report for details)
```

From then on `tw-mock test` (in CI `tw-mock test --ci`) fails when a script starts to give something else. `scaffold` writes, for each service flow and each BPD with a server script, a pre/post assignment or a conditional gateway, `tests/<name>.tw.yaml`, the name in kebab-case (`Quote Order` → `quote-order.tw.yaml`; letters folded to ASCII, `Günlük Özet` → `gunluk-ozet`; a name two objects have gets a short id, `helper-000046.tw.yaml`). The object's real name is in the file:

```yaml
# tw-mock tests for service "Quote Order", scaffolded from OrderApp.twx on 2026-12-22.
# Fill in values and expectations; the first `tw-mock test` records each case without `expect` as a snapshot.
# Replace placeholder values (0, "") with realistic ones: snapshots only catch changes on the paths these values take.
service:
  name: Quote Order                       # and the id: a rename is found and reported
  id: 1.00000000-0000-4000-8000-000000000060
defaults:
  clock: 2026-01-01T09:00:00.000Z         # the time scripts see (new Date())
  # uses tw.epv.ShippingRules.ratePerKg — value comes from the export; override here if needed
  services:
    Get Customer:                         # a stub per service the scripts call
      # not in the export; the scripts read result.customer.name
      returns:
        customer:
          name: ""
  local:
    amount: 0.0  # input (Decimal)
    customerId: ""  # input (String)
cases:
  - name: Validate                        # one case per script: recorded as a snapshot
    # reads: tw.local.amount
    script: Validate
  # Suggestion: Validate can throw INVALID_AMOUNT (tw.system.throwError). Scaffold found inputs that throw it (checked); uncomment to keep the case.
  # - name: Validate throws INVALID_AMOUNT
  #   local:
  #     amount: -1
  #   script: Validate
  #   expect:
  #     throws: { code: INVALID_AMOUNT }
  - name: Large? → Review                 # one case per flow of each gateway, with the scripts on the way
    # condition (flow "large"): tw.local.total > 1000
    # scaffold chose these values so that the condition holds (checked); replace them with values of your own
    local:
      amount: 1000
    steps:
      - script: Validate
      - script: Look Up Customer
      - script: Compute Quote
      - gateway: Large?
    expect:
      path: Review                        # the one expectation scaffold can know
```

A script task with no script gets a comment where its case would be (`# Timer fired: empty script, nothing to test`), no case, and is left out of the coverage.

Every case is run once while scaffolding, so the file runs as it is written: a gateway case gets inputs that make its flow's condition hold (solved from the condition or found by trying a few values); a gateway flow no inputs were found for is written commented out, with the condition to make hold; a script that fails on every input tried (it uses something tw-mock does not mock, or calls a helper the export does not hold) is written with `skip:` and the reason (`uses tw.system.user, not mocked in v1`, or `fails with every value scaffold tried: <error>; fill in local`), so the file runs, says what to look at, and never counts that case as passed. EPV and environment variable **values are never copied** into the files (they can hold server names and URLs; the test reads them from the export).

### Then make the tests yours

The scaffolded values are placeholders (`""`, `0`, `false`, the clock): the snapshots they give prove that nothing changed, not that the result is right. Improve a file by hand, case by case:

1. Give the inputs values that mean something (`local`), above all the ones marked **needs a value** (a script reads them before anything sets them).
2. Write what you expect (`expect: { local: { total: 1200 } }`) where you know it; keep the snapshot where you do not.
3. Uncomment the `throws` suggestions you want, and the gateway cases scaffold could not reach once their condition holds.
4. For a skipped case, fill in `local` (or the stubs) so that its script runs and remove `skip`; when the error is what you mean to test, replace `skip` with the `expect: { error: … }` line its comment gives.
5. Run `tw-mock test`; when a snapshot changed on purpose, `tw-mock test --update-snapshots` (or `--filter "<case>"` for one case) records it. Review the snapshot changes like code.

`scaffold` never changes a file that exists (it lists it as kept): run it again after a new export to get files for new services; `--force` writes them all again. `scaffold --add-missing` appends to each existing file the cases it lacks (a new script, a gateway flow, a chain), under `# added by scaffold on <date>`, without touching a line that is there, and writes files for new objects; a case whose step no longer exists is never deleted but reported (`case "Old Step" refers to a step that no longer exists ("Old Step"); its id 2025.… is now "New Step": renamed? write script: New Step`). `--add-missing --dry-run` lists what it would add. Files an earlier version of scaffold named after the object as it is (`Quote Order.tw.yaml`) are not renamed: scaffold keeps using such a file for its object (kept, or overwritten with `--force`) and writes no second file under the kebab-case name; rename it yourself if you like (its snapshot file goes with it: `__snapshots__/<name>.snap.yaml`). The same holds for a file an earlier version named before camelCase was split (`TestServiceFlow` is now `test-service-flow.tw.yaml`, `HTTPClient` `http-client.tw.yaml`; a `testserviceflow.tw.yaml` that exists is kept).

Every scaffolded file starts with `# Replace placeholder values (0, "") with realistic ones: snapshots only catch changes on the paths these values take.` `tw-mock test` counts the cases that still run on the values scaffold chose (`Placeholders: 12 cases ran with placeholder values only …`, and in the HTML report); a case whose inputs you changed is no longer counted. Scaffold notes its values in `__snapshots__/<name>.scaffold.yaml`, so the test file holds no marks.

### Why chain cases?

Each case runs one step with its own fixed input. Say *Compute Total* writes `tw.local.total` and *Apply Discount* reads it, and each has its case. Someone changes *Compute Total* in BAW so that it writes `String(amount * 1.2)`: the same number, as text. The *Compute Total* case breaks, the snapshot is updated (the value looks right), and every test is green, though *Apply Discount* now gets text in a real run and its case still feeds it a number.

A **chain case** runs the steps together, from the start through the writer to the reader, and compares the **shape** of what they gave, so the change shows up where it lands:

```yaml
  # chain cases: run several steps together so a change in one step shows up in the steps that read its output
  - name: "chain: Compute Total → Apply Discount"
    # "Compute Total" writes tw.local.total; "Apply Discount" reads it
    # steps: the shortest way from the start through the writer to the reader; no expect: the snapshot holds what the reader made of it
    # compares the shape of the result (types, missing fields, nulls); write snapshot: values to compare exact values
    local:
      customerType: member
    steps:
      - script: Compute Total
      - gateway: Has Total?
      - script: Log Order
      - script: Check Customer
      - gateway: Member?
      - script: Apply Discount
```

```text
  ✗ chain: Compute Total → Full Price
    tw.local.finalTotal is now text (was a number).
    tw.local.total is now text (was a number).
```

A new value of the same type (`amount * 1.25` instead of `* 1.2`) breaks only the writer's case: the chains stay green, as the readers would compute the same way with the new value; the impact warning (below) names them for you to check. Write `snapshot: values` on a chain to compare its exact values instead (`Book Round received amount 112.5 (was 108).`).

`scaffold` writes one per reader (a step that reads a `tw.local` path another step writes before it on some way through the flow), with the gateways on the way solved so that the run takes that way; a chain no inputs were found for is commented out with the reason. At most 20 per service or BPD (`--max-chains <n>`), the readers of the most paths first. A call (a nested service or a BPD activity) is a reader too: its input mappings are evaluated (`chain: Apply Discount → Book Round (inputs)`, step `call:`), the callee is not run, and the snapshot holds the shape of what it was passed (`Book Round received amount as text (was a number).`, `New Round Amount no longer receives input2 (it was a number).`).

And when a case breaks or its snapshot changes, `tw-mock test` names the steps that read what it wrote:

```text
  ✗ Compute Total
    tw.local.total changed: 120 → 125
    If this change is intended, run: tw-mock test --update-snapshots --filter "Compute Total" (or add an expect to the case).
    impact: tw.local.total (written by Compute Total) is also read by:
      - Has Total? (gateway, no case), runs with it in "Has Total? → Log Order"
      - Apply Discount (tests/data-flow-order.tw.yaml:74), runs with it in "chain: Compute Total → Apply Discount"
      - Full Price (tests/data-flow-order.tw.yaml:78), runs with it in "chain: Compute Total → Full Price"
      Their cases run with their own fixed input; check them, or add a chain case.
...
Impact: 1 changed result is read by 3 other steps (see above).
```

A reader that only has its own case reads `(no case)` or its line; a call reads `is passed to:` with `Book Round (input 'amount', no case)`; the HTML report lists the same under "Impact". What is linked (and what not: `tw.local[name]`, what a callee does inside) is in [docs/design.md](docs/design.md#data-flow).

## Status

**Work in progress.** Version `0.1.0`, released as a single file and a Docker image (not on npm); the format and the API are **not stable** before 1.0. The `tw-mock` command scaffolds YAML test files from an export (`tw-mock scaffold`) and runs them (`tw-mock test`), checks scripts against strict ES5 (BAW's Rhino engine) and for mistakes that run but do not work (lint), extracts them to files and prepares a project. `tw-mock test --report` writes an HTML report with the coverage of the scripts and gateway flows. The library runs one script, one list of assignments or one gateway decision at a time, runs scenarios from TypeScript tests, analyses scripts (`analyzeScript`) and renders the report (`renderReport`). A call node's input mappings are evaluated (`call:`), but the callee does not run. Not yet: running nested calls and a whole flow. See [docs/design.md](docs/design.md) for the rules, the assumptions and the open questions.

## Installation

tw-mock is **one file**, `tw-mock.cjs`, for Node.js 22 or later (Node 20 is end-of-life; it still works but is not recommended) (twx-kit and every dependency are inside). It is not published to npm.

**From a GitHub release** (tag `tw-mock-vX.Y.Z`): download `tw-mock.cjs` and `tw-mock.cjs.sha256`, then

```sh
sha256sum -c tw-mock.cjs.sha256     # macOS: shasum -a 256 -c tw-mock.cjs.sha256
node tw-mock.cjs --version
```

`THIRD_PARTY_NOTICES.txt` on the release lists the bundled packages and their licences.

**Docker** (Node.js 24: `node:24-alpine`, pinned by digest; runs as the non-root user `node`; `/work` is the project folder):

```sh
docker run --rm -v "$PWD:/work" ghcr.io/selcukc34/tw-mock:0.1.0 test
```

**From source:**

```sh
npm ci
npm run build -w tw-mock        # dist/tw-mock.cjs and dist/THIRD_PARTY_NOTICES.txt
node packages/tw-mock/dist/tw-mock.cjs --help
```

The examples below write `tw-mock` for `node <path>/tw-mock.cjs`. How a release is made: [docs/RELEASING.md](docs/RELEASING.md).

## The project

`tw-mock init` in a new folder makes `exports/`, `tests/`, `tw-mock.config.json` and `.gitignore` lines (exports are ignored: they can hold business data). Put the export in `exports/`; `tw-mock scaffold` writes the test files (or write `tests/<something>.tw.yaml` yourself, below); `tw-mock test` runs them. `scaffold`, `check` and `extract` without a file use the exports folder of `tw-mock.config.json` (`check`: every `.twx` there; `scaffold` and `extract`: the one there, and when there are several they list them and ask for one). Without a file and without `tw-mock.config.json`: `No export given and no tw-mock.config.json found. Run tw-mock init or pass a .twx file.`

```text
my-tests/
  exports/OrderApp.twx           the export (not committed)
  tests/price-order.tw.yaml      your cases
  tests/__snapshots__/           written by tw-mock test
  tw-mock.config.json            { "exports": "exports", "tests": "tests" }
```

## Test files

A test file names a service (or a BPD) and lists cases. Each case sets the inputs, runs one or more steps on a `tw` of its own and says what it expects.

```yaml
# tests/price-order.tw.yaml
twx: ../exports/OrderApp.twx        # scaffold writes it; without it: the one .twx in exports/, or the one that has this service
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
    script: Compute Total           # one step: script, preAssignment, postAssignment, gateway or call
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

  - name: needs the current user
    skip: "uses tw.system.user, not mocked in v1"   # not run; shown and counted as skipped
    script: Assign Owner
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
| `script`, `preAssignment`, `postAssignment`, `gateway`, `call` | One step, by node name (else id) or `{ name, id }`. `call` is a call node (a nested service, a BPD activity that calls a service or a BPD): its input mappings are evaluated in the case's `tw` as BAW does (an expression; a literal as text; an unmapped input as `null`) and recorded as a call of the node (`expect.calls`, the snapshot); the callee does not run. |
| `snapshot` | What the snapshot compares: `values` (the default; a chain case's default is `shape`) or `shape` (types, missing fields, nulls, list item and call input shapes, a BPM error's code, the gateway path; not values). A stored snapshot of the other kind fails the case: `snapshot kind changed …; run tw-mock test --update-snapshots --filter "<case>"`. |
| `returns` | For a `call` step: the callee's outputs by name (`returns: { roundId: R-1 }`); each is written to the target of its output mapping. Without it the targets are not changed. |
| `steps` | Several steps in order: `- script: …`, `- gateway: …`, `- call: …`. The case stops at the first error. |
| `each` | `{ <local name>: [values] }`: one case per value; several keys give every combination. |
| `expect` | What the case expects (below). Without it, the case is compared with its snapshot. |
| `skip` | The reason the case does not run (text). It is shown as `○ <name> — skipped: <reason>`, counted apart (`Cases: 28 passed, 2 skipped, 30 total`), and changes no exit code, also with `--ci`. JUnit: `<skipped message="…"/>`; results file: status `skipped`. |

YAML is read with the 1.2 core schema: no custom tags, no merge keys (`<<`), each key once; anchors and aliases (`&walk`, `*walk`) work. `2026-01-15` stays text, `"100"` is text, `100` a number. A mistake is reported with its line and column, and an unknown key with the closest one:

```text
tests/price-order.tw.yaml
  ✗ line 12:5: unknown key "expct" in a case — did you mean "expect"?
```

A YAML syntax error is said in plain words, with the line before, the line, and a `^` under the column; the errors the parser gives at one place are one message. The common causes are named: indentation, no space after `:`, a map inside `{ }` without braces of its own, unquoted text that holds `: `, a tab, a quote or a `{` not closed. `--verbose` adds what the parser said. The file is not run, and the coverage line says so:

```text
tests/quote.tw.yaml
  ✗ line 4:6: this line is indented more than the key above it: the keys of one map (and of one case) start at the same column.
      3 |   - name: a
      4 |      script: Validate
        |      ^

Coverage: 5/6 scripts, 2/4 gateway flows (run with --report for details; 1 file could not be read; its objects are not counted)
```

### Expectations

| Key | Passes when |
| --- | --- |
| `local` | `tw.local` has these values (partial, with matchers). |
| `path` | The last gateway went to this target node or flow (both names are accepted); a list: every gateway, in order. |
| `throws` | A script threw this BPM error (`tw.system.throwError`): `code` and a part of `message`. |
| `error` | A script failed with an error whose message contains this text (a fatal error's too). |
| `fatal` | The case stopped with an error that stops the script on BAW, where try/catch does not catch it: `true`, or a part of its message (`fatal: "Type mismatch"`). |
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

A case without `expect` is compared with a snapshot: what the case gave (the last `tw.local`, the gateway path, a BPM error, the service calls; never the logs), in `__snapshots__/<file>.snap.yaml` next to the test file, keys sorted, dates as ISO text, so the file only changes when the result does. A change of a service call is said in words (`Book Round received amount 112.5 (was 108).`, `(call 2 of 3)` when there are several; `--verbose` adds where it is: `at calls of "Book Round"[0].amount`). A shape snapshot (`kind: shape`, chain cases) holds `number`, `text`, `null` … instead of the values. As in Jest:

- **The first run records it.** `tw-mock test` writes the snapshot of a case that has none and reports it as written (`✓ Compute Quote (snapshot written)`, `Snapshots: 6 written`).
- **A later run compares.** A difference fails the case, with what changed and what to do:

  ```text
    ✗ big quote
      tw.local.total changed: 2400 → 600
      If this change is intended, run: tw-mock test --update-snapshots --filter "big quote" (or add an expect to the case).
  ```

- **Only `--update-snapshots` changes a snapshot that exists** (and names each change).
- **Obsolete snapshots** (the case was removed or renamed, or now has `expect`) are reported: `Snapshots: 1 written, 13 matched, 1 obsolete`, with the names under `--verbose`. `--update-snapshots` removes them (not with `--filter`: accepting one case changes nothing else).
- **`--ci` writes nothing:** a case without a snapshot fails, and obsolete snapshots are a warning (`Warning: 1 obsolete snapshot …`), not a failure.

Commit the snapshot files and review their changes like code.

> **Warning:** snapshots hold the values the scripts computed from **your test inputs**. Write those inputs yourself; never make snapshots (or test files) from real customer data.

## Running tests

```sh
tw-mock test                                   # every tests/**/*.tw.yaml
tw-mock test tests/price-order.tw.yaml other/  # files or folders
tw-mock test --filter surcharge                # cases whose name contains the text
tw-mock test --update-snapshots                # accept changed snapshots, remove obsolete ones
tw-mock test --ci --junit reports/junit.xml    # in CI
tw-mock test --report reports/tw-mock.html     # an HTML report with coverage
```

| Option | What |
| --- | --- |
| `--filter <text>` | Only the cases whose name contains the text (any case). |
| `--json` | The result as JSON on stdout (the results file's content), nothing else. |
| `--junit <file>` | Also JUnit XML: a suite per file, a test case per case (Jenkins, GitHub Actions reporters). |
| `--results <file>` | Where the results file goes (default `.tw-mock/tw-mock-results.json`); `--no-results`: none. |
| `--update-snapshots` | Rewrite the snapshots that changed and remove the obsolete ones (not with `--ci`). New snapshots are written without it. |
| `--ci` | Write no snapshot: a case with neither `expect` nor a snapshot fails; obsolete snapshots are a warning. |
| `--verbose` | The logs and warnings of every case, the names of obsolete snapshots, what the YAML parser said about a syntax error. |
| `--report <file.html>` | Also an HTML report (see below). |
| `--report-include-code` | Quote script lines and conditions in the report, as the terminal does (with `--report`). |
| `--coverage-all` | Coverage also lists the services and BPDs of the export that no test file names, at 0 %. |

Each export is opened once, however many files use it. Each case runs on a `tw` of its own: one that fails does not stop the others. A failure is explained in sentences, without a stack trace; for a script that failed, the line is quoted (on the terminal only: `--json`, `--junit` and the results file hold no script text):

```text
tests/price-order.tw.yaml (service "Price Order")
  ✗ zero amount is unpriced
    Has Total? went to "Priced", expected "Unpriced". (tests/price-order.tw.yaml:24:7)
      tested: tw.local.total > 0 → true
      "Unpriced" is the default flow: adjust local so that no condition holds
  ✗ normal order gets surcharge
    tw.local.total is 120, expected 125. (tests/price-order.tw.yaml:16:16)

Cases: 2 failed, 0 passed, 2 total
Coverage: 1/1 scripts, 1/2 gateway flows (run with --report for details)
Time: 0.02 s
```

A failed expectation ends with where it is written: the test file relative to the current folder, and the line and column of the expectation itself. When a gateway goes elsewhere than the case expects, the last line says what to change: `to go to "Review", adjust local so that this holds: tw.local.total > 1000` (or, for the default flow, that no condition may hold).

Exit code: **0** every case passed, **1** a case failed, **2** a test file, `tw-mock.config.json` or an export could not be used (or a node it names does not exist).

### Report and coverage

`tw-mock test --report reports/tw-mock.html` writes one HTML file to show to someone who does not run tw-mock, or to keep as a CI artifact:

- the export (app, acronym, snapshot), the date of the run and tw-mock's version;
- cards: passed, failed, errors, skipped, and the share of scripts and gateway flows covered;
- each test file with its cases: status, time, and why a case failed, in the sentences the terminal prints;
- coverage per service and BPD: a bar, the counts, the scripts that never ran and the gateway flows never taken;
- the empty scripts (script tasks with no script: not counted);
- the skip reasons (with the cases) and the warnings;
- **Impact**: the cases that failed or whose snapshot changed and the steps that read what they wrote, with their cases;
- how many cases ran with placeholder values only.

The file is self-contained and makes **no network request**: no font, CDN or analytics, no script at all, and a Content Security Policy that allows only its own inline styles. It follows the system's light or dark theme and prints on white. It holds **no script code** by default: the line of a script that failed and the conditions a gateway tested stay on the terminal, because a report is shared and code can hold business logic; `--report-include-code` adds them. Values of `tw.local` appear only where a failure sentence names them (expected and got), never as a dump.

**Coverage** counts, for each service and BPD a test file names, the server scripts that are not empty, the pre/post assignments (a service's pre/post script, a BPD activity's assignment list) and the flows of exclusive gateways with a condition that a decision can take (the default flow counts; a flow without a condition that is not the default does not, as BAW throws when a gateway reaches it). A script counts when at least one case ran it, also when it failed; a flow when a decision took it; a skipped case runs nothing. The summary line adds scripts and pre/post assignments together: `Coverage: 14/20 scripts, 9/15 gateway flows`. `--coverage-all` also lists every other service and BPD of the export that has something to count (client-side human services and external services left out), at 0 %. The coverage is also in the results file.

## CI

The export must be available to the job; it is ignored by git by default because it can hold business data (`tw-mock init --track-exports` only in a private repository). A GitHub Actions job, building tw-mock from source:

```yaml
- uses: actions/checkout@v4
  with: { repository: selcukc34/lanescope, path: lanescope }
- uses: actions/setup-node@v4
  with: { node-version: 24 }
- run: npm ci && npm run build -w tw-mock
  working-directory: lanescope
- run: node lanescope/packages/tw-mock/dist/tw-mock.cjs test --ci --junit reports/junit.xml --report reports/tw-mock.html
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
# A test file per service and BPD (default: the tests folder of tw-mock.config.json).
tw-mock scaffold                                  # every .twx in exports/ (or give them: tw-mock scaffold exports/*.twx)
tw-mock scaffold exports/App.twx --service "Price Order" --process "Order BPD" --dry-run
tw-mock scaffold exports/App.twx --out tests/toolkits-too --include-toolkits --force
tw-mock scaffold --add-missing --dry-run          # what a new export adds to the files you have

# Every server script, pre/post script, BPD assignment, condition, loop setting,
# message event script and default value: strict ES5 and lint.
tw-mock check                                     # every .twx in exports/
tw-mock check exports/App.twx --es5               # only strict ES5 (--lint: only lint)
tw-mock check exports/*.twx --include-client-side --include-toolkits --json > check.json

# Every script as a file (default .tw-mock/extract/<app>/), with index.json.
tw-mock extract --out scripts

# A project for tw-mock tests: .gitignore lines, exports/, tests/, tw-mock.config.json.
tw-mock init

# The options of one command.
tw-mock scaffold --help
```

A mistake on the command line is one line and where to look, not the whole help:

```text
$ tw-mock scaffold --bogus
tw-mock: unknown option --bogus.
Run 'tw-mock scaffold --help' for the options.
```

| `scaffold` option | What |
| --- | --- |
| `--out <dir>` | Where the files go (default: the `tests` folder of `tw-mock.config.json`, else `tests`). Files of a packed toolkit go to `toolkits/<acronym>/`. |
| `--service <name>`, `--process <name>` | Only these services or BPDs (a name or an id; each repeatable). An unknown name is an error with the closest names. |
| `--include-toolkits` | Also the services and BPDs of the packed toolkits (`tw-mock test` finds a toolkit's object when the export has none of that name or id). |
| `--force` | Overwrite the files that exist (without it they are kept and listed). |
| `--add-missing` | Append to the files that exist the cases they lack, keep every line of them, and report cases whose step no longer exists; write files for new objects. A file without `twx:` gets the line (with a comment) when one export holds its object. Not with `--force`. |
| `--max-chains <n>` | At most n chain cases per service or BPD (default 20); the summary says how many were not written. |
| `--dry-run` | Write nothing; list what would be written. |
| `--no-header-date` | No date in the first line of each file (the output is then the same for the same export). |

Each file names its export with `twx:` (relative to the file), so a second export in the `exports` folder leaves every file running. `tw-mock scaffold` without a file takes every `.twx` there (or the ones given); when two exports would write a file of the same name, each gets its export's name (`quote-order.order-app-v2.tw.yaml`), except a file that is there and names that export. A test file without `twx:` runs on the one export in the folder, or, with several, the one that has its service or process; with none or several of those, it says so. Client-side human services and services or BPDs with nothing to run are skipped and counted; an object for which no case runs as written (a gateway whose conditions do not compile, say) gets no file, and the summary says why.

`check` runs two checks, both by default (`--es5` or `--lint` picks one): **strict ES5** (what BAW's Rhino engine may not take) and **lint**, mistakes that run without an error but do not work. Two lint rules. `twlist-on-native`: a TWList member (`listLength`, `insertIntoList`, `removeIndex`, `listToNativeArray`) used on a JavaScript array or object literal, found within one script when the variable or property path (`a`, `x.users`, `tw.local.users`) was last given `[]` or `{}`. An array given to a typed list is not a finding: BAW makes it a list (measured on BAW 23.0.2), as tw-mock does. That is a list variable of `tw.local`, or a list field of a business object whose type is known (`tw.local.order.tags`, or `b.tags` after `var b = new tw.object.Order()`). Where the type of the target is not known (an undeclared name, a variable of unknown type), the finding says "may be a JavaScript array here (type unknown)":

```text
OrderApp.twx
  service "Send Digest"
    "Collect Users" (server)
      4:27   listLength is undefined on a JavaScript array (the loop never runs); use .length, or create the list with new tw.object.listOf.<Type>() [twlist-on-native]
             | for (var i = 0; i < users.listLength; i++) {
OrderApp.twx: 1 problem in 1 of 33 scripts
  note: 1 empty script, nothing to check: service "Send Digest" > "Timer fired"
```

`epv-value`: an EPV value (`tw.epv.<epv>.<name>`) used in arithmetic, a comparison or as a condition without `Number()` or `String()`. On BAW it is an object (see "Rhino vs V8"), so `tw.epv.Limits.max + 1` concatenates and `if (tw.epv.Flags.enabled)` is always true: "EPV values are objects on BAW; wrap with Number()/String(): tw.epv.Limits.max is text: + concatenates ("7" + 1 is "71") [epv-value]".

`undeclared-local`: a `tw.local.<name>` that the object does not declare (as an input, an output or a private variable), read or written in a script, a gateway condition, a pre- or post-assignment, a default or a call's input or output mapping. On BAW 23.0.2 it stops the script (measured): "tw.local.lnes is read but not declared in process "Dispatch Order": on BAW this stops the script (UndeclaredVariableRuntimeException) [undeclared-local]". Each name once per script, at its first use; a computed name (`tw.local[name]`) is not checked, nor an object whose variables twx-kit does not read (the note says so). `scaffold` never gives such a name as an input: the file says so in a comment under `local:`, and the cases that read it run and stop as on BAW. A test that gives it on purpose runs, with a warning shown without `--verbose`.

A clean export is one line: `✓ OrderApp.twx: 33 scripts checked, no problems.` The line of each problem is quoted on the terminal only (`--json` holds no script text). Empty script tasks are a note, not a problem. Exit code: 0 clean, 1 problems found (ES5 or lint), 2 usage or read error. `tw-mock test` warns at run time too, once per case, when a script reads `listLength` of a value that is not a list (it is `undefined` there, as on BAW). `extract` refuses a folder that is not empty unless `--force` is given. `init` changes no existing file except by appending missing lines to `.gitignore`; with `--track-exports` it does not ignore `*.twx` (exports can contain business data: only in a private repository, if CI needs them).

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
| `renderReport(results, { includeCode? })` | The HTML report as text, from the results document (`TestResults`, schema `tw-mock-results/2`: the results file or `--json`). Runs without Node. |
| `coverageOf(model, ranSteps)`, `totalCoverage(objects)`, `coverageLine(coverage)` | What the steps that ran covered of a service or BPD; the totals; the summary line. |
| `app.service(ref)`, `app.process(ref)` | A service or a BPD (`TwMockService`, `TwMockProcess`), by name, id or `{ name, id }`. |
| `.createTw({ local, epv, env, system, environment, clock, timeout })` | A `tw` with the object's inputs, outputs and private variables and their defaults, every EPV and environment variable of the export. |
| `.script(node)`, `.preAssignment(node)`, `.postAssignment(node)` | A server script (`run(tw)`, `compile()`); BPD pre- and post-assignments run as `target = value` lists. |
| `.gateway(node).decide(tw)` | The flow an exclusive gateway takes. |
| `createTw(options)`, `runScript(tw, text)`, `evaluate(tw, expression)` | The same runtime without an export. |
| `createList`, `isTwList`, `TwMap`, `twWarnings(tw)` | The mock list and map, and every warning a `tw` collected. |
| `TwMockError`, `TwMockNotMockedError`, `TwMockLookupError`, `TwMockScriptError` | What it throws when something cannot run. A script error names the object, the node, the kind and the line (and the text of a flow condition). |
| `TwMockBpmError` | What `tw.system.throwError(code, message?)` throws (`code`, `errorMessage`): a result to test for, not a failure of tw-mock. |
| `app.check({ es5?, lint?, includeClientSide?, includeToolkits? })`, `checkEs5(text, { kind })`, `lintScript(text, { kind })` | The strict ES5 and lint checks over the export (one or both; the empty scripts in `empty`), or over one text. |
| `analyzeScript(text, kind?)` | What a script reads and writes (by its first use), the types it builds, the services it calls and the BPM error codes it throws (literal ones), the `tw.system` paths it reads and what it uses that tw-mock does not mock. |
| `summarizeObject(model, registry?)` | The same for a whole service or BPD: inputs, paths that need a value, outputs written, EPVs and environment variables used, services, error codes, gateways and their conditions. |
| `planScaffold(app, options)`, `writeScaffold(plan, dir, { force, dryRun })` | What `tw-mock scaffold` writes, and the writing (`options.existing` and `readExistingTests` for `--add-missing`). |
| `dataFlow(objectOrModel, { calleeOf? })` | The steps of a service or BPD with the `tw.local` paths each reads and writes (a call's input mappings and output targets included), and the writer → reader links (`chainWay` gives the run of a chain). |
| `app.calleeOf(ref)`, `.call(node)` | The service or BPD a call node calls (when the export or a toolkit holds it); a call node's mappings (`run(tw, { returns })`). |
| `impactOf(caseResult, flow, cases)`, `impactSentences(impact)` | The impact warning of a case: the steps that read what it changed, and their cases. |
| `app.scripts()`, `extractScripts(app, dir)`, `initProject(dir)`, `runCli(argv, io)` | What the other commands use. |

Nothing is written to the console: `log.info`, `log.debug`, `log.warn` and `log.error` are collected in `result.logs`.

## Measured against BAW 23.0.2

tw-mock's behaviour is measured, not guessed: the golden tests ran **140 synthetic probes and 10 gateway cases** on a BAW 23.0.2 server and in tw-mock, and compare them on every test run. Every result is the same, or a known difference with its reason: what still differs and why is in the table [Rhino vs V8](#rhino-vs-v8). What was not measured is lenient and says so ("assumed, lenient").

**Other BAW versions are not measured.** If you run another version, run the golden app on it and share the results: [test/golden/README.md](test/golden/README.md) says how (the probes are synthetic: no data of yours is in them).

## Limits

- **No coach UI**: coaches, client-side scripts and the user interface are not run; only server-side scripts, assignments and gateway conditions.
- **External systems are mocks**: a service a script calls returns what the test's stub says; no database, no REST or SOAP call, no BAW server is reached.
- **Not a whole flow yet**: steps run one at a time or as a list of steps; a call node's input mappings are evaluated, the callee does not run.
- **The sandbox is not a security boundary**: scripts run in `node:vm` ([Not a security sandbox](#not-a-security-sandbox)).

## Rhino vs V8

BAW runs server scripts in Rhino; tw-mock runs them in Node's V8. The golden tests (`test/golden/`) ran the same synthetic probes on BAW 23.0.2 and in tw-mock (8.6.6 and other versions are not measured).

### What tw-mock does as BAW does

Measured on BAW 23.0.2 and mocked: a test that runs in tw-mock fails where the script would fail on BAW.

| Topic | On BAW 23.0.2, and in tw-mock |
| --- | --- |
| Fatal errors | The script stops; its try/catch does not catch the error (an error boundary event with "Catch all errors" does). tw-mock ends the case even when the script catches it: "fatal on BAW: <BAW class>: <message>"; a test expects it with `expect: { fatal: true }`. |
| An undeclared `tw.local` name, read, written or tested with `in` | Fatal (`UndeclaredVariableRuntimeException`). |
| for-in over `tw.local` | Fatal (Rhino asks for `__iterator__`, an undeclared variable). `Object.keys` and `JSON.stringify` of `tw.local` are not measured: tw-mock lists the variables, with a warning. |
| A field a business object does not declare, read or written | Fatal (`TeamWorksException: Property … is not declared`). |
| A value of another type in a business object field or a list element (`2.7` to Integer, `5` to a String list) | Fatal (`TeamWorksException: Type mismatch`), no rounding; `"12"` to Integer converts. |
| Writing `listLength` of a list | Fatal (`TeamWorksRuntimeException: The object is created as an array`). Use `removeIndex`, or assign a new list. Writing `.length` is not measured: tw-mock sets the length, with a warning. |
| An unknown `tw.object.<Type>` | Fatal (`TeamWorksJavaScriptException: Unknown IBM Business …`; measured with `typeof tw.object.NotAType`). After `listOf`, in a toolkit namespace, or `'X' in tw.object`: not measured, lenient with a warning. `tw.object.listOf.toolkit.TWSYS.String()` and `tw.object.toolkit.<ACR>.<Type>()`, as Process Designer writes defaults, are the type by its name. |
| An empty gateway condition | Fatal (`NullJavaScriptException`); BAW does not fall back to the default flow. |
| A value of another type to a typed `tw.local` variable | Converted when it can be (`"12"` to Integer `12`, `"1.5"` to Decimal, `"false"` to Boolean `false`); a measured mismatch is a catchable error (`JavaException` on BAW, `TwMockTypeMismatchError` in tw-mock: `7.9` to Integer, `0` to Boolean, `12` to String, text to Date). What was not measured (a boolean to String, `" 12 "` to Integer, `"TRUE"` to Boolean …) is converted or kept, with a warning. |
| A JavaScript array assigned to a list variable or field | Becomes a list. |
| EPV values (`tw.epv.<epv>.<name>`) | A `TWEpvVariable` object: `String()` gives the text, `eInt + 1` is `"71"`, `eDec * 2` is `2.5`, `=== 'text'` is false, `eBool == true` is false, `eNone == null` is false, always truthy. `tw-mock check` warns where a script computes with one (`epv-value`): wrap it with `Number(…)` or `String(…)`. |
| Enumerating a business object or a list (for-in, `Object.keys`, `in`, `hasOwnProperty`) | Nothing (tw-mock's snapshots and expectations still see the fields). |
| `JSON.stringify` of a business object, of a Map | Null fields left out, the others in BAW's order (a Java `HashMap`'s); a Map gives `{}`. |
| A list past its end | Reading gives `null` (at −1 too); writing fills the gap with `null`. |
| `'x' in tw.local` for a declared variable without a value | `false`. |
| `tw.object.Date` | Has `format`, `parse` and `formatDate` (Java `SimpleDateFormat` letters; beyond `format('yyyy')` assumed). |
| `tw.object.Map` | Has `isEmpty`. |
| `tw.system.process` in a service flow | `undefined` (pass `system: { process: … }` to stand for a call from a process; scaffold writes it for a script that reads it). |
| Service gateway conditions | Tested in the order of the gateway's condition table (`conditionOrder`, read from an export of the golden app); the first that holds wins, the others are not evaluated. |

**The rule:** what was measured is done exactly; what was not is lenient (converted where the conversion is plain, else kept) with a warning that says "assumed, lenient", so that a test does not fail where BAW may not (`ASSUMED_LENIENT` in `test/golden/knownDifferences.ts` lists them). An object is checked against its inputs, outputs and private variables together (a BPD with private variables only is checked too); only an object whose variables twx-kit does not read (none of any kind, no BPMN2 model, or a classic declaration its BPMN2 model lacks) is not checked for undeclared names, and its cases and `tw-mock check` say so ("signature not readable, undeclared-name check off"). `tw-mock test` shows the "assumed, lenient" warnings and this note without `--verbose`. Conversions are measured in a service flow; a BPD is assumed to convert alike.

### What still differs

| Topic | On BAW 23.0.2 | In tw-mock | What to do |
| --- | --- | --- | --- |
| A fatal error and an error boundary event | An error boundary event with "Catch all errors" on the task catches it, and `tw.system.error` is a `TWDElement` with the error's XML | Scripts run one at a time; the case ends (no flow runs yet) | Handle these errors with an error boundary event, not try/catch. |
| `const` reassigned | Compiles; the assignment is silently ignored | Compiles; the assignment throws a `TypeError` | Use `var` (strict ES5). |
| Syntax beyond ES5 | Accepts arrow functions, template literals, tagged templates, array destructuring, shorthand methods, `const`, a trailing comma in a call, `for each`, E4X; rejects `let`, classes, object destructuring, default and rest parameters, spread, for-of, `?.`, `??`, `**`, generators, async and the rest | Runs all of ES2022; `for each` and E4X do not compile | Write ES5: `tw-mock check` reports every feature beyond it and says which ones BAW 23.0.2 accepts. |
| `"use strict"` | Ignored | Strict mode | Do not rely on it. |
| ES2015+ built-ins | No `Symbol`, `Promise`, `Map`, `Set`, `WeakMap`, `Proxy`, `Reflect`, `Array.prototype.flat`, `Object.entries`/`values`/`fromEntries`; `Array.from`, `find`, `includes`, `Object.assign`, `padStart` and others exist | All exist | Use only what both have. |
| `parseInt('08')` | `NaN` (a leading 0 reads octal) | `8` | Pass the radix: `parseInt(text, 10)`. |
| `'text'.equals(…)` | Exists (Rhino strings) | Not a function | Compare with `===`. |
| `java.*`, `Packages`, `JavaImporter`, `uneval` | Available | Out of scope (`TwMockNotMockedError`, or undefined) | Keep Java out of scripts you test. |
| `typeof tw.object.Order` | `"object"` | `"function"` | Do not test it. |
| `String(list)` | BAW's XML (`<variable type="String[]">…`) | `"a,b"` | Do not rely on it; use `listToNativeArray()`. |
| A list's Array methods (`push`, `map`, `join`) | `undefined` | `TwMockNotMockedError` when read, to say so in a test | Use `insertIntoList`, `listToNativeArray()`. |
| `tw.system` members | `executeServiceByName`, `currentProcessInstanceID`, `user`; no `throwError` | Only what a test passes; `throwError` exists | Pass what a script reads (`system:`). |
| `Object.prototype.toString` of a business object | `[object TWObject]` | `[object Object]`: **intentional mock difference** (a test compares a business object with a plain object) | Do not test it. |
| `tw.object.Date`, a JavaScript `Date` assigned to a Date variable | A `TWDate` (`[object TWDate]`, not `instanceof Date`, no `toISOString`) | A JavaScript `Date` with TWDate's methods: **intentional mock difference** (JSON and snapshots need `toISOString`) | Use the methods both have (`getTime`, `format`, …). |
| Errors | `JavaException` (`java.lang.IndexOutOfBoundsException`), Rhino messages | `TwMockError`, V8 messages | Test that a script throws, not the message. |

Measured the same on both: variables without a default (`undefined`, inputs too), defaults (spaces kept, lists, business objects), new business object fields (`null`), list bounds (`insertIntoList` / `removeIndex` outside throw), `list.length` read, `listToNativeArray` (a copy), `tw.object.Map` (`get` of a missing key is `null`, keys keep their type), environment variables, numbers, `==` / `===` on variables, `JSON` and the ES5 built-ins, and every gateway case measured (condition order, truthiness, a default flow with a condition). The probes that may stop the script ran one per pass in a flow with an error boundary event (`test/golden/ROUND2.md`). The full list is in [docs/design.md](docs/design.md#open-run-time-questions-verify-on-a-baw-server).

## Not a security sandbox

Scripts run in `node:vm`, which is **not a security boundary**: a script can reach Node through the objects it is given. Run only exports you trust (your own).

## License

Apache-2.0. The `tw-mock` bundle includes `yaml` (ISC), acorn (MIT), jszip (MIT or GPL-3.0) and fast-xml-parser (MIT), with their dependencies: `THIRD_PARTY_NOTICES.txt` (written next to the bundle by the build, and on each release) lists them all with their licence texts.
