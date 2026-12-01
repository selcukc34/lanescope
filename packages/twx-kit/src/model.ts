// Raw model of an IBM BAW .twx export: what the export holds, read into
// plain data, free of any UI or layout. Types only; the readers are in
// ./bpdReader, ./serviceReader and ./objectReaders (see docs/design.md).
//
// Principles:
//   - Every element keeps its stable TWX id and its name as written (trailing
//     spaces included). Consumers match by name and fall back to the id.
//   - Values are kept as the export writes them: references stay references
//     (TwxRef), scripts and conditions keep their exact text, documentation
//     stays an HTML fragment. Resolving names, converting text and computing
//     diagram coordinates is the consumer's job (or a helper's), not the
//     model's.
//   - Diagram data (positions, sizes, lane heights, ports) is optional plain
//     data, relative as BAW writes it. There is no layout logic here.
//   - Unions are discriminated by `kind`. Every union has an `unknown` member
//     that keeps the source element (TwxRawElement), so nothing is lost when
//     a form was never seen before.
//   - Plain JSON: no classes, no functions, no Maps. A model can be written
//     to a file and read back unchanged.
//
// Checked against BAW 8.6.6 exports (see docs/design.md, "Format versions").

// ---------------------------------------------------------------------------
// Basics

/**
 * Documentation as BAW stores it: an HTML fragment, often
 * "<html><body>…</body></html>", sometimes with a <style> block. Not
 * converted; empty fragments are kept too.
 */
export type HtmlFragment = string;

/** An element of the source XML, kept whole for forms the model does not know. */
export interface TwxRawElement {
  /** Local name, without the namespace prefix. */
  name: string;
  /** Attributes by local name; xmlns declarations left out. */
  attrs: Record<string, string>;
  /** Concatenated text of the element's own text and CDATA nodes. */
  text: string;
  children: TwxRawElement[];
}

/**
 * A reference to another object, as written in the export: "1.…", "/1.…",
 * "<dependency>/12.…" or "itm.12.…".
 */
export interface TwxRef {
  /** The reference exactly as written. */
  raw: string;
  /** The object id it names, e.g. "1.bebd697e-…" (prefixes removed). */
  id: string;
  /**
   * The dependency prefix before "/" (matches TwxDependency.prefix).
   * Undefined for a bare id or an empty prefix ("/12.…"). An empty prefix
   * does not prove the object is the app's own (System Data types are written
   * that way too): the container whose package.xml declares the id owns it.
   */
  toolkitPrefix?: string;
}

/** Fields every named element has. */
export interface TwxNamed {
  /** Stable id from the export (object id, BPMN2 element id, parameter id, ...). */
  id: string;
  /** Name as written, trailing spaces included; empty when the element has none. */
  name: string;
  documentation?: HtmlFragment;
}

/** A problem found while reading; reading goes on. */
export interface TwxIssue {
  /** Machine-readable code, e.g. "unknown-element", "unsafe-entry", "doctype". */
  code: string;
  /** English message for people. Never quotes object content. */
  message: string;
  /** Object the problem is in, e.g. "25.…". */
  objectId?: string;
  /** Element inside that object, e.g. a BPMN2 node id. */
  elementId?: string;
  /** Local name of the XML element the issue is about, e.g. "complexGateway" for "unknown-child". */
  element?: string;
}

// ---------------------------------------------------------------------------
// Archive: META-INF/package.xml and the object index

/** What META-INF/package.xml declares, for the export or for a packed toolkit. */
export interface TwxPackageInfo {
  /** Root attributes buildVersion, fixPack, buildDescription. */
  format: TwxFormat;
  project: TwxProject;
  branch?: TwxNamedRef;
  snapshot?: TwxNamedRef;
  dependencies: TwxDependency[];
  /** Objects declared in package.xml, in document order. */
  objects: TwxObjectEntry[];
}

export interface TwxFormat {
  /** e.g. "BPM8600-20231207-195219"; its prefix does not name the release. */
  buildId?: string;
  /** e.g. "8.6.6"; with fixPack it names the release ("8.6.6.23020"). */
  buildVersion?: string;
  /** e.g. "23020". */
  fixPack?: string;
  buildDescription?: string;
}

