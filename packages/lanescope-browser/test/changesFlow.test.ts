// The Changes tab's flow (src/panel/changes.ts) with a fake fetch (synthetic
// BAW answers) and a fake worker: the choices by track, the remembered
// baseline per app, a snapshot downloaded once and then taken from the
// worker's cache, a track's tip downloaded every time, a refresh of the
// branch comparing again without a download, the errors (session, 404, a
// wrong export, memory), Cancel, Open full report with its deep link, and
// the report hash helpers.

import { describe, expect, it } from 'vitest';
import { formatDeepLink } from 'twx-diff-report';
import type { FetchLike } from '../src/baw/client';
import { SIGN_IN_MESSAGE } from '../src/baw/messages';
import { WRONG_BASELINE_MESSAGE, type Baseline } from '../src/baw/snapshots';
import { BASELINES_KEY, ChangesController, MEMORY_MESSAGE, NO_SNAPSHOTS_MESSAGE, type ChangesState, type ChangesWorker, type Head } from '../src/panel/changes';
import type { BaselineRequest, ChangesSummary } from '../src/protocol';
import { objectLink, reportHash, reportIdOf } from '../src/report/hash';
import { branchesResponse, processAppsResponse, SYN_APP_ID, SYN_BRANCH_ID, SYN_FEATURE_BRANCH_ID, SYN_SNAPSHOT_ID } from './fakeBaw';

const BAW = 'https://baw.example.test';
const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9, 9]);
const HEAD: Head = { kind: 'baw', origin: BAW, base: BAW, appId: SYN_APP_ID, appName: 'Synthetic App', trackId: SYN_BRANCH_ID, trackName: 'Main' };
const SNAP: Extract<Baseline, { kind: 'snapshot' }> = { kind: 'snapshot', appId: SYN_APP_ID, snapshotId: SYN_SNAPSHOT_ID, name: '1.0', trackId: SYN_BRANCH_ID, trackName: 'Main' };
const TIP: Extract<Baseline, { kind: 'track' }> = { kind: 'track', appId: SYN_APP_ID, trackId: SYN_FEATURE_BRANCH_ID, trackName: 'Feature' };

const SUMMARY: ChangesSummary = {
  app: 'Synthetic App (SYN)',
  snapshots: '1.0',
  base: 'Main › 1.0.twx',
  head: 'Synthetic App',
  status: 'changed',
  rows: [],
  countsNote: '',
  objectsLine: 'Objects: 1 added.',
  toolkits: [],
  issues: 0,
  groups: [{ label: 'Services', objects: [{ id: '1.a', kind: 'Service flow', name: 'A', status: 'added', lines: [], calledBy: [] }] }],
  hasChanges: true,
  includeToolkits: false,
};

/** A fake worker: holds a baseline by key, caches snapshots, answers compare with SUMMARY (or fails as told). */
class FakeWorker implements ChangesWorker {
  held: string | undefined;
  cache = new Set<string>();
  requests: Array<Omit<BaselineRequest, 'bytes'> & { bytes?: number }> = [];
  compares: boolean[] = [];
  reports = 0;
  /** Answer to the next baseline with bytes. */
  refuse: string | undefined;
  compareFails: string | undefined;
  async baseline(req: BaselineRequest) {
    const { bytes, ...rest } = req;
    this.requests.push({ ...rest, ...(bytes ? { bytes: bytes.byteLength } : {}) });
    if (req.bytes) {
      if (this.refuse) throw new Error(this.refuse);
      this.held = req.key;
      if (req.cache) this.cache.add(req.key);
      return { ready: true, fromCache: false, ms: 1 };
    }
    if (this.held === req.key && !req.fresh) return { ready: true, fromCache: false, ms: 1 };
    if (req.cache && this.cache.has(req.key)) {
      this.held = req.key;
      return { ready: true, fromCache: true, ms: 1 };
    }
    return { ready: false, fromCache: false, ms: 1 };
  }
  async compare(includeToolkits: boolean) {
    this.compares.push(includeToolkits);
    if (this.compareFails) throw new Error(this.compareFails);
    return { summary: { ...SUMMARY, includeToolkits }, ms: 5 };
  }
  async report() {
    this.reports++;
    return { reportId: `r${this.reports}`, ms: 9 };
  }
  async clearCache() {
    // As the worker: the cache and the baseline it holds.
    this.cache.clear();
    this.held = undefined;
    return { entries: 0, bytes: 0 };
  }
  async cacheInfo() {
    return { entries: this.cache.size, bytes: this.cache.size * ZIP.length };
  }
}

