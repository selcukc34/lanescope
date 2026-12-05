// The worker's state, apart from messaging (so it is tested in Node): the
// corpus of the open .twx (lanescope-core's readRawArchive: every text file,
// packed toolkits included, named after the object it holds) and the
// searches over it. Text stays in memory only.

import { readRawArchive } from 'lanescope-core/raw-text';
import { RawCorpus, searchRaw, type RawSearchOptions, type RawSearchResult } from 'lanescope-core/raw-search';
import { readPackageXml } from 'twx-kit/core';
import type { ExportIdentity, LoadSummary } from '../protocol';

export class CorpusHolder {
  private corpus: RawCorpus | undefined;

  constructor(private readonly now: () => number = () => performance.now()) {}

  async load(bytes: Uint8Array): Promise<LoadSummary> {
    this.corpus = undefined;
    const started = this.now();
    const corpus = await readRawArchive(bytes);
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
}

/** What the export's own META-INF/package.xml says (not a toolkit's). */
function identityOf(corpus: RawCorpus): ExportIdentity {
  const xml = corpus.find('META-INF/package.xml')?.text;
  if (xml === undefined) return {};
  try {
    const info = readPackageXml(xml);
    return {
      ...(info.project.id ? { projectId: info.project.id } : {}),
      ...(info.project.name ? { projectName: info.project.name } : {}),
      ...(info.project.shortName ? { projectShortName: info.project.shortName } : {}),
      ...(info.branch?.id ? { branchId: info.branch.id } : {}),
      ...(info.branch?.name ? { branchName: info.branch.name } : {}),
      isToolkit: info.project.isToolkit,
    };
  } catch {
    return {};
  }
}
