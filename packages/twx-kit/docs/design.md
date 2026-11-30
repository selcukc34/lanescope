# twx-kit design

Status: **proposal**. This note goes with the first change to `packages/twx-kit`, which adds the raw model types (`src/model.ts`) and nothing else. No code has moved yet; Lanescope does not use the package.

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

`TwxScript` has no id of its own: the export gives scripts none. It belongs to the node or flow that holds it, and its `kind` says what it is for (`server`, `clientSide`, `preAssignment`, `postAssignment`, `flowCondition`, `activityCondition`, `messageEvent`). The text is kept exactly as parsed (entities decoded, editor tabs and line ends kept); Lanescope normalises line ends when it converts.

### Mappings

The export writes an association only for a mapped parameter. A reader returns them as written (`mapped`, or `unsupported` for an unknown form, kept whole). `notMapped` entries are added by a helper that joins a call with the callee's signature, as Lanescope does today, so the raw reading of one object never depends on another. A literal keeps its quotes in `value` (`""text""`) and its `mappingMode`; a helper derives "literal or expression".

### Diagram data

BPD: the classic `pool > lane > flowObject` gives lanes, heights and node locations relative to the lane; `nodeVisualInfo` gives sizes (and x,y of attached boundary events). Lanes that only the BPMN2 `laneSet` has are added with `source: 'bpmn2'`. Services: `nodeVisualInfo` (absolute) and classic `item/layoutData` / `startPoint/layoutData`. Flow ports are kept as written (`"rightCenter"`). Sub-process diagrams (objects `25.<sub-process id>` with `parentBpdId`) give the sub-process node its own `lanes`, and the nodes inside their `laneId` and `classic` position.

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
| `calledElement.name`, `kind` (", generated"), `calledName`, `calledKind` | Callee object name and `serviceType` / BPD (helper; generated = name equals id) |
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
| `TwxField.defaultValue`, `hidden`, `documentation` | `twClass/definition/property/propertyDefault`, `propertyHidden`, `description` | Not read |
| `TwxEpv` | `objects/21.*`: `epv/EPV_VAR` (`epvVarId`, `varName`, `variableTypeRef`, `defaultValue`, `seq`) | Not read |
| `TwxProcess.epvs`, `TwxService.epvs` | BPD `ioSpecification/extensionElements/epvProcessLinks/epvProcessLinkRef@epvId`; service `process/EPV_PROCESS_LINK/epvId` | Not read |
| `TwxEnvironmentVariableSet` | `objects/62.*`: `environmentVariableSet/envVar@name` (`envVarId`, `defaultValue`, `envVarTypeId`, `description`) | Not read |
| `TwxUca` | `objects/4.*`: `underCoverAgent` (`processRef`, `isEnabled`, `schedType`, `freqType`, `minuteList`, `hourList`, `dayList`, `monthList`, `schedEventName`, `ucaEventTypeRef`, `implementationType`, `queue`) | Not read |
| `TwxMessageDefinition` | BPD events: `ucaMessageEventDefinition` (`attachedUCA`, `bpdEventId`, `consumeMessage`, `durableSubscription`, `script`) | Not read (the event is drawn, its definition is not) |
| `TwxCoachNode.boundaryEvents`, `TwxFlow.coachEvent` | Client-side human service: `sequenceFlow/extensionElements/coachEventBinding@id` and `coachEventPath` | Not read |
| `TwxCoachNode.validationStayOnPagePaths` | `formTask/extensionElements/validationStayOnPagePaths` | Not read |
| Coach declared data | Control `binding` (read today) and the human service's `globalUserTask/ioSpecification/dataOutput` (read as outputs) | Read |
| `TwxEventNode.outputMappings` | `boundaryEvent/dataOutputAssociation` (error data of a boundary) | Not read |
| `TwxEventNode.endStateId` | Service `endEvent/extensionElements/endStateId` | Not read |
| `TwxMappedValue.mappingMode`, `counterpart` | `dataInputAssociation` / `dataOutputAssociation` `assignment/extensionElements/mappingMode`, `assignment/to` / `from` | Used, not kept |
| `TwxUnsupportedMapping.raw`, `TwxUnknownNode.raw`, `TwxEventDefinition` `unknown` | The source element | Dropped with a warning |
| `TwxService.serviceType` for 9, 11, 13 | `process/processType` | Shown as a kind only |
| `TwxObjectEntry.kind` for every prefix | `META-INF/package.xml` `object@type`, `objects/<prefix>.*` | Only 25, 1, 12, 64 used |
| `TwxProject.isSystem`, `TwxPackageInfo.format.buildDescription` | `package.xml` | Read, not shown |

