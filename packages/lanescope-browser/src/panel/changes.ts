// The Changes tab's flow, without DOM code (tested in Node with a fake fetch
// and a fake worker): the branch open in Process Designer (the "head", what
// the panel loaded) compared with a baseline the user picks.
//
//   1. The choices: GET processApps (the app's snapshots) and GET branches
//      (its tracks), grouped by track, the open one first (../baw/snapshots).
//   2. The baseline: a snapshot (from the worker's cache when it holds it,
//      else downloaded once: GET export?snapshot=), a track's tip (GET
//      export?branch=, every time) or a .twx file. The worker checks
//      package.xml (another app or snapshot is refused) and keeps it.
//   3. The worker compares (twx-diff) and sends the summary.
//
// The choice is remembered per BAW and app ("Compare with: Main › 1.4"); the
// tab runs it when it is shown. A refresh of the branch compares again with
// the baseline the worker holds (no download). Open full report: the worker
// stores the report's data and report.html opens on it in a new tab.

import { BawError, downloadExport, getBranches, getProcessApps, type FetchLike } from '../baw/client';
import { errorMessage } from '../baw/messages';
import { baselineLabel, groupByTrack, parseAppSnapshots, parseBranches, SnapshotsShapeError, storedBaseline, type Baseline, type BawTrack, type TrackGroup } from '../baw/snapshots';
import type { Platform } from '../platform/platform';
import type { BaselineRequest, ChangesSummary } from '../protocol';
import { objectLink, reportHash } from '../report/hash';
import { snapshotKey } from '../worker/baselineCache';

/** The open export, as far as Changes needs it. */
export type Head =
  | { kind: 'baw'; origin: string; base: string; appId: string; appName: string; trackId: string; trackName?: string }
  | { kind: 'file'; name: string; appId?: string };

export type ChangesActivity =
  | { kind: 'idle' }
  | { kind: 'listing' }
  | { kind: 'downloading'; label: string; received: number; total?: number }
  | { kind: 'comparing'; label: string }
  | { kind: 'reporting' }
  | { kind: 'error'; message: string; details?: string[] };

export interface ChangesState {
  head?: Head;
  /** The snapshots and tracks to choose from (BAW only); an error when they could not be listed. */
  choices?: { groups: TrackGroup[] } | { error: string; details?: string[] };
  baseline?: Baseline;
  /** The worker holds the baseline (it was compared with since it was chosen, remembered or the cache cleared). */
  loaded: boolean;
  includeToolkits: boolean;
  activity: ChangesActivity;
  summary?: ChangesSummary;
  /** Time of the last comparison, and whether its baseline came from the cache. */
  compared?: { ms: number; fromCache: boolean; downloadMs?: number };
  cache?: { entries: number; bytes: number };
}

export interface ChangesWorker {
  baseline(req: BaselineRequest): Promise<{ ready: boolean; fromCache: boolean; ms: number }>;
  compare(includeToolkits: boolean): Promise<{ summary: ChangesSummary; ms: number }>;
  report(): Promise<{ reportId: string; ms: number }>;
  clearCache(): Promise<{ entries: number; bytes: number }>;
  cacheInfo(): Promise<{ entries: number; bytes: number }>;
}

export interface ChangesDeps {
  fetch: FetchLike;
  worker: ChangesWorker;
  platform: Pick<Platform, 'loadStored' | 'saveStored' | 'openPage'>;
  maxBytes: number;
  clock?: () => number;
}

/** The storage name of the baselines chosen, by BAW origin and app. */
export const BASELINES_KEY = 'baselines';
export const NO_SNAPSHOTS_MESSAGE = 'BAW did not list the snapshots of this process app.';
export const MEMORY_MESSAGE = 'The comparison needs more memory than the browser gave Lanescope. Close other tabs, or compare without toolkit contents.';

const baselineKeyOf = (head: Extract<Head, { kind: 'baw' }>) => `${head.origin}|${head.appId}`;

