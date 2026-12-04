// Default diagram sizes of the node kinds, for nodes the export gives no
// size (the TWX conversion) and for the layout (Lanescope's src/bpmn/layout,
// which re-exports them).

import type { FlowNodeKind } from './model';

export const TASK_SIZE = { width: 100, height: 80 };
export const EVENT_SIZE = { width: 36, height: 36 };
export const GATEWAY_SIZE = { width: 50, height: 50 };

/** Default diagram size of a node kind. Sub-processes are drawn collapsed. */
export function nodeSize(kind: FlowNodeKind): { width: number; height: number } {
  if (isEvent(kind)) return { ...EVENT_SIZE };
  if (isGateway(kind)) return { ...GATEWAY_SIZE };
  return { ...TASK_SIZE };
}

export function isEvent(kind: FlowNodeKind): boolean {
  return kind === 'startEvent' || kind === 'endEvent' || kind === 'intermediateEvent';
}

export function isGateway(kind: FlowNodeKind): boolean {
  return kind === 'exclusiveGateway' || kind === 'parallelGateway' || kind === 'inclusiveGateway' || kind === 'eventBasedGateway';
}
