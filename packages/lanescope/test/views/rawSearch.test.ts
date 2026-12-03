// Raw XML search on the host (ViewerSession) and its messages: the texts
// read on the first search and kept with the package, read again after a
// reload that brings another package (open documents told), answers per
// request id, the showScripts note, read errors, the file a result opens,
// and the checks on rawSearch and openRawEntry messages.

import { describe, expect, it } from 'vitest';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { readRawArchive } from '../../src/input/rawText';
import type { ProcessPackage } from '../../src/model/model';
import { RAW_SEARCH_SHOWS_SCRIPTS, type RawCorpus } from '../../src/search/rawSearch';
import { MAX_RAW_PATH_LENGTH, parseWebviewMessage, type HostMessage, type OpenRawEntryMessage, type RawSearchResultMessage } from '../../src/views/protocol';
import { ViewerSession, type Timers } from '../../src/views/viewerSession';
import { PRICE_SERVICE_ID, syntheticTwxPackage } from '../syntheticPackage';

class ManualTimers implements Timers {
  private readonly pending = new Map<number, () => void>();
  private next = 1;
  setTimeout(callback: () => void): unknown {
    const id = this.next++;
    this.pending.set(id, callback);
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  fire(): void {
    const callbacks = [...this.pending.values()];
    this.pending.clear();
    callbacks.forEach((c) => c());
  }
}

async function rawSession(options: { read?: () => Promise<RawCorpus>; showScripts?: boolean } = {}) {
  const posted: HostMessage[] = [];
  const opened: Array<Omit<OpenRawEntryMessage, 'type'>> = [];
  const reads: ProcessPackage[] = [];
  let changed = 0;
  const timers = new ManualTimers();
  const bytes = await syntheticTwxBytes();
  const s = new ViewerSession({
    fileName: 'synthetic.twx',
    load: () => syntheticTwxPackage(),
    post: (m) => void posted.push(m),
    timers,
    settings: { showScripts: options.showScripts ?? true },
    raw: {
      read: (pkg) => (reads.push(pkg), options.read ? options.read() : readRawArchive(bytes)),
      open: (target) => void opened.push(target),
      changed: () => void changed++,
    },
  });
  await s.handleMessage({ type: 'ready' });
  const results = () => posted.filter((m): m is RawSearchResultMessage => m.type === 'rawSearchResult');
  return { s, posted, opened, reads, results, timers, changed: () => changed };
}

const raw = (requestId: number, query: string, more: { matchCase?: boolean; wholeWord?: boolean } = {}) => ({
  type: 'rawSearch',
  requestId,
  query,
  matchCase: more.matchCase ?? false,
  wholeWord: more.wholeWord ?? false,
});

describe('Raw XML search in the session', () => {
  it('reads the texts on the first search only and answers each request', async () => {
    const v = await rawSession();
    expect(v.reads).toEqual([]);
    await v.s.handleMessage(raw(1, 'tw.local.total'));
    await v.s.handleMessage(raw(2, 'Price Order', { matchCase: true }));
    expect(v.reads.length).toBe(1);
    const [first, second] = v.results();
    expect(first.requestId).toBe(1);
    expect(first.result.files.map((f) => [f.path, f.title])).toEqual([[`objects/${PRICE_SERVICE_ID}.xml`, 'Price Order']]);
    expect(first.result.note).toBeUndefined();
    expect(second.result.options).toEqual({ matchCase: true, wholeWord: false });
    expect(second.result.files.map((f) => f.path)).toContain('META-INF/package.xml');
    expect(await v.s.rawEntryText(`objects/${PRICE_SERVICE_ID}.xml`)).toContain('tw.local.total');
    expect(await v.s.rawEntryText('objects/none.xml')).toBeUndefined();
  });

  it('drops an answer to an older request', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const bytes = await syntheticTwxBytes();
    const v = await rawSession({ read: async () => (await gate, readRawArchive(bytes)) });
    const older = v.s.handleMessage(raw(1, 'Price'));
    const newer = v.s.handleMessage(raw(2, 'Discount'));
    release();
    await Promise.all([older, newer]);
    expect(v.results().map((m) => m.requestId)).toEqual([2]);
  });

  it('still searches scripts with showScripts off, and says so', async () => {
    const v = await rawSession({ showScripts: false });
    await v.s.handleMessage(raw(1, 'tw.local.total = tw.local.amount'));
    const { result } = v.results()[0];
    expect(result.shown).toBe(1);
    expect(result.note).toBe(RAW_SEARCH_SHOWS_SCRIPTS);
  });

  it('answers with the reason when the file cannot be read', async () => {
    const v = await rawSession({ read: async () => Promise.reject(new Error('it is gone')) });
    await v.s.handleMessage(raw(1, 'Price'));
    expect(v.results()[0].result).toMatchObject({ files: [], names: [], unavailable: 'The files inside synthetic.twx could not be read: it is gone' });
  });

  it('reads the texts again after a reload that brings another package, and tells the open documents', async () => {
    const v = await rawSession();
    await v.s.handleMessage(raw(1, 'Price'));
    v.s.fileChanged();
    v.timers.fire();
    await v.s.idle;
    expect(v.changed()).toBe(1);
    await v.s.handleMessage(raw(2, 'Price'));
    expect(v.reads.length).toBe(2);
    expect(v.reads[0]).not.toBe(v.reads[1]);
  });

  it('opens the file a result names through the host', async () => {
    const v = await rawSession();
    await v.s.handleMessage({ type: 'openRawEntry', path: 'toolkits/a.zip!/objects/1.x.xml', line: 3, column: 4, length: 5 });
    expect(v.opened).toEqual([{ path: 'toolkits/a.zip!/objects/1.x.xml', line: 3, column: 4, length: 5 }]);
  });

  it('does nothing without a RawHost', async () => {
    const posted: HostMessage[] = [];
    const s = new ViewerSession({ fileName: 'x.twx', load: () => syntheticTwxPackage(), post: (m) => void posted.push(m) });
    await s.handleMessage({ type: 'ready' });
    await s.handleMessage(raw(1, 'Price'));
    expect(posted.some((m) => m.type === 'rawSearchResult')).toBe(false);
    expect(await s.rawEntryText('META-INF/package.xml')).toBeUndefined();
  });
});

