// Readers of the objects that hold data and settings rather than a flow,
// verified on BAW 8.6.6 exports:
//
//   business object   objects/12.*  twClass: type, shared, isShadow, description;
//                                   definition/property (classRef, arrayProperty,
//                                   propertyRequired, propertyHidden, propertyDefault)
//   EPV               objects/21.*  epv/EPV_VAR (epvVarId, varName, variableTypeRef,
//                                   defaultValue, seq)
//   environment       objects/62.*  environmentVariableSet/envVar@name (envVarId,
//   variables                       envVarTypeId, defaultValue, envVarDefault per
//                                   environment type)
//   UCA               objects/4.*   underCoverAgent: schedType 2 On Event (message),
//                                   1 Time Elapsed (scheduled); freqType and the
//                                   minute/hour/day/month lists kept raw
//
// Each returns undefined when the file's root holds no element of its kind.
// EPV and environment variable values are literal text, kept exactly as
// written (not trimmed, not JavaScript).

import type {
  TwxBusinessObject,
  TwxEnvironmentValue,
  TwxEnvironmentVariable,
  TwxEnvironmentVariableSet,
  TwxEpv,
  TwxEpvVariable,
  TwxField,
  TwxUca,
  TwxUcaTrigger,
} from './model';
import { parseRef } from './resolver';
import { attr, child, childText, children, first, textContent, type XmlElement } from './xml';

/** The typed element of an object file: <teamworks><name …>. */
function typed(root: XmlElement, name: string): XmlElement | undefined {
  return child(root, name) ?? first(root, name);
}

/** The text of a child exactly as written (not trimmed); undefined when it is missing or null. */
function literal(parent: XmlElement | undefined, name: string): string | undefined {
  const c = child(parent, name);
  return c && c.attrs.isNull !== 'true' ? textContent(c) : undefined;
}

const isTrue = (value: string | undefined) => value?.toLowerCase() === 'true';

function seqOf(el: XmlElement): number | undefined {
  const text = childText(el, 'seq');
  const seq = Number(text);
  return text !== undefined && Number.isFinite(seq) ? seq : undefined;
}

/** A business object (twClass). */
export function readBusinessObject(root: XmlElement, objectId: string): TwxBusinessObject | undefined {
  const cls = typed(root, 'twClass');
  if (!cls) return undefined;
  const out: TwxBusinessObject = { kind: 'businessObject', id: attr(cls, 'id') ?? objectId, name: attr(cls, 'name') ?? '', fields: [] };
  const documentation = childText(cls, 'description');
  const classType = childText(cls, 'type');
  const shared = childText(cls, 'shared');
  const shadow = childText(cls, 'isShadow');
  if (documentation !== undefined) out.documentation = documentation;
  if (classType !== undefined) out.classType = classType;
  if (shared !== undefined) out.isShared = isTrue(shared);
  if (shadow !== undefined) out.isShadow = isTrue(shadow);
  out.fields = children(child(cls, 'definition'), 'property').map((p) => {
    const field: TwxField = {
      name: childText(p, 'name') ?? '',
      isList: isTrue(childText(p, 'arrayProperty')),
      required: isTrue(childText(p, 'propertyRequired')),
      hidden: isTrue(childText(p, 'propertyHidden')),
    };
    const type = childText(p, 'classRef');
    const defaultValue = literal(p, 'propertyDefault');
    const description = childText(p, 'description');
    if (type) field.type = parseRef(type);
    if (defaultValue !== undefined) field.defaultValue = defaultValue;
    if (description !== undefined) field.documentation = description;
    return field;
  });
  return out;
}