export interface TwxProject {
  id?: string;
  name?: string;
  /** Acronym, e.g. "SYN". */
  shortName?: string;
  isToolkit: boolean;
  isSystem: boolean;
}

/** target/branch or target/snapshot: an id and a name. */
export interface TwxNamedRef {
  id?: string;
  name?: string;
}

/** dependencies/dependency: a toolkit the export depends on. */
export interface TwxDependency {
  /** dependency@id without "2069.": the prefix of "<prefix>/12.…" references. */
  prefix?: string;
  project: TwxProject;
  snapshot: TwxNamedRef;
}

/** Object kinds by id prefix, as seen in BAW 8.6.6 exports. */
export type TwxObjectKind =
  | 'bpd' // 25.
  | 'service' // 1.  (processType tells which)
  | 'businessObject' // 12.
  | 'epv' // 21.
  | 'environmentVariables' // 62.
  | 'uca' // 4.
  | 'participant' // 24.
  | 'coachView' // 64.
  | 'managedAsset' // 61.
  | 'projectDefaults' // 63.
  | 'trackingGroup' // 14.
  | 'externalServiceFile' // 6023. (eSArtifact: schema and OpenAPI files of an external service)
  | 'userAttributeDefinition' // 51.
  | 'resourceBundleGroup' // 50.
  | 'uiTheme' // 72.
  | 'restService' // 2051.
  | 'unknown';

/** One object of the export: declared in package.xml, present as objects/<id>.xml, or both. */
export interface TwxObjectEntry {
  /** e.g. "25.98749a22-…". */
  id: string;
  name?: string;
  kind: TwxObjectKind;
  /** package.xml object@type as written, e.g. "bpd", "process", "twClass". */
  declaredType?: string;
  versionId?: string;
  /** True when objects/<id>.xml is in the archive. */
  inArchive: boolean;
}

/** The export as a whole. Objects are read on demand into TwxObjectModel. */
export interface TwxArchive {
  /** Path of the file that was read (or a label for in-memory data). */
  path: string;
  /** META-INF/package.xml; undefined when the archive has none. */
  package?: TwxPackageInfo;
  /**
   * Every object, declared in package.xml or present under objects/ (or
   * both): package.xml order first, then files it does not declare.
   */
  objects: TwxObjectEntry[];
  /** toolkits/*.zip|twx packed in the export. */
  packedToolkits: TwxPackedToolkit[];
  issues: TwxIssue[];
}

/** A toolkit snapshot packed in the export; only its package.xml is read. */
export interface TwxPackedToolkit {
  /** Entry name, e.g. "toolkits/….zip". */
  entry: string;
  /** Undefined until read, or when it cannot be read (see issues). */
  package?: TwxPackageInfo;
}

// ---------------------------------------------------------------------------
// Objects

/** An object file (objects/<id>.xml) read into the model. */
export type TwxObjectModel =
  | TwxProcess
  | TwxService
  | TwxBusinessObject
  | TwxEpv
  | TwxEnvironmentVariableSet
  | TwxUca
  | TwxManagedAsset
  | TwxUnknownObject;

/**
 * A managed file (objects/61.*.xml, managedAsset). Server files (assetType
 * "J", e.g. JavaScript) can declare functions that server scripts call.
 */
export interface TwxManagedAsset extends TwxNamed {
  kind: 'managedAsset';
  /** assetTypeCode as written: "W" web file, "T" theme bundle, "J" server file. */
  assetType?: string;
  mimeType?: string;
  /** Entry of the payload in the archive: files/<61.id>/<assetUuid>. */
  path?: string;
}

/** An object of a kind the model does not read (yet): coach views, participants, ... */
export interface TwxUnknownObject extends TwxNamed {
  kind: 'unknown';
  objectKind: TwxObjectKind;
  /** Root element name, e.g. "coachView". */
  element: string;
  /** The whole object element, when the reader was asked to keep it. */
  raw?: TwxRawElement;
}

// ---------------------------------------------------------------------------
// Data: types, variables, parameters

/** A variable of a BPD or a service. */
export interface TwxVariable extends TwxNamed {
  /** Type reference (classId, itemSubjectRef), e.g. "itm.12.db884a3c-…". */
  type?: TwxRef;
  isList: boolean;
  /** True when a default value is set (hasDefault / defaultValue@useDefault). */
  hasDefault: boolean;
  /** Default value as written: a JavaScript expression (e.g. "0.0", "new tw.object.Order()"). */
  defaultValue?: string;
  /** Tracked for reporting (BPD pool/trackedField, dataObject extensionElements/trackedField). */
  tracked?: boolean;
  /** Service only: classic processVariable/isTransient. */
  transient?: boolean;
}