describe('rawSearch and openRawEntry messages', () => {
  it('accepts well-formed messages', () => {
    expect(parseWebviewMessage(raw(7, 'order', { wholeWord: true }))).toEqual(raw(7, 'order', { wholeWord: true }));
    expect(parseWebviewMessage({ type: 'openRawEntry', path: 'a.zip!/b.xml', line: 1, column: 0, length: 0 })).toEqual({
      type: 'openRawEntry', path: 'a.zip!/b.xml', line: 1, column: 0, length: 0,
    });
  });

  it('refuses anything else', () => {
    for (const bad of [
      { ...raw(1, 'x'), extra: true },
      { ...raw(-1, 'x') },
      { ...raw(1.5, 'x') },
      { ...raw(1, 'x'), matchCase: 'yes' },
      { ...raw(1, 'x'.repeat(501)) },
      { type: 'rawSearch', requestId: 1, query: 'x', matchCase: false },
      { type: 'openRawEntry', path: '', line: 1, column: 0, length: 1 },
      { type: 'openRawEntry', path: 'a\nb', line: 1, column: 0, length: 1 },
      { type: 'openRawEntry', path: 'x'.repeat(MAX_RAW_PATH_LENGTH + 1), line: 1, column: 0, length: 1 },
      { type: 'openRawEntry', path: 'a.xml', line: 0, column: 0, length: 1 },
      { type: 'openRawEntry', path: 'a.xml', line: 1, column: -1, length: 1 },
      { type: 'openRawEntry', path: 'a.xml', line: 1, column: 0, length: 501 },
      { type: 'openRawEntry', path: 'a.xml', line: 1, column: 0, length: 1, more: 1 },
    ]) {
      expect(parseWebviewMessage(bad)).toBeUndefined();
    }
  });
});
