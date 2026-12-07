// The panel's side of ../protocol: one request at a time per kind is
// awaited; replies are checked before use.

import type { RawSearchOptions, RawSearchResult } from 'lanescope-core/raw-search';
import type { SearchCaller, SearchResult } from 'lanescope-core/search';
import {
  isWorkerReply,
  type BaselineRequest,
  type ChangesSummary,
  type ItemDetails,
  type ItemRef,
  type LoadSummary,
  type PanelRequest,
  type TreeName,
  type TreeNode,
  type WorkerReply,
  type XmlTarget,
} from '../protocol';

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
  async load(bytes: Uint8Array, name: string): Promise<LoadSummary> {
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer ? bytes.buffer : bytes.slice().buffer;
    const r = await this.request({ type: 'load', id: this.next(), bytes: buffer, name }, [buffer]);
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

  async keywordSearch(query: string, includeToolkits: boolean): Promise<{ result: SearchResult; ms: number; indexMs?: number }> {
    const r = await this.request({ type: 'keywordSearch', id: this.next(), query, includeToolkits });
    if (r.type !== 'keywordSearched') throw new Error('Unexpected reply');
    return { result: r.result, ms: r.ms, ...(r.indexMs !== undefined ? { indexMs: r.indexMs } : {}) };
  }

  async details(ref: ItemRef, query?: string): Promise<ItemDetails | undefined> {
    const r = await this.request({ type: 'details', id: this.next(), ref, ...(query !== undefined ? { query } : {}) });
    if (r.type !== 'details') throw new Error('Unexpected reply');
    return r.details;
  }

  async callers(ref: ItemRef): Promise<SearchCaller[]> {
    const r = await this.request({ type: 'callers', id: this.next(), ref });
    if (r.type !== 'callers') throw new Error('Unexpected reply');
    return r.callers;
  }

  async treeRoots(tree: TreeName): Promise<TreeNode[]> {
    const r = await this.request({ type: 'treeRoots', id: this.next(), tree });
    if (r.type !== 'tree') throw new Error('Unexpected reply');
    return r.nodes;
  }

  async treeChildren(tree: TreeName, node: string): Promise<TreeNode[]> {
    const r = await this.request({ type: 'treeChildren', id: this.next(), tree, node });
    if (r.type !== 'tree') throw new Error('Unexpected reply');
    return r.nodes;
  }

  async showXml(ref: ItemRef): Promise<{ target: XmlTarget; text: string } | undefined> {
    const r = await this.request({ type: 'showXml', id: this.next(), ref });
    if (r.type !== 'xml') throw new Error('Unexpected reply');
    return r.target && r.text !== undefined ? { target: r.target, text: r.text } : undefined;
  }

  /** Sets the baseline of Changes; its bytes, when given, are transferred. */
  async baseline(req: BaselineRequest): Promise<{ ready: boolean; fromCache: boolean; ms: number }> {
    const transfer = req.bytes ? [req.bytes] : [];
    const r = await this.request({ type: 'baseline', id: this.next(), ...req }, transfer);
    if (r.type !== 'baseline') throw new Error('Unexpected reply');
    return { ready: r.ready, fromCache: r.fromCache, ms: r.ms };
  }

  async compare(includeToolkits: boolean): Promise<{ summary: ChangesSummary; ms: number }> {
    const r = await this.request({ type: 'compare', id: this.next(), includeToolkits });
    if (r.type !== 'compared') throw new Error('Unexpected reply');
    return { summary: r.summary, ms: r.ms };
  }

  async report(): Promise<{ reportId: string; ms: number }> {
    const r = await this.request({ type: 'report', id: this.next() });
    if (r.type !== 'report') throw new Error('Unexpected reply');
    return { reportId: r.reportId, ms: r.ms };
  }

  async clearCache(): Promise<{ entries: number; bytes: number }> {
    const r = await this.request({ type: 'clearCache', id: this.next() });
    if (r.type !== 'cache') throw new Error('Unexpected reply');
    return { entries: r.entries, bytes: r.bytes };
  }

  async cacheInfo(): Promise<{ entries: number; bytes: number }> {
    const r = await this.request({ type: 'cacheInfo', id: this.next() });
    if (r.type !== 'cache') throw new Error('Unexpected reply');
    return { entries: r.entries, bytes: r.bytes };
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
