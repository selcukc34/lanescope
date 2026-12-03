// Readable names of the model's node kinds, shared by the views and the
// comparison (../diff). Pure: no vscode, no DOM.

import type { ActivityLoop, FlowNodeKind } from './model';

export const KIND_LABELS: Readonly<Record<FlowNodeKind, string>> = {
  startEvent: 'Start event',
  endEvent: 'End event',
  intermediateEvent: 'Intermediate event',
  task: 'Task',
  scriptTask: 'Script task',
  userTask: 'User task',
  serviceTask: 'Service task',
  callActivity: 'Call activity',
  subProcess: 'Sub-process',
  exclusiveGateway: 'Exclusive gateway',
  parallelGateway: 'Parallel gateway',
  inclusiveGateway: 'Inclusive gateway',
  eventBasedGateway: 'Event-based gateway',
  unknown: 'Unknown (drawn as task)',
};

/** "Standard loop", "Multi-instance, sequential", "unknown (type ext:tOther)"; undefined for an activity that runs once. */
export function loopTypeText(loop: ActivityLoop | undefined): string | undefined {
  if (!loop) return undefined;
  if (loop.kind === 'standard') return 'Standard loop';
  if (loop.kind === 'multiInstance') return `Multi-instance, ${loop.sequential ? 'sequential' : 'parallel'}`;
  return `unknown (type ${loop.type})`;
}

/** The short form for a list: "loop" or "multi-instance"; undefined for an activity that runs once. */
export function loopShortText(loop: ActivityLoop | undefined): string | undefined {
  if (!loop) return undefined;
  return loop.kind === 'multiInstance' ? 'multi-instance' : 'loop';
}
