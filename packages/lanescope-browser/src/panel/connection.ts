// Where the panel's data comes from, without DOM code (tested in Node with
// a fake platform and a fake fetch):
//
//   1. The active tab: Process Designer with a branch, or something else.
//   2. Permission for that BAW origin (asked for on a click only).
//   3. GET assets?containerRef=: the branch's project and its objects (shown
//      as a quick list while the export downloads). When it does not answer
//      as expected, GET processApps: the one app that holds the branch (else stop).
//   4. GET export?branch=: the branch tip, with progress; Cancel aborts it.
//   5. The worker reads it; package.xml must name the same app and branch.
//
// Or "Open a .twx file…": the same reading, from a file the user picks.
//
// A tab change re-runs step 1. The same BAW and branch keeps what is
// loaded (no download again); a new branch is downloaded once permission
// is there. Data opened from a file stays until the user loads from Process
// Designer. Nothing refreshes on its own: Refresh downloads the branch tip again.

import { parseAssets, type AssetGroup } from '../baw/assets';
import { BawError, downloadExport, getAssets, getProcessApps, type FetchLike } from '../baw/client';
import { errorMessage } from '../baw/messages';
import { findBranch, parseProcessApps, ProcessAppsShapeError, type BawApp } from '../baw/processApps';
import { otherTabMessage, parseDesignerUrl, sameTarget, type DesignerTarget } from '../designer/designerUrl';
import type { Platform } from '../platform/platform';
import type { LoadSummary } from '../protocol';

export type TabState = { kind: 'designer'; target: DesignerTarget } | { kind: 'other'; message: string };

export type Activity =
  | { kind: 'idle' }
  /** The tab's BAW origin is not granted yet: the panel shows "Allow Lanescope on <origin>". */
  | { kind: 'needs-permission'; origin: string; denied?: boolean }
  /** An http:// BAW: the manifest allows https origins only. */
  | { kind: 'https-only'; origin: string }
  | { kind: 'resolving'; target: DesignerTarget }
  | { kind: 'downloading'; target: DesignerTarget; app: BawApp; received: number; total?: number }
  | { kind: 'reading'; label: string }
  | { kind: 'error'; message: string; details?: string[] };

export type Source =
  | {
      kind: 'baw';
      target: DesignerTarget;
      app: BawApp;
      branchName?: string;
      isDefault: boolean;
      at: Date;
      bytes: number;
      downloadMs: number;
      summary: LoadSummary;
      /** How the app of the branch was found. */
      resolvedBy: 'assets' | 'processApps';
    }
  | { kind: 'file'; name: string; at: Date; bytes: number; summary: LoadSummary };

/** The branch's objects by kind (from assets), shown while its export downloads. */
export interface QuickList {
  app: string;
  groups: AssetGroup[];
  count: number;
}

export interface ConnectionState {
  tab: TabState;
  activity: Activity;
  /** What is loaded and searchable. */
  source?: Source;
  /** The objects of the branch being downloaded, when assets listed them. */
  quickList?: QuickList;
}

type Resolved = { app: BawApp; branchName?: string; isDefault: boolean; by: 'assets' | 'processApps'; quickList?: QuickList };

export interface ConnectionDeps {
  platform: Platform;
  fetch: FetchLike;
  /** Hands the bytes to the worker (which then holds them, replacing what it held); `name` labels the file. */
  process(bytes: Uint8Array, name: string): Promise<LoadSummary>;
  /** Largest export or file read. */
  maxBytes: number;
  now?: () => Date;
  clock?: () => number;
}

export const NOT_FOUND_MESSAGE =
  'Lanescope could not find the process app of this branch, so nothing was downloaded. It finds process apps only (not toolkits), and a branch must be the default branch or have a snapshot.';
export const AMBIGUOUS_MESSAGE = 'More than one process app names this branch, so nothing was downloaded.';
export const WRONG_BRANCH_MESSAGE = 'BAW sent another process app or branch than the one open in Process Designer, so it was not loaded. Press Refresh to try again.';

export class Connection {
  private state: ConnectionState = { tab: { kind: 'other', message: otherTabMessage('no-tab') }, activity: { kind: 'idle' } };
  private readonly listeners: Array<(s: ConnectionState) => void> = [];
  private abort: AbortController | undefined;
  /** Bumped by every load; a load that is no longer the last one changes nothing. */
  private generation = 0;
  private readonly now: () => Date;
  private readonly clock: () => number;

