# Golden tests, second round: set-up

The set-up of the second round on top of the golden app of [README.md](README.md) (steps 1 to 4 there). Use a test server, never a customer's process app. Nothing of the server is committed but the normalized results.

## 1. EPV and environment variables (Q16, Q17)

Set these up before the fatal flow runs: the probes `q16-epv` and `q17-env` read them there.

- [ ] **EPV `GoldenEPV`** (Data → Exposed Process Values) with six variables:

  | Name | Type | Default |
  | --- | --- | --- |
  | `eText` | String | `padded` (6 characters; on BAW 23.0.2 the editor trims what is typed, `  padded  ` is stored as `padded`) |
  | `eInt` | Integer | `7` |
  | `eDec` | Decimal | `1.25` |
  | `eBool` | Boolean | `TRUE` |
  | `eDate` | Date | `2026-01-15` |
  | `eNone` | String | none |

- [ ] **Environment variables** (process app settings → Environment):

  | Name | Default | Development | Test | Staging | Production |
  | --- | --- | --- | --- | --- | --- |
  | `GOLDEN_ENV` | `default-value` | `dev-value` | `test-value` | `staging-value` | `production-value` |
  | `GOLDEN_ENV_DEFAULT_ONLY` | `default-only` | | | | |
  | `GOLDEN_ENV_EMPTY` | | | | | |

## 2. A default entered as script (Q8)

- [ ] In the "TW Mock Golden" service flow, give `pOrderSecond` the default `tw.local.pOrderFirst + "-second"` as JavaScript. On BAW 23.0.2 Process Designer takes no script default for a String (only a value; a script only in the `autoObject` default of a business object or list form): there, enter the empty text (`""`), as README step 3 says.
- [ ] Run the main harness again (README step 6) and keep its `resultJson` as `local/golden/raw-<BAW version>.json`.

## 3. The fatal flow ("TW Mock Golden Fatal")

- [ ] **Recommended: duplicate the main flow.** In Process Designer, **Duplicate** the "TW Mock Golden" service flow and name the copy "TW Mock Golden Fatal": it has every variable of the main flow, exactly. Then add the loop's `pIdx`, `pCount` and `pResults` (Integer, Integer, String list: a loop variable of another type stops the loop at the first pass, see "Results") and replace the diagram as below.

- [ ] **Variables**: every variable of the main flow (README step 3), exactly the same, and the loop's `pIdx`, `pCount`, `pResults`. A probe that reads a variable the flow does not declare stops with `UndeclaredVariableRuntimeException` and measures nothing.

