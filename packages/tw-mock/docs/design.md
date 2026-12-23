# tw-mock design

tw-mock runs the server-side JavaScript of a BAW `.twx` export in Node with a mock `tw`. It reads the export with twx-kit (its raw model, see [twx-kit's design](../../twx-kit/docs/design.md): "Added for tw-mock", "Addressing scripts", "Spike: a runner on the raw model" and the run-time facts in "Next steps"). Where a behaviour was observed on a BAW server, tw-mock follows it; everything else is an assumption, listed under **Open run-time questions** at the end. That list is the input of the golden tests against a server.

The runtime core runs one thing at a time: a script task, the pre- or post-assignments of one node, or one gateway decision. Scenarios run a list of such steps per test case, from YAML files with `tw-mock test` or from a TypeScript test with `runScenario` (see "Scenarios"). The command line also checks scripts against strict ES5 and lints them, extracts them, prepares a project and scaffolds test files from an export (see "Strict ES5", "Command line" and "Scaffolding"), and `tw-mock test --report` writes an HTML report with coverage (see "Coverage" and "The HTML report"). The data flow between steps gives chain cases and impact warnings (see "Data flow"). A call node's input mappings are evaluated (the `call` step), but its callee does not run: nested calls and running a whole flow come later.

## API

```ts
loadTwx(source: string | Uint8Array | TwxFile, options?: { toolkits?: boolean; path?: string; timeout?: number }): Promise<TwMockApp>

TwMockApp
  .service(ref: TwMockRef): TwMockService
  .process(ref: TwMockRef): TwMockProcess
  .createTw(options?: AppTwOptions): Tw           // the export's types, EPVs and environment variables; tw.local as given
  .warnings: string[]                             // lookup, createTw and load warnings
  .calleeOf(ref: TwxRef): TwxService | TwxProcess | undefined   // what a call node calls, in the export or a packed toolkit
  .twx: TwxFile; .registry                        // what twx-kit read; the business objects by name and id

TwMockService / TwMockProcess
  .createTw(options?: AppTwOptions): Tw           // + the declared variables and their defaults
  .script(node: TwMockRef): TwMockScript          // a server script task
  .preAssignment(node), .postAssignment(node)     // service: TwMockScript; BPD: TwMockAssignments
  .gateway(node: TwMockRef): TwMockGateway        // an exclusive gateway
  .call(node: TwMockRef): TwMockCall              // a call node: its input and output mappings
  .calleeOf(node): TwxService | TwxProcess | undefined
  .model, .warnings, .name, .id

TwMockScript       .run(tw, { timeout? }): { logs, warnings }            .compile()
TwMockAssignments  .run(tw, { timeout? }): { logs, warnings, assignments: [{ target, value, result }] }   .compile()
TwMockGateway      .decide(tw, { timeout? }): GatewayDecision            .compile()
TwMockCall         .run(tw, { timeout?, returns? }): { service, inputs, outputs, logs, warnings }   .compile()

GatewayDecision = { id, name, targetId, targetName, isDefault, tested: FlowTest[], logs, warnings }

type TwMockRef = string | { name?: string; id?: string }
AppTwOptions = { local?, epv?, env?, system?, environment?, clock?, timeout? }

createTw(options?: { local?, epv?, env?, system?, clock?, timeout?, businessObjects? }): Tw    // without an export
runScript(tw, text, { name?, timeout? }): RunResult
evaluate(tw, expression, { name?, timeout? }): { value } & RunResult
twWarnings(tw): readonly string[]

runScenario(app, scenario: Scenario, options?: { filter?, snapshots?, updateSnapshots?, ci? }): ScenarioResult
match(actual, expected, path?): Mismatch[]        matches(actual, expected): boolean
parseScenarioYaml(text, file): { scenario, twx?, positionOf(keyPath) }
runTests(options, io): Promise<number>            // tw-mock test
app.check({ es5?, lint?, includeClientSide?, includeToolkits? }): Promise<CheckResult>   // see "Strict ES5" and "Lint"
lintScript(text, { kind? }): LintFinding[]
analyzeScript(text, kind?): ScriptAnalysis          // see "Scaffolding"
summarizeObject(model, registry?): ObjectSummary
planScaffold(app, options): ScaffoldPlan            writeScaffold(plan, dir, { force?, dryRun? })
dataFlow(objectOrModel, { calleeOf? }): DataFlow    chainWay(model, writer, reader)   // see "Data flow"
impactOf(caseResult, flow, cases): CaseImpact[]     impactSentences(impact): string[]   impactBlocks(impact)
snapshotChanges(before, after): Array<{ text, at }>  shapeOf(value): Shape        snapshotKindOf(case)
coverageOf(model, ran: RanStep[]): { scripts, assignments, flows, notRun, notTaken }   // see "Coverage"
totalCoverage(objects, all?): Coverage              coverageLine(coverage): string
renderReport(results: TestResults, { includeCode?, title? }): string                  // Node-free; see "The HTML report"
```

Deviations from the first proposal of the API, and why:

- `loadTwx` also takes a `TwxFile` (tests pass twx-kit's synthetic export without writing a file).
- `svc.preAssignment(node)` returns a script for a service and an assignment list for a BPD; both have `run(tw)` and `compile()`. The BPD result adds `assignments` (target, value as written, the value assigned).
- `GatewayDecision` adds `tested` (each condition evaluated, in order, with its result), `logs` and `warnings`.
- Every runner has `compile()`: it compiles without running (the local sample test compiles every script).
- `createTw` warnings (a variable declared twice, a local that is not declared) are in `twWarnings(tw)` and in `app.warnings`; a run result holds the lookup warnings and the warnings of that run.
- `loadTwx` opens every packed toolkit once and reads their business objects, EPVs and environment variable sets (not their services or BPDs). Scripts run synchronously, so every type `new tw.object.<Name>()` may build must be known before a script runs; twx-kit's toolkit reads are asynchronous. On the local samples this takes about 0.3 s per export. `{ toolkits: false }` skips the toolkits.

## Identity

Objects (services, BPDs) are found among the export's objects by `TwxObjectEntry.name`, nodes among the object's nodes by name; the id is the fallback (twx-kit design, "Addressing scripts").

| Reference | Result |
| --- | --- |
| `"Name"` | The one object or node with that exact name; else the one with that id. |
| `{ name, id }`, both match | Found. |
| only the id matches | Found; warning `… was renamed from "A" to "B" (found by its id …)`. |
| only the name matches | Found; warning `… has a new id: … (the test names …; found by its name)`. |
| the name and the id name two different items | `TwMockLookupError` listing both. |
| neither matches | `TwMockLookupError` with up to three closest names (a trimmed or case-insensitive match first, then by edit distance). |
| a name more than one item has | `TwMockLookupError` listing their ids; `{ name, id }` chooses. |

Names are compared exactly as written (trailing spaces kept). Warnings go to `app.warnings` and are repeated in every run result of the script, assignment list or gateway found.

**Toolkit objects.** When no service (or BPD) of the export has the name or id given, `app.service` and `app.process` look at the packed toolkits' (loaded with `toolkits`, the default), by the same rules; two packed snapshots of one toolkit hold the same ids, the first is kept. A toolkit object's scripts see their toolkit's EPVs at `tw.epv.<epv>` (as the toolkit's own scripts name them; also at `tw.epv.toolkit.<acronym>.<epv>`) and its environment variables at `tw.env.<name>`. The export's own objects do not see a toolkit's EPVs at the top. That BAW resolves a toolkit script's `tw.epv.<epv>` to its own toolkit is assumed.

## Values

### tw.local

`svc.createTw` and `process.createTw` declare the inputs, outputs and private variables, in that order (inputs in signature order).

1. A value the caller passes in `local` wins (copied; every JavaScript array, nested ones too, becomes a list).
2. Otherwise a variable's default applies, evaluated in the same way as a script (with `tw`), in declaration order: one JavaScript expression (verified), or statements whose last value is the default. Process Designer writes the second form for a business object or a list set with the form (`var autoObject = new tw.object.Order();\nautoObject.name = "a";\n…\nautoObject`, list items as `autoObject[0] = …`, nested objects and list fields included; seen in sample exports, run on BAW 23.0.2 by the golden tests): every list field is created, even one left empty in the form (observed). tw-mock compiles a default as an expression and, when it is not one, as a script (its completion value). A default that yields an array gives a list.
3. Otherwise, in a **service**, the variable is `undefined`: inputs (not passed), outputs and private variables, lists, business objects and simple types alike (observed on BAW 23.0.2, golden tests, a service flow run with Debug). In a **BPD** (not measured) an input is `null`, a list `undefined`, any other variable `null`. An unmapped input of a nested call is `null` (verified; the `call` step).

**What a script may do with `tw.local`** (measured on BAW 23.0.2 by the golden tests and mocked since v0.1.0; `src/local.ts`):

- Reading or writing a name the object does not declare, and even `'x' in tw.local`, stops the script with `UndeclaredVariableRuntimeException` ("Undeclared local variable, input or output parameter x found in service …"): a fatal error (`TwMockFatalError`, below). For-in over `tw.local` is fatal in the same way (Rhino looks up `__iterator__`, BAW counts it as an undeclared variable); `Object.keys(tw.local)` and `JSON.stringify(tw.local)` are not measured: tw-mock lists the variables, with a warning (V8 asks a proxy for its prototype right after its keys only in for-in, which tells them apart). A key of `local` the test passes counts as declared (with the warning below). An object is checked against its inputs, outputs and private variables together (a BPD with private variables only is checked too); only an object whose variables twx-kit does not read (none of any kind, no BPMN2 model, or a classic declaration its BPMN2 model lacks) is not checked for undeclared names; each case warns "signature not readable, undeclared-name check off" and `tw-mock check` lists such objects in a note (`unsigned` in `--json`).

**The rule:** what was measured is done exactly; what was not is lenient (converted where the conversion is plain, else kept) with a warning that says "assumed, lenient", so that a test does not fail where BAW may not (`ASSUMED_LENIENT` in `test/golden/knownDifferences.ts` lists them).
- `'x' in tw.local` is false for a declared variable without a value (`undefined`).
- Assigning to a typed variable, BAW converts what it can and throws a catchable `JavaException` (`TeamWorksRuntimeException` around `TeamWorksException: Type mismatch. Expected "Integer" type, but found: "java.lang.Double". Value: "7.9"`) for the rest; tw-mock throws `TwMockTypeMismatchError` (`src/convert.ts`):

  | Type | Converted (measured) | A mismatch (measured) | Assumed |
  | --- | --- | --- | --- |
  | String | | `12` | a boolean: converted with `String()`; an object: kept |
  | Integer | `"12"` to `12` | `7.9` (no rounding) | text with a sign or spaces: converted; other text, a boolean: kept |
  | Decimal | `"1.5"` to `1.5` | | text with a sign or an exponent: converted; other text: kept |
  | Boolean | `"false"` to `false` | `0` | `"TRUE"` in another case: converted; another number: kept |
  | Date | a JavaScript `Date` (a `TWDate` on BAW: tw-mock adds its methods) | `"2026-01-15"` | a number: kept |
  | a list | a JavaScript array becomes a list (`TWObject`, `listLength`) | | its items converted where they can be |

  Every assumed conversion warns ("assumed, lenient"). In a business object field or a list element a measured mismatch (a fraction to Integer, a number to String) is fatal; `0` to Boolean and text to Date there are not measured and are kept, with a warning. `null` and `undefined` are kept for every type; any other type (a business object, `Map`, `ANY`, XML) is not checked. An EPV value (`TWEpvVariable`) counts as its text (assumed). Measured in a service flow; a BPD is assumed to do the same. tw-mock's own code (a default value, the values a test passes, snapshots, expectations) is not checked: only what a script does.

**Fatal errors and the error boundary** (observed on BAW 23.0.2, golden tests, three runs of the "TW Mock Golden Fatal" calibration flow): such a fatal error is not caught by the script's try/catch, but an error boundary event on the script task with "Catch all errors" catches it, and the flow goes on along the boundary's flow (the probes before and after it gave their results). With "Catch all errors" the boundary event offers no error mapping; the error is in `tw.system.error`, a `TWDElement` (`[object TWDElement]`) holding BAW's XML: `<error type="…TeamWorksJavaScriptException">` with nested `<cause type="…">` elements down to the exception that stopped the script (`TeamWorksException`, with `errorCodeString`). tw-mock runs scripts one at a time and has no error boundary yet: a fatal error ends the case (`TwMockFatalError`; in a script it comes as the cause of a `TwMockScriptError`, whose `fatal` names it). In V8 a catch block would catch it, so tw-mock keeps it once raised: every further use of a tw-mock object (`tw.local`, a business object, a list, `tw.object`) throws it again, and the run throws it when the script ends, even when the script caught it (`src/running.ts`). A case's result names it: "fatal on BAW: <BAW class>: <message>"; a test file expects it with `expect: { fatal: true }` (or a part of the message), and `expect.error` matches its text too. The end-to-end engine (v2) should treat a fatal error as one that leaves the task along its error boundary event with "Catch all errors" (with `tw.system.error` set), not as one the script can catch.

Fatal errors tw-mock raises (BAW 23.0.2, the fatal flow): an undeclared `tw.local` name (read, write, `in`) and for-in over `tw.local` (`UndeclaredVariableRuntimeException`); a field a business object does not declare, read or written (`TeamWorksException: Property … is not declared`); a value of another type in a business object field or a list element of a System Data type (`TeamWorksException: Type mismatch`, converted as for `tw.local` where it can be); writing `listLength` of a list (`TeamWorksRuntimeException: The object is created as an array`; writing `.length` is not measured: it sets the length, with a warning); an unknown `tw.object.<Type>` (`TeamWorksJavaScriptException: Unknown IBM Business …`); an empty gateway condition (`NullJavaScriptException`).

A name declared twice (an input and a private variable) is a warning; the defaults apply in declaration order, so the last one wins. A key of `local` that is not declared is a warning (it is still set).

A value given for a variable declared as `Date` (and for a `Date` field of a business object variable, a list of dates too) that is ISO text (`2026-01-15`, `2026-01-15T09:00:00Z`) becomes a `Date`: YAML has no dates (they stay text, see "Decisions on the format"), and a script calls date methods on such a variable. Other text stays text.

### tw.epv

Every EPV of the export, linked to the object or not (the second spike: an EPV is used without a link): `tw.epv.<epv>.<variable>`. Every EPV of a packed toolkit: `tw.epv.toolkit.<toolkit acronym>.<epv>.<variable>` (observed path; that the segment is the acronym is assumed). An EPV default is literal text read by the variable's type (verified: not JavaScript):

| Type | Value |
| --- | --- |
| String | The text as written (spaces kept). |
| Integer, Decimal | A number; empty text is `null`; other text stays text with a warning. |
| Boolean | `true` / `false` (any case); empty text is `null`; other text stays text with a warning. |
| Any other type (Date, a business object, unknown) | The text, with a warning. |
| No default | `null`. |

The EPV editor of Process Designer trims a default when it is typed (observed on BAW 23.0.2: `  padded  ` is stored as `padded`); tw-mock takes the default as the export stores it, without trimming. On BAW 23.0.2, `tw.epv.<epv>.<variable>` is a `TWEpvVariable` object (`typeof` `"object"`, `[object TWEpvVariable]`), not the value, and so it is in tw-mock (`TwEpvVariable`, `src/epv.ts`; its `value` holds the typed value above, for a test). Measured as a value (`q16-epv-values`): `String()` gives the stored text, `*` converts, `+` concatenates (`eInt + 1` is `"71"`), `==` compares the text and `===` is false, `eBool` is truthy and `eBool == true` false, `eNone == null` is false. tw-mock's object gives exactly that: `valueOf` and `toString` return the text (`""` for none). The lint rule `epv-value` (see "Lint") finds such a value used in arithmetic, a comparison or a condition without `Number()` or `String()`. Assigned to a typed `tw.local` variable or field, the value counts as its text, converted by the type (assumed); a snapshot writes the text.

`options.epv` is merged in (plain objects key by key); each value is made a `TwEpvVariable` too.

### tw.env

Every environment variable of the export: `tw.env.<name>`; of a packed toolkit: `tw.env.toolkit.<toolkit acronym>.<name>` and `tw.env.<name>` when the export has no variable of that name (both paths observed). The value is the one for `options.environment`, else the variable's default value (empty text when none). Values stay text.

`options.environment` takes an `envTypeId` as written or a name (any case):

| Name | envTypeId |
| --- | --- |
| `development` | `2093.0` |
| `test` | `2093.1` |
| `staging` | `2093.2` |
| `production` | `2093.3` |

The sample exports hold these four ids; the names are proposed, not verified. An id not in the table is used as written (a variable without a value for it falls back to its default). `options.env` is merged in.

### tw.system

Only what the test passes in `options.system`, deep-merged over a small default set: `process.instanceId` `"1"` and `process.name` (the service's or the BPD's name; `createTw` without an export has no name). These are the paths seen in sample exports (in expressions such as instance names and task subjects). Reading any other path throws `TwMockNotMockedError`: `tw.system.user.fullName is not mocked. Pass system: { user: { fullName: … } } to createTw.` Service calls (`executeServiceByName`, `executeService`, `startProcessByName`, …) are out of scope: a function the test passes stands in for one and is called with the script's arguments (`system: { executeServiceByName: (name, inputs) => ({ … }) }`; what it returns is what the script gets); without one, the error shows that form.

`tw.system.throwError(code, message?)` is mocked: it throws a `TwMockBpmError` (`code`, `errorMessage`, and `object`, `node`, `kind` of the script, default value or condition it left). It is the result a test can expect ("this input throws error code X"), so it is a class of its own: not a `TwMockScriptError` (the script did what it was written to do) and not a `TwMockError` (nothing went wrong in tw-mock). The script stops there. Routing the error to an error end event or an error boundary is part of running a service flow (v2). A test can pass its own `throwError` in `system`.

### tw.object

| Form | Result |
| --- | --- |
| `new tw.object.<BO>()` | The fields of `TwxBusinessObject.fields` (the export's, then the toolkits'; the first of a name wins, a name in two different toolkits is a warning). A field with a default gets it, read as literal text by the field's type (assumed); every other field, list fields too, is `null` (observed on BAW 23.0.2). `Object.prototype.toString` gives `[object Object]` (BAW: `[object TWObject]`; kept so that a test can compare a business object with a plain object). |
| `new tw.object.listOf.<Type>()` | An empty list of a known type (a business object or a System Data type). The only list form in the sample exports. |
| `new tw.object.Date(…)` | A JavaScript `Date` (BAW: a `TWDate`, `[object TWDate]`, not `instanceof Date`; a JavaScript `Date` assigned to a Date variable becomes one: an intentional mock difference). |
| `new tw.object.Map()` | `put`, `get` (`null` for a missing key, observed), `containsKey`, `remove`, `size`, `keyArray`, `valueArray`, `isEmpty`; keys keep their type (`get('1')` does not find the key `1`, observed). `[object tw_object_Map]`, as on BAW. `JSON.stringify` of a Map in a script is `{}`, as on BAW (tw-mock's own code sees the entries). |
| `new tw.object.NameValuePair()` | `{ name, value }`, unless the export or a toolkit defines it. |
| Other System Data types (`String`, `Integer`, `Decimal`, `Boolean`, `Time`, `ANY`, `XMLElement`, `XMLDocument`, `XMLNodeList`, `Record`) | `TwMockNotMockedError`. |
| `tw.object.toolkit.<ACR>.<Type>`, `tw.object.listOf.toolkit.<ACR>.<Type>` | The type by its name (the acronym is not checked): the form Process Designer writes defaults in (`new tw.object.listOf.toolkit.TWSYS.String()`), which ran on BAW 23.0.2 in the golden app. |
| Any other name | Fatal in a script, as on BAW (`TeamWorksJavaScriptException: Unknown IBM Business …`; measured: `typeof tw.object.NotAType`), with `tw.object.X is not defined in this export or its toolkits` and the closest names; a `TwMockError` outside a script. Not measured, so lenient with a warning: an unknown type after `listOf` (a list without an element type) or in a toolkit namespace (a plain object), and `'X' in tw.object` (true for a type tw-mock knows). |

System Data names win over business objects of the same name (the System Data toolkit defines them as business objects).

### Lists (TWList)

Index access (`list[i]`; reading past the end or at a negative index gives `null`; writing past the end lengthens the list and fills the gap with `null`; in a list of a System Data type, `new tw.object.listOf.String()` for one, a value of another type is a fatal Type mismatch, converted where it can be: all measured on BAW 23.0.2), `listLength` (read; writing it is fatal on BAW; writing `.length` is not measured: it sets the length, with a warning), `insertIntoList(index, value)` (0 to listLength; outside it throws, as on BAW: `java.lang.IndexOutOfBoundsException`), `removeIndex(index)` (0 to listLength − 1; a bad index throws, as on BAW), `listToNativeArray()` (a copy, observed). `Object.prototype.toString` gives `[object TWObject]`, as on BAW. `String(list)` gives `a,b` (BAW: its XML, `<variable type="String[]">…`; not mocked). `.length` answers like `listLength` (as on BAW, golden `q11-length`) and warns once per `tw`; `for … in` in a script visits nothing, as on BAW (tw-mock's own code still sees the indexes). BAW's selection methods (`listAddSelected`, …), Array methods (`push`, `forEach`, …) and any other `list…` member throw `TwMockNotMockedError`. `JSON.stringify` writes a plain array.

**`listLength` on a value that is not a list.** A script that makes `var a = []` (or `{}`) and reads `a.listLength` gets `undefined`, on BAW as in Node: a loop over it never runs, silently. Each run's context gets a `listLength` accessor on its own `Object.prototype`: reading it warns once per `tw` ("A script read listLength of a JavaScript array or object (not a TWList): …") and gives `undefined`; writing it sets an own property, as without the accessor. Lists, business objects and `tw.local` are made in Node's realm and never see it. The static form of the same mistake is the lint rule (see "Lint").

### log

`log.info`, `log.debug`, `log.warn`, `log.error` are collected as `{ level, message }` (several arguments joined with spaces); nothing reaches the console or `tw.local`.

## Running

- Each run gets a `node:vm` context of its own with `tw` and `log`; the vm file name is `<object>/<node>/<kind>` (kinds: `server`, `preAssignment`, `postAssignment`, `preAssignment[2]`, `default`, `flowCondition(<flow>)`), so errors and stack traces name the script.
- A time limit per script (default 5000 ms; `timeout` on `loadTwx`, `createTw` or `run`).
- Errors are `TwMockScriptError`: object, node, kind, line (when the error names one), the original message, the condition text for a flow condition, and the original error as `cause`. A `TwMockBpmError` (tw.system.throwError) leaves a run as it is.
- A condition or a default value is one expression: it is wrapped in parentheses (trailing semicolons dropped, line numbers kept) and its value tested for truth.
- `node:vm` is not a security boundary (README).

## Gateways

**Service flows** (observed on a BAW server): conditions are tested in `conditionOrder` (classic `SwitchCondition/seq`), the first that holds wins; flows without an order come after, in document order. When none holds, the default flow. A non-default flow without a condition that is reached throws. No default flow and nothing holds: an error.

**BPDs**: the export gives the conditions no order. Every condition is evaluated; when several hold, the first in document order is taken with the warning `… ambiguous: also true: …`.

Measured on BAW 23.0.2 (golden tests, `test/golden/ROUND2.md`): the conditions are tested in the order of the gateway's condition table, the first that holds wins and the others are not evaluated; the value is tested for JavaScript truth; a default flow is taken even when a condition is typed on it (not evaluated); an empty condition next to a default flow stops the gateway (`NullJavaScriptException`, not the default flow); Process Designer makes the only flow of a gateway its default, so a gateway without a default flow cannot be drawn. tw-mock decides every measured case as BAW (the golden tests run `decideGateway` on them).

Both: a gateway with one outgoing flow and no condition takes it (a merging gateway); an empty condition counts as none; a condition that throws is a `TwMockScriptError` naming the gateway and the flow. A condition is compiled only when its turn comes, not when the export is loaded or the decision starts: one that does not compile (seen in exports: an operator without a right side) fails then, with the gateway, the flow, the condition text and the syntax error; when an earlier condition holds (service flows), it is never looked at, as on BAW. Only exclusive gateways are decided in this version.

### The clock

`clock` (an ISO text, a `Date` or milliseconds) fixes the time scripts see: in the script's context `Date` is replaced by a stand-in whose `new Date()` and `Date.now()` give the clock's time and whose `Date()` gives its text; with arguments it is `Date`. `new tw.object.Date()` gives the clock's time too. Without `clock`, the real time (the context's own `Date`). A text that is not a date is an error when the `tw` is made.

## Scenarios

A scenario is the test cases of one service or BPD. `tw-mock test` reads it from a YAML file; `runScenario` takes it as an object (the same shape), so a Vitest or Jest test uses the same rules and messages.

```yaml
twx: ../exports/OrderApp.twx       # optional
service: Price Order               # or process; a name, an id, or { name, id }
defaults: { environment, epv, env, system, clock, services, timeout, local }
cases:
  - name: …                        # unique in the file (after each)
    skip: <reason>                 # optional: the case does not run
    local / epv / env / system / environment / clock / services / timeout
    script | preAssignment | postAssignment | gateway: <node>   # or steps: [ { script: … }, { gateway: … } ]
    each: { <local name>: [values] }
    expect: { local, path, throws, error, logs, warnings, calls }
```

### Running a case

1. `defaults` and the case are merged: `local`, `epv`, `env` and `system` deep (plain objects key by key), `services` by service name, the rest replaced. `each` makes one case per value (per combination of several keys, in key order), setting `tw.local.<key>` and adding `(<key>: <value>, …)` to the name.
2. The object and every step's node are found by identity (see "Identity") before anything runs. One that is not found gives the case the status **error** (the closest names in the message, the line in the file); the CLI exits 2.
3. `createTw` of the object with the merged inputs, `clock` and the time limit; `tw.system.executeServiceByName` is the stub (unless `system` passes one: only possible from TypeScript).
4. The steps run in order on that `tw`, each with what is left of the case's `timeout` (default 5000 ms: the limit is per case, not per step). The first error stops the case.
5. The expectations are checked, every one, and each mismatch becomes a sentence. When the case stopped on an error it does not expect, that error is the only failure (what it expected after that point follows from it).

A case is **passed**, **failed** (an expectation not met, a script that failed, a snapshot that differs), **error** (it cannot run as written) or **skipped** (it has `skip: <reason>`: nothing of it runs or is checked, not even its node names; its stored snapshot is kept). A skipped case is never counted as passed, and it changes no exit code, also with `--ci`: it is a decision written in the file, shown on every run. Cases are isolated: a `tw` each, a stub call list each.

### Decisions on the format

- **YAML 1.2 core schema** (`yaml`, ISC), nothing else: `resolveKnownTags: false` (no `!!binary`, `!!timestamp`, …), no custom tags, no merge keys, unique keys, one document. Dates stay text, so a value is what it looks like. Anchors and aliases are allowed (a step list used twice); at most 100 aliases, each checked where it is used.
- **Checked when read.** Every key of the format is known: an unknown one is reported with its line and column and the closest known key (edit distance, as for node names). Values have their type checked (an envTypeId written as a number, `2093.0`, is an error that says to quote it: YAML reads it as `2093`). Free maps (`local`, `epv`, `env`, `system`, stub `returns` and `when`) are not checked, but a `$` key inside an expectation is. All problems of a file are reported at once, in line order.
- **One target key or `steps`.** The single-target form is a shorthand for a one-step list. A step is a map with exactly one key, so that it reads as a line (`- gateway: Has Total?`).
- **`path`** is a string (the last gateway decided) or a list (every gateway, in order). It matches the target node's name or the flow's name: BAW developers name either. When a name is a flow of the gateway and also the target of another flow, the case gets a warning. When it fails, the conditions tested are listed, then what to change: `to go to "Review", adjust local so that this holds: <the flow's condition>`, for the default flow `adjust local so that no condition holds`; when the name is neither a target nor a flow of that gateway, its targets.
- **Plain values are equal only with the same type:** `"100"` is not `100`, and the message says so (YAML quoting is a common slip). A date equals its ISO text. `null` is a value; `$absent` is undefined or missing. Objects match partly, lists exactly.
- **`throws` and `error`:** `throws` is a BPM error (`TwMockBpmError`): `code` (exact, or a matcher) and `message` (a part). `error` is a part of the message of any other error (a `TwMockScriptError`, a `TwMockNotMockedError`, a stub that did not match). A BPM error the case does not expect fails it, with the line to write.
- **Service stubs** are data, as YAML holds no functions: `returns`, or `calls` tried in order (the first whose `when` matches the inputs, partly and with matchers; no `when` matches any call). The returned value is copied and its lists made into tw lists. A call no stub answers is an error that shows the inputs and the stubs' `when`. Inputs are recorded as plain data (lists as lists, dates as ISO text).
- **`warnings: none`** fails on any warning a case collected: lookups (a rename, an id that changed), `createTw` (an undeclared local), the run (a list's `.length`).
- **Names are unique** in a file (after `each`): snapshots and reports key on them.
- **YAML syntax errors in plain words.** The parser's errors at one place are one problem. Its message names the likely cause when the text shows it: a key indented more than the one above (pointed at that line), no space after `:` (`name:a`), a map inside `{ }` without braces of its own, unquoted text holding `: `, a tab, a quote or a `{` / `[` not closed, an indentation that does not match. The problem carries an excerpt (the line before, the line, a `^` under the column) that the terminal prints, and the parser's own words, printed with `--verbose`. Neither goes into the results file. A file that cannot be read adds `N file(s) could not be read; their objects are not counted` to the coverage line.
- **A failed expectation says where it is written:** `tw.local.total is 120, expected 125. (tests/quote.tw.yaml:14:16)`. The file is relative to the current folder; the line and column are those of the expectation itself (the key under `expect.local`, `path`, `throws.code`, the log or warning item, `calls.<service>.count`). `runScenario` gives the key path (`failureAt`), `tw-mock test` turns it into the position, so the sentence carries it everywhere: terminal, JUnit, results file and report.

### Snapshots

A case without `expect` is compared with its stored snapshot. Its snapshot data is `{ local, path?, throws?, calls? }`: `tw.local` with keys sorted, lists as lists, dates as ISO text, maps as objects, `undefined` keys left out; `path` the target of each gateway decided; `throws` the BPM error's code and message; `calls` the inputs of each call by service. Logs are never part of it (they change with wording). A script error is never recorded: the case fails.

File: `<folder of the test>/__snapshots__/<test file without .tw.yaml>.snap.yaml`, written through `writeInside` (no symbolic link followed).

```yaml
# tw-mock snapshots of quote.tw.yaml: what each case without "expect" gave.
# Written by `tw-mock test` (new cases) and `tw-mock test --update-snapshots` (changes) from the inputs of the test file.
# Review changes like code. Never make snapshots from real customer data.
version: 1
cases:
  big quote:
    local:
      amount: 2000
      customerId: c1
      customerName: Alice
      quotedAt: 2026-01-15T09:00:00.000Z
      total: 2400
    path:
      - Review
    calls:
      Get Customer:
        - id: c1
```

Cases are in the order of the test file, the keys of each case in the order above. The rules follow Jest:

- **The first snapshot is written by `tw-mock test`.** A case without `expect` and without a stored snapshot takes its result as its snapshot (status `written`). This is what `scaffold → test` relies on: no separate recording step. `runScenario` does it with `writeNewSnapshots` (the library has no file to write; without the option such a case passes with a note).
- **A stored snapshot changes only with `--update-snapshots`**, which reports each change in the same sentences a failing comparison uses (`tw.local.total changed: 2400 → 600`, `tw.local.x added: 1`, `tw.local.y removed (was 2)`, `path changed: ["Review"] → ["Auto Approve"]`). Without it a difference fails the case and says what to run: `If this change is intended, run: tw-mock test --update-snapshots --filter "<case>" (or add an expect to the case).`
- **Obsolete snapshots** are the stored names that no case without `expect` of the file has (after `each`, filtered out or not): a case removed or renamed, or one that now has `expect`. They are counted (`Snapshots: 1 written, 13 matched, 1 obsolete`), named with `--verbose`, and in the results file (`summary.snapshots.obsolete`, `files[].obsoleteSnapshots`). `--update-snapshots` removes them, but not together with `--filter`: accepting the change of one case touches nothing else. A skipped case keeps its snapshot.
- **`--ci` writes nothing:** a case without a snapshot fails; obsolete snapshots are a warning line, not a failure (a rename in a pull request should not break the build before it is cleaned up). `--ci` and `--update-snapshots` together are a usage error.

The file is written only when something in it changed.

### `tw-mock test`

`tw-mock test [paths...] [--filter <text>] [--json] [--junit <file>] [--results <file> | --no-results] [--update-snapshots] [--ci] [--verbose] [--report <file.html> [--report-include-code]] [--coverage-all]`

- Files: the paths given (files, or folders searched for `*.tw.yaml` / `*.tw.yml`, skipping `node_modules`, `__snapshots__`, `.git`, `.tw-mock`), else the `tests` folder of `tw-mock.config.json` in the current folder (default `tests`).
- Export: `twx:` relative to the test file; else the one `.twx` in the `exports` folder of `tw-mock.config.json` (default `exports`); none or several is an error of that file. Each export is opened once per run (by its full path).
- Text output: per file, `✓` / `✗` per case (`○ <name> — skipped: <reason>` for a skipped one) and each failure as a sentence; details (the conditions a gateway tested, the line of a script that failed) indented below, on the terminal only. `--verbose` adds the logs and warnings of every case. No stack traces.
- Exit code: 0 every case passed, 1 a case failed, 2 a test file, the configuration or an export could not be used, or a case cannot run as written. A file that cannot be used does not stop the others.
- Summary: `Cases: …`, `Snapshots: …` (written, updated, matched, changed, missing, obsolete, obsolete removed), the coverage line `Coverage: 14/20 scripts, 9/15 gateway flows (run with --report for details)` (scripts: server scripts and pre/post assignments together; `(details in <file>)` with `--report`), `Time: …`.
- `--report <file.html>`: the HTML report (see "The HTML report"); `--report-include-code` without `--report` is a usage error. `--coverage-all`: see "Coverage".
- `--junit`: one `testsuite` per file (`name` the file), one `testcase` per case (`classname` the file without `.tw.yaml`, `/` as `.`), `failure` for a failed case, `error` for one that cannot run (message: the first sentence; text: all) and `<skipped message="<reason>"/>` for a skipped one (with `skipped` counts on `testsuite` and `testsuites`), a `testcase` named `(test file)` with an `error` for a file that cannot be used. Characters XML 1.0 does not allow are dropped.

### The results file

Written on every run to `.tw-mock/tw-mock-results.json` (or `--results <file>`; `--no-results`: none); `--json` prints the same document on stdout. It is what a later Lanescope "Run with mock" overlay and the HTML report (`renderReport`) read: which object, node and flow ran in which case, and how it ended. It holds no script text and no condition text (failure sentences hold the values of the test).

```jsonc
{
  "schema": "tw-mock-results/2",
  "version": "0.1.0",                        // tw-mock
  "startedAt": "2026-12-21T19:28:28.985Z",
  "durationMs": 33,
  "summary": {
    "files": 2, "fileErrors": 0, "cases": 10, "passed": 7, "failed": 3, "errors": 0, "skipped": 0, "filteredOut": 0,
    "snapshots": { "written": 0, "updated": 0, "matched": 1, "changed": 0, "missing": 0, "obsolete": 0, "removed": 0 }
  },
  "exports": [                               // new in 2: each export the run opened (package.xml)
    { "file": "exports/OrderApp.twx", "name": "Order App", "acronym": "ORD", "snapshot": "1.0", "branch": "Main" }
  ],
  "coverage": {                              // new in 2: see "Coverage"
    "all": false,                            // --coverage-all
    "scripts": { "covered": 3, "total": 4 }, "assignments": { "covered": 0, "total": 0 }, "flows": { "covered": 1, "total": 2 },
    "objects": [{
      "twx": "exports/OrderApp.twx", "kind": "service", "name": "Quote Order", "id": "1.…", "tested": true,   // "toolkit": "<acronym>" for a toolkit's
      "scripts": { "covered": 3, "total": 4 }, "assignments": { "covered": 0, "total": 0 }, "flows": { "covered": 1, "total": 2 },
      "notRun": [{ "kind": "script", "node": { "name": "Archive", "id": "quote:archive" } }],
      "notTaken": [{ "gateway": { "name": "Large?", "id": "quote:large" }, "flow": { "name": "small", "id": "quote:flow:small", "targetName": "Auto Approve", "targetId": "quote:auto", "isDefault": true } }],
      "empty": [{ "node": { "name": "Timer fired", "id": "quote:timer" } }]   // script tasks with no script: not counted
    }]
  },
  "files": [{
    "file": "tests/quote.tw.yaml",           // relative to the current folder, "/" separators
    "twx": "exports/OrderApp.twx",           // or null
    "object": { "kind": "service", "name": "Quote Order", "id": "1.…" },   // or null
    "problems": [{ "line": 12, "column": 5, "message": "…" }],              // the file could not be used
    "obsoleteSnapshots": ["old name"],       // only when there are some
    "cases": [{
      "name": "full quote",
      "status": "passed",                    // passed | failed | error | skipped
      "skipReason": null,                    // the reason of a skipped case
      "durationMs": 1.5,
      "failures": [],                        // sentences
      "details": [],                         // new in 2: the details below the failures that quote no code
      "warnings": [],
      "snapshot": null,                      // matched | changed | missing | written | updated | unchanged | null (has expect)
      "ran": [                               // each step that ran, in order
        { "kind": "script", "node": { "name": "Validate", "id": "quote:validate" }, "outcome": "ok" },
        { "kind": "gateway", "node": { "name": "Large?", "id": "quote:large" }, "outcome": "ok",
          "flow": { "name": "large", "id": "quote:flow:large", "targetName": "Review", "targetId": "quote:review", "isDefault": false } }
      ],                                     // outcome: ok | bpmError | scriptError | error
      "thrown": null,                        // { code, message, node } of a BPM error
      "scriptError": null,                   // { object, node, kind, line, message }
      "calls": { "Get Customer": 1 }         // calls per service
    }]
  }]
}
```

A new field may be added within a version; a field removed or changed in meaning gives the next one. **Version 2** adds `exports`, `coverage` and each case's `details`; nothing of version 1 was removed or changed, but a reader can now count on the three. Added later within version 2 (a reader must not count on them): `summary.snapshots.obsolete` and `removed`, `files[].obsoleteSnapshots`, `coverage.objects[].empty`. A failure sentence of a failed expectation now ends with its position in the test file. The TypeScript types are `TestResults` and the types around it (`src/results.ts`, Node-free).

## Coverage

For each object a test file names (several files on one object add up), what the steps of its cases ran (`ran` in the results), counted in three parts:

| Part | Counts | Covered when |
| --- | --- | --- |
| scripts | server script tasks that are not empty (an empty one is listed apart, `empty`, and not counted: nothing in it can run) | a case ran it, whatever its outcome (a script that failed ran) |
| assignments | a service's pre/post script, a BPD activity's pre/post assignment list (one per node and side) | as for scripts |
| flows | the flows of each exclusive gateway with at least one condition that a decision can take: a flow with a condition, and the default flow; not a non-default flow without a condition (an empty one counts as none: BAW throws when a gateway reaches it), nor then the default flow (the decision never gets to it) | a gateway decision took it |

A skipped case runs nothing; a case that cannot run (a name not found) has no steps. Each object lists what was not covered: `notRun` (kind and node) and `notTaken` (gateway and flow with its target). The summary line adds scripts and assignments together (`Coverage: 14/20 scripts, 9/15 gateway flows`); the report shows the three apart. Percentages round down, so that 99.6 % is never shown as 100 %.

`--coverage-all` also lists every other service and BPD of the exports the run opened (their own, not their toolkits'), at 0 %: those with something to count, client-side human services and external services left out (as scaffold). Inclusive gateways, nested calls and whole flows are not counted (v1 does not run them).

## The HTML report

`renderReport(results, options)` returns the page as text from the results document; it runs without Node (`scripts/check-browser-safe.mjs` bundles `src/report.ts` for the browser), so a GitHub Action or the browser extension can render it from a results file. `tw-mock test --report <file>` writes it after the run.

**One file, nothing loaded.** The page has no script: the policy is `default-src 'none'; script-src 'none'; style-src 'sha256-…'` with images and fonts only as `data:` (there are none), `connect-src`, `object-src`, `frame-src`, `worker-src`, `base-uri`, `form-action` all `'none'`, and `<meta name="referrer" content="no-referrer">`. Its one `<style>` is allowed by its hash (as twx-diff-report's page; the hash is computed in the package, no `node:crypto`). It links to no site and holds no `http(s)://` URL. The bars are width classes (`.w0` to `.w100`), as the policy allows no `style` attribute. This is stricter than twx-diff-report, which needs a script for its diagrams; a static page needs none, so the report is plain HTML: it works with scripts off and in a mail client's preview. Light and dark follow `prefers-color-scheme`; `@media print` prints on white, rows and cards kept whole. Every text from an export or a test file is escaped; none becomes markup or an attribute.

**Contents.** A header (the exports with app, acronym and snapshot or branch, the run's date in UTC and its duration, tw-mock's version, whether code is quoted); summary cards (passed, failed, errors: cases that cannot run and test files that could not be used, skipped, scripts covered, gateway flows covered); each test file with its problems and a table of its cases (status as a mark and a word, the case, its time, the failure sentences and the details); coverage per object (a bar, the counts, what never ran and the flows never taken); the empty scripts (script tasks with no script, not counted); the skip reasons with their cases; the warnings with their cases; a footer that says what a passing case means (what these scripts do with the test's inputs, not what a BAW server does).

**No code by default.** A report is made to be shared, and script code can hold the customer's business logic. So the line of a script that failed (`2 | missingHelper(weight);`) and the conditions a gateway tested (`tested: tw.local.total > 0 → true`, `adjust local so that this holds: <condition>`) are left out; the details that quote no code stay (`"Unpriced" is the default flow: adjust local so that no condition holds`). `--report-include-code` adds them, and the footer then says the report quotes code. This is twx-diff's rule for its markdown (`includeCode`, default off). The results file and `--json` never hold code, with or without the option: the code details reach `renderReport` only in memory (`detailsWithCode`), and `renderReport` shows them only with `includeCode`.

**No dump of `tw.local`.** A failure sentence holds the values it compares (`tw.local.total is 120, expected 125.`): those are the test's own values. The report shows nothing else of `tw.local` (no snapshot data, no logs).

## Strict ES5

BAW runs server scripts in Rhino. Which ES2015+ features its Rhino accepts depends on the BAW version; the export does not say. The check is therefore **strict ES5** (the safest default). The golden tests measured BAW 23.0.2 (`test/golden/rhinoSyntax.ts`; 8.6.6 not yet):

| Accepted by the Rhino of BAW 23.0.2 | Rejected |
| --- | --- |
| arrow functions, template literals, tagged templates, array destructuring, shorthand methods, `const` (assigning to it is silently ignored), a trailing comma in a call, Rhino's `for each`, E4X; and ES5 (trailing commas in literals, getters, reserved words as property names) | `let`, classes, object destructuring, default parameters, rest parameters, spread, for-of, shorthand properties, computed property names, `?.`, `??`, logical assignment, `**`, generators, async functions, the regular expression flags `y` and `u`, `0b` / `0o` literals, BigInt, catch without a binding, `new.target`, expression closures |

A finding for an accepted feature says so (`arrow functions are not ES5: accepted by the Rhino of BAW 23.0.2 (measured), but not portable to other BAW versions (strict ES5).`; `RHINO_ACCEPTS` in `es5.ts`); it is still a problem. **Later:** a `--baw <version>` profile for `check` that allows what that version's Rhino accepts, once more than one version is measured (8.6.6 next); not implemented.

`checkEs5(text, { kind })` parses with acorn (MIT, no dependencies):

1. At `ecmaVersion: 5`: it parses, nothing to report.
2. Else at the latest `ecmaVersion`, and every post-ES5 feature in the tree is a finding `{ line, column, feature, message }` (line and column from 1): `let-const`, `arrow-function`, `template-literal`, `tagged-template`, `class`, `destructuring`, `default-value`, `rest`, `spread`, `for-of`, `shorthand-property`, `shorthand-method`, `computed-property`, `optional-chaining`, `nullish-coalescing`, `logical-assignment`, `exponent`, `async-function`, `await`, `generator`, `regexp-flags`, `bigint`, `numeric-literal`, `new-target`, `dynamic-import`, `optional-catch-binding`, `import-meta`. Message: "arrow functions are not supported by BAW's Rhino engine (strict ES5)." When the tree shows none (e.g. a trailing comma in a call), one `es5-syntax` finding with the ES5 parser's message.
3. Neither parses: one `syntax-error` finding, named more precisely when the line shows why: `e4x` (an XML literal: Rhino accepts it, tw-mock cannot run it), `for-each` (Rhino's `for each`), `xml-character-reference` (the text holds `&#13;` or another character reference as text: twx-kit decodes them, so one left was escaped twice in the export, or the text was not read from one). Lines and columns are counted as acorn and V8 count them: a line ends at LF, CR LF, a lone CR, U+2028 or U+2029 (BAW's `&#xD;` line ends are read as CR LF).

Flow, activity, loop and completion conditions, the loop maximum and instance count, variable defaults and BPD assignment targets and values are parsed as **one expression** (trailing semicolons and comments allowed, nothing else); everything else as a program. A variable default that is not one expression is parsed as a program (statements whose last value is the default). BAW's generated `autoObject` default (`isGeneratedDefault`: the header, assignments of literals and new objects, `autoObject`) is not checked or linted at all, and not counted: it is not a person's script.

`app.check({ es5: true })` checks every server script task, service pre/post script, BPD assignment (each target and value), activity condition, loop setting, message event script, flow condition and variable default of the export's services and BPDs. Client-side scripts (client-side human services, client-side script tasks) run in the browser and are left out unless `includeClientSide`; the packed toolkits unless `includeToolkits`. A result counts scripts (an assignment list once): `checked`, `withProblems`, `problems`. A problem names scope (`app` or the toolkit's acronym), object, holder (node, flow or variable), kind and part (`[2] value`); `sourceLineOf(problem)` gives the line for a terminal, and JSON holds no script text.

### Lint

`lintScript(text, { kind })` finds mistakes that run without an error but do not do what the script means. Two rules (and a third that needs the object: `undeclared-local`, below). `twlist-on-native`: a TWList member (`listLength`, `insertIntoList`, `removeIndex`, `listToNativeArray`) used on a JavaScript array or object literal. `listLength` is then `undefined` (a loop `i < a.listLength` never runs); a method call fails. The message says what to write instead: `listLength is undefined on a JavaScript array (the loop never runs); use .length, or create the list with new tw.object.listOf.<Type>()`. An array given to a typed list is not a finding: BAW 23.0.2 makes it a list (golden test `bo-array-to-list-field`, and `tw.local.<list> = [ … ]`), as tw-mock does. The `types` option (`LintTypes`: the object's tw.local variables and business object fields; `app.check` passes them through `checkScripts`) gives the target's type: a tw.local variable, a field path under it, or a field of a variable last given `new tw.object.<Type>()` (toolkit and `listOf` forms too) or a typed path (`var b = tw.local.order`). A plain variable of the script and a field of a literal are JavaScript values: the finding stays. A target of unknown type (no types, an undeclared name, an unknown business object or field, a variable not given a typed value) keeps the finding with a softer message: `the value may be a JavaScript array here (type unknown); listLength is then undefined (the loop never runs); …`; so does `{}` given to a typed list (not measured). `epv-value`: an EPV value written out as `tw.epv.<epv>.<name>` (or `tw.epv.toolkit.<acronym>.<epv>.<name>`) used in arithmetic (`+`, `-`, `*`, `/`, `%`, `+=` …), a comparison, `!`, unary `+`/`-`, or as a condition (`if`, `?:`, loops, the left side of `&&`/`||`) without `Number()`, `String()` or the like: on BAW it is a `TWEpvVariable` object (measured, see "tw.epv"), so `+ 1` concatenates, `=== 7` and `== true` are false and it is always truthy. The message starts with "EPV values are objects on BAW; wrap with Number()/String():" and says what the use gives. A variable that holds the EPV (`var e = tw.epv.Limits; e.max + 1`) is not followed.

`undeclared-local` (`checkScripts` with the names each object declares, from `app.check`): a `tw.local.<name>` the object does not declare, in any script of it and in the input and output mappings of its calls and integration steps (`mappingOnly` entries: checked for this rule only, not counted as scripts). A finding, not a lint hint: on BAW 23.0.2 the script stops there (`UndeclaredVariableRuntimeException`, measured). Off for an object whose variables twx-kit does not read (`hasSignature`). `scaffold` leaves such a name out of `local:` (a comment instead) and keeps the cases that read it running, not skipped or commented out, so the test stops as BAW does.

The data flow is simple on purpose, so that a finding is almost never wrong: within one script, in the order of the text, the value a variable or a property path (`a`, `x.users`, `tw.local.users`) was last given before the use is `[]` or `{}` (a `var` declaration or an `=` assignment; the right side is read before the left side is set). Any other assignment to the path, or to a part of it (`x = …` for `x.users`), ends it. Branches, loops, functions, calls and computed members are not followed. It parses with the latest `ecmaVersion`, so a script that is not ES5 is linted too; one that does not parse gives nothing (the ES5 check reports it). The same mistake is caught at run time by a warning (see "Lists (TWList)").

**Found on the local exports** (counts only): over 13 exports, 8 lint findings in the app scripts (none more with the toolkits), all of them `listLength` in the test of a `for` loop; 30 empty script tasks.

### What `check` runs by default

`tw-mock check` runs **both checks** by default; `--es5` or `--lint` picks one (both flags: both). The first version (PR #55) required `--es5`, so that a later check could not change what a CI step does without the step saying so. With a second check that reasoning is reversed: someone who runs `tw-mock check` wants every check tw-mock has, and a CI step that wants a fixed set names it (`--es5`). Both checks count as problems (exit 1): a lint finding is a bug that BAW would not report either, and the rule is narrow enough that a finding is real. The JSON gives `checks` (the checks run) and each problem's `check` (`es5` or `lint`).

**Empty scripts.** A server script task with no script is listed (`empty`, with the object and the task) and printed as a note below the summary: `note: 1 empty script, nothing to check: service "Send Digest" > "Timer fired"`. It is not a problem and does not change the exit code; such a task is often a placeholder in Process Designer.

**Output.** A clean export is one line, `✓ App.twx: 11 scripts checked, no problems.`; with problems the layout stays (object > script > `line:column`, the line quoted) and the summary reads `3 problems in 2 of 11 scripts`. Several exports end with `Total: …` (or `✓ Total: 48 scripts checked, no problems.`).

**Found on the local exports** (counts only): the two samples are clean (3 and 14 scripts). Over the other local exports, the app scripts have syntax errors only (conditions with an operator and no right side, and defaults of two words that are not an expression); toolkit scripts also hold E4X XML literals. Before twx-kit decoded character references, client-side and toolkit scripts were also reported for the `&#xD;` BAW writes at line ends (`xml-character-reference`); with the decoding none is left, and the syntax error and E4X counts did not change.

## Command line

`dist/tw-mock.cjs` (bin `tw-mock`): one CommonJS file for Node 22+, with twx-kit, acorn, yaml, jszip and fast-xml-parser bundled (esbuild, as twx-diff's CLI), and `dist/THIRD_PARTY_NOTICES.txt` beside it (the bundled npm packages and their licence texts, made from esbuild's metafile by `scripts/notices.mjs`). Released as a GitHub Release asset and a Docker image, never to npm: [RELEASING.md](RELEASING.md).

| Command | What |
| --- | --- |
| `tw-mock check [twx...] [--es5] [--lint] [--include-client-side] [--include-toolkits] [--json]` | The strict ES5 and lint checks, both by default (see "What `check` runs by default"). Without a file: every `.twx` in the exports folder of `tw-mock.config.json`. Text: object > script (holder and kind) > `line:column`, message, feature, the line quoted; a summary per export ("4 problems in 2 of 48 scripts", or "✓ App.twx: 48 scripts checked, no problems.") and a total for several; the empty scripts as a note. `--json`: `{ version, checks, checked, withProblems, problems, empty, files: [{ file, checked, withProblems, problems: [...], empty: [...] }] }` on stdout, no script text. |
| `tw-mock extract [twx] [--out <dir>] [--force]` | Every script (client-side ones too, their kind in the name) to `<dir>/<service\|bpd>/<object>/<holder>.<kind>.js`, an assignment list as `target = value;` lines; `index.json` with each file's object, holder, ids, kind, language and client-side flag. Default `<dir>`: `.tw-mock/extract/<app>/` in the current folder. A folder that is not empty needs `--force` (files of the same name are overwritten, others stay). |
| `tw-mock init [dir] [--track-exports]` | `.gitignore`: created, or the missing lines appended (`local/`, `.tw-mock/`, `reports/`, `tw-mock-results*.json`, and `*.twx` under the comment "Exports can contain business data. Remove this line only in a private repository if CI needs the exports."); `--track-exports` leaves `*.twx` out and prints the same warning. `exports/` and `tests/` with a `.gitkeep` when missing or empty, `tw-mock.config.json` (`{ "exports": "exports", "tests": "tests" }`) when missing. Nothing else that exists is changed; each step is one line of output. |
| `tw-mock test [paths...] [--filter <text>] [--json] [--junit <file>] [--results <file> \| --no-results] [--update-snapshots] [--ci] [--verbose] [--report <file.html> [--report-include-code]] [--coverage-all]` | Runs the YAML test files (see "Scenarios", "The results file", "Coverage" and "The HTML report"). |
| `tw-mock scaffold [twx] [--out <dir>] [--service <name>...] [--process <name>...] [--include-toolkits] [--force] [--dry-run] [--no-header-date]` | A YAML test file per service and BPD that runs as written (see "Scaffolding"). Default `<dir>`: the `tests` folder of `tw-mock.config.json`. A file that exists is kept and listed; `--force` overwrites it; `--dry-run` writes nothing. The summary: files, cases, the cases written with `skip` and their reasons (`N cases skipped (reasons above)`), "needs a value" paths, the empty scripts (`N empty scripts: nothing to test …`), the objects left out and why, then `Next: tw-mock test (records a snapshot for each case without expect)`. |
| `--help`, `--version`, `<command> --help`, `help <command>` | The help of all commands, or of one. |

**The export by default.** `check`, `extract` and `scaffold` without a file read the exports folder of `tw-mock.config.json` (default `exports`): `check` every `.twx` there; `extract` and `scaffold` the one there, and with several they list them and ask for one (a usage error). Without `tw-mock.config.json`: `No export given and no tw-mock.config.json found. Run tw-mock init or pass a .twx file.` An empty folder: `No export given and none in exports/: …`.

**Usage errors** are one line and a pointer, never the whole help: `tw-mock: unknown option --bogus.` then `Run 'tw-mock scaffold --help' for the options.` (for an unknown command, `Run 'tw-mock --help' for the commands.`).

Exit codes (as twx-diff): **0** clean, **1** check found problems or a test case failed, **2** a usage or read error (one line on stderr, `tw-mock: …`, without the folders of the paths given).

**Writing files.** Every write stays inside the folder the user gave: names from the export become kebab-case file names (scaffold, see "Scaffolding") or safe path segments (extract, a toolkit's folder) (separators, `..`, control and reserved characters replaced, Windows device names prefixed, at most 80 characters), a name another object or holder already has gets its id added (`Log Step~ship_log-2`), each path is checked against the folder, folders are walked one by one and a symbolic link is refused before anything is made inside it, and no file is written through a symbolic link.

**Licences of the bundle.** yaml (ISC), acorn (MIT), jszip (MIT or GPL-3.0) and fast-xml-parser (MIT) are inside `dist/tw-mock.cjs`; none carries a `/*!` licence comment, so esbuild keeps no notice, as with twx-diff's CLI. Before the bin is distributed, it should get the same third-party notices file as lanescope-action (`scripts/notices.mjs` over the build's metafile).

## Scaffolding

`tw-mock scaffold` writes test files that run as written: `init → scaffold → test` passes without an edit (the first `test` records the snapshots), and the user then replaces values and adds expectations. It builds on two library functions.

### Static analysis (`analyzeScript`)

On acorn's tree at `ecmaVersion: 5`, the parser of the ES5 check (conditions, defaults and assignment parts as one expression):

| Finding | Rule |
| --- | --- |
| Paths | `tw.local.a.b`, `tw.epv.<epv>.<variable>`, `tw.epv.toolkit.<acronym>.<epv>.<variable>`, `tw.env.<name>`, `tw.env.toolkit.<acronym>.<name>`; for EPVs and environment variables the variable, not what is read of its value. A path ends at a list index (`rows[0].name` is `rows`, hint list) and at `.listLength` / `.length` (the list or the text). |
| Read or write | Each path once, by its **first use in the text** (branches and loops are not followed; evaluation order inside a statement: the right side of `=` before its left side is written). Written first: the left side of `=`, `listLength =`. Read first: anything else, also `++`, `--`, `+=` and `insertIntoList` / `removeIndex` (they write the path, `written: true`, but need it to exist). Setting a field (`a.b = …`) reads `a`. A read of a path the script wrote before (it or a part of it) is not recorded. |
| Dynamic | `tw.local[x]` (a computed name that is not a literal), `tw` or `tw.local` used as a value: `access: "dynamic"`, the path before the computed name. `tw.local["x"]` is `tw.local.x`. |
| Built | `new tw.object.<Type>()`, `new tw.object.listOf.<Type>()`. |
| Services | `tw.system.executeServiceByName("<literal>", …)`: the name, and what the script reads of its result (`var r = …; r.customer.name`, or `….customer` on the call). Another first argument: `dynamicServices`. Other service calls (`startProcessByName`, …): not mocked (a test file stubs `executeServiceByName` only). |
| Error codes | `tw.system.throwError("<literal>" or a number, …)`; another first argument: `dynamicErrorCodes`. |
| `tw.system` | Paths read (not called); `throwError` and service calls apart. |
| Not mocked | `Packages.*`, `java.*`, E4X (`XML`, `XMLList`), coach selection methods (`listAddSelected`, …), any other `tw.system` function (`addCoachValidationError`, `coachValidation.addValidationError`). |
| Hints | What a path's uses say about its type: arithmetic and comparisons with a number (number), string methods, `+ "text"`, comparisons with text (string), date methods (date), list methods and indexes (list), tests and `!` (boolean); and the literals it is compared with. |

A script that is not strict ES5 or does not parse gives no findings and a note (`not analysed: …; run tw-mock check --es5`).

`summarizeObject` puts the analyses of an object together (server scripts, service pre/post scripts, BPD assignment lists as `target = value;` lines, exclusive gateway conditions): declared inputs, outputs and private variables with their types; **needs a value**: a `tw.local` path read first by a script whose variable is not an input and has no default (also an output or private variable without a default), except a path a condition reads that a script on the shortest way to its gateway writes; outputs written; EPVs and environment variables used; services with what is read of their results; error codes; `tw.system` paths beyond `process.instanceId` and `process.name`; what is not mocked; the exclusive gateways with at least one condition, their flows, conditions, default and test order.

### What a file holds

- The file name: the object's name in kebab-case (`Test Process 1` → `test-process-1.tw.yaml`): letters folded to ASCII (`ı`, `ß`, `æ`, `ø`, `ł` by a table, the rest by Unicode decomposition: `Günlük Özet` → `gunluk-ozet`), camelCase split (`TestServiceFlow` → `test-service-flow`, `HTTPClient` → `http-client`: a lowercase letter or digit before an uppercase one, and the last of a run of uppercase letters before a lowercase one), lowercase, every run of other characters one `-`, at most 60 characters; a name another object of the same scope already has gets the last six characters of its id (`helper-000046`); nothing left (a name in another script) gives `object-<short id>`. The object's real name is inside the file. A file an earlier scaffold named after the object as it is (`Test Process 1.tw.yaml`, made safe as below) is not renamed: when only that file exists, scaffold treats it as the object's file (kept, or overwritten with `--force`), so a project scaffolded before is not doubled. The same for a file named as before camelCase was split (`testserviceflow.tw.yaml`).
- A header: the object, the export's file name, the date (`--no-header-date`: none), "Fill in values and expectations; the first `tw-mock test` records each case without `expect` as a snapshot.", "Replace placeholder values (0, "") with realistic ones: snapshots only catch changes on the paths these values take."
- `service:` / `process:` as `{ name, id }` (a rename is found and reported, see "Identity"); `twx:` in every file (relative to it). `--add-missing` puts `twx:` (with a comment) before `service:` / `process:` of a file that has none, when one export holds its object; the rest of the file stays as it is.
- `defaults`: `clock: 2026-01-01T09:00:00.000Z` (fixed, so snapshots of `new Date()` do not change); each EPV and environment variable used as a comment (`# uses tw.epv.ShippingRules.ratePerKg — value comes from the export; override here if needed`); `system` placeholders for the `tw.system` paths read; a stub per service called, `returns` holding what the scripts read of its result, its declared outputs as a comment when the export holds it; `local` with the inputs and every "needs a value" path, each with a comment (its role and type, or who reads it). An input with a default is a comment (the default applies).
- `cases`: in node order, per node its pre-assignment, script and post-assignment, each a case without `expect` (recorded as a snapshot by the first `tw-mock test`); an empty script task a comment instead (`# Timer fired: empty script, nothing to test`: nothing to run, so no case; counted in the summary, left out of the coverage, listed in the report); with `# reads:` / `# writes:` comments; a commented-out `throws` case per literal error code; for each conditional exclusive gateway a case per flow (below).

**Placeholders**, by declared type: String `""`, Integer `0`, Decimal `0.0`, Boolean `false`, Date the clock, NameValuePair `{ name: "", value: "" }`, a business object its fields (two levels; deeper ones `null`), a list `[]`, any other type `null`. A "needs a value" path without a declared type gets one by its hints (list `[]`, date the clock, number `0`, string `""`, boolean `false`, else `null`); `tw.local.order.total` makes `order: { total: … }`. A service result's unknown leaf is `""`.

**EPV and environment variable values are not copied.** The test reads them from the export when it runs, so a copy would only go stale; and they hold what differs per environment: server names, URLs, user names, at times credentials. A test file is committed and shared; the export is not (`tw-mock init` ignores `*.twx`). The comment names each one used so that a test can override it.

### Gateway cases

One case per flow of an exclusive gateway with at least one condition, named `<gateway> → <target>`, expecting `path: <target>` (the target's name; the flow's when another flow of the gateway shares the target; no case when no name tells it apart). Its steps: the pre-assignments, scripts and post-assignments of the nodes on the shortest way from a start event (of the same scope) to the gateway, then the gateway; what is on the way and not run (calls, tasks, other gateways) is a comment. No case for a non-default flow without a condition (BAW throws when the gateway reaches it), nor for the default flow when such a flow exists (the gateway never gets to its default). A gateway whose condition does not compile gets a comment and no cases.

### Every case is probed

Scaffolding runs each case once on the export (`runScenario`, with the file's defaults and a 500 ms limit): a probe. Its warnings are dropped from `app.warnings`. For each case, in order, until one passes (at most 150 probes):

1. the placeholders;
2. for a gateway case, values solved from the conditions: the flow's condition true, the ones tested before it false (all of them for the default flow); simple forms only: a variable tested (`true`/`false`, `1`/`0`, `"x"`/`""` by type), `!`, `&&`, `||`, comparisons with a literal (`> 100` gives `101`), `.length` and `.listLength`;
3. one variable at a time (the paths the case's scripts read, at most 12), over values from the literals it is compared with (`n`, `n ± 1`, `10 n`) and by type (`1, 10, 100, 1000, 10000, -1, 0`, `true, false`, `"x", ""`, a list of one item, `[]`).

The values found are minimised (each left out while the case still passes) and written in the case's `local` with a comment saying they were chosen and checked. The search is deterministic, so the same export gives the same files.

**Decisions** on cases no input makes pass:

- **A script that fails** on every input tried gets `skip:` with the reason and a comment: `uses <api>, not mocked in v1` when the error (or else the analysis) names what tw-mock does not mock, else `fails with every value scaffold tried: <the first error>; fill in local`. Not a snapshot of the error: a snapshot never records a script error (see "Snapshots"), so that neither the first run nor `--update-snapshots` can ever approve a crash. Not `expect: { error }` either: that would be a false green, a case counted as passed that tests nothing the user chose. A skip keeps the file running and the exit code 0, shows the reason on every run, and is counted apart. A comment gives the `expect: { error: … }` line for when that error is what the user means to test. The summary says `N cases skipped (reasons above)` and lists each with its reason.
- **A gateway flow** no inputs reach is written **commented out**, with "Adjust local so that <condition> holds, then uncomment this case." (or "so that no condition holds"). An active case expecting a path it does not take would fail the first run; expecting the path it does take would be wrong. When the flow is reached by the gateway alone but not with the scripts before it (they always set the variable), the case decides the gateway alone, with a comment.
- **An object with no case that runs** gets no file (a test file needs a case); the summary names it and says why.

**On the local exports** (counts only): over 13 exports, 53 files with 137 cases; the first `tw-mock test` passed every case that runs, none failed or could not run. 13 cases are skipped: their script fails on every input (9 use what tw-mock does not mock, such as coach selection methods and `tw.system.addCoachValidationError`; 4 other errors), 6 gateway flows are commented out (3 of them on gateways whose conditions do not compile), 9 paths need a value. Scaffolding takes up to about 0.35 s an export, toolkits loaded.

### Chain cases

After the cases above, a section `# chain cases: run several steps together so a change in one step shows up in the steps that read its output`: one case per **reader**, a step (a script, a pre/post assignment, a call) that some step writes for (see "Data flow"). A gateway is no chain reader: its cases already run the steps before it. A reader with several writers gets one chain: of the ways from a start event through a writer to the reader (`chainWay`: the shortest way to the writer, then the shortest way on), the one that passes most writers, then the shortest; the writers it misses are named in a comment ("also written by … on another way"). Its steps are the pre-assignments, scripts, post-assignments and gateways of the nodes on that way, and the reader; a call on the way that is not the reader is a comment (it is not run). Name: `chain: <writers on the way> → <reader>` (`(inputs)` after a call). No `expect`: the snapshot holds what the reader made of it.

Its snapshot compares the **shape** (see "Shape snapshots"): the comment says so ("compares the shape of the result (types, missing fields, nulls); write snapshot: values to compare exact values"). Its inputs are probed like a gateway case: placeholders first, then values solved from the conditions of the gateways on the way (each gateway must take the flow the way follows), then the search. A chain no inputs make run that way is written commented out with the reason. At most `--max-chains` (default 20) per object: the readers of the most paths first, then the longest chains, then node order; the summary counts the rest ("N chains not written; raise with --max-chains").

### `--add-missing`

Appends to a file that exists the cases scaffold would write that it lacks, and writes files for objects no file names. The file is matched to its object by the id in `service:`/`process:`, else the name. A case is there when a case of the file covers the same thing: a case of one step (that step), a gateway case (the gateway and its expected path), a case of several steps ending in a step (the chain of that reader), a `throws` case (the script and the code); or when a case of that name is there, also as a comment (`# - name: …`: the user kept it so). What is appended goes at the end of `cases:` (which must be the last key; `cases: []` is replaced), each under `# added by scaffold on <date>`, the chain section header once; what the added cases need that the file's `defaults` lack goes into each case. No line of the file is changed or moved; the result is read back before it is written. A case whose step no longer exists is never deleted: it is reported, with the step it has become when the id (written in the case, or in the scaffold note) is still in the export ("its id … is now "New Name": renamed? write script: New Name"), else with the closest names. `--dry-run` lists the same and writes nothing; the output is deterministic.

### Placeholder values

Scaffold writes, next to the snapshots, `__snapshots__/<name>.scaffold.yaml`: per case it wrote, a fingerprint (sha256) of its inputs (`local`, `epv`, `env`, `system`, `services`, `environment`, `clock`, `returns`, defaults merged) and the ids of its steps. `tw-mock test` counts a case whose inputs still give that fingerprint and hold a placeholder scaffold made up as **ran with placeholder values only** (summary line, results file `placeholders: true`, HTML report). The test file stays free of marks; deleting the note stops the count. The step ids help `--add-missing` name a rename.

## Data flow

`dataFlow(object)` lists the **steps** of a service or BPD (a server script, a pre- or post-assignment, the conditions of an exclusive gateway as one step, a call node) with the `tw.local` paths each reads and writes, as `analyzeScript` finds them, and the **links** writer → reader:

- **Paths**: the reader reads a path the writer writes, or a part of it, or a path that holds it (`tw.local.order` and `tw.local.order.total` are linked both ways).
- **Order**: the reader can run after the writer: later in the same node (pre-assignment, script or call, post-assignment, gateway), or in a node the flows lead to from the writer's node (breadth first; a loop leads back, each node visited once). A step is no reader of itself.
- **Calls**: a call node reads what its **input mappings** read (an expression, analysed as one; a literal or an unmapped input reads nothing) and writes the targets of its **output mappings**. Parameter names come from the callee's signature when the export or a packed toolkit holds it (an unmapped input then shows as `notMapped`), else from the counterpart (`tw.inputs.amount` → `amount`), else the parameter id.

Not followed: a path a later step on the way writes again before the reader (the link is kept: in some run the reader sees the writer's value); **dynamic access** (`tw.local[name]`, `tw.local` as a value), which marks the step `dynamic` and links nothing for it; a script's branches (analysis is by first use); what a callee does inside (v2: nested calls).

### The `call` step

`call: <node>` runs a call node's input mappings in the case's `tw`, as BAW passes them: an expression evaluated in the caller's context, a literal as its text (Process Designer's `""text""` without the doubled quotes), an unmapped input as `null`; an unsupported mapping is left out with a warning. The callee does **not** run. The inputs are recorded as a call of the node's name (`expect.calls`, and `calls:` in the snapshot: `calls: { Book Round: [ { amount: 108, mode: express, note: null } ] }`). `returns: { <output>: value }` on the case writes each value to its output mapping's target (`tw.local.bookingId = …`); without it the targets are left as they are; an output name the call does not map is a warning.

### Shape snapshots

`snapshot: shape | values` on a case says what its snapshot compares; the default is `shape` for a case whose name starts with `chain:` and `values` for any other. A chain runs the writer with the case's fixed input: a new value in the writer (`* 1.25` instead of `* 1.2`) is what the writer's own case is there to catch, and comparing the chain's values would only fail every chain on the way for the same change. What a chain is there for is what the readers cannot cope with: a value of another type, a field gone, a null.

A shape snapshot (`kind: shape` in the snapshot file) holds, instead of `tw.local`'s values, each path's type: `text`, `number`, `boolean`, `date`, `null`, `undefined`; an object as its fields; a list as the distinct shapes of its items, sorted (not its length; an empty list `[]` matches any items); the inputs of each call as the distinct shapes of its calls' inputs (not how many calls); a BPM error by its code; the gateway path as it is (another way through the gateways runs other steps: a change of structure, `path changed: ["Priced"] → ["Unpriced"]`; a shape snapshot from before v0.1.0 has no path and needs `--update-snapshots`). Shapes are taken from the values as they are (a date is a `date`, not its ISO text). Differences in words: `tw.local.total is now text (was a number).`, `tw.local.customer.name is now null (was text).`, `tw.local.customer.phone is missing (it was text).`, `Book Round received amount as text (was a number).`, `New Round Amount no longer receives input2 (it was a number).`, `Book Round is no longer called (it was).`

A stored snapshot of the other kind (a chain given `snapshot: values`, or a values snapshot from before this rule) fails the case with `snapshot kind changed (the stored one compares values, the case shape); run tw-mock test --update-snapshots --filter "<case>"`; `--update-snapshots` rewrites it.

**Service calls in values snapshots** are said in words too: `Book Round received amount 112.5 (was 108).`; `Rate (call 2 of 3) received v 5 (was 2).`; `Rate is called twice (was once).`; `Rate no longer receives w (it was 2).` The place (`calls of "Book Round"[0].amount`) is only shown with `--verbose` (`at …` under the sentence) and kept in `snapshotChangeAt`.

### Impact warnings

When a case fails or its snapshot changed (or was rewritten with `--update-snapshots`), `tw-mock test` names the other steps that read what it wrote. The paths: those a snapshot change names; those a failed `expect.local` names; for any other failure, every path its steps write. The readers: the data flow's links from a step the case ran to a step it did not run. For each, where it is tested: its own case (a case of that step alone, with file and line, or "no case"), and a case that runs the writer and then it ("runs with it in …"). One warning per path and writer: a head line, a line per reader, the advice:

```text
    impact: tw.local.total (written by Compute Total) is also read by:
      - Apply Discount (tests/data-flow-order.tw.yaml:74), runs with it in "chain: Compute Total → Apply Discount"
      - Has Total? (gateway, no case)
      Their cases run with their own fixed input; check them, or add a chain case.
```

A call reads "is passed to:" with `- Book Round (input 'amount', no case)` and "The call gets another value; …". The HTML report uses the same words (`impactBlocks`, Node-free in `impactText.ts`). The summary adds "Impact: N changed results are read by M other steps (see above)."; the results file holds `impact` per case and `summary.impact`; the HTML report an "Impact" section.

**On the local exports** (counts only): 14 exports, 57 files with 146 cases, of them 3 chain cases (none commented out, none over the limit); the first `tw-mock test --update-snapshots` passed every case that runs.

## Out of scope (explicit errors)

| What | Error |
| --- | --- |
| Client-side scripts (client-side human services) | `client-side scripts run in the browser; out of scope` (also their pre/post scripts). |
| Nested calls, integrations, coaches, UCAs, sub-processes as a node | `… is a call / an integration step / a coach …, not a script task`. |
| `Packages.*`, `java.*` (Java) | `TwMockNotMockedError`. |
| E4X (`XML`, `XMLList`, XML literals) | `TwMockNotMockedError`; a syntax error on an XML literal says E4X is not supported. |
| `tw.system` service calls | `TwMockNotMockedError` naming the option to stub them (a function in `system`). |
| Coach selection APIs on lists (`listAddSelected`, `listSelected`, `listAllSelectedIndices`, `listSelectedIndex`, `listSelectedIndices`, `listIsSelected`, `listClearAllSelected`, `listRemoveSelected`, `listAllSelected`) | `TwMockNotMockedError`: not mocked in v1. |
| Routing a `tw.system.throwError` to an error end event or an error boundary | v2 (running a service flow); v1 throws `TwMockBpmError`. |
| Inclusive, parallel, event-based and complex gateways | `only exclusive gateways are decided in v1`. |

## Seen in the sample exports

From every export under `local/fixtures/` (structure only): server scripts use `tw.local`, `tw.object`, `tw.system`, `tw.epv.<epv>.<variable>`, `tw.env.<name>` and `log.info` / `log.error`. Lists are made with `new tw.object.listOf.<Type>()` only. On `tw.local` lists, server scripts use `listLength` and `listAddSelected` (a coach selection method, out of scope in v1); `.push` and `.length` appear on other expressions (not a `tw.local` path), and `.push` on a `tw.local` list only in client-side scripts. `tw.system` paths in server scripts: `executeServiceByName` (stubbed by the test), `throwError` (mocked), `addCoachValidationError`; in client-side scripts `coachValidation.addValidationError`; in expressions (instance names, task subjects) `process.instanceId` and `process.name`. Environment type ids: `2093.0` to `2093.3`. Two exports have flow conditions that do not compile (an operator without a right side, as Process Designer leaves it) and empty conditions.

## Open run-time questions (verify on a BAW server)

Each was an assumption of tw-mock; the golden tests (`test/golden/`, synthetic probes run in a service flow with Debug) answer what one service script can measure. **Measured** gives the BAW version; **not measurable from a service script** needs a running process or a toolkit; **second round** ran the probes that may stop the script one per pass in a flow with an error boundary event, and gateway cases in flows of their own (`test/golden/ROUND2.md`).

1. **BPD gateway, several conditions hold** (tw-mock: the first in document order, with a warning): not measurable from a service script (a running BPD).
2. **BPD gateway, a non-default flow without a condition is reached** (tw-mock: an error): not measurable from a service script.
3. **A gateway with a single outgoing flow and no condition** (tw-mock: taken): measured, BAW 23.0.2 (service flow, `gw-q03-single`): taken. Process Designer makes the only flow of a gateway its default by itself, so a gateway without a default flow cannot be drawn; a condition typed on that flow stays and is not evaluated (`gw-default-with-condition`: `false`, taken anyway). tw-mock: the same (a default flow's condition is never evaluated).
4. **An empty condition** (tw-mock: counts as none, and a non-default flow without a condition throws): measured, BAW 23.0.2 (`gw-q04-empty`): an empty condition next to a default flow stops the gateway with `NullJavaScriptException`; BAW does not fall back to the default flow. tw-mock raises the same fatal error (`TwMockFatalError`, `NullJavaScriptException`) since v0.1.0.
5. **A condition's value** (tw-mock: JavaScript truthiness): measured, BAW 23.0.2: JavaScript truthiness. `false`, `0`, `''` and `null` take the default flow; `1` and `'false'` (a non-empty text) take the conditioned flow. As in tw-mock.
6. **A single (not list) variable without a default:** measured, BAW 23.0.2: `undefined` (String, Integer, Decimal, Boolean, Date, Map, a business object; private variables and the output). tw-mock now gives `undefined` in a service (was `null`).
7. **A list input the caller does not pass:** measured, BAW 23.0.2 (Debug, inputs not passed): `undefined`, as every input not passed and a list private variable. tw-mock now gives `undefined` in a service. An unmapped input of a nested call stays `null` (verified earlier; the `call` step).
8. **The order of default values** (tw-mock: inputs, outputs, private variables, each in declaration order; a name declared twice: the last default wins): measured, BAW 23.0.2: Process Designer takes no script default for a variable of a simple type, only a value (a script exists only as the `autoObject` default a business object's or a list's form writes), so a default cannot read another variable and the order cannot be seen from a script. A String with the empty text as default is `""`; without a default, `undefined`. "A name declared twice": not measurable (Process Designer allows one variable per name).
9. **Fields of `new tw.object.<BO>()`:** measured, BAW 23.0.2: `null`, list fields too (tw-mock: now `null`, was `undefined`). The default a Process Designer form writes creates every list field (an empty list), even one left empty. A field default (`propertyDefault`): not measured.
10. **Setting a property a business object does not declare:** measured, BAW 23.0.2: reading or writing one stops the script (`TeamWorksException: Property notAField in class GoldenItem is not declared`); try/catch does not catch it, an error boundary event does. tw-mock does the same since v0.1.0. A business object has no enumerable fields on BAW (for-in, `Object.keys`, `in`, `hasOwnProperty`: nothing); `JSON.stringify` leaves null fields out (`{}` for a new one) and writes the others in the order of a Java `HashMap` of the field names (`qty`, `name`, `tags` for GoldenItem); tw-mock does the same in a script (the capacity of the map, by the number of declared fields, is assumed) and shows every field, in declaration order, to its own code (snapshots, expectations).
11. **`list.length`:** measured, BAW 23.0.2: reading it gives the length, as `listLength` (as in tw-mock); writing `listLength` stops the script (`list-length-write`: `TeamWorksRuntimeException: The object is created as an array`), as in tw-mock since v0.1.0 (writing `.length` is not measured: lenient, with a warning). A list has no Array methods (`push`, `map`, `join` … are `undefined`; tw-mock: `TwMockNotMockedError`).
12. **`for … in` over a list:** measured, BAW 23.0.2: visits nothing, as in tw-mock since v0.1.0.
13. **List bounds:** measured, BAW 23.0.2: `insertIntoList` past the end or at −1 and `removeIndex` at `listLength`, past the end or at −1 throw (`java.lang.IndexOutOfBoundsException`; catchable), as in tw-mock; writing `list[0]`, `list[1]` on a new list works. Reading past the end or at −1 gives `null`; writing past the end fills the gap with `null`; a JavaScript array assigned to a list variable or a list field becomes a list: as in tw-mock since v0.1.0.
14. **`tw.object.Date`:** measured, BAW 23.0.2: a `TWDate` (`[object TWDate]`, not `instanceof Date`, `getTime()` a number); a JavaScript `Date` assigned to a Date variable becomes one. tw-mock keeps a JavaScript `Date` (an intentional mock difference) and gives it TWDate's `format`, `parse` and `formatDate` (`src/twdate.ts`: Java `SimpleDateFormat` letters in the process's time zone; beyond `format('yyyy')` assumed). A TWDate has `format`, `parse`, `formatDate` and `setUTCDate`, no `toISOString`, `toXMLString`, `addDays` or `clone`; tw-mock's keeps `toISOString` (JSON and its snapshots need it: a known difference).
15. **`tw.object.Map`:** measured, BAW 23.0.2: `get` of a missing key is `null`; keys keep their type (`get('1')` does not find `1`); `put`, `containsKey`, `size`, `remove`, `keyArray`, `valueArray` as in tw-mock; `isEmpty` exists; `keySet`, `values` and `clear` do not; `JSON.stringify` gives `{}`: as in tw-mock since v0.1.0.
16. **EPV defaults by type:** measured, BAW 23.0.2: `tw.epv.<epv>.<name>` is a `TWEpvVariable` object (`typeof` `"object"`), not the value: `String()` gives the stored text (`padded`, `7`, `1.25`, `true`, `""` without a default); `*` converts (`eDec * 2` is `2.5`) but `+` concatenates (`eInt + 1` is `"71"`); `eText == 'padded'` is true, `===` false; `eBool` is truthy, `eBool == true` false; `eNone == null` is false. The EPV editor trims a default when it is typed. tw-mock gives the same object since v0.1.0 (see "tw.epv").
17. **Environment types:** measured, BAW 23.0.2 (Debug in the Development environment): `tw.env.<name>` is a JavaScript string, the Development value (`dev-value`), else the default (`default-only`), else `""`; a name the app does not define is `undefined` (not fatal). tw-mock gives the same with `environment: 'development'`.
18. **Toolkit paths:** not measurable from a service script without a toolkit of one's own.
19. **`tw.system.process.instanceId`:** measured, BAW 23.0.2: `tw.system.process` is `undefined` in a service flow run with Debug, as in tw-mock since v0.1.0 (a test passes `system: { process: … }` to stand for a call from a process; scaffold writes it, with a note, for a script that reads it; a BPD keeps `instanceId` `"1"` and its name). `tw.system` has `executeServiceByName`, `currentProcessInstanceID` and `user`, no `throwError` or `step`.
20. **Service conditions without a `conditionOrder`:** measured, BAW 23.0.2 (`gw-q20-order`): the conditions are tested in the order of the gateway's condition table (drawn A then B, moved to B, A: only B is evaluated and taken; before the move only A), the first that holds wins and the later ones are not evaluated, as tw-mock does with `conditionOrder`. Read from an export of the golden app (BAW 23.0.2, v0.1.0 release prep): twx-kit gives the flow to Mark B `conditionOrder` 1 and the flow to Mark A 2, so `conditionOrder` is the table's row; tw-mock takes B and evaluates only B, as BAW. In the same export the condition `false` typed on the only flow of `gw-default-with-condition` is not in `TwxFlow.condition` (the default flow's condition is not there to evaluate). Process Designer always writes a table, so a flow without `conditionOrder` is not seen from it.
21. **Which ES2015+ features does the Rhino engine accept?** Measured, BAW 23.0.2: see "Strict ES5" (the table). 8.6.6 and later versions: not measured. The check stays strict ES5.

### Mocked in the v0.1.0 release prep

What the golden rounds measured on BAW 23.0.2 and tw-mock did not mock yet (the `todo` known differences) is mocked: the fatal errors (see "tw.local"), conversions on assignment, EPV values as `TWEpvVariable`, business objects without enumerable fields and their JSON, lists (for-in, bounds, gaps, arrays assigned), `Map.isEmpty` and its JSON, TWDate's methods, `tw.system.process` in a service flow, the empty gateway condition. What still differs is a known difference of category `rhino` or `mock`, each with its reason (README "Rhino vs V8"). The end-to-end engine (v2) should treat a fatal error as one that leaves the task along its error boundary event, with `tw.system.error` set.

Also measured on BAW 23.0.2 (the golden tests compare every probe; the differences that remain are in README "Rhino vs V8"): touching an undeclared `tw.local` name, for-in over `tw.local` and assigning a value of another type to a field or a list element stop the script (see "tw.local"); a String default keeps its spaces; strings are JavaScript strings (`===` to a literal) with Rhino's `equals`; Integer and Decimal variables are JavaScript numbers; `parseInt('08')` is `NaN`; no `Symbol`, `Promise`, `Map`, `Set`; `"use strict"` is ignored.
