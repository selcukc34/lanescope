// Reports of real exports, kept under <repo root>/local/fixtures (never
// committed; skipped without them): the pair local/fixtures/pairs/diff-base.twx
// → diff-head.twx, tw-mock-sample.twx → tw-mock-sample-2.twx, and the largest
// local export against itself. Each report is written to
// <repo root>/local/output/twx-diff-report/ and measured: the time to build
// and write it, its size (and gzipped), and, where Chrome is found, the time
// the page takes to show its first object. The numbers go to
// measurements.json there and to the test log.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { writeReports } from '../src/node';
import { DATA_ELEMENT_ID } from '../src/html';
import type { ReportData } from '../src/types';
import { Browser } from './browser/cdp';
import { LOCAL_FIXTURE_DIR, LOCAL_OUTPUT_DIR } from './paths';

const fixture = (...names: string[]) => path.join(LOCAL_FIXTURE_DIR, ...names);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_CHROME = '/usr/bin/google-chrome';
const CHROME = process.env.LANESCOPE_CHROME ?? [MAC_CHROME, LINUX_CHROME].find((p) => existsSync(p));

/** The largest .twx directly under local/fixtures. */
function largest(): string | undefined {
  if (!existsSync(LOCAL_FIXTURE_DIR)) return undefined;
  return readdirSync(LOCAL_FIXTURE_DIR)
    .filter((n) => n.toLowerCase().endsWith('.twx'))
    .map((n) => fixture(n))
    .sort((a, b) => statSync(b).size - statSync(a).size)[0];
}

interface Measurement {
  report: string;
  inputs: string;
  buildMs: number;
  bytes: number;
  gzipBytes: number;
  objects: number;
  drawnObjects: number;
  diagrams: number;
  notes: string[];
  openMs?: number;
}

const measured: Measurement[] = [];

/** Time until the page shows its first object (its diagram drawn when it has one), in a fresh tab. */
async function openTime(file: string): Promise<number | undefined> {
  if (!CHROME) return undefined;
  const browser = Browser.launch(CHROME, path.join(LOCAL_OUTPUT_DIR, 'chrome-profile'));
  try {
    const page = await browser.open('about:blank');
    const start = Date.now();
    await page.navigate(pathToFileURL(file).href);
    await page.waitFor(
      "document.querySelector('.object-head') && (!document.querySelector('.diagrams') || document.querySelector('.diagrams .djs-container svg .djs-shape')) || document.querySelector('.empty')",
      'the first object',
      60_000,
    );
    return Date.now() - start;
  } finally {
    await browser.close();
  }
}

async function measure(name: string, base: string, head: string): Promise<Measurement> {
  mkdirSync(LOCAL_OUTPUT_DIR, { recursive: true });
  const out = path.join(LOCAL_OUTPUT_DIR, `${name}.html`);
  const start = Date.now();
  const written = await writeReports(base, head, out);
  const buildMs = Date.now() - start;
  const html = readFileSync(out);
  const text = html.toString('utf8');
  const at = text.indexOf(`id="${DATA_ELEMENT_ID}">`) + `id="${DATA_ELEMENT_ID}">`.length;
  const data = JSON.parse(text.slice(at, text.indexOf('</script>', at))) as ReportData;
  const m: Measurement = {
    report: path.basename(out),
    inputs: `${path.basename(base)} → ${path.basename(head)}`,
    buildMs,
    bytes: html.length,
    gzipBytes: gzipSync(html).length,
    objects: data.objects.length,
    drawnObjects: data.objects.filter((o) => o.diagrams?.head || o.diagrams?.base).length,
    diagrams: Object.keys(data.diagrams).length,
    notes: written.files[0].notes,
  };
  const open = await openTime(out);
  if (open !== undefined) m.openMs = open;
  measured.push(m);
  return m;
}

const PAIR = [fixture('pairs', 'diff-base.twx'), fixture('pairs', 'diff-head.twx')] as const;
const MOCK = [fixture('tw-mock-sample.twx'), fixture('tw-mock-sample-2.twx')] as const;
const have = (files: readonly string[]) => files.every((f) => existsSync(f));

describe('reports of local exports', { timeout: 300_000 }, () => {
  afterAll(() => {
    if (measured.length === 0) return;
    writeFileSync(path.join(LOCAL_OUTPUT_DIR, 'measurements.json'), `${JSON.stringify(measured, null, 2)}\n`);
    const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
    for (const m of measured) {
      console.log(`${m.report}: build ${m.buildMs} ms, ${mb(m.bytes)} (gzip ${mb(m.gzipBytes)}), ${m.objects} objects, ${m.drawnObjects} drawn, ${m.diagrams} diagrams, open ${m.openMs ?? '-'} ms`);
    }
  });

  it.skipIf(!have(PAIR))('the local pair (diff-base → diff-head)', async () => {
    const m = await measure('diff-pair', ...PAIR);
    expect(m.objects).toBeGreaterThan(0);
    expect(m.bytes).toBeLessThan(20 * 1024 * 1024);
  });

  it.skipIf(!have(MOCK))('tw-mock-sample → tw-mock-sample-2', async () => {
    const m = await measure('tw-mock', ...MOCK);
    expect(m.bytes).toBeLessThan(20 * 1024 * 1024);
  });

  const big = largest();
  it.skipIf(!big)('the largest local export against itself', async () => {
    const m = await measure('largest-self', big!, big!);
    expect(m.objects).toBe(0);
  });
});
