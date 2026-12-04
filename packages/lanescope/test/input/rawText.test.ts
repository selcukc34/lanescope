// The texts the Raw XML search looks at: the synthetic export with a packed
// toolkit, a managed file and a binary file added here by hand; a Bob zip; a
// single .bpmn. Names come from each level's package.xml.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import JSZip from 'jszip';
import { BPD_ID, PRICE_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { describe, expect, it } from 'vitest';
import { rawEntryLanguage, readRawArchive, RawTextError } from 'lanescope-core/raw-text';
import { BOB_RAW_LIMITS, readRawCorpus } from '../../src/input/rawFile';
import { searchRaw } from 'lanescope-core/raw-search';
import { BOB_ZIP } from '../paths';

const MANAGED_ID = '61.00000000-0000-4000-8000-0000000000f1';
const LOGO_ID = '61.00000000-0000-4000-8000-0000000000f2';
const TK_SERVICE_ID = '1.00000000-0000-4000-8000-0000000000f3';

/** The synthetic export with a managed OpenAPI file, a binary image and a packed toolkit. */
async function exportWithToolkit(): Promise<Uint8Array> {
  const toolkit = new JSZip();
  toolkit.file('META-INF/package.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:package xmlns:p="http://lombardisoftware.com/schema/export/manifest">
  <target><project id="2066.tk" name="Synthetic Toolkit" shortName="STK" isToolkit="true" isSystem="false"/></target>
  <objects><object id="${TK_SERVICE_ID}" name="Lookup Order" type="process"/></objects>
</p:package>`);
  toolkit.file(`objects/${TK_SERVICE_ID}.xml`, '<teamworks><process name="Lookup Order"><script>tw.local.order = null;</script></process></teamworks>');

  const zip = await JSZip.loadAsync(await syntheticTwxBytes());
  const pkg = (await zip.file('META-INF/package.xml')!.async('string')).replace(
    '\n  </objects>',
    `\n    <object id="${MANAGED_ID}" name="orders-openapi.json" type="managedAsset"/>\n    <object id="${LOGO_ID}" name="Company Logo" type="managedAsset"/>\n  </objects>`,
  );
  zip.file('META-INF/package.xml', pkg);
  zip.file(`files/${MANAGED_ID}/orders-openapi.json`, '{\n  "openapi": "3.0.1",\n  "paths": { "/orders/{orderId}": {} }\n}');
  zip.file(`files/${LOGO_ID}/logo.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
  zip.file('toolkits/synthetic-toolkit.zip', await toolkit.generateAsync({ type: 'uint8array' }));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

describe('readRawArchive', () => {
  it('reads every text file, the toolkit inside it last, with the object names and kinds of package.xml', async () => {
    const corpus = await readRawArchive(await exportWithToolkit(), undefined, { serviceKinds: new Map([[PRICE_SERVICE_ID, 'Service flow']]) });
    expect(corpus.entries.map((e) => [e.path, e.title, e.kind, e.toolkit])).toEqual([
      ['META-INF/package.xml', undefined, undefined, undefined],
      [`files/${MANAGED_ID}/orders-openapi.json`, 'orders-openapi.json', 'Managed file', undefined],
      [`objects/${PRICE_SERVICE_ID}.xml`, 'Price Order', 'Service flow', undefined],
      [expect.stringMatching(/^objects\/1\./), 'Apply Discount', 'Service', undefined],
      [`objects/${BPD_ID}.xml`, 'Synthetic Order', 'Process', undefined],
      ['toolkits/synthetic-toolkit.zip!/META-INF/package.xml', undefined, undefined, 'Synthetic Toolkit'],
      [`toolkits/synthetic-toolkit.zip!/objects/${TK_SERVICE_ID}.xml`, 'Lookup Order', 'Service', 'Synthetic Toolkit'],
    ]);
    expect(corpus.stats).toMatchObject({ nestedZips: 1, skipped: 1 });
    expect(corpus.stats.totalBytes).toBeGreaterThan(1000);
    // The binary file is listed by name only.
    expect(corpus.names.find((n) => n.path.endsWith('logo.png'))).toMatchObject({ title: 'Company Logo', kind: 'Managed file', text: false });
    expect(corpus.find(`files/${MANAGED_ID}/orders-openapi.json`)?.text).toContain('"openapi"');
  });

  it('finds a variable in the export and in its toolkit, the export first', async () => {
    const corpus = await readRawArchive(await exportWithToolkit());
    const r = searchRaw(corpus, 'tw.local.total', { matchCase: false, wholeWord: true });
    expect(r.files.map((f) => f.title)).toEqual(['Price Order']);
    const order = searchRaw(corpus, 'tw.local.order', { matchCase: false, wholeWord: true });
    expect(order.files.at(-1)).toMatchObject({ title: 'Lookup Order', toolkit: 'Synthetic Toolkit', hitCount: 1 });
  });

  it('finds a managed OpenAPI file by its name and by its content', async () => {
    const corpus = await readRawArchive(await exportWithToolkit());
    const byName = searchRaw(corpus, 'openapi', { matchCase: false, wholeWord: false });
    expect(byName.names.map((n) => [n.path, n.field, n.openable])).toEqual([[`files/${MANAGED_ID}/orders-openapi.json`, 'path', true]]);
    expect(byName.files.map((f) => [f.path, f.title, f.kind, f.lines.map((l) => l.line)])).toEqual([
      ['META-INF/package.xml', undefined, undefined, [expect.any(Number)]],
      [`files/${MANAGED_ID}/orders-openapi.json`, 'orders-openapi.json', 'Managed file', [2]],
    ]);
    expect(searchRaw(corpus, 'logo', { matchCase: false, wholeWord: false }).names.map((n) => n.openable)).toEqual([false]);
  });

  it('names files by path only when package.xml cannot be read', async () => {
    const zip = new JSZip();
    zip.file('META-INF/package.xml', '<!DOCTYPE x [<!ENTITY a "b">]><package/>');
    zip.file(`objects/${BPD_ID}.xml`, '<x/>');
    const corpus = await readRawArchive(await zip.generateAsync({ type: 'uint8array' }));
    expect(corpus.entries.map((e) => [e.path, e.title])).toEqual([['META-INF/package.xml', undefined], [`objects/${BPD_ID}.xml`, undefined]]);
  });

  it('reports limits and broken archives as RawTextError', async () => {
    await expect(readRawArchive(await exportWithToolkit(), { ...BOB_RAW_LIMITS, maxEntries: 3 })).rejects.toThrow(RawTextError);
    await expect(readRawArchive(new TextEncoder().encode('no zip'))).rejects.toThrow(/not a valid zip/);
  });
});

describe('readRawCorpus', () => {
  it('reads a Bob zip: its .bpmn, .xsd and .md', async () => {
    const corpus = await readRawCorpus(BOB_ZIP);
    const exts = new Set(corpus.entries.map((e) => path.extname(e.path)));
    expect(exts.has('.bpmn')).toBe(true);
    expect(corpus.stats.nestedZips).toBe(0);
  });

  it('reads a single .bpmn as the file itself', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lanescope-raw-'));
    try {
      writeFileSync(path.join(dir, 'order.bpmn'), '<definitions>\r\n  <process name="Order"/>\r\n</definitions>');
      const corpus = await readRawCorpus(path.join(dir, 'order.bpmn'));
      expect(corpus.entries.map((e) => [e.path, e.kind])).toEqual([['order.bpmn', 'BPMN']]);
      expect(searchRaw(corpus, 'order', { matchCase: false, wholeWord: true }).files[0].lines.map((l) => [l.line, l.column])).toEqual([[2, 17]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('rawEntryLanguage', () => {
  it('opens XML as XML and managed files by their extension', () => {
    expect(['objects/1.x.xml', 'a.zip!/x.bpmn', 'b.xsd', 'files/61.x/api.wsdl'].map(rawEntryLanguage)).toEqual(['xml', 'xml', 'xml', 'xml']);
    expect(['README.md', 'files/61.x/api.json', 'files/61.x/api.YAML', 'files/61.x/a.js', 'files/61.x/notes', 'META-INF/MANIFEST.MF'].map(rawEntryLanguage)).toEqual([
      'markdown', 'json', 'yaml', 'javascript', 'plaintext', 'plaintext',
    ]);
  });
});