  constructor(private readonly deps: ConnectionDeps) {
    this.now = deps.now ?? (() => new Date());
    this.clock = deps.clock ?? (() => performance.now());
  }

  get current(): ConnectionState {
    return this.state;
  }

  onChange(listener: (s: ConnectionState) => void): void {
    this.listeners.push(listener);
  }

  /** Reads the active tab again and does what it calls for (see the head of this file). */
  async refreshTab(): Promise<void> {
    const parsed = parseDesignerUrl(await this.deps.platform.targetUrl());
    if (parsed.kind === 'other') {
      const busy = this.state.activity.kind === 'downloading' || this.state.activity.kind === 'resolving' || this.state.activity.kind === 'reading';
      // Permission prompts and errors belong to the tab they were about.
      this.set({ tab: { kind: 'other', message: otherTabMessage(parsed.reason) }, ...(busy ? {} : { activity: { kind: 'idle' } }) });
      return;
    }
    const target = parsed.target;
    const before = this.state;
    const sameTab = before.tab.kind === 'designer' && sameTarget(before.tab.target, target);
    this.set({ tab: { kind: 'designer', target } });
    const a = before.activity;
    if ((a.kind === 'resolving' || a.kind === 'downloading') && sameTarget(a.target, target)) return;
    if (before.source?.kind === 'baw' && sameTarget(before.source.target, target)) {
      if (a.kind === 'needs-permission' || a.kind === 'https-only') this.set({ activity: { kind: 'idle' } });
      return;
    }
    // A file the user opened stays until they load from Process Designer.
    if (before.source?.kind === 'file') {
      if (!sameTab && a.kind !== 'reading') this.set({ activity: { kind: 'idle' } });
      return;
    }
    // The same tab after an error: wait for Refresh (no download on every focus change).
    if (sameTab && a.kind === 'error') return;
    await this.connect(target, false);
  }

  /** "Allow Lanescope on <origin>": asks for the tab's origin (must run from a click), then downloads. */
  async allow(): Promise<void> {
    const tab = this.state.tab;
    if (tab.kind !== 'designer') return;
    const granted = await this.deps.platform.requestOrigin(tab.target.origin);
    if (!granted) {
      this.set({ activity: { kind: 'needs-permission', origin: tab.target.origin, denied: true } });
      return;
    }
    await this.load(tab.target);
  }

  /** Refresh: downloads the branch tip again (the tab's branch, else the one loaded). */
  async refresh(): Promise<void> {
    const tab = this.state.tab;
    const target = tab.kind === 'designer' ? tab.target : this.state.source?.kind === 'baw' ? this.state.source.target : undefined;
    if (target) await this.connect(target, true);
  }

  /** Cancel: stops the download in progress; what was loaded before stays. */
  cancel(): void {
    this.abort?.abort();
  }

  /** "Open a .twx file…": reads the bytes of a file the user picked. */
  async openFile(name: string, bytes: Uint8Array): Promise<void> {
    this.abort?.abort();
    const gen = ++this.generation;
    if (bytes.length > this.deps.maxBytes) {
      this.set({ activity: { kind: 'error', message: errorMessage(new BawError('too-large', String(this.deps.maxBytes))).message } });
      return;
    }
    this.set({ activity: { kind: 'reading', label: name } });
    // Read before the worker takes the bytes (they are transferred, not copied).
    const size = bytes.length;
    try {
      const summary = await this.deps.process(bytes, name);
      if (gen !== this.generation) return;
      this.set({ activity: { kind: 'idle' }, source: { kind: 'file', name, at: this.now(), bytes: size, summary } });
    } catch (err) {
      if (gen !== this.generation) return;
      this.set({ activity: { kind: 'error', message: `${name} could not be read as a .twx export.`, details: [err instanceof Error ? err.message : String(err)] }, source: undefined });
    }
  }

  private async connect(target: DesignerTarget, force: boolean): Promise<void> {
    if (!(await this.deps.platform.hasOrigin(target.origin))) {
      this.set({ activity: target.origin.startsWith('https:') ? { kind: 'needs-permission', origin: target.origin } : { kind: 'https-only', origin: target.origin } });
      return;
    }
    if (!force && this.state.source?.kind === 'baw' && sameTarget(this.state.source.target, target)) return;
    await this.load(target);
  }