/** An input or output of a BPD, a service, or an integration operation. */
export interface TwxParameter extends TwxVariable {
  /** parameterType 1 or 2 (3, the error a service throws, is not a parameter: its error end event holds the code). */
  direction: 'input' | 'output';
  /** BPD inputs: pool/inputParameter/isProcessInstanceCorrelator, used to correlate messages to an instance. */
  correlator?: boolean;
  /** Position in the signature (classic seq); undefined when not written. */
  seq?: number;
}

/** A business object (objects/12.*.xml, twClass). */
export interface TwxBusinessObject extends TwxNamed {
  kind: 'businessObject';
  /** twClass/type as written. */
  classType?: string;
  isShared?: boolean;
  /** isShadow: a type an external service generated and hides. */
  isShadow?: boolean;
  /** Empty for a type without a definition (e.g. a simple type). */
  fields: TwxField[];
}

/** twClass/definition/property. */
export interface TwxField {
  name: string;
  /** classRef. */
  type?: TwxRef;
  isList: boolean;
  required: boolean;
  hidden: boolean;
  /** propertyDefault as written. */
  defaultValue?: string;
  documentation?: HtmlFragment;
}

// ---------------------------------------------------------------------------
// Scripts and mappings

/** Where a script runs and what it is for. */
export type TwxScriptKind =
  /** Script task of a service flow or a BPD (runs on the server). */
  | 'server'
  /** Script task of a client-side human service (runs in the browser). */
  | 'clientSide'
  /** Service steps: runs before the step (extensionElements/preAssignmentScript, classic processPrePosts). */
  | 'preAssignment'
  /** Service steps: runs after the step (extensionElements/postAssignmentScript, classic processPrePosts). */
  | 'postAssignment'
  /** Condition of a sequence flow (conditionExpression), evaluated by its gateway. */
  | 'flowCondition'
  /** Condition of a BPD activity (activityExtension/conditionScript; see TwxActivityCondition). */
  | 'activityCondition'
  /** Script of a UCA message event (ucaMessageEventDefinition/script). */
  | 'messageEvent'
  /** Condition of a standard loop (loopSettings@loopCondition). */
  | 'loopCondition'
  /** Completion condition of a multi-instance loop with a "Complex" flow condition (loopSettings@loopCondition). */
  | 'completionCondition';

/** JavaScript held by the export. */
export interface TwxScript {
  kind: TwxScriptKind;
  /** scriptFormat or conditionExpression@type, e.g. "text/x-javascript". */
  language?: string;
  /** The text exactly as written (entities decoded); editor tabs and line ends kept. */
  text: string;
}

/** One data association of a call, an integration step or an event, as written. */
export type TwxMapping = TwxMappedValue | TwxNotMapped | TwxUnsupportedMapping;

/** A parameter that is mapped. */
export interface TwxMappedValue {
  kind: 'mapped';
  /** The callee's parameter id (2055.… for a service, 2007.… for a BPD). */
  parameterId: string;
  /**
   * The value side as written: for an input the expression passed
   * (assignment/from), for an output the target (assignment/to). A literal
   * keeps its quotes (""text"").
   */
  value: string;
  /** assignment/extensionElements/mappingMode as written, e.g. "simple", "literal". */
  mappingMode?: string;
  /**
   * The other side as written, e.g. "tw.inputs.amount"; names the parameter
   * when the callee is not known. Two literal forms occur: Process
   * Designer's literal mapping (""text"", mappingMode "literal") and a
   * JavaScript string written as an expression ("text", no mappingMode).
   */
  counterpart?: string;
  /** evaluatesToTypeRef of the value side, when written: the type the expression yields. */
  valueType?: TwxRef;
}

/**
 * A parameter of the callee with no association. The export writes nothing
 * for it: a reader adds these when it knows the callee's signature.
 */
export interface TwxNotMapped {
  kind: 'notMapped';
  parameterId: string;
}

