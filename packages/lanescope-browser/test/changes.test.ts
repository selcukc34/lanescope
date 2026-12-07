// Changes in the worker (src/worker/changes.ts through WorkerSession) on
// twx-diff's synthetic pair: the head is opened as the branch, the base is
// the baseline (a snapshot, a track's tip or a file). The baseline is
// checked against package.xml (another snapshot or app is refused, as BAW
// sends one without an error), cached for snapshots only (LRU, a size limit,
// Clear cache), kept over a refresh of the branch; the summary has the pull
// request comment's structure and links rows to Details of the branch; the
// full report's data is stored for report.html.

import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { NOTIFY_SERVICE_ID, PARCEL_BO_ID, PRICE_SERVICE_ID, SCORE_SERVICE_ID, syntheticPair } from 'twx-diff/testing';
import type { ReportData } from 'twx-diff-report';
import { OTHER_APP_FILE_MESSAGE, WRONG_BASELINE_MESSAGE, type Baseline } from '../src/baw/snapshots';
import { isWorkerReply, type ChangeObject, type ChangesSummary, type PanelRequest, type WorkerReply } from '../src/protocol';
import type { ReportStore, StoredReport } from '../src/storage/idb';
import { BaselineCache, snapshotKey, type CacheMeta, type CacheStore } from '../src/worker/baselineCache';
import { WorkerSession } from '../src/worker/session';
import { SYN_APP_ID, SYN_BRANCH_ID, SYN_FEATURE_BRANCH_ID, SYN_SNAPSHOT_ID, SYN_WRONG_SNAPSHOT_ID } from './fakeBaw';

const BPD_ID = '25.00000000-0000-4000-8000-000000000001';
const ORIGIN = 'https://baw.example.test';

/** An in-memory CacheStore, counting reads of bytes. */
class MemoryStore implements CacheStore {
  meta = new Map<string, CacheMeta>();
  bytes = new Map<string, Uint8Array>();
  reads = 0;
  cleared = 0;
  list = async () => [...this.meta.values()];
  get = async (key: string) => {
    this.reads++;
    return this.bytes.get(key);
  };
  put = async (meta: CacheMeta, bytes: Uint8Array) => {
    this.meta.set(meta.key, meta);
    this.bytes.set(meta.key, bytes.slice());
  };
  touch = async (key: string, usedAt: number) => {
    const m = this.meta.get(key);
    if (m) this.meta.set(key, { ...m, usedAt });
  };
  delete = async (key: string) => {
    this.meta.delete(key);
    this.bytes.delete(key);
  };
  clear = async () => {
    this.cleared++;
    this.meta.clear();
    this.bytes.clear();
  };
}

class MemoryReports implements ReportStore {
  all = new Map<string, StoredReport>();
  put = async (r: StoredReport) => void this.all.set(r.id, r);
  get = async (id: string) => this.all.get(id);
}

type Request = PanelRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;
let next = 0;
async function ask<T extends WorkerReply['type']>(s: WorkerSession, request: Request, type: T): Promise<Extract<WorkerReply, { type: T }>> {
  const reply = await s.handle({ ...request, id: ++next } as PanelRequest);
  expect(isWorkerReply(reply), JSON.stringify(reply).slice(0, 500)).toBe(true);
  if (reply.type !== type) throw new Error(`Expected ${type}, got ${JSON.stringify(reply).slice(0, 500)}`);
  return reply as Extract<WorkerReply, { type: T }>;
}

const buffer = (b: Uint8Array) => b.slice().buffer;

/** The export with its package.xml edited (another snapshot, another app). */
async function withPackage(bytes: Uint8Array, edit: (xml: string) => string): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  zip.file('META-INF/package.xml', edit(await zip.file('META-INF/package.xml')!.async('string')));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

const SNAPSHOT: Baseline = { kind: 'snapshot', appId: SYN_APP_ID, snapshotId: SYN_SNAPSHOT_ID, name: '1.0', trackId: SYN_BRANCH_ID, trackName: 'Main' };
const KEY = snapshotKey(ORIGIN, SYN_APP_ID, SYN_SNAPSHOT_ID);

let pair: { base: Uint8Array; head: Uint8Array };
beforeAll(async () => {
  pair = await syntheticPair();
});

async function session(store = new MemoryStore(), reports = new MemoryReports()) {
  const s = new WorkerSession(undefined, { cache: new BaselineCache(store), reports });
  await ask(s, { type: 'load', bytes: buffer(pair.head), name: 'Synthetic App' }, 'loaded');
  return { s, store, reports };
}

