// What the worker does with each request (../protocol), apart from the
// messaging itself, so the whole protocol is tested in Node: one read of
// the bytes feeds the Raw XML corpus (./corpus) and the model (./model).

import type { PanelRequest, WorkerReply } from '../protocol';
import { CorpusHolder } from './corpus';
import { ModelHolder } from './model';

export class WorkerSession {
  readonly corpus: CorpusHolder;
  readonly model: ModelHolder;

  constructor(private readonly now: () => number = () => performance.now()) {
    this.corpus = new CorpusHolder(now);
    this.model = new ModelHolder(now);
    this.model.corpus = this.corpus;
  }

  /** The reply to a request; a request that fails gets a "failed" reply. */
  async handle(m: PanelRequest): Promise<WorkerReply> {
    try {
      return await this.answer(m);
    } catch (err) {
      return { type: 'failed', id: m.id, message: err instanceof Error ? err.message : String(err) };
    }
  }

  private async answer(m: PanelRequest): Promise<WorkerReply> {
    switch (m.type) {
      case 'load': {
        const started = this.now();
        // What was held goes first: a failed load leaves nothing to search.
        this.model.clear();
        const bytes = new Uint8Array(m.bytes);
        const raw = await this.corpus.load(bytes);
        const model = await this.model.load(bytes, m.name);
        return { type: 'loaded', id: m.id, summary: { ...raw, rawMs: raw.ms, ms: this.now() - started, model } };
      }
      case 'search': {
        const { result, ms } = this.corpus.search(m.query, m.options);
        return { type: 'searched', id: m.id, result, ms };
      }
      case 'file': {
        const text = this.corpus.file(m.path);
        return { type: 'file', id: m.id, path: m.path, ...(text !== undefined ? { text } : {}) };
      }
      case 'keywordSearch': {
        const r = await this.model.keywordSearch(m.query, m.includeToolkits);
        return { type: 'keywordSearched', id: m.id, ...r };
      }
      case 'details': {
        const details = await this.model.details(m.ref, m.query);
        return { type: 'details', id: m.id, ...(details ? { details } : {}) };
      }
      case 'callers':
        return { type: 'callers', id: m.id, callers: await this.model.callers(m.ref) };
      case 'treeRoots':
        return { type: 'tree', id: m.id, nodes: this.model.roots(m.tree) };
      case 'treeChildren':
        return { type: 'tree', id: m.id, nodes: await this.model.children(m.tree, m.node) };
      case 'showXml': {
        const at = await this.model.xmlLocation(m.ref);
        const info = at ? this.corpus.info(at.path) : undefined;
        const text = at ? this.corpus.file(at.path) : undefined;
        if (!at || !info || text === undefined) return { type: 'xml', id: m.id };
        return { type: 'xml', id: m.id, target: { info, line: at.line, column: at.column, length: at.length }, text };
      }
    }
  }
}
