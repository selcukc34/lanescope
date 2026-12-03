// Raw XML search of a real BAW export with its packed toolkits
// (local/fixtures/order-delivery-process.twx): what is read, as counts only,
// and how long reading and searching take. The numbers are written to
// local/output/lanescope/raw-search-perf.json; nothing from the export
// (names, contents) is. Skipped when the export is not there (CI).

import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { readRawCorpus } from '../../src/input/rawText';
import { searchRaw } from '../../src/search/rawSearch';
import { hasLocalTwx, localTwx } from '../localFixtures';
import { LOCAL_OUTPUT_DIR } from '../paths';

const ANY = { matchCase: false, wholeWord: false };

describe.skipIf(!hasLocalTwx('orderDeliveryFull'))('Raw XML search of a real export with toolkits', () => {
  it('reads every text file, the toolkits included, and searches it again fast', async () => {
    const heapBefore = process.memoryUsage().heapUsed;
    let t = performance.now();
    const corpus = await readRawCorpus(localTwx('orderDeliveryFull'));
    const readMs = performance.now() - t;
    const inToolkits = corpus.entries.filter((e) => e.path.includes('!/')).length;
    expect(corpus.stats.nestedZips).toBeGreaterThan(0);
    expect(inToolkits).toBeGreaterThan(0);
    expect(corpus.entries.findIndex((e) => e.path.includes('!/'))).toBeGreaterThan(0);
    expect(corpus.entries.filter((e) => e.title !== undefined).length).toBeGreaterThan(0);

    // First search: folds and decodes the texts. Then the same and other queries.
    t = performance.now();
    const first = searchRaw(corpus, 'tw.local', ANY);
    const firstMs = performance.now() - t;
    const later: number[] = [];
    for (const [query, options] of [
      ['tw.local', ANY],
      ['name=', ANY],
      ['zzqx-nothing', ANY],
      ['tw.system', { matchCase: true, wholeWord: false }],
      ['local', { matchCase: false, wholeWord: true }],
    ] as const) {
      t = performance.now();
      searchRaw(corpus, query, options);
      later.push(performance.now() - t);
    }
    const heapAfter = process.memoryUsage().heapUsed;
    expect(first.shown).toBeGreaterThan(0);
    // The target is under 300 ms; the check leaves room for slow CI machines.
    expect(Math.max(...later)).toBeLessThan(1500);

    const numbers = {
      fileBytes: undefined as number | undefined,
      textFiles: corpus.entries.length,
      textFilesInToolkits: inToolkits,
      allFiles: corpus.names.length,
      nestedZips: corpus.stats.nestedZips,
      skipped: corpus.stats.skipped,
      textBytes: corpus.stats.totalBytes,
      readMs: Math.round(readMs),
      firstSearchMs: Math.round(firstMs),
      firstSearchMatches: first.shown,
      firstSearchTruncated: first.truncated,
      laterSearchesMs: later.map((x) => Math.round(x)),
      heapGrowthMB: Math.round((heapAfter - heapBefore) / (1024 * 1024)),
    };
    const { size } = await import('node:fs/promises').then((fs) => fs.stat(localTwx('orderDeliveryFull')));
    numbers.fileBytes = size;
    mkdirSync(LOCAL_OUTPUT_DIR, { recursive: true });
    writeFileSync(path.join(LOCAL_OUTPUT_DIR, 'raw-search-perf.json'), `${JSON.stringify(numbers, null, 2)}\n`);
  }, 120_000);
});