const all = (summary: ChangesSummary): ChangeObject[] => summary.groups.flatMap((g) => g.objects);
const named = (summary: ChangesSummary, name: string) => all(summary).find((o) => o.name === name)!;

describe('the baseline', () => {
  it('asks for the bytes when it is neither held nor cached, then checks, caches and compares', async () => {
    const { s, store } = await session();
    expect(await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true }, 'baseline')).toMatchObject({ ready: false, fromCache: false });
    expect(await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base), headAppId: SYN_APP_ID }, 'baseline')).toMatchObject({ ready: true, fromCache: false });
    expect([...store.meta.values()]).toEqual([expect.objectContaining({ key: KEY, label: 'Main › 1.0', size: pair.base.length })]);
    const { summary } = await ask(s, { type: 'compare', includeToolkits: false }, 'compared');
    expect(summary.hasChanges).toBe(true);
    // A second session (the panel opened again) takes it from the cache: no download.
    const again = await session(store);
    expect(await ask(again.s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true }, 'baseline')).toMatchObject({ ready: true, fromCache: true });
    expect((await ask(again.s, { type: 'compare', includeToolkits: false }, 'compared')).summary).toEqual(summary);
  });

  it('keeps the baseline when the branch is read again (Refresh), and compares with the new tip', async () => {
    const { s, store } = await session();
    await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base) }, 'baseline');
    await ask(s, { type: 'compare', includeToolkits: false }, 'compared');
    // The tip is now the base itself: nothing changed.
    await ask(s, { type: 'load', bytes: buffer(pair.base), name: 'Synthetic App' }, 'loaded');
    const reads = store.reads;
    expect(await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true }, 'baseline')).toMatchObject({ ready: true, fromCache: false });
    expect(store.reads).toBe(reads);
    const { summary } = await ask(s, { type: 'compare', includeToolkits: false }, 'compared');
    expect(summary.hasChanges).toBe(false);
    expect(summary.objectsLine).toMatch(/^Objects: 0 added, 0 removed, 0 changed, \d+ unchanged/);
  });

  it('refuses another snapshot or another app than asked for, and keeps nothing of it', async () => {
    const { s, store } = await session();
    // BAW answers a snapshot id of another app with that app's snapshot, without an error.
    const other = await withPackage(pair.base, (x) => x.replace('<snapshot id="2064.syn"', `<snapshot id="${SYN_WRONG_SNAPSHOT_ID}"`));
    const wrong = await s.handle({ type: 'baseline', id: ++next, key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(other) });
    expect(wrong).toMatchObject({ type: 'failed', message: WRONG_BASELINE_MESSAGE });
    const otherApp = await withPackage(pair.base, (x) => x.replace('<project id="2066.syn"', '<project id="2066.other"'));
    expect(await s.handle({ type: 'baseline', id: ++next, key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(otherApp) })).toMatchObject({ type: 'failed', message: WRONG_BASELINE_MESSAGE });
    expect(store.meta.size).toBe(0);
    expect(await s.handle({ type: 'compare', id: ++next, includeToolkits: false })).toMatchObject({ type: 'failed', message: 'Choose what to compare with first.' });
  });

  it('takes a track tip and a file without caching them; a file of another app is refused', async () => {
    const { s, store } = await session();
    const tipBytes = await withPackage(pair.base, (x) => x.replace('<branch id="2063.syn"', `<branch id="${SYN_FEATURE_BRANCH_ID}"`));
    const tip: Baseline = { kind: 'track', appId: SYN_APP_ID, trackId: SYN_FEATURE_BRANCH_ID, trackName: 'Feature' };
    expect(await ask(s, { type: 'baseline', key: `track:${SYN_FEATURE_BRANCH_ID}`, baseline: tip, cache: false, bytes: buffer(tipBytes) }, 'baseline')).toMatchObject({ ready: true });
    expect((await ask(s, { type: 'compare', includeToolkits: false }, 'compared')).summary.base).toBe('Feature › tip.twx');
    const file: Baseline = { kind: 'file', name: 'Synthetic 1.0.twx' };
    await ask(s, { type: 'baseline', key: 'file', baseline: file, headAppId: SYN_APP_ID, cache: false, bytes: buffer(pair.base) }, 'baseline');
    expect((await ask(s, { type: 'compare', includeToolkits: false }, 'compared')).summary.base).toBe('Synthetic 1.0.twx');
    // Held (compared again with toolkit contents, or after a refresh), never cached.
    expect(await ask(s, { type: 'baseline', key: 'file', baseline: file, cache: false }, 'baseline')).toMatchObject({ ready: true, fromCache: false });
    const otherApp = await withPackage(pair.base, (x) => x.replace('<project id="2066.syn"', '<project id="2066.other"'));
    expect(await s.handle({ type: 'baseline', id: ++next, key: 'file', baseline: file, headAppId: SYN_APP_ID, cache: false, bytes: buffer(otherApp) })).toMatchObject({ type: 'failed', message: OTHER_APP_FILE_MESSAGE });
    expect(store.meta.size).toBe(0);
  });

  it('says so for bytes that are not a .twx', async () => {
    const { s } = await session();
    const r = await s.handle({ type: 'baseline', id: ++next, key: KEY, baseline: SNAPSHOT, cache: true, bytes: new Uint8Array([1, 2, 3]).buffer });
    expect(r.type).toBe('failed');
  });
});

