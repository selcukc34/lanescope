# Golden tests: tw-mock against BAW's Rhino

Synthetic probe scripts ([probes.ts](probes.ts)) run once on a BAW server and once in tw-mock; [golden.test.ts](golden.test.ts) compares the results. Only the normalized results of a server run are committed (`rhino-<BAW version>.json`): no export, log, server name, user, instance id or date value.

## Files

| File | What it is |
| --- | --- |
| `probes.ts` | The probes: `{ id, question, code, notOnBaw? }`, ES5 function bodies that return plain data. A probe with `notOnBaw` is left out of the main harness (it stops, or may stop, the script on BAW) and runs in the fatal flow instead. |
| `harness.ts` | Builds one ES5 script from the probes: logs `TW_MOCK_GOLDEN_PROBE <id>` before each probe, runs each in a try/catch, writes JSON to `tw.local.resultJson` and logs it with `log.info` as `TW_MOCK_GOLDEN_RESULT <json>` (longer than 4000 characters: numbered parts `TW_MOCK_GOLDEN_RESULT 1/3 <part>`). The same text runs on BAW and in tw-mock. |
| `variables.ts` | The variables of the "TW Mock Golden" service flow and the business object GoldenItem; `renderVariableTable()` gives the table below (a test keeps them equal). |
| `twMockRun.ts` | Runs the harness in tw-mock in the same service (its declarations and defaults), the fatal flow's probes one per pass in a service of their own (with GoldenEPV and the environment variables, Development; a `TwMockFatalError` gives `{ fatal }`, as the error boundary event does on BAW), and `decideGateway` on each gateway case. |
| `knownDifferences.ts`, `rhinoSyntax.ts` | What still differs (each with its reason: `rhino` or `mock`; no `todo` left since v0.1.0), and which syntax Rhino accepts, by BAW version. Both are tested against every golden file. |
| `fatalHarness.ts` | The "TW Mock Golden Fatal" flow: one probe per pass, an error boundary event on the probe's script task, so a probe that stops its script records `{ fatal: "<class>: <message>" }` (from `tw.system.error`) and the others still run. Its output has the harness's shape (`"flow": "fatal"`). |
| `gatewayHarness.ts` | The "TW Mock Golden Gateways" flow (the same loop around a call of "TW Mock Golden Gateway Case") and its cases: Q3, Q4, Q5, Q20, and no condition holding without a default flow (`"flow": "gateways"`). |
| `write-fatal.mjs` | `npm run golden:fatal -w tw-mock` writes the scripts of the fatal flow to `local/golden/fatal-<step>.js` (the calibration's 3 probes; `-- --all`: every `notOnBaw` probe); `npm run golden:gateways -w tw-mock` writes those of the gateway flow to `local/golden/gateway-<step>.js`. |
| `write-harness.mjs` | `npm run golden:harness -w tw-mock` writes the harness to `local/golden/harness.js` (not committed). |
| `from-log.mjs` | `npm run golden:from-log -w tw-mock -- <log file> --baw <version>` joins the `TW_MOCK_GOLDEN_RESULT` lines of a pasted log into `local/golden/raw-<version>.json`. Only the text after the marker is kept; other lines are ignored. |
| `normalize.mjs` | `npm run golden:normalize -w tw-mock -- --baw <version>` turns `local/golden/raw-<version>.json` and, when they exist, `raw-<version>-fatal.json` and `raw-<version>-gateways.json` (ROUND2.md) into `rhino-<version>.json` (errors shortened, URLs, paths and dates removed). It refuses to write when one is left, and when a loop flow's run is incomplete (fewer results than its `expected`). |
| `../../../../scripts/golden/run-on-baw.mjs` | Starts the service through the REST API (credentials from environment variables only). On BAW 23.0.2 it cannot start a service flow (see step 6). |
| `rhino-<BAW version>.json` | The normalized results of one BAW version: `results` (probe id → `{ ok }`, `{ threw }` or, from the fatal flow, `{ fatal: "<class>: <message>" }`) and `gateways` (case id → the flow taken). One file per version; the test runs them all and checks that a loop flow's results are complete. |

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
| `pOrderSecond` | String | no | private | yes | '' (0 characters: the empty text; Process Designer takes no script default for a String) | value |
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
- [ ] **9. Second round.** The set-up of the fatal flow, the gateway flows, the EPV `GoldenEPV`, the environment variables and the script default of `pOrderSecond` is in [ROUND2.md](ROUND2.md).

## Not measurable from a service script

- BPD gateways (Q1, Q2) need a running process. Service flow gateways (Q3, Q4, Q5, Q20) are measured by the gateway flows of [ROUND2.md](ROUND2.md).
- Q8, "a name declared twice": Process Designer does not allow two variables of one name.
- Q18 (toolkit paths) needs a toolkit of one's own with an EPV and an environment variable.

## Findings

- **An undeclared `tw.local` name is fatal on BAW** (BAW 23.0.2, Debug): reading `tw.local.notDeclaredAnywhere` stops the script with `com.lombardisoftware.server.core.UndeclaredVariableRuntimeException` ("Undeclared local variable, input or output parameter … found in service … You must declare it in order to use it."); the script's try/catch does not catch it. The probes that touch an undeclared name (`local-undeclared`, `local-in-undeclared`) are marked `notOnBaw` in `probes.ts` and left out of the harness. tw-mock raises the same fatal error since v0.1.0 (`TwMockFatalError`).
- **for-in over `tw.local` is fatal on BAW** (BAW 23.0.2, Debug): Rhino asks the object for `__iterator__`, BAW counts that as an undeclared variable and stops the script with `UndeclaredVariableRuntimeException` ("… __iterator__ …"); try/catch does not catch it. `local-names` is marked `notOnBaw` (`FOR_IN_LOCAL_FATAL`). tw-mock raises the same fatal error since v0.1.0. `Object.keys` and `JSON.stringify` of `tw.local` are not measured: tw-mock lists the variables, with a warning (`ASSUMED_LENIENT` in `knownDifferences.ts`).
- **Left out until measured on their own** (`notOnBaw: MAYBE_FATAL`): every probe that may be fatal in the same way. On `tw.local`, `tw.env`, `tw.epv`, `tw.system`, `tw.object` and on business objects, lists and maps: for-in, `Object.keys`, `Object.getOwnPropertyNames`, `hasOwnProperty`, the `in` operator, `JSON.stringify` (it enumerates) and reading a member that may not exist (`list.length`, an index out of bounds, a method a type may lack, an EPV, environment variable or type the app does not define). Where a probe had a safe part, that part stays in the harness and the risky part is a probe of its own. They will be measured one by one, each with a small harness of its own. `G.d` asks only a Java object (`[object JavaObject]`) for `getClass`.
- **A value of another type is fatal on BAW** (BAW 23.0.2, Debug): `b.qty = 2.7` on the Integer field stops the script with `TeamWorksException: Type mismatch. Expected "Integer" type, but found: "java.lang.Double". Value: "2.7"`; there is no rounding or truncation, and try/catch does not catch it. Every probe that assigns a value of another type to a typed variable, a business object field or a list element (a fraction or text to Integer, text to Decimal, a number or text to Boolean, text to Date, a number to String, an array to a list, a plain object to a business object) is marked `notOnBaw: MAYBE_FATAL`; whole numbers to Integer, numbers to Decimal and a JavaScript `Date` to a Date stay. tw-mock does the same since v0.1.0: fatal for a field or a list element, converted or a catchable error for a typed `tw.local` variable (`src/convert.ts`), an array becomes a list.
- **An error boundary event catches a fatal error** (BAW 23.0.2, Debug, three runs of the calibration: a safe probe, `b.qty = 2.7`, a safe probe, each in its own pass of the "TW Mock Golden Fatal" flow): the error boundary event with "Catch all errors" on the script task catches the error try/catch cannot catch, and the flow goes on (ok, fatal, ok). With "Catch all errors" there is no error mapping: the error is read from `tw.system.error`, a `TWDElement` with BAW's XML (`<error type="…TeamWorksJavaScriptException">`, nested `<cause type="…">` elements down to `TeamWorksException` with its `errorCodeString`). The fatal flow measures every `notOnBaw` probe this way.
- **The fatal flow declares the main flow's variables** (BAW 23.0.2): a probe reads them, and in a flow that does not declare them it stops with `UndeclaredVariableRuntimeException` for that name and measures nothing. The first full run of the fatal flow, without them, lost ten probes that way. `FATAL_FLOW_VARIABLES` in `variables.ts` is the main flow's variables and the loop's; a test checks that every `tw.local` name a fatal probe uses is declared there.
- **A String default is a value, never a script** (BAW 23.0.2, Q8): Process Designer takes no script default for a variable of a simple type; only the `autoObject` default a business object's or a list's form writes is a script. A default therefore cannot read another variable. `pOrderSecond` has the empty text as its default (`""`, read as `""`; without a default, in the first round, it was `undefined`).
- **The EPV editor trims a default** (BAW 23.0.2): `  padded  ` typed as the default of `eText` was stored as `padded`. tw-mock reads an EPV default from the export as it is stored there and must not trim or pad it.
- **"Catch all errors" offers no error mapping** (BAW 23.0.2): the error boundary event set to catch all errors cannot map the error to a variable; the error is read from `tw.system.error` only.
- **An empty gateway condition is an error** (BAW 23.0.2, `gw-q04-empty`): a flow whose condition was left empty, next to a default flow, stops the gateway with `com.lombardisoftware.server.core.NullJavaScriptException`; BAW does not fall back to the default flow. tw-mock raises the same fatal error (`TwMockFatalError`) since v0.1.0.
- **A gateway always has a default flow** (BAW 23.0.2): Process Designer makes the only flow of a gateway its default by itself, so a gateway without a default flow cannot be drawn. A condition typed on that flow stays, and BAW takes the flow although the condition is `false` (`gw-default-with-condition`): the condition of a default flow is not evaluated. In the export of the golden app (BAW 23.0.2) that condition is not in `TwxFlow.condition` (read in the v0.1.0 release prep); tw-mock never evaluates the condition of a default flow either.
- **Conditions are tested in the order of the gateway's table** (BAW 23.0.2, `gw-q20-order`): with two conditions that both hold, drawn A then B and moved to B, A in the table, BAW evaluates only B and takes it (before the move, only A); the first that holds wins and the others are not evaluated. In the export, twx-kit gives B `conditionOrder` 1 and A 2: `conditionOrder` is the row of the table (read in the v0.1.0 release prep).
- **Where a run stopped**: the harness logs `TW_MOCK_GOLDEN_PROBE <id>` before each probe; after a fatal error the last such line in the server log names the probe.
- **The REST start call does not start a service flow** (BAW 23.0.2): HTTP 400 `CWTBG0022E` (callerTaskId or callerModelId required).
- **A business object default from the form creates its list fields** (BAW 23.0.2): `pItemDef.tags` was left empty in the form and holds an empty list; `new tw.object.GoldenItem()` leaves it `null`. `variables.ts` writes the default with `autoObject.tags = new tw.object.listOf.String();` (inferred from the result, not read from an export).

