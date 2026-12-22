// The data mappings of a call node (a nested service call in a service flow,
// a BPD activity that calls a service or a BPD), as tw-mock reads them: each
// input with the callee's parameter name and what is passed (a JavaScript
// expression, a literal, or nothing: notMapped, passed as null), and each
// output with the tw.local target it is written to.
//
// Parameter names come from the callee's signature when the export (or a
// packed toolkit) holds it, else from the counterpart BAW writes
// ("tw.inputs.amount" → amount), else the parameter id.

import { isLiteralMapping, withNotMapped, type TwxMapping, type TwxNode, type TwxProcess, type TwxService } from 'twx-kit';

/** One input of a call. */
export interface CallInput {
  name: string;
  parameterId?: string;
  /** expression: JavaScript in the caller's context; literal: text as written; notMapped: null; unsupported: not passed (a warning). */
  kind: 'expression' | 'literal' | 'notMapped' | 'unsupported';
  /** The expression, or the literal's text (without Process Designer's doubled quotes). */
  value?: string;
}

/** One output of a call: written to `target` (in the caller) when the test gives a value for it. */
export interface CallOutput {
  name: string;
  parameterId?: string;
  /** As written, e.g. "tw.local.amount3". */
  target: string;
}

export type CallNode = Extract<TwxNode, { kind: 'call' }>;

/** The inputs (in the callee's signature order when it is known, the unmapped ones as notMapped) and outputs of a call node. */
export function callMappingsOf(node: CallNode, callee?: TwxService | TwxProcess): { inputs: CallInput[]; outputs: CallOutput[] } {
  const signatureIn = callee?.inputs ?? [];
  const signatureOut = callee?.outputs ?? [];
  const nameOf = (m: TwxMapping, signature: ReadonlyArray<{ id: string; name: string }>) => {
    const id = m.parameterId;
    const declared = id !== undefined ? signature.find((p) => p.id === id)?.name : undefined;
    if (declared) return declared;
    const counterpart = m.kind === 'mapped' ? m.counterpart?.trim() : undefined;
    const last = counterpart ? /([A-Za-z_$][\w$]*)\s*$/.exec(counterpart)?.[1] : undefined;
    return last ?? id ?? '?';
  };
  const mappedIn = callee ? withNotMapped(node.mappings.inputs, signatureIn) : node.mappings.inputs;
  const inputs = mappedIn.map((m): CallInput => {
    const name = nameOf(m, signatureIn);
    const base = { name, ...(m.parameterId !== undefined ? { parameterId: m.parameterId } : {}) };
    if (m.kind === 'notMapped') return { ...base, kind: 'notMapped' };
    if (m.kind === 'unsupported') return { ...base, kind: 'unsupported' };
    if (isLiteralMapping(m)) return { ...base, kind: 'literal', value: literalText(m.value) };
    return { ...base, kind: 'expression', value: m.value };
  });
  const outputs = node.mappings.outputs.flatMap((m): CallOutput[] =>
    m.kind === 'mapped' && m.value.trim() !== '' ? [{ name: nameOf(m, signatureOut), parameterId: m.parameterId, target: m.value.trim() }] : [],
  );
  return { inputs, outputs };
}

/** A literal mapping's text: Process Designer writes ""text"". */
export function literalText(value: string): string {
  const m = /^""([\s\S]*)""$/.exec(value.trim());
  return m ? m[1] : value;
}