describe('the summary', () => {
  let summary: ChangesSummary;
  beforeAll(async () => {
    const { s } = await session();
    await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base) }, 'baseline');
    summary = (await ask(s, { type: 'compare', includeToolkits: false }, 'compared')).summary;
  });

  it('has the comment’s header: the table, the object counts, the toolkits', () => {
    expect(summary.app).toBe('Synthetic App (SYN)');
    expect(summary.base).toBe('Main › 1.0.twx');
    expect(summary.head).toBe('Synthetic App');
    expect(summary.rows.map((r) => r.label)).toContain('Activities');
    expect(summary.objectsLine).toMatch(/^Objects: 1 added, 1 removed, \d+ changed, \d+ unchanged; layout only: 1 object\(s\), \d+ element\(s\); regenerated by BAW, no visible change: 1 object\(s\)\.$/);
    expect(summary.toolkits).toEqual([expect.stringMatching(/^Snapshot changed: Synthetic Kit/)]);
    expect(summary.includeToolkits).toBe(false);
  });

  it('groups the objects as the report does, with their status', () => {
    expect(summary.groups.map((g) => g.label)).toEqual(['Processes', 'Services', 'Business objects', 'EPVs', 'Environment variables']);
    expect(named(summary, 'Score Order')).toMatchObject({ id: SCORE_SERVICE_ID, status: 'added', kind: 'Service flow' });
    expect(named(summary, 'Notify Customer')).toMatchObject({ id: NOTIFY_SERVICE_ID, status: 'removed' });
    expect(named(summary, 'Parcel')).toMatchObject({ id: PARCEL_BO_ID, status: 'changed' });
  });

  it('writes twx-diff’s lines, scripts by their line counts only (no code)', () => {
    const order = named(summary, 'Synthetic Order');
    const texts = order.lines.map((l) => l.text);
    // As the pull request comment writes them (twx-diff's renderMarkdown), without the markdown.
    expect(texts).toEqual([
      'Service task "Review Order": Called: "Price Order" → Route Shipment',
      'Added Service task "Score" (input mappings: amount) → calls Score Order',
      'Exclusive gateway "Approved?": Default flow: "no" → (none)',
      'End event "Completed": Renamed from "Done"',
      'Removed End event "Rejected"',
      'Added Flow "Review Order → Score"',
      'Added Flow "Score → Approved?"',
      'Removed Flow "no"',
      'Layout only (moved or resized): Start',
    ]);
    const price = named(summary, 'Price Order');
    expect(price.lines.map((l) => l.text)).toEqual(['Script task "Compute Total": Script: changed (+2 −1 lines)']);
    expect(price.calledBy.map((l) => l.text)).toEqual(['Route Shipment › Call Price']);
    expect(summary.issues).toBe(6);
    expect(JSON.stringify(summary)).not.toMatch(/tw\.local\.\w+ = /);
  });

  it('links what Details can open in the branch: objects, the called object, the callers', () => {
    expect(named(summary, 'Synthetic Order').ref).toEqual({ kind: 'process', id: `id_${BPD_ID}` });
    expect(named(summary, 'Price Order').ref).toEqual({ kind: 'service', id: PRICE_SERVICE_ID });
    expect(named(summary, 'Parcel').ref).toEqual({ kind: 'dataType', id: 'Parcel', target: { type: 'dataType', name: 'Parcel' } });
    // Removed: not in the branch; an EPV: not in the model.
    expect(named(summary, 'Notify Customer').ref).toBeUndefined();
    expect(named(summary, 'Shipping Settings').ref).toBeUndefined();
    const score = named(summary, 'Synthetic Order').lines.find((l) => l.text.startsWith('Added Service task "Score"'))!;
    expect(score.link).toEqual({ objectId: SCORE_SERVICE_ID, ref: { kind: 'service', id: SCORE_SERVICE_ID } });
    expect(named(summary, 'Score Order').calledBy).toEqual([{ text: 'Synthetic Order › Score', link: { objectId: BPD_ID, ref: { kind: 'process', id: `id_${BPD_ID}` } } }]);
  });

  it('opens Details of a linked object in the branch', async () => {
    const { s } = await session();
    const d = await ask(s, { type: 'details', ref: named(summary, 'Price Order').ref! }, 'details');
    expect(d.details?.name).toBe('Price Order');
  });

  it('lists the objects inside a toolkit when asked to', async () => {
    const { s } = await session();
    await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base) }, 'baseline');
    const withKits = (await ask(s, { type: 'compare', includeToolkits: true }, 'compared')).summary;
    const inner = withKits.groups.find((g) => g.label === 'Inside toolkit Synthetic Kit')!;
    expect(inner.objects).toEqual([expect.objectContaining({ name: 'Send Notice', toolkit: 'Synthetic Kit' })]);
    expect(inner.objects[0].ref).toBeUndefined();
  });
});

