// Every piece of JavaScript a service or a BPD holds, with where it is:
// script tasks, pre/post scripts and assignment lists, activity
// conditions, loop settings, message event scripts, flow conditions and
// variable defaults. Shared by the ES5 check and `tw-mock extract`.

import type { TwxFile, TwxNode, TwxProcess, TwxService, TwxVariable } from 'twx-kit';

/** One part of a script that is parsed on its own (a BPD assignment has a target and a value). */
export interface ScriptPart {
  text: string;
  /** The kind it is checked as (es5.ts EXPRESSION_KINDS). */
  checkKind: string;
  /** e.g. "[2] target" for an assignment; undefined for a whole script. */
  label?: string;
}

/** A script of the export. */
export interface ScriptEntry {
  /** "app", or the toolkit's acronym (or name). */
  scope: string;
  objectKind: 'service' | 'bpd';
  objectName: string;
  objectId: string;
  /** The node, flow or variable that holds it: its name (else its id). */
  holder: string;
  holderId: string;
  holderKind: 'node' | 'flow' | 'variable';
  /** server, clientSide, preAssignment, postAssignment, preAssignments, postAssignments, activityCondition, loopCondition, loopMaximum, loopInstances, completionCondition, messageEvent, flowCondition, default. */
  kind: string;
  language?: string;
  /** Runs in the browser: a client-side human service or a client-side script. */
  clientSide: boolean;
  /** The whole text (an assignment list as "target = value;" lines). */
  text: string;
  parts: ScriptPart[];
}

/** The services and BPDs of a file that have a model (sub-process diagram objects left out), in archive order. */
export function flowObjectsOf(file: TwxFile): Array<TwxService | TwxProcess> {
  return file.archive.objects
    .filter((e) => e.inArchive && (e.kind === 'service' || e.kind === 'bpd'))
    .map((e) => file.readObjectNow(e.id))
    .filter((m): m is TwxService | TwxProcess => (m?.kind === 'service' || m?.kind === 'bpd') && m.hasModel && !(m.kind === 'bpd' && m.parentBpdId));
}

/** A server script task with no text: nothing to run, check or test. */
export interface EmptyScript {
  scope: string;
  objectKind: 'service' | 'bpd';
  objectName: string;
  objectId: string;
  /** The script task: its name (else its id). */
  holder: string;
  holderId: string;
}

/** The server script tasks of one service or BPD that hold no script (empty or only spaces), in node order; none for a client-side human service. */
export function emptyScriptsOf(model: TwxService | TwxProcess, scope = 'app'): EmptyScript[] {
  if (model.kind === 'service' && model.serviceType === 'clientSideHumanService') return [];
  const out: EmptyScript[] = [];
  for (const node of model.nodes as Array<TwxNode & { script?: { kind: string; text: string } }>) {
    if (node.kind !== 'script') continue;
    if (node.script && (node.script.kind !== 'server' || node.script.text.trim() !== '')) continue;
    out.push({ scope, objectKind: model.kind === 'service' ? 'service' : 'bpd', objectName: model.name, objectId: model.id, holder: node.name || node.id, holderId: node.id });
  }
  return out;
}

/** Every script of one service or BPD, in node, flow, variable order. */
export function scriptsOf(model: TwxService | TwxProcess, scope = 'app'): ScriptEntry[] {
  const out: ScriptEntry[] = [];
  const objectClientSide = model.kind === 'service' && model.serviceType === 'clientSideHumanService';
  const base = { scope, objectKind: model.kind === 'service' ? ('service' as const) : ('bpd' as const), objectName: model.name, objectId: model.id };
  const push = (holder: { name: string; id: string }, holderKind: ScriptEntry['holderKind'], kind: string, text: string, language?: string, clientSide = false, parts?: ScriptPart[]) => {
    if (text.trim() === '') return;
    out.push({
      ...base,
      holder: holder.name || holder.id,
      holderId: holder.id,
      holderKind,
      kind,
      ...(language !== undefined ? { language } : {}),
      clientSide: objectClientSide || clientSide,
      text,
      parts: parts ?? [{ text, checkKind: kind }],
    });
  };
  const names = new Map(model.nodes.map((n) => [n.id, n.name || n.id]));
  for (const node of model.nodes as TwxNode[]) {
    const n = node as TwxNode & {
      script?: { kind: string; text: string; language?: string };
      preAssignment?: { text: string; language?: string };
      postAssignment?: { text: string; language?: string };
      preAssignments?: Array<{ target: string; value: string }>;
      postAssignments?: Array<{ target: string; value: string }>;
      condition?: { script?: { text: string; language?: string } };
      loop?: { kind: string; condition?: { text: string }; maximum?: string; instances?: string; completionCondition?: { text: string } };
    };
    if (n.kind === 'script' && n.script) push(n, 'node', n.script.kind, n.script.text, n.script.language, n.script.kind === 'clientSide');
    if (n.preAssignment) push(n, 'node', 'preAssignment', n.preAssignment.text, n.preAssignment.language);
    if (n.postAssignment) push(n, 'node', 'postAssignment', n.postAssignment.text, n.postAssignment.language);
    for (const [kind, list] of [
      ['preAssignments', n.preAssignments],
      ['postAssignments', n.postAssignments],
    ] as const) {
      if (!list || list.length === 0) continue;
      const parts = list.flatMap((a, i) => [
        { text: a.target, checkKind: 'assignmentTarget', label: `[${i + 1}] target` },
        { text: a.value, checkKind: 'assignmentValue', label: `[${i + 1}] value` },
      ]);
      push(n, 'node', kind, list.map((a) => `${a.target} = ${a.value};`).join('\n'), undefined, false, parts);
    }
    if (n.kind !== 'gateway' && n.condition?.script) push(n, 'node', 'activityCondition', n.condition.script.text, n.condition.script.language);
    if (n.loop?.kind === 'standard') {
      if (n.loop.condition) push(n, 'node', 'loopCondition', n.loop.condition.text);
      if (n.loop.maximum !== undefined) push(n, 'node', 'loopMaximum', n.loop.maximum);
    }
    if (n.loop?.kind === 'multiInstance') {
      if (n.loop.instances !== undefined) push(n, 'node', 'loopInstances', n.loop.instances);
      if (n.loop.completionCondition) push(n, 'node', 'completionCondition', n.loop.completionCondition.text);
    }
    if (n.kind === 'event') {
      for (const d of n.definitions) if (d.kind === 'message' && d.script) push(n, 'node', 'messageEvent', d.script.text, d.script.language);
    }
  }
  for (const flow of model.flows) {
    if (!flow.condition) continue;
    const label = flow.name || `${names.get(flow.sourceId) ?? flow.sourceId} -> ${names.get(flow.targetId) ?? flow.targetId}`;
    push({ name: label, id: flow.id }, 'flow', 'flowCondition', flow.condition.text, flow.condition.language);
  }
  const variables: TwxVariable[] = [...model.inputs, ...model.outputs, ...model.variables];
  for (const v of variables) if (v.hasDefault && v.defaultValue !== undefined) push(v, 'variable', 'default', v.defaultValue);
  return out;
}
