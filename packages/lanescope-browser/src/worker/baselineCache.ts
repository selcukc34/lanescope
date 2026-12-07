// The cache of snapshot exports for Changes: a snapshot never changes, so
// its .twx is kept (in IndexedDB, ../storage/idb) and the next comparison
// with it downloads nothing. Keyed by the BAW origin, the app and the
// snapshot id. At most `maxBytes` in all (200 MB): the entries used least
// recently go first; an export larger than that is not kept. The branch
// tip, a track's tip and a .twx file the user picked are never kept.
// "Clear cache" empties it. The store is passed in (a fake one in tests).

export interface CacheMeta {
  key: string;
  /** "Synthetic App: Main › 1.0", for the panel. */
  label: string;
  size: number;
  /** Last read or written (ms since the epoch). */
  usedAt: number;
}

export interface CacheStore {
  /** What is held, without the bytes. */
  list(): Promise<CacheMeta[]>;
  get(key: string): Promise<Uint8Array | undefined>;
  put(meta: CacheMeta, bytes: Uint8Array): Promise<void>;
  touch(key: string, usedAt: number): Promise<void>;
  delete(key: string): Promise<void>;
  /** Everything, the stored reports too. */
  clear(): Promise<void>;
}

export const DEFAULT_CACHE_BYTES = 200 * 1024 * 1024;

/** The key of a snapshot's export. */
export function snapshotKey(origin: string, appId: string, snapshotId: string): string {
  return `${origin}|${appId}|${snapshotId}`;
}

export class BaselineCache {
  constructor(
    private readonly store: CacheStore,
    private readonly maxBytes = DEFAULT_CACHE_BYTES,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The bytes of `key` (now the most recently used), or undefined. */
  async get(key: string): Promise<Uint8Array | undefined> {
    const bytes = await this.store.get(key);
    if (bytes) await this.store.touch(key, this.now());
    return bytes;
  }

  /** Keeps `bytes` under `key`, dropping the least recently used entries to stay within the limit; false when it is too large to keep. */
  async put(key: string, label: string, bytes: Uint8Array): Promise<boolean> {
    if (bytes.length > this.maxBytes) return false;
    const held = (await this.store.list()).filter((m) => m.key !== key).sort((a, b) => a.usedAt - b.usedAt);
    let total = held.reduce((n, m) => n + m.size, 0);
    for (const old of held) {
      if (total + bytes.length <= this.maxBytes) break;
      await this.store.delete(old.key);
      total -= old.size;
    }
    await this.store.put({ key, label, size: bytes.length, usedAt: this.now() }, bytes);
    return true;
  }

  async info(): Promise<{ entries: number; bytes: number }> {
    const all = await this.store.list();
    return { entries: all.length, bytes: all.reduce((n, m) => n + m.size, 0) };
  }

  clear(): Promise<void> {
    return this.store.clear();
  }
}