describe('the full report', () => {
  it('stores the report’s data of the last comparison for report.html', async () => {
    const { s, reports } = await session();
    expect(await s.handle({ type: 'report', id: ++next })).toMatchObject({ type: 'failed', message: 'Compare first.' });
    await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base) }, 'baseline');
    await ask(s, { type: 'compare', includeToolkits: false }, 'compared');
    const { reportId } = await ask(s, { type: 'report' }, 'report');
    const data = reports.all.get(reportId)!.data as ReportData;
    expect(data.app.name).toBe('Synthetic App');
    expect(data.objects.some((o) => o.key === BPD_ID && o.diagrams?.head !== undefined)).toBe(true);
    // A refresh drops the comparison: the report is of what is shown only.
    await ask(s, { type: 'load', bytes: buffer(pair.head), name: 'Synthetic App' }, 'loaded');
    expect(await s.handle({ type: 'report', id: ++next })).toMatchObject({ type: 'failed', message: 'Compare first.' });
  }, 30_000);
});

describe('BaselineCache', () => {
  const bytes = (n: number) => new Uint8Array(n).fill(7);

  it('drops the least recently used entries to stay within the limit', async () => {
    let t = 0;
    const store = new MemoryStore();
    const cache = new BaselineCache(store, 100, () => ++t);
    await cache.put('a', 'A', bytes(40));
    await cache.put('b', 'B', bytes(40));
    await cache.get('a');
    await cache.put('c', 'C', bytes(40));
    expect([...store.meta.keys()].sort()).toEqual(['a', 'c']);
    expect(await cache.info()).toEqual({ entries: 2, bytes: 80 });
    // The same key again replaces it (its old size does not count).
    await cache.put('c', 'C', bytes(60));
    expect(await cache.info()).toEqual({ entries: 2, bytes: 100 });
  });

  it('does not keep what is larger than the limit, and empties on clear', async () => {
    const store = new MemoryStore();
    const cache = new BaselineCache(store, 100);
    expect(await cache.put('big', 'Big', bytes(101))).toBe(false);
    expect(store.meta.size).toBe(0);
    await cache.put('a', 'A', bytes(10));
    expect(await cache.get('missing')).toBeUndefined();
    await cache.clear();
    expect(await cache.info()).toEqual({ entries: 0, bytes: 0 });
  });

  it('is emptied by clearCache, and says what it holds', async () => {
    const { s, store } = await session();
    await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base) }, 'baseline');
    expect(await ask(s, { type: 'cacheInfo' }, 'cache')).toEqual({ type: 'cache', id: next, entries: 1, bytes: pair.base.length });
    expect(await ask(s, { type: 'clearCache' }, 'cache')).toMatchObject({ entries: 0, bytes: 0 });
    expect(store.cleared).toBe(1);
    // The baseline held in memory goes too: it must be loaded again.
    expect(await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true }, 'baseline')).toMatchObject({ ready: false });
    expect(await s.handle({ type: 'compare', id: ++next, includeToolkits: false })).toMatchObject({ type: 'failed' });
  });

  it('loads a fresh baseline from the cache rather than the one held', async () => {
    const { s, store } = await session();
    await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, bytes: buffer(pair.base) }, 'baseline');
    const reads = store.reads;
    expect(await ask(s, { type: 'baseline', key: KEY, baseline: SNAPSHOT, cache: true, fresh: true }, 'baseline')).toMatchObject({ ready: true, fromCache: true });
    expect(store.reads).toBe(reads + 1);
  });
});
