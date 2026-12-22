# Golden tests: tw-mock against BAW's Rhino

Synthetic probe scripts ([probes.ts](probes.ts)) run once on a BAW server and once in tw-mock; [golden.test.ts](golden.test.ts) compares the results. Only the normalized results of a server run are committed (`rhino-<BAW version>.json`): no export, log, server name, user, instance id or date value.

## Files

| File | What it is |
| --- | --- |
| `probes.ts` | The probes: `{ id, question, code, notOnBaw? }`, ES5 function bodies that return plain data. A probe with `notOnBaw` is left out of the harness (it stops, or may stop, the script on BAW). |
| `harness.ts` | Builds one ES5 script from the probes: logs `TW_MOCK_GOLDEN_PROBE <id>` before each probe, runs each in a try/catch, writes JSON to `tw.local.resultJson` and logs it with `log.info` as `TW_MOCK_GOLDEN_RESULT <json>` (longer than 4000 characters: numbered parts `TW_MOCK_GOLDEN_RESULT 1/3 <part>`). The same text runs on BAW and in tw-mock. |
| `variables.ts` | The variables of the "TW Mock Golden" service flow and the business object GoldenItem; `renderVariableTable()` gives the table below (a test keeps them equal). |
| `twMockRun.ts` | Runs the harness in tw-mock in the same service (its declarations and defaults). |
| `knownDifferences.ts`, `rhinoSyntax.ts` | What still differs, and which syntax Rhino accepts, by BAW version. Both are tested against every golden file. |
| `write-harness.mjs` | `npm run golden:harness -w tw-mock` writes the harness to `local/golden/harness.js` (not committed). |
| `from-log.mjs` | `npm run golden:from-log -w tw-mock -- <log file> --baw <version>` joins the `TW_MOCK_GOLDEN_RESULT` lines of a pasted log into `local/golden/raw-<version>.json`. Only the text after the marker is kept; other lines are ignored. |
| `normalize.mjs` | `npm run golden:normalize -w tw-mock -- --baw <version>` turns `local/golden/raw-<version>.json` into `rhino-<version>.json` (errors shortened, URLs, paths and dates removed) and refuses to write when one is left. |
| `../../../../scripts/golden/run-on-baw.mjs` | Starts the service through the REST API (credentials from environment variables only). On BAW 23.0.2 it cannot start a service flow (see step 6). |
| `rhino-<BAW version>.json` | The normalized results of one BAW version (probe id → result). One file per version; the test runs them all. |

## Rebuilding the golden app from scratch

Everything needed is here; the export of the golden app is never committed. Use a test server and never a customer's process app.

- [ ] **1. Process app.** Create a new process app named `TW Mock Golden` (any acronym). Never use a customer's app.
- [ ] **2. Business object `GoldenItem`** (Data → Business Object) with three parameters:

  | Name | Type | List |
  | --- | --- | --- |
  | `name` | String | no |
  | `qty` | Integer | no |
  | `tags` | String | yes |

- [ ] **3. Service flow `TW Mock Golden`** with every variable below (Variables tab: input, output or private; "Is List"; "Has Default"). Declare **all** of them: on BAW a script that reads an undeclared `tw.local` name stops (see "Findings"). In "Default value, exactly", text in quotes is what to type without the quotes; the length counts every character, spaces included (`pTextSpaced` is a single space, `' '`). "value" means the default field, "form" the form of a list or a business object (Process Designer writes its `autoObject` script from it), "script" a JavaScript default.