export class ChangesController {
  private state: ChangesState = { includeToolkits: false, loaded: false, activity: { kind: 'idle' } };
  private readonly listeners: Array<(s: ChangesState) => void> = [];
  private abort: AbortController | undefined;
  /** Bumped by every run; a run that is no longer the last one changes nothing. */
  private generation = 0;
  private shown = false;
  /** The remembered choice runs when the tab is shown; not after Clear cache (until the user chooses or presses Compare). */
  private autoRun = true;
  /** The report of the summary shown (made once). */
  private reportId: string | undefined;
  private readonly clock: () => number;

  constructor(private readonly deps: ChangesDeps) {
    this.clock = deps.clock ?? (() => performance.now());
  }

  get current(): ChangesState {
    return this.state;
  }

  onChange(listener: (s: ChangesState) => void): void {
    this.listeners.push(listener);
  }

  /**
   * The panel loaded another export (or the same branch again: Refresh).
   * Another app forgets the choices and the baseline (the remembered one is
   * read again); the same one compares again with what the worker holds.
   */
  async setHead(head: Head | undefined): Promise<void> {
    const before = this.state.head;
    const sameApp = !!head && !!before && head.kind === 'baw' && before.kind === 'baw' && head.origin === before.origin && head.appId === before.appId;
    this.abort?.abort();
    this.generation++;
    this.reportId = undefined;
    if (!sameApp) {
      this.autoRun = true;
      this.set({ head, choices: undefined, baseline: undefined, loaded: false, summary: undefined, compared: undefined, activity: { kind: 'idle' } });
      if (head?.kind === 'baw') {
        const stored = await this.deps.platform.loadStored(BASELINES_KEY).catch(() => undefined);
        const remembered = storedBaseline(isRecord(stored) ? stored[baselineKeyOf(head)] : undefined, head.appId);
        if (remembered && this.state.head === head) this.set({ baseline: remembered });
      }
      if (this.shown) await this.show();
      return;
    }
    // The same app again (Refresh): compared again when a comparison was shown, with the baseline the worker holds (no download).
    const shownBefore = this.state.summary !== undefined;
    this.set({ head, summary: undefined, compared: undefined, activity: { kind: 'idle' } });
    if (this.state.baseline && shownBefore) await this.run(this.state.baseline, undefined);
  }

  /** The tab is shown: lists the choices once, and runs the remembered baseline. */
  async show(): Promise<void> {
    this.shown = true;
    const head = this.state.head;
    if (!head) return;
    void this.refreshCacheInfo();
    if (head.kind === 'baw' && !this.state.choices && this.state.activity.kind !== 'listing') await this.listChoices();
    const b = this.state.baseline;
    if (b && b.kind !== 'file' && this.autoRun && !this.state.summary && this.state.activity.kind === 'idle') await this.run(b, undefined);
  }

  hide(): void {
    this.shown = false;
  }

  /** Lists the snapshots and tracks again. */
  async listChoices(): Promise<void> {
    const head = this.state.head;
    if (head?.kind !== 'baw') return;
    const gen = this.generation;
    const busy = this.state.activity.kind !== 'idle' && this.state.activity.kind !== 'error';
    if (!busy) this.set({ activity: { kind: 'listing' } });
    try {
      const [apps, branches] = await Promise.all([
        getProcessApps(this.deps.fetch, head.base),
        // The tracks: optional (the snapshots name theirs).
        getBranches(this.deps.fetch, head.base, head.appId).catch((err: unknown) => {
          if (err instanceof BawError && err.kind === 'session') throw err;
          return undefined;
        }),
      ]);
      if (gen !== this.generation) return;
      let tracks: BawTrack[] = [];
      try {
        tracks = branches === undefined ? [] : parseBranches(branches);
      } catch {
        tracks = [];
      }
      const groups = groupByTrack(tracks, parseAppSnapshots(apps, head.appId), { id: head.trackId, ...(head.trackName ? { name: head.trackName } : {}) });
      this.set({ choices: { groups }, ...(busy ? {} : { activity: { kind: 'idle' } }) });
    } catch (err) {
      if (gen !== this.generation) return;
      const { message, details } = err instanceof SnapshotsShapeError ? { message: NO_SNAPSHOTS_MESSAGE, details: [err.message] } : errorMessage(err, head.origin);
      this.set({ choices: { error: message, ...(details ? { details } : {}) }, ...(busy ? {} : { activity: { kind: 'idle' } }) });
    }
  }

