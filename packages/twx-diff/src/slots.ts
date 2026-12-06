// The scripts and mappings a node or a flow holds, as comparable slots:
// one script per kind (a holder has at most one of each), one mapping per
// direction and parameter. Shared by the comparison of two objects and by
// the listing of an added or removed one.

import type { TwxFlow, TwxMapping, TwxNode, TwxScript, TwxScriptKind } from 'twx-kit/core';
import { normalizeLineEnds, splitLines } from './lineDiff';
import type { Side } from './side';

export interface ScriptSlot {
  kind: TwxScriptKind;
  text: string;
  language?: string;
}

export interface MappingSlot {
  /** direction + parameter: what pairs two mappings. */
  key: string;
  direction: 'input' | 'output';
  parameter: string;
  value: string;
}

/** Every script of a node, BPD pre/post assignments as "target = value" lines. */
export function nodeScripts(n: TwxNode): ScriptSlot[] {
  const out = new Map<TwxScriptKind, ScriptSlot>();
  const add = (script: TwxScript | undefined) => {
    if (!script) return;
    const text = normalizeLineEnds(script.text);
    const had = out.get(script.kind);
    out.set(script.kind, had ? { ...had, text: `${had.text}\n${text}` } : { kind: script.kind, text, ...(script.language ? { language: script.language } : {}) });
  };
  const assignments = (kind: 'preAssignment' | 'postAssignment', list: Array<{ target: string; value: string }> | undefined) => {
    if (list && list.length > 0) add({ kind, text: list.map((a) => `${a.target} = ${a.value}`).join('\n') });
  };
  if (n.kind === 'script') add(n.script);
  if (n.kind === 'event' || n.kind === 'script' || n.kind === 'call' || n.kind === 'integration') {
    add(n.preAssignment);
    assignments('preAssignment', n.preAssignments);
    add(n.postAssignment);
    assignments('postAssignment', n.postAssignments);
  }
  if (n.kind === 'script' || n.kind === 'call' || n.kind === 'task' || n.kind === 'subProcess') {
    add(n.condition?.script);
    if (n.loop?.kind === 'standard') add(n.loop.condition);
    if (n.loop?.kind === 'multiInstance') add(n.loop.completionCondition);
  }
  if (n.kind === 'event') for (const d of n.definitions) if (d.kind === 'message') add(d.script);
  return [...out.values()];
}

export function flowScripts(f: TwxFlow): ScriptSlot[] {
  return f.condition ? [{ kind: f.condition.kind, text: normalizeLineEnds(f.condition.text), ...(f.condition.language ? { language: f.condition.language } : {}) }] : [];
}

/** "tw.inputs.amount" → "amount". */
function parameterFromCounterpart(counterpart: string | undefined): string | undefined {
  if (!counterpart) return undefined;
  const m = /^tw\.(?:inputs|outputs|local)\.(.+)$/.exec(counterpart.trim());
  return m ? m[1] : counterpart.trim() || undefined;
}

/** Every mapping of a node, named by the callee's signature when the file holds the callee. */
export function nodeMappings(n: TwxNode, side: Side): MappingSlot[] {
  const out: MappingSlot[] = [];
  let signature: Map<string, string> | undefined;
  if (n.kind === 'call' && n.calledElement && side.refKey(n.calledElement).startsWith('app:')) {
    const callee = side.file.resolver.callee(n.calledElement.raw);
    if (callee) signature = new Map(callee.parameters.map((p) => [p.id, p.name]));
  }
  const add = (direction: 'input' | 'output', mappings: TwxMapping[] | undefined) => {
    const seen = new Map<string, number>();
    for (const m of mappings ?? []) {
      if (m.kind === 'notMapped') continue;
      const id = m.parameterId;
      const parameter = (id !== undefined ? signature?.get(id) : undefined) ?? (m.kind === 'mapped' ? parameterFromCounterpart(m.counterpart) : undefined) ?? id ?? '(unknown parameter)';
      const n = (seen.get(parameter) ?? 0) + 1;
      seen.set(parameter, n);
      const value = m.kind === 'mapped' ? m.value : '(a mapping of a form not read)';
      out.push({ key: `${direction}\u0000${parameter}\u0000${n}`, direction, parameter, value });
    }
  };
  if (n.kind === 'call' || n.kind === 'integration') {
    add('input', n.mappings.inputs);
    add('output', n.mappings.outputs);
  }
  if (n.kind === 'event') {
    add('input', n.inputMappings);
    add('output', n.outputMappings);
  }
  return out;
}

/** Lines of a script (for summaries). */
export function lineCount(text: string): number {
  return splitLines(text).length;
}
