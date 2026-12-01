// Element readers shared by the BPD and service readers: the BPMN2 elements
// a BPD (escaped bpmn2Data) and a service (real bpmn2Model or coachflow
// elements) write the same way. Everything is read as written into the raw
// model. Verified on BAW 8.6.6 exports.
//
//   script task       scriptTask@scriptFormat, script (text exactly as parsed)
//   call mappings     dataInputAssociation (targetRef = callee parameter id,
//                     assignment/from = value) and dataOutputAssociation
//                     (sourceRef, assignment/to = target); an unmapped
//                     parameter has no association at all (see withNotMapped).
//                     A literal is written ""text"" (mappingMode "literal").
//   parameters        ioSpecification dataInput / dataOutput; classic
//                     processParameter (seq, defaults) merged by id
//   variables         dataObject; classic processVariable merged by id
//   loops             extensionElements/loopSettings (see docs/design.md, Loops)
//   activity condition extensionElements/activityExtension@conditional, conditionScript

import type {
  TwxActivityCondition,
  TwxIssue,
  TwxLoop,
  TwxMapping,
  TwxMappings,
  TwxParameter,
  TwxScript,
  TwxScriptKind,
  TwxVariable,
} from './model';
import { parseRef } from './resolver';
import { attr, child, childText, children, textContent, type XmlElement } from './xml';

/** Script text of a script task as parsed (entities decoded; line ends and tabs kept); undefined when it has none. */
export function readScript(el: XmlElement, kind: TwxScriptKind): TwxScript | undefined {
  const script = child(el, 'script');
  if (!script) return undefined;
  const text = textContent(script);
  if (text.length === 0) return undefined;
  const language = attr(el, 'scriptFormat');
  return language ? { kind, language, text } : { kind, text };
}

/** A script held as the text of an element (pre/post assignment scripts); undefined when nil or empty. */
export function readScriptText(el: XmlElement | undefined, kind: TwxScriptKind): TwxScript | undefined {
  if (!el || el.attrs.nil === 'true' || el.attrs.isNull === 'true') return undefined;
  const text = textContent(el);
  return text.trim().length > 0 ? { kind, text } : undefined;
}

/** Input and output mappings of an activity or event, as written, in document order. */
export function readMappings(el: XmlElement): TwxMappings {
  return { inputs: associations(el, 'input'), outputs: associations(el, 'output') };
}

/** The data associations of one direction (dataInputAssociation or dataOutputAssociation). */
export function associations(el: XmlElement, direction: 'input' | 'output'): TwxMapping[] {
  const tag = direction === 'input' ? 'dataInputAssociation' : 'dataOutputAssociation';
  const refTag = direction === 'input' ? 'targetRef' : 'sourceRef';
  const valueTag = direction === 'input' ? 'from' : 'to';
  const otherTag = direction === 'input' ? 'to' : 'from';
  return children(el, tag).map((assoc): TwxMapping => {
    const parameterId = childText(assoc, refTag);
    const assignments = children(assoc, 'assignment');
    const assignment = assignments[0];
    const valueEl = child(assignment, valueTag);
    if (!parameterId || assignments.length !== 1 || !valueEl) {
      return { kind: 'unsupported', ...(parameterId ? { parameterId } : {}), raw: assoc };
    }
    const mapping: TwxMapping = { kind: 'mapped', parameterId, value: textContent(valueEl) };
    const mode = childText(child(assignment, 'extensionElements'), 'mappingMode');
    if (mode !== undefined) mapping.mappingMode = mode;
    const other = child(assignment, otherTag);
    if (other) mapping.counterpart = textContent(other);
    const valueType = attr(valueEl, 'evaluatesToTypeRef');
    if (valueType) mapping.valueType = parseRef(valueType);
    return mapping;
  });
}

/**
 * Joins the mappings of a call with the callee's signature: one entry per
 * parameter in signature order (its first mapping, or `notMapped`), then the
 * mappings no parameter took (a second mapping of a parameter, a parameter
 * the signature does not list, an unsupported form), in document order.
 * The export writes nothing for an unmapped parameter; a runner passes null.
 */
export function withNotMapped(mappings: readonly TwxMapping[], signature: ReadonlyArray<{ id: string }>): TwxMapping[] {
  const first = new Map<string, TwxMapping>();
  for (const m of mappings) {
    if (m.kind === 'mapped' && !first.has(m.parameterId)) first.set(m.parameterId, m);
  }
  const used = new Set<TwxMapping>();
  const out: TwxMapping[] = signature.map((p) => {
    const m = first.get(p.id);
    if (!m) return { kind: 'notMapped', parameterId: p.id };
    used.add(m);
    return m;
  });
  for (const m of mappings) if (!used.has(m)) out.push(m);
  return out;
}