  /**
   * The user chose a snapshot or a track's tip (the one chosen already too):
   * remembered for the app, loaded again (a snapshot from the cache, else
   * downloaded; a track's tip downloaded) and compared. Never a no-op.
   */
  async choose(b: Extract<Baseline, { kind: 'snapshot' | 'track' }>): Promise<void> {
    const head = this.state.head;
    if (head?.kind !== 'baw') return;
    const stored = await this.deps.platform.loadStored(BASELINES_KEY).catch(() => undefined);
    await this.deps.platform.saveStored(BASELINES_KEY, { ...(isRecord(stored) ? stored : {}), [baselineKeyOf(head)]: b }).catch(() => undefined);
    await this.run(b, undefined, { download: b.kind === 'track', fresh: true });
  }

  /** "Compare": loads the chosen (or remembered) baseline again and compares; a file must be chosen again unless the worker holds it. */
  async reload(): Promise<void> {
    const b = this.state.baseline;
    if (!b) return;
    if (b.kind === 'file') {
      await this.run(b, undefined);
      return;
    }
    await this.run(b, undefined, { download: b.kind === 'track', fresh: true });
  }

  /** "Compare with a .twx file…": the bytes of a file the user picked (never kept). */
  async chooseFile(name: string, bytes: Uint8Array): Promise<void> {
    if (bytes.length > this.deps.maxBytes) {
      this.set({ activity: { kind: 'error', message: errorMessage(new BawError('too-large', String(this.deps.maxBytes))).message } });
      return;
    }
    await this.run({ kind: 'file', name }, bytes);
  }

  async setIncludeToolkits(value: boolean): Promise<void> {
    this.set({ includeToolkits: value });
    if (this.state.baseline && this.state.summary) await this.run(this.state.baseline, undefined);
  }

  cancel(): void {
    this.abort?.abort();
  }

  /**
   * Clear cache: the worker empties IndexedDB and lets go of the baseline it
   * holds; the comparison shown goes, the choice stays (not loaded).
   */
  async clearCache(): Promise<void> {
    this.abort?.abort();
    this.generation++;
    this.reportId = undefined;
    this.autoRun = false;
    try {
      const cache = await this.deps.worker.clearCache();
      this.set({ cache, loaded: false, summary: undefined, compared: undefined, activity: { kind: 'idle' } });
    } catch (err) {
      this.set({ activity: { kind: 'error', message: 'The cache could not be cleared.', details: [String(err instanceof Error ? err.message : err)] } });
    }
  }

  async refreshCacheInfo(): Promise<void> {
    try {
      this.set({ cache: await this.deps.worker.cacheInfo() });
    } catch {
      // No cache to tell of.
    }
  }

  /** Open full report: the report of the summary shown, in a new tab, at `link` (an object, an element). */
  async openReport(link: { object?: string; node?: string } = {}): Promise<void> {
    if (!this.state.summary) return;
    const gen = this.generation;
    try {
      if (this.reportId === undefined) {
        this.set({ activity: { kind: 'reporting' } });
        const { reportId } = await this.deps.worker.report();
        if (gen !== this.generation) return;
        this.reportId = reportId;
        this.set({ activity: { kind: 'idle' } });
      }
      await this.deps.platform.openPage(`report.html${reportHash(this.reportId, objectLink(link))}`);
    } catch (err) {
      if (gen !== this.generation) return;
      this.set({ activity: { kind: 'error', message: memoryOr(err, 'The full report could not be made.'), details: [String(err instanceof Error ? err.message : err)] } });
    }
  }