<!-- golden-variables:start -->
| Name | Type | List | Kind | Default | Default value, exactly | Entered as |
| --- | --- | --- | --- | --- | --- | --- |
| `inText` | String | no | input | no |  |  |
| `inList` | String | yes | input | no |  |  |
| `inItem` | GoldenItem | no | input | no |  |  |
| `resultJson` | String | no | output | no |  |  |
| `pText` | String | no | private | no |  |  |
| `pInt` | Integer | no | private | no |  |  |
| `pDec` | Decimal | no | private | no |  |  |
| `pBool` | Boolean | no | private | no |  |  |
| `pDate` | Date | no | private | no |  |  |
| `pMap` | Map | no | private | no |  |  |
| `pList` | String | yes | private | no |  |  |
| `pItem` | GoldenItem | no | private | no |  |  |
| `pTextDef` | String | no | private | yes | 'golden' (6 characters) | value |
| `pTextSpaced` | String | no | private | yes | ' ' (1 character: a single space) | value |
| `pIntDef` | Integer | no | private | yes | 42 | value |
| `pDecDef` | Decimal | no | private | yes | 2.5 | value |
| `pBoolDef` | Boolean | no | private | yes | true | value |
| `pListDef` | String | yes | private | yes | two items: 'a' (1 character), 'b' (1 character) | form |
| `pItemDef` | GoldenItem | no | private | yes | name = 'n1' (2 characters), qty = 3, tags left empty | form |
| `pOrderFirst` | String | no | private | yes | 'first' (5 characters) | value |
| `pOrderSecond` | String | no | private | no |  |  |
| `pWorkText` | String | no | private | no |  |  |
| `pWorkInt` | Integer | no | private | no |  |  |
| `pWorkDec` | Decimal | no | private | no |  |  |
| `pWorkBool` | Boolean | no | private | no |  |  |
| `pWorkDate` | Date | no | private | no |  |  |
| `pWorkList` | String | yes | private | no |  |  |
| `pWorkItem` | GoldenItem | no | private | no |  |  |
<!-- golden-variables:end -->

- [ ] **4. Diagram.** Start → a script task named `Run probes` → End. Run `npm run golden:harness -w tw-mock` and paste the whole of `local/golden/harness.js` into the script of `Run probes`. Generate it again after every change of `probes.ts`.
- [ ] **5. Inputs.** The service is run with Debug and no input is passed: `inText`, `inList` and `inItem` arrive empty (`undefined`). That is expected; the probes `q07-*` measure it.
- [ ] **6. Run it.** The REST start call cannot start a service flow (HTTP 400 `CWTBG0022E`: callerTaskId or callerModelId required), so run the service with **Debug** in Process Designer. Copy the value of `resultJson` and save it as `local/golden/raw-<BAW version>.json`. When the value is too long to copy, copy the `TW_MOCK_GOLDEN_RESULT` lines of the server log into a file under `local/golden/` and run `npm run golden:from-log -w tw-mock -- local/golden/<file> --baw <BAW version>`. Then `npm run golden:normalize -w tw-mock -- --baw <BAW version>` writes `rhino-<BAW version>.json`; review it before committing it.
- [ ] **7. When a probe stops the script.** The last `TW_MOCK_GOLDEN_PROBE <id>` line of the server log names it. Mark that probe `notOnBaw` in `probes.ts` (`MAYBE_FATAL`, or a note of what was observed), add the finding below, generate the harness again (step 4) and run again.
- [ ] **8. A new BAW version.** Export the golden app once it runs (keep the `.twx` under `local/fixtures/` and in a backup outside the repository; never commit it), import it on the new server, run it (step 6) and normalize with the new version. `npm test` compares the new file with tw-mock as it does the others; compare it with the previous version's file (`git diff --no-index`) and add a `RHINO_SYNTAX` table in `rhinoSyntax.ts` and, where they differ, entries in `knownDifferences.ts` limited with `baw`.
- [ ] **9. Second round (planned).** Not set up yet:
  - EPV `GoldenEPV` (Q16): `eText` String `'  padded  '` (10 characters: two spaces, `padded`, two spaces), `eInt` Integer `7`, `eDec` Decimal `1.25`, `eBool` Boolean `TRUE`, `eDate` Date `2026-01-15`, `eNone` String without a default.
  - Environment variables (Q17): `GOLDEN_ENV` (default `default-value`, Development `dev-value`, Test `test-value`, Staging `staging-value`, Production `production-value`), `GOLDEN_ENV_DEFAULT_ONLY` (default `default-only` only), `GOLDEN_ENV_EMPTY` (no value at all).
  - `pOrderSecond` with the default entered as script, `tw.local.pOrderFirst + "-second"` (Q8).
  - A calibration flow `TW Mock Golden Fatal`: a loop that runs one `notOnBaw` probe per pass (`tw.local.pIdx`) in a script task with an error boundary event, records `fatal: <message>` when the boundary catches the error and goes on with the next probe. Whether the boundary catches these errors on BAW 23.0.2 is not known: the flow starts with a known fatal probe between two safe ones; if the boundary does not catch it, the probe moves into a called service flow (the boundary on the call), and failing that each probe runs on its own.

