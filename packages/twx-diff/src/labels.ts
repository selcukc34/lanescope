// Names and labels the result uses: node types, script kinds, values on one
// line, and the helpers that turn two values into a FieldChange.

import { isGeneratedServiceName, type TwxEventDefinition, type TwxLoop, type TwxNode, type TwxObjectKind, type TwxScriptKind } from 'twx-kit/core';
import type { FieldChange } from './types';

/** Kind families of the node matching: a change of kind within a family is a change, across families a different node. */
export type Family = 'activity' | 'gateway' | 'startEvent' | 'endEvent' | 'intermediateEvent';

export function family(n: TwxNode): Family {
  if (n.kind === 'event') return n.position === 'start' ? 'startEvent' : n.position === 'end' ? 'endEvent' : 'intermediateEvent';
  if (n.kind === 'gateway') return 'gateway';
  return 'activity';
}

const ACTIVITY_TYPES: Readonly<Record<string, string>> = {
  UserTask: 'User task',
  InlineUserTask: 'Inline user task',
  ServiceTask: 'Service task',
  SystemTask: 'System task',
  CalledProcess: 'Linked process',
};

const EVENT_POSITIONS: Readonly<Record<string, string>> = {
  start: 'Start event',
  end: 'End event',
  intermediateCatch: 'Intermediate catch event',
  intermediateThrow: 'Intermediate throw event',
  boundary: 'Boundary event',
};

const DEFINITION_LABELS: Readonly<Record<string, string>> = {
  timer: 'timer',
  error: 'error',
  message: 'message',
  stayOnPage: 'stay on page',
  postponeTask: 'postpone task',
  terminate: 'terminate',
};

/** e.g. "User task", "Script task", "Exclusive gateway", "Boundary event (timer)". */
export function nodeType(n: TwxNode, inService = false): string {
  switch (n.kind) {
    case 'event': {
      const defs = n.definitions.map((d) => (d.kind === 'unknown' ? d.element : (DEFINITION_LABELS[d.kind] ?? d.kind)));
      const position = EVENT_POSITIONS[n.position] ?? 'Event';
      return defs.length > 0 ? `${position} (${defs.join(', ')})` : position;
    }
    case 'gateway':
      return `${n.gatewayType === 'eventBased' ? 'Event-based' : n.gatewayType[0].toUpperCase() + n.gatewayType.slice(1)} gateway`;
    case 'script':
      return 'Script task';
    case 'call':
      if (inService) return 'Nested service';
      return (n.activityType && ACTIVITY_TYPES[n.activityType]) ?? (n.activityType ? `Call activity (${n.activityType})` : 'Call activity');
    case 'task':
      return `Task (${n.element})`;
    case 'integration':
      return 'Integration step';
    case 'coach':
      return 'Coach';
    case 'subProcess':
      return n.triggeredByEvent ? 'Event sub-process' : n.element === 'transaction' ? 'Transaction sub-process' : n.element === 'adHocSubProcess' ? 'Ad hoc sub-process' : 'Sub-process';
    case 'unknown':
      return `Element (${n.element})`;
  }
}

/** True for nodes counted as activities in an object's summary. */
export function isActivity(n: TwxNode): boolean {
  return family(n) === 'activity';
}

const SCRIPT_KINDS: Readonly<Record<TwxScriptKind, string>> = {
  server: 'script',
  clientSide: 'client-side script',
  preAssignment: 'pre-assignment',
  postAssignment: 'post-assignment',
  flowCondition: 'condition',
  activityCondition: 'activity condition',
  messageEvent: 'message script',
  loopCondition: 'loop condition',
  completionCondition: 'completion condition',
};

/** e.g. "pre-assignment", "condition". */
export function scriptKindLabel(kind: TwxScriptKind): string {
  return SCRIPT_KINDS[kind] ?? kind;
}

export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** A type as shown: "Decimal", "Decimal[]", or "list" without a type. */
export function typeText(name: string | undefined, isList: boolean): string | undefined {
  if (name) return isList ? `${name}[]` : name;
  return isList ? 'list' : undefined;
}

/** A loop as one line: its type and settings (its conditions are scripts, compared as scripts). */
export function loopText(loop: TwxLoop | undefined): string | undefined {
  if (!loop) return undefined;
  if (loop.kind === 'standard') return `Standard${loop.maximum ? `, maximum ${oneLine(loop.maximum)}` : ''}`;
  if (loop.kind === 'multiInstance') {
    const parts = [loop.isSequential ? 'sequential' : 'parallel'];
    if (loop.instances) parts.push(`instances ${oneLine(loop.instances)}`);
    if (loop.flowCondition) parts.push(`wait ${loop.flowCondition}`);
    if (loop.cancelRemainingInstances) parts.push('cancel remaining');
    return `Multi-instance, ${parts.join(', ')}`;
  }
  return `Loop (${loop.raw.attrs.type ?? loop.raw.name})`;
}

/** A timer definition as one line. */
export function timerText(d: TwxEventDefinition | undefined): string | undefined {
  if (!d || d.kind !== 'timer') return undefined;
  const parts = [d.relativeTime, d.relativeTimeResolution].filter(Boolean).join(' ');
  return [parts, d.relativeDirection, d.dateType && d.dateType !== 'Now' ? `from ${d.dateType}` : undefined].filter(Boolean).join(', ') || undefined;
}

export const oneLine = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Adds "field: before → after" when the values differ (compared on one line, trimmed). */
export function textChange(out: FieldChange[], field: string, before: string | undefined, after: string | undefined): void {
  const b = oneLine(before);
  const a = oneLine(after);
  if (b === a) return;
  out.push({ field, ...(b ? { before: b } : {}), ...(a ? { after: a } : {}) });
}

/** Adds "field: yes → no" when the flags differ (undefined is no). */
export function flagChange(out: FieldChange[], field: string, before: boolean | undefined, after: boolean | undefined): void {
  if ((before ?? false) !== (after ?? false)) out.push({ field, before: yesNo(before ?? false), after: yesNo(after ?? false) });
}

export const yesNo = (v: boolean) => (v ? 'yes' : 'no');

/** "+3 −1 lines". */
/**
 * True for an object BAW generates and names after its id (the client-side
 * human service of an inline user task, the service of a UCA), or one with
 * no name at all.
 */
export function isGeneratedObject(kind: TwxObjectKind, id: string, name: string | undefined): boolean {
  if (name === undefined || name.trim() === '' || name.trim() === id) return true;
  return kind === 'service' && isGeneratedServiceName(id, name);
}

export function linesNote(added: number, removed: number): string {
  return `+${added} −${removed} lines`;
}

/** Stable JSON of plain data: object keys sorted. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}
