// Conversions from twx-kit's raw model to Lanescope's model, shared by the
// BPD and service converters: scripts (line ends normalised), parameters and
// variables (type names resolved), and call mappings joined with the callee's
// signature, with the warnings the viewer shows.

import type { TwxLoop, TwxMapping, TwxMappings, TwxParameter, TwxScript, TwxVariable } from 'twx-kit/core';
import type { ActivityLoop, DataMapping, DataParameter, ProcessVariable, Script } from '../model/model';
import type { CalleeInfo, TwxConversion } from './context';

/**
 * Children of process and subProcess that are not flow nodes. twx-kit reads
 * property, dataObjectReference, dataStoreReference and group as unknown
 * nodes; the viewer leaves them out, as it always has.
 */
export const NON_FLOW_ELEMENTS = new Set([
  'documentation', 'extensionElements', 'ioSpecification', 'laneSet', 'dataObject', 'resourceRole',
  'incoming', 'outgoing', 'dataObjectReference', 'dataStoreReference', 'property', 'textAnnotation',
  'association', 'group', 'dataInput', 'dataOutput', 'inputSet', 'outputSet', 'dataInputAssociation',
  'dataOutputAssociation', 'standardLoopCharacteristics', 'multiInstanceLoopCharacteristics', 'auditing',
  'monitoring', 'htmlHeaderTag',
]);

/** A script as the viewer shows it: CRLF → LF, not trimmed; undefined when blank. */
export function toScript(script: TwxScript | undefined): Script | undefined {
  if (!script) return undefined;
  const text = script.text.replace(/\r\n?/g, '\n');
  if (text.trim().length === 0) return undefined;
  return script.language ? { language: script.language, text } : { text };
}

/**
 * How an activity repeats, as the viewer shows it: expressions as written
 * (blank ones left out), conditions with line ends normalised. Loop settings
 * of an unknown form keep only their type (xsi:type, else the element name).
 */
export function toLoop(loop: TwxLoop | undefined): ActivityLoop | undefined {
  if (!loop) return undefined;
  const expression = (text: string | undefined) => (text !== undefined && text.trim().length > 0 ? text : undefined);
  switch (loop.kind) {
    case 'standard': {
      const out: ActivityLoop = { kind: 'standard' };
      const maximum = expression(loop.maximum);
      const condition = toScript(loop.condition)?.text;
      if (maximum !== undefined) out.maximum = maximum;
      if (condition !== undefined) out.condition = condition;
      return out;
    }
    case 'multiInstance': {
      const out: ActivityLoop = { kind: 'multiInstance', sequential: loop.isSequential };
      const instances = expression(loop.instances);
      const flowCondition = expression(loop.flowCondition);
      const completion = toScript(loop.completionCondition)?.text;
      if (instances !== undefined) out.instances = instances;
      if (flowCondition !== undefined) out.flowCondition = flowCondition;
      if (completion !== undefined) out.completionCondition = completion;
      out.cancelRemaining = loop.cancelRemainingInstances;
      return out;
    }
    default:
      return { kind: 'unknown', type: loop.raw.attrs.type || loop.raw.name };
  }
}

/** A parameter with its type name. */
export function toDataParameter(p: TwxParameter, ctx: TwxConversion): DataParameter {
  const param: DataParameter = { id: p.id, name: p.name, isCollection: p.isList };
  if (p.type) {
    param.typeRef = p.type.raw;
    const typeName = ctx.typeName(p.type.raw);
    if (typeName) param.typeName = typeName;
  }
  return param;
}

/** A variable with its type name; its default trimmed. */
export function toVariable(v: TwxVariable, ctx: TwxConversion): ProcessVariable {
  const variable: ProcessVariable = { name: v.name, isCollection: v.isList, tracked: v.tracked === true };
  if (v.type) {
    variable.typeRef = v.type.raw;
    const typeName = ctx.typeName(v.type.raw);
    if (typeName) variable.typeName = typeName;
  }
  if (v.hasDefault && v.defaultValue !== undefined) variable.defaultValue = v.defaultValue.trim();
  return variable;
}

