// The extension's IndexedDB (database "lanescope", in the extension's own
// origin: the panel's worker writes it, report.html reads it; nothing else
// can). Three stores:
//
//   snapshotMeta   key → { key, label, size, usedAt }   what the cache holds (read without the bytes)
//   snapshotBytes  key → Uint8Array                     a snapshot's .twx
//   reports        id  → { id, createdAt, data }        the full report's data (twx-diff-report's ReportData)
//
// Only snapshot exports (which never change) and report data are kept; the
// branch tip never is. See ../worker/baselineCache for the size limit.

import type { CacheMeta, CacheStore } from '../worker/baselineCache';

export const DB_NAME = 'lanescope';
const DB_VERSION = 1;
const META = 'snapshotMeta';
const BYTES = 'snapshotBytes';
const REPORTS = 'reports';

/** A stored report: its data is twx-diff-report's ReportData (not checked here). */
export interface StoredReport {
  id: string;
  createdAt: number;
  data: unknown;
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

let opening: Promise<IDBDatabase> | undefined;

export function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(BYTES)) db.createObjectStore(BYTES);
      if (!db.objectStoreNames.contains(REPORTS)) db.createObjectStore(REPORTS, { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB could not be opened'));
  }).catch((err: unknown) => {
    opening = undefined;
    throw err;
  });
  return opening;
}

/** The snapshot cache's store in IndexedDB. */
export function idbCacheStore(): CacheStore {
  return {
    async list() {
      const db = await openDb();
      return request<CacheMeta[]>(db.transaction(META).objectStore(META).getAll());
    },
    async get(key) {
      const db = await openDb();
      const v: unknown = await request(db.transaction(BYTES).objectStore(BYTES).get(key));
      return v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : undefined;
    },
    async put(meta, bytes) {
      const db = await openDb();
      const tx = db.transaction([META, BYTES], 'readwrite');
      tx.objectStore(BYTES).put(bytes, meta.key);
      tx.objectStore(META).put(meta);
      await done(tx);
    },
    async touch(key, usedAt) {
      const db = await openDb();
      const tx = db.transaction(META, 'readwrite');
      const store = tx.objectStore(META);
      const meta = (await request(store.get(key))) as CacheMeta | undefined;
      if (meta) store.put({ ...meta, usedAt });
      await done(tx);
    },
    async delete(key) {
      const db = await openDb();
      const tx = db.transaction([META, BYTES], 'readwrite');
      tx.objectStore(META).delete(key);
      tx.objectStore(BYTES).delete(key);
      await done(tx);
    },
    async clear() {
      const db = await openDb();
      const tx = db.transaction([META, BYTES, REPORTS], 'readwrite');
      tx.objectStore(META).clear();
      tx.objectStore(BYTES).clear();
      tx.objectStore(REPORTS).clear();
      await done(tx);
    },
  };
}

/** Where the full reports' data is kept for report.html (also a fake one in tests). */
export interface ReportStore {
  put(report: StoredReport): Promise<void>;
  get(id: string): Promise<StoredReport | undefined>;
}

/** Most reports kept; the oldest go first. */
export const MAX_REPORTS = 3;

export function idbReportStore(): ReportStore {
  return {
    async put(report) {
      const db = await openDb();
      const tx = db.transaction(REPORTS, 'readwrite');
      const store = tx.objectStore(REPORTS);
      store.put(report);
      const all = (await request(store.getAll())) as StoredReport[];
      all.sort((a, b) => b.createdAt - a.createdAt);
      for (const old of all.slice(MAX_REPORTS)) store.delete(old.id);
      await done(tx);
    },
    async get(id) {
      const db = await openDb();
      return (await request(db.transaction(REPORTS).objectStore(REPORTS).get(id))) as StoredReport | undefined;
    },
  };
}
