# tw-mock design

tw-mock runs the server-side JavaScript of a BAW `.twx` export in Node with a mock `tw`. It reads the export with twx-kit (its raw model, see [twx-kit's design](../../twx-kit/docs/design.md): "Added for tw-mock", "Addressing scripts", "Spike: a runner on the raw model" and the run-time facts in "Next steps"). Where a behaviour was observed on a BAW server, tw-mock follows it; everything else is an assumption, listed under **Open run-time questions** at the end. That list is the input of the golden tests against a server.

This version (the runtime core) runs one thing at a time: a script task, the pre- or post-assignments of one node, or one gateway decision. A command line, YAML test files, an ES5 check, scaffolding, snapshots, nested calls and running a whole flow come later.

## API

```ts
loadTwx(source: string | Uint8Array | TwxFile, options?: { toolkits?: boolean; path?: string; timeout?: number }): Promise<TwMockApp>

TwMockApp
  .service(ref: TwMockRef): TwMockService
  .process(ref: TwMockRef): TwMockProcess
  .createTw(options?: AppTwOptions): Tw           // the export's types, EPVs and environment variables; tw.local as given
  .warnings: string[]                             // lookup, createTw and load warnings
  .twx: TwxFile; .registry                        // what twx-kit read; the business objects by name and id

TwMockService / TwMockProcess
  .createTw(options?: AppTwOptions): Tw           // + the declared variables and their defaults
  .script(node: TwMockRef): TwMockScript          // a server script task
  .preAssignment(node), .postAssignment(node)     // service: TwMockScript; BPD: TwMockAssignments
  .gateway(node: TwMockRef): TwMockGateway        // an exclusive gateway
  .model, .warnings, .name, .id

TwMockScript       .run(tw, { timeout? }): { logs, warnings }            .compile()
TwMockAssignments  .run(tw, { timeout? }): { logs, warnings, assignments: [{ target, value, result }] }   .compile()
TwMockGateway      .decide(tw, { timeout? }): GatewayDecision            .compile()

GatewayDecision = { id, name, targetId, targetName, isDefault, tested: FlowTest[], logs, warnings }

type TwMockRef = string | { name?: string; id?: string }
AppTwOptions = { local?, epv?, env?, system?, environment?, timeout? }

createTw(options?: { local?, epv?, env?, system?, timeout?, businessObjects? }): Tw    // without an export
runScript(tw, text, { name?, timeout? }): RunResult
evaluate(tw, expression, { name?, timeout? }): { value } & RunResult
twWarnings(tw): readonly string[]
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

## Values

### tw.local

`svc.createTw` and `process.createTw` declare the inputs, outputs and private variables, in that order (inputs in signature order).

1. A value the caller passes in `local` wins (copied; every JavaScript array, nested ones too, becomes a list).
2. Otherwise a variable's default applies: a JavaScript expression (verified), evaluated in the same way as a script (with `tw`), in declaration order. A default that yields an array gives a list.
3. Otherwise an **input** is `null` (as an unmapped input of a nested call: verified), a **list** output or private variable is `undefined` (observed: BAW does not create it), any other variable is `null` (assumed).

A name declared twice (an input and a private variable) is a warning; the defaults apply in declaration order, so the last one wins. A key of `local` that is not declared is a warning (it is still set).

### tw.epv

Every EPV of the export, linked to the object or not (the second spike: an EPV is used without a link): `tw.epv.<epv>.<variable>`. Every EPV of a packed toolkit: `tw.epv.toolkit.<toolkit acronym>.<epv>.<variable>` (observed path; that the segment is the acronym is assumed). An EPV default is literal text read by the variable's type (verified: not JavaScript):

| Type | Value |
| --- | --- |
| String | The text as written (spaces kept). |
| Integer, Decimal | A number; empty text is `null`; other text stays text with a warning. |
| Boolean | `true` / `false` (any case); empty text is `null`; other text stays text with a warning. |
| Any other type (Date, a business object, unknown) | The text, with a warning. |
| No default | `null`. |

`options.epv` is merged in (plain objects key by key).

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
| `new tw.object.<BO>()` | The fields of `TwxBusinessObject.fields` (the export's, then the toolkits'; the first of a name wins, a name in two different toolkits is a warning). A field with a default gets it, read as literal text by the field's type (assumed); every other field, list fields too, is `undefined` (unverified). |
| `new tw.object.listOf.<Type>()` | An empty list of a known type (a business object or a System Data type). The only list form in the sample exports. |
| `new tw.object.Date(…)` | A JavaScript `Date`. |
| `new tw.object.Map()` | `put`, `get` (`null` for a missing key), `containsKey`, `remove`, `size`, `keyArray`, `valueArray`. |
| `new tw.object.NameValuePair()` | `{ name, value }`, unless the export or a toolkit defines it. |
| Other System Data types (`String`, `Integer`, `Decimal`, `Boolean`, `Time`, `ANY`, `XMLElement`, `XMLDocument`, `XMLNodeList`, `Record`) | `TwMockNotMockedError`. |
| Any other name | `tw.object.X is not defined in this export or its toolkits` with the closest names. |

System Data names win over business objects of the same name (the System Data toolkit defines them as business objects).

### Lists (TWList)

Index access (`list[i]`, writing past the end lengthens the list), `listLength` (read and write), `insertIntoList(index, value)` (0 to listLength), `removeIndex(index)` (0 to listLength − 1; a bad index throws), `listToNativeArray()` (a copy). `.length` answers like `listLength` and warns once per `tw` (unverified on BAW); `for … in` visits the indexes (unverified). BAW's selection methods (`listAddSelected`, …), Array methods (`push`, `forEach`, …) and any other `list…` member throw `TwMockNotMockedError`. `JSON.stringify` writes a plain array.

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

Both: a gateway with one outgoing flow and no condition takes it (a merging gateway); an empty condition counts as none; a condition that throws is a `TwMockScriptError` naming the gateway and the flow. A condition is compiled only when its turn comes, not when the export is loaded or the decision starts: one that does not compile (seen in exports: an operator without a right side) fails then, with the gateway, the flow, the condition text and the syntax error; when an earlier condition holds (service flows), it is never looked at, as on BAW. Only exclusive gateways are decided in this version.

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

Each is what tw-mock assumes today; the golden tests decide.

1. **BPD gateway, several conditions hold:** the first in document order is taken (with a warning). What order does BAW use?
2. **BPD gateway, a non-default flow without a condition is reached:** an error, as observed for service flows.
3. **A gateway with a single outgoing flow and no condition:** the flow is taken.
4. **An empty condition:** counts as no condition.
5. **A condition's value:** JavaScript truthiness. Does BAW require a Boolean?
6. **A single (not list) variable without a default:** `null` (outputs and private variables; inputs not passed are `null` as unmapped inputs are). Could it be `undefined`, or an empty object for a business object type?
7. **A list input the caller does not pass:** `null` (as an unmapped input), not `undefined` like a list private variable.
8. **The order of default values:** inputs, outputs, private variables, each in declaration order. And a name declared twice: the last default wins.
9. **Fields of `new tw.object.<BO>()`:** `undefined` without a default, list fields too (not an empty list). A field default (`propertyDefault`, never set in a sample) is read as literal text by type, like an EPV's.
10. **Setting a property a business object does not declare:** allowed. Does BAW throw?
11. **`list.length`:** answers like `listLength` (with a warning). Does a BAW list have it?
12. **`for … in` over a list:** visits the indexes "0", "1", …
13. **List bounds:** reading past the end is `undefined`, writing past the end lengthens the list, `insertIntoList` / `removeIndex` outside the bounds throw.
14. **`tw.object.Date`:** a JavaScript `Date`; BAW's date methods (`format`, `parse`, …) are not mocked.
15. **`tw.object.Map`:** `get` of a missing key is `null`; keys of any type.
16. **EPV defaults by type:** String keeps spaces as written; Integer, Decimal and Boolean are parsed; empty text is `null`; other types (Date) stay text; an EPV variable without a default is `null`.
17. **Environment types:** `2093.0` development, `2093.1` test, `2093.2` staging, `2093.3` production. Without an environment, and for one without a value of its own, the default value (empty text when none).
18. **Toolkit paths:** `tw.env.toolkit.<x>.<name>` and `tw.epv.toolkit.<x>.<epv>.<variable>` with `<x>` the toolkit's acronym; a toolkit's EPV is not also reachable as `tw.epv.<epv>`.
19. **`tw.system.process.instanceId`:** a string.
20. **Service conditions without a `conditionOrder`** (no classic Switch item): tested after the ordered ones, in document order.