function setup() {
  const requests: string[] = [];
  const stored = new Map<string, unknown>();
  const opened: string[] = [];
  const server = {
    processApps: () => Response.json(processAppsResponse()),
    branches: () => Response.json(branchesResponse(SYN_APP_ID)),
    export: ((): Response => new Response(ZIP, { headers: { 'content-length': String(ZIP.length) } })) as (url: string, init: RequestInit) => Response,
  };
  const fetchFn: FetchLike = async (url, init) => {
    requests.push(url.replace(BAW, ''));
    if (init.credentials !== 'include') throw new Error('every request must carry the browser session');
    if (url.endsWith('/processApps')) return server.processApps();
    if (url.endsWith('/branches')) return server.branches();
    return server.export(url, init);
  };
  const worker = new FakeWorker();
  const platform = {
    loadStored: async (name: string) => stored.get(name),
    saveStored: async (name: string, value: unknown) => void stored.set(name, JSON.parse(JSON.stringify(value))),
    openPage: async (path: string) => void opened.push(path),
  };
  const changes = new ChangesController({ fetch: fetchFn, worker, platform, maxBytes: 1000 });
  const states: ChangesState[] = [];
  changes.onChange((s) => states.push(s));
  return { changes, worker, requests, stored, opened, server, states };
}

const EXPORT_SNAPSHOT = `/bpm/repo/projects/${SYN_APP_ID}/export?snapshot=${SYN_SNAPSHOT_ID}`;