## d. Format versions

| BAW version | TWX checked | Notes |
| --- | --- | --- |
| 8.6.6 (`buildVersion="8.6.6"`) | Yes: every reader form above was seen in 8.6.6 exports | BPDs carry two models (escaped `bpmn2Data` and the classic `BusinessProcessDiagram`); services carry real BPMN2 elements (`bpmn2Model`, or `coachflow` for client-side human services) plus the classic `item` / `link` model. |
| Other versions | Not checked | Add a row per version with the differences found. A reader records the version (`TwxFormat`) and reports forms it does not know as `unknown`, so a new version degrades instead of failing. |

Known differences between versions: none recorded yet.

## e. Open questions

Each has a recommendation; the maintainer decides.

1. **Documentation as raw HTML.** Recommended (see above). Alternative: plain text in the model, which is simpler for consumers but loses the original.
2. **Where the shared low-level helpers go** (zip reading, DOCTYPE guard, `htmlToPlainText`). Recommended: twx-kit, exported under subpaths, imported by Lanescope's Bob and XSD readers. Alternative: a third package (overkill for three files) or copies (drift).
3. **Reading API.** Recommended: `openTwx(path | bytes, limits)` returns the `TwxArchive` index at once and reads objects lazily (`readObject(id)`, cached), as Lanescope does today; a `readAll()` helper for tw-mock. Alternative: always read everything up front (simpler, slower on large exports with toolkits).
4. **`notMapped` mappings.** Recommended: a helper that joins a call with the callee's signature adds them; the reader stays one-object-at-a-time. Alternative: the reader adds them when the callee is in the export.
5. **Parameters and variables written twice** (classic `processParameter` / `processVariable` and BPMN2 `ioSpecification` / `dataObject`). In the local 8.6.6 exports the ids agree for variables in every object and for parameters in 28 of 31. Recommended: one list per object, merged by id; the classic model wins for `seq`, `hasDefault`, `defaultValue`; a mismatch is reported as an issue.
6. **Script line ends.** Recommended: keep the text exactly as parsed; consumers normalise. Alternative: normalise to LF in the reader (what Lanescope does today).
7. **UCA triggers.** The meaning of `schedType` and `freqType` values has not been checked against BAW. Until a message-started and a time-started UCA are compared, the reader should return `trigger.kind: 'unknown'` with the raw `schedType`. A synthetic or real sample of each is needed.
8. **BPD pre- and post-assignments.** Not seen in the local exports: no BPD activity there has one, and every BPMN2 `preAssignmentScript` / `postAssignmentScript` in a service is empty (only the classic `processPrePosts` had a script). An export with non-empty pre/post scripts on a BPD activity and on a service step is needed to confirm the form before tw-mock relies on it.
9. **Participants (24.\*), inline user tasks (`globalUserTask` inside a BPD's BPMN2 model), coach views (64.\*).** Recommended: out of the first reader; kept as `unknown` objects / nodes. tw-mock stubs user tasks by their declared outputs.
10. **Toolkit objects.** Today only each packed toolkit's `package.xml` is read. tw-mock may want toolkit services and business objects (beyond System Data). Recommended: later, opt-in; toolkit services are stubbed until then.
11. **Keeping raw XML of unknown objects.** `TwxUnknownObject.raw` is optional. Recommended: opt-in (coach views and managed assets can be large).
12. **Package name.** `twx-kit` and `tw-mock` are free on npm today (see the PR). Recommended: keep both, and decide on a scope (e.g. a personal scope) only when publishing.

## Build and publish

For now `package.json` is `"private": true` and `"exports"` points at `src/index.ts`: inside the workspace, esbuild (Lanescope's bundle) and vitest read TypeScript directly, so no build step is needed. Before twx-kit is used outside this repository, a later change adds a build (ESM and type declarations in `dist/`), `"exports"` with `types` and `import` conditions, `"files"`, and a publish workflow, and removes `"private"`.

## f. Next steps

- **Prompt 25: tw-mock spike.** Build a `TwxService` by hand from the synthetic export (no reader yet), run one script task in a Node `vm` context with a minimal `tw` (`tw.local`, `tw.system` stubs), and check that the model holds everything the run needs: script text and kind, variable types and defaults, pre/post assignments, flow conditions and the next step.
- **Prompt 26 and later: the real move.** `git mv` the files of section a (history kept), split the readers, make Lanescope import `twx-kit` by package name only, keep every Lanescope test green (805 locally today) and the `.vsix` contents unchanged apart from the bundle.
