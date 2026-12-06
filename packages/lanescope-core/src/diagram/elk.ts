// What the layout needs from ELK: a function that lays out one graph within
// a time limit. The layout (./layout) takes it as an option, so the caller
// chooses where ELK runs: Lanescope runs it in a worker thread that it can
// stop (packages/lanescope/src/bpmn/elkRunner.ts); a page or a command line
// can run it in its own thread (lanescope-core/diagram-elk). This module
// imports no ELK code itself, only its types.

import type { ElkNode } from 'elkjs/lib/elk-api';

/** Longest one ELK pass may take; a 5,000-node diagram takes a few seconds. */
export const ELK_TIMEOUT_MS = 20_000;

/** Why a layout did not finish. */
export class ElkLayoutError extends Error {
  constructor(
    message: string,
    readonly reason: 'timeout' | 'stack' | 'failed',
  ) {
    super(message);
    this.name = 'ElkLayoutError';
  }
}

/**
 * Lays out one graph with ELK. Rejects with ElkLayoutError when ELK fails,
 * overflows its stack, or takes longer than `timeoutMs`.
 */
export type ElkRunner = (graph: ElkNode, timeoutMs: number) => Promise<ElkNode>;
