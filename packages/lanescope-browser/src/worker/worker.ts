// The panel's Web Worker: reads the .twx once into the Raw XML corpus and
// the model, and answers the panel's requests (./session), so the panel
// stays responsive. Messages: ../protocol.
//
// The full report lays its diagrams out with ELK in this thread
// (lanescope-core/diagram-elk). elkjs's bundled build, when it finds itself
// in a worker, sets self.onmessage to its own dispatcher as its first layout
// starts: the panel's messages are therefore taken with addEventListener
// (never onmessage), and that handler is removed after every layout.

import { runElkInThread } from 'lanescope-core/diagram-elk';
import type { ElkRunner } from 'lanescope-core/diagram';
import { isPanelRequest, type WorkerReply } from '../protocol';
import { idbCacheStore, idbReportStore } from '../storage/idb';
import { BaselineCache } from './baselineCache';
import { WorkerSession } from './session';

interface WorkerScope {
  onmessage: ((e: MessageEvent) => void) | null;
  addEventListener(type: 'message', listener: (e: MessageEvent) => void): void;
  postMessage(message: WorkerReply): void;
}

const scope = self as unknown as WorkerScope;

/** ELK in this thread, without the message handler elkjs installs. */
const runElk: ElkRunner = async (graph, timeoutMs) => {
  try {
    return await runElkInThread(graph, timeoutMs);
  } finally {
    scope.onmessage = null;
  }
};

// IndexedDB of the extension's origin: snapshot exports and report data (see ../storage/idb).
const hasIdb = typeof indexedDB !== 'undefined';
const session = new WorkerSession(undefined, hasIdb ? { cache: new BaselineCache(idbCacheStore()), reports: idbReportStore(), reportOptions: { runElk } } : { reportOptions: { runElk } });

scope.addEventListener('message', (e) => {
  const m: unknown = e.data;
  if (!isPanelRequest(m)) return;
  void session.handle(m).then((reply) => scope.postMessage(reply));
});