/** The inputs or outputs of a callee's signature, as data parameters. */
export function parametersOf(callee: CalleeInfo, direction: 'input' | 'output'): DataParameter[] {
  return callee.parameters
    .filter((p) => p.direction === direction)
    .map((p) => {
      const param: DataParameter = { id: p.id, name: p.name, isCollection: p.isList };
      if (p.typeRef) param.typeRef = p.typeRef;
      if (p.typeName) param.typeName = p.typeName;
      return param;
    });
}

export interface CallMappings {
  inputMappings?: DataMapping[];
  outputMappings?: DataMapping[];
}

/**
 * Data mappings of a call: one entry per parameter of the callee (mapped or
 * not), then any association to a parameter the signature does not list
 * (all of them when the callee is not in the export).
 */
export function callMappings(
  raw: TwxMappings,
  inputs: DataParameter[],
  outputs: DataParameter[],
  calleeKnown: boolean,
  label: string,
  warnings: string[],
): CallMappings {
  const out: CallMappings = {};
  const inputMappings = join(inputs, associations(raw.inputs, 'input', label, warnings), calleeKnown, 'input', label, warnings);
  const outputMappings = join(outputs, associations(raw.outputs, 'output', label, warnings), calleeKnown, 'output', label, warnings);
  if (inputMappings.length > 0) out.inputMappings = inputMappings;
  if (outputMappings.length > 0) out.outputMappings = outputMappings;
  return out;
}

interface Association {
  parameterId: string;
  value: string;
  literal: boolean;
  /** Parameter name from the other side of the assignment (tw.inputs.<name>, tw.outputs.<name>). */
  nameHint?: string;
}

const MAPPING_MODES = new Set(['simple', 'literal']);
/** A literal text mapping: two double quotes on each side. */
const QUOTED_LITERAL = /^""([\s\S]*)""$/;

function associations(mappings: TwxMapping[], direction: 'input' | 'output', label: string, warnings: string[]): Association[] {
  const out: Association[] = [];
  for (const m of mappings) {
    if (m.kind !== 'mapped') {
      warnings.push(`${label}: an ${direction} mapping of an unknown form is not shown.`);
      continue;
    }
    const mode = m.mappingMode;
    if (mode !== undefined && !MAPPING_MODES.has(mode)) {
      warnings.push(`${label}: the ${direction} mapping of parameter ${m.parameterId} has the unknown mapping mode "${mode}" and is not shown.`);
      continue;
    }
    const raw = m.value.trim();
    if (raw.length === 0) {
      warnings.push(`${label}: the ${direction} mapping of parameter ${m.parameterId} is empty.`);
    }
    const quoted = direction === 'input' ? QUOTED_LITERAL.exec(raw) : null;
    const hint =
      m.counterpart !== undefined
        ? new RegExp(`^tw\\.${direction === 'input' ? 'inputs' : 'outputs'}\\.([A-Za-z_$][\\w$]*)$`).exec(m.counterpart.trim())
        : null;
    out.push({
      parameterId: m.parameterId,
      value: quoted ? quoted[1] : raw,
      literal: quoted !== null || mode === 'literal',
      ...(hint ? { nameHint: hint[1] } : {}),
    });
  }
  return out;
}

function join(
  params: DataParameter[],
  assocs: Association[],
  calleeKnown: boolean,
  direction: 'input' | 'output',
  label: string,
  warnings: string[],
): DataMapping[] {
  const byId = new Map<string, Association>();
  for (const a of assocs) {
    if (byId.has(a.parameterId)) {
      warnings.push(`${label}: parameter ${a.parameterId} has more than one ${direction} mapping; only the first is shown.`);
      continue;
    }
    byId.set(a.parameterId, a);
  }
  const used = new Set<string>();
  const out: DataMapping[] = params.map((p) => {
    const a = byId.get(p.id);
    const parameter = p.name || p.id;
    if (!a) return { parameterId: p.id, parameter, mapped: false, literal: false };
    used.add(p.id);
    return { parameterId: p.id, parameter, value: a.value, mapped: true, literal: a.literal };
  });
  for (const [id, a] of byId) {
    if (used.has(id)) continue;
    if (calleeKnown) {
      warnings.push(`${label}: the ${direction} mapping of parameter ${id} names no ${direction} of the called element.`);
    }
    out.push({ parameterId: id, parameter: a.nameHint ?? id, value: a.value, mapped: true, literal: a.literal });
  }
  return out;
}
