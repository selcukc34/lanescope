// The panel's Web Worker: reads the .twx once into the Raw XML corpus and
// the model, and answers the panel's requests (./session), so the panel
// stays responsive. Messages: ../protocol.

import { isPanelRequest, type WorkerReply } from '../protocol';
import { WorkerSession } from './session';

interface WorkerScope {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: WorkerReply): void;
}

const scope = self as unknown as WorkerScope;
const session = new WorkerSession();

scope.onmessage = (e) => {
  const m: unknown = e.data;
  if (!isPanelRequest(m)) return;
  void session.handle(m).then((reply) => scope.postMessage(reply));
};