<!-- golden-fatal-variables:start -->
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
| `pIdx` | Integer | no | private | yes | 0 | value |
| `pCount` | Integer | no | private | no |  |  |
| `pResults` | String | yes | private | no |  |  |
<!-- golden-fatal-variables:end -->
- [ ] **Diagram**: Start → script task `Probe` → script task `Next` → gateway: the flow back to `Probe` with the condition `tw.local.pIdx < tw.local.pCount`, the default flow to script task `Finish` → End. An error boundary event on `Probe`, "Catch all errors" (it offers no error mapping), → script task `Record fatal` → `Next`.
- [ ] **Scripts**: `npm run golden:fatal -w tw-mock -- --all` writes `local/golden/fatal-probe.js`, `fatal-record.js`, `fatal-next.js` and `fatal-finish.js`; paste each, whole, into the task of its name. (Without `--all`: the calibration's three probes.)
- [ ] **Run** with Debug and keep `resultJson` as `local/golden/raw-<BAW version>-fatal.json`.

## 4. The gateway flows (Q3, Q4, Q5, Q20)

**"TW Mock Golden Gateway Case"** (a service flow called by the next one):

- [ ] **Variables**: `gCase` Integer, input; `gTaken` String, output; `gEval` String, output.
- [ ] **Mark scripts**: five script tasks, each → End:

  | Task | Script |
  | --- | --- |
  | `Mark A` | `tw.local.gTaken = 'A';` |
  | `Mark B` | `tw.local.gTaken = 'B';` |
  | `Mark condition` | `tw.local.gTaken = 'condition';` |
  | `Mark default` | `tw.local.gTaken = 'default';` |
  | `Mark empty` | `tw.local.gTaken = 'empty';` |

- [ ] **Router**: Start → a gateway `Router` with one flow per case below, condition `tw.local.gCase == <case>`, to that case's gateway (named after its id); its default flow → End.
- [ ] **One gateway per case**, its flows drawn in this order, each to the mark script named:

<!-- golden-cases:start -->
| Case (`gCase ==`) | Id | Flows of the gateway under test, in drawing order | Set-up |
| --- | --- | --- | --- |
| 1 | `gw-q20-order` | 1. `(tw.local.gEval = (tw.local.gEval ? tw.local.gEval : '') + 'A;') !== ''`, row 2 of the condition table → Mark A<br>2. `(tw.local.gEval = (tw.local.gEval ? tw.local.gEval : '') + 'B;') !== ''`, row 1 of the condition table → Mark B<br>3. default flow → Mark default | Draw the flow to Mark A first, then the flow to Mark B; then move B above A in the gateway's condition table. |
| 2 | `gw-q03-single` | 1. no condition (left empty), made the default by Process Designer → Mark condition | One flow only, no condition. Process Designer makes it the default flow by itself. |
| 3 | `gw-q04-empty` | 1. no condition (left empty) → Mark empty<br>2. default flow → Mark default |  |
| 4 | `gw-default-with-condition` | 1. `false`, made the default by Process Designer → Mark condition | One flow with the condition false. Process Designer makes it the default flow by itself; the condition stays on it. |
| 5 | `gw-q05-false` | 1. `false` → Mark condition<br>2. default flow → Mark default |  |
| 6 | `gw-q05-zero` | 1. `0` → Mark condition<br>2. default flow → Mark default |  |
| 7 | `gw-q05-one` | 1. `1` → Mark condition<br>2. default flow → Mark default |  |
| 8 | `gw-q05-empty-string` | 1. `''` → Mark condition<br>2. default flow → Mark default |  |
| 9 | `gw-q05-false-string` | 1. `'false'` → Mark condition<br>2. default flow → Mark default |  |
| 10 | `gw-q05-null` | 1. `null` → Mark condition<br>2. default flow → Mark default |  |
<!-- golden-cases:end -->

**"TW Mock Golden Gateways"** (the loop of the fatal flow around a call):

- [ ] **Variables**: `pIdx` Integer, private, default `0`; `pCount` Integer, private; `pResults` String list, private; `gCase` Integer, private; `gTaken` String, private; `gEval` String, private; `resultJson` String, output.
- [ ] **Diagram**: Start → script task `Set case` → linked service flow `Call case` ("TW Mock Golden Gateway Case"; input `gCase` ← `tw.local.gCase`, outputs `gTaken` → `tw.local.gTaken`, `gEval` → `tw.local.gEval`) → script task `Record gateway` → script task `Next` → gateway (`tw.local.pIdx < tw.local.pCount` → `Set case`; default → script task `Finish` → End). An error boundary event on `Call case`, "Catch all errors", → script task `Record fatal` → `Next`.
- [ ] **Scripts**: `npm run golden:gateways -w tw-mock` writes `local/golden/gateway-set-case.js`, `gateway-record-gateway.js`, `gateway-record-fatal.js`, `gateway-next.js` and `gateway-finish.js`; paste each into the task of its name.
- [ ] **What Process Designer does with these gateways** (BAW 23.0.2): it makes the only flow of a gateway its default by itself (`gw-q03-single`, `gw-default-with-condition`), so a gateway without a default flow cannot be drawn; a condition typed on that flow stays on it. Conditions such as `0`, `''` or `null` are accepted as typed.
- [ ] **Run** "TW Mock Golden Gateways" with Debug and keep `resultJson` as `local/golden/raw-<BAW version>-gateways.json`. Note what Process Designer did not allow (a case it would not save) and how it was drawn instead.

## Results

Each loop flow's output also holds `expected`, the number of probes or cases it runs; `npm run golden:normalize` refuses a run with fewer results and writes nothing. A first run of the fatal flow on BAW 23.0.2 stopped after one pass because `pCount` was declared as String (`Type mismatch … Value: "42"` on `tw.local.pCount = ids.length`, recorded for the first probe). `golden.test.ts` also checks that a golden file holds every probe of the fatal flow and every gateway case.

Each flow's output has the shape of the main harness (`harness`, `count`, `results`, and `flow`: `fatal` or `gateways`). When a value is too long to copy, `npm run golden:from-log` reads the `TW_MOCK_GOLDEN_RESULT` lines of the log; when the log holds several runs, the last complete one wins, so copy the lines of one flow's run at a time.
