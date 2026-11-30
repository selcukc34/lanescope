# twx-kit design

Status: **proposal, decisions recorded** (section e). This note goes with the first change to `packages/twx-kit`, which adds the raw model types (`src/model.ts`) and nothing else. No code has moved yet; Lanescope does not use the package.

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

`TwxScript` has no id of its own: the export gives scripts none. It belongs to the node or flow that holds it, and its `kind` says what it is for (`server`, `clientSide`, `preAssignment`, `postAssignment`, `flowCondition`, `activityCondition`, `messageEvent`, `loopCondition`, `completionCondition`). The text is kept exactly as parsed (entities decoded, editor tabs and line ends kept); Lanescope normalises line ends when it converts.

### Addressing scripts

tw-mock finds a script by three keys: **object** (a BPD or service), **holder** (the node, or the flow for a condition) and **script kind**. Each key is a name with the id as fallback.

- **Object:** by `TwxObjectEntry.name`, else by object id ("1.…", "25.…").
- **Holder:** a node by its name inside the object, else by its id; a flow condition by the flow's name, by "source node name → target node name", else by the flow id.
- **Kind:** a holder has at most one script per kind (its script, pre-assignment, post-assignment, condition, loop condition, completion condition), so the kind needs no fallback.
- **Matching:** names are compared exactly as written (BAW allows trailing spaces and does not keep names unique). A name that matches more than one object or node is an error that lists the candidates' ids; the test must then give the id. A trimmed or case-insensitive match is only offered as a hint in the error, never used silently.
- **Renames:** a test stores both the name and the id it was written against. When the name no longer matches but the id does, the script runs and tw-mock warns "renamed from A to B". When the id no longer matches (the object was copied or imported again, as the synthetic export's `otherIds` variant shows) but the name does, the script runs and tw-mock warns about the changed id. When neither matches, it is an error.

### Mappings

The export writes an association only for a mapped parameter. A reader returns them as written (`mapped`, or `unsupported` for an unknown form, kept whole). `notMapped` entries are added by a helper that joins a call with the callee's signature, as Lanescope does today, so the raw reading of one object never depends on another. A literal keeps its quotes in `value` (`""text""`) and its `mappingMode`; a helper derives "literal or expression".

### Diagram data

BPD: the classic `pool > lane > flowObject` gives lanes, heights and node locations relative to the lane; `nodeVisualInfo` gives sizes (and x,y of attached boundary events). Lanes that only the BPMN2 `laneSet` has are added with `source: 'bpmn2'`. Services: `nodeVisualInfo` (absolute) and classic `item/layoutData` / `startPoint/layoutData`. Flow ports are kept as written (`"rightCenter"`). Sub-process diagrams (objects `25.<sub-process id>` with `parentBpdId`) give the sub-process node its own `lanes`, and the nodes inside their `laneId` and `classic` position.

### Loops

Calls, tasks, script tasks and sub-processes have an optional `loop` (`TwxLoop`): `standard` (`loopCondition` as a `loopCondition` script, `loopMaximum`, `testBefore`), `multiInstance` (`isSequential`, `loopCardinality`, `loopDataInputRef` / `inputDataItem`, `loopDataOutputRef` / `outputDataItem`, `completionCondition` as a `completionCondition` script, `behavior`, BAW's `extensionElements` kept whole as `settings`) or `unknown` (kept whole). The element and attribute names follow BPMN 2.0. **Unverified:** neither element occurs in the local 8.6.6 exports, the synthetic export or the maintainer's sample export (the activity meant to loop has no loop set). What the sample does show: the classic model writes loop settings on **every** activity, as `flowObject/component` children `loopType`, `loopMaximum`, `MIOrdering`, `MIFlowCondition`, `cancelRemainingInstances`; on activities without a loop they hold one set of values (`loopType` 0, `loopMaximum` 1, `MIOrdering` 1, `MIFlowCondition` 0, `cancelRemainingInstances` false). Which `loopType` and `MIOrdering` values mean standard, multi-instance, sequential and parallel is not known yet, so the reader does not read the classic fields until a sample with a standard loop and a sequential and a parallel multi-instance activity is compared against the BPMN2 elements.

### Reader rule: nothing is lost silently

For each element it maps to a node or a flow, a reader handles every child element (and every child of its `extensionElements`) in one of three ways:

1. **Read** into the model.
2. **Skipped on purpose**, because it is listed in the table below with the reason.
3. Otherwise **reported**: a `TwxIssue` with code `unknown-child`, the `objectId`, the `elementId` of the node and the child's local name in `element`. Reading goes on.

A child of a process, a sub-process or a service container that is not a known node becomes a `TwxUnknownNode` (kept whole). A test runs the readers over every local export and lists the `unknown-child` issues, so new forms show up instead of disappearing. The issue codes and `element` make it possible to collect unknown forms across many exports.

Elements Lanescope's readers know today but do not read (`NON_FLOW_ELEMENTS` in `activities.ts`, plus extension elements seen in 8.6.6 exports):

| Element | Decision |
| --- | --- |
| `documentation`, `ioSpecification`, `dataInput`, `dataOutput`, `laneSet`, `dataObject`, `dataInputAssociation`, `dataOutputAssociation` | Read (documentation, parameters, lanes, variables, mappings). |
| `inputSet`, `outputSet` | Skipped: they only group the `dataInput` / `dataOutput` elements that are read; nothing of their own. |
| `standardLoopCharacteristics`, `multiInstanceLoopCharacteristics` | Read into `loop` (new). |
| `extensionElements` | Read child by child; children not listed here are reported. |
| `incoming`, `outgoing` | Skipped: they repeat `sourceRef` / `targetRef` of the flows. |
| `resourceRole` (process and `callActivity`) | Skipped: team and participant routing; participants are out of the first reader (decision 9). |
| `textAnnotation`, `association` | Skipped: diagram notes with no runtime meaning; Lanescope does not draw them yet (a viewer change may add them to the model later). |
| `auditing`, `monitoring` | Skipped: BPMN hooks with no meaning for the viewer or the runner; not seen in 8.6.6 exports. |
| `htmlHeaderTag` | Skipped: HTML head tags of a client-side human service page (coach UI, out of scope). |
| `property`, `dataObjectReference`, `dataStoreReference`, `group` | **No longer skipped: reported** as `unknown-child` / unknown node. Not seen in 8.6.6 exports, and they could carry data a runner needs. |
| `saveExecutionContext` (end events), `sequenceFlowImplementation` (flows, with `@sboSyncEnabled`, `@fireValidation`), `mobileReady`, `exposedAs`, `exposedInApp`, `isEmbedded`, `isShadow` (`globalUserTask`) | Skipped: server, validation and exposure settings with no meaning for the diagram or a test run. |
| `activityPerformer` (with `teamFilterService`), `performer` (`callActivity`); `lane@partitionElementRef`, `lane@isSystemLane` | Skipped: team routing and lane participants (decision 9). |
| `userTaskSettings/activityWorkSchedule`, `activityDueDate/timeZone` | Skipped: work schedule and time zone of a task's due date; `dueDate@timeOfDay` is read. |
| Process `extensionElements`: `bpdExtension` (instance name, due date, tracking, work schedule), `caseExtension`, `isConvergedProcess` | Skipped: process settings for the server. The instance name is an expression a later runner may want; it is not needed to run scripts. |
| `sequenceFlow/extensionElements/happySequence` | Skipped: marks the "happy path"; every flow of the sample has it set, so its meaning for path simulation is unverified. |
| `activityExtension@transactionalBehavior` | Skipped: server transaction setting. `@conditional` and `conditionScript` are read (`TwxActivityCondition`). |
| Event `extensionElements/default` | Read as `defaultFlowId` (BPD events write their default flow here, not as an attribute). |
| Event `extensionElements/correlationParameterId` | Read into `TwxMessageDefinition.correlationParameterId`. |
| Classic BPD `flowObject/component` loop fields, `flowObject/assignment`, `component/EventAction` | Skipped: the BPMN2 model holds the same (pre/post assignments verified equal); the loop fields wait for verification (see Loops). |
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
| `TwxPrePost.preAssignments` / `postAssignments` (`TwxAssignment`: `target`, `value`) | BPD activity `extensionElements/preAssignment` / `postAssignment`, each with `from` (the target) and `to` (the value); classic `flowObject/assignment` (`assignTime` 1 pre, 2 post) | Not read |
| `TwxActivityCondition` (`enabled`, `script`) | `activityExtension@conditional`, `conditionScript` | Not read |
| `TwxMappedValue.valueType` | `assignment/to@evaluatesToTypeRef` (message event output mappings) | Not read |
| `TwxMessageDefinition.correlationParameterId` | Event `extensionElements/correlationParameterId` | Not read |
| `TwxEnvironmentVariable.environmentValues` | `envVar/envVarDefault` (`envTypeId`, `value`) | Not read |
| `TwxLoop` on calls, tasks, script tasks, sub-processes | `standardLoopCharacteristics` / `multiInstanceLoopCharacteristics` (BPMN 2.0 names; not seen in 8.6.6 exports) | Known, skipped silently |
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
7. **UCA triggers stay `unknown` with the raw `schedType`** until checked. **Still unverified:** the maintainer's sample export holds no UCA object. Its message event refers to one (`ucaMessageEventDefinition/attachedUCA`, an app object "4.…"), but neither `objects/4.*` nor `package.xml` has it. The classic model names it too (`component/EventAction/EventActionImplementation`: `attachedUcaId`, `ucaId`, `triggeringMechanism`). No mapping from `schedType` / `freqType` to `message` / `scheduled` is proposed until a sample with both kinds of UCA is exported.
8. **Pre- and post-assignments need a sample** before tw-mock relies on them.
   - **BPD activities: verified** on the sample. They are not scripts but lists of assignments: `extensionElements/preAssignment` and `postAssignment`, each with `from` and `to` (`@xsi:type` tFormalExpression). BAW writes the **target in `from` and the value in `to`**, in both models; the model names them `target` and `value`. The classic `flowObject/assignment` (`assignTime` 1 = pre, 2 = post, `from`, `to`) held exactly the same text. **Source:** the BPMN2 elements, as for every other node field; the classic assignments only when BPMN2 has none; a difference between the two is a `TwxIssue`. Only one pre- and one post-assignment, both with a literal value, were seen: several assignments on one activity, and an expression value, are unverified.
   - **Service steps: unverified.** The sample has no service flow; in the other local exports every `preAssignmentScript` / `postAssignmentScript` is empty, and one classic `processPrePosts` held a script.
   - Loops: unverified (see Loops).
9. **Participants, inline user tasks and coach views are `unknown`** in the first reader. tw-mock stubs user tasks by their declared outputs.
10. **Toolkit objects are read later, opt-in.** Toolkit services are stubbed until then.
11. **Raw XML of unknown objects is kept only on request.** Coach views and managed assets can be large.
12. **Package names `twx-kit` and `tw-mock`**; a scope is decided when publishing.

Also accepted: one `TwxNode` union for BPDs and services (principle 6).

## Build and publish

For now `package.json` is `"private": true` and `"exports"` points at `src/index.ts`: inside the workspace, esbuild (Lanescope's bundle) and vitest read TypeScript directly, so no build step is needed. Before twx-kit is used outside this repository, a later change adds a build (ESM and type declarations in `dist/`), `"exports"` with `types` and `import` conditions, `"files"`, and a publish workflow, and removes `"private"`.

## Spike: a runner on the raw model

A throw-away spike (not in the repository) filled a `TwxService` by hand from the synthetic export's "Price Order" service and ran it in `node:vm` with a minimal `tw` (`tw.local` built from the inputs, outputs and private variables; `tw.object.listOf` and `new tw.object.<Type>()` stubs; `log.info` / `log.error` collected). The path Start → Compute Total → Call Discount (stubbed) → Has Total? → Priced ran with `amount = 100` (`total` 120) and fell through to the default flow, Unpriced, with `amount = 0`. The types were enough for that run. Findings:

| Finding | Where it belongs |
| --- | --- |
| A variable's type is a `TwxRef` to "12.…"; System Data types (Decimal, String, ...) are not in the export, so their names come from a table (`SYSTEM_DATA_TYPES`). | Reader helper: `resolveType(ref)` → system type name, a `TwxBusinessObject`, or unknown. |
| `new tw.object.<Name>()` needs the business object by the name scripts use; its fields and defaults come from `TwxBusinessObject.fields`. | Reader helper (index by name); building the object is tw-mock's job. |
| A default value is a JavaScript expression that can use `tw`; it must run in the same context, in declaration order. Variables without a default start as `null`. | tw-mock. |
| Lists: `isList` tells a list from a single value; what a BAW list offers (`listLength`, ...) is runtime behaviour. | tw-mock. |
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

## f. Next steps

- **Second sample export (maintainer):** the first sample verified BPD pre/post assignments. Still needed: the UCA objects themselves (one message-started, one time-started), a service flow with non-empty pre/post scripts, a gateway with conditions, a call with mapped, literal and unmapped parameters, a BPD activity with several pre-assignments (one an expression), and a standard loop and a sequential and a parallel multi-instance activity.
- **Prompt 26 and later: the real move.** `git mv` the files of section a (history kept), split the readers, make Lanescope import `twx-kit` by package name only, keep every Lanescope test green (805 locally today) and the `.vsix` contents unchanged apart from the bundle.