  /**
   * Sets the baseline in the worker (held or cached: no download) and
   * compares. `bytes`: a file's. `download`: download without asking the
   * worker (a track's tip chosen). `fresh`: not the one the worker holds
   * (from the cache, else downloaded).
   */
  private async run(b: Baseline, bytes: Uint8Array | undefined, how: { download?: boolean; fresh?: boolean } = {}): Promise<void> {
    const download = how.download === true;
    const head = this.state.head;
    if (!head) return;
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const gen = ++this.generation;
    const current = () => gen === this.generation;
    this.reportId = undefined;
    const label = baselineLabel(b);
    const key = b.kind === 'snapshot' && head.kind === 'baw' ? snapshotKey(head.origin, head.appId, b.snapshotId) : b.kind === 'track' ? `track:${b.appId}:${b.trackId}` : `file:${b.name}`;
    const headAppId = head.appId;
    const request = (extra: Partial<BaselineRequest>): BaselineRequest => ({ key, baseline: b, cache: b.kind === 'snapshot', ...(headAppId !== undefined ? { headAppId } : {}), ...extra });
    this.set({ baseline: b, loaded: false, summary: undefined, compared: undefined, activity: { kind: 'comparing', label } });
    let downloadMs: number | undefined;
    try {
      let ready = { ready: false, fromCache: false };
      if (bytes) {
        ready = await this.deps.worker.baseline(request({ bytes: toBuffer(bytes) }));
      } else if (!download) {
        ready = await this.deps.worker.baseline(request(how.fresh ? { fresh: true } : {}));
      }
      if (!current()) return;
      if (!ready.ready) {
        if (head.kind !== 'baw' || b.kind === 'file') {
          this.set({ activity: { kind: 'error', message: 'Choose the .twx file to compare with again.' } });
          return;
        }
        this.set({ activity: { kind: 'downloading', label, received: 0 } });
        const d = await downloadExport(this.deps.fetch, head.base, b.appId, b.kind === 'snapshot' ? { snapshot: b.snapshotId } : { branch: b.trackId }, {
          signal: abort.signal,
          maxBytes: this.deps.maxBytes,
          now: this.clock,
          onProgress: (p) => {
            if (current()) this.set({ activity: { kind: 'downloading', label, received: p.received, ...(p.total !== undefined ? { total: p.total } : {}) } });
          },
        });
        if (!current()) return;
        downloadMs = d.ms;
        this.set({ activity: { kind: 'comparing', label } });
        ready = await this.deps.worker.baseline(request({ bytes: toBuffer(d.bytes) }));
        if (!current()) return;
      }
      const { summary, ms } = await this.deps.worker.compare(this.state.includeToolkits);
      if (!current()) return;
      this.set({ summary, loaded: true, compared: { ms, fromCache: ready.fromCache, ...(downloadMs !== undefined ? { downloadMs } : {}) }, activity: { kind: 'idle' } });
      void this.refreshCacheInfo();
    } catch (err) {
      if (!current()) return;
      if (err instanceof BawError) {
        const { message, details } = errorMessage(err, head.kind === 'baw' ? head.origin : undefined);
        this.set({ activity: { kind: 'error', message: err.kind === 'not-found' ? 'BAW could not find this snapshot or track (HTTP 404). List the snapshots again.' : message, ...(details ? { details } : {}) } });
        return;
      }
      const text = err instanceof Error ? err.message : String(err);
      this.set({ activity: { kind: 'error', message: memoryOr(err, text) } });
    } finally {
      if (this.abort === abort) this.abort = undefined;
    }
  }

  private set(patch: Partial<ChangesState>): void {
    const next: ChangesState = { ...this.state, ...patch };
    for (const k of Object.keys(patch) as Array<keyof ChangesState>) if (patch[k] === undefined) delete next[k];
    this.state = next;
    for (const l of this.listeners) l(this.state);
  }
}

function memoryOr(err: unknown, fallback: string): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return /out of memory|allocation failed|RangeError: Array buffer|worker failed/i.test(text) ? MEMORY_MESSAGE : fallback;
}

/** The bytes as an ArrayBuffer of their own (transferred to the worker). */
function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer ? bytes.buffer : bytes.slice().buffer;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