/** A literal mapping: Process Designer's ""text"" form or mappingMode "literal". */
export function isLiteralMapping(mapping: TwxMapping): boolean {
  return mapping.kind === 'mapped' && (mapping.mappingMode === 'literal' || /^""[\s\S]*""$/.test(mapping.value.trim()));
}

/** dataInput / dataOutput of an ioSpecification. */
export function readParameter(el: XmlElement, direction: 'input' | 'output'): TwxParameter {
  const param: TwxParameter = {
    id: attr(el, 'id') ?? '',
    name: el.attrs.name ?? '',
    direction,
    isList: attr(el, 'isCollection') === 'true',
    hasDefault: false,
  };
  const type = attr(el, 'itemSubjectRef');
  if (type) param.type = parseRef(type);
  return param;
}

/** Inputs and outputs of the ioSpecification directly below `container`, in document order. */
export function readIoParameters(container: XmlElement | undefined): { inputs: TwxParameter[]; outputs: TwxParameter[] } {
  const io = child(container, 'ioSpecification');
  return {
    inputs: children(io, 'dataInput').map((p) => readParameter(p, 'input')),
    outputs: children(io, 'dataOutput').map((p) => readParameter(p, 'output')),
  };
}

/** A dataObject as a variable: type, list, tracking, and the default its own extensionElements hold. */
export function readVariable(obj: XmlElement): TwxVariable {
  const extensions = child(obj, 'extensionElements');
  const variable: TwxVariable = {
    id: attr(obj, 'id') ?? '',
    name: obj.attrs.name ?? '',
    isList: attr(obj, 'isCollection') === 'true',
    hasDefault: false,
  };
  const type = attr(obj, 'itemSubjectRef');
  if (type) variable.type = parseRef(type);
  if (child(extensions, 'trackedField') !== undefined) variable.tracked = true;
  const def = child(extensions, 'defaultValue');
  if (def && attr(def, 'useDefault') === 'true') {
    variable.hasDefault = true;
    variable.defaultValue = textContent(def);
  }
  return variable;
}

/** A classic parameter (processParameter, bpdParameter): parameterType 1 input, 2 output, others (3: an error) none. */
export function readClassicParameter(el: XmlElement, idElement: string): TwxParameter | undefined {
  const type = childText(el, 'parameterType');
  if (type !== '1' && type !== '2') return undefined;
  const param: TwxParameter = {
    id: childText(el, idElement) ?? '',
    name: attr(el, 'name') ?? childText(el, 'name') ?? '',
    direction: type === '2' ? 'output' : 'input',
    isList: childText(el, 'isArrayOf')?.toLowerCase() === 'true',
    hasDefault: childText(el, 'hasDefault')?.toLowerCase() === 'true',
  };
  const classId = childText(el, 'classId');
  if (classId) param.type = parseRef(classId);
  if (param.hasDefault) param.defaultValue = childText(el, 'defaultValue') ?? '';
  const seq = Number(childText(el, 'seq'));
  if (childText(el, 'seq') !== undefined && Number.isFinite(seq)) param.seq = seq;
  return param;
}

/** Classic parameters in signature order: by seq, then document order. */
export function classicSignature(elements: XmlElement[], idElement: string): TwxParameter[] {
  return elements
    .map((el, index) => ({ param: readClassicParameter(el, idElement), index }))
    .filter((p): p is { param: TwxParameter; index: number } => p.param !== undefined)
    .sort((a, b) => (a.param.seq ?? a.index) - (b.param.seq ?? b.index) || a.index - b.index)
    .map((p) => p.param);
}

/**
 * Merges classic parameters into the BPMN2 ones by id (decision 5): the
 * classic model wins for seq and the default. A classic parameter BPMN2 does
 * not have is reported, not added (the BPMN2 list is the signature a flow
 * reads).
 */
export function mergeClassicParameters(
  bpmn: TwxParameter[],
  classic: TwxParameter[],
  report: (issue: Omit<TwxIssue, 'objectId'>) => void,
): TwxParameter[] {
  const byId = new Map(classic.map((p) => [p.id, p]));
  const merged = bpmn.map((p) => {
    const c = byId.get(p.id);
    if (!c) return p;
    byId.delete(p.id);
    const out: TwxParameter = { ...p, hasDefault: c.hasDefault };
    delete out.defaultValue;
    if (c.defaultValue !== undefined) out.defaultValue = c.defaultValue;
    if (c.seq !== undefined) out.seq = c.seq;
    return out;
  });
  for (const c of byId.values()) {
    report({ code: 'model-mismatch', message: `The classic parameter ${c.id} has no BPMN2 counterpart.`, elementId: c.id });
  }
  return merged;
}

