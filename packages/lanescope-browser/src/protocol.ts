// Messages between the panel and its Web Worker (./worker/worker.ts). The
// worker holds the text of every file of the open .twx and answers searches;
// the panel only shows results. Each side checks what it receives
// (isPanelRequest / isWorkerReply) before using it. Requests carry an id;
// the reply has the same id, so the panel drops answers it no longer waits for.

import type { RawSearchOptions, RawSearchResult } from 'lanescope-core/raw-search';

export type PanelRequest =
  /** Read the .twx (its bytes are transferred, not copied). Replaces what the worker held. */
  | { type: 'load'; id: number; bytes: ArrayBuffer }
  | { type: 'search'; id: number; query: string; options: RawSearchOptions }
  /** The text of one file, for the XML view. */
  | { type: 'file'; id: number; path: string };

/** What package.xml says about the export (to check it is the branch asked for). */
export interface ExportIdentity {
  projectId?: string;
  projectName?: string;
  projectShortName?: string;
  branchId?: string;
  branchName?: string;
  isToolkit?: boolean;
}

export interface LoadSummary {
  /** Text files read (the toolkits' included). */
  files: number;
  /** Packed toolkits (nested zips) read. */
  toolkits: number;
  /** Characters of text held. */
  chars: number;
  identity: ExportIdentity;
  /** Time to read the archive, in ms. */
  ms: number;
}

export type WorkerReply =
  | { type: 'loaded'; id: number; summary: LoadSummary }
  | { type: 'searched'; id: number; result: RawSearchResult; ms: number }
  | { type: 'file'; id: number; path: string; text?: string }
  | { type: 'failed'; id: number; message: string };

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isOptions = (v: unknown): v is RawSearchOptions => isRecord(v) && typeof v.matchCase === 'boolean' && typeof v.wholeWord === 'boolean';

export function isPanelRequest(m: unknown): m is PanelRequest {
  if (!isRecord(m) || !isId(m.id)) return false;
  switch (m.type) {
    case 'load':
      return m.bytes instanceof ArrayBuffer;
    case 'search':
      return typeof m.query === 'string' && isOptions(m.options);
    case 'file':
      return typeof m.path === 'string';
    default:
      return false;
  }
}

export function isWorkerReply(m: unknown): m is WorkerReply {
  if (!isRecord(m) || !isId(m.id)) return false;
  switch (m.type) {
    case 'loaded':
      return isRecord(m.summary) && typeof m.summary.files === 'number' && isRecord(m.summary.identity);
    case 'searched':
      return isRecord(m.result) && Array.isArray(m.result.files) && Array.isArray(m.result.names) && typeof m.ms === 'number';
    case 'file':
      return typeof m.path === 'string' && (m.text === undefined || typeof m.text === 'string');
    case 'failed':
      return typeof m.message === 'string';
    default:
      return false;
  }
}