  private async load(target: DesignerTarget): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const gen = ++this.generation;
    const current = () => gen === this.generation;
    this.set({ activity: { kind: 'resolving', target } });
    /** The worker was handed the bytes: what it held before is gone. */
    let replaced = false;
    try {
      const match = await this.resolve(target, abort.signal);
      if (!current()) return;
      if (match.kind !== 'found') {
        this.set({ activity: { kind: 'error', message: match.kind === 'not-found' ? NOT_FOUND_MESSAGE : AMBIGUOUS_MESSAGE } });
        return;
      }
      const { app } = match;
      this.set({ activity: { kind: 'downloading', target, app, received: 0 }, ...(match.quickList ? { quickList: match.quickList } : {}) });
      const download = await downloadExport(this.deps.fetch, target.base, app.id, { branch: target.containerRef }, {
        signal: abort.signal,
        maxBytes: this.deps.maxBytes,
        now: this.clock,
        onProgress: (p) => {
          if (current()) this.set({ activity: { kind: 'downloading', target, app, received: p.received, ...(p.total !== undefined ? { total: p.total } : {}) } });
        },
      });
      if (!current()) return;
      this.set({ activity: { kind: 'reading', label: app.name } });
      replaced = true;
      // Read before the worker takes the bytes (they are transferred, not copied).
      const size = download.bytes.length;
      const summary = await this.deps.process(download.bytes, app.name);
      if (!current()) return;
      const id = summary.identity;
      if ((id.branchId !== undefined && id.branchId !== target.containerRef) || (id.projectId !== undefined && id.projectId !== app.id)) {
        // The worker now holds the wrong export: nothing may be searched in it.
        this.set({ activity: { kind: 'error', message: WRONG_BRANCH_MESSAGE }, source: undefined });
        return;
      }
      this.set({
        activity: { kind: 'idle' },
        source: {
          kind: 'baw',
          target,
          app,
          ...(match.branchName ?? id.branchName ? { branchName: match.branchName ?? id.branchName } : {}),
          isDefault: match.isDefault,
          at: this.now(),
          bytes: size,
          downloadMs: download.ms,
          summary,
          resolvedBy: match.by,
        },
        quickList: undefined,
      });
    } catch (err) {
      if (!current()) return;
      if (replaced) {
        this.set({ activity: { kind: 'error', message: 'The export could not be read.', details: [err instanceof Error ? err.message : String(err)] }, source: undefined });
        return;
      }
      const { message, details } = errorMessage(err, target.origin);
      this.set({ activity: { kind: 'error', message, ...(details ? { details } : {}) } });
    } finally {
      if (this.abort === abort) this.abort = undefined;
      if (current() && this.state.quickList) this.set({ quickList: undefined });
    }
  }

  /**
   * The app of the branch: from assets (Process Designer's own call, which
   * names the branch's project), else from processApps. Assets failing in
   * any way but a cancel falls back to processApps; a session error then
   * comes from processApps.
   */
  private async resolve(target: DesignerTarget, signal: AbortSignal): Promise<({ kind: 'found' } & Resolved) | { kind: 'not-found' } | { kind: 'ambiguous' }> {
    try {
      const assets = parseAssets(await getAssets(this.deps.fetch, target.base, target.containerRef, signal), target.containerRef);
      return {
        kind: 'found',
        app: assets.app,
        ...(assets.branchName ? { branchName: assets.branchName } : {}),
        isDefault: false,
        by: 'assets',
        quickList: { app: assets.app.name, groups: assets.groups, count: assets.count },
      };
    } catch (err) {
      if (signal.aborted || (err instanceof BawError && err.kind === 'aborted')) throw err;
    }
    let apps: BawApp[];
    try {
      apps = parseProcessApps(await getProcessApps(this.deps.fetch, target.base, signal));
    } catch (err) {
      if (err instanceof ProcessAppsShapeError) throw new BawError('bad-response', err.message, { request: 'GET /rest/bpm/wle/v1/processApps', body: err.message });
      throw err;
    }
    const match = findBranch(apps, target.containerRef);
    if (match.kind !== 'found') return { kind: match.kind };
    return { kind: 'found', app: match.app, ...(match.branchName ? { branchName: match.branchName } : {}), isDefault: match.isDefault, by: 'processApps' };
  }

  private set(patch: Partial<ConnectionState>): void {
    const next = { ...this.state, ...patch };
    if ('source' in patch && patch.source === undefined) delete next.source;
    if ('quickList' in patch && patch.quickList === undefined) delete next.quickList;
    this.state = next;
    for (const l of this.listeners) l(this.state);
  }
}