describe('ChangesController', () => {
  it('lists the snapshots by track when the tab is shown, the open track first', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    expect(s.requests).toEqual([]);
    await s.changes.show();
    expect(s.requests.sort()).toEqual([`/bpm/repo/projects/${SYN_APP_ID}/branches`, '/rest/bpm/wle/v1/processApps']);
    const choices = s.changes.current.choices!;
    expect('groups' in choices && choices.groups.map((g) => [g.track.name, g.isOpen, g.snapshots.map((x) => x.name)])).toEqual([
      ['Main', true, ['1.0', '0.9']],
      ['Feature', false, ['F1']],
    ]);
    expect(s.changes.current.summary).toBeUndefined();
  });

  it('downloads a snapshot once, remembers the choice for the app, and takes it from the cache afterwards', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.show();
    await s.changes.choose(SNAP);
    expect(s.requests.filter((r) => r.includes('/export'))).toEqual([EXPORT_SNAPSHOT]);
    expect(s.worker.requests.map((r) => [r.key, r.cache, r.bytes])).toEqual([
      [`${BAW}|${SYN_APP_ID}|${SYN_SNAPSHOT_ID}`, true, undefined],
      [`${BAW}|${SYN_APP_ID}|${SYN_SNAPSHOT_ID}`, true, ZIP.length],
    ]);
    expect(s.worker.requests[1].headAppId).toBe(SYN_APP_ID);
    expect(s.changes.current.summary?.app).toBe('Synthetic App (SYN)');
    expect(s.changes.current.compared).toMatchObject({ fromCache: false, downloadMs: expect.any(Number) });
    expect(s.stored.get(BASELINES_KEY)).toEqual({ [`${BAW}|${SYN_APP_ID}`]: SNAP });
    expect(s.states.some((x) => x.activity.kind === 'downloading')).toBe(true);

    // The panel opened again: the remembered choice runs when the tab is shown, from the cache.
    const again = setup();
    again.stored.set(BASELINES_KEY, s.stored.get(BASELINES_KEY));
    again.worker.cache = s.worker.cache;
    await again.changes.setHead(HEAD);
    expect(again.changes.current.baseline).toEqual(SNAP);
    await again.changes.show();
    expect(again.requests.filter((r) => r.includes('/export'))).toEqual([]);
    expect(again.changes.current.compared).toMatchObject({ fromCache: true });
    expect(again.changes.current.compared?.downloadMs).toBeUndefined();
  });

  it('compares again after a refresh of the branch, with the baseline the worker holds (no download)', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    // A remembered choice not shown yet: a refresh downloads nothing.
    s.stored.set(BASELINES_KEY, { [`${BAW}|${SYN_APP_ID}`]: SNAP });
    await s.changes.setHead({ ...HEAD, appId: SYN_APP_ID });
    await s.changes.setHead({ ...HEAD });
    expect(s.requests).toEqual([]);
    await s.changes.choose(SNAP);
    const exports = s.requests.filter((r) => r.includes('/export')).length;
    await s.changes.setHead({ ...HEAD });
    expect(s.requests.filter((r) => r.includes('/export')).length).toBe(exports);
    expect(s.worker.compares).toHaveLength(2);
    expect(s.changes.current.summary).toBeDefined();
  });

  it('downloads a track tip every time it is chosen, and never caches it', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.choose(TIP);
    await s.changes.choose(TIP);
    expect(s.requests.filter((r) => r.includes('/export'))).toEqual([
      `/bpm/repo/projects/${SYN_APP_ID}/export?branch=${encodeURIComponent(SYN_FEATURE_BRANCH_ID)}`,
      `/bpm/repo/projects/${SYN_APP_ID}/export?branch=${encodeURIComponent(SYN_FEATURE_BRANCH_ID)}`,
    ]);
    expect(s.worker.requests.every((r) => r.cache === false)).toBe(true);
    expect(s.worker.cache.size).toBe(0);
  });

  it('compares with a .twx file, without a request', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.chooseFile('Old.twx', ZIP);
    expect(s.requests).toEqual([]);
    expect(s.worker.requests).toEqual([expect.objectContaining({ key: 'file:Old.twx', cache: false, bytes: ZIP.length, headAppId: SYN_APP_ID })]);
    expect(s.changes.current.summary).toBeDefined();
    // Toolkit contents: compared again with the file the worker holds.
    await s.changes.setIncludeToolkits(true);
    expect(s.changes.current.summary?.includeToolkits).toBe(true);
    expect(s.worker.requests).toHaveLength(2);
    await s.changes.chooseFile('Huge.twx', new Uint8Array(2000));
    expect(s.changes.current.activity).toMatchObject({ kind: 'error', message: expect.stringContaining('larger than Lanescope reads') });
  });

  it('works for a .twx file opened in the panel (no BAW): a file baseline only', async () => {
    const s = setup();
    await s.changes.setHead({ kind: 'file', name: 'New.twx', appId: SYN_APP_ID });
    await s.changes.show();
    expect(s.requests).toEqual([]);
    expect(s.changes.current.choices).toBeUndefined();
    await s.changes.chooseFile('Old.twx', ZIP);
    expect(s.changes.current.summary).toBeDefined();
  });

  it('forgets the choices and the baseline for another app', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.show();
    await s.changes.choose(SNAP);
    await s.changes.setHead({ ...HEAD, appId: '2066.other', appName: 'Other', trackId: '2063.other' });
    expect(s.changes.current.baseline).toBeUndefined();
    expect(s.changes.current.summary).toBeUndefined();
  });

  it('says to sign in when the session is gone (listing or downloading)', async () => {
    const s = setup();
    s.server.processApps = () => new Response('', { status: 401 });
    await s.changes.setHead(HEAD);
    await s.changes.show();
    expect(s.changes.current.choices).toMatchObject({ error: SIGN_IN_MESSAGE });
    s.server.export = () => new Response('', { status: 403 });
    await s.changes.choose(SNAP);
    expect(s.changes.current.activity).toMatchObject({ kind: 'error', message: SIGN_IN_MESSAGE });
  });

  it('lists the snapshots without the tracks when branches fails (but not when the session is gone)', async () => {
    const s = setup();
    s.server.branches = () => new Response('', { status: 404 });
    await s.changes.setHead(HEAD);
    await s.changes.show();
    const c = s.changes.current.choices!;
    expect('groups' in c && c.groups.map((g) => g.track.name)).toEqual(['Main', 'Feature']);
    s.server.processApps = () => Response.json({ data: {} });
    await s.changes.listChoices();
    expect(s.changes.current.choices).toMatchObject({ error: NO_SNAPSHOTS_MESSAGE });
  });

  it('reports a snapshot BAW does not know, a wrong export and a lack of memory in words', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    s.server.export = () => new Response("CWLLG3038E: The Snapshot with the id of ''x'' does not exist.", { status: 404 });
    await s.changes.choose(SNAP);
    expect(s.changes.current.activity).toMatchObject({ kind: 'error', message: expect.stringContaining('could not find this snapshot') });
    s.server.export = () => new Response(ZIP);
    s.worker.refuse = WRONG_BASELINE_MESSAGE;
    await s.changes.choose(SNAP);
    expect(s.changes.current.activity).toMatchObject({ kind: 'error', message: WRONG_BASELINE_MESSAGE });
    s.worker.refuse = undefined;
    s.worker.compareFails = 'RangeError: Array buffer allocation failed';
    await s.changes.choose(SNAP);
    expect(s.changes.current.activity).toMatchObject({ kind: 'error', message: MEMORY_MESSAGE });
  });

  it('cancels a download, keeping nothing', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    // As fetch does: the body fails when the request is aborted.
    s.server.export = (_, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(ZIP.slice(0, 4));
            init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
          },
        }),
      );
    const run = s.changes.choose(SNAP);
    await new Promise((r) => setTimeout(r, 10));
    expect(s.changes.current.activity.kind).toBe('downloading');
    s.changes.cancel();
    await run;
    expect(s.changes.current.activity).toMatchObject({ kind: 'error', message: expect.stringContaining('canceled') });
    expect(s.changes.current.summary).toBeUndefined();
  });

  it('compares again with toolkit contents when asked to', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.choose(SNAP);
    await s.changes.setIncludeToolkits(true);
    expect(s.worker.compares).toEqual([false, true]);
    expect(s.changes.current.summary?.includeToolkits).toBe(true);
  });

  it('opens the full report once per comparison, at the object asked for', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.openReport();
    expect(s.opened).toEqual([]);
    await s.changes.choose(SNAP);
    await s.changes.openReport();
    await s.changes.openReport({ object: '1.a b' });
    expect(s.worker.reports).toBe(1);
    expect(s.opened).toEqual(['report.html#report=r1', 'report.html#report=r1&object=1.a%20b']);
    await s.changes.setIncludeToolkits(true);
    await s.changes.openReport();
    expect(s.worker.reports).toBe(2);
  });

  it('clears the cache: the comparison goes, the choice stays (not loaded)', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.choose(SNAP);
    expect(s.changes.current.loaded).toBe(true);
    await s.changes.refreshCacheInfo();
    expect(s.changes.current.cache?.entries).toBe(1);
    await s.changes.clearCache();
    expect(s.changes.current.cache).toEqual({ entries: 0, bytes: 0 });
    expect(s.changes.current).toMatchObject({ baseline: SNAP, loaded: false, activity: { kind: 'idle' } });
    expect(s.changes.current.summary).toBeUndefined();
    // Showing the tab again does not download on its own after Clear cache.
    await s.changes.show();
    expect(s.requests.filter((r) => r.includes('/export'))).toHaveLength(1);
  });

  it('downloads the same snapshot once more when it is chosen again after Clear cache', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.choose(SNAP);
    await s.changes.clearCache();
    const before = s.requests.filter((r) => r.includes('/export')).length;
    await s.changes.choose(SNAP);
    expect(s.requests.filter((r) => r.includes('/export')).slice(before)).toEqual([EXPORT_SNAPSHOT]);
    expect(s.changes.current).toMatchObject({ loaded: true, compared: { fromCache: false, downloadMs: expect.any(Number) } });
    expect(s.changes.current.summary).toBeDefined();
  });

  it('Compare loads the remembered choice again after Clear cache (downloading it)', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.choose(SNAP);
    await s.changes.clearCache();
    const before = s.requests.filter((r) => r.includes('/export')).length;
    await s.changes.reload();
    expect(s.requests.filter((r) => r.includes('/export')).slice(before)).toEqual([EXPORT_SNAPSHOT]);
    expect(s.changes.current.summary).toBeDefined();
    // With nothing chosen, Compare does nothing.
    const other = setup();
    await other.changes.setHead(HEAD);
    await other.changes.reload();
    expect(other.requests).toEqual([]);
  });

  it('choosing the chosen snapshot again compares again, from the cache (never a no-op)', async () => {
    const s = setup();
    await s.changes.setHead(HEAD);
    await s.changes.choose(SNAP);
    const exports = s.requests.filter((r) => r.includes('/export')).length;
    await s.changes.choose({ ...SNAP });
    expect(s.requests.filter((r) => r.includes('/export')).length).toBe(exports);
    expect(s.worker.compares).toHaveLength(2);
    // Asked for again (fresh), not the one held: it came from the cache.
    expect(s.worker.requests.at(-1)).toMatchObject({ fresh: true });
    expect(s.changes.current.compared).toMatchObject({ fromCache: true });
  });
});

describe('report.html hash', () => {
  it('names the report and the selection as twx-diff-report’s deep links do', () => {
    expect(objectLink({ object: '1.a b', node: 'n&1' })).toBe(formatDeepLink({ object: '1.a b', node: 'n&1' }));
    expect(objectLink({})).toBe('');
    expect(reportHash('r-1', '#object=x')).toBe('#report=r-1&object=x');
    expect(reportHash('r-1', '')).toBe('#report=r-1');
    expect(reportIdOf('#report=r-1&object=x')).toBe('r-1');
    expect(reportIdOf('#object=x')).toBeUndefined();
    expect(reportIdOf('#report=../x')).toBeUndefined();
  });
});
