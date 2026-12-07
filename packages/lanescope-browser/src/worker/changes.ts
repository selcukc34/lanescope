// The worker's Changes part, apart from messaging (so it is tested in Node):
// the baseline (a snapshot, a track's tip or a .twx file), checked against
// what was asked for (package.xml), kept while the branch is refreshed;
// snapshots also go to the cache (./baselineCache), so choosing one again
// downloads nothing. The comparison is twx-diff's, with the open export as
// the head (the TwxFile the model was read from: it is not read again), and
// its summary is ./changesSummary's. The full report's data
// (twx-diff-report's buildAppReportData) is made on request and stored for
// report.html (../storage/idb), which reads it by id.

import { diffApps, type AppDiff, type NamedTwx } from 'twx-diff';
import { buildAppReportData, type ReportOptions } from 'twx-diff-report';
import { openTwx } from 'twx-kit/core';
import { baselineLabel, baselineMismatch } from '../baw/snapshots';
import type { BaselineRequest, ChangesSummary, ExportIdentity } from '../protocol';
import type { ReportStore } from '../storage/idb';
import type { BaselineCache } from './baselineCache';
import { identityOfPackage } from './corpus';
import { changesSummary } from './changesSummary';
import type { ModelHolder } from './model';

interface HeldBaseline {
  key: string;
  label: string;
  named: NamedTwx;
}

export class ChangesHolder {
  private base: HeldBaseline | undefined;
  private last: { app: AppDiff; base: NamedTwx; head: NamedTwx; includeToolkits: boolean } | undefined;

  constructor(
    private readonly model: ModelHolder,
    private readonly cache: BaselineCache | undefined,
    private readonly reports: ReportStore | undefined,
    private readonly options: { now?: () => number; reportOptions?: ReportOptions; newId?: () => string } = {},
  ) {}

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }

  /**
   * Sets the baseline: the one held when the key is the same (unless `fresh`), else from the
   * bytes given (checked, and cached for a snapshot), else from the cache.
   * Not ready: neither held, given nor cached (the panel downloads it).
   * Throws with a message for the panel when the export is not the one asked for.
   */
  async setBaseline(req: BaselineRequest): Promise<{ ready: boolean; fromCache: boolean; ms: number }> {
    const started = this.now();
    if (!req.bytes && !req.fresh && this.base?.key === req.key) return { ready: true, fromCache: false, ms: this.now() - started };
    let bytes: Uint8Array | undefined = req.bytes ? new Uint8Array(req.bytes) : undefined;
    let fromCache = false;
    if (!bytes && req.cache && this.cache) {
      bytes = await this.cache.get(req.key).catch(() => undefined);
      fromCache = bytes !== undefined;
    }
    if (!bytes) return { ready: false, fromCache: false, ms: this.now() - started };
    const label = baselineLabel(req.baseline);
    const fileName = req.baseline.kind === 'file' ? req.baseline.name : `${label}.twx`;
    // What was held goes first: a failed baseline leaves none.
    this.base = undefined;
    this.last = undefined;
    const file = await openTwx(bytes, { path: fileName });
    const pkg = file.archive.package;
    const identity: ExportIdentity = pkg ? identityOfPackage(pkg) : {};
    const wrong = baselineMismatch(identity, req.baseline, req.headAppId);
    if (wrong !== undefined) {
      // A wrong export in the cache would be compared again: it goes too.
      if (fromCache) await this.cache?.clear().catch(() => undefined);
      throw new Error(wrong);
    }
    if (req.cache && !fromCache && this.cache) await this.cache.put(req.key, label, bytes).catch(() => false);
    this.base = { key: req.key, label, named: { fileName, file } };
    return { ready: true, fromCache, ms: this.now() - started };
  }

  /** Compares the baseline with the open export. */
  async compare(includeToolkits: boolean): Promise<{ summary: ChangesSummary; ms: number }> {
    const started = this.now();
    const base = this.base;
    if (!base) throw new Error('Choose what to compare with first.');
    const head = this.model.twx;
    if (!head) throw new Error('No file is open.');
    const app = await diffApps(base.named, head, { includeToolkitContents: includeToolkits });
    this.last = { app, base: base.named, head, includeToolkits };
    return { summary: changesSummary(app, (o) => this.model.refOfObject(o), includeToolkits), ms: this.now() - started };
  }

  /** Builds the full report's data of the last comparison and stores it; its id. */
  async report(): Promise<{ reportId: string; ms: number }> {
    const started = this.now();
    const last = this.last;
    if (!last) throw new Error('Compare first.');
    if (!this.reports) throw new Error('Reports cannot be stored here.');
    const data = await buildAppReportData(last.base, last.head, {
      ...this.options.reportOptions,
      includeToolkitContents: last.includeToolkits,
      baseName: last.base.fileName,
      headName: last.head.fileName,
    });
    const reportId = (this.options.newId ?? (() => crypto.randomUUID()))();
    await this.reports.put({ id: reportId, createdAt: Date.now(), data });
    return { reportId, ms: this.now() - started };
  }

  /** The open export changed (a refresh, another file): the last comparison is gone; the baseline stays. */
  headChanged(): void {
    this.last = undefined;
  }

  /** Empties the cache and lets go of the baseline held in memory (a snapshot, a track's tip or a file): the next one is loaded again. */
  async clearCache(): Promise<void> {
    this.base = undefined;
    this.last = undefined;
    await this.cache?.clear();
  }

  cacheInfo(): Promise<{ entries: number; bytes: number }> {
    return this.cache?.info() ?? Promise.resolve({ entries: 0, bytes: 0 });
  }
}
