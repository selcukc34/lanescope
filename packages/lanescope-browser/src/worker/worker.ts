// The panel's Web Worker: reads the .twx and runs the Raw XML searches, so
// the panel stays responsive. Messages: ../protocol.

import { isPanelRequest, type WorkerReply } from '../protocol';
import { CorpusHolder } from './corpus';

interface WorkerScope {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: WorkerReply): void;
}

const scope = self as unknown as WorkerScope;
const holder = new CorpusHolder();

scope.onmessage = (e) => {
  const m: unknown = e.data;
  if (!isPanelRequest(m)) return;
  void (async () => {
    try {
      switch (m.type) {
        case 'load':
          scope.postMessage({ type: 'loaded', id: m.id, summary: await holder.load(new Uint8Array(m.bytes)) });
          break;
        case 'search': {
          const { result, ms } = holder.search(m.query, m.options);
          scope.postMessage({ type: 'searched', id: m.id, result, ms });
          break;
        }
        case 'file': {
          const text = holder.file(m.path);
          scope.postMessage({ type: 'file', id: m.id, path: m.path, ...(text !== undefined ? { text } : {}) });
          break;
        }
      }
    } catch (err) {
      scope.postMessage({ type: 'failed', id: m.id, message: err instanceof Error ? err.message : String(err) });
    }
  })();
};