/** An association of a form not seen before (several assignments, no target, ...). */
export interface TwxUnsupportedMapping {
  kind: 'unsupported';
  parameterId?: string;
  raw: TwxRawElement;
}

/** Input and output mappings of a step. */
export interface TwxMappings {
  inputs: TwxMapping[];
  outputs: TwxMapping[];
}

// ---------------------------------------------------------------------------
// Diagram data (optional, as BAW writes it)

/** extensionElements/nodeVisualInfo, as written (BPD: relative to the lane). */
export interface TwxVisual {
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

/** A point, as written (classic layoutData or location). */
export interface TwxPoint {
  x: number;
  y: number;
}

/** extensionElements/linkVisualInfo of a flow; values as written, e.g. "rightCenter". */
export interface TwxLinkVisual {
  sourcePort?: string;
  targetPort?: string;
}

/**
 * Lanes of a BPD diagram or of a sub-process diagram: the classic
 * pool/lane model, completed with empty lanes from the BPMN2 laneSet.
 */
export interface TwxLaneDiagram {
  /** pool/dimension/size@w. */
  poolWidth?: number;
  lanes: TwxLane[];
}

export interface TwxLane extends TwxNamed {
  /** Flow nodes in the lane (attached boundary events included), in document order. */
  nodeIds: string[];
  /**
   * Classic lanes: <height> (undefined when missing or not a positive
   * number). Lanes only the BPMN2 laneSet has: its nodeVisualInfo height.
   */
  height?: number;
  /** Where the lane was read: the classic model, or only the BPMN2 laneSet. */
  source: 'classic' | 'bpmn2';
}

/** Where the classic model puts a node. */
export type TwxClassicPosition =
  /** flowObject/position/location: relative to the top-left of the lane. */
  | { kind: 'inLane'; laneId: string; location: TwxPoint }
  /** attachedEvent of a flowObject: drawn on its host; nodeVisualInfo holds its x,y. */
  | { kind: 'attached'; laneId: string; hostId: string }
  /** Service: item/layoutData (or startPoint/layoutData for the start event), absolute. */
  | { kind: 'absolute'; location: TwxPoint };

/** Diagram data of one node. */
export interface TwxNodeDiagram {
  visual?: TwxVisual;
  classic?: TwxClassicPosition;
}

// ---------------------------------------------------------------------------
// Flow nodes, shared by BPDs and services

/** Fields every flow node has. */
export interface TwxNodeBase extends TwxNamed {
  /** Source element local name, e.g. "callActivity", "formTask". */
  element: string;
  /** Id of the enclosing sub-process, when the node is nested (BPD only). */
  parentId?: string;
  /** Lane of a BPD node (top-level, or of its sub-process diagram). */
  laneId?: string;
  /**
   * The default flow: the `default` attribute (gateways, activities) or
   * extensionElements/default (BPD events).
   */
  defaultFlowId?: string;
  diagram?: TwxNodeDiagram;
}

/**
 * A flow node of a BPD or a service. Where each kind occurs:
 *   event, gateway, script, call, unknown   BPD and services
 *   task, subProcess                        BPD
 *   integration                             service flows
 *   coach                                   client-side human services
 */
export type TwxNode =
  | TwxEventNode
  | TwxGatewayNode
  | TwxScriptNode
  | TwxCallNode
  | TwxTaskNode
  | TwxIntegrationNode
  | TwxCoachNode
  | TwxSubProcessNode
  | TwxUnknownNode;

/**
 * What runs before and after a step. Services write a script
 * (pre/postAssignmentScript); BPD activities write a list of assignments
 * (extensionElements/preAssignment and postAssignment; the classic
 * flowObject/assignment holds the same, assignTime 1 = pre, 2 = post).
 */
export interface TwxPrePost {
  /** Service steps: the pre-assignment script. */
  preAssignment?: TwxScript;
  /** Service steps: the post-assignment script. */
  postAssignment?: TwxScript;
  /** BPD activities: assignments made before the activity, in order. */
  preAssignments?: TwxAssignment[];
  /** BPD activities: assignments made after the activity, in order. */
  postAssignments?: TwxAssignment[];
}

/**
 * One BPD pre- or post-assignment: `target = value`, both JavaScript as
 * written. BAW 8.6.6 writes the target in <from> and the value in <to>, in
 * the BPMN2 and the classic model alike; the reader swaps them.
 */
export interface TwxAssignment {
  /** The variable assigned, e.g. "tw.local.status" (written in <from>). */
  target: string;
  /** The expression assigned (written in <to>). */
  value: string;
}

/** activityExtension: a BPD activity that runs only when its condition holds. */
export interface TwxActivityCondition {
  /** activityExtension@conditional: false means the activity always runs (the script, if any, is kept but not used). */
  enabled: boolean;
  /** conditionScript; undefined when empty. */
  script?: TwxScript;
}

/** Activities that can repeat: calls, tasks, script tasks and sub-processes. */
export interface TwxLoopable {
  /** extensionElements/loopSettings; undefined when the activity runs once. */
  loop?: TwxLoop;
}

/**
 * How an activity repeats. BAW 8.6.6 writes extensionElements/loopSettings
 * (xsi:type tStandardLoopSettings or tMultiInstanceLoopSettings), not the
 * BPMN 2.0 loop elements; the classic flowObject/component holds the same in
 * coded form (see docs/design.md, Loops).
 */
export type TwxLoop = TwxStandardLoop | TwxMultiInstanceLoop | TwxUnknownLoop;

/** tStandardLoopSettings: the activity runs again while a condition holds. */
export interface TwxStandardLoop {
  kind: 'standard';
  /** loopSettings@loopCondition; undefined when empty. */
  condition?: TwxScript;
  /** loopSettings@loopMaximum: an expression for the most runs, as written. */
  maximum?: string;
}

/** tMultiInstanceLoopSettings: several instances of the activity, in sequence or in parallel. */
export interface TwxMultiInstanceLoop {
  kind: 'multiInstance';
  /** loopSettings@sequential; false means the instances run in parallel. */
  isSequential: boolean;
  /** loopSettings@startQuantity: an expression for the number of instances, as written. */
  instances?: string;
  /**
   * loopSettings@miFlowCondition as written: "All" waits for every instance,
   * "Complex" (conditional wait) until completionCondition holds.
   */
  flowCondition?: string;
  /** loopSettings@loopCondition of a "Complex" flow condition; undefined when empty. */
  completionCondition?: TwxScript;
  /** loopSettings@cancelRemainingInstances: when the condition holds, the instances still running are cancelled. */
  cancelRemainingInstances: boolean;
}

/** Loop settings of a form not seen before (another loopSettings type, or the BPMN 2.0 loop elements). */
export interface TwxUnknownLoop {
  kind: 'unknown';
  raw: TwxRawElement;
}

export interface TwxEventNode extends TwxNodeBase, TwxPrePost {
  kind: 'event';
  /** startEvent, endEvent, intermediateCatchEvent, intermediateThrowEvent, boundaryEvent. */
  position: 'start' | 'end' | 'intermediateCatch' | 'intermediateThrow' | 'boundary';
  /** Event definitions, in document order; empty for a plain start or end event. */
  definitions: TwxEventDefinition[];
  /** Boundary events: the node the event is attached to (attachedToRef). */
  attachedToId?: string;
  /** Boundary events: cancelActivity, as written. */
  interrupting?: boolean;
  /** Boundary events: parallelMultiple, as written (BAW: a repeating timer). */
  parallelMultiple?: boolean;
  /** Data the event receives (dataOutputAssociation: a message catch event, an error boundary). */
  outputMappings?: TwxMapping[];
  /** Data the event sends (dataInputAssociation: a message throw event, to the inputs of the UCA's service). */
  inputMappings?: TwxMapping[];
  /** Service end events: extensionElements/endStateId. */
  endStateId?: string;
}

export type TwxEventDefinition =
  | TwxTimerDefinition
  | TwxErrorDefinition
  | TwxMessageDefinition
  | { kind: 'stayOnPage' }
  | { kind: 'postponeTask' }
  | { kind: 'terminate' }
  | { kind: 'unknown'; element: string; raw: TwxRawElement };

/** timerEventDefinition/extensionElements/timerEventSettings, values as written. */
export interface TwxTimerDefinition {
  kind: 'timer';
  /** e.g. "Now". */
  dateType?: string;
  /** e.g. "AfterStart". */
  relativeDirection?: string;
  /** A number or an expression, e.g. "3", "tw.epv.Settings.minutes". */
  relativeTime?: string;
  /** e.g. "Minutes", "Hours", "Days". */
  relativeTimeResolution?: string;
  toleranceInterval?: string;
  toleranceIntervalResolution?: string;
  useCalendar?: string;
}

/** errorEventDefinition/extensionElements/errorEventSettings. */
export interface TwxErrorDefinition {
  kind: 'error';
  /** Catching events: true when every error is caught. */
  catchAll?: boolean;
  /** Error code caught or thrown, e.g. "_WEATHER_TIMEOUT". */
  errorCode?: string;
}

/** ucaMessageEventDefinition: a message sent or received through a UCA. */
export interface TwxMessageDefinition {
  kind: 'message';
  /** attachedUCA: the undercover agent (4.…). */
  uca?: TwxRef;
  /** bpdEventId as written. */
  eventId?: string;
  consumeMessage?: boolean;
  durableSubscription?: boolean;
  /** The event's extensionElements/correlationParameterId: the UCA output that correlates the message. */
  correlationParameterId?: string;
  /** The event's script (correlation and output mapping), when not empty. */
  script?: TwxScript;
}

export interface TwxGatewayNode extends TwxNodeBase {
  kind: 'gateway';
  /** Split and join are told apart only by the number of flows. */
  gatewayType: 'exclusive' | 'inclusive' | 'parallel' | 'eventBased' | 'complex';
  /** eventBasedGateway@eventGatewayType as written, e.g. "Exclusive". */
  eventGatewayType?: string;
  /** eventBasedGateway@instantiate. */
  instantiate?: boolean;
}

/** A script task. */
export interface TwxScriptNode extends TwxNodeBase, TwxPrePost, TwxLoopable {
  kind: 'script';
  /** Undefined when the task has no script text. */
  script?: TwxScript;
  /** BPD: activityExtension. */
  condition?: TwxActivityCondition;
}

/**
 * A call: a BPD activity that calls a service or a BPD (user tasks and
 * system tasks included), or a service step that calls a nested service.
 */
export interface TwxCallNode extends TwxNodeBase, TwxPrePost, TwxLoopable {
  kind: 'call';
  /**
   * extensionElements/activityType as written: "UserTask", "InlineUserTask",
   * "ServiceTask", "SystemTask", "CalledProcess", ...
   */
  activityType?: string;
  /** calledElement; undefined for an inline user task without one. */
  calledElement?: TwxRef;
  mappings: TwxMappings;
  /** User tasks: extensionElements/userTaskSettings. */
  userTask?: TwxUserTaskSettings;
  /** BPD: activityExtension. */
  condition?: TwxActivityCondition;
}

/** userTaskSettings, values as written. */
export interface TwxUserTaskSettings {
  /** activityAssignmentType, e.g. "Lane". */
  assignmentType?: string;
  /** activityPriority/priority, e.g. "Normal". */
  priority?: string;
  /** activityDueDate: its type (e.g. "TimeCalculation"), the value and the unit. */
  dueDate?: { type?: string; value?: string; unit?: string; timeOfDay?: string };
  /** Task subject; may hold a <#= … #> expression. */
  subject?: string;
}

/** A BPMN2 task other than a call or a script (userTask, serviceTask, sendTask, ...). */
export interface TwxTaskNode extends TwxNodeBase, TwxLoopable {
  kind: 'task';
  condition?: TwxActivityCondition;
}

/** A service step that calls an operation of an external service (REST, Web service). */
export interface TwxIntegrationNode extends TwxNodeBase, TwxPrePost {
  kind: 'integration';
  /** extensionElements/externalServiceRefPO: the external service object (1.…, processType 11). */
  externalService: TwxRef;
  /** extensionElements/externalServiceRef as written. */
  externalServiceRef?: string;
  /** operationRef as written; its last ":" part is the operation id. */
  operationRef?: string;
  mappings: TwxMappings;
}

/**
 * A coach of a client-side human service (formTask). The coach's UI is not
 * read: only what a test needs to stand in for a user.
 */
export interface TwxCoachNode extends TwxNodeBase {
  kind: 'coach';
  /** The controls, nested ones included, in document order. */
  controls: TwxCoachControl[];
  /** Boundary events: the outgoing flows a control (a button, ...) fires. */
  boundaryEvents: TwxCoachBoundaryEvent[];
  /** extensionElements/validationStayOnPagePaths as written. */
  validationStayOnPagePaths?: string;
}

/** A control of a coach (layoutItem or contributions). */
export interface TwxCoachControl {
  /** layoutItemId, e.g. "Table1". */
  id: string;
  /** The "@label" configuration option. */
  label?: string;
  /** viewUUID: the coach view (64.…). */
  view?: TwxRef;
  /** Data binding, e.g. "tw.local.orders[]": what the coach writes. */
  binding?: string;
}

/** sequenceFlow/extensionElements/coachEventBinding of a flow leaving a coach. */
export interface TwxCoachBoundaryEvent {
  /** The flow that leaves the coach. */
  flowId: string;
  /** coachEventBinding@id. */
  bindingId?: string;
  /** coachEventPath: the control that fires the event, e.g. "Button1". */
  controlPath?: string;
}

/** A sub-process (element subProcess, adHocSubProcess or transaction); its nodes carry its id as parentId. */
export interface TwxSubProcessNode extends TwxNodeBase, TwxLoopable {
  kind: 'subProcess';
  /** triggeredByEvent: an event sub-process. */
  triggeredByEvent: boolean;
  /**
   * Lanes of the sub-process's own diagram: BAW keeps it as an object of its
   * own, 25.<sub-process id>, with the BPD as parentBpdId. Undefined when the
   * export has none. The nodes inside name these lanes in laneId.
   */
  lanes?: TwxLaneDiagram;
  condition?: TwxActivityCondition;
}

/** A node of a form the model does not know; nothing of it is lost. */
export interface TwxUnknownNode extends TwxNodeBase {
  kind: 'unknown';
  raw: TwxRawElement;
}

/** A sequence flow. */
export interface TwxFlow extends TwxNamed {
  sourceId: string;
  targetId: string;
  /** conditionExpression; undefined when the flow has none. */
  condition?: TwxScript;
  /** True when the source node's `default` names this flow (gateways, and activities and events in BAW). */
  isDefault: boolean;
  /**
   * Service flows: the position in which the gateway tests this flow's
   * condition (classic SwitchCondition/seq, from 1). Undefined for a default
   * flow and in BPDs, whose conditions have no order.
   */
  conditionOrder?: number;
  /** Flows leaving a coach: the boundary event that takes them. */
  coachEvent?: TwxCoachBoundaryEvent;
  visual?: TwxLinkVisual;
}

// ---------------------------------------------------------------------------
// BPD

/**
 * A business process definition (objects/25.*.xml). BAW also keeps the
 * diagram of each sub-process as an object of its own, 25.<sub-process id>,
 * with parentBpdId and no BPMN2 model: its BPD reads it into the
 * sub-process node (TwxSubProcessNode.lanes, and laneId and classic position
 * of the nodes inside); read on its own it is a TwxProcess with hasModel false.
 */
export interface TwxProcess extends TwxNamed {
  kind: 'bpd';
  /** False when the object holds no readable BPMN2 model (see issues), e.g. a sub-process diagram object. */
  hasModel: boolean;
  /** parentBpdId: the BPD a sub-process diagram object belongs to. */
  parentBpdId?: string;
  /** Id of the BPMN2 process element (usually the object id). */
  bpmnId?: string;
  /** Classic bpd/description, when the BPMN2 process has no documentation. */
  description?: HtmlFragment;
  inputs: TwxParameter[];
  outputs: TwxParameter[];
  variables: TwxVariable[];
  /** EPVs the BPD uses (ioSpecification/extensionElements/epvProcessLinks, else the classic pool/epv). */
  epvs: TwxRef[];
  /** Every flow node, nested ones included (parentId names the sub-process). */
  nodes: TwxNode[];
  /** Every sequence flow, nested ones included, in document order (a BPD's conditions have no test order). */
  flows: TwxFlow[];
  /** Lanes; undefined when the export has no diagram for the BPD. */
  lanes?: TwxLaneDiagram;
}

// ---------------------------------------------------------------------------
// Services

/** processType of a service object, by name. */
export type TwxServiceType =
  | 'serviceFlow' // 12
  | 'clientSideHumanService' // 10
  | 'externalService' // 11 (REST, Web service)
  | 'ucaService' // 9
  | 'deploymentService' // 13
  | 'heritageHumanService' // 3
  | 'unknown';

/** A service object (objects/1.*.xml). */
export interface TwxService extends TwxNamed {
  kind: 'service';
  serviceType: TwxServiceType;
  /** processType as written, e.g. "12". */
  processType?: string;
  /** Classic process/description. */
  description?: HtmlFragment;
  /** globalUserTask isShadow: the hidden UI BAW generates for an inline user task. */
  isShadow?: boolean;
  inputs: TwxParameter[];
  outputs: TwxParameter[];
  /** Private variables. */
  variables: TwxVariable[];
  /** EPVs the service uses (EPV_PROCESS_LINK). */
  epvs: TwxRef[];
  /** Steps; empty when the export holds no BPMN2 model for the service. */
  nodes: TwxNode[];
  /** Sequence flows in document order; the test order of conditions is TwxFlow.conditionOrder. */
  flows: TwxFlow[];
  /** False when the export holds no BPMN2 model for the service (see issues). */
  hasModel: boolean;
  /** External services: the operations their interface declares. */
  operations?: TwxOperation[];
  /** Classic startPoint/layoutData. */
  startPoint?: TwxPoint;
}

/** An operation of an external service (interface/operation). */
export interface TwxOperation {
  id: string;
  name: string;
  /** extensionElements/businessSignature input and output. */
  inputs: TwxParameter[];
  outputs: TwxParameter[];
}

// ---------------------------------------------------------------------------
// Environment: EPVs, environment variables, UCAs

/** An exposed process value (objects/21.*.xml). */
export interface TwxEpv extends TwxNamed {
  kind: 'epv';
  variables: TwxEpvVariable[];
}

/** epv/EPV_VAR. */
export interface TwxEpvVariable {
  /** epvVarId. */
  id: string;
  /** varName: the name scripts use (tw.epv.<epv>.<varName>). */
  name: string;
  /** variableTypeRef. */
  type?: TwxRef;
  /** defaultValue as written: literal text read by the variable's type (not JavaScript, unlike TwxVariable.defaultValue). */
  defaultValue?: string;
  seq?: number;
}

/** An environment variable set (objects/62.*.xml). */
export interface TwxEnvironmentVariableSet extends TwxNamed {
  kind: 'environmentVariables';
  variables: TwxEnvironmentVariable[];
}

/** environmentVariableSet/envVar. */
export interface TwxEnvironmentVariable {
  /** envVarId. */
  id: string;
  /** envVar@name: the name scripts use (tw.env.<name>). */
  name: string;
  /** defaultValue as written: literal text, not JavaScript; often empty when environmentValues are set. */
  defaultValue?: string;
  /** envVarTypeId as written: 2106.0 plain, 2106.11 REST server definition (JSON), 2106.14 REST binding. */
  typeId?: string;
  /** envVarDefault: the value per environment type (development, test, ...). */
  environmentValues?: TwxEnvironmentValue[];
  documentation?: HtmlFragment;
}

/** environmentVariableSet/envVar/envVarDefault. */
export interface TwxEnvironmentValue {
  /** envTypeId as written: which environment the value is for. */
  environmentTypeId: string;
  /** value as written: literal text. */
  value?: string;
}

/** An undercover agent (objects/4.*.xml). A test stubs it; it never runs. */
export interface TwxUca extends TwxNamed {
  kind: 'uca';
  enabled: boolean;
  /** processRef: the service it runs. */
  service?: TwxRef;
  /** How it is started. */
  trigger: TwxUcaTrigger;
  /** ucaEventTypeRef as written. */
  eventTypeRef?: string;
  /** implementationType as written. */
  implementationType?: string;
  /** queue as written. */
  queue?: string;
}

/**
 * How a UCA starts, from underCoverAgent/schedType: "2" is On Event
 * (message), "1" is Time Elapsed (scheduled); ucaEventTypeRef agrees
 * (2115.1, 2115.0). Values as written.
 */
export type TwxUcaTrigger =
  | {
      kind: 'message';
      /** schedEventName as written. */
      eventName?: string;
    }
  | {
      kind: 'scheduled';
      /** freqType, and the minute/hour/day/month lists, as written (their codes are not decoded). */
      frequency?: string;
      minutes?: string;
      hours?: string;
      days?: string;
      months?: string;
    }
  | { kind: 'unknown'; schedType?: string };
