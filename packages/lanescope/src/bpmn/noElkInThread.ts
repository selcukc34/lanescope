// Stands in for lanescope-core/diagram-elk in the extension host's bundle
// (esbuild.mjs aliases it here): Lanescope runs ELK in its layout worker
// (./elkRunner) and gives that runner to everything that lays out, the diff
// report included. ELK in the extension host's own thread would block it,
// and the bundled elkjs is only loaded by the worker.

import type { ElkRunner } from 'lanescope-core/diagram';

export const runElkInThread: ElkRunner = () => Promise.reject(new Error('Lanescope runs ELK in its layout worker only.'));