/** An exposed process value (epv) and its variables in seq order. */
export function readEpv(root: XmlElement, objectId: string): TwxEpv | undefined {
  const epv = typed(root, 'epv');
  if (!epv) return undefined;
  const out: TwxEpv = { kind: 'epv', id: attr(epv, 'id') ?? objectId, name: attr(epv, 'name') ?? '', variables: [] };
  const documentation = childText(epv, 'description');
  if (documentation !== undefined) out.documentation = documentation;
  out.variables = children(epv, 'EPV_VAR')
    .map((v, index) => {
      const variable: TwxEpvVariable = { id: childText(v, 'epvVarId') ?? '', name: childText(v, 'varName') ?? childText(v, 'name') ?? '' };
      const type = childText(v, 'variableTypeRef');
      const defaultValue = literal(v, 'defaultValue');
      const seq = seqOf(v);
      if (type) variable.type = parseRef(type);
      if (defaultValue !== undefined) variable.defaultValue = defaultValue;
      if (seq !== undefined) variable.seq = seq;
      return { variable, index };
    })
    .sort((a, b) => (a.variable.seq ?? a.index) - (b.variable.seq ?? b.index) || a.index - b.index)
    .map((v) => v.variable);
  return out;
}

/** An environment variable set and the value of each variable per environment type. */
export function readEnvironmentVariables(root: XmlElement, objectId: string): TwxEnvironmentVariableSet | undefined {
  const set = typed(root, 'environmentVariableSet');
  if (!set) return undefined;
  const out: TwxEnvironmentVariableSet = { kind: 'environmentVariables', id: attr(set, 'id') ?? objectId, name: attr(set, 'name') ?? '', variables: [] };
  const documentation = childText(set, 'description');
  if (documentation !== undefined) out.documentation = documentation;
  out.variables = children(set, 'envVar').map((v) => {
    const variable: TwxEnvironmentVariable = { id: childText(v, 'envVarId') ?? '', name: attr(v, 'name') ?? '' };
    const defaultValue = literal(v, 'defaultValue');
    const typeId = childText(v, 'envVarTypeId');
    const description = childText(v, 'description');
    if (defaultValue !== undefined) variable.defaultValue = defaultValue;
    if (typeId !== undefined) variable.typeId = typeId;
    const values = children(v, 'envVarDefault').map((d) => {
      const value: TwxEnvironmentValue = { environmentTypeId: childText(d, 'envTypeId') ?? '' };
      const text = literal(d, 'value');
      if (text !== undefined) value.value = text;
      return value;
    });
    if (values.length > 0) variable.environmentValues = values;
    if (description !== undefined) variable.documentation = description;
    return variable;
  });
  return out;
}

/** An undercover agent: what starts it (schedType) and the service it runs. */
export function readUca(root: XmlElement, objectId: string): TwxUca | undefined {
  const uca = typed(root, 'underCoverAgent');
  if (!uca) return undefined;
  const out: TwxUca = {
    kind: 'uca',
    id: attr(uca, 'id') ?? objectId,
    name: attr(uca, 'name') ?? '',
    enabled: isTrue(childText(uca, 'isEnabled')),
    trigger: ucaTrigger(uca),
  };
  const documentation = childText(uca, 'description');
  const service = childText(uca, 'processRef');
  const eventTypeRef = childText(uca, 'ucaEventTypeRef');
  const implementationType = childText(uca, 'implementationType');
  const queue = childText(uca, 'queue');
  if (documentation !== undefined) out.documentation = documentation;
  if (service) out.service = parseRef(service);
  if (eventTypeRef !== undefined) out.eventTypeRef = eventTypeRef;
  if (implementationType !== undefined) out.implementationType = implementationType;
  if (queue !== undefined) out.queue = queue;
  return out;
}

/** schedType "2" → message (On Event), "1" → scheduled (Time Elapsed), anything else unknown. */
function ucaTrigger(uca: XmlElement): TwxUcaTrigger {
  const schedType = childText(uca, 'schedType');
  if (schedType === '2') {
    const eventName = childText(uca, 'schedEventName');
    return { kind: 'message', ...(eventName !== undefined ? { eventName } : {}) };
  }
  if (schedType === '1') {
    const trigger: Extract<TwxUcaTrigger, { kind: 'scheduled' }> = { kind: 'scheduled' };
    const fields = [
      ['frequency', 'freqType'],
      ['minutes', 'minuteList'],
      ['hours', 'hourList'],
      ['days', 'dayList'],
      ['months', 'monthList'],
    ] as const;
    for (const [field, tag] of fields) {
      const value = childText(uca, tag);
      if (value !== undefined) trigger[field] = value;
    }
    return trigger;
  }
  return { kind: 'unknown', ...(schedType !== undefined ? { schedType } : {}) };
}
