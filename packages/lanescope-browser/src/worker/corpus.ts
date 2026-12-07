// The worker's Raw XML part, apart from messaging (so it is tested in Node):
// the corpus of the open .twx (lanescope-core's readRawArchive: every text
// file, packed toolkits included, named after the object it holds) and the
// searches over it. Text stays in memory only. The corpus keeps each file's
// case-folded copy between searches but not its decoded copy (decoding again
// is fast; the copy is about as large as the toolkits' text).

import { RawCorpus, searchRaw, type RawFileInfo, type RawSearchOptions, type RawSearchResult } from 'lanescope-core/raw-search';
import { readRawArchive, TWX_RAW_LIMITS } from 'lanescope-core/raw-text';
import { readPackageXml, type TwxPackageInfo } from 'twx-kit/core';
import type { ExportIdentity, LoadSummary } from '../protocol';
import type { CorpusView } from './model';

/** What the Raw XML part of a load says (the model's part is added by the worker). */
export type CorpusSummary = Omit<LoadSummary, 'model' | 'ms' | 'rawMs'> & { ms: number };

export class CorpusHolder implements CorpusView {
  private corpus: RawCorpus | undefined;

  constructor(private readonly now: () => number = () => performance.now()) {}

  async load(bytes: Uint8Array): Promise<CorpusSummary> {
    this.corpus = undefined;
    const started = this.now();
    const corpus = await readRawArchive(bytes, TWX_RAW_LIMITS, {}, { cacheDecodedText: false });
    this.corpus = corpus;
    return {
      files: corpus.entries.length,
      toolkits: corpus.stats.nestedZips,
      chars: corpus.entries.reduce((n, e) => n + e.text.length, 0),
      identity: identityOf(corpus),
      ms: this.now() - started,
    };
  }

  search(query: string, options: RawSearchOptions): { result: RawSearchResult; ms: number } {
    if (!this.corpus) throw new Error('No file is open.');
    const started = this.now();
    const result = searchRaw(this.corpus, query, options);
    return { result, ms: this.now() - started };
  }

  file(path: string): string | undefined {
    return this.corpus?.find(path)?.text;
  }

  text(path: string): string | undefined {
    return this.file(path);
  }

  /** What each text file is (no text). */
  files(): readonly RawFileInfo[] {
    return this.corpus?.entries ?? [];
  }

  /** What a file is, for the XML view's head. */
  info(path: string): RawFileInfo | undefined {
    const e = this.corpus?.find(path);
    return e ? { path: e.path, ...(e.title !== undefined ? { title: e.title } : {}), ...(e.kind !== undefined ? { kind: e.kind } : {}), ...(e.toolkit !== undefined ? { toolkit: e.toolkit } : {}) } : undefined;
  }

  clear(): void {
    this.corpus = undefined;
  }
}

/** What the export's own META-INF/package.xml says (not a toolkit's). */
function identityOf(corpus: RawCorpus): ExportIdentity {
  const xml = corpus.find('META-INF/package.xml')?.text;
  return xml === undefined ? {} : identityOfPackageXml(xml);
}

/** What a package.xml names: the app, the branch and the snapshot. */
export function identityOfPackageXml(xml: string): ExportIdentity {
  try {
    return identityOfPackage(readPackageXml(xml));
  } catch {
    return {};
  }
}

/** What a read package.xml names. */
export function identityOfPackage(info: TwxPackageInfo): ExportIdentity {
  return {
    ...(info.project.id ? { projectId: info.project.id } : {}),
    ...(info.project.name ? { projectName: info.project.name } : {}),
    ...(info.project.shortName ? { projectShortName: info.project.shortName } : {}),
    ...(info.branch?.id ? { branchId: info.branch.id } : {}),
    ...(info.branch?.name ? { branchName: info.branch.name } : {}),
    ...(info.snapshot?.id ? { snapshotId: info.snapshot.id } : {}),
    ...(info.snapshot?.name ? { snapshotName: info.snapshot.name } : {}),
    isToolkit: info.project.isToolkit,
  };
}