/** A classic process variable (service processVariable): id, default and transient flag. */
export interface ClassicVariable {
  id: string;
  hasDefault: boolean;
  defaultValue?: string;
  transient: boolean;
}

export function readClassicVariable(el: XmlElement): ClassicVariable {
  const hasDefault = childText(el, 'hasDefault')?.toLowerCase() === 'true';
  return {
    id: childText(el, 'processVariableId') ?? '',
    hasDefault,
    ...(hasDefault ? { defaultValue: childText(el, 'defaultValue') ?? '' } : {}),
    transient: childText(el, 'isTransient')?.toLowerCase() === 'true',
  };
}

/** Merges classic variables into the BPMN2 ones by id: the classic default and transient flag win. */
export function mergeClassicVariables(
  bpmn: TwxVariable[],
  classic: ClassicVariable[],
  report: (issue: Omit<TwxIssue, 'objectId'>) => void,
): TwxVariable[] {
  const byId = new Map(classic.filter((c) => c.id).map((c) => [c.id, c]));
  const merged = bpmn.map((v) => {
    const c = byId.get(v.id);
    if (!c) return v;
    byId.delete(c.id);
    const out: TwxVariable = { ...v, hasDefault: c.hasDefault, transient: c.transient };
    delete out.defaultValue;
    if (c.defaultValue !== undefined) out.defaultValue = c.defaultValue;
    return out;
  });
  for (const c of byId.values()) {
    report({ code: 'model-mismatch', message: `The classic variable ${c.id} has no BPMN2 counterpart.`, elementId: c.id });
  }
  return merged;
}

/** extensionElements/loopSettings, or a BPMN 2.0 loop element (kept as unknown); undefined when the activity runs once. */
export function readLoop(el: XmlElement): TwxLoop | undefined {
  const settings = child(child(el, 'extensionElements'), 'loopSettings');
  const bpmnLoop = child(el, 'standardLoopCharacteristics') ?? child(el, 'multiInstanceLoopCharacteristics');
  if (!settings) return bpmnLoop ? { kind: 'unknown', raw: bpmnLoop } : undefined;
  const type = attr(settings, 'type');
  const condition = attr(settings, 'loopCondition');
  if (type?.endsWith('tStandardLoopSettings')) {
    const loop: TwxLoop = { kind: 'standard' };
    if (condition) loop.condition = { kind: 'loopCondition', text: condition };
    const maximum = attr(settings, 'loopMaximum');
    if (maximum !== undefined) loop.maximum = maximum;
    return loop;
  }
  if (type?.endsWith('tMultiInstanceLoopSettings')) {
    const loop: TwxLoop = {
      kind: 'multiInstance',
      isSequential: attr(settings, 'sequential') === 'true',
      cancelRemainingInstances: attr(settings, 'cancelRemainingInstances') === 'true',
    };
    const instances = attr(settings, 'startQuantity');
    const flowCondition = attr(settings, 'miFlowCondition');
    if (instances !== undefined) loop.instances = instances;
    if (flowCondition !== undefined) loop.flowCondition = flowCondition;
    if (condition) loop.completionCondition = { kind: 'completionCondition', text: condition };
    return loop;
  }
  return { kind: 'unknown', raw: settings };
}

/** extensionElements/activityExtension: @conditional and conditionScript; undefined when the activity has none. */
export function readActivityCondition(el: XmlElement): TwxActivityCondition | undefined {
  const ext = child(child(el, 'extensionElements'), 'activityExtension');
  if (!ext) return undefined;
  const out: TwxActivityCondition = { enabled: attr(ext, 'conditional') === 'true' };
  const script = child(ext, 'conditionScript');
  const text = script ? textContent(script) : '';
  if (text.trim().length > 0) out.script = { kind: 'activityCondition', text };
  return out;
}

/** Documentation children of an element, joined as BAW stores them (HTML fragments); undefined when it has none. */
export function readDocumentation(el: XmlElement | undefined): string | undefined {
  const docs = children(el, 'documentation');
  return docs.length > 0 ? docs.map(textContent).join('\n\n') : undefined;
}