## Not measurable from a service script

- Q1 to Q5 and Q20 (gateways: conditions, their order and value) need flows and gateways, not a script; BPD gateways (Q1, Q2) need a running process.
- Q8, "a name declared twice": Process Designer does not allow two variables of one name.
- Q18 (toolkit paths) needs a toolkit of one's own with an EPV and an environment variable.

## Findings

- **An undeclared `tw.local` name is fatal on BAW** (BAW 23.0.2, Debug): reading `tw.local.notDeclaredAnywhere` stops the script with `com.lombardisoftware.server.core.UndeclaredVariableRuntimeException` ("Undeclared local variable, input or output parameter … found in service … You must declare it in order to use it."); the script's try/catch does not catch it. The probes that touch an undeclared name (`local-undeclared`, `local-in-undeclared`) are marked `notOnBaw` in `probes.ts` and left out of the harness. tw-mock today reads such a name as `undefined` and lets a script write it, without an error or a warning: a difference, not fixed yet.
- **for-in over `tw.local` is fatal on BAW** (BAW 23.0.2, Debug): Rhino asks the object for `__iterator__`, BAW counts that as an undeclared variable and stops the script with `UndeclaredVariableRuntimeException` ("… __iterator__ …"); try/catch does not catch it. `local-names` is marked `notOnBaw` (`FOR_IN_LOCAL_FATAL`). tw-mock lists the variables that hold a value (as `Object.keys(tw.local)` does) and never looks up `__iterator__`: a difference, not fixed yet.
- **Left out until measured on their own** (`notOnBaw: MAYBE_FATAL`): every probe that may be fatal in the same way. On `tw.local`, `tw.env`, `tw.epv`, `tw.system`, `tw.object` and on business objects, lists and maps: for-in, `Object.keys`, `Object.getOwnPropertyNames`, `hasOwnProperty`, the `in` operator, `JSON.stringify` (it enumerates) and reading a member that may not exist (`list.length`, an index out of bounds, a method a type may lack, an EPV, environment variable or type the app does not define). Where a probe had a safe part, that part stays in the harness and the risky part is a probe of its own. They will be measured one by one, each with a small harness of its own. `G.d` asks only a Java object (`[object JavaObject]`) for `getClass`.
- **A value of another type is fatal on BAW** (BAW 23.0.2, Debug): `b.qty = 2.7` on the Integer field stops the script with `TeamWorksException: Type mismatch. Expected "Integer" type, but found: "java.lang.Double". Value: "2.7"`; there is no rounding or truncation, and try/catch does not catch it. Every probe that assigns a value of another type to a typed variable, a business object field or a list element (a fraction or text to Integer, text to Decimal, a number or text to Boolean, text to Date, a number to String, an array to a list, a plain object to a business object) is marked `notOnBaw: MAYBE_FATAL`; whole numbers to Integer, numbers to Decimal and a JavaScript `Date` to a Date stay. tw-mock does not check types on assignment: the value is kept as given (2.7 stays 2.7, an array stays an `Array`), without a warning: a difference, not fixed yet.
- **Where a run stopped**: the harness logs `TW_MOCK_GOLDEN_PROBE <id>` before each probe; after a fatal error the last such line in the server log names the probe.
- **The REST start call does not start a service flow** (BAW 23.0.2): HTTP 400 `CWTBG0022E` (callerTaskId or callerModelId required).
- **A business object default from the form creates its list fields** (BAW 23.0.2): `pItemDef.tags` was left empty in the form and holds an empty list; `new tw.object.GoldenItem()` leaves it `null`. `variables.ts` writes the default with `autoObject.tags = new tw.object.listOf.String();` (inferred from the result, not read from an export).

