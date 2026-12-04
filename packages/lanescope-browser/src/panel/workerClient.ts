// The panel's side of ../protocol: one request at a time per kind is
// awaited; replies are checked before use.

import type { RawSearchOptions, RawSearchResult } from 'lanescope-core/raw-search';
import { isWorkerReply, type LoadSummary, type PanelRequest, type WorkerReply } from '../protocol';

type Pending = { resolve: (r: WorkerReply) => void; reject: (e: Error) => void };

/** What a Worker offers (a fake one in tests). */
export interface WorkerLike {
  postMessage(message: PanelRequest, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export class WorkerClient {
  private id = 0;
  private readonly pending = new Map<number, Pending>();

  constructor(private readonly worker: WorkerLike) {
    worker.onmessage = (e) => {
      const m: unknown = e.data;
      if (!isWorkerReply(m)) return;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === 'failed') p.reject(new Error(m.message));
      else p.resolve(m);
    };
    worker.onerror = (e) => {
      const err = new Error(e.message || 'The search worker failed.');
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  /** Hands the bytes over (transferred: the panel no longer holds them). */
  async load(bytes: Uint8Array): Promise<LoadSummary> {
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer ? bytes.buffer : bytes.slice().buffer;
    const r = await this.request({ type: 'load', id: this.next(), bytes: buffer }, [buffer]);
    if (r.type !== 'loaded') throw new Error('Unexpected reply');
    return r.summary;
  }

  async search(query: string, options: RawSearchOptions): Promise<{ result: RawSearchResult; ms: number }> {
    const r = await this.request({ type: 'search', id: this.next(), query, options });
    if (r.type !== 'searched') throw new Error('Unexpected reply');
    return { result: r.result, ms: r.ms };
  }

  async file(path: string): Promise<string | undefined> {
    const r = await this.request({ type: 'file', id: this.next(), path });
    if (r.type !== 'file') throw new Error('Unexpected reply');
    return r.text;
  }

  private next(): number {
    return ++this.id;
  }

  private request(message: PanelRequest, transfer: Transferable[] = []): Promise<WorkerReply> {
    return new Promise((resolve, reject) => {
      this.pending.set(message.id, { resolve, reject });
      this.worker.postMessage(message, transfer);
    });
  }
}
