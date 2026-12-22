# twx-kit design

Status: **extraction complete**. The archive infrastructure, the API (`openTwx`, `readObject`, `readAll`) and the readers of **BPDs, services, business objects, EPVs, environment variable sets and UCAs** are in twx-kit. Lanescope reads every `.twx` through them and only converts the raw model into its diagram model; it reads no object XML itself. The package is not published yet (see Build and publish).

## Status

**Moved** (git history kept), and used by Lanescope through the package name:

| From `packages/lanescope/` | To `packages/twx-kit/` | Import |
| --- | --- | --- |
| `src/input/zip.ts` | `src/zip.ts` | `twx-kit/zip` |
| `src/input/xmlGuard.ts` (the guard: `hasDoctype`, `assertNoDoctype`, `DoctypeError`) | `src/xmlGuard.ts` | `twx-kit/xml-guard` |
| `src/twx/xml.ts` (`XmlElement` is an alias of `TwxRawElement`) | `src/xml.ts` | `twx-kit/xml` |
| `src/model/plainText.ts` | `src/plainText.ts` | `twx-kit/text` |
| `src/twx/text.ts` | `src/text.ts` | `twx-kit/text` |
| `src/twx/twxReader.ts` (now produces `TwxArchive`) | `src/twxReader.ts` | `twx-kit/archive` |
| `src/twx/packageXml.ts` (now produces `TwxPackageInfo`, `TwxProject`, `TwxDependency`, `TwxObjectEntry`) | `src/packageXml.ts` | `twx-kit/package-xml` |
| `src/twx/resolver.ts` (raw: `TwxCallee` with `TwxParameter`s; Lanescope's display kinds and `CalleeInternals` stay in Lanescope) | `src/resolver.ts` | `twx-kit` |
| `src/twx/activities.ts` (raw: `TwxScript`, `TwxMapping`, `TwxParameter`, `TwxVariable`, `TwxLoop`; the join with a signature is `withNotMapped`) | `src/activities.ts` | `twx-kit/readers`, `twx-kit` |
| `test/syntheticTwx.ts` (with new `extended` services) | `src/testing/syntheticTwx.ts` | `twx-kit/testing` |
| `test/twx/resolver.test.ts` (the business object part stays in Lanescope's `test/twx/context.test.ts`) | `test/resolver.test.ts` | |

**Split** (the reading part is a new file in twx-kit; the Lanescope file keeps its path and history and becomes the converter):

| Lanescope file (kept) | Reading part in twx-kit (new) |
| --- | --- |
| `src/twx/serviceReader.ts`: `CalleeInternals` / `CalleeStep` shaping, flow order, `StepCondition`, `stepNode`, `nodeBounds`, the warning texts | `src/serviceReader.ts`: `TwxService`; `readNode` and `readFlow`, shared with the BPD reader |
| `src/twx/bpdReader.ts`: `FlowNodeKind` mapping (`ACTIVITY_TYPES`, `TASKS`, `SERVICE_TYPES`), performer from the lane, absolute bounds (`nodeSize`), lane bands, `withXmlIds`, default flows kept on gateways only, the warning texts (including those for twx-kit's issue codes `no-model`, `unreadable-model`, `no-process`, `doctype`) | `src/bpdReader.ts`: `TwxProcess` (BPMN2 walk with sub-processes, classic lanes and positions, sub-process diagram objects, loops, pre/post assignments, variables, correlators, EPV links) |
| `src/twx/context.ts`: business objects as `DataType`s | `src/objectReaders.ts`: `TwxBusinessObject` (and `TwxEpv`, `TwxEnvironmentVariableSet`, `TwxUca`, which Lanescope does not use) |
| `src/twx/diagram.ts`: `portLocation`, `withXmlIds`, raw values to bounds and ports | `src/visual.ts`: `nodeVisualInfo`, `linkVisualInfo`, classic `layoutData` |

New in Lanescope: `src/twx/context.ts` (`TwxConversion`: the opened export, warnings, callees as the viewer names them, services one level deep, business objects as data types) and `src/twx/convert.ts` (scripts, parameters, variables and call mappings to the diagram model). `twxImport.ts` opens the export with `openTwx` and converts the raw model into a `ProcessPackage`.

**Stayed in Lanescope:** the DOCTYPE messages that name Lanescope (`src/input/doctypeMessages.ts`), `dependencyLabel` (in `src/twx/twxImport.ts`), the warning texts (including the text for twx-kit's coach view and BPD issues), and everything about drawing (kinds, bounds, ports, lane bands, XML-safe ids). Lanescope did not use the new raw fields at first; it now converts loops (`TwxLoop`, see Loops) and UCAs (only the service a UCA runs, to name a generated service after it), and still does not use pre/post assignments, activity conditions, message definitions, EPVs or environment variables.

**Done in two steps** (services first, then BPDs and the other objects). A behaviour snapshot of Lanescope's reading pipeline (`npm run golden -- <label>`, output under `local/`) stayed identical across both, and reading the largest local export took as long as before.

## API

| Function | What it does |
| --- | --- |
| `openTwx(path \| bytes, { limits?, path?, keepRaw? })` (bytes only from `twx-kit/core`) | Reads the archive index at once: `package.xml`, every object (declared or present), the packed toolkits, archive issues. Returns a `TwxFile`. |
| `TwxFile.archive` | The index (`TwxArchive`), plain data. |
| `TwxFile.readObject(id)` | One object read into the raw model on first use, then cached (the same object every time): `TwxProcess` (BPDs and sub-process diagram objects), `TwxService`, `TwxBusinessObject`, `TwxEpv`, `TwxEnvironmentVariableSet`, `TwxUca`; every other kind (participants, coach views, managed assets, ...) and a file without the element of its kind is a `TwxUnknownObject`, with its element in `raw` only with `keepRaw` (decision 11). Undefined when the archive has none or it cannot be parsed (an issue). |
| `TwxFile.readObjectNow(id)` | The same, synchronously, for the objects read up front (BPDs, services, business objects). |
| `TwxFile.readAll()` | Every object of the archive, in index order, each read into its type. |
| `TwxFile.issues`, `readIssues` | Everything the readers reported (`TwxIssue`: code, message, object, element). |
| `TwxFile.toolkitPackages()` | `package.xml` of each packed toolkit, read once. |
| `TwxFile.toolkits()` | The packed toolkits (`TwxToolkit`: `entry`, `snapshotId`, `dependency`, `state`, `readIndex()`, `package()`, `open()`, `objectKey(id)`), listed without reading them. Empty for a toolkit. See Packed toolkits. |
| `TwxFile.locate(ref)` | Where a reference points (`TwxLocation`: `scope` "app" or "toolkit", `toolkit`, `id`, `key`, `kind`, `inArchive`, `name`); undefined when nothing holds it. |
| `TwxFile.toolkit` | The packed toolkit a file opened with `TwxToolkit.open()` is; undefined for the export. |
| `TwxFile.resolver` | `TwxResolver`: `callee(ref)` (classic signature in `seq` order), `typeName(ref)`, `objectName(id)`, `coachViewName(ref)` (async: app views, then packed toolkits). |
| `withNotMapped(mappings, signature)` | Joins a call's mappings with the callee's signature: one entry per parameter (its first mapping or `notMapped`), then the rest (decision 4). |
| `isLiteralMapping(mapping)` | Process Designer's literal form (`""text""` or `mappingMode` "literal"). |
| `parseRef`, `localRef`, `SYSTEM_DATA_TYPES` | References as written → object id and toolkit prefix; System Data type names. |
| `isGeneratedServiceName(id, name)` | True for a service name BAW generated from the id (inline user task services, undercover agent services); `TwxCallee.generated`. Their XML and `package.xml` hold no other name; a consumer names them after their owner (the calling activity, the UCA). |
| `twx-kit/archive`: `readTwxArchive`, `readTwxFile` | The archive layer under the API (`TwxArchiveContent`: index, objects read up front, lazy reads, `toolkitContent(entry)` → `TwxToolkitContent` with `index()` and `read()`). |
| `twx-kit/readers` | The object readers (`readBpd`, `readService`, `readBusinessObject`, `readEpv`, `readEnvironmentVariables`, `readUca`) and the element-level readers (script, mappings, parameters, variables, loop, activity condition, diagram data). |
| Issue codes | Archive: `unsafe-entry`, ... (see `twxReader.ts`); packed toolkits: `toolkit-unreadable` (on the export), `toolkit-nested` (on the toolkit). Objects: `unreadable-object`, `doctype`, `missing-id`, `unknown-child`, `model-mismatch`, `no-model`; BPDs also `unreadable-model`, `no-process` (and `doctype` for the embedded BPMN2 model). |
| `twx-kit/testing` | The synthetic export (`syntheticTwx`, `syntheticTwxBytes`, `syntheticTwxContent`, ids). Options add objects for a purpose; `characterReferences` adds a service flow whose script, condition and documentation write their CRs as `&#xD;` or `&#13;` (and whose script holds `&amp;#13;` as text), as BAW writes them; `scripting` adds what tw-mock runs and checks (a service flow and a BPD with scripts, pre/post assignments and gateways, a script and a condition that are not ES5, a business object, an EPV, environment variables, two services with one name; in Synthetic Kit, with `toolkits`, a business object, an EPV, an environment variable and a service whose script is not ES5); `scenarios` adds what tw-mock's YAML tests run (a service flow whose scripts throw a BPM error, call a service by name and read the time, and a gateway). `usability` adds a service flow with an empty script task and a script that reads `listLength` of a JavaScript array (for tw-mock's lint and empty-script handling). Without an option the export is unchanged. Plain runtime code over `jszip`; it is to be left out of `"files"` / `"exports"` when the package is published. |

## Packed toolkits

An export packs every toolkit it needs, its dependencies' dependencies included, at its top level as `toolkits/<snapshot id>.zip`, each a TWX of its own. In the local samples they are 95 to 99 % of the export's size. Verified on BAW 8.6.6 exports: the entry is named after the snapshot id (`2064.…`) of a `dependency` in `package.xml`; a reference to a toolkit's object is `<prefix>/<id>`, where the prefix is that `dependency@id` without `2069.`, and each toolkit's own `package.xml` declares the prefixes of its own references. A toolkit that the export depends on only through another toolkit is packed too, without a dependency in the export's `package.xml`. No toolkit packs toolkits of its own.

- **Lazy reading.** `openTwx` does not touch the toolkit entries: nothing of them is inflated. `toolkits()` lists them from the entry names and the export's dependencies (no read). A toolkit has three levels, each read once and cached: its bytes (the inner zip, inflated once and kept, shared by the levels and by `toolkitPackages()`), its index (`readIndex()`: `package.xml` and the object list, no object file inflated) and its content (`open()`: a `TwxFile` read like the export, with the BPD, service and business object files up front). `state` tells which (`closed`, `indexed`, `open`, `failed`).
- **One budget.** A toolkit is read under what the export left of its limits: the bytes inflated (a zip bomb inside a toolkit stops at the same total), the entry count (the export's entries plus every toolkit opened) and the size of one entry. The toolkit's declared total is checked against what is left before anything of it is inflated.
- **Failures stay local.** A toolkit that cannot be read (not a zip, over a limit, a corrupt entry) is one `toolkit-unreadable` issue of the export, reported once; `readIndex()` and `open()` then give undefined. The export and the other toolkits are read as before. Toolkits packed inside a toolkit are not read (`toolkit-nested` issue of that toolkit).
- **Resolution order** (`locate(ref)`, seen from the export or from an opened toolkit): a reference whose prefix is one of this file's dependencies looks in the toolkit packed for that dependency's snapshot, then in the other packed toolkits; never in this file's own objects. Any other reference (no prefix, an empty one, or a prefix this file does not declare) looks in this file's own objects (declared in its `package.xml` or present), then in the toolkits of its dependencies in `package.xml` order, then in the other packed toolkits in entry name order. A toolkit never resolves into the export's own objects. Only indexes are read; nothing is opened.
- **Identity.** The same object id can be in the export and in a toolkit, or in two toolkits (two snapshots of one toolkit). An object's identity is its `key`: the id for the export's objects (the key consumers already use), `<toolkit entry>#<id>` for a toolkit's. `TwxResolver.callee(ref)` of a file stays within that file.
- **Browser.** The toolkit code works on `Uint8Array` and the zip layer only (no `node:fs`, `node:path` or `Buffer`); only `readTwxFile` reads from disk. `twx-kit/core` is the Node-free entry: everything but `src/node.ts` (`readTwxFile`, and the `openTwx` that takes a path), which the package root and `twx-kit/archive` add. `scripts/check-browser-safe.mjs` bundles it for the browser in CI.

## Purpose

twx-kit reads a `.twx` export into a raw model that does not depend on any UI. It has two consumers:

| Consumer | Needs |
| --- | --- |
| Lanescope (read-only diagram viewer) | Names, kinds, lanes, positions, flows, conditions, scripts to show, call mappings, variables, business objects, coach controls, warnings. |
| tw-mock (planned test runner) | Everything a script needs to run in Node with a mock `tw`: script text and kind, pre- and post-assignments, flow conditions, variable types, list flags and defaults, inputs and outputs, nested call mappings, EPVs, environment variables, coach boundary events and bindings (to stub coaches), UCAs (to stub them). External systems are always mocked; coach UI is out of scope. |

## Principles

1. **No UI, no layout.** No `vscode`, `bpmn-js`, `bpmn-moddle`, `elkjs` or Lanescope import (ESLint enforces it for `packages/twx-kit/**`). Diagram data is optional plain data, relative as BAW writes it; computing absolute bounds, default sizes, ports and XML-safe ids is the consumer's job.
2. **Stable ids and names.** Every element keeps its id from the export and its name as written (trailing spaces included). tw-mock matches by name and falls back to the id.
3. **Raw values.** References stay references (`TwxRef`: raw text, object id, toolkit prefix). Scripts and conditions keep their exact text. Defaults, mapping values, timer settings and UCA schedules are strings as written. Resolution (type names, callee names) is done by helpers over the archive, not baked into the model.
4. **Discriminated unions** on `kind`, with an `unknown` member in every union that keeps the source element (`TwxRawElement`). New forms found in real exports are collected from these, not lost.
5. **Plain JSON.** No classes, Maps or functions in the model: it can be written to a file (a test snapshot, a tw-mock fixture) and read back unchanged. The type test checks a JSON round trip.
6. **One node union for BPDs and services.** A gateway, a script task or a nested call is the same thing in a BPD and in a service flow, and tw-mock runs both with the same engine. The JSDoc of `TwxNode` says which kinds occur where.

### Documentation: raw HTML

`documentation` and `description` are kept as the HTML fragment BAW stores (`HtmlFragment`), not converted to plain text.

- It loses nothing: the plain text can always be derived, the HTML cannot be recovered from the text.
- Conversion is a presentation choice. Lanescope converts it (the webview never renders HTML); tw-mock does not need it at all; another consumer might want to render it.
- A helper `htmlToPlainText` (today `packages/lanescope/src/model/plainText.ts`, pure and linear-time) moves to twx-kit with `docText`, so every consumer converts the same way.

### Scripts

`TwxScript` has no id of its own: the export gives scripts none. It belongs to the node or flow that holds it, and its `kind` says what it is for (`server`, `clientSide`, `preAssignment`, `postAssignment`, `flowCondition`, `activityCondition`, `messageEvent`, `loopCondition`, `completionCondition`). The text is kept exactly as parsed (entities and character references decoded, editor tabs and line ends kept: a CR BAW writes as `&#xD;` is a CR); Lanescope, twx-diff and `docText` normalise line ends.

### Addressing scripts

tw-mock finds a script by three keys: **object** (a BPD or service), **holder** (the node, or the flow for a condition) and **script kind**. Each key is a name with the id as fallback.

- **Object:** by `TwxObjectEntry.name`, else by object id ("1.…", "25.…").
- **Holder:** a node by its name inside the object, else by its id; a flow condition by the flow's name, by "source node name → target node name", else by the flow id.
- **Kind:** a holder has at most one script per kind (its script, pre-assignment, post-assignment, condition, loop condition, completion condition), so the kind needs no fallback.
- **Matching:** names are compared exactly as written (BAW allows trailing spaces and does not keep names unique). A name that matches more than one object or node is an error that lists the candidates' ids; the test must then give the id. A trimmed or case-insensitive match is only offered as a hint in the error, never used silently.
- **Renames:** a test stores both the name and the id it was written against. When the name no longer matches but the id does, the script runs and tw-mock warns "renamed from A to B". When the id no longer matches (the object was copied or imported again, as the synthetic export's `otherIds` variant shows) but the name does, the script runs and tw-mock warns about the changed id. When neither matches, it is an error.

### Mappings

The export writes an association only for a mapped parameter. A reader returns them as written (`mapped`, or `unsupported` for an unknown form, kept whole). `notMapped` entries are added by a helper that joins a call with the callee's signature, as Lanescope does today, so the raw reading of one object never depends on another. A literal keeps its quotes in `value` and its `mappingMode`; a helper derives "literal or expression". Two literal forms occur (verified against sample exports): Process Designer's literal mapping, `""text""` with `mappingMode` "literal" (the text without its inner quotes, not JavaScript), and a JavaScript string written as an expression, `"text"` with no `mappingMode`. Mapped values seen: a variable path, both literal forms, a number and a computed expression. An input with nothing mapped has no `dataInputAssociation` at all (verified: the helper turns it into `notMapped`, a runner passes `null`). Message events map data too: a catch event's `dataOutputAssociation` (UCA outputs into `tw.local`, `outputMappings`) and a throw event's `dataInputAssociation` (`tw.local` into the UCA service's inputs, `inputMappings`).

### Diagram data

BPD: the classic `pool > lane > flowObject` gives lanes, heights and node locations relative to the lane; `nodeVisualInfo` gives sizes (and x,y of attached boundary events). Lanes that only the BPMN2 `laneSet` has are added with `source: 'bpmn2'`. Services: `nodeVisualInfo` (absolute) and classic `item/layoutData` / `startPoint/layoutData`. Flow ports are kept as written (`"rightCenter"`). Sub-process diagrams (objects `25.<sub-process id>` with `parentBpdId`) give the sub-process node its own `lanes`, and the nodes inside their `laneId` and `classic` position.

### Loops

Calls, tasks, script tasks and sub-processes have an optional `loop` (`TwxLoop`). **Verified** on the second sample: BAW 8.6.6 does not write the BPMN 2.0 `standardLoopCharacteristics` / `multiInstanceLoopCharacteristics`; it writes `extensionElements/loopSettings` with an `xsi:type`:

| `loopSettings@xsi:type` | Attributes | `TwxLoop` |
| --- | --- | --- |
| `tStandardLoopSettings` | `loopCondition` (expression), `loopMaximum` (expression) | `standard`: `condition` (a `loopCondition` script), `maximum` |
| `tMultiInstanceLoopSettings` | `sequential` (true/false), `startQuantity` (expression: the number of instances), `miFlowCondition` (`All` or `Complex`), `loopCondition` (the condition of `Complex`, empty with `All`), `cancelRemainingInstances` (true/false) | `multiInstance`: `isSequential`, `instances`, `flowCondition`, `completionCondition` (a `completionCondition` script), `cancelRemainingInstances` |
| anything else, or the BPMN 2.0 loop elements | | `unknown` (kept whole) |

The classic `flowObject/component` holds the same settings in coded form, on every activity (with defaults when it does not loop). Values seen:

| Classic field | Values and meaning |
| --- | --- |
| `loopType` | `0` no loop, `1` standard loop, `2` multi-instance |
| `loopMaximum` | the standard loop's maximum expression; `1` otherwise |
| `loopCondition` | the standard loop's condition (only on a standard loop) |
| `MIOrdering` | `0` sequential, `1` parallel (also `1` on activities that do not loop) |
| `MIFlowCondition` | `0` All (wait for every instance), `1` Complex (conditional wait) |
| `MIComplexCondition` | the condition of a Complex flow condition (empty otherwise) |
| `cancelRemainingInstances` | `true` / `false` |
| `startQuantity` | the number of instances (`1` when not multi-instance) |

The reader takes the BPMN2 `loopSettings`; the classic fields are used only when BPMN2 has none (`MIFlowCondition` 0 / 1 become "All" / "Complex"), and a difference is a `model-mismatch` issue, as for pre- and post-assignments. They agreed on every activity of the local exports. The BPMN 2.0 fields of the first proposal (`testBefore`, `loopCardinality`, data input and output items, `behavior`) are gone from the model: BAW does not write them. **Unverified:** what the server does at run time, for example whether `loopMaximum` is evaluated once or before each run, and when a Complex condition is tested; a runner needs that, the export cannot show it.

### Reader rule: nothing is lost silently

Applied by the service and BPD readers (`src/serviceReader.ts`: `CONTAINER_CHILDREN`, `STEP_CHILDREN`, `STEP_EXTENSIONS`, `FLOW_CHILDREN`, `FLOW_EXTENSIONS`; `src/bpdReader.ts` adds `activityPerformer` as a child and `preAssignment`, `postAssignment` as extensions of BPD nodes). For each element it maps to a node or a flow, a reader handles every child element (and every child of its `extensionElements`) in one of three ways:

1. **Read** into the model.
2. **Skipped on purpose**, because it is listed in the table below with the reason.
3. Otherwise **reported**: a `TwxIssue` with code `unknown-child`, the `objectId`, the `elementId` of the node and the child's local name in `element`. Reading goes on.

A child of a process, a sub-process or a service container that is not a known node becomes a `TwxUnknownNode` (kept whole). A test runs the readers over every local export and lists the `unknown-child` issues, so new forms show up instead of disappearing. The issue codes and `element` make it possible to collect unknown forms across many exports.

Elements the readers know but do not read (Lanescope's former `NON_FLOW_ELEMENTS`, plus extension elements seen in 8.6.6 exports):

| Element | Decision |
| --- | --- |
| `documentation`, `ioSpecification`, `dataInput`, `dataOutput`, `laneSet`, `dataObject`, `dataInputAssociation`, `dataOutputAssociation` | Read (documentation, parameters, lanes, variables, mappings). |
| `inputSet`, `outputSet` | Skipped: they only group the `dataInput` / `dataOutput` elements that are read; nothing of their own. |
| `extensionElements/loopSettings` | Read into `loop`. |
| `standardLoopCharacteristics`, `multiInstanceLoopCharacteristics` | Read as an `unknown` loop (kept whole): BAW 8.6.6 does not write them. |
| `extensionElements` | Read child by child; children not listed here are reported. |
| `incoming`, `outgoing` | Skipped: they repeat `sourceRef` / `targetRef` of the flows. |
| `resourceRole` (process and `callActivity`) | Skipped: team and participant routing; participants are out of the first reader (decision 9). |
| `textAnnotation`, `association` | Skipped: diagram notes with no runtime meaning; Lanescope does not draw them yet (a viewer change may add them to the model later). |
| `auditing`, `monitoring` | Skipped: BPMN hooks with no meaning for the viewer or the runner; not seen in 8.6.6 exports. |
| `htmlHeaderTag` | Skipped: HTML head tags of a client-side human service page (coach UI, out of scope). |
| `endEvent/extensionElements/navigationInstructions` (client-side human services, with a `targetType` such as "Default") | Skipped: where the browser goes when the human service ends (coach UI navigation, out of scope). Reported as `unknown-child` before it was listed here. |
| BPD activity `extensionElements/preAssignment`, `postAssignment`; event `ucaMessageEventDefinition` | Read (`preAssignments`, `postAssignments`, `TwxMessageDefinition`). `ucaMessageEventDefinition/triggerTargetInSnapshotCtx` is skipped (see below). |
| `property`, `dataObjectReference`, `dataStoreReference`, `group` | **No longer skipped: reported** as `unknown-child` / unknown node. Not seen in 8.6.6 exports, and they could carry data a runner needs. |
| `saveExecutionContext` (end events), `sequenceFlowImplementation` (flows, with `@sboSyncEnabled`, `@fireValidation`), `mobileReady`, `exposedAs`, `exposedInApp`, `isEmbedded`, `isShadow` (`globalUserTask`) | Skipped: server, validation and exposure settings with no meaning for the diagram or a test run. |
| `activityPerformer` (with `teamFilterService`), `performer` (`callActivity`); `lane@partitionElementRef`, `lane@isSystemLane` | Skipped: team routing and lane participants (decision 9). |
| `userTaskSettings/activityWorkSchedule`, `activityDueDate/timeZone` | Skipped: work schedule and time zone of a task's due date; `dueDate@timeOfDay` is read. |
| Process `extensionElements`: `bpdExtension` (instance name, due date, tracking, work schedule), `caseExtension`, `isConvergedProcess` | Skipped: process settings for the server. The instance name is an expression a later runner may want; it is not needed to run scripts. |
| `sequenceFlow/extensionElements/happySequence` | Skipped: marks the "happy path"; every flow of the sample has it set, so its meaning for path simulation is unverified. |
| `activityExtension@transactionalBehavior` | Skipped: server transaction setting. `@conditional` and `conditionScript` are read (`TwxActivityCondition`). |
| Event `extensionElements/default` | Read as `defaultFlowId` (BPD events write their default flow here, not as an attribute). |
| Event `extensionElements/correlationParameterId` | Read into `TwxMessageDefinition.correlationParameterId`. |
| Classic BPD `flowObject/component` loop fields, `flowObject/assignment`, `component/EventAction`; classic service `item/processPrePosts` | Skipped when BPMN2 has the same: loop settings, BPD pre/post assignments and service pre/post scripts were verified equal in both models (see Loops, decision 8). Used only when BPMN2 lacks them; a difference is a `TwxIssue`. |
| Classic codes repeating BPMN2: `component/bpmnTaskType` + `implementationType`, `eventType`, `EventAction/actionType`, gateway `gatewayType` and `splitJoinType`, timer codes, `doCloseTask`, `repeatable`, `errorHandler`; classic mapping copies (`inputActivityParameterMapping`, `outputActivityParameterMapping`, `inputProcessParameterMapping`, `outputProcessParameterMapping`, `parameterMapping`) | Skipped: the BPMN2 model holds the same. A disagreement is a `TwxIssue`; BPMN2 wins. |
| `callActivity/extensionElements/deleteTaskOnCompletion` | Skipped: whether the server keeps a system task's task record; no meaning for the diagram or a test run. |
| `ucaMessageEventDefinition/triggerTargetInSnapshotCtx` | Skipped: snapshot routing of a message on the server. |
| `dependency@rank`, `@isManaged` | Skipped: meaning unverified; nothing reads them. |
| `processParameter` with `parameterType` 3 | Skipped: the error a service throws, declared by Process Designer for an error end event; the end event's `errorCode` holds the same. |
| External service `restBinding` (`bindingRef`, `bindingRefV2`, `swaggerRef`) and the REST server definition (`envVarTypeId` 2106.11) | Skipped: external systems are always mocked. The `envVar` itself is read like any environment variable. |
| Coach `configData` other than `@label` (e.g. a button's `eventON_CLICK` script), coach view handlers | Skipped: coach UI is out of scope. |
| `META-INF/MANIFEST.MF`, `META-INF/metadata.xml`, `jsonData` copies, `fireValidation` (JSON copy only) | Skipped: no version or flow information; copies of the XML models. |
| Service process `extensionElements` (`isAjaxExposed`, `isInvokedAsynchronously`, `isSecured`, `isTransactionalFlow`, `sboSyncEnabled`), `startEvent@isInterrupting`, `@parallelMultiple`, `sequenceFlow/extensionElements/endStateId`, `ioSpecification` `inputSet/dataInputRefs`, `outputSet/dataOutputRefs` | Skipped: exposure and server settings, or references to inputs and outputs that are read. |
| `twClass/definition/validator` | Skipped: the schema restriction of a simple type; not needed to build an object. |
| Classic service model (`item`, `link`, `TWComponent`, `jsonData`) | Skipped except `item/layoutData`, `startPoint/layoutData` (positions) and `item/processPrePosts` (pre/post scripts): the rest repeats the BPMN2 model. |

## a. What moves to twx-kit and what stays in Lanescope

Paths are relative to `packages/lanescope/`. "Split" means the reading part moves and the conversion to the Lanescope model stays.

| File | Decision | Notes |
| --- | --- | --- |
| `src/twx/twxReader.ts` | Move | Archive reading, `TwxLimits`, `DEFAULT_TWX_LIMITS`, `TwxReadError`, lazy object and toolkit reads. Produces `TwxArchive` and object XML on demand. |
| `src/input/zip.ts` | Move | `openZip`, `inflate`, budgets, CRC check, entry name checks. Exported under a subpath (e.g. `twx-kit/zip`) because Lanescope's Bob reader uses it too. |
| `src/input/xmlGuard.ts` | Split | `hasDoctype`, `assertNoDoctype`, `DoctypeError` move (the Bob BPMN and XSD readers import them from twx-kit). The user-facing messages (`doctypeOpenErrorMessage`, `doctypeSkippedWarning`, which name Lanescope) stay. |
| `src/twx/xml.ts` | Move | The ordered element tree over fast-xml-parser. `XmlElement` and `TwxRawElement` are the same shape. |
| `src/twx/text.ts` | Move | `docText`, with `src/model/plainText.ts` (`htmlToPlainText`) as a helper; Lanescope imports it for Bob documentation too. |
| `src/twx/packageXml.ts` | Move | Produces `TwxPackageInfo`. `dependencyLabel` stays in Lanescope (display text). |
| `src/twx/resolver.ts` | Move | Reference parsing (`localRef` → `TwxRef`), `SYSTEM_DATA_TYPES`, type names, callee signatures, coach view names (app objects and packed toolkits), object cache. `readServiceInternals` leaves it (Lanescope). |
| `src/twx/activities.ts` | Move | Script, mapping (as written), parameter, variable readers. The join with the signature (`notMapped`) becomes a helper. |
| `src/twx/bpdReader.ts` | Split | Moves: BPMN2 walk, node kinds, timers, user task settings, variables (BPMN2 + classic), classic lanes and locations, sub-process diagram objects. Stays: `FlowNodeKind` mapping (`ACTIVITY_TYPES`, `TASKS`, `SERVICE_TYPES`), performer from lane, `placeNodes` (absolute bounds, `nodeSize`), `setLaneBounds`, `withXmlIds`, default-flow filtering to gateways, warning texts. |
| `src/twx/serviceReader.ts` | Split | Moves: service object detection (processType 10/12), steps, calls, integration steps, external service operations, boundary events, coach controls, classic positions. Stays: `CalleeInternals` / `CalleeStep` shaping, flow order, `StepCondition`, `stepNode`, `nodeBounds`, `withXmlIds`. |
| `src/twx/diagram.ts` | Split | `nodeVisualInfo` and link reading move (raw values). `portLocation`, `withXmlIds` stay. |
| `src/twx/calleeDiagrams.ts` | Stay | Lanescope's lazy diagram source, built on twx-kit's lazy object reads. |
| `src/twx/twxImport.ts` | Stay | Becomes the converter: raw model → `ProcessPackage`. |
| `src/model/*` (`model.ts`, `ids.ts`, `subProcess.ts`, `callGraph.ts`, `labels.ts`) | Stay | The diagram model. `plainText.ts` moves (see `text.ts`). |
| `src/bpmn/` (layout, BPMN output), `src/views/`, `src/validate/`, `src/diff/`, `src/trace/`, `src/search/`, `src/xsd/`, `webview/` | Stay | |
| `src/input/bpmnInput.ts` | **Stay** (recommended) | Bob output is Lanescope's own input format, not TWX; tw-mock never reads it. It keeps using the zip helpers and the DOCTYPE guard, imported from twx-kit. Moving it would make twx-kit a "BAW and Bob" kit with a second format to keep stable for no consumer. |

Tests move with their code: the reader parts of `test/twx/*.test.ts` and `test/syntheticTwx.ts` (which becomes twx-kit's synthetic export; Lanescope's tests import it from twx-kit). Lanescope keeps the tests of the conversion, layout and views.

## b. Coverage: every field Lanescope fills from a TWX

"Helper" means a twx-kit function over the raw model (moved from today's code); "Lanescope" means the conversion that stays there. Constant fields (`format: 'twx'`, `bpmnFile: ''`, `xsdFiles: []`, `exporter: 'IBM BAW'`, `source.kind: 'bpd'`) need no source.

### Package

| Lanescope field | Raw model |
| --- | --- |
| `PackageSource.path` | `TwxArchive.path` |
| `PackageSource.exporterVersion` | `package.format.buildVersion` + `fixPack` |
| `TwxSource.app` | `package.project.name` |
| `TwxSource.snapshot` | `package.snapshot.name` |
| `TwxSource.toolkits` | `package.dependencies[]` (`project.name`, `shortName`, `id`, `prefix`, `snapshot.name`) → label in Lanescope |
| `TwxSource.packedToolkits` | `packedToolkits.length` |
| `ProcessPackage.processes` | `TwxProcess` objects (those with a BPMN2 model) |
| `ProcessPackage.dataTypes` | `TwxBusinessObject` objects |
| `DataType.name`, `documentation` | `TwxBusinessObject.name`, `documentation` |
| `DataField.name`, `required`, `list` | `TwxField.name`, `required`, `isList` |
| `DataField.type` | `TwxField.type` → type name (helper), else `type.id` |
| `DataType.namespace` | Not filled from a TWX today (Bob only). |
| `ProcessPackage.warnings` | `TwxArchive.issues` and reader issues (`TwxIssue.message`), plus Lanescope's own |
| DOCTYPE rejections (by name and path) | Issue code `doctype` with `objectId`; names from `TwxObjectEntry.name` |
| `CalleeDiagramSource.list()` → `ServiceEntry.id`, `name`, `kind` | `TwxArchive.objects` (kind `service`) + `TwxService.serviceType` / `processType` |
| `name()`, `key()`, `openability()`, `read()` | `TwxObjectEntry.name`, `TwxRef.id`, `TwxService.serviceType` and `hasModel`, `TwxService` |

### Process (BPD) and service diagrams

| Lanescope field | Raw model |
| --- | --- |
| `Process.id`, `name` | `TwxProcess.id`, `name` / `TwxService.id`, `name` |
| `Process.originalId`, every `originalId` | Lanescope (`withXmlIds` over the raw ids) |
| `Process.documentation` | `documentation`, else `description` → `docText` (helper) |
| `Process.lanes` | `TwxProcess.lanes.lanes` (services: none) |
| `Process.variables` | `variables` (`TwxVariable`) |
| `Process.inputs`, `outputs` | `inputs`, `outputs` (`TwxParameter`) |
| `Process.source.kind`, `processType` | `kind` / `TwxService.serviceType`, `processType` |
| `Process.subProcess` | Lanescope (derived when a sub-process is opened) |
| `ProcessVariable.name`, `isCollection`, `defaultValue`, `tracked` | `TwxVariable.name`, `isList`, `defaultValue` (when `hasDefault`), `tracked` |
| `ProcessVariable.typeRef`, `typeName`; `DataParameter.typeRef`, `typeName` | `type.raw`; type name of `type` (helper, with `SYSTEM_DATA_TYPES`) |
| `DataParameter.id`, `name`, `isCollection` | `TwxParameter.id`, `name`, `isList` |
| `Lane.id`, `name`, `nodeIds` | `TwxLane.id`, `name`, `nodeIds` |
| `Lane.bounds` | Lanescope: stacked `TwxLane.height` × `poolWidth` (only when every lane has a height) |
| `FlowNode.id`, `name`, `documentation`, `parentId`, `laneId` | `TwxNode.id`, `name`, `documentation` (→ `docText`), `parentId`, `laneId` |
| `FlowNode.kind`, `originalType` | Lanescope from `kind`, `element`, `position`, `gatewayType`, `activityType`, `triggeredByEvent` |
| `FlowNode.serviceType` | Lanescope: call with `activityType` ServiceTask/SystemTask whose callee has processType 12 |
| `FlowNode.performer` | Lanescope: `userTask.assignmentType === 'Lane'` → the lane's name |
| `FlowNode.triggeredByEvent`, `lanes` | `TwxSubProcessNode.triggeredByEvent`, `lanes` |
| `FlowNode.bounds` | Lanescope: BPD `diagram.classic` (`inLane` + lane tops, `attached` + `visual` x,y) and `diagram.visual` size, else `nodeSize`; services `visual`, else `classic.absolute` / `TwxService.startPoint` |
| `FlowNode.script`, `CalleeStep.script` | `TwxScriptNode.script` (`language`, `text`; Lanescope normalises line ends) |
| `FlowNode.calledElement.id`, `CalleeStep.calledId` | `TwxCallNode.calledElement.id` |
| `calledElement.name`, `kind` (", generated"), `calledName`, `calledKind` | Callee object name and `serviceType` / BPD (helper; generated: `isGeneratedServiceName`, the name then derived from the owner by Lanescope) |
| `calledElement.internals` | Lanescope (`CalleeInternals` from the callee's `TwxService`) |
| `FlowNode.inputs`, `outputs` (call) | Callee `TwxProcess` / `TwxService` `inputs`, `outputs` (classic signature, `seq` order) |
| `inputMappings`, `outputMappings` (`DataMapping`) | `TwxCallNode.mappings` / `TwxIntegrationNode.mappings` joined with the signature (helper: adds `notMapped`); `literal` from `mappingMode` or the `""…""` form; parameter name from the signature, else `counterpart` |
| `FlowNode.userTask` | `TwxCallNode.userTask` (`assignmentType`, `priority`, `dueDate` shown as "value unit" when its type is TimeCalculation, `subject`) |
| `FlowNode.timer` | `TwxTimerDefinition` (`relativeTime`, `relativeTimeResolution`; Lanescope shows only dateType Now / AfterStart) + `TwxEventNode.interrupting`, `parallelMultiple` |
| `FlowNode.restOperation`, `CalleeStep.restOperation` | `TwxIntegrationNode.externalService` (name: helper), `operationRef` → `TwxService.operations[].name` |
| REST step `inputs`, `outputs` | `TwxOperation.inputs`, `outputs` |
| `FlowNode.coach`, `CoachSummary`, `CalleeInternals.coaches` | `TwxCoachNode.id`, `name`, `controls` |
| `CoachControl.id`, `label`, `viewRef`, `binding` | `TwxCoachControl.id`, `label`, `view.raw`, `binding` |
| `CoachControl.type` | Name of `view` from `TwxArchive.objects` or `packedToolkits[].package.objects` (kind `coachView`) |
| `FlowNode.eventType`, `CalleeStep.eventType` | `TwxEventDefinition` kind (`stayOnPage`, `postponeTask`, `error` + `errorCode`) |
| `FlowNode.attachedToId` | `TwxEventNode.attachedToId` |
| `FlowNode.errorEvent`, `ErrorBoundary` (`catchAll`, `errorCode`, `to`) | `TwxErrorDefinition` + the boundary's outgoing flow |
| `FlowNode.loop` (`ActivityLoop`) | `TwxLoop` of BPD calls, tasks, script tasks and sub-processes (Lanescope `toLoop`: `standard` maximum and condition; `multiInstance` `isSequential`, `instances`, `flowCondition`, `completionCondition`, `cancelRemainingInstances`; `unknown` keeps only `raw` xsi:type, else element name; blank expressions dropped, condition line ends normalised). Service steps: none |
| `CalleeStep.kind` | Lanescope from `TwxNode.kind` (`integration` → rest, `coach`, `event` with stay/postpone, ...) |
| `CalleeStep.conditions` (`StepCondition`) | Outgoing `TwxFlow`s of the gateway: target name, `condition.text`, `isDefault` |
| `Flow.id`, `name`, `sourceId`, `targetId` | `TwxFlow.id`, `name`, `sourceId`, `targetId` |
| `Flow.condition` | `TwxFlow.condition.text` (BPD: Lanescope trims it, as today; services: as written) |
| `Flow.isDefault` | `TwxFlow.isDefault`, kept only when the source is a gateway (Lanescope) |
| `Flow.sourcePort`, `targetPort` | `TwxFlow.visual` → `portLocation` (Lanescope) |

**Fields without a source in the raw model: none.** `DataType.namespace` is not filled from a TWX today either.

## c. Added for tw-mock

Not read by Lanescope today (or read only in part). Element names are local names; paths are inside the object file.

| Raw model | Where it is in the export | Today |
| --- | --- | --- |
| `TwxScriptNode` / `TwxEventNode` / `TwxCallNode` `preAssignment`, `postAssignment` | Service BPMN2: `<step>/extensionElements/preAssignmentScript`, `postAssignmentScript` (seen on `scriptTask` and `endEvent`, `@nil` when empty). Classic: `process/item/processPrePosts` (`location`, `script`). | Not read |
| `TwxScript.kind = 'flowCondition'`, `language` | `sequenceFlow/conditionExpression` and its `@type` | Text read (trimmed in BPDs); `@type` not read |
| `TwxScript.kind = 'activityCondition'` | BPD `callActivity`, `scriptTask`, `subProcess` `/extensionElements/activityExtension/conditionScript` | Not read |
| `TwxScript.kind = 'clientSide'` vs `'server'` | From the service: script tasks of processType 10 run in the browser | Not distinguished |
| `TwxVariable.hasDefault`, `defaultValue`, `transient` (services) | Classic `process/processVariable` (`hasDefault`, `defaultValue`, `isTransient`); BPMN2 `dataObject/extensionElements/defaultValue@useDefault` | BPMN2 default read; classic not read |
| `TwxParameter.hasDefault`, `defaultValue`, `seq` | Classic `process/processParameter` (`hasDefault`, `defaultValue`, `seq`), `bpd/bpdParameter` | `seq` used for order only |
| `TwxField.defaultValue`, `hidden`, `documentation` | `twClass/definition/property/propertyDefault`, `propertyHidden`, `description`. List fields: `arrayProperty` true (verified). **Unverified:** `propertyDefault` exists but is null on every field of every sample export; whether BAW 8.6.6 can set it is not known. | Not read |
| `TwxEpv` | `objects/21.*`: `epv/EPV_VAR` (`epvVarId`, `varName`, `variableTypeRef`, `defaultValue`, `seq`) | Not read |
| `TwxProcess.epvs`, `TwxService.epvs` | BPD `ioSpecification/extensionElements/epvProcessLinks/epvProcessLinkRef@epvId`; service `process/EPV_PROCESS_LINK/epvId` | Not read |
| `TwxEnvironmentVariableSet` | `objects/62.*`: `environmentVariableSet/envVar@name` (`envVarId`, `defaultValue`, `envVarTypeId`, `description`) | Not read |
| `TwxUca` | `objects/4.*`: `underCoverAgent` (`processRef`, `isEnabled`, `schedType`, `freqType`, `minuteList`, `hourList`, `dayList`, `monthList`, `schedEventName`, `ucaEventTypeRef`, `implementationType`, `queue`) | Not read |
| `TwxMessageDefinition` | BPD events: `ucaMessageEventDefinition` (`attachedUCA`, `bpdEventId`, `consumeMessage`, `durableSubscription`, `script`) | Not read (the event is drawn, its definition is not) |
| `TwxCoachNode.boundaryEvents`, `TwxFlow.coachEvent` | Client-side human service: `sequenceFlow/extensionElements/coachEventBinding@id` and `coachEventPath` | Not read |
| `TwxCoachNode.validationStayOnPagePaths` | `formTask/extensionElements/validationStayOnPagePaths` | Not read |
| Coach declared data | Control `binding` (read today) and the human service's `globalUserTask/ioSpecification/dataOutput` (read as outputs) | Read |
| `TwxEventNode.outputMappings` | `dataOutputAssociation` of an error boundary or a message catch event | Not read |
| `TwxEventNode.inputMappings` | `dataInputAssociation` of a message throw event (to the inputs of the UCA's service) | Not read |
| `TwxUca.trigger` (`message` / `scheduled`) | `underCoverAgent/schedType` (2 / 1), `ucaEventTypeRef`, `schedEventName`, `freqType`, minute/hour/day/month lists | Not read |
| `TwxEventNode.endStateId` | Service `endEvent/extensionElements/endStateId` | Not read |
| `TwxMappedValue.mappingMode`, `counterpart` | `dataInputAssociation` / `dataOutputAssociation` `assignment/extensionElements/mappingMode`, `assignment/to` / `from` | Used, not kept |
| `TwxUnsupportedMapping.raw`, `TwxUnknownNode.raw`, `TwxEventDefinition` `unknown` | The source element | Dropped with a warning |
| `TwxPrePost.preAssignments` / `postAssignments` (`TwxAssignment`: `target`, `value`) | BPD activity `extensionElements/preAssignment` / `postAssignment`, each with `from` (the target) and `to` (the value); classic `flowObject/assignment` (`assignTime` 1 pre, 2 post) | Not read |
| `TwxActivityCondition` (`enabled`, `script`) | `activityExtension@conditional`, `conditionScript` | Not read |
| `TwxMappedValue.valueType` | `assignment/to@evaluatesToTypeRef` (message event output mappings) | Not read |
| `TwxMessageDefinition.correlationParameterId` | Event `extensionElements/correlationParameterId` | Not read |
| `TwxEnvironmentVariable.environmentValues` | `envVar/envVarDefault` (`envTypeId`, `value`) | Not read |
| `TwxLoop` on calls, tasks, script tasks, sub-processes | `extensionElements/loopSettings` (see Loops) | Read for BPD activities (`FlowNode.loop`: marker, details, search, comparison); not for service steps |
| `TwxFlow.conditionOrder` | Service flows: classic `item` (Switch) `TWComponent/SwitchCondition/seq`; the BPMN2 `outgoing` list has the default first, then the same order | Not read |
| `TwxParameter.correlator` | BPD `pool/inputParameter/isProcessInstanceCorrelator` | Not read |
| `TwxGatewayNode` `complex`, `eventGatewayType`, `instantiate` | `complexGateway`; `eventBasedGateway@eventGatewayType`, `@instantiate` | Read as kind only |
| `TwxService.isShadow`, `TwxBusinessObject.isShadow`, `TwxServiceType` `heritageHumanService` (processType 3) | `globalUserTask/extensionElements/isShadow`, `twClass/isShadow`, `process/processType` | Not read |
| `TwxManagedAsset` (`assetType` W / T / J, `mimeType`, `path`) | `objects/61.*` `managedAsset` (`assetTypeCode`, `mimeType`, `assetUuid`), payload `files/61.<id>/<assetUuid>` | Not read |
| `TwxObjectKind` `externalServiceFile`, `userAttributeDefinition`, `resourceBundleGroup`, `uiTheme`, `restService` | Object prefixes 6023, 51, 50, 72, 2051 | Not read |
| `TwxFormat.buildId` | `package.xml` root `buildId` | Not read |
| `TwxIssue.element`, code `unknown-child` | Any child not read and not on the skip list | Silently dropped |
| `TwxService.serviceType` for 9, 11, 13 | `process/processType` | Shown as a kind only |
| `TwxObjectEntry.kind` for every prefix | `META-INF/package.xml` `object@type`, `objects/<prefix>.*` | Only 25, 1, 12, 64 used |
| `TwxProject.isSystem`, `TwxPackageInfo.format.buildDescription` | `package.xml` | Read, not shown |

## d. Format versions

| BAW version | TWX checked | Notes |
| --- | --- | --- |
| 8.6.6 (`buildVersion="8.6.6"`, fix packs 0 and 23020) | Yes: every reader form above was seen in 8.6.6 exports, including the maintainer's synthetic sample (fix pack 23020) | BPDs carry two models (escaped `bpmn2Data` and the classic `BusinessProcessDiagram`); services carry real BPMN2 elements (`bpmn2Model`, or `coachflow` for client-side human services) plus the classic `item` / `link` model. |
| Other versions | Not checked | Add a row per version with the differences found. A reader records the version (`TwxFormat`) and reports forms it does not know as `unknown`, so a new version degrades instead of failing. |

Known differences between versions: none recorded yet.

## e. Decisions

Decided by the maintainer on the open questions of the first proposal.

1. **Documentation is kept as raw HTML.** Lossless; converting is a presentation choice of each consumer, with `htmlToPlainText` as the shared helper.
2. **The zip reader, the DOCTYPE guard and `htmlToPlainText` move to twx-kit**, exported under subpaths. One copy of security-relevant code; Lanescope's Bob and XSD readers import them.
3. **The archive index is read at once, objects lazily** (`readObject(id)`, cached), plus a `readAll()` helper. Fast opening of large exports for the viewer, a full model for the runner.
4. **`notMapped` entries come from a separate helper** that joins a call with the callee's signature. The reader stays one object at a time.
5. **Classic and BPMN2 parameter and variable lists are merged by id**; the classic model wins for `seq` and defaults; a mismatch is a `TwxIssue`. Ids agree almost everywhere in 8.6.6 exports, and the classic model holds what BPMN2 lacks.
6. **Script text is kept exactly as parsed**; consumers convert line ends. Raw means raw.
7. **UCA triggers.** **Verified** on the second sample (one On Event and one Time Elapsed UCA):

   | Field | On Event UCA | Time Elapsed UCA | Model |
   | --- | --- | --- | --- |
   | `schedType` | `2` | `1` | `2` → `message`, `1` → `scheduled`, anything else `unknown` |
   | `ucaEventTypeRef` | `2115.1` | `2115.0` | agrees with `schedType`; kept as `eventTypeRef` |
   | `schedEventName` | a UUID | null | `message.eventName` |
   | `freqType` | null | `1` | `scheduled.frequency` |
   | `minuteList`, `hourList`, `dayList`, `monthList` | null | set | `scheduled.minutes`, `hours`, `days`, `months` |
   | `processRef`, `implementationType`, `queue`, `isEnabled` | set | set | `service`, `implementationType`, `queue`, `enabled` |

   Verified against sample exports: every time-started UCA has `schedType` 1 and `freqType` 1, every event-started one `schedType` 2 and no schedule. **Unverified:** what other `freqType` values exist and the codes in the four lists (`minuteList` alone or all four set were seen; they stay raw strings), and how `schedEventName` relates to the BPD event that uses the UCA (it differs from `bpdEventId`). A message **throw** event sends data to the UCA's service through `dataInputAssociation` (now `inputMappings`). An `implementationType` "Variable" UCA runs a service BAW generates for it (processType 9).
8. **Pre- and post-assignments.**
   - **BPD activities: verified** on both samples. They are not scripts but lists of assignments: `extensionElements/preAssignment` and `postAssignment`, one element per assignment, each with `from` and `to` (`@xsi:type` tFormalExpression). BAW writes the **target in `from` and the value in `to`**, in both models; the model names them `target` and `value`. The order is kept (three pre-assignments: a string literal, an expression, a number), and the classic `flowObject/assignment` (`assignTime` 1 = pre, 2 = post) holds the same list in the same order. **Source:** the BPMN2 elements; the classic assignments only when BPMN2 has none; a difference is a `TwxIssue`. **Unverified:** several post-assignments on one activity (never seen in any sample export).
   - **Service steps: verified.** A script, not a list: `extensionElements/preAssignmentScript` and `postAssignmentScript` (`@nil` when empty). The classic `item/processPrePosts` holds the same text with `location` 1 = pre, 2 = post. Same source rule as for BPDs. **Unverified:** pre/post scripts on steps other than a script task (no sample export has one).
   - Loops: verified (see Loops).
9. **Participants, inline user tasks and coach views are `unknown`** in the first reader. tw-mock stubs user tasks by their declared outputs.
10. **Toolkit objects are read later, opt-in.** Toolkit services are stubbed until then. Now readable on demand (see Packed toolkits): `toolkits()`, `locate(ref)`, `TwxToolkit.open()`.
11. **Raw XML of unknown objects is kept only on request.** Coach views and managed assets can be large.
12. **Package names `twx-kit` and `tw-mock`**; a scope is decided when publishing.

Also accepted: one `TwxNode` union for BPDs and services (principle 6).

## Build and publish

For now `package.json` is `"private": true` and every `"exports"` entry (`.` and the subpaths above) points at a TypeScript file under `src/`: inside the workspace, esbuild (which bundles twx-kit into Lanescope's `dist/extension.js`), TypeScript and vitest read TypeScript directly, so no build step is needed. The runtime dependencies `jszip` and `fast-xml-parser` are declared with the same ranges as in Lanescope, which still uses them directly. Before twx-kit is used outside this repository, a later change adds a build (ESM and type declarations in `dist/`), `"exports"` with `types` and `import` conditions, `"files"`, and a publish workflow, and removes `"private"`.

## Spike: a runner on the raw model

A throw-away spike (not in the repository) filled a `TwxService` by hand from the synthetic export's "Price Order" service and ran it in `node:vm` with a minimal `tw` (`tw.local` built from the inputs, outputs and private variables; `tw.object.listOf` and `new tw.object.<Type>()` stubs; `log.info` / `log.error` collected). The path Start → Compute Total → Call Discount (stubbed) → Has Total? → Priced ran with `amount = 100` (`total` 120) and fell through to the default flow, Unpriced, with `amount = 0`. The types were enough for that run. Findings:

| Finding | Where it belongs |
| --- | --- |
| A variable's type is a `TwxRef` to "12.…"; System Data types (Decimal, String, ...) are not in the export, so their names come from a table (`SYSTEM_DATA_TYPES`). | Reader helper: `resolveType(ref)` → system type name, a `TwxBusinessObject`, or unknown. |
| `new tw.object.<Name>()` needs the business object by the name scripts use; its fields and defaults come from `TwxBusinessObject.fields`. | Reader helper (index by name); building the object is tw-mock's job. |
| A default value is a JavaScript expression (verified against sample exports: numbers such as `0.0`, quoted strings, other expressions) that can use `tw`; it must run in the same context, in declaration order. Observed on a BAW server: a list variable without a default is `undefined` at run time (BAW does not create it), so a script that pushes to it fails. | tw-mock (golden test). |
| Lists: `isList` tells a list from a single value; what a BAW list offers (`listLength`, ...) is runtime behaviour. | tw-mock. |
| A gateway of a service flow tests its conditions in `seq` order and the first that holds wins (observed on a BAW server); a non-default flow without a condition throws when it is reached. A BPD's conditions have no order in the export. | Type: `TwxFlow.conditionOrder`; the rest is tw-mock. |
| Inputs, outputs and private variables all live in `tw.local`; an input's default applies only when the caller passes nothing. | tw-mock. |
| A gateway tests its outgoing flows in document order and takes the default flow when none holds. The model kept the order but did not say so. | Type: JSDoc of `flows` now states document order. |
| Condition text keeps the editor's tabs ("tw.local.total\t>\t0"); it runs as is. | Nothing to do (decision 6). |
| Walking the flow needs the outgoing flows of a node and the start event. | Reader helper (`outgoing(nodeId)`, `startNode()`); derivable, no type change. |
| A nested call was stubbed; the synthetic call has no mappings, so mappings, literals and `notMapped` were not exercised. | Next spike or the synthetic sample. |
| Scripts use `tw.local`, `tw.object`, `log`; `tw.system`, `tw.epv`, `tw.env` were not exercised but have their data in the model (`TwxEpv`, `TwxEnvironmentVariableSet`). | tw-mock. |

A second run used the maintainer's synthetic sample export (kept locally, never committed). Its BPD ran Start → inline user task (stubbed; pre- and post-assignment applied) → script task → UCA message event (stubbed message; its two output mappings written to `tw.local`) → timer → End. `tw.epv` and `tw.env` were built from the EPV and the environment variable set. The sample has no gateway (the synthetic export covers that), no service flow, no business object, no UCA object, and no call mappings, so `literal` and `notMapped` mappings were not seen. Findings:

| Finding | Where it belongs |
| --- | --- |
| BPD pre/post assignments are `target = value` pairs, written reversed (`from` = target). | Type: `TwxAssignment` (`target`, `value`), `preAssignments` / `postAssignments`. |
| `activityExtension@conditional` decides whether the condition applies; a condition script can be present while disabled. | Type: `TwxActivityCondition` (`enabled`, `script`). |
| A BPD event's default flow is `extensionElements/default`, not an attribute. | Reader rule; `defaultFlowId` JSDoc says so. |
| Message event output mappings carry the target's type (`evaluatesToTypeRef`) and the event names its correlation parameter. | Type: `TwxMappedValue.valueType`, `TwxMessageDefinition.correlationParameterId`. |
| An EPV's `defaultValue` is literal text read by its type (a string without quotes), not JavaScript: evaluating it as an expression fails. | Type JSDoc; converting by type is a reader helper or tw-mock. |
| An environment variable's values are per environment type (`envVarDefault`), with an empty `defaultValue`. Which environment a test runs in is tw-mock's choice. | Type: `TwxEnvironmentVariable.environmentValues`; choosing is tw-mock's job. |
| EPV variable types are toolkit references ("<prefix>/12.…", System Data String). | Covered by `TwxRef.toolkitPrefix` and the type helper. |
| Scripts use `tw.system.process.instanceId` and `.name`. | tw-mock (stub of `tw.system`). |
| The EPV is not linked to the BPD (no `epvProcessLinks`) and no script uses `tw.epv` or `tw.env`. | tw-mock should offer every EPV and environment variable, not only linked ones. |

A third run used the maintainer's second sample export (kept locally, never committed). The service with the script, gateway and nested call ran end to end once per environment type of the environment variable: the gateway took its condition flow in one environment and its default flow in the other three. The nested call got its mapped input (a string literal) and `null` for the unmapped one, and ran its own script. The BPD's three pre-assignments ran in order. The three looping activities were simulated with the called process stubbed. Findings:

| Finding | Where it belongs |
| --- | --- |
| `tw.env` depends on the environment a test runs in: each environment type has its own value, and the gateway's path changed with it. | tw-mock (an option for the environment type); the data is in `environmentValues`. |
| `tw.epv` values are literal text read by type; the script read one. | Reader helper (literal by type) or tw-mock. |
| A literal mapping is a JavaScript string literal; evaluating every mapped value as an expression is enough. An unmapped input is absent and becomes `null`. | tw-mock; `notMapped` from the helper. |
| `new tw.object.<BO>()` needs the business object's fields (the spike started list fields as empty lists; what BAW does is unverified, see the run-time facts). | tw-mock, from `TwxBusinessObject.fields`. |
| Loops need runtime rules the export does not hold (when the maximum is evaluated, when a Complex condition is tested, what "cancel remaining" cancels in a sequential run). | tw-mock, checked against a BAW server; the model holds every setting. |
| The service's EPV link is written in the BPMN2 `ioSpecification/extensionElements/epvProcessLinks` and in the classic `EPV_PROCESS_LINK`. | Covered by `epvs`. |

## f. Next steps

- **Status of the points the second sample left open** (verified against sample exports unless marked):
  1. A gateway with two or more conditions: **verified** (service flows: conditions numbered by the classic `SwitchCondition/seq`, see `conditionOrder`; first that holds wins, observed on a server). A BPD gateway with more than one conditioned flow exists, but its conditions have no order: **unverified** what order the server uses.
  2. Output mappings of a nested call and a computed-expression input: **verified** (calls inside service flows and client-side human services map outputs to variable paths; inputs include computed expressions).
  3. Variable defaults: **verified** as JavaScript expressions (numbers, quoted strings, expressions), on BPD and service variables and on BPD and service parameters. No business object or list variable has one.
  4. Business object field defaults: **still unverified** (`propertyDefault` is always null).
  5. Several post-assignments on one BPD activity: **still unverified**.
  6. Pre/post scripts on service steps other than a script task: **still unverified**.
  7. A scheduled UCA's `freqType` and list codes, and `schedEventName` against the BPD event: **still unverified** (`freqType` 1 only).
  8. Loops at run time: the export holds every setting (verified); when `loopMaximum` and a Complex condition are evaluated, and what "cancel remaining" cancels, is **still unverified** (tw-mock golden tests against a server).
  9. A BPD activity whose loop or assignments only the classic model holds: **never seen** (BAW 8.6.6 always writes both); the fallback is tested on synthetic data only.
  10. `navigationInstructions` (skipped): whether tw-mock needs it is **unverified**.
- **Run-time facts observed on a BAW 8.6.6 server** (not readable from an export; inputs for tw-mock golden tests): a list variable without a default is `undefined`; a service gateway takes the first condition in `seq` order that holds, and a reached non-default flow without a condition throws; service names in `executeServiceByName` are case sensitive and an unprefixed name finds the app's object before a toolkit's; a toolkit's environment variable is reachable as `tw.env.<name>` and `tw.env.toolkit.<toolkit>.<name>`, a toolkit's EPV as `tw.epv.toolkit.<toolkit>.<epv>.<variable>`; a non-interrupting boundary timer leaves its task open.
- **Found by the readers over the local exports** (issue codes and object kinds counted by `test/localExports.test.ts` into `local/output/twx-kit/`): no issue at all, so no `unknown-child` and no `model-mismatch` (the classic loop fields and assignments agree with BPMN2 on every activity). The only `unknown-child` the service reader found before, `navigationInstructions`, is now skipped on purpose (coach UI); whether tw-mock needs it is **unverified**. Every BPD, service, business object, EPV, environment variable set and UCA is read into its type; the unknown objects are participants, coach views, managed assets, project defaults, tracking groups and external service files.
- **Observed on the second sample:** a message event's BPMN2 `bpdEventId` is the classic `EventActionImplementation/bpdEventId` without its "2006." prefix; the classic `EventAction` holds the throw event's input mapping (`parameterMapping`) as well. Read from BPMN2 only.
- **Parser note:** the XML parser normalises line ends (a raw CR LF in a text becomes LF, as XML requires). A CR written as a character reference survives: XML keeps it, and twx-kit decodes it. BAW writes the CR of a CR LF line end as `&#xD;` followed by a raw line feed, so such a text is read with CR LF line ends. The local exports do it in script tasks, coach view and inline scripts, business object and field descriptions, resource bundle values, process and activity documentation and descriptions; the BPD's escaped `bpmn2Data` holds it once more escaped (`&amp;#xD;`), which is the same `&#xD;` in the inner document, decoded when that is parsed. Resource bundle values also hold `&amp;#226;`: text that is itself an escaped character, decoded once to the text `&#226;`.
- **Character references (decoded since this note was corrected):** fast-xml-parser decodes numeric character references only with `htmlEntities` on, which also decodes HTML names XML does not have (`&nbsp;`). twx-kit turns the parser's entity handling off and decodes in `xml.ts` itself, in one pass over each text and attribute value (CDATA left alone): the five XML entities and decimal and hexadecimal character references (`&#13;`, `&#xD;`, `&#10;`, `&#9;`, `&#x1F600;`). One pass means `&amp;amp;` is the text `&amp;` and `&amp;#13;` the text `&#13;`, never a CR. A reference to a code point XML does not allow (0, a surrogate, above U+10FFFF) and any other name stay as written. Before, every `&#xD;` stayed in the text: Lanescope showed it at the end of each script line, and tw-mock's ES5 check reported the line as a syntax error (`xml-character-reference`). The fix is not limited to some fields: the references are single-escaped XML everywhere, and the one twice-escaped place (`bpmn2Data`) is an XML document inside a text, decoded at each level.
- **Next sample export, most useful items** (each settles an unverified point): (1) a BPD activity with two or more post-assignments; (2) a service step other than a script task (a call, an end event) with pre/post scripts; (3) time-started UCAs with other frequencies (daily, weekly, monthly) to decode `freqType` and the lists; (4) a BPD message catch event bound to a UCA that is in the export, to relate `schedEventName` and `bpdEventId`; (5) a business object field with a default, if Process Designer offers one; (6) a BPD exclusive gateway with two or more conditioned flows; (7) a multi-instance loop over a list (the instance count from `listLength`) and its output; (8) a `complexGateway` or a timer with a `dateType` other than Now; (9) a managed server file (`assetTypeCode` J) of the app; (10) a BPD input marked as instance correlator used by a message event.
- **The real move (done):** first step: resolver, activities and the synthetic export moved (`git mv`, history kept), the service reader split. Second step: the BPD reader split off Lanescope's `bpdReader.ts` (which keeps its path and history as the converter), the readers of business objects, EPVs, environment variable sets and UCAs added, `readObject` returns them. The golden snapshot is identical after each step.
