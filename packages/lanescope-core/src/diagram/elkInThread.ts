// lanescope-core/diagram-elk: an ElkRunner that runs ELK in the calling
// thread (elkjs's bundled build, no worker). For a page or a command line
// that lays out a few diagrams: a layout cannot be stopped while it runs, so
// the time limit only rejects the promise once ELK returns. Lanescope runs
// ELK in a worker thread instead (packages/lanescope/src/bpmn/elkRunner.ts).
// Imported apart from lanescope-core/diagram so that a bundle that does not
// need ELK in its own thread (Lanescope's extension host) does not hold it.

import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode } from 'elkjs/lib/elk-api';
import { ElkLayoutError, type ElkRunner } from './elk';

let elk: InstanceType<typeof ELK> | undefined;

/** Lays out a graph with ELK in this thread (see the header for the time limit). */
export const runElkInThread: ElkRunner = async (graph: ElkNode, timeoutMs: number) => {
  elk ??= new ELK();
  const started = Date.now();
  let result: ElkNode;
  try {
    result = await elk.layout(graph);
  } catch (err) {
    if (err instanceof RangeError) throw new ElkLayoutError(err.message, 'stack');
    throw new ElkLayoutError(String((err as Error)?.message ?? err), 'failed');
  }
  if (Date.now() - started > timeoutMs) throw new ElkLayoutError(`ELK did not finish within ${timeoutMs / 1000} seconds.`, 'timeout');
  return result;
};
